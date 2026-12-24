/**
 * Gemini Live Client for Real-Time Duplex Voice (/ws/live)
 * frontend/app/voice/services/geminiLiveClient.ts
 *
 * Implements:
 * - 16kHz Linear PCM Audio Capture with hardware echo cancellation & dynamic resampling
 * - 24kHz Linear PCM Audio Playback with scheduled seamless queueing
 * - Sub-millisecond interruption handling (instant stop, queue purge, pointer reset)
 * - Hybrid Voice Activity Detection with automatic silence detection (audio_stream_end)
 * - State management: connection, mic, playback, live transcripts
 */

import { downsampleTo16k, int16ToBase64, base64ToInt16, int16ToFloat32, computeRms } from "../utils/pcmAudio";

export type LiveConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

export interface GeminiLiveConfig {
  wsUrl?: string;
  persona?: string;
  voiceModel?: string;
  language?: string;
  token?: string | null;
  autoReconnect?: boolean;
  maxReconnectAttempts?: number;
}

export interface GeminiLiveCallbacks {
  onConnectionStateChange?: (state: LiveConnectionState) => void;
  onListeningChange?: (isListening: boolean) => void;
  onSpeakingChange?: (isSpeaking: boolean) => void;
  onProcessingChange?: (isProcessing: boolean) => void;
  onMuteChange?: (isMuted: boolean) => void;
  onUserTranscript?: (transcript: string, isFinal: boolean) => void;
  onModelTranscript?: (transcript: string, isFinal: boolean) => void;
  onInterrupted?: () => void;
  onTurnComplete?: () => void;
  onError?: (error: string) => void;
}

export class GeminiLiveClient {
  private config: GeminiLiveConfig;
  private callbacks: GeminiLiveCallbacks;

  // Connection
  private ws: WebSocket | null = null;
  private connectionState: LiveConnectionState = "disconnected";
  private reconnectAttempts = 0;
  private reconnectTimer: any = null;
  private shouldReconnect = false;

  // Audio Capture (Mic -> 16kHz PCM)
  private micStream: MediaStream | null = null;
  private micAudioContext: AudioContext | null = null;
  private micSourceNode: MediaStreamAudioSourceNode | null = null;
  private scriptProcessorNode: ScriptProcessorNode | null = null;
  private micAnalyserNode: AnalyserNode | null = null;
  private isListening = false;
  private isMuted = false;

  // VAD & Silence Detection
  private isVocalizing = false;
  private lastVocalTime = 0;
  private silenceCheckTimer: any = null;
  private static readonly SILENCE_THRESHOLD_RMS = 0.012;
  private static readonly SILENCE_DURATION_MS = 1200;

  // Audio Playback (24kHz PCM -> Speaker)
  private playbackAudioContext: AudioContext | null = null;
  private speakerAnalyserNode: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private scheduledPlaybackTime = 0;
  private isSpeaking = false;
  private isProcessing = false;
  private volume = 1.0;

  // Transcripts
  private currentUserTranscript = "";
  private currentModelTranscript = "";

  constructor(config: GeminiLiveConfig = {}, callbacks: GeminiLiveCallbacks = {}) {
    this.config = {
      autoReconnect: true,
      maxReconnectAttempts: 5,
      ...config,
    };
    this.callbacks = callbacks;
  }

