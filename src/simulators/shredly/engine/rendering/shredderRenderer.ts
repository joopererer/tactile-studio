import {
  DEFAULT_PAPER_SCALE_PERCENT,
  mapPaperMmToScenePx,
  type PaperSizePresetId,
  resolveVirtualPaperDimensionsMm,
  sanitizePaperScalePercent,
} from '../../domain/paperSize';
import { computeEmergingStripUv, createSeededRng } from '../geometry/slicer';
import { MATERIAL_PROFILES } from '../materials/materials';
import type { FragmentGeometrySample } from '../physics/binCapacity';
import type { PhysicsBodySnapshot, WorldBounds } from '../physics/physicsWorld';
import type {
  EngineDisposable,
  Fragment,
  ReleasedFragmentSeedState,
  ShredPlan,
  TimelineSnapshot,
} from '../types';
import {
  deriveStripFlexParamsP1,
  evaluateP1Centerline,
  type StripFlexParamsP1,
} from './flexibleStripP1';
import {
  type ArchivedPieceRecord,
  PILE_ATLAS_TILE_SIZE,
  PileAtlasCache,
} from './pileAtlas';
import { TextureRegistry } from './textureRegistry';

export const MAX_RENDER_DPR = 2;
export const MAX_CANVAS_BACKING_PIXELS = 2_400_000;
export const FEED_PERSPECTIVE_BANDS = 16;
export const STRIP_FLEX_SEGMENTS = 8;

function resolveBoundedDpr(
  cssWidth: number,
  cssHeight: number,
  requestedDpr = 1,
): number {
  const base = Math.min(MAX_RENDER_DPR, Math.max(1, requestedDpr));
  const area = Math.max(1, cssWidth * cssHeight);
  const capFromPixels = Math.sqrt(MAX_CANVAS_BACKING_PIXELS / area);
  return Math.max(1, Math.min(base, capFromPixels));
}

export function computeUnifiedSheetMetrics(params: {
  feedWidth: number;
  feedHeight: number;
  binWidth: number;
  binHeight: number;
  texWidth: number;
  texHeight: number;
  floorMargin?: number;
  paperSizePreset?: PaperSizePresetId;
  paperScalePercent?: number;
}): {
  drawW: number;
  drawH: number;
  baseLeft: number;
  hoverY: number;
  sheetX: number;
  sheetW: number;
  sheetH: number;
  floorY: number;
} {
  const texW = Math.max(1, params.texWidth);
  const texH = Math.max(1, params.texHeight);
  const floorMargin = params.floorMargin ?? 30;
  const binW = Math.max(0, params.binWidth);
  const binH = Math.max(0, params.binHeight);
  const floorY = binH - floorMargin;
  const binSidePad = clamp(binW * 0.032, 6, 20);
  const maxBinW = Math.max(48, binW - binSidePad * 2);

  if (params.feedWidth > 0 && params.feedHeight > 0) {
    const preset: PaperSizePresetId = params.paperSizePreset ?? 'auto';
    const scalePct = params.paperScalePercent ?? 100;
    const virtualMm = resolveVirtualPaperDimensionsMm(texW, texH, preset, scalePct);
    const padX = clamp(params.feedWidth * 0.048, 16, 32);
    const maxW = Math.max(40, params.feedWidth - padX * 2);

    // Anchor physical scale strictly to the machine's 220 mm effective throat width.
    // Do NOT shrink width to fit feed-stage height: tall sheets (e.g. A4 portrait
    // at 210 × 297 mm -> 95.5% slot width) extend naturally above the feed viewport
    // clip edge while preserving exact aspect ratio and input-to-output width parity.
    const slotW = binW > 0 ? maxBinW : maxW;
    const mmMapped = mapPaperMmToScenePx(virtualMm, slotW);
    const drawW = Math.min(slotW, Math.max(12, mmMapped.widthPx));
    const drawH = Math.max(12, (drawW * texH) / texW);
    const baseLeft = (params.feedWidth - drawW) * 0.5;
    // Keep tall sheets anchored close to the rollers so the lower edge is always visible
    const hoverY =
      drawH > params.feedHeight - 32
        ? Math.min(20, Math.max(-drawH + params.feedHeight - 16, params.feedHeight - drawH - 18))
        : clamp(params.feedHeight * 0.14, 22, 42);

    // Exact 1:1 width parity & isotropic aspect ratio across cutter blades into the bin.
    const sheetW = drawW;
    const sheetH = drawH;
    const sheetX = binW > 0 ? (binW - sheetW) * 0.5 : 0;

    return {
      drawW,
      drawH,
      baseLeft,
      hoverY,
      sheetX,
      sheetW,
      sheetH,
      floorY,
    };
  }

  // Headless / bin-only fallback (e.g., unit tests without DropZone mounted)
  const fallbackMaxW = Math.max(48, binW - binSidePad * 2);
  const fallbackMaxH = Math.max(36, Math.max(48, floorY) * 0.85);
  const fallbackScale = Math.min(fallbackMaxW / texW, fallbackMaxH / texH);
  const sheetW = Math.max(24, texW * fallbackScale);
  const sheetH = Math.max(20, texH * fallbackScale);
  const sheetX = (binW - sheetW) * 0.5;

  return {
    drawW: sheetW,
    drawH: sheetH,
    baseLeft: sheetX,
    hoverY: 24,
    sheetX,
    sheetW,
    sheetH,
    floorY,
  };
}

export interface ActiveTextureSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  release(): void;
}

interface StripMotionProfile {
  phase: number;
  swayFreq: number;
  curlAmp: number;
  residualCurl: number;
  releaseStagger: number;
  releaseAngle: number;
  releaseSpreadX: number;
  releaseVy: number;
  flipVel: number;
}

export interface ExtractingCardRenderState {
  textureId: string;
  texture: ActiveTextureSource;
  /** Normalized center & size inside the dropzone stage [0..1] for resize continuity */
  startCxNorm: number;
  startCyNorm: number;
  startWidthNorm: number;
  startHeightNorm: number;
  startAngleRad: number;
  liftProgress: number;
  moveProgress: number;
  holdProgress: number;
  materialBackingTint?: string;
}

export interface ShredderCanvasRenderer extends EngineDisposable {
  attach(binCanvas: HTMLCanvasElement): void;
  attachFeedCanvas?(feedCanvas: HTMLCanvasElement): void;
  attachRollerElement?(rollerEl: HTMLElement | null): void;
  attachChassisElement?(chassisEl: HTMLElement | null): void;
  setThroatGapPx?(gapPx: number): void;
  resize(cssWidth: number, cssHeight: number, devicePixelRatio?: number): void;
  resizeFeed?(cssWidth: number, cssHeight: number, devicePixelRatio?: number): void;
  setReducedMotion(reduced: boolean): void;
  setDebugOverlay?(enabled: boolean): void;
  setActivePaper(
    texture: ActiveTextureSource | null,
    plan: ShredPlan | null,
  ): void;
  setExtractingCard?(state: ExtractingCardRenderState | null): void;
  setPaperSizePreset?(preset: PaperSizePresetId): void;
  setPaperScalePercent?(percent: number): void;
  setFlexSegments?(segments: number): void;
  updateActivePlan?(plan: ShredPlan): void;
  extractPendingReleases?(snapshot: TimelineSnapshot): ReleasedFragmentSeedState[];
  retainBinTexture?(textureId: string): boolean;
  releaseBinTexture?(textureId: string): void;
  getBinWorldBounds?(): WorldBounds | null;
  computeBinSheetSize?(texWidth: number, texHeight: number): {
    sheetW: number;
    sheetH: number;
  };
  getTextureStats?(): { entryCount: number; totalEstimatedBytes: number };
  archiveSettledJob?(
    jobId: string,
    snapshots: readonly PhysicsBodySnapshot[],
    boundsOverride?: WorldBounds,
  ): boolean;
  getArchivedGeometrySamples?(boundsOverride?: WorldBounds): readonly FragmentGeometrySample[];
  getArchivedVisualStats?(): {
    archivedJobs: number;
    archivedPieces: number;
    archivedVisualFragments: number;
  };
  applyShakeToArchived?(intensityNorm: number, rng: () => number): void;
  applyCompactToArchived?(
    platenHeightFromFloorNorm: number,
    stepFraction: number,
  ): void;
  setBinShakeOffset?(offset: { dx: number; dy: number; tilt: number } | null): void;
  setCompactionPlatenState?(
    state: { active: boolean; platenY: number; pressureProgress: number } | null,
  ): void;
  getMemoryBudgetStats?(): {
    liveTextureBytes: number;
    pileAtlasBytes: number;
    offscreenCacheBytes: number;
    archiveMetaBytes: number;
    totalRendererMemoryBytes: number;
  };
  renderFrame(
    snapshot: TimelineSnapshot,
    physicsBodies?: readonly PhysicsBodySnapshot[],
    physicsTimeMs?: number,
    motorLoad?: number,
  ): void;
  clearActiveJob(): void;
  clearBin(): void;
  startBinDumpAnimation?(): void;
  stepBinDump?(dtMs: number): boolean;
  hasActiveDumpAnimation?(): boolean;
  getPerfBreakdown?(): {
    sleepingCacheFullRebuilds: number;
    sleepingCacheIncrementalPaints: number;
    lastSleepingCachePaintMs: number;
    lastEmptyBinMs: number;
    lastResizeMs: number;
  };
  renderIdleLayer(): void;
  getLastBinPaintStats?(): { nonEmptyDraws: number; settledCount: number };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function easeOutQuad(t: number): number {
  const inv = 1 - clamp(t, 0, 1);
  return 1 - inv * inv;
}

/**
 * M2 dual-canvas renderer (upper 16-band perspective feed + lower 8-segment
 * flexible/curling/flipping Matter-backed strips in the persistent collector bin).
 */
export class M2ShredderRenderer implements ShredderCanvasRenderer {
  private feedCanvas: HTMLCanvasElement | null = null;
  private feedCtx: CanvasRenderingContext2D | null = null;
  private feedWidth = 0;
  private feedHeight = 0;
  private feedDpr = 1;

  private binCanvas: HTMLCanvasElement | null = null;
  private binCtx: CanvasRenderingContext2D | null = null;
  private binWidth = 0;
  private binHeight = 0;
  private binDpr = 1;

  private rollerEl: HTMLElement | null = null;
  private chassisEl: HTMLElement | null = null;
  private throatGapPx = 22;
  private reducedMotion = false;
  private debugOverlay = false;
  private paperSizePreset: PaperSizePresetId = 'auto';
  private paperScalePercent: number = DEFAULT_PAPER_SCALE_PERCENT;
  private flexSegments = STRIP_FLEX_SEGMENTS;
  private readonly flexParamsCache = new Map<string, StripFlexParamsP1>();

