import { useCallback, useEffect, useRef, useState } from 'react';
import { createSyntheticSample } from '../../simulators/shredly/assets/syntheticSamples';
import type { MaterialId } from '../../simulators/shredly/domain/types';
import { DeterministicStripSlicer } from '../../simulators/shredly/engine/geometry/slicer';
import { MATERIAL_PROFILES } from '../../simulators/shredly/engine/materials/materials';
import {
  MatterPhysicsWorld,
  type PhysicsBodySnapshot,
  type WorldBounds,
} from '../../simulators/shredly/engine/physics/physicsWorld';
import {
  createPbdChain,
  deriveStripFlexParams,
  evaluateP1Centerline,
  type PaperPhysicsMode,
  type PbdCenterlineChain,
  stepP2Chain,
  type StripFlexParams,
} from './flexiblePaperModel';
import '../../simulators/shredly/ui/planD.css';
import './w11aLab.css';

const FIXED_SEED = 20261219;
const MAX_P2_CHAINS = 16;
const PANEL_W = 360;
const PANEL_H = 360;
const WORLD_BOUNDS: WorldBounds = {
  width: PANEL_W,
  height: PANEL_H,
  binTopY: 16,
  binBottomY: PANEL_H - 14,
  binLeftX: 12,
  binRightX: PANEL_W - 12,
};

export interface PhysicsPanelMetrics {
  mode: PaperPhysicsMode;
  fps: number;
  p50FrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  maxFrameMs: number;
  avgRenderCpuMs: number;
  avgPhysicsCpuMs: number;
  activeBodies: number;
  sleepingBodies: number;
  activePbdChains: number;
  avgContourDeviationPx: number;
}

interface LabEngineState {
  mode: PaperPhysicsMode;
  world: MatterPhysicsWorld;
  flexCache: Map<string, StripFlexParams>;
  p2Chains: Map<string, PbdCenterlineChain>;
  frameTimes: number[];
  renderTimes: number[];
  physTimes: number[];
  lastDeviationPx: number;
  spawnIndex: number;
  spawnAccumMs: number;
}

export interface W11aPhysicsLabTestBridge {
  replay: () => void;
  shakeAll: () => void;
  compactAll: () => void;
  setMaterial: (m: MaterialId) => void;
  getMetrics: () => Record<PaperPhysicsMode, PhysicsPanelMetrics>;
}

declare global {
  interface Window {
    __w11aPhysicsLab?: W11aPhysicsLabTestBridge;
  }
}

