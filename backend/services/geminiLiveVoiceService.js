import { EventEmitter } from "node:events";
import { GoogleGenAI, Modality } from "@google/genai";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { geminiKeyManager } from "./geminiKeyManager.js";
import { getSystemInstruction, PERSONAS } from "./aiService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

/**
 * Audio Formats for Gemini Live API
 */
export const AUDIO_INPUT_FORMAT = {
  mimeType: "audio/pcm;rate=16000",
  sampleRate: 16000,
  channels: 1,
  bitDepth: 16,
  encoding: "linear16",
  endianness: "little",
};

export const AUDIO_OUTPUT_FORMAT = {
  mimeType: "audio/pcm;rate=24000",
  sampleRate: 24000,
  channels: 1,
  bitDepth: 16,
  encoding: "linear16",
  endianness: "little",
};

export const SUPPORTED_GEMINI_LIVE_VOICES = [
  "Aoede",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
];

export const SUPPORTED_GEMINI_LIVE_MODELS = [
  "gemini-3.8-live",
  "gemini-3.8-live-extended-thinking",
  "gemini-2.5-flash-native-audio-latest",
  "gemini-3.1-flash-live-preview",
  "gemini-2.5-flash",
  "gemini-2.0-flash-exp",
];

export const DEFAULT_GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live";
export const DEFAULT_GEMINI_LIVE_VOICE = process.env.GEMINI_LIVE_VOICE || "Aoede";

/**
 * GeminiLiveVoiceSession
 * Manages a bidirectional real-time audio/voice session with the Gemini Live API.
 * Emits events and supports direct callbacks for voice streaming, transcription, and interruptions.
 */
export class GeminiLiveVoiceSession extends EventEmitter {
  /**
   * @param {Object} options
   * @param {string} [options.apiKey] - Explicit Gemini API key. If omitted, uses geminiKeyManager / env.
   * @param {string} [options.model] - Model name (e.g. 'gemini-3.8-live', 'gemini-2.5-flash', 'gemini-2.0-flash-exp').
   * @param {string} [options.voiceName] - Voice name ('Aoede', 'Puck', 'Charon', 'Kore', 'Fenrir').
   * @param {string} [options.persona] - Chatly persona key ('andhbhakt', 'rational', 'conversational', etc.).
   * @param {string} [options.systemInstruction] - Explicit system prompt text to override persona.
   * @param {Object} [options.config] - Additional LiveConnectConfig overrides.
   * @param {Object} [options.callbacks] - Optional event callbacks.
   * @param {function(string): void} [options.callbacks.onAudioChunk] - Base64 24kHz PCM audio chunk received.
   * @param {function(string): void} [options.callbacks.onOutputTranscription] - Model speech transcription text.
   * @param {function(string): void} [options.callbacks.onInputTranscription] - User speech transcription text.
   * @param {function(): void} [options.callbacks.onInterrupted] - Interruption signal received.
   * @param {function(): void} [options.callbacks.onTurnComplete] - Turn completion signal received.
   * @param {function(Error): void} [options.callbacks.onError] - Error handler callback.
   * @param {function(Object): void} [options.callbacks.onClose] - Session close callback.
   * @param {function(): void} [options.callbacks.onOpen] - Session open callback.
   */
  constructor(options = {}) {
    super();

    this.explicitApiKey = options.apiKey || null;
    this.activeApiKey = this.explicitApiKey;
    this.model = options.model || process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live";
    this.voiceName = options.voiceName || process.env.GEMINI_LIVE_VOICE || "Aoede";
    this.persona = options.persona || "conversational";
    this.systemInstruction = options.systemInstruction || null;
    this.customConfig = options.config || {};

    this.callbacks = {
      onAudioChunk: options.callbacks?.onAudioChunk || options.onAudioChunk || null,
      onOutputTranscription: options.callbacks?.onOutputTranscription || options.onOutputTranscription || options.callbacks?.onOutputTranscript || options.onOutputTranscript || null,
      onInputTranscription: options.callbacks?.onInputTranscription || options.onInputTranscription || options.callbacks?.onInputTranscript || options.onInputTranscript || null,
      onInterrupted: options.callbacks?.onInterrupted || options.onInterrupted || null,
      onTurnComplete: options.callbacks?.onTurnComplete || options.onTurnComplete || null,
      onError: options.callbacks?.onError || options.onError || null,
      onClose: options.callbacks?.onClose || options.onClose || null,
      onOpen: options.callbacks?.onOpen || options.onOpen || null,
      onRawMessage: options.callbacks?.onRawMessage || options.onRawMessage || null,
    };

    this.ai = null;
    this.session = null;
    this.isConnected = false;
    this.isConnecting = false;
    this.sessionStartTime = null;
  }

