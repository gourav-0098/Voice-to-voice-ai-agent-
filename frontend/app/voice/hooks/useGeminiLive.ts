"use client";

/**
 * useGeminiLive Hook
 * frontend/app/voice/hooks/useGeminiLive.ts
 *
 * Exposes real-time bidirectional Gemini Live streaming over /ws/live.
 * Manages mic capture (16kHz PCM), speaker playback (24kHz PCM), instant interruption,
 * connection status, and live interim/final transcriptions.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { GeminiLiveClient, LiveConnectionState, GeminiLiveConfig } from "../services/geminiLiveClient";

export interface UseGeminiLiveOptions extends GeminiLiveConfig {
  onInterrupted?: () => void;
  onUserTranscript?: (transcript: string, isFinal: boolean) => void;
  onModelTranscript?: (transcript: string, isFinal: boolean) => void;
  onTurnComplete?: () => void;
  onError?: (err: string) => void;
}

export interface UseGeminiLiveReturn {
  connectionState: LiveConnectionState;
  isConnected: boolean;
  isConnecting: boolean;
  isListening: boolean;
  isMicMuted: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  error: string | null;
  userTranscript: string;
  modelTranscript: string;
  activeAnalyser: AnalyserNode | null;
  micAnalyser: AnalyserNode | null;
  speakerAnalyser: AnalyserNode | null;

  connect: () => Promise<void>;
  disconnect: () => void;
  startRecording: () => Promise<boolean>;
  stopRecording: () => void;
  toggleMute: () => boolean;
  interrupt: () => void;
  sendTextMessage: (text: string) => void;
  setVolume: (volume: number) => void;
  clearTranscripts: () => void;
}

export function useGeminiLive(options: UseGeminiLiveOptions = {}): UseGeminiLiveReturn {
  const [connectionState, setConnectionState] = useState<LiveConnectionState>("disconnected");
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [userTranscript, setUserTranscript] = useState<string>("");
  const [modelTranscript, setModelTranscript] = useState<string>("");

  const clientRef = useRef<GeminiLiveClient | null>(null);
  const optionsRef = useRef<UseGeminiLiveOptions>(options);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  // Initialize client once
  if (!clientRef.current && typeof window !== "undefined") {
    clientRef.current = new GeminiLiveClient(
      {
        wsUrl: options.wsUrl,
        persona: options.persona,
        voiceModel: options.voiceModel,
        language: options.language,
        token: options.token,
      },
      {
        onConnectionStateChange: (state) => {
          setConnectionState(state);
          if (state === "connected") {
            setError(null);
          }
        },
        onListeningChange: (listening) => setIsListening(listening),
        onSpeakingChange: (speaking) => setIsSpeaking(speaking),
        onProcessingChange: (processing) => setIsProcessing(processing),
        onMuteChange: (muted) => setIsMicMuted(muted),
        onUserTranscript: (transcript, isFinal) => {
          setUserTranscript((prev) => (isFinal ? transcript : prev + transcript));
          optionsRef.current.onUserTranscript?.(transcript, isFinal);
        },
        onModelTranscript: (transcript, isFinal) => {
          setModelTranscript((prev) => (isFinal ? transcript : prev + transcript));
          optionsRef.current.onModelTranscript?.(transcript, isFinal);
        },
        onInterrupted: () => {
          optionsRef.current.onInterrupted?.();
        },
        onTurnComplete: () => {
          setIsProcessing(false);
          optionsRef.current.onTurnComplete?.();
        },
        onError: (err) => {
          setError(err);
          optionsRef.current.onError?.(err);
        },
      }
    );
  }

  // Update dynamic properties when options change
  useEffect(() => {
    if (clientRef.current) {
      clientRef.current.updateConfig({
        persona: options.persona,
        voiceModel: options.voiceModel,
        language: options.language,
        token: options.token,
        wsUrl: options.wsUrl,
      });
    }
  }, [options.persona, options.voiceModel, options.language, options.token, options.wsUrl]);

  // Teardown on unmount
  useEffect(() => {
    return () => {
      if (clientRef.current) {
        clientRef.current.disconnect();
        clientRef.current = null;
      }
    };
  }, []);

  const connect = useCallback(async () => {
    if (clientRef.current) {
      await clientRef.current.connect();
    }
  }, []);

  const disconnect = useCallback(() => {
    if (clientRef.current) {
      clientRef.current.disconnect();
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (!clientRef.current) return false;
    const ok = await clientRef.current.startAudioCapture();
    return ok;
  }, []);

  const stopRecording = useCallback(() => {
    if (clientRef.current) {
      clientRef.current.stopAudioCapture();
    }
  }, []);

  const toggleMute = useCallback(() => {
    if (!clientRef.current) return false;
    return clientRef.current.toggleMute();
  }, []);

  const interrupt = useCallback(() => {
    if (clientRef.current) {
      clientRef.current.handleInterruption();
    }
  }, []);

  const sendTextMessage = useCallback((text: string) => {
    if (clientRef.current) {
      clientRef.current.sendTextMessage(text);
    }
  }, []);

  const setVolume = useCallback((vol: number) => {
    if (clientRef.current) {
      clientRef.current.setVolume(vol);
    }
  }, []);

  const clearTranscripts = useCallback(() => {
    setUserTranscript("");
    setModelTranscript("");
  }, []);

  const micAnalyser = clientRef.current?.getMicAnalyser() || null;
  const speakerAnalyser = clientRef.current?.getSpeakerAnalyser() || null;
  const activeAnalyser = isSpeaking ? speakerAnalyser : isListening ? micAnalyser : null;

  return {
    connectionState,
    isConnected: connectionState === "connected",
    isConnecting: connectionState === "connecting" || connectionState === "reconnecting",
    isListening,
    isMicMuted,
    isSpeaking,
    isProcessing,
    error,
    userTranscript,
    modelTranscript,
    activeAnalyser,
    micAnalyser,
    speakerAnalyser,

    connect,
    disconnect,
    startRecording,
    stopRecording,
    toggleMute,
    interrupt,
    sendTextMessage,
    setVolume,
    clearTranscripts,
  };
}

export default useGeminiLive;