function percentile(arr: readonly number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

function drawStripP0(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  snap: PhysicsBodySnapshot,
  timeSec: number,
): number {
  const [u0, v0, u1, v1] = snap.fragment.uv;
  const srcX = u0 * img.naturalWidth;
  const srcW = Math.max(1, (u1 - u0) * img.naturalWidth);
  const srcY = v0 * img.naturalHeight;
  const srcH = Math.max(1, (v1 - v0) * img.naturalHeight);
  const mat = MATERIAL_PROFILES[snap.fragment.materialId];
  const segs = 8;
  const segDstH = snap.height / segs;
  const segSrcH = srcH / segs;
  const topY = -snap.height * 0.5;
  const wave = snap.isSleeping ? 0 : Math.sin(snap.swayFreq * timeSec + snap.phase);
  const curlSign = Math.cos(snap.phase * 1.3) >= 0 ? 1 : -1;

  ctx.save();
  ctx.translate(snap.x, snap.y);
  ctx.rotate(snap.angle);

  let maxDev = 0;
  for (let s = 0; s < segs; s += 1) {
    const t = (s + 0.5) / segs;
    const arch = snap.residualCurl * (Math.sin(Math.PI * t) * 0.92 - 0.34) * curlSign;
    const sway = (snap.isSleeping ? 0 : snap.curlAmp) * Math.sin(Math.PI * t) * wave;
    const offsetX = (arch + sway) * mat.stiffness;
    maxDev = Math.max(maxDev, Math.abs(offsetX));
    const localFlip = snap.flipAngle + 0.28 * Math.sin(Math.PI * t) * wave;
    const cosF = Math.cos(localFlip);
    const absCos = Math.abs(cosF);
    const projW = Math.max(1.4, snap.width * Math.max(0.22, absCos));
    const x0 = -projW * 0.5 + offsetX;
    const y0 = topY + s * segDstH;

    ctx.fillStyle = 'rgba(22, 18, 14, 0.11)';
    ctx.fillRect(x0 + 1.4, y0 + 1.2, projW, segDstH + 0.6);

    if (cosF < 0) {
      ctx.fillStyle = mat.backFaceColor;
      ctx.fillRect(x0, y0, projW, segDstH + 0.6);
    } else {
      ctx.drawImage(img, srcX, srcY + s * segSrcH, srcW, segSrcH, x0, y0, projW, segDstH + 0.6);
    }
  }
  ctx.restore();
  return maxDev;
}

function drawStripP1(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  snap: PhysicsBodySnapshot,
  flex: StripFlexParams,
  timeSec: number,
): number {
  const [u0, v0, u1, v1] = snap.fragment.uv;
  const srcX = u0 * img.naturalWidth;
  const srcW = Math.max(1, (u1 - u0) * img.naturalWidth);
  const srcY = v0 * img.naturalHeight;
  const srcH = Math.max(1, (v1 - v0) * img.naturalHeight);
  const mat = MATERIAL_PROFILES[snap.fragment.materialId];
  const segs = 10;
  const segSrcH = srcH / segs;

  const { samples, maxDeviationPx } = evaluateP1Centerline({
    stripH: snap.height,
    speed: snap.speed,
    timeSec,
    phase: snap.phase,
    swayFreq: snap.swayFreq,
    flipAngle: snap.flipAngle,
    isSleeping: snap.isSleeping,
    flex,
    segments: segs,
  });

  ctx.save();
  ctx.translate(snap.x, snap.y);
  ctx.rotate(snap.angle);

  for (let s = 0; s < segs; s += 1) {
    const p0 = samples[s];
    const p1 = samples[s + 1];
    if (!p0 || !p1) continue;

    const mx = (p0.x + p1.x) * 0.5;
    const my = (p0.y + p1.y) * 0.5;
    const segLen = Math.max(1.2, Math.hypot(p1.x - p0.x, p1.y - p0.y) + 0.75);
    const segAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x) - Math.PI * 0.5;
    const twist = (p0.twistRad + p1.twistRad) * 0.5;
    const cosF = Math.cos(twist);
    const absCos = Math.abs(cosF);
    const projW = Math.max(1.3, snap.width * Math.max(0.16, absCos));

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(segAngle);

    // Contact / curl shadow
    ctx.fillStyle = 'rgba(20, 16, 12, 0.14)';
    ctx.fillRect(-projW * 0.5 + 1.8, -segLen * 0.5 + 1.4, projW, segLen);

    if (cosF < 0) {
      // Matte paper back-face (NEVER mirrored original image)
      ctx.fillStyle = mat.backFaceColor;
      ctx.fillRect(-projW * 0.5, -segLen * 0.5, projW, segLen);
      const shade = 0.08 + (1 - absCos) * 0.3;
      ctx.fillStyle = `rgba(34, 28, 22, ${shade.toFixed(3)})`;
      ctx.fillRect(-projW * 0.5, -segLen * 0.5, projW, segLen);
    } else {
      ctx.drawImage(
        img,
        srcX,
        srcY + s * segSrcH,
        srcW,
        segSrcH,
        -projW * 0.5,
        -segLen * 0.5,
        projW,
        segLen,
      );
      if (absCos < 0.94) {
        const shade = (1 - absCos) * 0.28;
        ctx.fillStyle = `rgba(26, 22, 18, ${shade.toFixed(3)})`;
        ctx.fillRect(-projW * 0.5, -segLen * 0.5, projW, segLen);
      }
    }

    // Specular belly curvature highlight + left rim highlight
    const spec = (Math.sin(Math.PI * ((s + 0.5) / segs)) * 0.16 + mat.glossiness * 0.24) * absCos;
    if (spec > 0.02) {
      ctx.fillStyle = `rgba(255, 252, 246, ${Math.min(0.42, spec).toFixed(3)})`;
      ctx.fillRect(-projW * 0.5, -segLen * 0.5, projW * 0.38, segLen);
    }
    ctx.restore();
  }

  ctx.restore();
  return maxDeviationPx;
}

