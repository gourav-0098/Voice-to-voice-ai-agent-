import { useCallback, MutableRefObject, Dispatch, SetStateAction } from "react";

export interface UseVoiceSpeechRecognitionParams {
  selectedLanguageRef: MutableRefObject<string>;
  isAiSpeakingRef: MutableRefObject<boolean>;
  currentQueryRef: MutableRefObject<string>;
  silenceTimeoutRef: MutableRefObject<any>;
  hadErrorRef: MutableRefObject<boolean>;
  listeningRef: MutableRefObject<boolean>;
  manuallyStoppedRef: MutableRefObject<boolean>;
  setListening: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setInterimText: Dispatch<SetStateAction<string>>;
  getAudioContext: () => AudioContext | null;
  finalizeAndSendSpeech: () => void;
}

export function useVoiceSpeechRecognition({
  selectedLanguageRef,
  isAiSpeakingRef,
  currentQueryRef,
  silenceTimeoutRef,
  hadErrorRef,
  listeningRef,
  manuallyStoppedRef,
  setListening,
  setError,
  setInterimText,
  getAudioContext,
  finalizeAndSendSpeech,
}: UseVoiceSpeechRecognitionParams) {
  return useCallback(() => {
    if (typeof window === "undefined") return null;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) return null;

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      const activeLang = selectedLanguageRef.current;
      recognition.lang =
        activeLang === "hi"
          ? "hi-IN"
          : activeLang === "en"
          ? "en-IN"
          : (typeof navigator !== "undefined" && navigator.language?.startsWith("hi") ? "hi-IN" : "en-IN");
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setListening(true);
        listeningRef.current = true;
        setError(null);
        getAudioContext();
      };

      recognition.onresult = (event: any) => {
        if (isAiSpeakingRef.current) {
          return;
        }

        let fullFinal = "";
        let currentInterim = "";

        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0]?.transcript || "";

          if (result.isFinal) {
            fullFinal += transcript + " ";
          } else {
            currentInterim += transcript;
          }
        }

        const combinedText = `${fullFinal} ${currentInterim}`.replace(/\s+/g, " ").trim();
        if (combinedText) {
          currentQueryRef.current = combinedText;
          setInterimText(combinedText);

          if (silenceTimeoutRef.current) {
            clearTimeout(silenceTimeoutRef.current);
            silenceTimeoutRef.current = null;
          }

          const lastResult = event.results[event.results.length - 1];
          const isTerminal = /[.?!]$/.test(combinedText) || (lastResult && lastResult.isFinal);
          const dynamicSilenceMs = isTerminal ? 700 : 1200;

          silenceTimeoutRef.current = setTimeout(() => {
            finalizeAndSendSpeech();
          }, dynamicSilenceMs);
        }
      };

      recognition.onerror = (event: any) => {
        hadErrorRef.current = true;
        switch (event.error) {
          case "no-speech":
            hadErrorRef.current = false;
            break;
          case "not-allowed":
          case "service-not-allowed":
            setError("Microphone permission denied. Please allow microphone access in your browser settings.");
            setListening(false);
            listeningRef.current = false;
            break;
          case "audio-capture":
            setError("No microphone found. Please connect an audio input device.");
            setListening(false);
            listeningRef.current = false;
            break;
          case "network":
            console.warn("Speech recognition network notice; server STT fallback will handle audio.");
            break;
          default:
            console.warn("Speech recognition notice:", event.error);
            break;
        }
      };

      recognition.onend = () => {
        if (currentQueryRef.current.trim()) {
          finalizeAndSendSpeech();
          return;
        }

        if (listeningRef.current && !manuallyStoppedRef.current && !hadErrorRef.current) {
          try {
            recognition.start();
            return;
          } catch (_) {}
        }
        setListening(false);
        listeningRef.current = false;
      };

      return recognition;
    } catch (err: any) {
      console.error("Failed to create SpeechRecognition:", err);
      return null;
    }
  }, [getAudioContext, finalizeAndSendSpeech]);
}
