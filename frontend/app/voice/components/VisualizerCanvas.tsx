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
  width?: number;
  height?: number;
  personaMode?: string;
}

interface VeilPalette {
  inkRgb: string;
  focalColor: string;
  baseAlphaMin: number;
  baseAlphaMax: number;
  focalAlpha: number;
  axisColor: string;
}

function getVeilPalette(state: NormalizedVisualizerState, isDark: boolean): VeilPalette {
  const inkRgb = isDark ? "241, 245, 249" : "17, 24, 39";
  const axisColor = isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(17, 24, 39, 0.08)";

  switch (state) {
    case "listening":
      return {
        inkRgb,
        focalColor: isDark ? "rgba(56, 189, 248, 0.96)" : "rgba(23, 92, 211, 0.94)",
        baseAlphaMin: isDark ? 0.11 : 0.1,
        baseAlphaMax: isDark ? 0.56 : 0.52,
        focalAlpha: 0.96,
        axisColor,
      };
    case "speaking":
      return {
        inkRgb,
        focalColor: isDark ? "rgba(96, 165, 250, 0.96)" : "rgba(23, 92, 211, 0.96)",
        baseAlphaMin: isDark ? 0.12 : 0.11,
        baseAlphaMax: isDark ? 0.62 : 0.58,
        focalAlpha: 0.98,
        axisColor,
      };
    case "connecting":
    case "reconnecting":
      return {
        inkRgb,
        focalColor: isDark ? "rgba(251, 191, 36, 0.9)" : "rgba(180, 83, 9, 0.88)",
        baseAlphaMin: 0.09,
        baseAlphaMax: 0.44,
        focalAlpha: 0.9,
        axisColor,
      };
    case "processing":
      return {
        inkRgb,
        focalColor: isDark ? "rgba(56, 189, 248, 0.86)" : "rgba(23, 92, 211, 0.86)",
        baseAlphaMin: 0.09,
        baseAlphaMax: 0.46,
        focalAlpha: 0.88,
        axisColor,
      };
    case "interrupted":
      return {
        inkRgb,
        focalColor: isDark ? "rgba(251, 146, 60, 0.92)" : "rgba(194, 65, 12, 0.9)",
        baseAlphaMin: 0.08,
        baseAlphaMax: 0.36,
        focalAlpha: 0.92,
        axisColor,
      };
    case "mic_denied":
    case "error":
      return {
        inkRgb,
        focalColor: isDark ? "rgba(248, 113, 113, 0.92)" : "rgba(220, 38, 38, 0.9)",
        baseAlphaMin: 0.07,
        baseAlphaMax: 0.34,
        focalAlpha: 0.92,
        axisColor,
      };
    case "disconnected":
      return {
        inkRgb: isDark ? "148, 163, 184" : "100, 116, 139",
        focalColor: isDark ? "rgba(148, 163, 184, 0.52)" : "rgba(100, 116, 139, 0.52)",
        baseAlphaMin: 0.06,
        baseAlphaMax: 0.24,
        focalAlpha: 0.52,
        axisColor,
      };
    case "idle":
    default:
      return {
        inkRgb,
        focalColor: isDark ? "rgba(56, 189, 248, 0.86)" : "rgba(23, 92, 211, 0.9)",
        baseAlphaMin: isDark ? 0.09 : 0.09,
        baseAlphaMax: isDark ? 0.52 : 0.5,
        focalAlpha: 0.9,
        axisColor,
      };
  }
}

const EPSILON = 0.0012;
const NOISE_GATE_RMS = 0.012;
const SILENCE_PROBE_MS = 40;
const MAX_TIME_DOMAIN_SAMPLES = 1024;

/**
 * PROJECTED SILK MESH — PARAMETRIC ACOUSTIC VEIL
 * 32 parallel hairline contours projected in 3D perspective and sculpted
 * exclusively by real Web Audio AnalyserNode RMS/FFT bands.
 */
