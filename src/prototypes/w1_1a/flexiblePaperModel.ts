import type { MaterialId } from '../../simulators/shredly/domain/types';
import { createSeededRng } from '../../simulators/shredly/engine/geometry/slicer';
import { MATERIAL_PROFILES } from '../../simulators/shredly/engine/materials/materials';
import type { PhysicsBodySnapshot, WorldBounds } from '../../simulators/shredly/engine/physics/physicsWorld';

export type PaperPhysicsMode = 'p0' | 'p1' | 'p2';

export interface StripFlexParams {
  curlSign: number;
  baseArchPx: number;
  sWavePx: number;
  tipCurlPx: number;
  helicalTwistRad: number;
  twistPhase: number;
}

export interface CenterlineSample {
  x: number;
  y: number;
  tangentRad: number;
  twistRad: number;
  arcRatio: number;
}

export interface PbdCenterlineChain {
  fragmentId: string;
  nodeCount: number;
  segLen: number;
  xs: Float64Array;
  ys: Float64Array;
  oldXs: Float64Array;
  oldYs: Float64Array;
  initialized: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Deterministic per-strip material-aware rest curvature and helical twist.
 * Never re-randomized per frame — guarantees temporal coherence and reproducibility.
 */
export function deriveStripFlexParams(
  seed: number,
  materialId: MaterialId,
  stripH: number,
): StripFlexParams {
  const rng = createSeededRng(seed ^ 0x51a7f3);
  const mat = MATERIAL_PROFILES[materialId];

  // In MATERIAL_PROFILES, stiffness is a bendability multiplier (photo=0.48 stiff, thermal=1.42 supple)
  const suppleness = clamp(mat.stiffness, 0.48, 1.45);
  const lengthScale = clamp(stripH / 90, 0.55, 1.3);
  const curlSign = rng() >= 0.5 ? 1 : -1;

  return {
    curlSign,
    baseArchPx: (5.5 + mat.residualCurlPx * 3.1 + rng() * 5.2) * suppleness * lengthScale,
    sWavePx: (2.8 + mat.creaseIntensity * 5.4 + rng() * 3.8) * suppleness * lengthScale,
    tipCurlPx: (3.2 + mat.residualCurlPx * 2.4 + rng() * 4.0) * suppleness * lengthScale,
    helicalTwistRad: (0.95 + rng() * 1.45) * suppleness * (rng() >= 0.5 ? 1 : -1),
    twistPhase: rng() * Math.PI * 2,
  };
}

/**
 * Computes an arc-length-preserving analytical flexible centerline for P1.
 * Returns (segments + 1) points in local rigid-body space plus max deviation from proxy axis.
 */
export function evaluateP1Centerline(params: {
  stripH: number;
  speed: number;
  timeSec: number;
  phase: number;
  swayFreq: number;
  flipAngle: number;
  isSleeping: boolean;
  flex: StripFlexParams;
  segments: number;
}): { samples: CenterlineSample[]; maxDeviationPx: number } {
  const { stripH, speed, timeSec, phase, swayFreq, flipAngle, isSleeping, flex, segments } = params;
  const speedNorm = isSleeping ? 0 : clamp(speed / 4.5, 0, 1);
  const dynamicWave = isSleeping ? 0 : Math.sin(swayFreq * timeSec + phase);
  const topY = -stripH * 0.5;

  const rawX: number[] = [];
  const rawY: number[] = [];
  let maxDev = 0;

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const arch = Math.sin(Math.PI * t) * flex.baseArchPx * flex.curlSign;
    const sWave = Math.sin(Math.PI * 2 * t + flex.twistPhase * 0.4) * flex.sWavePx * 0.55;
    // Tip curl at bottom leading edge (t -> 1) and slight upper curl (t -> 0)
    const tipCurl = (Math.pow(t, 2.4) - 0.25 * Math.pow(1 - t, 2.2)) * flex.tipCurlPx * flex.curlSign;
    const flutter =
      speedNorm * Math.sin(Math.PI * t) * dynamicWave * (4.2 + flex.baseArchPx * 0.28);

    const x = clamp(arch + sWave + tipCurl + flutter, -stripH * 0.26, stripH * 0.26);
    // Slight foreshortening when strongly curved so paper does not rubber-stretch
    const foreshorten = 1 - Math.min(0.11, (x * x) / Math.max(120, stripH * stripH * 1.4));
    const y = topY + t * stripH * foreshorten;
    rawX.push(x);
    rawY.push(y);
    maxDev = Math.max(maxDev, Math.abs(x));
  }

  const samples: CenterlineSample[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const x = rawX[i] ?? 0;
    const y = rawY[i] ?? 0;
    const prevIdx = Math.max(0, i - 1);
    const nextIdx = Math.min(segments, i + 1);
    const dx = (rawX[nextIdx] ?? x) - (rawX[prevIdx] ?? x);
    const dy = (rawY[nextIdx] ?? y) - (rawY[prevIdx] ?? y);
    // Tangent deviation relative to straight downward axis (+Y)
    const tangentRad = Math.atan2(dy, dx) - Math.PI * 0.5;
    const twistRad =
      flipAngle +
      flex.helicalTwistRad * (t - 0.5) +
      speedNorm * 0.35 * Math.sin(Math.PI * t) * dynamicWave;

    samples.push({ x, y, tangentRad, twistRad, arcRatio: t });
  }

  return { samples, maxDeviationPx: maxDev };
}

/**
 * Lightweight 5-node Verlet/PBD centerline chain for P2 prominent active long strips.
 * Anchors mid-node gently toward Matter rigid body while letting tips bend/curl
 * under gravity, air drag, bending stiffness, and bin floor/wall containment.
 */
