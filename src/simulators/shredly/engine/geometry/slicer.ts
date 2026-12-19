import type { CutMode, MaterialId, StripWidthMm } from '../../domain/types';
import type { Fragment, MicroChipOffset, ShredPlan } from '../types';

export const DEFAULT_STRIP_RANGE: readonly [number, number] = [18, 30];
export const STRIP_WIDTH_PRESETS_MM: readonly StripWidthMm[] = [6, 4, 2];
export const DEFAULT_STRIP_WIDTH_MM: StripWidthMm = 4;
export const CROSS_PIECE_RANGE: readonly [number, number] = [60, 96];
export const MICRO_PIECE_RANGE: readonly [number, number] = [160, 240];
export const STRIP_WIDTH_JITTER = 0.08;

/**
 * Deterministic PRNG (Mulberry32) so shred cut patterns are reproducible by seed.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derives a deterministic 32-bit seed from a string job identifier.
 */
export function hashStringToSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface EmergingStripUv {
  /** Monotonic emergence ratio [0, 1] below the cutter throat */
  emergingRatio: number;
  /** Top normalized V coordinate currently exiting the cutter (1 -> 0) */
  vTop: number;
  /** Bottom normalized V coordinate (leading edge = 1) */
  vBottom: number;
}

/**
 * Computes the visible vertical UV span for an emerging shredded strip.
 * Because the bottom edge (v=1) feeds into the throat first, v=1 emerges first
 * at the lower tip while vTop advances monotonically from 1 down to 0.
 */
export function computeEmergingStripUv(
  feedDistance: number,
  throatDelay: number,
): EmergingStripUv {
  const safeDelay = Math.min(0.45, Math.max(0, throatDelay));
  if (feedDistance <= safeDelay) {
    return { emergingRatio: 0, vTop: 1, vBottom: 1 };
  }
  const span = Math.max(0.001, 1 - safeDelay);
  const ratio = Math.min(1, Math.max(0, (feedDistance - safeDelay) / span));
  return {
    emergingRatio: ratio,
    vTop: 1 - ratio,
    vBottom: 1,
  };
}

export interface SliceRequest {
  jobId: string;
  textureId: string;
  imageWidth: number;
  imageHeight: number;
  materialId: MaterialId;
  cutMode?: CutMode;
  stripCount?: number;
  /** Physical target strip width in mm (10 / 6 / 4) for strip mode */
  stripWidthMm?: StripWidthMm;
  /** Virtual physical width of the sheet in mm (e.g. 210 for A4 portrait) */
  virtualWidthMm?: number;
  seed?: number;
}

export interface GeometrySlicer {
  createPlan(request: SliceRequest): ShredPlan;
}

function buildJitteredPartitions(
  count: number,
  jitterAmount: number,
  rng: () => number,
): number[] {
  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const w = 1 + (rng() * 2 - 1) * jitterAmount;
    weights.push(w);
    sum += w;
  }
  const edges: number[] = [0];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    cursor = i === count - 1 ? 1 : cursor + (weights[i] ?? 1) / sum;
    edges.push(cursor);
  }
  return edges;
}

/**
 * Deterministic multi-mode UV slicer supporting:
 * - `strip`: 18–30 full-height strips (classic baseline)
 * - `cross`: 60–96 grid segments released progressively row-by-row
 * - `micro`: 160–240 micro chips bundled into 28–32 rigid-body cluster proxies
 */
export class DeterministicStripSlicer implements GeometrySlicer {
  createPlan(request: SliceRequest): ShredPlan {
    const seed = request.seed ?? hashStringToSeed(request.jobId);
    const rng = createSeededRng(seed);
    const cutMode: CutMode = request.cutMode ?? 'strip';

    if (cutMode === 'cross') {
      return this.createCrossPlan(request, seed, rng);
    }
    if (cutMode === 'micro') {
      return this.createMicroPlan(request, seed, rng);
    }
    return this.createStripPlan(request, seed, rng);
  }