export default function VisualizerCanvas({
  state,
  analyserNode,
  isDark = true,
  size = 300,
  width,
  height,
}: VisualizerCanvasProps) {
  const canvasWidth = width ?? size;
  const canvasHeight = height ?? size;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const probeTimerRef = useRef<number | null>(null);
  const phaseRef = useRef<number>(0);
  const measuredSizeRef = useRef<{ width: number; height: number }>({
    width: canvasWidth,
    height: canvasHeight,
  });

  // Interpolated acoustic state (never stored in React state)
  const rmsRef = useRef<number>(0);
  const lowRef = useRef<number>(0);
  const midRef = useRef<number>(0);
  const highRef = useRef<number>(0);
  const binsRef = useRef<Float32Array>(new Float32Array(48));

  const normalizedState = normalizeVisualizerState(state);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const getRenderedSize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width > 0 ? rect.width : canvasWidth;
      const h = rect.height > 0 ? rect.height : canvasHeight;
      return { width: w, height: h };
    };

    let renderW = canvasWidth;
    let renderH = canvasHeight;
    let isCompact = renderW < 140;
    let numLines = isCompact ? 14 : 32;
    let numSegs = isCompact ? 40 : 88;
    let focalIndex = Math.floor(numLines * 0.56);
    let cx = renderW / 2;
    let cy = renderH * 0.47;
    let halfW = renderW * (isCompact ? 0.44 : 0.44);
    let halfDepth = renderH * (isCompact ? 0.3 : 0.31);
    let ampScale = renderH * (isCompact ? 0.28 : 0.35);

    const applySizeAndGeometry = (nextW: number, nextH: number) => {
      const cssW = Math.max(1, nextW);
      const cssH = Math.max(1, nextH);
      const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      const changed =
        measuredSizeRef.current.width !== cssW ||
        measuredSizeRef.current.height !== cssH ||
        canvas.width !== targetW ||
        canvas.height !== targetH;

      measuredSizeRef.current = { width: cssW, height: cssH };
      renderW = cssW;
      renderH = cssH;

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      isCompact = renderW < 140;
      numLines = isCompact ? 14 : 32;
      numSegs = isCompact ? 40 : 88;
      focalIndex = Math.floor(numLines * 0.56);

      // Projection constants (optically centered elliptical silk silhouette)
      cx = renderW / 2;
      cy = renderH * 0.47;
      halfW = renderW * (isCompact ? 0.44 : 0.44);
      halfDepth = renderH * (isCompact ? 0.3 : 0.31);
      ampScale = renderH * (isCompact ? 0.28 : 0.35);
      return changed;
    };

    const initialSize = getRenderedSize();
    applySizeAndGeometry(initialSize.width, initialSize.height);

    const mediaQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let reducedMotion = mediaQuery?.matches ?? false;

    const isAudioState = normalizedState === "listening" || normalizedState === "speaking";
    const hasAnalyser = Boolean(analyserNode);

    const resetAudioState = () => {
      rmsRef.current = 0;
      lowRef.current = 0;
      midRef.current = 0;
      highRef.current = 0;
      binsRef.current.fill(0);
    };

    if (!isAudioState || !hasAnalyser || reducedMotion) {
      resetAudioState();
    }

    const freqLen = analyserNode ? Math.max(1, analyserNode.frequencyBinCount) : 0;
    const timeLen = analyserNode
      ? Math.max(1, Math.min(analyserNode.fftSize, MAX_TIME_DOMAIN_SAMPLES))
      : 0;
    const freqData = new Uint8Array(freqLen);
    const timeData = new Uint8Array(timeLen);
    const palette = getVeilPalette(normalizedState, isDark);

    const tilt = 0.5; // ~29° refined gallery angle
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const camD = 3.2;

    const readAnalyserSample = () => {
      if (!analyserNode || freqData.length === 0 || timeData.length === 0) {
        return { rawRms: 0, low: 0, mid: 0, high: 0, binCount: 0 };
      }
      analyserNode.getByteFrequencyData(freqData);
      analyserNode.getByteTimeDomainData(timeData);

      const sampleCount = timeData.length;
      let sumSq = 0;
      for (let i = 0; i < sampleCount; i++) {
        const n = (timeData[i] - 128) / 128;
        sumSq += n * n;
      }
      const rawRms = Math.sqrt(sumSq / Math.max(1, sampleCount));

      const binCount = freqData.length;
      if (rawRms < NOISE_GATE_RMS) {
        return { rawRms: 0, low: 0, mid: 0, high: 0, binCount };
      }

      const sampleRate = analyserNode.context?.sampleRate || 0;
      const nyquist = sampleRate > 0 ? sampleRate / 2 : 0;
      let lowEnd: number;
      let midEnd: number;
      let highEnd: number;

      if (nyquist > 0) {
        const hzPerBin = nyquist / binCount;
        lowEnd = Math.max(1, Math.min(binCount, Math.round(300 / hzPerBin)));
        midEnd = Math.max(lowEnd + 1, Math.min(binCount, Math.round(2500 / hzPerBin)));
        highEnd = Math.max(midEnd + 1, Math.min(binCount, Math.round(8000 / hzPerBin)));
      } else {
        lowEnd = Math.max(1, Math.floor(binCount * 0.16));
        midEnd = Math.max(lowEnd + 1, Math.floor(binCount * 0.48));
        highEnd = Math.max(midEnd + 1, Math.floor(binCount * 0.85));
      }

      let lowSum = 0;
      for (let i = 0; i < lowEnd; i++) lowSum += freqData[i];
      let midSum = 0;
      for (let i = lowEnd; i < midEnd; i++) midSum += freqData[i];
      let highSum = 0;
      for (let i = midEnd; i < highEnd; i++) highSum += freqData[i];

      const low = lowSum / Math.max(1, lowEnd) / 255;
      const mid = midSum / Math.max(1, midEnd - lowEnd) / 255;
      const high = highSum / Math.max(1, highEnd - midEnd) / 255;

      return { rawRms: Math.min(1, rawRms * 3.0), low, mid, high, binCount };
    };

    const stopLoop = () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };

    const stopProbe = () => {
      if (probeTimerRef.current !== null) {
        window.clearInterval(probeTimerRef.current);
        probeTimerRef.current = null;
      }
    };

    const renderMesh = () => {
      ctx.clearRect(0, 0, renderW, renderH);

      const rms = rmsRef.current;
      const low = lowRef.current;
      const mid = midRef.current;
      const high = highRef.current;
      const phase = phaseRef.current;
      const bins = binsRef.current;

      // Subtle hairline horizon reference axis
      if (!isCompact) {
        ctx.strokeStyle = palette.axisColor;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(cx - halfW * 1.04, cy);
        ctx.lineTo(cx + halfW * 1.04, cy);
        ctx.stroke();
      }

      // Draw back-to-front parallel silk contours
      for (let l = 0; l < numLines; l++) {
        const v = numLines > 1 ? l / (numLines - 1) : 0.5;
        const vNorm = (v - 0.5) * 2; // -1 (back) .. +1 (front)
        const isFocal = l === focalIndex;
        const envV = Math.pow(Math.max(0.02, 1 - vNorm * vNorm * 0.88), 0.52);

        // Depth-scaled hairline stroke width (0.75px .. 1.45px)
        const depthT = v; // 0 far -> 1 near
        if (isFocal) {
          ctx.strokeStyle = palette.focalColor;
          ctx.lineWidth = isCompact ? 1.3 : 1.5;
          if (normalizedState === "disconnected") {
            ctx.setLineDash([4, 5]);
          } else {
            ctx.setLineDash([]);
          }
        } else {
          const alpha = palette.baseAlphaMin + depthT * (palette.baseAlphaMax - palette.baseAlphaMin);
          ctx.strokeStyle = `rgba(${palette.inkRgb}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = isCompact ? 0.75 : 0.75 + depthT * 0.28;
          ctx.setLineDash([]);
        }

        ctx.beginPath();

        for (let s = 0; s <= numSegs; s++) {
          const tSeg = s / numSegs;
          const u = (tSeg - 0.5) * 2; // -1 (left) .. +1 (right)
          const envU = Math.pow(Math.max(0, 1 - u * u), 0.72);
          const env = envU * envV;

          // Base resting silk sculpture (deliberate subtle saddle fold)
          let y =
            env *
            (0.24 * Math.sin(u * Math.PI * 1.15 + vNorm * 0.85) -
              0.08 * vNorm * Math.cos(u * Math.PI * 0.9));

          if (normalizedState === "listening") {
            if (hasAnalyser && !reducedMotion && rms > 0) {
              // Attentive inward tension + localized high-frequency shimmer
              const binIdx = Math.min(bins.length - 1, Math.floor(Math.abs(u) * (bins.length - 1)));
              const binVal = bins[binIdx];
              const pinch = -rms * 0.42 * Math.exp(-u * u * 3.1);
              const micro =
                Math.sin(u * 9.5 - phase * 1.8 + vNorm * 2.2) * (0.14 * high + 0.12 * mid) +
                Math.cos(u * 5.2 + phase * 1.1 - vNorm * 1.8) * (0.18 * binVal);
              y += env * (pinch + micro);
            } else {
              // Static attentive listening posture when no analyser or reduced motion
              y = env * (0.16 * Math.sin(u * Math.PI * 1.15) - 0.14 * Math.exp(-u * u * 2.8));
            }
          } else if (normalizedState === "speaking") {
            if (hasAnalyser && !reducedMotion && rms > 0) {
              // Broader flowing travelling waves driven by real speaker RMS/FFT
              const binIdx = Math.min(bins.length - 1, Math.floor(tSeg * (bins.length - 1)));
              const binVal = bins[binIdx];
              const wave1 = Math.sin(u * 4.4 - phase * 2.3 + vNorm * 1.45) * (0.42 * low + 0.28 * rms);
              const wave2 = Math.cos(u * 7.2 - phase * 1.6 - vNorm * 2.1) * (0.28 * mid + 0.22 * binVal);
              const crest = Math.sin((u * 2.6 + vNorm * 1.7) - phase * 1.9) * (0.2 * high);
              y += env * (wave1 + wave2 + crest) * 1.25;
            } else {
              // Static speaking veil (used for browser speechSynthesis fallback without analyser)
              y =
                env *
                (0.32 * Math.sin(u * Math.PI * 1.6 + vNorm * 1.1) +
                  0.12 * Math.cos(u * Math.PI * 2.4 - vNorm * 0.9));
            }
          } else if (normalizedState === "interrupted") {
            // Contracted, snapped flat plane showing immediate playback stop
            y = env * 0.04 * Math.sin(u * Math.PI * 2);
          } else if (normalizedState === "connecting") {
            // Controlled phase sweep assembling the veil
            const assemble = reducedMotion ? 0 : Math.sin(u * 2.8 - phase * 2.1 + vNorm * 1.1) * 0.22;
            y = env * (0.16 * Math.sin(u * Math.PI + vNorm * 0.6) + assemble);
          } else if (normalizedState === "reconnecting") {
            // Distinct staggered odd/even recovery drift
            const parity = l % 2 === 0 ? 1 : -1;
            const drift = reducedMotion ? 0 : Math.sin(u * 3.6 + phase * 1.7 * parity) * 0.18 * parity;
            y = env * (0.12 * Math.sin(u * Math.PI) + drift);
          } else if (normalizedState === "processing") {
            // Calm structural phase fold (never mimics audio speech waves)
            const fold = reducedMotion ? 0 : Math.sin(vNorm * 2.1 + phase * 1.2) * 0.16;
            y = env * (0.18 * Math.sin(u * Math.PI * 1.2) + fold);
          } else if (normalizedState === "disconnected") {
            y = env * 0.05 * Math.sin(u * Math.PI * 1.0 + vNorm * 0.3);
          } else if (normalizedState === "mic_denied" || normalizedState === "error") {
            y = env * (0.06 * Math.cos(u * Math.PI * 2.0) - 0.08 * Math.abs(vNorm) * (1 - Math.abs(u)));
          }

          // Taper horizontal width into a pure, graceful elliptical silk silhouette
          const widthTaper = 0.54 + 0.46 * Math.sqrt(Math.max(0, 1 - vNorm * vNorm * 0.92));
          const x3 = u * halfW * widthTaper;
          const z3 = vNorm * halfDepth;
          const y3 = y * ampScale;

          // X-axis tilt rotation + perspective projection
          const yr = y3 * cosT - z3 * sinT;
          const zr = y3 * sinT + z3 * cosT;
          const scale = camD / (camD + (zr / Math.max(1, halfDepth)) * 0.55);

          const sx = cx + x3 * scale;
          const sy = cy - yr * scale;

          if (s === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }

        ctx.stroke();
      }
      ctx.setLineDash([]);
    };

    const startSilenceProbe = () => {
      stopProbe();
      if (!isAudioState || !analyserNode || reducedMotion) return;
      probeTimerRef.current = window.setInterval(() => {
        const sample = readAnalyserSample();
        if (sample.rawRms >= NOISE_GATE_RMS) {
          stopProbe();
          tick();
        }
      }, SILENCE_PROBE_MS);
    };

    const tick = () => {
      const animate = shouldAnimateState(normalizedState, hasAnalyser, reducedMotion);
      if (!animate) {
        animFrameRef.current = null;
        renderMesh();
        return;
      }

      if (normalizedState === "connecting" || normalizedState === "reconnecting" || normalizedState === "processing") {
        phaseRef.current += 0.022;
        renderMesh();
        animFrameRef.current = requestAnimationFrame(tick);
        return;
      }

      // Active listening / speaking with genuine AnalyserNode
      phaseRef.current += normalizedState === "speaking" ? 0.032 : 0.022;
      const sample = readAnalyserSample();
      const lerp = sample.rawRms > rmsRef.current ? 0.34 : 0.16;

      const prevRms = rmsRef.current;
      rmsRef.current = rmsRef.current + (sample.rawRms - rmsRef.current) * lerp;
      lowRef.current = lowRef.current + (sample.low - lowRef.current) * lerp;
      midRef.current = midRef.current + (sample.mid - midRef.current) * lerp;
      highRef.current = highRef.current + (sample.high - highRef.current) * lerp;

      let maxDelta = Math.abs(rmsRef.current - prevRms);
      const binCount = sample.binCount;
      for (let i = 0; i < binsRef.current.length; i++) {
        const target =
          sample.rawRms === 0 || binCount === 0
            ? 0
            : freqData[Math.min(binCount - 1, Math.floor((i / binsRef.current.length) * (binCount * 0.65)))] / 255;
        const next = binsRef.current[i] + (target - binsRef.current[i]) * lerp;
        const d = Math.abs(next - binsRef.current[i]);
        if (d > maxDelta) maxDelta = d;
        binsRef.current[i] = next;
      }

      // Epsilon snap: when silent AND settled below epsilon, snap to exact rest and stop RAF!
      if (sample.rawRms === 0 && rmsRef.current < EPSILON && maxDelta < EPSILON) {
        resetAudioState();
        renderMesh();
        animFrameRef.current = null;
        startSilenceProbe();
        return;
      }

      renderMesh();
      animFrameRef.current = requestAnimationFrame(tick);
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
      stopLoop();
      stopProbe();
      if (reducedMotion) {
        resetAudioState();
        renderMesh();
      } else {
        tick();
      }
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        const rect = entry?.contentRect;
        const nextW = rect && rect.width > 0 ? rect.width : getRenderedSize().width;
        const nextH = rect && rect.height > 0 ? rect.height : getRenderedSize().height;
        if (applySizeAndGeometry(nextW, nextH)) {
          renderMesh();
        }
      });
      resizeObserver.observe(canvas);
    }

    if (mediaQuery && typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", onMotionChange);
    }

    stopLoop();
    stopProbe();

    // Always draw one clean frame immediately on state/theme/size/analyser change
    if (shouldAnimateState(normalizedState, hasAnalyser, reducedMotion)) {
      tick();
    } else {
      renderMesh();
    }

    return () => {
      stopLoop();
      stopProbe();
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (mediaQuery && typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onMotionChange);
      }
    };
  }, [normalizedState, isDark, canvasWidth, canvasHeight, analyserNode]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "100%", maxWidth: canvasWidth, maxHeight: canvasHeight }}
      className="pointer-events-none select-none block"
      aria-hidden="true"
    />
  );
}
