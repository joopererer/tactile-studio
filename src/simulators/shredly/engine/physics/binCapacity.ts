import type {
  CutMode,
  MaterialId,
  ResourceLimitDetail,
} from '../../domain/types';
import { MATERIAL_PROFILES } from '../materials/materials';
import type { Fragment } from '../types';
import type { WorldBounds } from './physicsWorld';

export const BIN_CAPACITY_THRESHOLDS = {
  nearFullRatio: 0.8,
  fullRatio: 0.95,
  resumeRatio: 0.85,
  throatClogRatio: 0.93,
  columnCount: 24,
  throatColStart: 7,
  throatColEnd: 16,
  /** Calibrated baseline effective units representing a 100% physically full collector bin */
  binLogicalEffectiveUnits: 1.15,
} as const;

export const BIN_RESOURCE_LIMITS = {
  maxActiveBodies: 120,
  maxDynamicBodies: 120,
  maxDynamicVisualFragments: 400,
  maxArchivedFragments: 1800,
  maxTotalMemoryBytes: 64 * 1024 * 1024,
  archiveHeadroomDynamicBodies: 96,
  archiveHeadroomVisualFragments: 240,
  archiveHeadroomLiveTextureBytes: 28 * 1024 * 1024,
} as const;

export const CUT_MODE_LOFT: Readonly<Record<CutMode, number>> = {
  strip: 1.32,
  cross: 0.96,
  micro: 0.86,
};

export interface PaperVolumeRecord {
  jobId: string;
  cutMode: CutMode;
  materialId: MaterialId;
  alphaCoverage: number;
  rawPaperUnits: number;
  initialLoft: number;
  settlingReduction: number;
  compactionApplied: number;
  maxCompaction: number;
}

export interface FragmentGeometrySample {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  fragment: Fragment;
  isSleeping: boolean;
}

export interface PileQualityMetrics {
  columnHeightsNorm: number[];
  smoothedHeightsNorm: number[];
  meanHeightNorm: number;
  centralThroatHeightNorm: number;
  throatClearanceNorm: number;
  uprightStripRatio: number;
  /** 2D bounding-envelope void approximation in [0, 1], not true 3D volumetric porosity */
  approx2DVoidRatio: number;
}

export interface BinCapacityEvaluation {
  capacityPercent: number;
  capacityRatio: number;
  volumeRatio: number;
  heightRatio: number;
  nearFull: boolean;
  physicallyFull: boolean;
  throatBlocked: boolean;
  conservedPaperUnits: number;
  effectivePaperUnits: number;
  compactedFraction: number;
  canCompactMore: boolean;
  quality: PileQualityMetrics;
}

export interface ResourceBudgetCheckInput {
  awakeBodies: number;
  dynamicBodies: number;
  dynamicVisualFragments: number;
  archivedFragments: number;
  liveTextureBytes: number;
  pileAtlasBytes: number;
  offscreenCacheBytes: number;
  archiveMetaBytes: number;
  nextDecodePeakBytes: number;
  neededBodies: number;
  neededVisualFragments: number;
  maxActiveBodies: number;
  maxDynamicVisualFragments: number;
  maxTotalMemoryBytes: number;
}

export type AdmissionDecisionReason =
  | 'ok'
  | 'BIN_PHYSICALLY_FULL'
  | 'LOCAL_THROAT_CLOG'
  | 'RESOURCE_LIMIT_ACTIVE_BODIES'
  | 'RESOURCE_LIMIT_DYNAMIC_FRAGMENTS'
  | 'RESOURCE_LIMIT_TEXTURES'
  | 'RESOURCE_LIMIT_ARCHIVE';

