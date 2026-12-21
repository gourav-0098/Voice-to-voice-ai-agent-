"use client";

import { useEffect, useRef } from "react";

export type VisualizerState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "processing"
  | "transcribing"
  | "synthesizing"
  | "interrupted"
  | "reconnecting"
  | "disconnected"
  | "mic_denied"
  | "error";

export type NormalizedVisualizerState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "processing"
  | "interrupted"
  | "reconnecting"
  | "disconnected"
  | "mic_denied"
  | "error";

export function normalizeVisualizerState(state: VisualizerState): NormalizedVisualizerState {
  if (state === "transcribing" || state === "synthesizing") return "processing";
  return state;
}

export function shouldAnimateState(
  state: NormalizedVisualizerState,
  hasAnalyser: boolean,
  reducedMotion: boolean
): boolean {
  if (reducedMotion) return false;
  if (state === "connecting" || state === "reconnecting" || state === "processing") {
    return true;
  }
  if ((state === "listening" || state === "speaking") && hasAnalyser) {
    return true;
  }
  return false;
}

interface VisualizerCanvasProps {
  state: VisualizerState;
  analyserNode: AnalyserNode | null;
  isDark?: boolean;
  size?: number;
  personaMode?: string;
}

interface StatePalette {
  primary: string;
  secondary: string;
  dot: string;
  ring: string;
  core: string;
}

function getPalette(state: NormalizedVisualizerState, isDark: boolean): StatePalette {
  switch (state) {
    case "listening":
      return isDark
        ? {
            primary: "rgba(56, 189, 248, 0.95)",
            secondary: "rgba(96, 165, 250, 0.55)",
            dot: "rgba(56, 189, 248, 0.65)",
            ring: "rgba(56, 189, 248, 0.24)",
            core: "rgba(56, 189, 248, 0.14)",
          }
        : {
            primary: "rgba(23, 92, 211, 0.92)",
            secondary: "rgba(37, 99, 235, 0.48)",
            dot: "rgba(23, 92, 211, 0.55)",
            ring: "rgba(23, 92, 211, 0.2)",
            core: "rgba(23, 92, 211, 0.08)",
          };
    case "speaking":
      return isDark
        ? {
            primary: "rgba(129, 140, 248, 0.95)",
            secondary: "rgba(56, 189, 248, 0.65)",
            dot: "rgba(129, 140, 248, 0.6)",
            ring: "rgba(129, 140, 248, 0.25)",
            core: "rgba(56, 189, 248, 0.15)",
          }
        : {
            primary: "rgba(17, 24, 39, 0.9)",
            secondary: "rgba(23, 92, 211, 0.62)",
            dot: "rgba(23, 92, 211, 0.5)",
            ring: "rgba(17, 24, 39, 0.16)",
            core: "rgba(23, 92, 211, 0.09)",
          };
    case "processing":
      return isDark
        ? {
            primary: "rgba(56, 189, 248, 0.85)",
            secondary: "rgba(148, 163, 184, 0.4)",
            dot: "rgba(56, 189, 248, 0.45)",
            ring: "rgba(56, 189, 248, 0.2)",
            core: "rgba(56, 189, 248, 0.08)",
          }
        : {
            primary: "rgba(23, 92, 211, 0.85)",
            secondary: "rgba(100, 116, 139, 0.35)",
            dot: "rgba(23, 92, 211, 0.4)",
            ring: "rgba(23, 92, 211, 0.16)",
            core: "rgba(23, 92, 211, 0.06)",
          };
    case "connecting":
    case "reconnecting":
      return isDark
        ? {
            primary: "rgba(251, 191, 36, 0.9)",
            secondary: "rgba(56, 189, 248, 0.45)",
            dot: "rgba(251, 191, 36, 0.5)",
            ring: "rgba(251, 191, 36, 0.22)",
            core: "rgba(251, 191, 36, 0.08)",
          }
        : {
            primary: "rgba(180, 83, 9, 0.88)",
            secondary: "rgba(23, 92, 211, 0.38)",
            dot: "rgba(180, 83, 9, 0.45)",
            ring: "rgba(180, 83, 9, 0.18)",
            core: "rgba(180, 83, 9, 0.07)",
          };
    case "interrupted":
      return isDark
        ? {
            primary: "rgba(251, 146, 60, 0.9)",
            secondary: "rgba(244, 63, 94, 0.45)",
            dot: "rgba(251, 146, 60, 0.45)",
            ring: "rgba(251, 146, 60, 0.25)",
            core: "rgba(244, 63, 94, 0.1)",
          }
        : {
            primary: "rgba(194, 65, 12, 0.9)",
            secondary: "rgba(225, 29, 72, 0.4)",
            dot: "rgba(194, 65, 12, 0.45)",
            ring: "rgba(194, 65, 12, 0.2)",
            core: "rgba(225, 29, 72, 0.08)",
          };
    case "mic_denied":
    case "error":
      return isDark
        ? {
            primary: "rgba(248, 113, 113, 0.9)",
            secondary: "rgba(248, 113, 113, 0.38)",
            dot: "rgba(248, 113, 113, 0.45)",
            ring: "rgba(248, 113, 113, 0.22)",
            core: "rgba(248, 113, 113, 0.09)",
          }
        : {
            primary: "rgba(220, 38, 38, 0.88)",
            secondary: "rgba(220, 38, 38, 0.32)",
            dot: "rgba(220, 38, 38, 0.42)",
            ring: "rgba(220, 38, 38, 0.18)",
            core: "rgba(220, 38, 38, 0.07)",
          };
    case "disconnected":
      return isDark
        ? {
            primary: "rgba(148, 163, 184, 0.45)",
            secondary: "rgba(148, 163, 184, 0.2)",
            dot: "rgba(148, 163, 184, 0.22)",
            ring: "rgba(148, 163, 184, 0.14)",
            core: "rgba(148, 163, 184, 0.04)",
          }
        : {
            primary: "rgba(100, 116, 139, 0.5)",
            secondary: "rgba(100, 116, 139, 0.22)",
            dot: "rgba(100, 116, 139, 0.25)",
            ring: "rgba(100, 116, 139, 0.15)",
            core: "rgba(100, 116, 139, 0.04)",
          };
    case "idle":
    default:
      return isDark
        ? {
            primary: "rgba(226, 232, 240, 0.62)",
            secondary: "rgba(56, 189, 248, 0.28)",
            dot: "rgba(148, 163, 184, 0.34)",
            ring: "rgba(148, 163, 184, 0.18)",
            core: "rgba(56, 189, 248, 0.06)",
          }
        : {
            primary: "rgba(17, 24, 39, 0.65)",
            secondary: "rgba(23, 92, 211, 0.26)",
            dot: "rgba(100, 116, 139, 0.3)",
            ring: "rgba(17, 24, 39, 0.12)",
            core: "rgba(23, 92, 211, 0.05)",
          };
  }
}