  public updateConfig(newConfig: Partial<GeminiLiveConfig>) {
    this.config = { ...this.config, ...newConfig };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendSetup();
    }
  }

  public setCallbacks(callbacks: GeminiLiveCallbacks) {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  public getConnectionState(): LiveConnectionState {
    return this.connectionState;
  }

  public getIsListening(): boolean {
    return this.isListening;
  }

  public getIsSpeaking(): boolean {
    return this.isSpeaking;
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public getMicAnalyser(): AnalyserNode | null {
    return this.micAnalyserNode;
  }

  public getSpeakerAnalyser(): AnalyserNode | null {
    return this.speakerAnalyserNode;
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode) {
      try {
        this.gainNode.gain.setValueAtTime(this.volume, this.playbackAudioContext?.currentTime || 0);
      } catch (_) {}
    }
  }

  // =========================================================================
  // Connection Management
  // =========================================================================

  private isServerlessWsHost(): boolean {
    if (this.config.wsUrl) return false;
    const envApiBase = process.env.NEXT_PUBLIC_API_URL || "";
    const envWsUrl = process.env.NEXT_PUBLIC_WS_URL || "";
    if (envWsUrl) return false;
    if (envApiBase.includes("vercel.app")) return true;
    return typeof window !== "undefined" && window.location.hostname.includes("vercel.app") && !envApiBase;
  }

  public async connect(): Promise<void> {
    if (typeof window === "undefined") return;
    if (this.isServerlessWsHost()) {
      // Vercel Serverless Functions do not support persistent WebSockets (/ws/live).
      this.shouldReconnect = false;
      this.setConnectionState("disconnected");
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.shouldReconnect = true;
    this.setConnectionState(this.reconnectAttempts > 0 ? "reconnecting" : "connecting");

    const wsUrl = this.buildWsUrl();
    try {
      this.ws = new WebSocket(wsUrl);
      this.ws.binaryType = "arraybuffer";

      this.ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setConnectionState("connected");
        this.sendSetup();
      };

      this.ws.onmessage = (event) => {
        this.handleMessage(event);
      };

      this.ws.onerror = (e) => {
        console.warn("⚠️ [GEMINI LIVE WS] WebSocket error:", e);
      };

      this.ws.onclose = (event) => {
        this.handleClose(event);
      };
    } catch (err: any) {
      console.error("❌ [GEMINI LIVE WS] Connection failed:", err);
      this.setConnectionState("error");
      this.callbacks.onError?.(err?.message || "Failed to connect to Gemini Live");
      this.scheduleReconnect();
    }
  }

  public disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.stopAudioCapture();
    this.stopAudioPlayback();

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch (_) {}
      this.ws = null;
    }

    this.setConnectionState("disconnected");
    this.setIsListening(false);
    this.setIsSpeaking(false);
    this.setIsProcessing(false);
  }

  private buildWsUrl(): string {
    if (this.config.wsUrl) return this.config.wsUrl;
    const envWsUrl = process.env.NEXT_PUBLIC_WS_URL;
    if (envWsUrl) return envWsUrl.replace(/\/$/, "") + "/ws/live";
    const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
    const proto = isHttps ? "wss:" : "ws:";
    let host = typeof window !== "undefined" ? window.location.hostname + ":5000" : "localhost:5000";
    const envApiBase = process.env.NEXT_PUBLIC_API_URL;
    if (envApiBase && envApiBase.startsWith("http")) {
      host = envApiBase.replace(/^https?:\/\//, "");
    }
    return `${proto}//${host}/ws/live`;
  }

  private sendSetup(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const token = this.config.token || (typeof window !== "undefined" ? localStorage.getItem("chatly_token") : null);

    const setupMsg = {
      type: "init",
      mode: "PERSONA",
      persona: this.config.persona || "conversational",
      voice: this.config.voiceModel || "sarvam-priya",
      voiceModel: this.config.voiceModel || "sarvam-priya",
      language: this.config.language || "hi",
      token,
    };

    try {
      this.ws.send(JSON.stringify(setupMsg));
      if (token) {
        this.ws.send(JSON.stringify({ type: "auth", token }));
      }
    } catch (e) {
      console.warn("⚠️ [GEMINI LIVE] Failed to send setup payload:", e);
    }
  }

  private handleClose(event: CloseEvent): void {
    this.stopAudioPlayback();
    if (this.shouldReconnect && this.config.autoReconnect) {
      this.scheduleReconnect();
    } else {
      this.setConnectionState("disconnected");
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return;
    const maxAttempts = this.config.maxReconnectAttempts ?? 5;
    if (this.reconnectAttempts >= maxAttempts) {
      this.setConnectionState("error");
      this.callbacks.onError?.("Gemini Live connection lost. Max reconnection attempts reached.");
      return;
    }

    this.reconnectAttempts++;
    this.setConnectionState("reconnecting");
    const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 8000);
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  private setConnectionState(state: LiveConnectionState): void {
    this.connectionState = state;
    this.callbacks.onConnectionStateChange?.(state);
  }

  // =========================================================================
  // Incoming Message & Audio Processing
  // =========================================================================

  private handleMessage(event: MessageEvent): void {
    // 1. Handle binary PCM chunk (24kHz 16-bit mono)
    if (event.data instanceof ArrayBuffer) {
      const pcm16 = new Int16Array(event.data);
      this.enqueuePcmChunk(pcm16);
      return;
    }

    // 2. Handle JSON messages
    try {
      const msg = typeof event.data === "string" ? JSON.parse(event.data) : null;
      if (!msg) return;

      switch (msg.type) {
        case "audio_chunk":
        case "audio": {
          const rawBase64 = msg.data || msg.audio;
          if (rawBase64) {
            const pcm16 = base64ToInt16(rawBase64);
            this.enqueuePcmChunk(pcm16);
          }
          break;
        }

        case "interrupted":
        case "interruption": {
          this.handleInterruption();
          break;
        }

        case "output_transcript": {
          const text = msg.text || "";
          const isFinal = Boolean(msg.isFinal);
          this.currentModelTranscript = isFinal ? text : (this.currentModelTranscript + text);
          this.callbacks.onModelTranscript?.(text, isFinal);
          break;
        }

        case "input_transcript": {
          const text = msg.text || "";
          const isFinal = Boolean(msg.isFinal);
          this.currentUserTranscript = isFinal ? text : (this.currentUserTranscript + text);
          this.callbacks.onUserTranscript?.(text, isFinal);
          break;
        }

        case "ready": {
          this.setConnectionState("connected");
          break;
        }

        case "quota_exceeded": {
          this.setIsProcessing(false);
          this.callbacks.onError?.(msg.message || "Voice quota exceeded");
          break;
        }

        case "transcript": {
          const role = msg.role || "model";
          const text = msg.text || "";
          const isFinal = Boolean(msg.isFinal);
          if (role === "user") {
            this.currentUserTranscript = isFinal ? text : (this.currentUserTranscript + text);
            this.callbacks.onUserTranscript?.(text, isFinal);
          } else {
            this.currentModelTranscript = isFinal ? text : (this.currentModelTranscript + text);
            this.callbacks.onModelTranscript?.(text, isFinal);
          }
          break;
        }

        case "token_delta": {
          const token = msg.token || "";
          this.currentModelTranscript += token;
          this.callbacks.onModelTranscript?.(token, false);
          break;
        }

        case "turn_complete":
        case "done": {
          this.setIsProcessing(false);
          this.callbacks.onTurnComplete?.();
          break;
        }

        case "status": {
          if (msg.status === "processing" || msg.status === "thinking") {
            this.setIsProcessing(true);
          } else if (msg.status === "idle") {
            this.setIsProcessing(false);
          }
          break;
        }

        case "error": {
          this.setIsProcessing(false);
          this.callbacks.onError?.(msg.message || msg.error || "Gemini Live error");
          break;
        }

        default:
          if (msg.interrupted) {
            this.handleInterruption();
          } else if (msg.audio) {
            const pcm16 = base64ToInt16(msg.audio);
            this.enqueuePcmChunk(pcm16);
          }
          break;
      }
    } catch (e) {
      console.warn("⚠️ [GEMINI LIVE] Message parse error:", e);
    }
  }

  // =========================================================================
  // Audio Capture (Mic -> 16kHz PCM)
  // =========================================================================

  public async startAudioCapture(): Promise<boolean> {
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onError?.("Microphone API is not supported in this browser.");
      return false;
    }

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("Web Audio API is not supported.");
      }

      this.micAudioContext = new AudioCtx();
      if (this.micAudioContext.state === "suspended") {
        await this.micAudioContext.resume().catch(() => {});
      }

      this.micSourceNode = this.micAudioContext.createMediaStreamSource(this.micStream);

      // Mic Analyser for Visualizer
      this.micAnalyserNode = this.micAudioContext.createAnalyser();
      this.micAnalyserNode.fftSize = 256;
      this.micAnalyserNode.smoothingTimeConstant = 0.8;
      this.micSourceNode.connect(this.micAnalyserNode);

      // ScriptProcessorNode for real-time downsampling to 16kHz PCM
      // Buffer size 2048 gives ~42ms audio frames at 48kHz for low-latency streaming
      this.scriptProcessorNode = this.micAudioContext.createScriptProcessor(2048, 1, 1);
      const inputSampleRate = this.micAudioContext.sampleRate;

      this.scriptProcessorNode.onaudioprocess = (e: AudioProcessingEvent) => {
        if (!this.isListening || this.isMuted) return;

        const inputChannelData = e.inputBuffer.getChannelData(0);

        // Calculate RMS for Voice Activity & Silence Detection
        const rms = computeRms(inputChannelData);
        this.processVad(rms);

        // Downsample to 16kHz 16-bit Linear PCM
        const pcm16 = downsampleTo16k(inputChannelData, inputSampleRate);
        const base64Chunk = int16ToBase64(pcm16);

        // Stream audio chunk to /ws/live
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send(
              JSON.stringify({
                type: "audio_chunk",
                data: base64Chunk,
                mimeType: "audio/pcm;rate=16000",
              })
            );
          } catch (err) {
            console.warn("⚠️ [GEMINI LIVE] Audio send error:", err);
          }
        }
      };

      this.micSourceNode.connect(this.scriptProcessorNode);
      // Connect to destination via silent dummy gain to keep onaudioprocess running across browsers
      const zeroGain = this.micAudioContext.createGain();
      zeroGain.gain.value = 0;
      this.scriptProcessorNode.connect(zeroGain);
      zeroGain.connect(this.micAudioContext.destination);

      this.setIsListening(true);
      return true;
    } catch (err: any) {
      console.error("❌ [GEMINI LIVE] Microphone access error:", err);
      this.callbacks.onError?.(
        err.name === "NotAllowedError" || err.name === "PermissionDeniedError"
          ? "Microphone permission was denied. Please allow microphone access."
          : "Could not access microphone."
      );
      return false;
    }
  }

  public stopAudioCapture(): void {
    if (this.silenceCheckTimer) {
      clearTimeout(this.silenceCheckTimer);
      this.silenceCheckTimer = null;
    }

    if (this.scriptProcessorNode) {
      try {
        this.scriptProcessorNode.disconnect();
        this.scriptProcessorNode.onaudioprocess = null;
      } catch (_) {}
      this.scriptProcessorNode = null;
    }

    if (this.micSourceNode) {
      try {
        this.micSourceNode.disconnect();
      } catch (_) {}
      this.micSourceNode = null;
    }

    if (this.micAnalyserNode) {
      try {
        this.micAnalyserNode.disconnect();
      } catch (_) {}
      this.micAnalyserNode = null;
    }

    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }

    if (this.micAudioContext) {
      try {
        this.micAudioContext.close().catch(() => {});
      } catch (_) {}
      this.micAudioContext = null;
    }

    this.sendAudioStreamEnd();
    this.setIsListening(false);
  }

  public setMute(muted: boolean): void {
    this.isMuted = muted;
    this.callbacks.onMuteChange?.(muted);
    if (muted) {
      this.sendAudioStreamEnd();
    }
  }

  public toggleMute(): boolean {
    const next = !this.isMuted;
    this.setMute(next);
    return next;
  }

  private processVad(rms: number): void {
    const now = Date.now();
    if (rms > GeminiLiveClient.SILENCE_THRESHOLD_RMS) {
      this.isVocalizing = true;
      this.lastVocalTime = now;
      if (this.silenceCheckTimer) {
        clearTimeout(this.silenceCheckTimer);
        this.silenceCheckTimer = null;
      }
    } else if (this.isVocalizing && now - this.lastVocalTime > GeminiLiveClient.SILENCE_DURATION_MS) {
      // User finished speaking, send audio_stream_end for zero-latency turn transition
      this.isVocalizing = false;
      this.sendAudioStreamEnd();
    }
  }

  public sendAudioStreamEnd(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: "audio_stream_end" }));
      } catch (_) {}
    }
  }

  // =========================================================================
  // Audio Playback (24kHz PCM -> Speaker)
  // =========================================================================

  private initPlaybackAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.playbackAudioContext) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      // Initialize Web Audio API AudioContext for 24kHz PCM output
      this.playbackAudioContext = new AudioCtx({ sampleRate: 24000 });
      this.scheduledPlaybackTime = this.playbackAudioContext.currentTime;

      // Master Gain Node for volume control
      this.gainNode = this.playbackAudioContext.createGain();
      this.gainNode.gain.setValueAtTime(this.volume, this.playbackAudioContext.currentTime);

      // Speaker Analyser for Visualizer
      this.speakerAnalyserNode = this.playbackAudioContext.createAnalyser();
      this.speakerAnalyserNode.fftSize = 256;
      this.speakerAnalyserNode.smoothingTimeConstant = 0.8;

      this.gainNode.connect(this.speakerAnalyserNode);
      this.speakerAnalyserNode.connect(this.playbackAudioContext.destination);
    }

    if (this.playbackAudioContext.state === "suspended") {
      this.playbackAudioContext.resume().catch(() => {});
    }
    return this.playbackAudioContext;
  }

  private enqueuePcmChunk(pcm16: Int16Array): void {
    if (!pcm16 || pcm16.length === 0) return;
    const ctx = this.initPlaybackAudioContext();
    if (!ctx || !this.gainNode) return;

    // Convert Int16 PCM samples to Float32 [-1.0, 1.0]
    const float32 = int16ToFloat32(pcm16);

    // Create 24kHz Mono AudioBuffer
    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.gainNode);

    // Dynamic queue scheduling with 20ms lead time to eliminate audio jitter
    const now = ctx.currentTime;
    const startTime = Math.max(this.scheduledPlaybackTime, now + 0.02);
    source.start(startTime);
    this.scheduledPlaybackTime = startTime + audioBuffer.duration;

    this.activeSources.add(source);
    this.setIsSpeaking(true);

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.scheduledPlaybackTime <= (this.playbackAudioContext?.currentTime || 0) + 0.05) {
        this.setIsSpeaking(false);
      }
    };
  }

  /**
   * Immediate interruption: Stops active audio source nodes, clears queue,
   * resets playback time pointer, and notifies UI.
   */
  public handleInterruption(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch (_) {}
    }
    this.activeSources.clear();

    if (this.playbackAudioContext) {
      this.scheduledPlaybackTime = this.playbackAudioContext.currentTime;
    }
    this.setIsSpeaking(false);
    this.setIsProcessing(false);
    this.callbacks.onInterrupted?.();
  }

  public stopAudioPlayback(): void {
    this.handleInterruption();
    if (this.playbackAudioContext) {
      try {
        this.playbackAudioContext.close().catch(() => {});
      } catch (_) {}
      this.playbackAudioContext = null;
      this.speakerAnalyserNode = null;
      this.gainNode = null;
    }
  }

  // =========================================================================
  // User Speech / Text Input
  // =========================================================================

  public sendTextMessage(text: string): void {
    if (!text || !text.trim() || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.setIsProcessing(true);

    try {
      this.ws.send(
        JSON.stringify({
          type: "text",
          text: text.trim(),
          persona: this.config.persona,
          voice: this.config.voiceModel,
          language: this.config.language,
        })
      );
    } catch (e) {
      console.warn("⚠️ [GEMINI LIVE] Failed to send text input:", e);
      this.setIsProcessing(false);
    }
  }

  // =========================================================================
  // State Setters
  // =========================================================================

  private setIsListening(listening: boolean): void {
    if (this.isListening !== listening) {
      this.isListening = listening;
      this.callbacks.onListeningChange?.(listening);
    }
  }

  private setIsSpeaking(speaking: boolean): void {
    if (this.isSpeaking !== speaking) {
      this.isSpeaking = speaking;
      this.callbacks.onSpeakingChange?.(speaking);
    }
  }

  private setIsProcessing(processing: boolean): void {
    if (this.isProcessing !== processing) {
      this.isProcessing = processing;
      this.callbacks.onProcessingChange?.(processing);
    }
  }
}

export default GeminiLiveClient;
