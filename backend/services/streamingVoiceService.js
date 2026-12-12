import WebSocket from "ws";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import aiService, { DEFAULT_SYSTEM_INSTRUCTION, trimToLastCompleteSentence } from "./aiService.js";
import { geminiKeyManager } from "./geminiKeyManager.js";
import { groqKeyManager, createGroqHttpError } from "./groqKeyManager.js";
import { systemSettingsService } from "./systemSettingsService.js";
import {
  resolveStreamingTimeouts,
  isProviderCircuitOpen,
  recordProviderFailure,
  readWithDeadline,
} from "./providerResilience.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env") });

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;
if (!DEEPGRAM_API_KEY) {
  console.warn("⚠️ [streamingVoiceService] DEEPGRAM_API_KEY is not configured in environment.");
}

// Clean text for speech synthesis (strip markdown, asterisks, brackets, latex)
export function cleanForVoice(text) {
  if (!text) return "";
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
    .replace(/Toolcode:[^\n.]*/gi, "")
    .replace(/\bprint\s*\([^)]*\)[.\s]*/gi, "")
    .replace(/\\\[|\\\]|\\\(|\\\)/g, "")
    .replace(/\\boxed\{([^}]+)\}/g, "$1")
    .replace(/\\sqrt\{([^}]+)\}/g, "square root of $1")
    .replace(/\\times/g, " times ")
    .replace(/\$+/g, "")
    .replace(/[*_#`~>]/g, "")
    .replace(/\[.*?\]\(.*?\)/g, "")
    .replace(/^\s*[-•*]\s+/gm, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Creates a streaming Deepgram WebSocket TTS session.
 * Streams synthesized linear16 binary audio chunks as text is fed into it.
 */
export function createDeepgramTtsStream(voiceModel = "aura-asteria-en", onAudioChunk, onDone, onError) {
  const model = voiceModel.startsWith("aura-") ? voiceModel : "aura-asteria-en";
  const dgWsUrl = `wss://api.deepgram.com/v1/speak?model=${encodeURIComponent(model)}&encoding=linear16&sample_rate=24000`;

  let ws = null;
  let isOpen = false;
  let isClosed = false;
  const pendingTextQueue = [];

  try {
    ws = new WebSocket(dgWsUrl, {
      headers: {
        Authorization: `Token ${DEEPGRAM_API_KEY}`,
      },
    });

    ws.on("open", () => {
      isOpen = true;
      while (pendingTextQueue.length > 0) {
        const text = pendingTextQueue.shift();
        ws.send(JSON.stringify({ type: "Speak", text }));
      }
    });

    ws.on("message", (data, isBinary) => {
      if (isBinary && onAudioChunk) {
        onAudioChunk(data);
      }
    });

    ws.on("close", () => {
      isClosed = true;
      if (onDone) onDone();
    });

    ws.on("error", (err) => {
      console.warn("⚠️ [DEEPGRAM WS TTS] Error:", err.message);
      if (onError) onError(err);
    });
  } catch (err) {
    if (onError) onError(err);
  }

  return {
    sendText(text) {
      if (!text || isClosed) return;
      if (isOpen && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "Speak", text }));
      } else {
        pendingTextQueue.push(text);
      }
    },
    flush() {
      if (isOpen && ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "Flush" }));
      }
    },
    close() {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "Close" }));
        setTimeout(() => {
          try {
            ws.terminate();
          } catch (_) {}
        }, 800);
      }
    },
  };
}

import { generateSpeech } from "./deepgramTtsService.js";

/**
 * Multi-engine synthesizer for single sentences or clauses.
 * Routes to Sarvam AI Bulbul (Hindi/Hinglish), Edge Neural (backup), or Deepgram (English).
 * Returns { audioBase64, format, text, model }.
 */
export async function synthesizeSentenceAudio(sentenceText, voiceModel = "aura-asteria-en") {
  const clean = cleanForVoice(sentenceText);
  if (!clean) return null;

  try {
    const result = await generateSpeech(clean, voiceModel);
    if (result && result.audioBase64) {
      return {
        audioBase64: result.audioBase64,
        format: result.format || (result.audioBase64.startsWith("//u") || result.format === "audio/mp3" ? "audio/mp3" : "audio/wav"),
        sizeBytes: result.audioBase64.length,
        text: clean,
        model: result.model || voiceModel,
      };
    }
  } catch (err) {
    console.warn(`⚠️ [STREAMING SYNTHESIS] Error for "${clean.slice(0, 30)}":`, err.message);
  }

  return null;
}

/**
 * Helper to identify natural sentence or clause boundary.
 * Supports English punctuation (. ? ! ;), Hindi/Devanagari danda (। ॥),
 * newlines, and clause breaking.
 */