  /**
   * Resolve effective system instruction string from options / Chatly personas
   * @private
   */
  _resolveSystemInstruction() {
    if (this.systemInstruction && typeof this.systemInstruction === "string") {
      return this.systemInstruction;
    }

    try {
      const personaKey = this.persona in PERSONAS ? this.persona : "conversational";
      const isDebater = personaKey === "andhbhakt";
      return getSystemInstruction(personaKey, this.voiceName, {
        mode: "PERSONA",
        isVoice: true,
        intensityLevel: isDebater ? 1 : 0,
        intensityLabel: isDebater ? "POLITICAL_DISCUSSION" : "CASUAL_FRIEND",
      });
    } catch {
      return `You are Chatly, an intelligent voice AI companion. Respond naturally, concisely in 1-2 spoken sentences.`;
    }
  }

  /**
   * Acquire a valid Gemini API key from explicit key, key manager pool, or env
   * @private
   */
  _acquireApiKey() {
    if (this.explicitApiKey) {
      return this.explicitApiKey;
    }
    if (geminiKeyManager && typeof geminiKeyManager.getNextKey === "function") {
      const key = geminiKeyManager.getNextKey();
      if (key) return key;
    }
    return process.env.GEMINI_API_KEY || null;
  }

  /**
   * Initiates the bidirectional live connection with @google/genai
   * @returns {Promise<Session>} The established live session instance
   */
  async start() {
    if (this.isConnected && this.session) {
      return this.session;
    }

    if (this.isConnecting) {
      return new Promise((resolve, reject) => {
        this.once("open", () => resolve(this.session));
        this.once("error", reject);
      });
    }

    this.isConnecting = true;

    try {
      const apiKey = this._acquireApiKey();
      if (!apiKey) {
        throw new Error("No Gemini API key available. Ensure GEMINI_API_KEY is configured.");
      }

      this.activeApiKey = apiKey;
      this.ai = new GoogleGenAI({ apiKey });

      const resolvedInstruction = this._resolveSystemInstruction();

      const liveConnectConfig = {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: this.voiceName,
            },
          },
        },
        ...(resolvedInstruction
          ? {
              systemInstruction: {
                parts: [{ text: resolvedInstruction }],
              },
            }
          : {}),
        ...this.customConfig,
      };

      const connectTimeoutMs = Number(
        this.customConfig?.connectTimeoutMs ||
          process.env.GEMINI_LIVE_CONNECT_TIMEOUT_MS ||
          15000
      );
      let connectTimer = null;
      const connectPromise = this.ai.live.connect({
        model: this.model,
        config: liveConnectConfig,
        callbacks: {
          onopen: () => {
            this.isConnected = true;
            this.isConnecting = false;
            this.sessionStartTime = Date.now();
            this.callbacks.onOpen?.();
            this.emit("open");
          },
          onmessage: (msg) => {
            this._handleMessage(msg);
          },
          onerror: (err) => {
            this._handleError(err);
          },
          onclose: (e) => {
            this.isConnected = false;
            this.isConnecting = false;
            this.callbacks.onClose?.(e);
            this.emit("close", e);
          },
        },
      });
      const timeoutPromise = new Promise((_, reject) => {
        connectTimer = setTimeout(() => {
          reject(new Error(`Gemini Live connect timeout after ${connectTimeoutMs}ms`));
        }, connectTimeoutMs);
      });
      try {
        this.session = await Promise.race([connectPromise, timeoutPromise]);
      } finally {
        if (connectTimer) clearTimeout(connectTimer);
      }

      this.isConnected = true;
      this.isConnecting = false;
      this.sessionStartTime = Date.now();
      return this.session;
    } catch (err) {
      this.isConnected = false;
      this.isConnecting = false;
      this._handleError(err);
      throw err;
    }
  }

  /**
   * Internal message dispatcher processing model turns, transcripts, interruptions, and completion
   * @private
   */
  _handleMessage(msg) {
    if (!msg) return;

    try {
      const serverContent = msg.serverContent;

      // 1. Audio Output Extraction (24kHz PCM chunk)
      const parts = serverContent?.modelTurn?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (part?.inlineData?.data) {
            const pcmBase64 = part.inlineData.data;
            this.callbacks.onAudioChunk?.(pcmBase64);
            this.emit("audio", pcmBase64);
            this.emit("audio_chunk", pcmBase64);
          }
        }
      }

      // 2. Output Transcription (AI speech text)
      if (serverContent?.outputTranscription) {
        const text =
          typeof serverContent.outputTranscription.text === "string"
            ? serverContent.outputTranscription.text
            : String(serverContent.outputTranscription);

        if (text) {
          this.callbacks.onOutputTranscription?.(text);
          this.emit("outputTranscription", text);
          this.emit("output_transcript", text);
          this.emit("transcript", { role: "model", text });
        }
      }

      // 3. Input Transcription (User speech text)
      if (serverContent?.inputTranscription) {
        const text =
          typeof serverContent.inputTranscription.text === "string"
            ? serverContent.inputTranscription.text
            : String(serverContent.inputTranscription);

        if (text) {
          this.callbacks.onInputTranscription?.(text);
          this.emit("inputTranscription", text);
          this.emit("input_transcript", text);
          this.emit("transcript", { role: "user", text });
        }
      }

      // 4. Interruption Signal
      if (serverContent?.interrupted) {
        this.callbacks.onInterrupted?.();
        this.emit("interrupted");
      }

      // 5. Turn Complete Signal
      if (serverContent?.turnComplete) {
        this.callbacks.onTurnComplete?.();
        this.emit("turnComplete");
        this.emit("turn_complete");
      }

      // Raw message hook
      this.callbacks.onRawMessage?.(msg);
      this.emit("rawMessage", msg);
    } catch (err) {
      console.error("❌ [GeminiLiveVoiceSession] Error parsing live message:", err);
      this._handleError(err);
    }
  }

  /**
   * Centralized safe error handler with rate-limit detection and key failover tagging
   * @private
   */
  _handleError(err) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const msg = errorObj.message || "";

    const isQuotaOrRateLimit =
      msg.includes("429") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      msg.includes("quota") ||
      msg.includes("Rate limit");

    if (isQuotaOrRateLimit && this.activeApiKey && geminiKeyManager) {
      try {
        geminiKeyManager.markRateLimited(this.activeApiKey, 60);
      } catch {
        // safe ignore
      }
    }

    if (typeof this.callbacks.onError === "function") {
      try {
        this.callbacks.onError(errorObj);
      } catch (cbErr) {
        console.error("❌ [GeminiLiveVoiceSession] Error inside onError callback:", cbErr);
      }
    }

    // Only emit 'error' if at least one event listener is registered to prevent Node crash
    if (this.listenerCount("error") > 0) {
      this.emit("error", errorObj);
    } else {
      console.warn("⚠️ [GeminiLiveVoiceSession] Unhandled session error:", errorObj.message);
    }
  }

  /**
   * Send 16-bit Linear PCM audio chunk (16kHz, mono) to Gemini Live
   * @param {string|Buffer|Uint8Array} pcm16kBase64 - Base64 encoded PCM data or raw Buffer/Uint8Array
   */
  sendAudioChunk(pcm16kBase64) {
    if (!this.session) {
      throw new Error("Cannot send audio chunk: Gemini Live session is not connected. Call start() first.");
    }

    let base64Payload = pcm16kBase64;
    if (Buffer.isBuffer(pcm16kBase64)) {
      base64Payload = pcm16kBase64.toString("base64");
    } else if (pcm16kBase64 instanceof Uint8Array) {
      base64Payload = Buffer.from(pcm16kBase64).toString("base64");
    }

    if (typeof base64Payload !== "string" || !base64Payload) {
      return;
    }

    this.session.sendRealtimeInput({
      audio: {
        data: base64Payload,
        mimeType: AUDIO_INPUT_FORMAT.mimeType,
      },
    });
  }

  /**
   * Notify Gemini that audio stream has ended (Hybrid VAD turn marker)
   */
  sendAudioStreamEnd() {
    if (!this.session) return;
    try {
      this.session.sendRealtimeInput({
        audioStreamEnd: true,
      });
    } catch (err) {
      this._handleError(err);
    }
  }

  /**
   * Send realtime text message into the active Live session
   * @param {string} text
   */
  sendTextMessage(text) {
    if (!this.session) {
      throw new Error("Cannot send text message: Gemini Live session is not connected.");
    }

    const trimmed = String(text || "").trim();
    if (!trimmed) return;

    this.session.sendRealtimeInput({
      text: trimmed,
    });
  }

  /**
   * Local interruption signal to clear audio queues and mark user activity start
   */
  interrupt() {
    this.callbacks.onInterrupted?.();
    this.emit("interrupted");

    if (this.session) {
      try {
        this.session.sendRealtimeInput({
          activityStart: {},
        });
      } catch {
        // safe fallback if activityStart is not supported by current server version
      }
    }
  }

  /**
   * Cleanly closes the active Gemini Live WebSocket connection
   */
  close() {
    this.isConnected = false;
    this.isConnecting = false;

    if (this.session) {
      try {
        this.session.close();
      } catch {
        // safe ignore during teardown
      }
      this.session = null;
    }

    this.callbacks.onClose?.({ reason: "Session closed by caller" });
    this.emit("close", { reason: "Session closed by caller" });
  }

  /**
   * Reconnects the session (useful for 10-minute session expiration or key failover)
   * @returns {Promise<Session>}
   */
  async reconnect() {
    this.close();

    // Rotate to next key if not explicitly pinned
    if (!this.explicitApiKey && geminiKeyManager) {
      this.activeApiKey = geminiKeyManager.getNextKey();
    }

    this.emit("reconnecting");
    return await this.start();
  }
}

/**
 * Factory helper function to create a GeminiLiveVoiceSession
 * @param {Object} options
 * @returns {GeminiLiveVoiceSession}
 */
export function createGeminiLiveSession(options = {}) {
  return new GeminiLiveVoiceSession(options);
}

export default GeminiLiveVoiceSession;
