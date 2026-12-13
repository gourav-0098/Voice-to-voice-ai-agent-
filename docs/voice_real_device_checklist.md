# Chatly Real-Device Acceptance Testing Checklist

Perform these manual hardware tests on:
1. **Desktop Chrome** (without headphones, then with headphones)
2. **One Android Phone (Chrome)** (without headphones, then with headphones)

Enable privacy-safe console latency logs in browser DevTools if desired:
`localStorage.setItem("chatly_debug_latency", "true")`

---

## Part A — PERSONA Mode (`/ws/live` Gemini Live)

| Step | Procedure & Expected Behavior | Desktop (No HP) | Desktop (HP) | Android (No HP) | Android (HP) |
|---|---|---|---|---|---|
| 1. Mic Permission | Open `/voice`, tap Start Mic, allow mic permission. Expect `Listening` state. | [ ] | [ ] | [ ] | [ ] |
| 2. Listening & Visualization | Speak normally. Mic level indicator reacts to voice; transcript updates. | [ ] | [ ] | [ ] | [ ] |
| 3. Speaking | Wait for reply. Expect audible 24kHz PCM voice output and `Speaking` state. | [ ] | [ ] | [ ] | [ ] |
| 4. User Interruption | Speak while AI is speaking. Playback stops immediately without stale audio. | [ ] | [ ] | [ ] | [ ] |
| 5. Interrupt-to-Silence | Record perceived / logged `interruptToSilenceMs`. | ___ ms | ___ ms | ___ ms | ___ ms |
| 6. Echo / Self-Interruption | Speak/listen without headphones. AI speaker audio must NOT trigger self-interruption. | [ ] | [ ] | [ ] | [ ] |
| 7. Reconnection | Toggle network off/on or close/reopen session; verify clean recovery without stuck loading. | [ ] | [ ] | [ ] | [ ] |

---

## Part B — RESEARCH Mode (`/ws/voice` Cascade)

| Step | Procedure & Expected Behavior | Desktop (No HP) | Desktop (HP) | Android (No HP) | Android (HP) |
|---|---|---|---|---|---|
| 1. Speech Recognition | Switch to `RESEARCH`, speak *"What is India's latest GDP growth rate?"*. Expect clean transcript. | [ ] | [ ] | [ ] | [ ] |
| 2. Research & Full Report | Expect `thinking_step` progress and full multi-sentence report + sources on screen. | [ ] | [ ] | [ ] | [ ] |
| 3. Spoken Summary (2–3 sentences) | Only the 2–3 sentence summary is spoken aloud; full report is NOT read aloud. | [ ] | [ ] | [ ] | [ ] |
| 4. Sentence Ordering | Summary sentences play in exact order (`0 -> 1 -> 2`) with no gaps or overlaps. | [ ] | [ ] | [ ] | [ ] |
| 5. TTS Fallback | If Deepgram times out and Edge-TTS returns 403, browser `speechSynthesis` speaks summary once (no double playback). | [ ] | [ ] | [ ] | [ ] |
| 6. Interruption & Next Turn | Tap Interrupt / Stop mid-speech; audio stops cleanly and next question can be asked normally. | [ ] | [ ] | [ ] | [ ] |
| 7. Time to First Audio | Record `totalTtfaMs` / `ttsSource` from `[VOICE_METRIC]` console log. | ___ ms | ___ ms | ___ ms | ___ ms |