function findSentenceBoundary(buffer) {
  // 1. Full stop punctuation including Devanagari danda: . ? ! ; \n । ॥
  const puncMatch = buffer.match(/([.?!;\n\u0964\u0965])(\s+|$)/);
  if (puncMatch && puncMatch.index !== undefined) {
    return puncMatch.index + puncMatch[1].length;
  }

  // 2. Clause break: comma after at least 7 words and 30 characters
  const words = buffer.trim().split(/\s+/);
  if (words.length >= 7 && buffer.length >= 30) {
    const commaMatch = buffer.match(/([,])\s+/);
    if (commaMatch && commaMatch.index !== undefined && commaMatch.index >= 18) {
      return commaMatch.index + 1;
    }
  }

  // 3. Overflow protection: If buffer exceeds 110 characters without punctuation, break on last space
  if (buffer.length > 110) {
    const lastSpace = buffer.lastIndexOf(" ");
    if (lastSpace > 40) {
      return lastSpace + 1;
    }
  }

  return -1;
}

/**
 * Streaming LLM Orchestrator
 * Streams tokens from Groq or Gemini, buffers into natural sentence chunks,
 * synthesizes sentences concurrently across Sarvam/Edge/Deepgram, and delivers
 * in-order audio chunks with zero SSE freezing.
 */