export function stepP2Chain(
  chain: PbdCenterlineChain,
  snap: PhysicsBodySnapshot,
  bounds: WorldBounds,
  flex: StripFlexParams,
  dtSec: number,
): void {
  const n = chain.nodeCount;
  const cosA = Math.cos(snap.angle);
  const sinA = Math.sin(snap.angle);
  const halfH = snap.height * 0.5;

  if (!chain.initialized) {
    for (let i = 0; i < n; i += 1) {
      const localY = -halfH + (i / (n - 1)) * snap.height;
      const localX = Math.sin(Math.PI * (i / (n - 1))) * flex.baseArchPx * 0.35 * flex.curlSign;
      const wx = snap.x + localX * cosA - localY * sinA;
      const wy = snap.y + localX * sinA + localY * cosA;
      chain.xs[i] = wx;
      chain.ys[i] = wy;
      chain.oldXs[i] = wx;
      chain.oldYs[i] = wy;
    }
    chain.initialized = true;
    return;
  }

  const mat = MATERIAL_PROFILES[snap.fragment.materialId];
  const damping = clamp(0.955 - mat.frictionAir * 0.45, 0.88, 0.96);
  const gravStep = 420 * dtSec * dtSec;

  // 1. Verlet integration
  for (let i = 0; i < n; i += 1) {
    const x = chain.xs[i] ?? snap.x;
    const y = chain.ys[i] ?? snap.y;
    const ox = chain.oldXs[i] ?? x;
    const oy = chain.oldYs[i] ?? y;
    const vx = clamp((x - ox) * damping, -12, 12);
    const vy = clamp((y - oy) * damping, -12, 12);
    chain.oldXs[i] = x;
    chain.oldYs[i] = y;
    chain.xs[i] = x + vx;
    chain.ys[i] = y + vy + gravStep;
  }

  // 2. Softly couple center node to Matter rigid body + apply rest-curvature target
  const mid = Math.floor(n / 2);
  const pullStrength = snap.isSleeping ? 0.42 : 0.36;
  for (let i = 0; i < n; i += 1) {
    const t = i / (n - 1);
    const localY = -halfH + t * snap.height;
    const localX =
      (Math.sin(Math.PI * t) * flex.baseArchPx * 0.72 +
        Math.sin(Math.PI * 2 * t) * flex.sWavePx * 0.3) *
      flex.curlSign;
    const targetX = snap.x + localX * cosA - localY * sinA;
    const targetY = snap.y + localX * sinA + localY * cosA;
    const w = i === mid ? 0.55 : pullStrength * 0.32;
    chain.xs[i] = (chain.xs[i] ?? targetX) + (targetX - (chain.xs[i] ?? targetX)) * w;
    chain.ys[i] = (chain.ys[i] ?? targetY) + (targetY - (chain.ys[i] ?? targetY)) * w;
  }

  // 3. PBD distance + bending constraints (3 iterations) + bin containment
  const bendStiff = clamp(0.44 - mat.stiffness * 0.16, 0.16, 0.45);
  const minX = bounds.binLeftX + 4;
  const maxX = bounds.binRightX - 4;
  const minY = bounds.binTopY + 2;
  const maxY = bounds.binBottomY - 3;

  for (let iter = 0; iter < 3; iter += 1) {
    // Structural segment length preservation (zero rubber stretch)
    for (let i = 0; i < n - 1; i += 1) {
      const x1 = chain.xs[i] ?? 0;
      const y1 = chain.ys[i] ?? 0;
      const x2 = chain.xs[i + 1] ?? 0;
      const y2 = chain.ys[i + 1] ?? 0;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.0001) {
        const corr = ((dist - chain.segLen) / dist) * 0.5;
        chain.xs[i] = x1 + dx * corr;
        chain.ys[i] = y1 + dy * corr;
        chain.xs[i + 1] = x2 - dx * corr;
        chain.ys[i + 1] = y2 - dy * corr;
      }
    }

    // Bending constraint (i to i+2) for smooth paper stiffness
    const targetSkip = chain.segLen * 1.92;
    for (let i = 0; i < n - 2; i += 1) {
      const x1 = chain.xs[i] ?? 0;
      const y1 = chain.ys[i] ?? 0;
      const x2 = chain.xs[i + 2] ?? 0;
      const y2 = chain.ys[i + 2] ?? 0;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.0001 && dist < targetSkip) {
        const corr = ((dist - targetSkip) / dist) * 0.5 * bendStiff;
        chain.xs[i] = x1 + dx * corr;
        chain.ys[i] = y1 + dy * corr;
        chain.xs[i + 2] = x2 - dx * corr;
        chain.ys[i + 2] = y2 - dy * corr;
      }
    }

    // Strict bin wall/floor clamping (prevents container penetration)
    for (let i = 0; i < n; i += 1) {
      chain.xs[i] = clamp(chain.xs[i] ?? snap.x, minX, maxX);
      chain.ys[i] = clamp(chain.ys[i] ?? snap.y, minY, maxY);
    }
  }
}

export function createPbdChain(fragmentId: string, stripH: number, nodeCount = 5): PbdCenterlineChain {
  return {
    fragmentId,
    nodeCount,
    segLen: Math.max(6, stripH / (nodeCount - 1)),
    xs: new Float64Array(nodeCount),
    ys: new Float64Array(nodeCount),
    oldXs: new Float64Array(nodeCount),
    oldYs: new Float64Array(nodeCount),
    initialized: false,
  };
}
