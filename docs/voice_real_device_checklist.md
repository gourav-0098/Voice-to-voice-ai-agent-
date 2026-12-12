# Chatly Real-Device Voice Verification Checklist

Run both **PERSONA (`/ws/live`)** and **RESEARCH (`/ws/voice`)** on:
1. **Desktop Chrome** — without headphones (speakers) and with headphones.
2. **Android Chrome (mid-range phone)** — without headphones (speakerphone) and with headphones.

## Checks & Measurements to Record
| Check | Desktop (No HP) | Desktop (HP) | Android (No HP) | Android (HP) |
|---|---|---|---|---|
| **1. Echo / Self-interruption** (does AI audio trigger mic?) | [ ] | [ ] | [ ] | [ ] |
| **2. Interruption-to-silence latency (ms)** (barge-in stop time) | ___ ms | ___ ms | ___ ms | ___ ms |
| **3. Time to first audio (ms)** (mic stop -> first audible sound) | ___ ms | ___ ms | ___ ms | ___ ms |
| **4. TTS fallback behavior** (Deepgram WAV vs `speechSynthesis` fallback, no double playback) | [ ] | [ ] | [ ] | [ ] |
| **5. Next turn readiness** (UI exits loading/speaking cleanly) | [ ] | [ ] | [ ] | [ ] |

## Console Logging Helper
Use `voiceLatencyLogger` (`frontend/app/voice/utils/voiceLatencyLogger.ts`) in the browser console or DevTools to print `[VOICE_METRIC]` timestamps for `turnStart`, `firstAudio`, `interruptStart`, `silence`, and `ttsSource`.