export interface AdmissionDecision {
  allowed: boolean;
  reason: AdmissionDecisionReason;
  resourceLimitDetail: ResourceLimitDetail | null;
  capacityPercent: number;
  projectedCapacityPercent: number;
  totalMemoryBytes: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Estimates opaque alpha coverage [0.18, 1] from a 32x32 Canvas sample.
 * Falls back cleanly to 1.0 in headless tests without DOM Canvas2D.
 */
export function computeImageAlphaCoverage(
  source: CanvasImageSource | null | undefined,
  width: number,
  height: number,
): number {
  if (!source || width <= 0 || height <= 0 || typeof document === 'undefined') {
    return 1;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 1;
    ctx.drawImage(source, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    let alphaSum = 0;
    const pixelCount = 32 * 32;
    for (let i = 3; i < data.length; i += 4) {
      alphaSum += (data[i] ?? 255) / 255;
    }
    return clamp(alphaSum / pixelCount, 0.18, 1);
  } catch {
    return 1;
  }
}

export function createPaperVolumeRecord(params: {
  jobId: string;
  cutMode: CutMode;
  materialId: MaterialId;
  sheetWidthPx: number;
  sheetHeightPx: number;
  bounds: WorldBounds;
  alphaCoverage?: number;
}): PaperVolumeRecord {
  const spanX = Math.max(40, params.bounds.binRightX - params.bounds.binLeftX);
  const spanY = Math.max(48, params.bounds.binBottomY - params.bounds.binTopY);
  const binArea = spanX * spanY;
  const sheetArea = Math.max(100, params.sheetWidthPx * params.sheetHeightPx);
  const alphaCov = clamp(params.alphaCoverage ?? 1, 0.18, 1);
  // Calibrated against unified full-scale sheet geometry so 2D bin capacity tracks realistic multi-sheet fills
  const rawAreaRatio = clamp((sheetArea / binArea) * 0.26, 0.035, 0.22);
  const rawPaperUnits = rawAreaRatio * (0.28 + 0.72 * alphaCov);
  const profile = MATERIAL_PROFILES[params.materialId];
  const initialLoft = profile.loftFactor * CUT_MODE_LOFT[params.cutMode];

  return {
    jobId: params.jobId,
    cutMode: params.cutMode,
    materialId: params.materialId,
    alphaCoverage: alphaCov,
    rawPaperUnits,
    initialLoft,
    settlingReduction: 0,
    compactionApplied: 0,
    maxCompaction: profile.maxCompactionRatio,
  };
}

/**
 * Computes normalized 24-column pile contour, upright strip fraction,
 * throat clearance, and 2D projection void ratio from live + archived fragments.
 */
export function computePileQualityMetrics(
  samples: readonly FragmentGeometrySample[],
  bounds: WorldBounds,
): PileQualityMetrics {
  const cols = BIN_CAPACITY_THRESHOLDS.columnCount;
  const columnHeightsNorm = new Array<number>(cols).fill(0);
  const columnSolidArea = new Array<number>(cols).fill(0);

  const spanX = Math.max(1, bounds.binRightX - bounds.binLeftX);
  const spanY = Math.max(1, bounds.binBottomY - bounds.binTopY);
  const colWidth = spanX / cols;

  let tallStripCount = 0;
  let uprightTallStripCount = 0;

  for (const s of samples) {
    const absCos = Math.abs(Math.cos(s.angle));
    const absSin = Math.abs(Math.sin(s.angle));

    if (s.height > s.width * 2.0) {
      tallStripCount += 1;
      if (absCos > 0.48) {
        uprightTallStripCount += 1;
      }
    }

    // Approximate projected axis-aligned span inside the bin.
    // Tall strips curl/fold inside the collector bin rather than standing as rigid full-sheet planks,
    // so cap their vertical projection height to match their curled physical envelope.
    const effectiveH =
      s.height > s.width * 2.0 ? Math.min(s.height, Math.max(64, spanY * 0.68)) : s.height;
    const halfSpanX = (s.width * absCos + effectiveH * absSin) * 0.48;
    const halfSpanY = (s.width * absSin + effectiveH * absCos) * 0.46;
    const topY = clamp(s.y - halfSpanY, bounds.binTopY, bounds.binBottomY);
    const heightAboveFloorNorm = clamp((bounds.binBottomY - topY) / spanY, 0, 1);

    // Exclude rapidly airborne pieces near the upper drop zone from pile contour
    const isSettledOrLow = s.isSleeping || s.y > bounds.binTopY + spanY * 0.42;
    if (!isSettledOrLow) continue;

    const cStart = clamp(
      Math.floor((s.x - halfSpanX - bounds.binLeftX) / colWidth),
      0,
      cols - 1,
    );
    const cEnd = clamp(
      Math.floor((s.x + halfSpanX - bounds.binLeftX) / colWidth),
      0,
      cols - 1,
    );
    const touchedCols = Math.max(1, cEnd - cStart + 1);
    const pieceFootprint = Math.max(6, s.width * s.height * 0.56);
    const shareArea = pieceFootprint / touchedCols;

    for (let c = cStart; c <= cEnd; c += 1) {
      if (heightAboveFloorNorm > (columnHeightsNorm[c] ?? 0)) {
        columnHeightsNorm[c] = heightAboveFloorNorm;
      }
      columnSolidArea[c] = (columnSolidArea[c] ?? 0) + shareArea;
    }
  }

  // Smooth column profile with [0.2, 0.6, 0.2] 3-tap kernel so single leaning strips don't trigger full
  const smoothedHeightsNorm = new Array<number>(cols).fill(0);
  let meanHeightNorm = 0;
  for (let c = 0; c < cols; c += 1) {
    const prev = columnHeightsNorm[Math.max(0, c - 1)] ?? 0;
    const curr = columnHeightsNorm[c] ?? 0;
    const next = columnHeightsNorm[Math.min(cols - 1, c + 1)] ?? 0;
    const sm = prev * 0.2 + curr * 0.6 + next * 0.2;
    smoothedHeightsNorm[c] = sm;
    meanHeightNorm += sm;
  }
  meanHeightNorm /= cols;

  let centralMax = 0;
  let centralSum = 0;
  const throatSlice = smoothedHeightsNorm.slice(
    BIN_CAPACITY_THRESHOLDS.throatColStart,
    BIN_CAPACITY_THRESHOLDS.throatColEnd + 1,
  );
  for (const h of throatSlice) {
    if (h > centralMax) centralMax = h;
    centralSum += h;
  }
  const centralThroatHeightNorm =
    throatSlice.length > 0
      ? Math.max(
          centralMax * 0.85 + (centralSum / throatSlice.length) * 0.15,
          centralSum / throatSlice.length,
        )
      : 0;

  // Approximate 2D void ratio inside active pile envelope
  let envelopeArea = 0;
  let totalSolid = 0;
  for (let c = 0; c < cols; c += 1) {
    const envH = (smoothedHeightsNorm[c] ?? 0) * spanY;
    envelopeArea += envH * colWidth;
    totalSolid += Math.min(envH * colWidth, columnSolidArea[c] ?? 0);
  }
  const approx2DVoidRatio =
    envelopeArea > 40 ? clamp(1 - totalSolid / envelopeArea, 0, 0.92) : 0;

  return {
    columnHeightsNorm,
    smoothedHeightsNorm,
    meanHeightNorm,
    centralThroatHeightNorm,
    throatClearanceNorm: clamp(1 - centralThroatHeightNorm, 0, 1),
    uprightStripRatio: tallStripCount > 0 ? uprightTallStripCount / tallStripCount : 0,
    approx2DVoidRatio,
  };
}

export function evaluateBinCapacity(params: {
  records: readonly PaperVolumeRecord[];
  samples: readonly FragmentGeometrySample[];
  bounds: WorldBounds;
  wasPhysicallyFull: boolean;
  fullRatioOverride?: number;
}): BinCapacityEvaluation {
  const { records, samples, bounds, wasPhysicallyFull } = params;
  const fullRatio = params.fullRatioOverride ?? BIN_CAPACITY_THRESHOLDS.fullRatio;

  let conservedPaperUnits = 0;
  let effectivePaperUnits = 0;
  let weightedCapSum = 0;
  let weightedAppliedSum = 0;

  for (const rec of records) {
    conservedPaperUnits += rec.rawPaperUnits * MATERIAL_PROFILES[rec.materialId].loftFactor;
    const netScale = Math.max(
      0.52,
      1 - rec.compactionApplied - rec.settlingReduction,
    );
    const eff = rec.rawPaperUnits * rec.initialLoft * netScale;
    effectivePaperUnits += eff;
    weightedCapSum += rec.rawPaperUnits * rec.maxCompaction;
    weightedAppliedSum += rec.rawPaperUnits * rec.compactionApplied;
  }

  const quality = computePileQualityMetrics(samples, bounds);
  const volumeRatio = clamp(
    effectivePaperUnits / BIN_CAPACITY_THRESHOLDS.binLogicalEffectiveUnits,
    0,
    1.15,
  );

  // Blend conserved paper mass occupancy (58%) with settled column contour height (42%)
  const heightBlend = clamp(
    quality.meanHeightNorm * 0.72 + quality.centralThroatHeightNorm * 0.28,
    0,
    1.08,
  );
  const blendedRatio =
    records.length === 0
      ? 0
      : clamp(volumeRatio * 0.58 + heightBlend * 0.42, 0, 1.05);

  const throatBlocked =
    records.length > 0 &&
    quality.centralThroatHeightNorm >= BIN_CAPACITY_THRESHOLDS.throatClogRatio &&
    volumeRatio < 0.88;

  const physicallyFull =
    records.length > 0 &&
    (blendedRatio >= fullRatio ||
      (wasPhysicallyFull && blendedRatio >= BIN_CAPACITY_THRESHOLDS.resumeRatio) ||
      (quality.centralThroatHeightNorm >= 0.96 && volumeRatio >= 0.72));

  const capacityPercent =
    records.length === 0
      ? 0
      : Math.min(
          100,
          Math.max(1, Math.round((physicallyFull ? Math.max(blendedRatio, fullRatio) : blendedRatio) * 100)),
        );

  const compactedFraction =
    weightedCapSum > 0 ? clamp(weightedAppliedSum / weightedCapSum, 0, 1) : 0;
  const canCompactMore = records.length > 0 && weightedAppliedSum < weightedCapSum * 0.94;

  return {
    capacityPercent,
    capacityRatio: blendedRatio,
    volumeRatio,
    heightRatio: heightBlend,
    nearFull: capacityPercent >= Math.round(BIN_CAPACITY_THRESHOLDS.nearFullRatio * 100),
    physicallyFull,
    throatBlocked,
    conservedPaperUnits: Number(conservedPaperUnits.toFixed(4)),
    effectivePaperUnits: Number(effectivePaperUnits.toFixed(4)),
    compactedFraction: Number(compactedFraction.toFixed(3)),
    canCompactMore,
    quality,
  };
}

export function evaluateResourceAdmission(
  input: ResourceBudgetCheckInput,
): {
  allowed: boolean;
  reason: AdmissionDecisionReason;
  detail: ResourceLimitDetail | null;
  totalMemoryBytes: number;
} {
  const totalMemoryBytes =
    input.liveTextureBytes +
    input.pileAtlasBytes +
    input.offscreenCacheBytes +
    input.archiveMetaBytes +
    input.nextDecodePeakBytes;

  if (input.awakeBodies + input.neededBodies > input.maxActiveBodies) {
    return {
      allowed: false,
      reason: 'RESOURCE_LIMIT_ACTIVE_BODIES',
      detail: 'active_bodies',
      totalMemoryBytes,
    };
  }
  if (
    input.dynamicVisualFragments + input.neededVisualFragments >
    input.maxDynamicVisualFragments
  ) {
    return {
      allowed: false,
      reason: 'RESOURCE_LIMIT_DYNAMIC_FRAGMENTS',
      detail: 'dynamic_fragments',
      totalMemoryBytes,
    };
  }
  if (totalMemoryBytes > input.maxTotalMemoryBytes) {
    return {
      allowed: false,
      reason: 'RESOURCE_LIMIT_TEXTURES',
      detail: 'texture_memory',
      totalMemoryBytes,
    };
  }
  if (input.archivedFragments >= BIN_RESOURCE_LIMITS.maxArchivedFragments) {
    return {
      allowed: false,
      reason: 'RESOURCE_LIMIT_ARCHIVE',
      detail: 'archive_budget',
      totalMemoryBytes,
    };
  }
  return {
    allowed: true,
    reason: 'ok',
    detail: null,
    totalMemoryBytes,
  };
}
