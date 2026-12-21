import { useEffect, MutableRefObject, Dispatch, SetStateAction } from "react";
import { AudioStreamQueue } from "../utils/audioStreamQueue";
import { API_BASE } from "../../config";

export interface UseVoiceWebSocketParams {
  voiceWsRef: MutableRefObject<WebSocket | null>;
  activeAiMsgIdRef: MutableRefObject<string | null>;
  currentStreamTextRef: MutableRefObject<string>;
  audioQueueRef: MutableRefObject<AudioStreamQueue>;
  wsTurnHasAudioRef: MutableRefObject<boolean>;
  wsTurnCompletedRef: MutableRefObject<boolean>;
  activeModel: string;
  lastTtfa: number | null;
  setLastTtfa: Dispatch<SetStateAction<number | null>>;
  setIsAiLoading: Dispatch<SetStateAction<boolean>>;
  setActiveFactCheck: Dispatch<SetStateAction<any>>;
  setCurrentThinkingSteps: Dispatch<SetStateAction<any[]>>;
  setAiResponse: Dispatch<SetStateAction<string>>;
  setMessages: Dispatch<SetStateAction<any[]>>;
  setError: Dispatch<SetStateAction<string | null>>;
  speakAiResponse: (text: string) => void;
}

export function useVoiceWebSocket({
  voiceWsRef,
  activeAiMsgIdRef,
  currentStreamTextRef,
  audioQueueRef,
  wsTurnHasAudioRef,
  wsTurnCompletedRef,
  activeModel,
  lastTtfa,
  setLastTtfa,
  setIsAiLoading,
  setActiveFactCheck,
  setCurrentThinkingSteps,
  setAiResponse,
  setMessages,
  setError,
  speakAiResponse,
}: UseVoiceWebSocketParams) {
  useEffect(() => {
    if (typeof window === "undefined") return;

    let ws: WebSocket | null = null;
    let isDisposed = false;
    let wsUrl = "";
    try {
      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      let host = window.location.hostname + ":5000";
      if (API_BASE && API_BASE.startsWith("http")) {
        host = API_BASE.replace(/^https?:\/\//, "");
      }
      const isVercel = host.includes("vercel.app");
      if (isVercel) {
        console.log("ℹ️ [VOICE PIPELINE] Vercel cloud environment detected; streaming via real-time SSE pipeline.");
        return;
      }

      wsUrl = `${wsProto}//${host}/ws/voice`;
      ws = new WebSocket(wsUrl);
      voiceWsRef.current = ws;

      ws.onopen = () => {
        console.log("⚡ [FRONTEND WS] Connected to Chatly Voice WebSocket:", wsUrl);
        const token = localStorage.getItem("chatly_token");
        if (token) {
          ws?.send(JSON.stringify({ type: "auth", token }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "rag_grounded") {
            setMessages((prev) => {
              const activeId = activeAiMsgIdRef.current;
              if (!activeId) return prev;
              return prev.map((m) => (m.id === activeId ? { ...m, ragSource: msg.ragSource, groundingDetails: msg.groundingDetails } : m));
            });
          } else if (msg.type === "factcheck") {
            setActiveFactCheck(msg);
            setMessages((prev) => {
              const activeId = activeAiMsgIdRef.current;
              if (!activeId) return prev;
              return prev.map((m) => (m.id === activeId ? { ...m, factCheck: msg } : m));
            });
          } else if (msg.type === "token_delta") {
            currentStreamTextRef.current += msg.token;
            const full = currentStreamTextRef.current;
            setMessages((prev) => {
              const activeId = activeAiMsgIdRef.current;
              if (!activeId) return prev;
              const idx = prev.findIndex((m) => m.id === activeId);
              if (idx === -1) {
                return [
                  ...prev,
                  {
                    id: activeId,
                    sender: "ai",
                    text: full,
                    timestamp: new Date(),
                    model: activeModel,
                  },
                ];
              }
              const updated = [...prev];
              updated[idx] = { ...updated[idx], text: full };
              return updated;
            });
            setAiResponse(full);
          } else if (msg.type === "thinking_step") {
            setCurrentThinkingSteps((prev) => {
              const existingIdx = prev.findIndex((s) => s.stepIndex === msg.stepIndex);
              if (existingIdx !== -1) {
                const updated = [...prev];
                updated[existingIdx] = msg;
                return updated;
              }
              return [...prev, msg];
            });
          } else if (msg.type === "audio_chunk") {
            setIsAiLoading(false);
            if (!lastTtfa && msg.totalElapsedMs) {
              setLastTtfa(msg.totalElapsedMs);
            }
            if (msg.audio) {
              wsTurnHasAudioRef.current = true;
              audioQueueRef.current.enqueue(msg.audio, msg.format || "audio/wav", msg.text, msg.index);
            }
          } else if (msg.type === "turn_complete" || msg.type === "done") {
            setIsAiLoading(false);
            if (msg.firstAudioTimeMs) {
              setLastTtfa(msg.firstAudioTimeMs);
            }
            if (msg.factCheck) {
              setActiveFactCheck(msg.factCheck);
            }
            if (msg.thinkingSteps) {
              setCurrentThinkingSteps(msg.thinkingSteps);
            }
            const completeText = msg.reply || msg.fullText;
            if (completeText) {
              setAiResponse(completeText);
            }
            if (!wsTurnCompletedRef.current) {
              wsTurnCompletedRef.current = true;
              if (msg.audio && !wsTurnHasAudioRef.current) {
                wsTurnHasAudioRef.current = true;
                audioQueueRef.current.enqueue(msg.audio, msg.audioFormat || "audio/mp3", completeText, 0);
              } else if (
                !msg.audio &&
                !wsTurnHasAudioRef.current &&
                typeof msg.spokenSummary === "string" &&
                msg.spokenSummary.trim()
              ) {
                speakAiResponse(msg.spokenSummary.trim());
              }
            }
            wsTurnHasAudioRef.current = false;
            setMessages((prev) => {
              const activeId = activeAiMsgIdRef.current;
              if (!activeId) return prev;
              return prev.map((m) =>
                m.id === activeId
                  ? {
                      ...m,
                      text: completeText || m.text,
                      factCheck: msg.factCheck || m.factCheck,
                      thinkingSteps: msg.thinkingSteps || m.thinkingSteps,
                    }
                  : m
              );
            });
          } else if (msg.type === "quota_exceeded") {
            setIsAiLoading(false);
            setError(msg.message || "Usage limit reached.");
          } else if (msg.type === "error") {
            setIsAiLoading(false);
            setError(msg.message || msg.error || "An error occurred.");
          }
        } catch (_) {}
      };

      ws.onerror = () => {
        if (isDisposed) return;
        setIsAiLoading(false);
        console.warn("Voice WebSocket error — will fall back to SSE if socket closes:", {
          url: wsUrl,
          readyState: ws?.readyState,
        });
      };

      ws.onclose = (event) => {
        if (isDisposed) return;
        setIsAiLoading(false);
        if (!event.wasClean && event.code !== 1000 && event.code !== 1001) {
          console.warn("Voice WebSocket closed unexpectedly; SSE fallback active:", {
            url: wsUrl,
            code: event.code,
            reason: event.reason || "(none)",
            wasClean: event.wasClean,
          });
        }
      };
    } catch (err) {
      console.warn("Voice WebSocket init warning:", err);
    }

    return () => {
      isDisposed = true;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(1000, "component unmount");
          }
        } catch (_) {}
        if (voiceWsRef.current === ws) {
          voiceWsRef.current = null;
        }
      }
      audioQueueRef.current.stop();
    };
  }, [activeModel]);
}
