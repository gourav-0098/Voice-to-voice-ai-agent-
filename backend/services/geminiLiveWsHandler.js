import { WebSocketServer, WebSocket } from "ws";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import guestQuotaService from "./guestQuotaService.js";
import {
  isAllowedWsOrigin,
  getWsGuestIdentifier,
  registerWsEndpoint,
} from "./voiceWebSocketService.js";

/**
 * Sanitizes any strings sent to clients or logged to guarantee GEMINI_API_KEY is never leaked.
 */
export function sanitizeErrorForClient(msg) {
  if (!msg || typeof msg !== "string") return "An error occurred";
  return msg
    .replace(/key=AIza[0-9A-Za-z_-]+/gi, "key=[REDACTED_API_KEY]")
    .replace(/AIza[0-9A-Za-z_-]+/g, "[REDACTED_API_KEY]")
    .replace(/key=(?!\[REDACTED)[^&\s]+/gi, "key=[REDACTED]")
    .replace(/GEMINI_API_KEY[0-9_]*/gi, "[REDACTED_KEY_NAME]");
}

let CachedGeminiLiveSessionClass = null;

/**
 * Allows injecting or setting the GeminiLiveVoiceSession class (useful for testing & mocking).
 */
export function setGeminiLiveVoiceSessionClass(cls) {
  CachedGeminiLiveSessionClass = cls;
}

/**
 * Dynamically retrieves GeminiLiveVoiceSession from geminiLiveVoiceService.js
 */
export async function getGeminiLiveVoiceSessionClass() {
  if (CachedGeminiLiveSessionClass) return CachedGeminiLiveSessionClass;
  try {
    const mod = await import("./geminiLiveVoiceService.js");
    CachedGeminiLiveSessionClass = mod.GeminiLiveVoiceSession || mod.default;
    return CachedGeminiLiveSessionClass;
  } catch (err) {
    if (err.code === "ERR_MODULE_NOT_FOUND") {
      console.warn("⚠️ [GEMINI LIVE] geminiLiveVoiceService.js is not yet available.");
      return null;
    }
    throw err;
  }
}

/**
 * Attaches the Gemini Live WebSocket Server (/ws/live) to the HTTP server.
 * Handles bidirectional live audio streaming with Gemini 2.0 Live multimodal WebSockets.
 */
export function setupGeminiLiveWebSocket(httpServer) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024, // 128 KB limit for binary/base64 audio frames
  });

  registerWsEndpoint(httpServer, "/ws/live", wss, ({ origin, req }, callback) => {
    const clientOrigin = origin || req?.headers?.["origin"];
    if (clientOrigin && !isAllowedWsOrigin(clientOrigin)) {
      console.warn(`⛔ [WS LIVE REJECTED] Disallowed origin: ${clientOrigin}`);
      return callback(false, 403, "Forbidden Origin");
    }
    return callback(true);
  });

  console.log("⚡ [WEBSOCKET] Gemini Live WebSocket server attached to /ws/live");

  wss.on("connection", async (ws, req) => {
    const clientIp = req.socket?.remoteAddress;
    console.log(`🔌 [WS LIVE CONNECT] Client connected from ${clientIp}`);

    let authenticatedUser = null;
    let session = null;
    let initPromise = null;
    let activePersona = null;
    let activeLanguage = null;
    let activeVoice = null;
    let quotaChargedForSocket = false;
    let isInitialized = false;
    let guestId = "";

    // 1. Check handshake query parameters for auth token or guestId
    try {
      const urlObj = new URL(req.url, "http://localhost");
      const handshakeToken = urlObj.searchParams.get("token");
      const handshakeGuestId = urlObj.searchParams.get("guestId");
      if (handshakeGuestId) guestId = handshakeGuestId;

      if (handshakeToken && process.env.JWT_SECRET) {
        try {
          const decoded = jwt.verify(handshakeToken, process.env.JWT_SECRET, { algorithms: ["HS256"] });
          if (decoded && decoded.id) {
            authenticatedUser = await User.findById(decoded.id);
            if (authenticatedUser && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: "auth_ok",
                user: { id: authenticatedUser._id, email: authenticatedUser.email },
              }));
            }
          }
        } catch (_) {
          // Handshake token invalid, wait for message auth
        }
      }
    } catch (_) {}

    // Cleanly close GeminiLiveVoiceSession
    const closeSession = () => {
      initPromise = null;
      if (session) {
        const s = session;
        session = null;
        isInitialized = false;
        try {
          if (typeof s.close === "function") {
            s.close();
          } else if (typeof s.disconnect === "function") {
            s.disconnect();
          }
        } catch (closeErr) {
          console.warn("⚠️ [WS LIVE] Error during session close:", closeErr.message);
        }
      }
    };

    // Forwarding helpers from GeminiLiveVoiceSession to client WebSocket
    const forwardAudioChunk = (chunk, maybeSampleRate) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      let data = chunk;
      let sampleRate = maybeSampleRate || 24000;
      if (typeof chunk === "object" && chunk !== null) {
        data = chunk.data || chunk.audio || chunk.chunk;
        if (chunk.sampleRate) sampleRate = chunk.sampleRate;
      }
      if (Buffer.isBuffer(data)) {
        data = data.toString("base64");
      }
      ws.send(JSON.stringify({
        type: "audio_chunk",
        data,
        sampleRate,
      }));
    };

    const forwardOutputTranscript = (textOrObj, maybeIsFinal) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      let text = textOrObj;
      let isFinal = maybeIsFinal !== undefined ? Boolean(maybeIsFinal) : false;
      if (typeof textOrObj === "object" && textOrObj !== null) {
        text = textOrObj.text || textOrObj.transcript || "";
        if (textOrObj.isFinal !== undefined) isFinal = Boolean(textOrObj.isFinal);
      }
      ws.send(JSON.stringify({
        type: "output_transcript",
        text,
        isFinal,
      }));
    };

    const forwardInputTranscript = (textOrObj, maybeIsFinal) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      let text = textOrObj;
      let isFinal = maybeIsFinal !== undefined ? Boolean(maybeIsFinal) : false;
      if (typeof textOrObj === "object" && textOrObj !== null) {
        text = textOrObj.text || textOrObj.transcript || "";
        if (textOrObj.isFinal !== undefined) isFinal = Boolean(textOrObj.isFinal);
      }
      ws.send(JSON.stringify({
        type: "input_transcript",
        text,
        isFinal,
      }));
    };

    const forwardInterrupted = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: "interrupted" }));
    };

    const forwardTurnComplete = (payload) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({
        type: "turn_complete",
        ...(typeof payload === "object" && payload !== null ? payload : {}),
      }));
    };

    const forwardError = (err) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const message = typeof err === "string" ? err : (err?.message || "Gemini Live error occurred");
      ws.send(JSON.stringify({
        type: "error",
        message: sanitizeErrorForClient(message),
      }));
    };

    const forwardClose = () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "session_closed" }));
      }
      closeSession();
    };

    // Helper to initialize (or re-initialize on persona/language/voice switch) a session
    const initSession = async (config = {}) => {
      const requestedPersona = typeof config.persona === "string" ? config.persona : null;
      const requestedLanguage = typeof config.language === "string" ? config.language : null;
      const requestedVoice = typeof config.voice === "string" ? config.voice : (typeof config.voiceModel === "string" ? config.voiceModel : null);

      if (session) {
        const personaChanged = Boolean(requestedPersona && requestedPersona !== activePersona);
        const languageChanged = Boolean(requestedLanguage && requestedLanguage !== activeLanguage);
        const voiceChanged = Boolean(requestedVoice && requestedVoice !== activeVoice);
        if (!personaChanged && !languageChanged && !voiceChanged) {
          return session;
        }
        console.log(
          `🔄 [WS LIVE RE-INIT] Switching session persona ${activePersona} -> ${requestedPersona || activePersona}, lang ${activeLanguage} -> ${requestedLanguage || activeLanguage}, voice ${activeVoice} -> ${requestedVoice || activeVoice}`
        );
        closeSession();
      }
      if (initPromise) return initPromise;

      initPromise = (async () => {
        // 1. Quota Check (once per WebSocket connection so persona switches don't double-charge)
        if (!quotaChargedForSocket) {
          if (authenticatedUser) {
            const adminEmails = (process.env.ADMIN_EMAILS || "").split(",").map(e => e.trim().toLowerCase());
            const isAdmin = authenticatedUser.role === "admin" || (authenticatedUser.email && adminEmails.includes(authenticatedUser.email.toLowerCase()));
            if (!isAdmin) {
              try {
                const quota = await authenticatedUser.checkAndRecordVoiceCall();
                if (!quota.allowed) {
                  ws.send(JSON.stringify({
                    type: "quota_exceeded",
                    message: `Usage limit reached: ${quota.reason || quota.error || "Quota exceeded"}.`,
                    quota,
                  }));
                  return null;
                }
              } catch (qErr) {
                console.error("⚠️ [WS LIVE QUOTA ERROR]:", qErr.message);
                ws.send(JSON.stringify({ type: "error", message: "Quota verification temporarily unavailable." }));
                return null;
              }
            }
          } else {
            const guestIdentifier = getWsGuestIdentifier(req, guestId);
            const quota = guestQuotaService.checkAndRecordGuestCall(guestIdentifier);
            if (!quota.allowed) {
              ws.send(JSON.stringify({
                type: "quota_exceeded",
                message: quota.error || "You have reached the maximum free guest turns. Please sign up or log in for full access.",
                quota,
              }));
              return null;
            }
          }
          quotaChargedForSocket = true;
        }

        // 2. Resolve Session Class
        const SessionClass = await getGeminiLiveVoiceSessionClass();
        if (!SessionClass) {
          ws.send(JSON.stringify({
            type: "error",
            message: "Gemini Live Voice Service is not initialized on this server.",
          }));
          return null;
        }

        const persona = typeof config.persona === "string" ? config.persona : "conversational";
        const language = typeof config.language === "string" ? config.language : "en";
        const voice = typeof config.voice === "string" ? config.voice : (typeof config.voiceModel === "string" ? config.voiceModel : "Aoede");
        activePersona = persona;
        activeLanguage = language;
        activeVoice = voice;

        let usingEvents = false;
        let sessionInstance = null;
        const isCurrent = () => session === sessionInstance;

        const onAudioChunkGuarded = (c, sr) => { if (isCurrent()) forwardAudioChunk(c, sr); };
        const onOutputTranscriptGuarded = (t, f) => { if (isCurrent()) forwardOutputTranscript(t, f); };
        const onInputTranscriptGuarded = (t, f) => { if (isCurrent()) forwardInputTranscript(t, f); };
        const onInterruptedGuarded = () => { if (isCurrent()) forwardInterrupted(); };
        const onTurnCompleteGuarded = (p) => { if (isCurrent()) forwardTurnComplete(p); };
        const onErrorGuarded = (e) => { if (isCurrent()) forwardError(e); };
        const onCloseGuarded = () => { if (isCurrent()) forwardClose(); };

        sessionInstance = new SessionClass({
          persona,
          language,
          voice,
          voiceModel: voice,
          userId: authenticatedUser?._id,
          isGuest: !authenticatedUser,
          onAudioChunk: (c, sr) => { if (!usingEvents) onAudioChunkGuarded(c, sr); },
          onOutputTranscript: (t, f) => { if (!usingEvents) onOutputTranscriptGuarded(t, f); },
          onInputTranscript: (t, f) => { if (!usingEvents) onInputTranscriptGuarded(t, f); },
          onInterrupted: () => { if (!usingEvents) onInterruptedGuarded(); },
          onTurnComplete: (p) => { if (!usingEvents) onTurnCompleteGuarded(p); },
          onError: (e) => { if (!usingEvents) onErrorGuarded(e); },
          onClose: () => { if (!usingEvents) onCloseGuarded(); },
        });

        if (typeof sessionInstance.on === "function") {
          usingEvents = true;
          sessionInstance.on("audio_chunk", onAudioChunkGuarded);
          sessionInstance.on("output_transcript", onOutputTranscriptGuarded);
          sessionInstance.on("input_transcript", onInputTranscriptGuarded);
          sessionInstance.on("interrupted", onInterruptedGuarded);
          sessionInstance.on("turn_complete", onTurnCompleteGuarded);
          sessionInstance.on("error", onErrorGuarded);
          sessionInstance.on("close", onCloseGuarded);
        }

        if (typeof sessionInstance.start === "function") {
          await sessionInstance.start();
        } else if (typeof sessionInstance.connect === "function") {
          await sessionInstance.connect();
        }

        if (ws.readyState !== WebSocket.OPEN) {
          if (typeof sessionInstance.close === "function") {
            await Promise.resolve(sessionInstance.close()).catch(() => {});
          } else if (typeof sessionInstance.stop === "function") {
            await Promise.resolve(sessionInstance.stop()).catch(() => {});
          }
          return null;
        }

        session = sessionInstance;
        isInitialized = true;

        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: "ready",
            persona,
            language,
            voice,
          }));
        }

        return session;
      })().finally(() => {
        initPromise = null;
      });

      return initPromise;
    };

    // Client message listener
    ws.on("message", async (rawMessage, isBinary) => {
      try {
        // Handle raw binary audio buffer (isBinary is true for binary frames in ws)
        if (isBinary) {
          if (!session) {
            session = await initSession();
            if (!session) return;
          }
          const base64Audio = rawMessage.toString("base64");
          if (typeof session.sendAudioChunk === "function") {
            session.sendAudioChunk(base64Audio);
          }
          return;
        }

        // Handle JSON text messages
        let data;
        try {
          data = JSON.parse(rawMessage.toString());
        } catch (_) {
          return ws.send(JSON.stringify({ type: "error", message: "Invalid JSON format" }));
        }

        if (data.guestId) {
          guestId = data.guestId;
        }

        // 1. Auth Message
        if (data.type === "auth" || data.token) {
          try {
            const token = data.token;
            if (process.env.JWT_SECRET && typeof token === "string") {
              const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
              if (decoded && decoded.id) {
                authenticatedUser = await User.findById(decoded.id);
                if (authenticatedUser && ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({
                    type: "auth_ok",
                    user: { id: authenticatedUser._id, email: authenticatedUser.email },
                  }));
                }
              }
            }
            if (data.type === "auth") {
              if (!authenticatedUser && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "auth_error", message: "Invalid or expired authentication token" }));
              }
              return;
            }
          } catch (authErr) {
            authenticatedUser = null;
            if (data.type === "auth" && ws.readyState === WebSocket.OPEN) {
              return ws.send(JSON.stringify({ type: "auth_error", message: "Authentication failed" }));
            }
          }
        }

        // 2. Ping / Pong Keepalive
        if (data.type === "ping") {
          return ws.send(JSON.stringify({ type: "pong" }));
        }

        // 3. Init Session
        if (data.type === "init" || data.type === "setup") {
          session = await initSession(data);
          return;
        }

        // 4. Audio Chunk (base64)
        if (data.type === "audio_chunk") {
          const audio = data.data || data.audio;
          if (!audio) return;
          if (!session) {
            session = await initSession(data);
            if (!session) return;
          }
          if (typeof session.sendAudioChunk === "function") {
            session.sendAudioChunk(audio);
          }
          return;
        }

        // 5. Audio Stream End
        if (data.type === "audio_stream_end") {
          if (session && typeof session.sendAudioStreamEnd === "function") {
            session.sendAudioStreamEnd();
          }
          return;
        }

        // 6. Text message
        if (data.type === "text") {
          const text = (data.text || data.message || "").trim();
          if (!text) return;
          if (!session) {
            session = await initSession(data);
            if (!session) return;
          }
          if (typeof session.sendTextMessage === "function") {
            session.sendTextMessage(text);
          }
          return;
        }

        // 7. Interrupt
        if (data.type === "interrupt") {
          if (session && typeof session.interrupt === "function") {
            session.interrupt();
          }
          return;
        }

        // 8. Close session
        if (data.type === "close") {
          closeSession();
          return;
        }

      } catch (err) {
        console.error("❌ [WS LIVE MESSAGE ERROR]:", err.message);
        forwardError(err);
      }
    });

    ws.on("close", () => {
      console.log(`🔌 [WS LIVE DISCONNECT] Client disconnected`);
      closeSession();
    });

    ws.on("error", (err) => {
      console.warn("⚠️ [WS LIVE SOCKET ERROR]:", err.message);
      closeSession();
    });
  });

  return wss;
}

export default {
  setupGeminiLiveWebSocket,
  setGeminiLiveVoiceSessionClass,
  getGeminiLiveVoiceSessionClass,
  sanitizeErrorForClient,
};
