import type { MaterialId } from '../../domain/types';
import { createSeededRng } from '../geometry/slicer';
import { MATERIAL_PROFILES } from '../materials/materials';

export interface StripFlexParamsP1 {
  curlSign: number;
  baseArchPx: number;
  sWavePx: number;
  tipCurlPx: number;
  helicalTwistRad: number;
  twistPhase: number;
  flutterBias: number;
}

export interface P1CenterlineSample {
  x: number;
  y: number;
  tangentRad: number;
  twistRad: number;
  arcRatio: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Deterministic per-strip material-aware rest curvature and helical twist (W1.1b P1).
 * Never re-randomized per frame — guarantees temporal coherence, zero jitter, and
 * distinct behavior across all 5 paper materials (plain, photo, thermal, kraft, film).
 *
 * NOTE: In MATERIAL_PROFILES, `stiffness` acts as a bendability multiplier
 * (photo_paper ≈ 0.48 stiff/crisp, thermal_paper ≈ 1.42 supple/high-curl).
 */
export function deriveStripFlexParamsP1(
  seed: number,
  materialId: MaterialId,
  stripH: number,
): StripFlexParamsP1 {
  const rng = createSeededRng(seed ^ 0x51a7f3);
  const mat = MATERIAL_PROFILES[materialId];

  const suppleness = clamp(mat.stiffness, 0.48, 1.48);
  const lengthScale = clamp(stripH / 92, 0.42, 1.35);
  const curlSign = rng() >= 0.5 ? 1 : -1;

  return {
    curlSign,
    baseArchPx: (5.2 + mat.residualCurlPx * 3.0 + rng() * 5.0) * suppleness * lengthScale,
    sWavePx: (2.6 + mat.creaseIntensity * 5.2 + rng() * 3.6) * suppleness * lengthScale,
    tipCurlPx: (3.0 + mat.residualCurlPx * 2.2 + rng() * 3.8) * suppleness * lengthScale,
    helicalTwistRad: (0.9 + rng() * 1.45) * suppleness * (rng() >= 0.5 ? 1 : -1),
    twistPhase: rng() * Math.PI * 2,
    flutterBias: 0.72 + rng() * 0.56,
  };
}

/**
 * Computes an arc-length-preserving analytical P1 flexible centerline with
 * independent rest curvature, tip curl, speed-reactive flutter, and continuous
 * helical axial twist along the strip length.
 */
export function evaluateP1Centerline(params: {
  stripH: number;
  speed: number;
  timeSec: number;
  phase: number;
  swayFreq: number;
  flipAngle: number;
  isSleeping: boolean;
  isAttachedToRollers: boolean;
  reducedMotion: boolean;
  flex: StripFlexParamsP1;
  segments: number;
}): { samples: P1CenterlineSample[]; maxDeviationPx: number } {
  const {
    stripH,
    speed,
    timeSec,
    phase,
    swayFreq,
    flipAngle,
    isSleeping,
    isAttachedToRollers,
    reducedMotion,
    flex,
    segments,
  } = params;

  const safeSegs = Math.max(2, segments);
  const motionGain = reducedMotion ? 0.25 : 1;
  const speedNorm = isSleeping ? 0 : clamp(speed / 4.2, 0, 1) * motionGain;
  const dynamicWave = isSleeping ? 0 : Math.sin(swayFreq * timeSec + phase);
  const topY = -stripH * 0.5;

  const rawX: number[] = [];
  const rawY: number[] = [];
  let maxDev = 0;

  for (let i = 0; i <= safeSegs; i += 1) {
    const t = i / safeSegs;
    let x: number;
    if (isAttachedToRollers) {
      // Pinned rigidly at the upper cutter throat (t=0); gentle bow & flutter near free tip
      const freeFactor = Math.pow(t, 1.65);
      x =
        freeFactor *
        (flex.baseArchPx * 0.42 * flex.curlSign +
          dynamicWave * (3.2 + flex.baseArchPx * 0.2) * flex.flutterBias * motionGain);
    } else {
      const arch = Math.sin(Math.PI * t) * flex.baseArchPx * flex.curlSign;
      const sWave =
        Math.sin(Math.PI * 2 * t + flex.twistPhase * 0.42) * flex.sWavePx * 0.54;
      const tipCurl =
        (Math.pow(t, 2.35) - 0.24 * Math.pow(1 - t, 2.15)) *
        flex.tipCurlPx *
        flex.curlSign;
      const flutter =
        speedNorm *
        Math.sin(Math.PI * t) *
        dynamicWave *
        (3.8 + flex.baseArchPx * 0.26) *
        flex.flutterBias;
      x = clamp(arch + sWave + tipCurl + flutter, -stripH * 0.25, stripH * 0.25);
    }

    // Arc-length foreshortening keeps curled paper from rubber-stretching
    const foreshorten = 1 - Math.min(0.11, (x * x) / Math.max(120, stripH * stripH * 1.45));
    const y = topY + t * stripH * foreshorten;
    rawX.push(x);
    rawY.push(y);
    maxDev = Math.max(maxDev, Math.abs(x));
  }

  const samples: P1CenterlineSample[] = [];
  for (let i = 0; i <= safeSegs; i += 1) {
    const t = i / safeSegs;
    const x = rawX[i] ?? 0;
    const y = rawY[i] ?? 0;
    const prevIdx = Math.max(0, i - 1);
    const nextIdx = Math.min(safeSegs, i + 1);
    const dx = (rawX[nextIdx] ?? x) - (rawX[prevIdx] ?? x);
    const dy = (rawY[nextIdx] ?? y) - (rawY[prevIdx] ?? y);
    const tangentRad = Math.atan2(dy, dx) - Math.PI * 0.5;
    const twistRad = isAttachedToRollers
      ? 0
      : flipAngle +
        flex.helicalTwistRad * (t - 0.5) +
        speedNorm * 0.34 * Math.sin(Math.PI * t) * dynamicWave;

    samples.push({ x, y, tangentRad, twistRad, arcRatio: t });
  }

  return { samples, maxDeviationPx: maxDev };
}