  private readonly textures = new TextureRegistry();
  private readonly pileAtlas = new PileAtlasCache();
  private activeTextureId: string | null = null;
  private activePlan: ShredPlan | null = null;
  private extractingCard: ExtractingCardRenderState | null = null;
  private stripProfiles: StripMotionProfile[] = [];
  private readonly handedOffIndices = new Set<number>();
  private readonly retainedBinTextureIds: string[] = [];

  private lastSnapshot: TimelineSnapshot | null = null;
  private lastPhysicsBodies: readonly PhysicsBodySnapshot[] = [];
  private lastPhysicsTimeMs = 0;
  private nonEmptyDraws = 0;
  private onBoundsChange: ((bounds: WorldBounds) => void) | null = null;

  // Offscreen caches for stationary sleeping paper pile + archived atlas strata
  private sleepingCacheCanvas: HTMLCanvasElement | null = null;
  private sleepingCacheCtx: CanvasRenderingContext2D | null = null;
  private sleepingCacheKey = '';
  private readonly cachedSleepingIds = new Set<string>();
  private historicalCacheCanvas: HTMLCanvasElement | null = null;
  private historicalCacheCtx: CanvasRenderingContext2D | null = null;
  private historicalCacheKey = '';
  private historicalCacheDirty = true;
  private binBackdropCanvas: HTMLCanvasElement | null = null;
  private binBackdropCtx: CanvasRenderingContext2D | null = null;
  private binBackdropKey = '';
  private binShakeOffset: { dx: number; dy: number; tilt: number } | null = null;
  private platenState: {
    active: boolean;
    platenY: number;
    pressureProgress: number;
  } | null = null;
  private sleepingCacheFullRebuilds = 0;
  private sleepingCacheIncrementalPaints = 0;
  private lastSleepingCachePaintMs = 0;
  private lastEmptyBinMs = 0;
  private lastResizeMs = 0;

  private binDumpCanvas: HTMLCanvasElement | null = null;
  private binDumpCtx: CanvasRenderingContext2D | null = null;
  private binDumpActive = false;
  private binDumpElapsedMs = 0;
  private readonly binDumpDurationMs = 360;

  setBoundsChangeListener(cb: ((bounds: WorldBounds) => void) | null): void {
    this.onBoundsChange = cb;
  }

  attach(binCanvas: HTMLCanvasElement): void {
    this.binCanvas = binCanvas;
    this.binCtx = binCanvas.getContext('2d');
    this.renderCurrentState();
  }

  attachFeedCanvas(feedCanvas: HTMLCanvasElement): void {
    this.feedCanvas = feedCanvas;
    this.feedCtx = feedCanvas.getContext('2d');
    this.renderCurrentState();
  }

  attachRollerElement(rollerEl: HTMLElement | null): void {
    this.rollerEl = rollerEl;
  }

  attachChassisElement(chassisEl: HTMLElement | null): void {
    this.chassisEl = chassisEl;
    if (!chassisEl) return;
    chassisEl.style.transform = '';
  }

  setThroatGapPx(gapPx: number): void {
    this.throatGapPx = clamp(gapPx, 10, 64);
  }

  resize(cssWidth: number, cssHeight: number, devicePixelRatio = 1): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.binWidth = Math.max(0, cssWidth);
    this.binHeight = Math.max(0, cssHeight);
    this.binDpr = resolveBoundedDpr(this.binWidth, this.binHeight, devicePixelRatio);

    if (this.binCanvas) {
      this.binCanvas.width = Math.round(this.binWidth * this.binDpr);
      this.binCanvas.height = Math.round(this.binHeight * this.binDpr);
    }
    this.invalidateSleepingCache();
    const bounds = this.getBinWorldBounds();
    if (bounds) {
      this.onBoundsChange?.(bounds);
    }
    this.renderCurrentState();
    if (typeof performance !== 'undefined') {
      this.lastResizeMs = Number((performance.now() - t0).toFixed(2));
    }
  }

  resizeFeed(cssWidth: number, cssHeight: number, devicePixelRatio = 1): void {
    this.feedWidth = Math.max(0, cssWidth);
    this.feedHeight = Math.max(0, cssHeight);
    this.feedDpr = resolveBoundedDpr(this.feedWidth, this.feedHeight, devicePixelRatio);

    if (this.feedCanvas) {
      this.feedCanvas.width = Math.round(this.feedWidth * this.feedDpr);
      this.feedCanvas.height = Math.round(this.feedHeight * this.feedDpr);
    }
    this.renderCurrentState();
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.invalidateSleepingCache();
    this.renderCurrentState();
  }

  setDebugOverlay(enabled: boolean): void {
    this.debugOverlay = enabled;
    this.invalidateSleepingCache();
    this.renderCurrentState();
  }

  getBinWorldBounds(): WorldBounds | null {
    if (this.binWidth <= 0 || this.binHeight <= 0) return null;
    // Bin floor sits just above the bottom translucent footer overlay (28px)
    const floorY = Math.max(48, this.binHeight - 28);
    return {
      width: this.binWidth,
      height: this.binHeight,
      binTopY: 0,
      binBottomY: floorY,
      binLeftX: 4,
      binRightX: Math.max(40, this.binWidth - 4),
    };
  }

  computeBinSheetSize(texWidth: number, texHeight: number): {
    sheetW: number;
    sheetH: number;
  } {
    const layout = this.computeBinSheetLayout(texWidth, texHeight);
    return { sheetW: layout.sheetW, sheetH: layout.sheetH };
  }

  getTextureStats(): { entryCount: number; totalEstimatedBytes: number } {
    return {
      entryCount: this.textures.entryCount,
      totalEstimatedBytes: this.textures.totalEstimatedBytes,
    };
  }

  getMemoryBudgetStats(): {
    liveTextureBytes: number;
    pileAtlasBytes: number;
    offscreenCacheBytes: number;
    archiveMetaBytes: number;
    totalRendererMemoryBytes: number;
  } {
    const liveTextureBytes = this.textures.totalEstimatedBytes;
    const atlasMem = this.pileAtlas.getMemoryStats();
    const sleepingBytes = this.sleepingCacheCanvas
      ? this.sleepingCacheCanvas.width * this.sleepingCacheCanvas.height * 4
      : 0;
    const histBytes = this.historicalCacheCanvas
      ? this.historicalCacheCanvas.width * this.historicalCacheCanvas.height * 4
      : 0;
    const backdropBytes = this.binBackdropCanvas
      ? this.binBackdropCanvas.width * this.binBackdropCanvas.height * 4
      : 0;
    const offscreenCacheBytes =
      atlasMem.deepFloorBytes + sleepingBytes + histBytes + backdropBytes;
    return {
      liveTextureBytes,
      pileAtlasBytes: atlasMem.pileAtlasBytes,
      offscreenCacheBytes,
      archiveMetaBytes: atlasMem.archiveMetaBytes,
      totalRendererMemoryBytes:
        liveTextureBytes +
        atlasMem.pileAtlasBytes +
        offscreenCacheBytes +
        atlasMem.archiveMetaBytes,
    };
  }

  archiveSettledJob(
    jobId: string,
    snapshots: readonly PhysicsBodySnapshot[],
    boundsOverride?: WorldBounds,
  ): boolean {
    const bounds = this.getBinWorldBounds() ?? boundsOverride ?? null;
    if (!bounds || snapshots.length === 0) return false;
    const texId = snapshots[0]?.fragment.textureId ?? jobId;
    const tex = this.textures.get(texId);
    const archived = this.pileAtlas.archiveJob({
      jobId,
      texture: tex,
      fragments: snapshots,
      bounds,
      paintPieceOnDeepFloor: (floorCtx, piece, b) => {
        this.paintArchivedPiece(floorCtx, piece, b);
      },
    });
    if (archived) {
      this.historicalCacheDirty = true;
      this.invalidateSleepingCache();
    }
    return archived;
  }

  getArchivedGeometrySamples(boundsOverride?: WorldBounds): readonly FragmentGeometrySample[] {
    const bounds = this.getBinWorldBounds() ?? boundsOverride ?? null;
    if (!bounds) return [];
    return this.pileAtlas.getGeometrySamples(bounds);
  }

  getArchivedVisualStats(): {
    archivedJobs: number;
    archivedPieces: number;
    archivedVisualFragments: number;
  } {
    return {
      archivedJobs: this.pileAtlas.archivedJobCount,
      archivedPieces: this.pileAtlas.archivedPieceCount,
      archivedVisualFragments: this.pileAtlas.archivedVisualCount,
    };
  }

  applyShakeToArchived(intensityNorm: number, rng: () => number): void {
    if (this.pileAtlas.archivedPieceCount === 0) return;
    this.pileAtlas.applyShake(intensityNorm, rng);
    this.historicalCacheDirty = true;
  }

  applyCompactToArchived(
    platenHeightFromFloorNorm: number,
    stepFraction: number,
  ): void {
    if (this.pileAtlas.archivedPieceCount === 0) return;
    this.pileAtlas.applyCompactStep(platenHeightFromFloorNorm, stepFraction);
    this.historicalCacheDirty = true;
  }

  setBinShakeOffset(
    offset: { dx: number; dy: number; tilt: number } | null,
  ): void {
    this.binShakeOffset = offset;
  }

  setCompactionPlatenState(
    state: { active: boolean; platenY: number; pressureProgress: number } | null,
  ): void {
    this.platenState = state;
  }

  setActivePaper(
    texture: ActiveTextureSource | null,
    plan: ShredPlan | null,
  ): void {
    if (this.activeTextureId) {
      this.textures.release(this.activeTextureId);
      this.activeTextureId = null;
    }

    this.handedOffIndices.clear();
    this.activePlan = plan;
    this.extractingCard = null;

    if (texture && plan) {
      const texId = plan.fragments[0]?.textureId ?? plan.jobId;
      this.textures.acquire(texId, texture);
      this.activeTextureId = texId;
      this.stripProfiles = this.buildProfiles(plan);
    } else {
      if (texture) {
        texture.release();
      }
      this.stripProfiles = [];
    }

    this.lastSnapshot = null;
    this.renderCurrentState();
  }

  setExtractingCard(state: ExtractingCardRenderState | null): void {
    this.extractingCard = state;
    this.renderFeedStage();
  }

  updateActivePlan(plan: ShredPlan): void {
    this.activePlan = plan;
    this.handedOffIndices.clear();
    this.stripProfiles = this.buildProfiles(plan);
    this.renderCurrentState();
  }

  retainBinTexture(textureId: string): boolean {
    const ok = this.textures.retain(textureId);
    if (ok) {
      this.retainedBinTextureIds.push(textureId);
    }
    return ok;
  }

  releaseBinTexture(textureId: string): void {
    const idx = this.retainedBinTextureIds.lastIndexOf(textureId);
    if (idx >= 0) {
      this.retainedBinTextureIds.splice(idx, 1);
      this.textures.release(textureId);
    }
  }