function drawStripP2(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  snap: PhysicsBodySnapshot,
  chain: PbdCenterlineChain,
  flex: StripFlexParams,
  timeSec: number,
): number {
  const [u0, v0, u1, v1] = snap.fragment.uv;
  const srcX = u0 * img.naturalWidth;
  const srcW = Math.max(1, (u1 - u0) * img.naturalWidth);
  const srcY = v0 * img.naturalHeight;
  const srcH = Math.max(1, (v1 - v0) * img.naturalHeight);
  const mat = MATERIAL_PROFILES[snap.fragment.materialId];
  const segs = chain.nodeCount - 1;
  const segSrcH = srcH / segs;

  let maxDev = 0;
  for (let s = 0; s < segs; s += 1) {
    const x0 = chain.xs[s] ?? snap.x;
    const y0 = chain.ys[s] ?? snap.y;
    const x1 = chain.xs[s + 1] ?? snap.x;
    const y1 = chain.ys[s + 1] ?? snap.y;
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const segLen = Math.max(2, Math.hypot(x1 - x0, y1 - y0) + 1.0);
    const segAngle = Math.atan2(y1 - y0, x1 - x0) - Math.PI * 0.5;
    const t = (s + 0.5) / segs;
    const twist =
      snap.flipAngle +
      flex.helicalTwistRad * (t - 0.5) +
      0.22 * Math.sin(snap.swayFreq * timeSec + snap.phase + t * 2);
    const cosF = Math.cos(twist);
    const absCos = Math.abs(cosF);
    const projW = Math.max(1.3, snap.width * Math.max(0.16, absCos));

    // Measure perpendicular distance from rigid body axis
    const dev = Math.abs(
      (mx - snap.x) * Math.cos(snap.angle) + (my - snap.y) * Math.sin(snap.angle),
    );
    maxDev = Math.max(maxDev, dev);

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(segAngle);
    ctx.fillStyle = 'rgba(20, 16, 12, 0.14)';
    ctx.fillRect(-projW * 0.5 + 1.8, -segLen * 0.5 + 1.4, projW, segLen);

    if (cosF < 0) {
      ctx.fillStyle = mat.backFaceColor;
      ctx.fillRect(-projW * 0.5, -segLen * 0.5, projW, segLen);
    } else {
      ctx.drawImage(
        img,
        srcX,
        srcY + s * segSrcH,
        srcW,
        segSrcH,
        -projW * 0.5,
        -segLen * 0.5,
        projW,
        segLen,
      );
    }
    ctx.restore();
  }

  return maxDev;
}

export interface PaperPhysicsLabProps {
  onNavigate: (path: string) => void;
}

const MATERIALS: ReadonlyArray<{ id: MaterialId; label: string }> = [
  { id: 'plain_paper', label: '普通纸' },
  { id: 'thermal_paper', label: '热敏纸（强卷曲）' },
  { id: 'photo_paper', label: '照片纸（挺括高光）' },
  { id: 'kraft_paper', label: '牛皮纸（厚重折痕）' },
  { id: 'film', label: '塑料薄膜（光滑扭转）' },
];

