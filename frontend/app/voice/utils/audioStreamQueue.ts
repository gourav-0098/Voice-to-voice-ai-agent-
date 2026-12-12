export interface AudioChunkItem {
  audio: HTMLAudioElement;
  text: string;
  index: number;
  format: string;
}

/**
 * Pipelined Audio Stream Queue for Sub-300ms Seamless Voice Playback.
 * Ensures strict in-order sequential playback, zero freezing via playback watchdogs,
 * dynamic format handling (MP3 vs WAV), and smooth audio gap bridging.
 */
export class AudioStreamQueue {
  private chunksMap = new Map<number, AudioChunkItem>();
  private nextPlayIndex = 0;
  private isPlaying = false;
  private currentAudio: HTMLAudioElement | null = null;
  private watchdogTimer: any = null;
  private waitMissingTimer: any = null;
  public onStartSpeaking?: () => void;
  public onStopSpeaking?: () => void;
  public onChunkStart?: (chunk: { index: number; text: string }) => void;

  private volume: number = 1.0;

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

    if (this.onStartSpeaking) this.onStartSpeaking();
    if (this.onChunkStart) this.onChunkStart({ index: item.index, text: item.text });

    const advance = () => {
      this.clearWatchdog();
      item.audio.onended = null;
      item.audio.onerror = null;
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
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
        this.currentAudio.src = "";
      } catch (_) {}
      this.currentAudio = null;
    }
    this.isPlaying = false;
    this.nextPlayIndex = 0;
    if (this.onStopSpeaking) this.onStopSpeaking();
  }
}