  /**
   * Computes exact handoff states for strips (`strip` mode at tail clear) or
   * progressive row-by-row / cluster releases (`cross` and `micro` modes).
   * Guarantees each fragment index is handed off at most once.
   */
  extractPendingReleases(
    snapshot: TimelineSnapshot,
  ): ReleasedFragmentSeedState[] {
    if (!this.activePlan || !this.activeTextureId) return [];
    const texture = this.textures.get(this.activeTextureId);
    if (!texture) return [];

    const cutMode = this.activePlan.cutMode ?? 'strip';
    const layout = this.computeBinSheetLayout(texture.width, texture.height);
    const throatDelay = clamp(
      this.throatGapPx / Math.max(80, layout.sheetH * 1.4),
      0.06,
      0.16,
    );
    const emerging = computeEmergingStripUv(snapshot.feedDistance, throatDelay);
    const emergeProgress =
      snapshot.feedDistance >= 0.999 ? 1 : emerging.emergingRatio;

    if (cutMode === 'strip' && snapshot.feedDistance < 0.999) {
      return [];
    }

    const releaseProgress =
      snapshot.stage === 'release'
        ? snapshot.stageProgress
        : snapshot.stage === 'settle' || !snapshot.isRunning
          ? 1
          : 0;

    const pending: ReleasedFragmentSeedState[] = [];
    const simTimeSec = snapshot.simulationTimeMs / 1000;

    for (let i = 0; i < this.activePlan.fragments.length; i += 1) {
      if (this.handedOffIndices.has(i)) continue;
      const frag = this.activePlan.fragments[i];
      const profile = this.stripProfiles[i];
      if (!frag || !profile) continue;

      if (cutMode === 'strip') {
        if (releaseProgress < profile.releaseStagger) {
          continue;
        }
      } else {
        const threshold = frag.releaseThreshold ?? profile.releaseStagger;
        if (
          snapshot.feedDistance < 0.999 &&
          emergeProgress < threshold
        ) {
          continue;
        }
        if (
          snapshot.feedDistance >= 0.999 &&
          releaseProgress < profile.releaseStagger * 0.45 &&
          emergeProgress < threshold
        ) {
          continue;
        }
      }

      this.handedOffIndices.add(i);
      const [u0, v0, u1, v1] = frag.uv;
      const fragW = Math.max(0.8, (u1 - u0) * layout.sheetW);
      const fragH = Math.max(4, (v1 - v0) * layout.sheetH);
      const centerX = layout.sheetX + u0 * layout.sheetW + fragW * 0.5;
      const centerY =
        cutMode === 'strip'
          ? layout.sheetH * 0.5
          : clamp(fragH * 0.5 + 3, 4, layout.sheetH * 0.45);

      const currentCurlPhase =
        profile.swayFreq * simTimeSec + profile.phase;
      const spreadScale = cutMode === 'strip' ? 1.12 : 1.24;

      pending.push({
        jobId: this.activePlan.jobId,
        fragment: frag,
        x: centerX,
        y: centerY,
        width: fragW,
        height: fragH,
        angleRad: profile.releaseAngle * (cutMode === 'strip' ? 0.55 : 0.42),
        vx: profile.releaseSpreadX * spreadScale,
        vy: profile.releaseVy,
        angularVelocity: profile.releaseAngle * (cutMode === 'strip' ? 5.8 : 6.6),
        curlAmp: profile.curlAmp,
        swayFreq: profile.swayFreq,
        phase: currentCurlPhase - profile.swayFreq * simTimeSec,
        residualCurl: profile.residualCurl,
        flipPhase: profile.releaseAngle > 0 ? 0.15 : -0.15,
        flipVel: profile.flipVel,
      });
    }

    return pending;
  }

  renderFrame(
    snapshot: TimelineSnapshot,
    physicsBodies: readonly PhysicsBodySnapshot[] = this.lastPhysicsBodies,
    physicsTimeMs: number = this.lastPhysicsTimeMs,
    motorLoad = 0,
  ): void {
    this.lastSnapshot = snapshot;
    this.lastPhysicsBodies = physicsBodies;
    this.lastPhysicsTimeMs = physicsTimeMs;

    if (this.rollerEl) {
      const offsetPx = (snapshot.rollerPhase * 7.5) % 15;
      this.rollerEl.style.backgroundPositionX = `${offsetPx.toFixed(2)}px`;
    }

    if (this.chassisEl) {
      if (
        motorLoad > 0.06 &&
        snapshot.isRunning &&
        !snapshot.isPaused &&
        !this.reducedMotion
      ) {
        const t = snapshot.simulationTimeMs;
        const dx = Math.sin(t * 0.21) * motorLoad * 0.45;
        const dy = Math.cos(t * 0.31) * motorLoad * 0.32;
        this.chassisEl.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
      } else if (this.chassisEl.style.transform) {
        this.chassisEl.style.transform = '';
      }
    }

    this.renderCurrentState();
  }

  clearActiveJob(): void {
    if (this.activeTextureId) {
      this.textures.release(this.activeTextureId);
      this.activeTextureId = null;
    }
    if (this.extractingCard) {
      // Controller retains/releases its extracting texture explicitly, or release if owned
      this.extractingCard = null;
    }
    this.activePlan = null;
    this.stripProfiles = [];
    this.handedOffIndices.clear();
    this.lastSnapshot = null;
    if (this.rollerEl) {
      this.rollerEl.style.backgroundPositionX = '0px';
    }
    if (this.chassisEl) {
      this.chassisEl.style.transform = '';
    }
    this.renderCurrentState();
  }

  clearBin(): void {
    this.flexParamsCache.clear();
    while (this.retainedBinTextureIds.length > 0) {
      const id = this.retainedBinTextureIds.pop();
      if (id) this.textures.release(id);
    }
    this.pileAtlas.clear();
    this.lastPhysicsBodies = [];
    this.binShakeOffset = null;
    this.platenState = null;
    this.historicalCacheDirty = true;
    this.historicalCacheKey = '';
    if (this.historicalCacheCanvas) {
      this.historicalCacheCanvas.width = 0;
      this.historicalCacheCanvas.height = 0;
      this.historicalCacheCtx = null;
      this.historicalCacheCanvas = null;
    }
    this.invalidateSleepingCache();
    if (this.sleepingCacheCanvas) {
      this.sleepingCacheCanvas.width = 0;
      this.sleepingCacheCanvas.height = 0;
      this.sleepingCacheCtx = null;
      this.sleepingCacheCanvas = null;
    }
    this.renderCurrentState();
  }

  startBinDumpAnimation(): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    if (
      this.reducedMotion ||
      !this.binCanvas ||
      this.binWidth <= 0 ||
      this.binHeight <= 0 ||
      typeof document === 'undefined'
    ) {
      this.binDumpActive = false;
      return;
    }

    if (!this.binDumpCanvas) {
      this.binDumpCanvas = document.createElement('canvas');
      this.binDumpCtx = this.binDumpCanvas.getContext('2d');
    }
    const dumpCanvas = this.binDumpCanvas;
    const dumpCtx = this.binDumpCtx;
    if (!dumpCtx) return;

    const targetW = Math.max(1, Math.round(this.binWidth * this.binDpr));
    const targetH = Math.max(1, Math.round(this.binHeight * this.binDpr));
    if (dumpCanvas.width !== targetW || dumpCanvas.height !== targetH) {
      dumpCanvas.width = targetW;
      dumpCanvas.height = targetH;
    }
    dumpCtx.save();
    dumpCtx.setTransform(1, 0, 0, 1, 0, 0);
    dumpCtx.clearRect(0, 0, targetW, targetH);
    dumpCtx.drawImage(this.binCanvas, 0, 0, targetW, targetH);
    dumpCtx.restore();