  private createStripPlan(
    request: SliceRequest,
    seed: number,
    rng: () => number,
  ): ShredPlan {
    let uEdges: number[];
    let count: number;

    if (request.stripWidthMm && request.virtualWidthMm && request.virtualWidthMm > 0) {
      // Physical millimeter-driven strip slicing: last strip takes exact remaining width.
      // On A4 210 mm width: 10 mm -> 21, 6 mm -> 35, 4 mm -> 53 strips.
      const totalW = request.virtualWidthMm;
      const targetW = request.stripWidthMm;
      const fullCount = Math.floor(totalW / targetW);
      const remainder = totalW - fullCount * targetW;
      const mmWidths: number[] = [];
      for (let i = 0; i < fullCount; i += 1) {
        mmWidths.push(targetW);
      }
      if (remainder > 0.05 || mmWidths.length === 0) {
        mmWidths.push(remainder > 0.05 ? remainder : totalW);
      }
      count = mmWidths.length;
      uEdges = [0];
      let cursor = 0;
      for (let i = 0; i < count; i += 1) {
        cursor = i === count - 1 ? 1 : cursor + (mmWidths[i] ?? targetW) / totalW;
        uEdges.push(cursor);
      }
    } else {
      const [minStrips, maxStrips] = DEFAULT_STRIP_RANGE;
      const aspect =
        request.imageHeight > 0 ? request.imageWidth / request.imageHeight : 1;
      const autoCount = Math.round(22 + Math.min(6, Math.max(-4, (aspect - 1) * 4)));
      count = Math.max(
        minStrips,
        Math.min(maxStrips, request.stripCount ?? autoCount),
      );
      uEdges = buildJitteredPartitions(count, STRIP_WIDTH_JITTER, rng);
    }

    const fragments: Fragment[] = [];

    for (let i = 0; i < count; i += 1) {
      const u0 = uEdges[i] ?? 0;
      const u1 = uEdges[i + 1] ?? 1;
      fragments.push({
        id: `${request.jobId}:strip:${String(i)}`,
        textureId: request.textureId,
        uv: [u0, 0, u1, 1],
        width: request.imageWidth * (u1 - u0),
        height: request.imageHeight,
        materialId: request.materialId,
        seed: Math.floor(rng() * 0xffffffff),
        visualCount: 1,
      });
    }

    return {
      jobId: request.jobId,
      cutMode: 'strip',
      seed,
      stripCount: count,
      rigidBodyCount: count,
      visualFragmentCount: count,
      fragments,
    };
  }

  private createCrossPlan(
    request: SliceRequest,
    seed: number,
    rng: () => number,
  ): ShredPlan {
    const aspect =
      request.imageHeight > 0 ? request.imageWidth / request.imageHeight : 1;
    const cols = Math.max(9, Math.min(12, Math.round(10 + (aspect - 1) * 1.5)));
    const rows = Math.max(6, Math.min(8, Math.round(78 / cols)));
    const total = cols * rows;

    const uEdges = buildJitteredPartitions(cols, 0.08, rng);
    const vEdges = buildJitteredPartitions(rows, 0.06, rng);
    const fragments: Fragment[] = [];

    // Order bottom row (v -> 1) first so rows release sequentially as sheet enters throat
    for (let rFromBottom = 0; rFromBottom < rows; rFromBottom += 1) {
      const rowTopIdx = rows - 1 - rFromBottom;
      const v0 = vEdges[rowTopIdx] ?? 0;
      const v1 = vEdges[rowTopIdx + 1] ?? 1;
      for (let c = 0; c < cols; c += 1) {
        const u0 = uEdges[c] ?? 0;
        const u1 = uEdges[c + 1] ?? 1;
        const jitter = (rng() - 0.5) * 0.05;
        const threshold = Math.min(
          0.98,
          Math.max(0.05, (rFromBottom + 0.85) / rows + jitter),
        );
        fragments.push({
          id: `${request.jobId}:cross:${String(rFromBottom)}:${String(c)}`,
          textureId: request.textureId,
          uv: [u0, v0, u1, v1],
          width: request.imageWidth * (u1 - u0),
          height: request.imageHeight * (v1 - v0),
          materialId: request.materialId,
          seed: Math.floor(rng() * 0xffffffff),
          rowIndex: rFromBottom,
          releaseThreshold: threshold,
          visualCount: 1,
        });
      }
    }

    return {
      jobId: request.jobId,
      cutMode: 'cross',
      seed,
      stripCount: total,
      rigidBodyCount: total,
      visualFragmentCount: total,
      fragments,
    };
  }