export async function streamVoiceResponse({
  prompt,
  history = [],
  systemInstruction = DEFAULT_SYSTEM_INSTRUCTION,
  voiceModel = "aura-asteria-en",
  forceGroq = false,
  maxTokens = 220,
  temperature = 0.8,
  skipAudio = false,
  ttftTimeoutMs: customTtftTimeoutMs = null,
  chunkStallTimeoutMs: customChunkStallTimeoutMs = null,
  circuitBreakerMs: customCircuitBreakerMs = null,
  onTokenDelta,
  onAudioChunk,
  onSentenceComplete,
}) {
  const { ttftTimeoutMs, chunkStallTimeoutMs } = resolveStreamingTimeouts({
    ttftTimeoutMs: customTtftTimeoutMs,
    chunkStallTimeoutMs: customChunkStallTimeoutMs,
  });
  const t0 = Date.now();
  let firstTokenTime = null;
  let firstAudioTime = null;
  let lastTtsSource = "none";
  let fullGeneratedText = "";
  let currentSentenceBuffer = "";
  let sentenceIndex = 0;
  let hitTokenCap = false;
  let activeProvider = forceGroq ? "groq" : "gemini";

  // In-order audio delivery sequencer
  const completedChunks = new Map();
  let nextEmitIndex = 0;
  const inFlightTasks = [];

  const flushOrderedChunks = () => {
    while (completedChunks.has(nextEmitIndex)) {
      const payload = completedChunks.get(nextEmitIndex);
      completedChunks.delete(nextEmitIndex);
      if (payload && onAudioChunk) {
        if (!firstAudioTime) {
          firstAudioTime = Date.now() - t0;
          console.log(`⚡⚡ [REAL-TIME STREAMING] Time-to-First-Audio: ${firstAudioTime}ms!`);
        }
        onAudioChunk(payload);
      }
      nextEmitIndex++;
    }
  };

  const dispatchSentenceSynthesis = (sentenceText) => {
    if (skipAudio) {
      if (onSentenceComplete) {
        onSentenceComplete({ index: sentenceIndex++, text: sentenceText });
      }
      return;
    }
    const clean = cleanForVoice(sentenceText);
    if (!clean || clean.length < 2) return;

    const sIndex = sentenceIndex++;
    const sStart = Date.now();

    const task = (async () => {
      try {
        const audioPayload = await synthesizeSentenceAudio(clean, voiceModel);
        if (audioPayload && audioPayload.audioBase64) {
          lastTtsSource = audioPayload.ttsSource || (audioPayload.format === "audio/wav" ? "deepgram" : "edge");
          completedChunks.set(sIndex, {
            index: sIndex,
            text: clean,
            audio: audioPayload.audioBase64,
            format: audioPayload.format || "audio/wav",
            ttsSource: lastTtsSource,
            latencyMs: Date.now() - sStart,
            totalElapsedMs: Date.now() - t0,
            model: audioPayload.model,
          });
        } else {
          completedChunks.set(sIndex, null);
        }
      } catch (err) {
        console.warn(`⚠️ [STREAMING TTS] Failed chunk #${sIndex}:`, err.message);
        completedChunks.set(sIndex, null);
      } finally {
        flushOrderedChunks();
        if (onSentenceComplete) {
          onSentenceComplete({ index: sIndex, text: clean });
        }
      }
    })();

    inFlightTasks.push(task);
  };

  const streamWithGroq = async () => {
    if (!groqKeyManager.hasConfiguredKey()) return false;
    if (isProviderCircuitOpen("groq")) {
      console.warn("⚡ [STREAMING] Skipping Groq stream because groq circuit breaker is open.");
      return false;
    }

    const fetchController = new AbortController();
    let ttftTimedOut = false;
    let ttftTimer = null;
    let reader = null;
    const tFetchStart = Date.now();

    try {
      const messages = [{ role: "system", content: systemInstruction }];
      for (const turn of history.slice(-8)) {
        const text = (turn.text || turn.content || (turn.parts && turn.parts[0]?.text) || "").trim();
        if (!text) continue;
        const role = (turn.sender === "user" || turn.role === "user") ? "user" : "assistant";
        messages.push({ role, content: text });
      }
      messages.push({ role: "user", content: prompt });

      ttftTimer = setTimeout(() => {
        ttftTimedOut = true;
        fetchController.abort();
      }, ttftTimeoutMs);

      const resp = await groqKeyManager.executeWithFailover(
        async (apiKey) => {
          try {
            const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
              },
              signal: fetchController.signal,
              body: JSON.stringify({
                model: "qwen/qwen3.8-27b",
                messages,
                stream: true,
                max_tokens: maxTokens,
                temperature,
              }),
            });

            if (!response.ok) {
              const errBody = await response.text().catch(() => "");
              throw createGroqHttpError(response.status, errBody, "Groq stream");
            }
            return response;
          } catch (innerErr) {
            if (ttftTimedOut) innerErr.isAttemptTimeout = true;
            throw innerErr;
          }
        },
        { signal: fetchController.signal }
      );

      // Keep the TTFT budget armed until the first non-empty token arrives; once it arrives, switch to 5s inter-chunk stall timeout.
      const ttftDeadline = tFetchStart + ttftTimeoutMs;
      reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let streamBuffer = "";
      let sawFirstToken = false;

      while (true) {
        const waitMs = sawFirstToken
          ? chunkStallTimeoutMs
          : Math.max(1, ttftDeadline - Date.now());
        const timeoutMsg = sawFirstToken
          ? `Groq stream stalled (no chunk for ${chunkStallTimeoutMs}ms)`
          : `Groq stream TTFT timeout after ${ttftTimeoutMs}ms`;

        const { done, value } = await readWithDeadline(reader, waitMs, timeoutMsg, {
          isStall: sawFirstToken,
        });
        if (done) break;
        streamBuffer += decoder.decode(value, { stream: true });

        const lines = streamBuffer.split("\n");
        streamBuffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data:")) continue;
          if (trimmed === "data: [DONE]") {
            if (ttftTimer) {
              clearTimeout(ttftTimer);
              ttftTimer = null;
            }
            return Boolean(fullGeneratedText.trim());
          }

          try {
            const json = JSON.parse(trimmed.slice(5).trim());
            if (json.choices?.[0]?.finish_reason === "length") {
              hitTokenCap = true;
            }
            const token = json.choices?.[0]?.delta?.content || "";
            if (token) {
              if (!sawFirstToken) {
                sawFirstToken = true;
                if (ttftTimer) {
                  clearTimeout(ttftTimer);
                  ttftTimer = null;
                }
              }
              if (!firstTokenTime) {
                firstTokenTime = Date.now() - t0;
              }
              fullGeneratedText += token;
              currentSentenceBuffer += token;

              if (onTokenDelta) {
                onTokenDelta(token);
              }

              const cutIdx = findSentenceBoundary(currentSentenceBuffer);
              if (cutIdx > 0) {
                const complete = currentSentenceBuffer.substring(0, cutIdx).trim();
                currentSentenceBuffer = currentSentenceBuffer.substring(cutIdx).trim();
                dispatchSentenceSynthesis(complete);
              }
            }
          } catch (_) {}
        }
      }
      return Boolean(fullGeneratedText.trim());
    } catch (groqErr) {
      if (reader) {
        await reader.cancel().catch(() => {});
      }
      fetchController.abort();
      const breakerOpts = customCircuitBreakerMs ? { durationMs: customCircuitBreakerMs } : {};
      if (ttftTimedOut || groqErr?.isStreamStall || groqErr?.isAttemptTimeout) {
        const reason = groqErr?.isStreamStall ? "stream_stall" : "stream_ttft_timeout";
        console.warn(`⚠️ [STREAMING] Groq ${reason}: ${groqErr.message}`);
        recordProviderFailure("groq", { reason, model: "qwen/qwen3.8-27b", ...breakerOpts });
        currentSentenceBuffer = "";
      } else {
        console.warn("⚠️ [STREAMING] Groq stream error:", groqErr.message);
        if (groqErr?.status === 429 || groqErr?.status >= 500 || groqErr?.name === "TypeError") {
          recordProviderFailure("groq", {
            reason: groqErr?.status === 429 ? "429" : `http_${groqErr?.status || "network"}`,
            model: "qwen/qwen3.8-27b",
            ...breakerOpts,
          });
        }
      }
      return false;
    } finally {
      if (ttftTimer) clearTimeout(ttftTimer);
    }
  };

  const streamWithGemini = async () => {
    if (isProviderCircuitOpen("gemini")) {
      console.warn("⚡ [STREAMING] Skipping Gemini stream because gemini circuit breaker is open.");
      return false;
    }
    try {
      const effectiveInstruction = typeof systemInstruction === "string" && systemInstruction.trim()
        ? systemInstruction
        : undefined;

      const aiRes = await aiService.generateAIResponse({
        prompt,
        history,
        systemInstruction: effectiveInstruction,
        voiceModel,
        forceGroq: false,
        maxTokens,
        temperature,
        isVoice: true,
      });

      if (aiRes && aiRes.reply) {
        activeProvider = aiRes.provider || "gemini";
        fullGeneratedText = aiRes.reply;
        if (onTokenDelta) onTokenDelta(aiRes.reply);
        const sentences = aiRes.reply.match(/[^.!?]+[.!?]+|\s*[^.!?]+$/g) || [aiRes.reply];
        for (const s of sentences) {
          if (s.trim()) dispatchSentenceSynthesis(s.trim());
        }
        return true;
      }
      return false;
    } catch (geminiErr) {
      console.warn("⚠️ [STREAMING] Gemini fallback error:", geminiErr.message);
      return false;
    }
  };

  let streamSuccess = false;

  // Strict Groq API preference for free / unauthenticated users with Gemini fallback
  if (forceGroq) {
    console.log("⚡ [STREAMING PIPELINE] Free tier: attempting Groq API streaming...");
    streamSuccess = await streamWithGroq();
    if (!streamSuccess) {
      console.warn("🔄 [STREAMING] Groq unavailable, falling back to Gemini key pool...");
      streamSuccess = await streamWithGemini();
    }
  } else {
    // Determine Primary Engine from System Settings (Gemini vs Groq)
    const primaryEngine = typeof systemSettingsService?.getPrimaryModel === "function"
      ? systemSettingsService.getPrimaryModel()
      : "gemini";

    console.log(`🎙️ [STREAMING PIPELINE] Primary Engine: ${primaryEngine.toUpperCase()}`);

    if (primaryEngine === "gemini") {
      // 1. Primary: Google Gemini (3-key failover pool, superior reasoning)
      streamSuccess = await streamWithGemini();
      // 2. Backup: Groq Cloud
      if (!streamSuccess) {
        console.warn("🔄 [STREAMING] Gemini primary failed, falling back to Groq backup...");
        streamSuccess = await streamWithGroq();
      }
    } else {
      // 1. Primary: Groq Cloud (Ultra-low latency)
      streamSuccess = await streamWithGroq();
      // 2. Backup: Google Gemini
      if (!streamSuccess) {
        console.warn("🔄 [STREAMING] Groq primary failed, falling back to Gemini backup...");
        streamSuccess = await streamWithGemini();
      }
    }
  }

  // Flush remaining buffer (skip incomplete trailing fragment if token cap was hit)
  if (currentSentenceBuffer.trim()) {
    const trimmedTail = hitTokenCap ? trimToLastCompleteSentence(currentSentenceBuffer) : currentSentenceBuffer.trim();
    if (trimmedTail && (!hitTokenCap || /[.?!\u0964\u0965]["'”’)]*$/.test(trimmedTail))) {
      dispatchSentenceSynthesis(trimmedTail);
    }
    currentSentenceBuffer = "";
  }

  // CRITICAL: Await all in-flight sentence syntheses so all chunks are delivered before SSE finishes
  if (inFlightTasks.length > 0) {
    await Promise.race([
      Promise.allSettled(inFlightTasks),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
    flushOrderedChunks();
  }

  let cleanFullText = cleanForVoice(fullGeneratedText);
  if (hitTokenCap) {
    cleanFullText = trimToLastCompleteSentence(cleanFullText);
  }
  return {
    fullText: cleanFullText,
    provider: activeProvider,
    hitTokenCap,
    firstTokenTimeMs: firstTokenTime || Date.now() - t0,
    firstAudioTimeMs: firstAudioTime || Date.now() - t0,
    totalLatencyMs: Date.now() - t0,
    sentenceCount: sentenceIndex,
    ttsSource: lastTtsSource,
  };
}

export default {
  cleanForVoice,
  createDeepgramTtsStream,
  synthesizeSentenceAudio,
  streamVoiceResponse,
};