    this.binDumpActive = true;
    this.binDumpElapsedMs = 0;
    if (typeof performance !== 'undefined') {
      this.lastEmptyBinMs = Number((performance.now() - t0).toFixed(2));
    }
  }

  stepBinDump(dtMs: number): boolean {
    if (!this.binDumpActive) return false;
    this.binDumpElapsedMs += Math.max(0, dtMs);
    if (this.binDumpElapsedMs >= this.binDumpDurationMs) {
      this.binDumpActive = false;
      this.binDumpElapsedMs = 0;
      if (this.binDumpCanvas) {
        this.binDumpCanvas.width = 0;
        this.binDumpCanvas.height = 0;
        this.binDumpCtx = null;
        this.binDumpCanvas = null;
      }
      return false;
    }
    return true;
  }

  hasActiveDumpAnimation(): boolean {
    return this.binDumpActive;
  }

  renderIdleLayer(): void {
    this.renderCurrentState();
  }

  getLastBinPaintStats(): { nonEmptyDraws: number; settledCount: number } {
    return {
      nonEmptyDraws: this.nonEmptyDraws,
      settledCount: this.lastPhysicsBodies.length,
    };
  }

  /**
   * Compatibility helper returning seed states for all strips in the active plan.
   */
  computeReleasedSeedStates(): ReleasedFragmentSeedState[] {
    if (!this.activePlan || !this.activeTextureId) return [];
    const texture = this.textures.get(this.activeTextureId);
    if (!texture) return [];
    const layout = this.computeBinSheetLayout(texture.width, texture.height);

    return this.activePlan.fragments.map((fragment, idx) => {
      const profile = this.stripProfiles[idx];
      const [u0, , u1] = fragment.uv;
      const stripW = Math.max(0.8, (u1 - u0) * layout.sheetW);
      return {
        jobId: this.activePlan?.jobId ?? fragment.textureId,
        fragment,
        x: layout.sheetX + u0 * layout.sheetW + stripW * 0.5,
        y: layout.sheetH * 0.5,
        width: stripW,
        height: layout.sheetH,
        angleRad: (profile?.releaseAngle ?? 0) * 0.12,
        vx: profile?.releaseSpreadX ?? 0,
        vy: profile?.releaseVy ?? 75,
        angularVelocity: (profile?.releaseAngle ?? 0) * 1.4,
        curlAmp: profile?.curlAmp ?? 3.5,
        swayFreq: profile?.swayFreq ?? 6,
        phase: profile?.phase ?? 0,
        residualCurl: profile?.residualCurl ?? 1.6,
        flipPhase: 0,
        flipVel: profile?.flipVel ?? 1.2,
      };
    });
  }

  dispose(): void {
    this.clearActiveJob();
    this.clearBin();
    this.textures.clear();

    if (this.feedCtx && this.feedCanvas) {
      this.feedCtx.clearRect(0, 0, this.feedCanvas.width, this.feedCanvas.height);
    }
    if (this.binCtx && this.binCanvas) {
      this.binCtx.clearRect(0, 0, this.binCanvas.width, this.binCanvas.height);
    }

    this.feedCtx = null;
    this.feedCanvas = null;
    this.binCtx = null;
    this.binCanvas = null;
    this.sleepingCacheCtx = null;
    this.sleepingCacheCanvas = null;
    this.historicalCacheCtx = null;
    this.historicalCacheCanvas = null;
    this.historicalCacheKey = '';
    this.historicalCacheDirty = true;
    this.pileAtlas.dispose();
    this.binShakeOffset = null;
    this.platenState = null;
    this.binBackdropCtx = null;
    this.binBackdropCanvas = null;
    this.binBackdropKey = '';
    this.binDumpActive = false;
    this.binDumpCtx = null;
    this.binDumpCanvas = null;
    this.rollerEl = null;
    if (this.chassisEl) {
      this.chassisEl.style.transform = '';
    }
    this.chassisEl = null;
    this.onBoundsChange = null;
  }

  getPerfBreakdown(): {
    sleepingCacheFullRebuilds: number;
    sleepingCacheIncrementalPaints: number;
    lastSleepingCachePaintMs: number;
    lastEmptyBinMs: number;
    lastResizeMs: number;
  } {
    return {
      sleepingCacheFullRebuilds: this.sleepingCacheFullRebuilds,
      sleepingCacheIncrementalPaints: this.sleepingCacheIncrementalPaints,
      lastSleepingCachePaintMs: this.lastSleepingCachePaintMs,
      lastEmptyBinMs: this.lastEmptyBinMs,
      lastResizeMs: this.lastResizeMs,
    };
  }

  private invalidateSleepingCache(): void {
    this.sleepingCacheKey = '';
    this.cachedSleepingIds.clear();
    this.historicalCacheDirty = true;
  }

  private buildProfiles(plan: ShredPlan): StripMotionProfile[] {
    const rng = createSeededRng(plan.seed ^ 0x9e3779b9);
    const cutMode = plan.cutMode ?? 'strip';
    const isConfetti = cutMode === 'cross' || cutMode === 'micro';
    return plan.fragments.map((frag, i) => {
      const mat = MATERIAL_PROFILES[frag.materialId];
      const [minCurl, maxCurl] = mat.curlAmplitudePx;
      const parityBucket = i % 2 === 0 ? 0 : 0.25;
      const stagger = clamp(parityBucket + rng() * 0.42, 0, 0.72);
      const [u0, , u1] = frag.uv;
      const uNorm = (u0 + u1) * 0.5;
      // Confetti chips disperse more broadly across the bin width so central volcano cones level out naturally
      const fanSpan = isConfetti ? 235 : 148;
      const fanJitter = isConfetti ? 135 : 76;
      const fanOut = (uNorm - 0.5) * fanSpan + (rng() - 0.5) * fanJitter;
      const tipDir = uNorm < 0.5 ? -1 : 1;
      const flipSpeed = isConfetti
        ? (rng() > 0.5 ? 1 : -1) * (1.1 + rng() * 2.1)
        : (rng() > 0.5 ? 1 : -1) * (1.6 + rng() * 2.6);
      return {
        phase: rng() * Math.PI * 2 + i * 0.45,
        swayFreq: 5.0 + rng() * 3.2,
        curlAmp: minCurl + rng() * (maxCurl - minCurl),
        residualCurl: (mat.residualCurlPx + 1.35) * (0.8 + rng() * 0.65),
        releaseStagger: stagger,
        releaseAngle: tipDir * (0.28 + rng() * 0.44),
        releaseSpreadX: fanOut,
        releaseVy: (isConfetti ? 70 : 62) + rng() * 58,
        flipVel: flipSpeed,
      };
    });
  }

  private renderCurrentState(): void {
    this.renderFeedStage();
    this.renderBinStage();
  }

  private renderFeedStage(): void {
    const ctx = this.feedCtx;
    if (!ctx || this.feedWidth <= 0 || this.feedHeight <= 0) return;

    ctx.save();
    ctx.setTransform(this.feedDpr, 0, 0, this.feedDpr, 0, 0);
    ctx.clearRect(0, 0, this.feedWidth, this.feedHeight);

    const activeTex = this.activeTextureId
      ? this.textures.get(this.activeTextureId)
      : null;

    if (!activeTex && this.extractingCard) {
      this.drawExtractingCardFrame(ctx, this.extractingCard);
      ctx.restore();
      return;
    }

    const texture = activeTex;
    if (!texture) {
      ctx.restore();
      return;
    }

    const snap = this.lastSnapshot;
    const isQueuedIdle =
      !snap || snap.stage === 'idle' || snap.jobId !== this.activePlan?.jobId;
    const feedDistance = isQueuedIdle ? 0 : snap.feedDistance;
    if (feedDistance >= 0.999) {
      ctx.restore();
      return;
    }

    const standby = this.computeStandbyFeedRect(texture.width, texture.height);
    const drawW = standby.drawW;
    const drawH = standby.drawH;

    const alignProgress = isQueuedIdle ? 0 : snap.alignProgress;
    const initialHoverY = standby.hoverY * (1 - alignProgress);
    const baseLeft = standby.baseLeft;
    const baseTop = this.feedHeight - drawH - initialHoverY + feedDistance * drawH;

    const motionScale = this.reducedMotion ? 0.25 : 1;
    let bendStrength = 0;
    if (!isQueuedIdle) {
      if (snap.stage === 'grip') {
        bendStrength = easeOutQuad(snap.stageProgress) * 0.9 * motionScale;
      } else if (snap.stage === 'feed') {
        const remainingPaper = 1 - feedDistance;
        bendStrength = (0.65 + 0.35 * remainingPaper) * motionScale;
      }
    }

    const shadowAlpha = isQueuedIdle ? 0.14 : 0.22;
    const throatShadow = ctx.createLinearGradient(
      0,
      Math.max(0, this.feedHeight - 16),
      0,
      this.feedHeight,
    );
    throatShadow.addColorStop(0, 'rgba(20, 17, 14, 0)');
    throatShadow.addColorStop(1, `rgba(20, 17, 14, ${String(shadowAlpha)})`);
    ctx.fillStyle = throatShadow;
    ctx.fillRect(baseLeft - 6, Math.max(0, this.feedHeight - 16), drawW + 12, 16);

    // P0-2 & W1.1d: Standby/short sheets draw ONE crisp un-sliced texture.
    // When a tall sheet (e.g. A4/9:16/1:4) extends above the available feed neck height
    // (and reducedMotion is off), engage the lightweight 2.5D backward curl projection so
    // the upper edge curves naturally backward with perspective taper & soft shading,
    // gradually straightening as the paper feeds down into the rollers.
    const activeMatId = this.activePlan?.fragments[0]?.materialId ?? 'plain_paper';
    const activeMat = MATERIAL_PROFILES[activeMatId];
    const sheetBacking = activeMat.backingTint ?? 'rgba(235, 244, 248, 0.28)';
    const visibleTopPx = Math.max(0, this.feedHeight - Math.max(0, baseTop));
    const overflowPx = Math.max(0, -baseTop);
    const remainingTallOverflow = clamp(overflowPx / Math.max(80, drawH * 0.45), 0, 1);
    const matBendFactor = clamp(activeMat.stiffness, 0.45, 1.45);
    const backCurlStrength =
      !this.reducedMotion && visibleTopPx > 24 && overflowPx > 6
        ? clamp(remainingTallOverflow * (0.55 + 0.35 * matBendFactor), 0, 1)
        : 0;
    const effectiveBend = Math.max(bendStrength, backCurlStrength);

    if (effectiveBend <= 0.005) {
      const sheetX = Math.round(baseLeft * this.feedDpr) / this.feedDpr;
      const sheetY = Math.round(baseTop * this.feedDpr) / this.feedDpr;
      const sheetW = Math.round(drawW * this.feedDpr) / this.feedDpr;
      const sheetH = Math.round(drawH * this.feedDpr) / this.feedDpr;

      ctx.fillStyle = 'rgba(24, 20, 16, 0.09)';
      ctx.fillRect(sheetX + 1.5, sheetY + 2, sheetW + 1, sheetH + 1);

      ctx.fillStyle = sheetBacking;
      ctx.fillRect(sheetX - 2, sheetY, sheetW + 4, sheetH);

      ctx.drawImage(
        texture.source,
        0,
        0,
        texture.width,
        texture.height,
        sheetX,
        sheetY,
        sheetW,
        sheetH,
      );

      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.fillRect(sheetX - 2, sheetY, 1.2, sheetH);
      ctx.fillStyle = 'rgba(40, 35, 28, 0.14)';
      ctx.fillRect(sheetX + sheetW + 1, sheetY, 1, sheetH);

      ctx.restore();
      return;
    }

    // Active grip/feed bending: build continuous tapered silhouette ONCE, then clip each
    // snapped device-pixel horizontal band to sample the seamless full-source image.
    const bands = FEED_PERSPECTIVE_BANDS;
    const bandDstH = drawH / bands;
    const simTime = snap?.simulationTimeMs ?? 0;

    const bandMetrics: Array<{
      py0: number;
      py1: number;
      bandX: number;
      bandW: number;
    }> = [];
    for (let b = 0; b < bands; b += 1) {
      const tNorm = (b + 0.5) / bands;
      const rawTop = baseTop + b * bandDstH;
      const rawBottom = baseTop + (b + 1) * bandDstH;
      const py0 = Math.round(rawTop * this.feedDpr) / this.feedDpr;
      const py1 = Math.round(rawBottom * this.feedDpr) / this.feedDpr;
      // Height inside the visible entry neck [0 = bottom throat .. 1 = top crop edge]
      const visCenterY = (rawTop + rawBottom) * 0.5;
      const heightRatio = clamp(
        (this.feedHeight - visCenterY) / Math.max(1, this.feedHeight),
        0,
        1,
      );
      // Smooth backward curl begins gently above 38% of the visible neck height
      const curlCurve = Math.max(0, (heightRatio - 0.38) / 0.62);
      const backTaper = backCurlStrength * curlCurve * curlCurve * 0.14;
      const gripTaper = (1 - tNorm) * 0.055 * bendStrength;
      const perspectiveTaper = Math.max(0.76, 1 - gripTaper - backTaper);
      const bandW = drawW * perspectiveTaper;
      const swayX =
        bendStrength *
        Math.sin(tNorm * Math.PI) *
        Math.sin(simTime * 0.012) *
        1.6;
      const bandX = baseLeft + (drawW - bandW) * 0.5 + swayX;
      bandMetrics.push({ py0, py1, bandX, bandW });
    }

    const traceSilhouette = (padLeft: number, padRight: number) => {
      ctx.beginPath();
      for (let b = 0; b < bandMetrics.length; b += 1) {
        const m = bandMetrics[b];
        if (!m) continue;
        if (b === 0) {
          ctx.moveTo(m.bandX - padLeft, m.py0);
        } else {
          ctx.lineTo(m.bandX - padLeft, m.py0);
        }
      }
      const last = bandMetrics[bandMetrics.length - 1];
      if (last) {
        ctx.lineTo(last.bandX - padLeft, last.py1);
        ctx.lineTo(last.bandX + last.bandW + padRight, last.py1);
      }
      for (let b = bandMetrics.length - 1; b >= 0; b -= 1) {
        const m = bandMetrics[b];
        if (!m) continue;
        ctx.lineTo(m.bandX + m.bandW + padRight, m.py0);
      }
      ctx.closePath();
    };

    // Draw continuous paper backing once (no intra-band opaque overdraws!)
    traceSilhouette(2, 2);
    ctx.fillStyle = '#fcfaf5';
    ctx.fill();

    // Draw each snapped device-pixel strip using a tight source row slice (avoids 16x save/clip/full-res scalings)
    const srcBandH = texture.height / bands;
    for (let b = 0; b < bandMetrics.length; b += 1) {
      const m = bandMetrics[b];
      if (!m || m.py1 <= 0 || m.py0 >= this.feedHeight || m.py1 <= m.py0) {
        continue;
      }
      ctx.drawImage(
        texture.source,
        0,
        b * srcBandH,
        texture.width,
        srcBandH,
        m.bandX,
        m.py0,
        m.bandW,
        m.py1 - m.py0,
      );
    }

    // Soft depth shadow across the backward-curled upper section (no hard crease lines)
    if (backCurlStrength > 0.02) {
      ctx.save();
      traceSilhouette(0, 0);
      ctx.clip();
      const curlGrad = ctx.createLinearGradient(0, 0, 0, this.feedHeight * 0.62);
      curlGrad.addColorStop(0, `rgba(18, 15, 12, ${(0.28 * backCurlStrength).toFixed(3)})`);
      curlGrad.addColorStop(0.55, `rgba(18, 15, 12, ${(0.08 * backCurlStrength).toFixed(3)})`);
      curlGrad.addColorStop(1, 'rgba(18, 15, 12, 0)');
      ctx.fillStyle = curlGrad;
      ctx.fillRect(0, 0, this.feedWidth, this.feedHeight * 0.65);
      ctx.restore();
    }

    // Continuous smooth vertical curvature shading across the bent paper sheet
    traceSilhouette(0, 0);
    ctx.save();
    ctx.clip();
    const curveGrad = ctx.createLinearGradient(0, baseTop, 0, baseTop + drawH);
    curveGrad.addColorStop(0, 'rgba(255, 252, 245, 0)');
    curveGrad.addColorStop(0.45, `rgba(255, 252, 245, ${(0.075 * bendStrength).toFixed(3)})`);
    curveGrad.addColorStop(0.85, `rgba(24, 20, 16, ${(0.11 * bendStrength).toFixed(3)})`);
    curveGrad.addColorStop(1, `rgba(24, 20, 16, ${(0.04 * bendStrength).toFixed(3)})`);
    ctx.fillStyle = curveGrad;
    ctx.fillRect(baseLeft - 8, baseTop, drawW + 16, drawH);
    ctx.restore();

    // Continuous left highlight & right edge rim
    ctx.beginPath();
    for (let b = 0; b < bandMetrics.length; b += 1) {
      const m = bandMetrics[b];
      if (!m) continue;
      if (b === 0) ctx.moveTo(m.bandX - 1.4, m.py0);
      else ctx.lineTo(m.bandX - 1.4, m.py0);
    }
    const tailBand = bandMetrics[bandMetrics.length - 1];
    if (tailBand) {
      ctx.lineTo(tailBand.bandX - 1.4, tailBand.py1);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.beginPath();
    for (let b = 0; b < bandMetrics.length; b += 1) {
      const m = bandMetrics[b];
      if (!m) continue;
      if (b === 0) ctx.moveTo(m.bandX + m.bandW + 1.4, m.py0);
      else ctx.lineTo(m.bandX + m.bandW + 1.4, m.py0);
    }
    if (tailBand) {
      ctx.lineTo(tailBand.bandX + tailBand.bandW + 1.4, tailBand.py1);
    }
    ctx.strokeStyle = 'rgba(40, 35, 28, 0.14)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.restore();
  }

  setPaperSizePreset(preset: PaperSizePresetId): void {
    if (this.paperSizePreset === preset) return;
    this.paperSizePreset = preset;
    this.renderCurrentState();
  }

  setPaperScalePercent(percent: number): void {
    const clean = sanitizePaperScalePercent(percent);
    if (this.paperScalePercent === clean) return;
    this.paperScalePercent = clean;
    this.renderCurrentState();
  }

  setFlexSegments(segments: number): void {
    const safe = Math.max(4, Math.min(12, Math.round(segments)));
    if (this.flexSegments === safe) return;
    this.flexSegments = safe;
    this.invalidateSleepingCache();
    this.renderCurrentState();
  }

  private computeStandbyFeedRect(texW: number, texH: number): {
    drawW: number;
    drawH: number;
    baseLeft: number;
    hoverY: number;
  } {
    const metrics = computeUnifiedSheetMetrics({
      feedWidth: this.feedWidth,
      feedHeight: this.feedHeight,
      binWidth: this.binWidth,
      binHeight: this.binHeight,
      texWidth: texW,
      texHeight: texH,
      paperSizePreset: this.paperSizePreset,
      paperScalePercent: this.paperScalePercent,
    });
    return {
      drawW: metrics.drawW,
      drawH: metrics.drawH,
      baseLeft: metrics.baseLeft,
      hoverY: metrics.hoverY,
    };
  }

  private drawExtractingCardFrame(
    ctx: CanvasRenderingContext2D,
    card: ExtractingCardRenderState,
  ): void {
    const standby = this.computeStandbyFeedRect(
      card.texture.width,
      card.texture.height,
    );
    const targetLeft = standby.baseLeft;
    const targetTop = this.feedHeight - standby.drawH - standby.hoverY;
    const targetCx = targetLeft + standby.drawW * 0.5;
    const targetCy = targetTop + standby.drawH * 0.5;

    const liftEase = easeOutQuad(card.liftProgress);
    const moveT = card.moveProgress;
    const smoothMove =
      moveT < 0.5
        ? 4 * moveT * moveT * moveT
        : 1 - Math.pow(-2 * moveT + 2, 3) / 2;

    const liftOffset = -10 * liftEase * (1 - smoothMove);
    const liftScale = 1 + 0.055 * liftEase * (1 - smoothMove);

    // Map card-pile desk normalized coords into feed canvas coords (topbar ~14%, desk ~68%)
    const deskTopRatio = 0.14;
    const deskHeightRatio = 0.68;
    const startCx = card.startCxNorm * this.feedWidth;
    const startCy =
      (deskTopRatio + card.startCyNorm * deskHeightRatio) * this.feedHeight +
      liftOffset;
    // Derive exact aspect-ratio-safe start dimensions from the texture itself
    const texAspect =
      card.texture.height > 0 ? card.texture.width / card.texture.height : 1;
    const boxW = Math.max(24, card.startWidthNorm * this.feedWidth);
    const boxH = Math.max(24, card.startHeightNorm * deskHeightRatio * this.feedHeight);
    const fitW = Math.min(boxW, boxH * texAspect);
    const startW = fitW * liftScale;

    const cx = startCx + (targetCx - startCx) * smoothMove;
    const cy = startCy + (targetCy - startCy) * smoothMove;
    const curW = startW + (standby.drawW - startW) * smoothMove;
    const curH = curW / Math.max(0.05, texAspect);
    const curAngle = card.startAngleRad * (1 - smoothMove);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(curAngle);

    // Elevated shadow during lift/flight, tightening to subtle sheet shadow on align
    const shadowAlpha = 0.22 - 0.12 * smoothMove;
    const shadowOffset = 6 - 4 * smoothMove;
    ctx.fillStyle = `rgba(24, 20, 16, ${shadowAlpha.toFixed(3)})`;
    ctx.fillRect(
      -curW * 0.5 + shadowOffset * 0.45,
      -curH * 0.5 + shadowOffset,
      curW + 3,
      curH + 2,
    );

    ctx.fillStyle = card.materialBackingTint ?? '#fcfaf5';
    ctx.fillRect(-curW * 0.5 - 2, -curH * 0.5, curW + 4, curH);

    ctx.drawImage(
      card.texture.source,
      0,
      0,
      card.texture.width,
      card.texture.height,
      -curW * 0.5,
      -curH * 0.5,
      curW,
      curH,
    );

    ctx.strokeStyle = 'rgba(40, 35, 28, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-curW * 0.5 - 2, -curH * 0.5, curW + 4, curH);
    ctx.restore();
  }

  private renderBinStage(): void {
    const ctx = this.binCtx;
    if (!ctx || this.binWidth <= 0 || this.binHeight <= 0) return;

    ctx.save();
    ctx.setTransform(this.binDpr, 0, 0, this.binDpr, 0, 0);
    ctx.clearRect(0, 0, this.binWidth, this.binHeight);

    this.drawBinBackdrop(ctx);

    let drewAny = false;
    const physicsSec = this.lastPhysicsTimeMs / 1000;
    const motionScale = this.reducedMotion ? 0.22 : 1;

    if (this.binShakeOffset && !this.reducedMotion) {
      ctx.save();
      ctx.translate(
        this.binWidth * 0.5 + this.binShakeOffset.dx,
        this.binHeight * 0.5 + this.binShakeOffset.dy,
      );
      ctx.rotate(this.binShakeOffset.tilt);
      ctx.translate(-this.binWidth * 0.5, -this.binHeight * 0.5);
    }

    // 0. Render archived historical pile atlas cache cleanly behind active Matter pile
    if (this.pileAtlas.archivedPieceCount > 0) {
      const bounds = this.getBinWorldBounds();
      if (bounds && this.renderHistoricalLayer(ctx, bounds)) {
        drewAny = true;
      }
    }

    // 1. Render sleeping strips via offscreen cache + awake strips dynamically
    const sleepingBodies: PhysicsBodySnapshot[] = [];
    const awakeBodies: PhysicsBodySnapshot[] = [];
    for (const bodySnap of this.lastPhysicsBodies) {
      if (bodySnap.isSleeping) sleepingBodies.push(bodySnap);
      else awakeBodies.push(bodySnap);
    }

    if (sleepingBodies.length > 0) {
      const configKey = `${String(this.binWidth)}x${String(this.binHeight)}@${String(this.binDpr)}:${String(this.debugOverlay)}:${String(this.reducedMotion)}`;
      if (typeof document !== 'undefined') {
        if (!this.sleepingCacheCanvas) {
          this.sleepingCacheCanvas = document.createElement('canvas');
          this.sleepingCacheCtx = this.sleepingCacheCanvas.getContext('2d');
        }
        const cacheCanvas = this.sleepingCacheCanvas;
        const cacheCtx = this.sleepingCacheCtx;
        if (cacheCtx) {
          const targetW = Math.round(this.binWidth * this.binDpr);
          const targetH = Math.round(this.binHeight * this.binDpr);
          if (cacheCanvas.width !== targetW || cacheCanvas.height !== targetH) {
            cacheCanvas.width = targetW;
            cacheCanvas.height = targetH;
            this.invalidateSleepingCache();
          }

          let needsFullRebuild =
            this.sleepingCacheKey !== configKey ||
            sleepingBodies.length < this.cachedSleepingIds.size;
          if (!needsFullRebuild && this.cachedSleepingIds.size > 0) {
            let presentCount = 0;
            for (const b of sleepingBodies) {
              if (this.cachedSleepingIds.has(b.fragmentId)) {
                presentCount += 1;
              }
            }
            if (presentCount !== this.cachedSleepingIds.size) {
              needsFullRebuild = true;
            }
          }

          if (needsFullRebuild) {
            const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
            cacheCtx.save();
            cacheCtx.setTransform(this.binDpr, 0, 0, this.binDpr, 0, 0);
            cacheCtx.clearRect(0, 0, this.binWidth, this.binHeight);
            this.cachedSleepingIds.clear();
            for (const bodySnap of sleepingBodies) {
              this.paintOnePhysicsBody(cacheCtx, bodySnap, physicsSec, motionScale);
              this.cachedSleepingIds.add(bodySnap.fragmentId);
            }
            cacheCtx.restore();
            this.sleepingCacheKey = configKey;
            this.sleepingCacheFullRebuilds += 1;
            if (typeof performance !== 'undefined') {
              this.lastSleepingCachePaintMs = Number((performance.now() - t0).toFixed(2));
            }
          } else if (sleepingBodies.length > this.cachedSleepingIds.size) {
            const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
            cacheCtx.save();
            cacheCtx.setTransform(this.binDpr, 0, 0, this.binDpr, 0, 0);
            for (const bodySnap of sleepingBodies) {
              if (!this.cachedSleepingIds.has(bodySnap.fragmentId)) {
                this.paintOnePhysicsBody(cacheCtx, bodySnap, physicsSec, motionScale);
                this.cachedSleepingIds.add(bodySnap.fragmentId);
                this.sleepingCacheIncrementalPaints += 1;
              }
            }
            cacheCtx.restore();
            if (typeof performance !== 'undefined') {
              this.lastSleepingCachePaintMs = Number((performance.now() - t0).toFixed(2));
            }
          }

          ctx.drawImage(cacheCanvas, 0, 0, this.binWidth, this.binHeight);
          drewAny = true;
        }
      } else {
        for (const bodySnap of sleepingBodies) {
          this.paintOnePhysicsBody(ctx, bodySnap, physicsSec, motionScale);
          drewAny = true;
        }
      }
    }

    for (const bodySnap of awakeBodies) {
      this.paintOnePhysicsBody(ctx, bodySnap, physicsSec, motionScale);
      drewAny = true;
    }

    // 2. Render strips currently still attached to cutter throat before release handoff
    const snap = this.lastSnapshot;
    const activeTex = this.activeTextureId
      ? this.textures.get(this.activeTextureId)
      : null;
    if (activeTex && this.activePlan && snap && snap.stage !== 'idle') {
      if (this.drawAttachedEmergingStrips(ctx, activeTex, this.activePlan, snap)) {
        drewAny = true;
      }
    }

    if (this.platenState?.active) {
      this.drawCompactionPlaten(ctx, this.platenState);
      drewAny = true;
    }

    if (this.binShakeOffset && !this.reducedMotion) {
      ctx.restore();
    }

    if (this.binDumpActive && this.binDumpCanvas) {
      const t = clamp(this.binDumpElapsedMs / this.binDumpDurationMs, 0, 1);
      const ease = t * t;
      const dy = ease * (this.binHeight * 0.88);
      const dx = ease * 14;
      const tilt = ease * 0.065;
      const alpha = clamp(1 - Math.pow(t, 1.75), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(this.binWidth * 0.5 + dx, this.binHeight * 0.5 + dy);
      ctx.rotate(tilt);
      ctx.drawImage(
        this.binDumpCanvas,
        -this.binWidth * 0.5,
        -this.binHeight * 0.5,
        this.binWidth,
        this.binHeight,
      );
      ctx.restore();
    }

    if (drewAny) {
      this.nonEmptyDraws += 1;
    }

    ctx.restore();
  }

  private paintOnePhysicsBody(
    ctx: CanvasRenderingContext2D,
    bodySnap: PhysicsBodySnapshot,
    physicsSec: number,
    motionScale: number,
  ): void {
    const tex = this.textures.get(bodySnap.fragment.textureId);
    if (!tex) return;

    const speedNorm = clamp(bodySnap.speed / 190, 0, 1);
    const activeWave = bodySnap.isSleeping ? 0 : bodySnap.curlAmp * speedNorm;
    const dynamicCurl = clamp(activeWave * motionScale, 0, 6.5);
    const permanentCurl = clamp(bodySnap.residualCurl * (0.45 + 0.55 * motionScale), 0.6, 5.2);

    if (
      bodySnap.fragment.microChips &&
      bodySnap.fragment.microChips.length > 0
    ) {
      this.drawMicroClusterBody(
        ctx,
        tex,
        bodySnap,
        physicsSec,
        motionScale,
      );
    } else {
      this.drawFlexBodyStrip(ctx, {
        texture: tex,
        fragment: bodySnap.fragment,
        x: bodySnap.x,
        y: bodySnap.y,
        stripW: bodySnap.width,
        stripH: bodySnap.height,
        angle: bodySnap.angle,
        flipAngle: bodySnap.flipAngle,
        curlAmp: dynamicCurl,
        residualCurl: permanentCurl,
        swayFreq: bodySnap.swayFreq,
        phase: bodySnap.phase,
        timeSec: physicsSec,
        isSleeping: bodySnap.isSleeping,
      });
    }

    if (this.debugOverlay) {
      this.drawDebugBodyProxy(ctx, bodySnap);
    }
  }

  private drawBinBackdrop(ctx: CanvasRenderingContext2D): void {
    const paintBackdrop = (targetCtx: CanvasRenderingContext2D) => {
      const floorGrad = targetCtx.createLinearGradient(0, this.binHeight - 36, 0, this.binHeight);
      floorGrad.addColorStop(0, 'rgba(38, 34, 29, 0)');
      floorGrad.addColorStop(1, 'rgba(34, 30, 25, 0.17)');
      targetCtx.fillStyle = floorGrad;
      targetCtx.fillRect(0, this.binHeight - 36, this.binWidth, 36);

      const leftAo = targetCtx.createLinearGradient(0, 0, 16, 0);
      leftAo.addColorStop(0, 'rgba(24, 21, 18, 0.14)');
      leftAo.addColorStop(1, 'rgba(24, 21, 18, 0)');
      targetCtx.fillStyle = leftAo;
      targetCtx.fillRect(0, 0, 16, this.binHeight);

      const rightAo = targetCtx.createLinearGradient(this.binWidth - 16, 0, this.binWidth, 0);
      rightAo.addColorStop(0, 'rgba(24, 21, 18, 0)');
      rightAo.addColorStop(1, 'rgba(24, 21, 18, 0.14)');
      targetCtx.fillStyle = rightAo;
      targetCtx.fillRect(this.binWidth - 16, 0, 16, this.binHeight);

      targetCtx.strokeStyle = 'rgba(72, 66, 58, 0.16)';
      targetCtx.lineWidth = 1;
      for (const ratio of [0.3, 0.55, 0.8]) {
        const y = Math.round(this.binHeight * ratio) + 0.5;
        targetCtx.beginPath();
        targetCtx.moveTo(10, y);
        targetCtx.lineTo(18, y);
        targetCtx.moveTo(this.binWidth - 18, y);
        targetCtx.lineTo(this.binWidth - 10, y);
        targetCtx.stroke();
      }

      const topShadow = targetCtx.createLinearGradient(0, 0, 0, 26);
      topShadow.addColorStop(0, 'rgba(20, 18, 16, 0.26)');
      topShadow.addColorStop(1, 'rgba(20, 18, 16, 0)');
      targetCtx.fillStyle = topShadow;
      targetCtx.fillRect(0, 0, this.binWidth, 26);
    };

    if (typeof document === 'undefined') {
      paintBackdrop(ctx);
      return;
    }

    const key = `${String(this.binWidth)}x${String(this.binHeight)}@${String(this.binDpr)}`;
    if (!this.binBackdropCanvas) {
      this.binBackdropCanvas = document.createElement('canvas');
      this.binBackdropCtx = this.binBackdropCanvas.getContext('2d');
    }
    const cache = this.binBackdropCanvas;
    const cacheCtx = this.binBackdropCtx;
    if (!cacheCtx) {
      paintBackdrop(ctx);
      return;
    }

    if (this.binBackdropKey !== key) {
      cache.width = Math.max(1, Math.round(this.binWidth * this.binDpr));
      cache.height = Math.max(1, Math.round(this.binHeight * this.binDpr));
      cacheCtx.save();
      cacheCtx.setTransform(this.binDpr, 0, 0, this.binDpr, 0, 0);
      cacheCtx.clearRect(0, 0, this.binWidth, this.binHeight);
      paintBackdrop(cacheCtx);
      cacheCtx.restore();
      this.binBackdropKey = key;
    }

    ctx.drawImage(cache, 0, 0, this.binWidth, this.binHeight);
  }

  private computeBinSheetLayout(texW: number, texH: number): {
    sheetX: number;
    sheetW: number;
    sheetH: number;
    floorY: number;
  } {
    const metrics = computeUnifiedSheetMetrics({
      feedWidth: this.feedWidth,
      feedHeight: this.feedHeight,
      binWidth: this.binWidth,
      binHeight: this.binHeight,
      texWidth: texW,
      texHeight: texH,
      paperSizePreset: this.paperSizePreset,
      paperScalePercent: this.paperScalePercent,
    });
    return {
      sheetX: metrics.sheetX,
      sheetW: metrics.sheetW,
      sheetH: metrics.sheetH,
      floorY: metrics.floorY,
    };
  }

  private drawAttachedEmergingStrips(
    ctx: CanvasRenderingContext2D,
    texture: ActiveTextureSource,
    plan: ShredPlan,
    snapshot: TimelineSnapshot,
  ): boolean {
    const layout = this.computeBinSheetLayout(texture.width, texture.height);
    const throatDelay = clamp(
      this.throatGapPx / Math.max(80, layout.sheetH * 1.4),
      0.06,
      0.16,
    );
    const emerging = computeEmergingStripUv(snapshot.feedDistance, throatDelay);
    if (emerging.emergingRatio <= 0.001) {
      return false;
    }

    const cutMode = plan.cutMode ?? 'strip';
    const motionScale = this.reducedMotion ? 0.22 : 1;
    const simTimeSec = snapshot.simulationTimeMs / 1000;

    if (cutMode !== 'strip') {
      let drewSeg = false;
      for (let i = 0; i < plan.fragments.length; i += 1) {
        if (this.handedOffIndices.has(i)) continue;
        const frag = plan.fragments[i];
        const profile = this.stripProfiles[i];
        if (!frag || !profile) continue;

        const [u0, v0, u1, v1] = frag.uv;
        if (v1 <= emerging.vTop + 0.001) continue;

        const visVTop = Math.max(v0, emerging.vTop);
        const visVSpan = Math.max(0.001, v1 - visVTop);
        const fragW = Math.max(0.8, (u1 - u0) * layout.sheetW);
        const visH = Math.max(1.5, visVSpan * layout.sheetH);
        const centerX = layout.sheetX + u0 * layout.sheetW + fragW * 0.5;
        const rowOffset = Math.max(0, (1 - v1) * layout.sheetH);

        this.drawFlexBodyStrip(ctx, {
          texture,
          fragment: frag,
          x: centerX,
          y: rowOffset + visH * 0.5,
          stripW: fragW,
          stripH: visH,
          angle: 0,
          flipAngle: 0,
          curlAmp:
            profile.curlAmp *
            motionScale *
            (0.28 + 0.45 * emerging.emergingRatio),
          residualCurl: profile.residualCurl * 0.45,
          swayFreq: profile.swayFreq,
          phase: profile.phase,
          timeSec: simTimeSec,
          isSleeping: false,
          srcTopOverride: visVTop * texture.height,
          srcHeightOverride: Math.max(0.5, visVSpan * texture.height),
          isAttachedToRollers: true,
        });
        drewSeg = true;
      }
      return drewSeg;
    }

    const drawnHeight = layout.sheetH * emerging.emergingRatio;
    const srcTopPx = emerging.vTop * texture.height;
    const srcHeightPx = Math.max(0.5, emerging.emergingRatio * texture.height);

    let drew = false;
    for (let i = 0; i < plan.fragments.length; i += 1) {
      if (this.handedOffIndices.has(i)) continue;
      const frag = plan.fragments[i];
      const profile = this.stripProfiles[i];
      if (!frag || !profile) continue;

      const [u0, , u1] = frag.uv;
      const stripW = Math.max(0.8, (u1 - u0) * layout.sheetW);
      const centerX = layout.sheetX + u0 * layout.sheetW + stripW * 0.5;

      this.drawFlexBodyStrip(ctx, {
        texture,
        fragment: frag,
        x: centerX,
        y: drawnHeight * 0.5,
        stripW,
        stripH: drawnHeight,
        angle: 0,
        flipAngle: 0,
        curlAmp:
          profile.curlAmp *
          motionScale *
          (0.35 + 0.65 * emerging.emergingRatio),
        residualCurl: profile.residualCurl * 0.5,
        swayFreq: profile.swayFreq,
        phase: profile.phase,
        timeSec: simTimeSec,
        isSleeping: false,
        srcTopOverride: srcTopPx,
        srcHeightOverride: srcHeightPx,
        isAttachedToRollers: true,
      });
      drew = true;
    }

    return drew;
  }

  private drawMicroClusterBody(
    ctx: CanvasRenderingContext2D,
    texture: ActiveTextureSource,
    bodySnap: PhysicsBodySnapshot,
    physicsSec: number,
    motionScale: number,
  ): void {
    const chips = bodySnap.fragment.microChips;
    if (!chips || chips.length === 0) return;

    const material = MATERIAL_PROFILES[bodySnap.fragment.materialId];
    const airExpand = bodySnap.isSleeping
      ? 2.2 * motionScale
      : clamp(bodySnap.speed / 160, 0, 1) * 5.2 * material.stiffness * motionScale;

    ctx.save();
    ctx.translate(bodySnap.x, bodySnap.y);
    ctx.rotate(bodySnap.angle);

    for (let i = 0; i < chips.length; i += 1) {
      const chip = chips[i];
      if (!chip) continue;
      const cw = Math.max(2.6, chip.width * bodySnap.width);
      const ch = Math.max(2.6, chip.height * bodySnap.height);
      const cx = chip.dx * (bodySnap.width * 1.06 + airExpand);
      const cy = chip.dy * (bodySnap.height * 1.02 + airExpand);
      const localFlip = bodySnap.flipAngle + chip.angleOffset * 1.4;
      const cosFlip = Math.cos(localFlip);
      const absCos = Math.abs(cosFlip);
      const projW = Math.max(1.4, cw * Math.max(0.28, absCos));

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(
        chip.angleOffset +
          (bodySnap.isSleeping
            ? 0
            : Math.sin(physicsSec * bodySnap.swayFreq + i) * 0.14 * motionScale),
      );

      ctx.fillStyle = 'rgba(22, 18, 14, 0.12)';
      ctx.fillRect(-projW * 0.5 + 1, -ch * 0.5 + 1, projW, ch);

      if (cosFlip < 0) {
        ctx.fillStyle = material.backFaceColor;
        ctx.fillRect(-projW * 0.5, -ch * 0.5, projW, ch);
      } else {
        if (material.backingTint) {
          ctx.fillStyle = material.backingTint;
          ctx.fillRect(-projW * 0.5, -ch * 0.5, projW, ch);
        }
        const [u0, v0, u1, v1] = chip.uv;
        ctx.drawImage(
          texture.source,
          u0 * texture.width,
          v0 * texture.height,
          Math.max(0.5, (u1 - u0) * texture.width),
          Math.max(0.5, (v1 - v0) * texture.height),
          -projW * 0.5,
          -ch * 0.5,
          projW,
          ch,
        );
      }

      if (material.glossiness > 0.12) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(material.glossiness * 0.32 * absCos).toFixed(3)})`;
        ctx.fillRect(-projW * 0.5, -ch * 0.5, projW * 0.45, ch);
      }
      ctx.fillStyle = 'rgba(28, 24, 20, 0.22)';
      ctx.fillRect(
        projW * 0.5 - Math.min(1.2, material.edgeThicknessPx),
        -ch * 0.5,
        Math.min(1.2, material.edgeThicknessPx),
        ch,
      );

      ctx.restore();
    }

    ctx.restore();
  }

  private drawFlexBodyStrip(
    ctx: CanvasRenderingContext2D,
    params: {
      texture: ActiveTextureSource;
      fragment: Fragment;
      x: number;
      y: number;
      stripW: number;
      stripH: number;
      angle: number;
      flipAngle: number;
      curlAmp: number;
      residualCurl?: number;
      swayFreq: number;
      phase: number;
      timeSec: number;
      isSleeping: boolean;
      srcTopOverride?: number;
      srcHeightOverride?: number;
      isAttachedToRollers?: boolean;
    },
  ): void {
    const {
      texture,
      fragment,
      x,
      y,
      stripW,
      stripH,
      angle,
      flipAngle,
      curlAmp,
      swayFreq,
      phase,
      timeSec,
      isSleeping,
      srcTopOverride,
      srcHeightOverride,
      isAttachedToRollers = false,
    } = params;

    const [u0, v0, u1, v1] = fragment.uv;
    const srcX = u0 * texture.width;
    const srcW = Math.max(0.5, (u1 - u0) * texture.width);
    const srcYBase = srcTopOverride ?? v0 * texture.height;
    const srcHBase =
      srcHeightOverride ?? Math.max(0.5, (v1 - v0) * texture.height);
    const material = MATERIAL_PROFILES[fragment.materialId];

    // W1.1b P1 continuous flexible centerline renderer (tangent-rotated + helical twist)
    const segs =
      stripH < 22 ? 1 : stripH < 46 ? Math.min(4, this.flexSegments) : this.flexSegments;
    const cacheKey = `${fragment.id}:${fragment.materialId}:${String(Math.round(stripH))}`;
    let flex = this.flexParamsCache.get(cacheKey);
    if (!flex) {
      flex = deriveStripFlexParamsP1(fragment.seed, fragment.materialId, stripH);
      if (this.flexParamsCache.size > 480) {
        this.flexParamsCache.clear();
      }
      this.flexParamsCache.set(cacheKey, flex);
    }

    const { samples } = evaluateP1Centerline({
      stripH,
      speed: isSleeping ? 0 : Math.min(4.2, Math.max(0.8, curlAmp * 0.55)),
      timeSec,
      phase,
      swayFreq,
      flipAngle,
      isSleeping,
      isAttachedToRollers,
      reducedMotion: this.reducedMotion,
      flex,
      segments: segs,
    });

    const segSrcH = srcHBase / segs;
    const edgeThick = material.edgeThicknessPx;
    const rimHighlightStyle = `rgba(255, 255, 255, ${(0.34 + material.glossiness * 0.24).toFixed(2)})`;
    const rimHighlightW = Math.max(0.8, edgeThick * 0.85);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    for (let s = 0; s < segs; s += 1) {
      const p0 = samples[s];
      const p1 = samples[s + 1];
      if (!p0 || !p1) continue;

      const mx = (p0.x + p1.x) * 0.5;
      const my = (p0.y + p1.y) * 0.5;
      const overlap = segs > 1 && s < segs - 1 ? 0.72 : 0;
      const segLen = Math.max(0.8, Math.hypot(p1.x - p0.x, p1.y - p0.y) + overlap);
      const segAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x) - Math.PI * 0.5;
      const twist = (p0.twistRad + p1.twistRad) * 0.5;
      const cosFlip = Math.cos(twist);
      const absCos = Math.abs(cosFlip);
      const projW = Math.max(1.25, stripW * Math.max(0.16, absCos));
      const halfW = -projW * 0.5;
      const halfH = -segLen * 0.5;
      const isBackFace = cosFlip < 0;

      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(segAngle);

      // Subtle contact / curl drop shadow separating pale strips from translucent bin
      ctx.fillStyle = 'rgba(20, 16, 12, 0.13)';
      ctx.fillRect(halfW + 1.6, halfH + 1.3, projW, segLen);

      if (isBackFace) {
        // Matte paper back-face (never mirroring original image)
        ctx.fillStyle = material.backFaceColor;
        ctx.fillRect(halfW, halfH, projW, segLen);

        const shadeAlpha = (1 - absCos) * 0.28 + 0.08;
        ctx.fillStyle = `rgba(36, 30, 24, ${shadeAlpha.toFixed(3)})`;
        ctx.fillRect(halfW, halfH, projW, segLen);
      } else {
        if (material.backingTint) {
          ctx.fillStyle = material.backingTint;
          ctx.fillRect(halfW, halfH, projW, segLen);
        }

        ctx.drawImage(
          texture.source,
          srcX,
          srcYBase + s * segSrcH,
          srcW,
          segSrcH,
          halfW,
          halfH,
          projW,
          segLen,
        );

        if (absCos < 0.94) {
          const turnShade = (1 - absCos) * 0.26;
          ctx.fillStyle = `rgba(26, 22, 18, ${turnShade.toFixed(3)})`;
          ctx.fillRect(halfW, halfH, projW, segLen);
        }
      }

      // Belly curvature + material gloss specular from top-left light source
      const tNorm = (s + 0.5) / segs;
      const bellyLight =
        (Math.sin(Math.PI * tNorm) * 0.15 + material.glossiness * 0.26) * absCos;
      if (bellyLight > 0.015) {
        ctx.fillStyle = `rgba(255, 252, 246, ${Math.min(0.44, bellyLight).toFixed(3)})`;
        ctx.fillRect(halfW, halfH, projW * (0.4 + material.glossiness * 0.25), segLen);
      }

      // Left light rim + right cut-edge thickness shadow
      ctx.fillStyle = rimHighlightStyle;
      ctx.fillRect(halfW, halfH, rimHighlightW, segLen);
      ctx.fillStyle = 'rgba(26, 22, 18, 0.26)';
      ctx.fillRect(halfW + projW - edgeThick, halfH, edgeThick, segLen);

      ctx.restore();
    }

    ctx.restore();
  }

  private renderHistoricalLayer(
    ctx: CanvasRenderingContext2D,
    bounds: WorldBounds,
  ): boolean {
    if (this.pileAtlas.archivedPieceCount === 0) return false;
    const configKey = `${String(this.binWidth)}x${String(this.binHeight)}@${String(this.binDpr)}:${String(this.reducedMotion)}`;

    if (typeof document !== 'undefined') {
      if (!this.historicalCacheCanvas) {
        this.historicalCacheCanvas = document.createElement('canvas');
        this.historicalCacheCtx = this.historicalCacheCanvas.getContext('2d');
      }
      const cache = this.historicalCacheCanvas;
      const cacheCtx = this.historicalCacheCtx;
      if (cacheCtx) {
        const targetW = Math.max(1, Math.round(this.binWidth * this.binDpr));
        const targetH = Math.max(1, Math.round(this.binHeight * this.binDpr));
        if (cache.width !== targetW || cache.height !== targetH) {
          cache.width = targetW;
          cache.height = targetH;
          this.historicalCacheDirty = true;
        }
        if (this.historicalCacheDirty || this.historicalCacheKey !== configKey) {
          cacheCtx.save();
          cacheCtx.setTransform(this.binDpr, 0, 0, this.binDpr, 0, 0);
          cacheCtx.clearRect(0, 0, this.binWidth, this.binHeight);

          const deepFloor = this.pileAtlas.getDeepFloorCanvas();
          if (deepFloor) {
            cacheCtx.drawImage(deepFloor, 0, 0, this.binWidth, this.binHeight);
          }
          for (const piece of this.pileAtlas.getPieces()) {
            this.paintArchivedPiece(cacheCtx, piece, bounds);
          }

          cacheCtx.restore();
          this.historicalCacheKey = configKey;
          this.historicalCacheDirty = false;
        }
        ctx.drawImage(cache, 0, 0, this.binWidth, this.binHeight);
        return true;
      }
    }

    for (const piece of this.pileAtlas.getPieces()) {
      this.paintArchivedPiece(ctx, piece, bounds);
    }
    return true;
  }

  private paintArchivedPiece(
    ctx: CanvasRenderingContext2D,
    piece: ArchivedPieceRecord,
    bounds: WorldBounds,
  ): void {
    const atlas = this.pileAtlas.getAtlasTileSource();
    const tileRect = atlas.getTileRect(piece.slotIndex);
    const spanX = Math.max(1, bounds.binRightX - bounds.binLeftX);
    const spanY = Math.max(1, bounds.binBottomY - bounds.binTopY);
    const x = bounds.binLeftX + piece.xNorm * spanX;
    const y = bounds.binBottomY - piece.yFromBottomNorm * spanY;
    const width = Math.max(2, piece.widthNorm * spanX);
    const height = Math.max(4, piece.heightNorm * spanY);
    const motionScale = this.reducedMotion ? 0.22 : 1;
    const residual = clamp(piece.residualCurl * (0.45 + 0.55 * motionScale), 0.4, 4.8);
    const fakeTexture: ActiveTextureSource | null =
      atlas.canvas && tileRect
        ? {
            source: atlas.canvas,
            width: PILE_ATLAS_TILE_SIZE,
            height: PILE_ATLAS_TILE_SIZE,
            release: () => {},
          }
        : null;

    if (!fakeTexture || !tileRect) return;

    const mappedUv: [number, number, number, number] = [
      (tileRect.sx + piece.uv[0] * tileRect.sw) / Math.max(1, atlas.canvas?.width ?? 1024),
      (tileRect.sy + piece.uv[1] * tileRect.sh) / Math.max(1, atlas.canvas?.height ?? 1024),
      (tileRect.sx + piece.uv[2] * tileRect.sw) / Math.max(1, atlas.canvas?.width ?? 1024),
      (tileRect.sy + piece.uv[3] * tileRect.sh) / Math.max(1, atlas.canvas?.height ?? 1024),
    ];

    const fullAtlasTex: ActiveTextureSource = {
      source: fakeTexture.source,
      width: atlas.canvas?.width ?? 1024,
      height: atlas.canvas?.height ?? 1024,
      release: () => {},
    };

    const syntheticSnap: PhysicsBodySnapshot = {
      fragmentId: piece.fragmentId,
      jobId: piece.jobId,
      x,
      y,
      width,
      height,
      angle: piece.angle,
      speed: 0,
      isSleeping: true,
      flipAngle: piece.flipAngle,
      curlAmp: 0,
      swayFreq: 5,
      phase: piece.phase,
      residualCurl: residual,
      fragment: {
        id: piece.fragmentId,
        textureId: piece.jobId,
        uv: mappedUv,
        width,
        height,
        materialId: piece.materialId,
        seed: 0,
        visualCount: piece.visualCount,
        ...(piece.microChips
          ? {
              microChips: piece.microChips.map((chip) => ({
                ...chip,
                uv: [
                  (tileRect.sx + chip.uv[0] * tileRect.sw) / Math.max(1, atlas.canvas?.width ?? 1024),
                  (tileRect.sy + chip.uv[1] * tileRect.sh) / Math.max(1, atlas.canvas?.height ?? 1024),
                  (tileRect.sx + chip.uv[2] * tileRect.sw) / Math.max(1, atlas.canvas?.width ?? 1024),
                  (tileRect.sy + chip.uv[3] * tileRect.sh) / Math.max(1, atlas.canvas?.height ?? 1024),
                ] as [number, number, number, number],
              })),
            }
          : {}),
      },
    };

    if (syntheticSnap.fragment.microChips && syntheticSnap.fragment.microChips.length > 0) {
      this.drawMicroClusterBody(ctx, fullAtlasTex, syntheticSnap, 0, motionScale);
    } else {
      this.drawFlexBodyStrip(ctx, {
        texture: fullAtlasTex,
        fragment: syntheticSnap.fragment,
        x,
        y,
        stripW: width,
        stripH: height,
        angle: piece.angle,
        flipAngle: piece.flipAngle,
        curlAmp: 0,
        residualCurl: residual,
        swayFreq: 5,
        phase: piece.phase,
        timeSec: 0,
        isSleeping: true,
      });
    }
  }

  private drawCompactionPlaten(
    ctx: CanvasRenderingContext2D,
    platen: { active: boolean; platenY: number; pressureProgress: number },
  ): void {
    const leftX = 10;
    const rightX = Math.max(48, this.binWidth - 10);
    const barW = rightX - leftX;
    const barH = 11;
    const barTop = clamp(platen.platenY - barH, 4, this.binHeight - 36);

    ctx.save();
    // Dual guide rods extending up to cutter chassis
    ctx.fillStyle = 'rgba(72, 68, 62, 0.72)';
    const rodLX = leftX + barW * 0.22;
    const rodRX = leftX + barW * 0.78 - 4;
    ctx.fillRect(rodLX, 0, 4, barTop);
    ctx.fillRect(rodRX, 0, 4, barTop);

    ctx.fillStyle = 'rgba(255, 252, 245, 0.28)';
    ctx.fillRect(rodLX + 1, 0, 1, barTop);
    ctx.fillRect(rodRX + 1, 0, 1, barTop);

    // Contact shadow cast onto the paper pile underneath the presser plate
    const contactGrad = ctx.createLinearGradient(0, barTop + barH, 0, barTop + barH + 14);
    contactGrad.addColorStop(0, `rgba(20, 18, 15, ${(0.28 + platen.pressureProgress * 0.14).toFixed(2)})`);
    contactGrad.addColorStop(1, 'rgba(20, 18, 15, 0)');
    ctx.fillStyle = contactGrad;
    ctx.fillRect(leftX + 2, barTop + barH, barW - 4, 14);

    // Metallic platen bar + warm orange grip pad on bottom edge
    const metalGrad = ctx.createLinearGradient(0, barTop, 0, barTop + barH);
    metalGrad.addColorStop(0, '#5a564f');
    metalGrad.addColorStop(0.55, '#3b3833');
    metalGrad.addColorStop(1, '#262320');
    ctx.fillStyle = metalGrad;
    ctx.fillRect(leftX, barTop, barW, barH - 2);

    ctx.fillStyle = '#cf5838';
    ctx.fillRect(leftX + 2, barTop + barH - 2.5, barW - 4, 2.5);

    ctx.fillStyle = 'rgba(255, 250, 242, 0.32)';
    ctx.fillRect(leftX + 1, barTop + 0.5, barW - 2, 1);
    ctx.restore();
  }

  private drawDebugBodyProxy(
    ctx: CanvasRenderingContext2D,
    snap: PhysicsBodySnapshot,
  ): void {
    ctx.save();
    ctx.translate(snap.x, snap.y);
    ctx.rotate(snap.angle);
    ctx.strokeStyle = snap.isSleeping
      ? 'rgba(73, 194, 121, 0.65)'
      : 'rgba(223, 91, 56, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      -snap.width * 0.4,
      -snap.height * 0.46,
      snap.width * 0.8,
      snap.height * 0.92,
    );
    ctx.restore();
  }
}

/**
 * Backward-compatible aliases for M0/M1 imports.
 */
export const M1ShredderRenderer = M2ShredderRenderer;
export const M0BinCanvasRenderer = M2ShredderRenderer;
