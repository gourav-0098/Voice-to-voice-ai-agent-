export interface AudioChunkItem {
  audio: HTMLAudioElement;
  text: string;
  index: number;
  format: string;
}

/**
 * Pipelined Audio Stream Queue for Sub-300ms Seamless Voice Playback.
 * Ensures strict in-order sequential playback, zero freezing via playback watchdogs,
 * dynamic format handling (MP3 vs WAV), smooth audio gap bridging, and a single
 * shared Web Audio AnalyserNode for genuine speaker-output visualization.
 */
export class AudioStreamQueue {
  private chunksMap = new Map<number, AudioChunkItem>();
  private nextPlayIndex = 0;
  private isPlaying = false;
  private currentAudio: HTMLAudioElement | null = null;
  private watchdogTimer: any = null;
  private waitMissingTimer: any = null;
  private audioContext: AudioContext | null = null;
  private analyserNode: AnalyserNode | null = null;
  private sourceNodes = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
  public onStartSpeaking?: () => void;
  public onStopSpeaking?: () => void;
  public onChunkStart?: (chunk: { index: number; text: string }) => void;

  private volume: number = 1.0;

  public getAnalyser(): AnalyserNode | null {
    return this.analyserNode;
  }

  private ensureAnalyser(): AnalyserNode | null {
    if (typeof window === "undefined") return null;
    try {
      if (!this.audioContext) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;
        this.audioContext = new AudioCtx();
      }
      if (!this.analyserNode && this.audioContext) {
        const analyser = this.audioContext.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.8;
        analyser.connect(this.audioContext.destination);
        this.analyserNode = analyser;
      }
      if (this.audioContext.state === "suspended") {
        this.audioContext.resume().catch(() => {});
      }
      return this.analyserNode;
    } catch (_) {
      return null;
    }
  }

  /**
   * Connects an HTMLAudioElement to the shared speaker AnalyserNode exactly once.
   * Safe to call in environments without Web Audio (returns null; playback continues).
   */
  public attachAudioElement(audio: HTMLAudioElement | null): AnalyserNode | null {
    if (!audio) return null;
    const analyser = this.ensureAnalyser();
    if (!analyser || !this.audioContext) return null;
    try {
      if (!this.sourceNodes.has(audio)) {
        const source = this.audioContext.createMediaElementSource(audio);
        source.connect(analyser);
        this.sourceNodes.set(audio, source);
      }
      return analyser;
    } catch (_) {
      return null;
    }
  }

  private detachAudioElement(audio: HTMLAudioElement | null) {
    if (!audio) return;
    const source = this.sourceNodes.get(audio);
    if (source) {
      try {
        source.disconnect();
      } catch (_) {}
      this.sourceNodes.delete(audio);
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.currentAudio) {
      try {
        this.currentAudio.volume = this.volume;
      } catch (_) {}
    }
    for (const item of this.chunksMap.values()) {
      try {
        item.audio.volume = this.volume;
      } catch (_) {}
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public reset(startIndex = 0) {
    this.stop();
    this.nextPlayIndex = startIndex;
    this.chunksMap.clear();
  }

  enqueue(base64Audio: string, format: string = "audio/wav", text: string = "", index: number = 0) {
    if (!base64Audio) return;

    try {
      let mime = format;
      if (!mime || mime === "linear16") mime = "audio/wav";
      if (base64Audio.startsWith("//u") || base64Audio.startsWith("/+M") || base64Audio.startsWith("SUQz")) {
        mime = "audio/mp3";
      }

      const audioSrc = `data:${mime};base64,${base64Audio}`;
      const audio = new Audio(audioSrc);
      audio.preload = "auto";
      audio.volume = this.volume;

      this.chunksMap.set(index, { audio, text, index, format: mime });

      if (!this.isPlaying) {
        this.checkAndPlayNext();
      }
    } catch (e) {
      console.warn("Failed to enqueue audio chunk:", e);
    }
  }

  private clearWatchdog() {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private clearWaitMissingTimer() {
    if (this.waitMissingTimer) {
      clearTimeout(this.waitMissingTimer);
      this.waitMissingTimer = null;
    }
  }

  private checkAndPlayNext() {
    this.clearWatchdog();
    this.clearWaitMissingTimer();

    if (this.chunksMap.has(this.nextPlayIndex)) {
      const nextItem = this.chunksMap.get(this.nextPlayIndex)!;
      this.chunksMap.delete(this.nextPlayIndex);
      this.playChunk(nextItem);
      return;
    }

    const availableIndices = Array.from(this.chunksMap.keys()).sort((a, b) => a - b);
    if (availableIndices.length > 0) {
      const lowestIndex = availableIndices[0];
      if (lowestIndex > this.nextPlayIndex) {
        this.waitMissingTimer = setTimeout(() => {
          console.warn(`⚠️ [AUDIO QUEUE] Skipped missing chunk #${this.nextPlayIndex} -> jumping to #${lowestIndex}`);
          this.nextPlayIndex = lowestIndex;
          this.checkAndPlayNext();
        }, 1200);
        return;
      }
    }

    this.isPlaying = false;
    this.currentAudio = null;
    if (this.onStopSpeaking) this.onStopSpeaking();
  }

  private playChunk(item: AudioChunkItem) {
    this.isPlaying = true;
    item.audio.volume = this.volume;
    this.currentAudio = item.audio;
    this.attachAudioElement(item.audio);

    if (this.onStartSpeaking) this.onStartSpeaking();
    if (this.onChunkStart) this.onChunkStart({ index: item.index, text: item.text });

    const advance = () => {
      this.clearWatchdog();
      item.audio.onended = null;
      item.audio.onerror = null;
      this.detachAudioElement(item.audio);
      this.nextPlayIndex++;
      this.checkAndPlayNext();
    };

    item.audio.onended = advance;
    item.audio.onerror = (e) => {
      console.warn(`⚠️ [AUDIO PLAYBACK] Chunk #${item.index} error:`, e);
      advance();
    };

    this.watchdogTimer = setTimeout(() => {
      console.warn(`⚠️ [AUDIO WATCHDOG] Chunk #${item.index} timed out, forcing advance`);
      try {
        item.audio.pause();
      } catch (_) {}
      advance();
    }, 12000);

    const playPromise = item.audio.play();
    if (playPromise !== undefined) {
      playPromise.catch((err) => {
        console.warn(`⚠️ [AUDIO PLAYBACK] Chunk #${item.index} play catch:`, err?.message || err);
        advance();
      });
    }
  }

  stop() {
    this.clearWatchdog();
    this.clearWaitMissingTimer();
    this.chunksMap.clear();

    if (this.currentAudio) {
      const audio = this.currentAudio;
      this.currentAudio = null;
      this.detachAudioElement(audio);
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.src = "";
      } catch (_) {}
    }
    this.isPlaying = false;
    this.nextPlayIndex = 0;
    if (this.onStopSpeaking) this.onStopSpeaking();
  }

  dispose() {
    this.stop();
    if (this.analyserNode) {
      try {
        this.analyserNode.disconnect();
      } catch (_) {}
      this.analyserNode = null;
    }
    if (this.audioContext) {
      try {
        this.audioContext.close().catch(() => {});
      } catch (_) {}
      this.audioContext = null;
    }
  }
}