export default function PaperPhysicsLab({ onNavigate }: PaperPhysicsLabProps) {
  const [material, setMaterial] = useState<MaterialId>('plain_paper');
  const [paused, setPaused] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [metricsView, setMetricsView] = useState<Record<PaperPhysicsMode, PhysicsPanelMetrics> | null>(
    null,
  );

  const canvasRefs = useRef<Record<PaperPhysicsMode, HTMLCanvasElement | null>>({
    p0: null,
    p1: null,
    p2: null,
  });
  const enginesRef = useRef<Record<PaperPhysicsMode, LabEngineState> | null>(null);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const shakeAll = useCallback(() => {
    const engines = enginesRef.current;
    if (!engines) return;
    let seed = 0x53484b;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const mode of ['p0', 'p1', 'p2'] as const) {
      engines[mode].world.applyShakeImpulse(1, 1, rng);
    }
  }, []);

  const compactAll = useCallback(() => {
    const engines = enginesRef.current;
    if (!engines) return;
    for (const mode of ['p0', 'p1', 'p2'] as const) {
      engines[mode].world.applyCompactStep(PANEL_H * 0.68, 0.35);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let sampleUrl = '';
    const slicer = new DeterministicStripSlicer();

    const makeState = (mode: PaperPhysicsMode): LabEngineState => {
      const world = new MatterPhysicsWorld();
      world.init(WORLD_BOUNDS);
      return {
        mode,
        world,
        flexCache: new Map(),
        p2Chains: new Map(),
        frameTimes: [],
        renderTimes: [],
        physTimes: [],
        lastDeviationPx: 0,
        spawnIndex: 0,
        spawnAccumMs: 0,
      };
    };

    const engines: Record<PaperPhysicsMode, LabEngineState> = {
      p0: makeState('p0'),
      p1: makeState('p1'),
      p2: makeState('p2'),
    };
    enginesRef.current = engines;

    const buildMetricsSnapshot = (): Record<PaperPhysicsMode, PhysicsPanelMetrics> => {
      const out = {} as Record<PaperPhysicsMode, PhysicsPanelMetrics>;
      for (const mode of ['p0', 'p1', 'p2'] as const) {
        const st = engines[mode];
        const pStats = st.world.getStats();
        const avgF =
          st.frameTimes.length > 0
            ? st.frameTimes.reduce((a, b) => a + b, 0) / st.frameTimes.length
            : 16.67;
        const avgR =
          st.renderTimes.length > 0
            ? st.renderTimes.reduce((a, b) => a + b, 0) / st.renderTimes.length
            : 0;
        const avgP =
          st.physTimes.length > 0
            ? st.physTimes.reduce((a, b) => a + b, 0) / st.physTimes.length
            : 0;
        out[mode] = {
          mode,
          fps: Number((1000 / Math.max(1, avgF)).toFixed(1)),
          p50FrameMs: percentile(st.frameTimes, 0.5),
          p95FrameMs: percentile(st.frameTimes, 0.95),
          p99FrameMs: percentile(st.frameTimes, 0.99),
          maxFrameMs: percentile(st.frameTimes, 1),
          avgRenderCpuMs: Number(avgR.toFixed(3)),
          avgPhysicsCpuMs: Number(avgP.toFixed(3)),
          activeBodies: pStats.awakeBodies,
          sleepingBodies: pStats.sleepingBodies,
          activePbdChains: st.p2Chains.size,
          avgContourDeviationPx: Number(st.lastDeviationPx.toFixed(2)),
        };
      }
      return out;
    };

    if (typeof __TACTILE_TEST_HOOKS__ !== 'undefined' && __TACTILE_TEST_HOOKS__) {
      window.__w11aPhysicsLab = {
        replay: () => {
          setRunKey((k) => k + 1);
        },
        shakeAll,
        compactAll,
        setMaterial: (m) => {
          setMaterial(m);
        },
        getMetrics: buildMetricsSnapshot,
      };
    }

    void createSyntheticSample('receipt', 'lab_receipt.png', 'zh-CN').then((sample) => {
      if (cancelled) return;
      sampleUrl = URL.createObjectURL(sample.blob);
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const plan = slicer.createPlan({
          jobId: `lab-${material}-${String(FIXED_SEED)}`,
          textureId: 'lab-tex',
          imageWidth: sample.width,
          imageHeight: sample.height,
          materialId: material,
          cutMode: 'strip',
          seed: FIXED_SEED,
        });

        let lastTs = performance.now();
        let simTimeSec = 0;
        let uiTick = 0;

        const tick = (now: number) => {
          if (cancelled) return;
          const dtMs = Math.min(100, Math.max(1, now - lastTs));
          lastTs = now;

          if (!pausedRef.current) {
            simTimeSec += 1 / 60;
            for (const mode of ['p0', 'p1', 'p2'] as const) {
              const st = engines[mode];
              st.frameTimes.push(dtMs);
              if (st.frameTimes.length > 240) st.frameTimes.shift();

              const tPhys0 = performance.now();
              // Progressive deterministic strip release from slot
              st.spawnAccumMs += 1000 / 60;
              if (st.spawnIndex < plan.fragments.length && st.spawnAccumMs >= 65) {
                st.spawnAccumMs = 0;
                const frag = plan.fragments[st.spawnIndex];
                if (frag) {
                  const t =
                    plan.fragments.length > 1
                      ? st.spawnIndex / (plan.fragments.length - 1)
                      : 0.5;
                  const stripW = Math.max(7, (PANEL_W * 0.58) / plan.fragments.length);
                  const stripH = 112;
                  st.world.spawnReleasedFragment({
                    jobId: plan.jobId,
                    fragment: frag,
                    x: PANEL_W * 0.5 + (t - 0.5) * (PANEL_W * 0.58),
                    y: 44,
                    width: stripW,
                    height: stripH,
                    angleRad: (t - 0.5) * 0.16,
                    vx: (t - 0.5) * 20,
                    vy: 95,
                    angularVelocity: (t - 0.5) * 0.65,
                    curlAmp: 4.5,
                    swayFreq: 2.6 + (st.spawnIndex % 5) * 0.35,
                    phase: t * Math.PI * 2,
                    residualCurl: MATERIAL_PROFILES[material].residualCurlPx + 1.8,
                    flipPhase: t * 1.4,
                    flipVel: 0.9,
                  });
                }
                st.spawnIndex += 1;
              }

              st.world.step(1000 / 60);
              const snaps = st.world.getSnapshots();

              // Step P2 PBD chains only for up to MAX_P2_CHAINS active non-sleeping strips
              if (mode === 'p2') {
                const activeSet = new Set<string>();
                for (let i = snaps.length - 1; i >= 0 && activeSet.size < MAX_P2_CHAINS; i -= 1) {
                  const s = snaps[i];
                  if (s && !s.isSleeping) {
                    activeSet.add(s.fragmentId);
                    let chain = st.p2Chains.get(s.fragmentId);
                    if (!chain) {
                      chain = createPbdChain(s.fragmentId, s.height, 5);
                      st.p2Chains.set(s.fragmentId, chain);
                    }
                    let flex = st.flexCache.get(s.fragmentId);
                    if (!flex) {
                      flex = deriveStripFlexParams(s.fragment.seed, material, s.height);
                      st.flexCache.set(s.fragmentId, flex);
                    }
                    stepP2Chain(chain, s, WORLD_BOUNDS, flex, 1 / 60);
                  }
                }
                // Evict sleeping/out-of-budget chains so they fall back cleanly to P1
                for (const key of st.p2Chains.keys()) {
                  if (!activeSet.has(key)) {
                    st.p2Chains.delete(key);
                  }
                }
              }
              st.physTimes.push(performance.now() - tPhys0);
              if (st.physTimes.length > 240) st.physTimes.shift();

              // Render panel
              const canvas = canvasRefs.current[mode];
              if (canvas) {
                const dpr = Math.min(2, window.devicePixelRatio || 1);
                if (canvas.width !== Math.round(PANEL_W * dpr)) {
                  canvas.width = Math.round(PANEL_W * dpr);
                  canvas.height = Math.round(PANEL_H * dpr);
                }
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  const tRen0 = performance.now();
                  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                  ctx.clearRect(0, 0, PANEL_W, PANEL_H);

                  // Draw narrow cutter throat reference bar at top
                  ctx.fillStyle = '#23201d';
                  ctx.fillRect(0, 0, PANEL_W, 18);
                  ctx.fillStyle = '#d95d39';
                  ctx.fillRect(PANEL_W * 0.16, 15, PANEL_W * 0.68, 2);

                  let devSum = 0;
                  for (const snap of snaps) {
                    let flex = st.flexCache.get(snap.fragmentId);
                    if (!flex) {
                      flex = deriveStripFlexParams(snap.fragment.seed, material, snap.height);
                      st.flexCache.set(snap.fragmentId, flex);
                    }
                    if (mode === 'p0') {
                      devSum += drawStripP0(ctx, img, snap, simTimeSec);
                    } else if (mode === 'p1') {
                      devSum += drawStripP1(ctx, img, snap, flex, simTimeSec);
                    } else {
                      const chain = st.p2Chains.get(snap.fragmentId);
                      if (chain && chain.initialized) {
                        devSum += drawStripP2(ctx, img, snap, chain, flex, simTimeSec);
                      } else {
                        devSum += drawStripP1(ctx, img, snap, flex, simTimeSec);
                      }
                    }
                  }
                  st.lastDeviationPx = snaps.length > 0 ? devSum / snaps.length : 0;
                  st.renderTimes.push(performance.now() - tRen0);
                  if (st.renderTimes.length > 240) st.renderTimes.shift();
                }
              }
            }

            uiTick += 1;
            if (uiTick % 12 === 0) {
              setMetricsView(buildMetricsSnapshot());
            }
          }

          rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
      };
      img.src = sampleUrl;
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (sampleUrl) URL.revokeObjectURL(sampleUrl);
      for (const mode of ['p0', 'p1', 'p2'] as const) {
        engines[mode].world.dispose();
      }
      enginesRef.current = null;
      if (typeof __TACTILE_TEST_HOOKS__ !== 'undefined' && __TACTILE_TEST_HOOKS__) {
        delete window.__w11aPhysicsLab;
      }
    };
  }, [material, runKey, shakeAll, compactAll]);

  return (
    <div className="phys-lab-root" data-testid="lab-paper-physics">
      <header className="lab-topbar">
        <div className="lab-topbar-left">
          <button
            type="button"
            className="pd-icon-btn"
            onClick={() => {
              onNavigate('/lab');
            }}
          >
            ← Lab
          </button>
          <span className="lab-proto-pill">
            W1.1a 柔性纸张对照实验 · P0 vs P1 vs P2（固定种子 {String(FIXED_SEED)}）
          </span>
        </div>
        <nav className="lab-switcher">
          <button
            type="button"
            className="lab-tab"
            onClick={() => {
              onNavigate('/lab/hmi-a');
            }}
          >
            HMI A
          </button>
          <button
            type="button"
            className="lab-tab"
            onClick={() => {
              onNavigate('/lab/hmi-b');
            }}
          >
            HMI B
          </button>
          <button type="button" className="lab-tab is-current">
            P0/P1/P2
          </button>
        </nav>
      </header>

      <div className="phys-lab-controls">
        <button
          type="button"
          className="pd-btn pd-btn-accent pd-btn-sm"
          data-testid="phys-replay"
          onClick={() => {
            setRunKey((k) => k + 1);
          }}
        >
          重播同种子切碎
        </button>
        <button
          type="button"
          className="pd-btn pd-btn-sm"
          data-testid="phys-pause"
          onClick={() => {
            setPaused((p) => !p);
          }}
        >
          {paused ? '继续' : '暂停'}
        </button>
        <button
          type="button"
          className="pd-btn pd-btn-sm"
          data-testid="phys-shake"
          onClick={shakeAll}
        >
          同步抖一抖
        </button>
        <button
          type="button"
          className="pd-btn pd-btn-sm"
          data-testid="phys-compact"
          onClick={compactAll}
        >
          同步压一压
        </button>
        <select
          aria-label="纸张材质"
          data-testid="phys-material-select"
          value={material}
          onChange={(e) => {
            setMaterial(e.target.value as MaterialId);
          }}
          style={{
            minHeight: 34,
            padding: '0 10px',
            borderRadius: 9,
            background: '#2c2926',
            color: '#f3ede3',
            border: '1px solid rgba(255,255,255,0.16)',
            fontSize: 12,
          }}
        >
          {MATERIALS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <main className="phys-lab-grid">
        {(
          [
            {
              id: 'p0',
              title: 'P0 · W1.0 现有基线',
              sub: '轴对齐切片 · 小残余卷曲',
            },
            {
              id: 'p1',
              title: 'P1 · 轻量柔性中心线（推荐）',
              sub: '连续中心线 + 切线旋转 + 螺旋轴向扭转',
            },
            {
              id: 'p2',
              title: 'P2 · 局部增强 5 节点 PBD',
              sub: '活跃长条 PBD 链 + 休眠回退 P1',
            },
          ] as const
        ).map((col) => {
          const m = metricsView?.[col.id];
          return (
            <section key={col.id} className="phys-panel" data-testid={`phys-panel-${col.id}`}>
              <div className="phys-panel-head">
                <strong>{col.title}</strong>
                <span style={{ opacity: 0.7 }}>{col.sub}</span>
              </div>
              <div className="phys-panel-canvas-wrap">
                <canvas
                  ref={(el) => {
                    canvasRefs.current[col.id] = el;
                  }}
                  className="phys-panel-canvas"
                />
              </div>
              <div className="phys-panel-metrics">
                <span>FPS {m ? String(m.fps) : '--'}</span>
                <span>P95 {m ? `${String(m.p95FrameMs)}ms` : '--'}</span>
                <span>Render {m ? `${String(m.avgRenderCpuMs)}ms` : '--'}</span>
                <span>Phys {m ? `${String(m.avgPhysicsCpuMs)}ms` : '--'}</span>
                <span>Dev {m ? `${String(m.avgContourDeviationPx)}px` : '--'}</span>
                {col.id === 'p2' ? (
                  <span>PBD {m ? String(m.activePbdChains) : '0'}</span>
                ) : null}
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}