  private createMicroPlan(
    request: SliceRequest,
    seed: number,
    rng: () => number,
  ): ShredPlan {
    // 14-16 cols x 12-14 rows => 168-224 visual chips grouped into 28-32 rigid clusters
    const aspect =
      request.imageHeight > 0 ? request.imageWidth / request.imageHeight : 1;
    const cols = aspect >= 1.15 ? 16 : 14;
    const rows = 12;
    const totalChips = cols * rows;

    const clusterCols = cols / 2; // 7 or 8
    const clusterRows = 4; // 3 chip rows per cluster row

    const uEdges = buildJitteredPartitions(cols, 0.06, rng);
    const vEdges = buildJitteredPartitions(rows, 0.05, rng);

    const fragments: Fragment[] = [];
    for (let brBottom = 0; brBottom < clusterRows; brBottom += 1) {
      const topBlockRow = clusterRows - 1 - brBottom;
      const rStart = topBlockRow * 3;
      const rEnd = rStart + 3;
      const cv0 = vEdges[rStart] ?? 0;
      const cv1 = vEdges[rEnd] ?? 1;

      for (let bc = 0; bc < clusterCols; bc += 1) {
        const cStart = bc * 2;
        const cEnd = cStart + 2;
        const cu0 = uEdges[cStart] ?? 0;
        const cu1 = uEdges[cEnd] ?? 1;
        const cUspan = Math.max(0.0001, cu1 - cu0);
        const cVspan = Math.max(0.0001, cv1 - cv0);

        const chips: MicroChipOffset[] = [];
        for (let r = rStart; r < rEnd; r += 1) {
          const y0 = vEdges[r] ?? cv0;
          const y1 = vEdges[r + 1] ?? cv1;
          for (let c = cStart; c < cEnd; c += 1) {
            const x0 = uEdges[c] ?? cu0;
            const x1 = uEdges[c + 1] ?? cu1;
            const chipCenterU = (x0 + x1) * 0.5;
            const chipCenterV = (y0 + y1) * 0.5;
            const clusterCenterU = (cu0 + cu1) * 0.5;
            const clusterCenterV = (cv0 + cv1) * 0.5;

            const dxScatter = (rng() - 0.5) * 0.14;
            const dyScatter = (rng() - 0.5) * 0.14;
            chips.push({
              id: `${request.jobId}:chip:${String(r)}:${String(c)}`,
              uv: [x0, y0, x1, y1],
              dx: Math.max(-0.42, Math.min(0.42, (chipCenterU - clusterCenterU) / cUspan + dxScatter)),
              dy: Math.max(-0.42, Math.min(0.42, (chipCenterV - clusterCenterV) / cVspan + dyScatter)),
              width: (x1 - x0) / cUspan,
              height: (y1 - y0) / cVspan,
              angleOffset: (rng() - 0.5) * 0.68,
              seed: Math.floor(rng() * 0xffffffff),
            });
          }
        }

        const jitter = (rng() - 0.5) * 0.06;
        const threshold = Math.min(
          0.98,
          Math.max(0.08, (brBottom + 0.85) / clusterRows + jitter),
        );

        fragments.push({
          id: `${request.jobId}:micro:${String(brBottom)}:${String(bc)}`,
          textureId: request.textureId,
          uv: [cu0, cv0, cu1, cv1],
          width: request.imageWidth * cUspan,
          height: request.imageHeight * cVspan,
          materialId: request.materialId,
          seed: Math.floor(rng() * 0xffffffff),
          rowIndex: brBottom,
          releaseThreshold: threshold,
          visualCount: chips.length,
          microChips: chips,
        });
      }
    }

    return {
      jobId: request.jobId,
      cutMode: 'micro',
      seed,
      stripCount: fragments.length,
      rigidBodyCount: fragments.length,
      visualFragmentCount: totalChips,
      fragments,
    };
  }
}