export default function VisualizerCanvas({
  state,
  analyserNode,
  isDark = true,
  size = 300,
}: VisualizerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const smoothedBinsRef = useRef<Float32Array>(new Float32Array(64));
  const smoothedRmsRef = useRef<number>(0);
  const phaseRef = useRef<number>(0);

  const normalizedState = normalizeVisualizerState(state);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const targetW = Math.round(size * dpr);
    const targetH = Math.round(size * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const mediaQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let reducedMotion = mediaQuery?.matches ?? false;

    // Immediately clear stale smoothed audio when not in an active audio state
    const isAudioState = normalizedState === "listening" || normalizedState === "speaking";
    if (!isAudioState || !analyserNode) {
      smoothedBinsRef.current.fill(0);
      smoothedRmsRef.current = 0;
    }

    const cx = size / 2;
    const cy = size / 2;
    const baseR = size * 0.28;
    const numPoints = 64;
    const freqData = new Uint8Array(128);
    const timeData = new Uint8Array(128);
    const palette = getPalette(normalizedState, isDark);

    const drawSmoothClosedCurve = (points: Array<{ x: number; y: number }>) => {
      if (points.length < 3) return;
      ctx.beginPath();
      const firstMidX = (points[points.length - 1].x + points[0].x) / 2;
      const firstMidY = (points[points.length - 1].y + points[0].y) / 2;
      ctx.moveTo(firstMidX, firstMidY);
      for (let i = 0; i < points.length; i++) {
        const curr = points[i];
        const next = points[(i + 1) % points.length];
        const midX = (curr.x + next.x) / 2;
        const midY = (curr.y + next.y) / 2;
        ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
      }
      ctx.closePath();
    };

    const drawFrame = () => {
      ctx.clearRect(0, 0, size, size);

      const animate = shouldAnimateState(normalizedState, Boolean(analyserNode), reducedMotion);
      if (animate) {
        phaseRef.current +=
          normalizedState === "speaking" ? 0.026 : normalizedState === "listening" ? 0.02 : 0.016;
      }
      const phase = phaseRef.current;

      // 1. Sample real audio from AnalyserNode only when listening or speaking
      let rawRms = 0;
      const hasLiveAudio = isAudioState && Boolean(analyserNode);

      if (hasLiveAudio && analyserNode) {
        const binCount = Math.min(analyserNode.frequencyBinCount, freqData.length);
        const freqSlice = freqData.subarray(0, binCount);
        const timeSlice = timeData.subarray(0, binCount);
        analyserNode.getByteFrequencyData(freqSlice);
        analyserNode.getByteTimeDomainData(timeSlice);

        let sumSq = 0;
        for (let i = 0; i < binCount; i++) {
          const norm = (timeSlice[i] - 128) / 128;
          sumSq += norm * norm;
        }
        rawRms = Math.sqrt(sumSq / Math.max(1, binCount));

        // Noise gate: settle cleanly to calm when silent
        const gatedRms = rawRms < 0.012 ? 0 : Math.min(1, rawRms * 3.4);
        smoothedRmsRef.current = smoothedRmsRef.current * 0.78 + gatedRms * 0.22;
        if (smoothedRmsRef.current < 0.002) smoothedRmsRef.current = 0;

        for (let i = 0; i < numPoints; i++) {
          const halfIdx = i < numPoints / 2 ? i : numPoints - 1 - i;
          const binIdx = Math.min(
            binCount - 1,
            Math.floor((halfIdx / (numPoints / 2)) * (binCount * 0.65))
          );
          const mag = rawRms < 0.012 ? 0 : freqSlice[binIdx] / 255;
          smoothedBinsRef.current[i] = smoothedBinsRef.current[i] * 0.72 + mag * 0.28;
          if (smoothedBinsRef.current[i] < 0.002) smoothedBinsRef.current[i] = 0;
        }
      }

      const rms = smoothedRmsRef.current;

      // 2. Polar halftone dot-matrix field
      const dotRings = [
        { radius: baseR * 1.38, count: 36, baseSize: 1.25 },
        { radius: baseR * 1.56, count: 48, baseSize: 1.05 },
      ];
      for (let rIdx = 0; rIdx < dotRings.length; rIdx++) {
        const ring = dotRings[rIdx];
        const rotation = animate ? phase * (rIdx === 0 ? 0.15 : -0.1) : 0;
        for (let i = 0; i < ring.count; i++) {
          const angle = (i / ring.count) * Math.PI * 2 + rotation;
          const binIdx = Math.floor((i / ring.count) * numPoints) % numPoints;
          const binAmp = smoothedBinsRef.current[binIdx];
          const radialPush = hasLiveAudio ? binAmp * (rIdx === 0 ? 14 : 18) : 0;
          const r = ring.radius + radialPush;
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;

          ctx.fillStyle = palette.dot;
          ctx.beginPath();
          ctx.arc(x, y, ring.baseSize + binAmp * 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 3. Outer reference hairline ring
      ctx.save();
      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1;
      if (normalizedState === "reconnecting" || normalizedState === "disconnected") {
        ctx.setLineDash([4, 6]);
      }
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 1.22 + rms * 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 4. State-specific centerpiece geometry
      if (normalizedState === "connecting" || normalizedState === "reconnecting") {
        const startAngle = reducedMotion ? -Math.PI / 2 : phase * 2.2;
        const arcSpan = normalizedState === "connecting" ? Math.PI * 1.15 : Math.PI * 0.8;
        ctx.save();
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy, baseR, startAngle, startAngle + arcSpan);
        ctx.stroke();

        ctx.strokeStyle = palette.secondary;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 0.84, -startAngle * 0.7, -startAngle * 0.7 + Math.PI * 0.75);
        ctx.stroke();
        ctx.restore();
      } else if (normalizedState === "processing") {
        const rot = reducedMotion ? 0 : phase * 1.4;
        for (let layer = 0; layer < 2; layer++) {
          const pts: Array<{ x: number; y: number }> = [];
          const lobes = layer === 0 ? 4 : 6;
          const rBase = baseR * (layer === 0 ? 1.0 : 0.86);
          for (let i = 0; i < numPoints; i++) {
            const angle = (i / numPoints) * Math.PI * 2;
            const mod = Math.sin(angle * lobes + rot * (layer === 0 ? 1 : -1.2)) * 4.5;
            const r = rBase + mod;
            pts.push({ x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r });
          }
          drawSmoothClosedCurve(pts);
          ctx.strokeStyle = layer === 0 ? palette.primary : palette.secondary;
          ctx.lineWidth = layer === 0 ? 2 : 1.25;
          ctx.stroke();
        }
      } else if (normalizedState === "interrupted") {
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 0.94, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx - baseR * 0.34, cy);
        ctx.lineTo(cx + baseR * 0.34, cy);
        ctx.stroke();
      } else if (normalizedState === "mic_denied" || normalizedState === "error") {
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 0.94, 0.35, Math.PI * 2 - 0.35);
        ctx.stroke();

        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx - baseR * 0.28, cy - baseR * 0.28);
        ctx.lineTo(cx + baseR * 0.28, cy + baseR * 0.28);
        ctx.stroke();
      } else if (normalizedState === "disconnected") {
        ctx.save();
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 0.95, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else {
        // IDLE, LISTENING, SPEAKING: clean layered rings (zero fake waves when silent or without analyser)
        const ribbons = normalizedState === "idle" ? 2 : 3;
        for (let rIdx = 0; rIdx < ribbons; rIdx++) {
          const pts: Array<{ x: number; y: number }> = [];
          const ribbonScale = 1 - rIdx * 0.08;
          const phaseShift = rIdx * 1.1;

          for (let i = 0; i < numPoints; i++) {
            const angle = (i / numPoints) * Math.PI * 2;
            const binAmp = smoothedBinsRef.current[i];

            const audioWave = hasLiveAudio
              ? binAmp * (normalizedState === "speaking" ? 30 : 24) * (1 - rIdx * 0.22) +
                Math.sin(angle * 4 - phase * 1.5 + phaseShift) * rms * 8
              : 0;

            const r = baseR * ribbonScale + audioWave;
            pts.push({
              x: cx + Math.cos(angle) * r,
              y: cy + Math.sin(angle) * r,
            });
          }

          drawSmoothClosedCurve(pts);
          ctx.strokeStyle = rIdx === 0 ? palette.primary : palette.secondary;
          ctx.lineWidth = rIdx === 0 ? 2.2 : 1.25;
          ctx.stroke();

          if (rIdx === 0) {
            ctx.fillStyle = palette.core;
            ctx.fill();
          }
        }

        if (hasLiveAudio && rms > 0.015) {
          ctx.strokeStyle = palette.primary;
          ctx.lineWidth = 1.5;
          ctx.lineCap = "round";
          for (let i = 0; i < numPoints; i += 2) {
            const angle = (i / numPoints) * Math.PI * 2;
            const amp = smoothedBinsRef.current[i];
            if (amp < 0.04) continue;
            const r1 = baseR * 1.05;
            const r2 = r1 + 4 + amp * 16;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
            ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
            ctx.stroke();
          }
        }
      }

      // 5. Crisp inner acoustic core disc
      const coreR = baseR * (0.42 + rms * 0.08);
      ctx.fillStyle = palette.core;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.stroke();

      if (animate) {
        animFrameRef.current = requestAnimationFrame(drawFrame);
      } else {
        animFrameRef.current = null;
      }
    };

    const stopLoop = () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
      stopLoop();
      drawFrame();
    };

    if (mediaQuery && typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", onMotionChange);
    }

    stopLoop();
    drawFrame();

    return () => {
      stopLoop();
      if (mediaQuery && typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onMotionChange);
      }
    };
  }, [normalizedState, isDark, size, analyserNode]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      className="pointer-events-none select-none block"
      aria-hidden="true"
    />
  );
}
