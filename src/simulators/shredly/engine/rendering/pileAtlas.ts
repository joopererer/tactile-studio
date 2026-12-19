import type { MaterialId } from '../../domain/types';
import { BIN_CAPACITY_THRESHOLDS, BIN_RESOURCE_LIMITS, type FragmentGeometrySample } from '../physics/binCapacity';
import type { WorldBounds } from '../physics/physicsWorld';
import type { Fragment, MicroChipOffset } from '../types';
import type { ActiveTextureSource } from './shredderRenderer';

export const PILE_ATLAS_SIZE = 1024;
export const PILE_ATLAS_GRID = 5; // 5x5 = 25 tile slots
export const PILE_ATLAS_MAX_SLOTS = PILE_ATLAS_GRID * PILE_ATLAS_GRID;
export const PILE_ATLAS_TILE_SIZE = 204; // 5 * 204 = 1020 <= 1024
export const PILE_ATLAS_BYTE_BUDGET = PILE_ATLAS_SIZE * PILE_ATLAS_SIZE * 4; // 4 MiB fixed when allocated

export interface ArchivedPieceRecord {
  fragmentId: string;
  jobId: string;
  slotIndex: number;
  xNorm: number;
  yFromBottomNorm: number;
  widthNorm: number;
  heightNorm: number;
  angle: number;
  flipAngle: number;
  curlAmp: number;
  residualCurl: number;
  phase: number;
  materialId: MaterialId;
  uv: [number, number, number, number];
  visualCount: number;
  microChips?: readonly MicroChipOffset[];
}

interface AtlasSlotMeta {
  slotIndex: number;
  jobId: string;
  srcWidth: number;
  srcHeight: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function normalizeHorizontalTargetAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  let wrapped = ((angle % twoPi) + twoPi) % twoPi;
  if (wrapped > Math.PI) wrapped -= twoPi;
  const targets = [-Math.PI * 0.5, Math.PI * 0.5];
  let best = targets[0] ?? Math.PI * 0.5;
  let bestDist = Infinity;
  for (const t of targets) {
    const d = Math.abs(wrapped - t);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return best;
}

/**
 * Bounded offscreen texture atlas + archived fragment store for settled historical paper piles.
 * - Atlas size fixed at 1024x1024 (4 MiB max, lazily allocated)
 * - Caps archived fragment metadata at 1800 records (< ~180 KB)
 * - Collapses oldest jobs onto a real-textured deepFloorCanvas if > 25 jobs accumulate
 * - Supports Shake & Compact spatial rearrangement without shrinking or deleting textures
 */
export class PileAtlasCache {
  private atlasCanvas: HTMLCanvasElement | null = null;
  private atlasCtx: CanvasRenderingContext2D | null = null;
  private deepFloorCanvas: HTMLCanvasElement | null = null;
  private deepFloorCtx: CanvasRenderingContext2D | null = null;
  private deepFloorWidth = 0;
  private deepFloorHeight = 0;
  private deepFloorCols: number[] = new Array<number>(
    BIN_CAPACITY_THRESHOLDS.columnCount,
  ).fill(0);
  private deepFloorVisualCount = 0;
  private deepFloorPieceCount = 0;

  private readonly slots = new Map<number, AtlasSlotMeta>();
  private readonly jobToSlot = new Map<string, number>();
  private readonly archivedJobOrder: string[] = [];
  private readonly pieces: ArchivedPieceRecord[] = [];

  get archivedJobCount(): number {
    return this.archivedJobOrder.length;
  }

  get archivedPieceCount(): number {
    return this.pieces.length + this.deepFloorPieceCount;
  }

  get archivedVisualCount(): number {
    let count = this.deepFloorVisualCount;
    for (const p of this.pieces) {
      count += p.visualCount;
    }
    return count;
  }

  get hasDeepFloor(): boolean {
    return this.deepFloorPieceCount > 0;
  }

  getMemoryStats(): {
    pileAtlasBytes: number;
    deepFloorBytes: number;
    archiveMetaBytes: number;
  } {
    const pileAtlasBytes = this.atlasCanvas ? PILE_ATLAS_BYTE_BUDGET : 0;
    const deepFloorBytes = this.deepFloorCanvas
      ? this.deepFloorWidth * this.deepFloorHeight * 4
      : 0;
    const archiveMetaBytes = this.pieces.length * 96;
    return {
      pileAtlasBytes,
      deepFloorBytes,
      archiveMetaBytes,
    };
  }

  getAtlasTileSource(): {
    canvas: HTMLCanvasElement | null;
    getTileRect: (slotIndex: number) => {
      sx: number;
      sy: number;
      sw: number;
      sh: number;
    } | null;
  } {
    return {
      canvas: this.atlasCanvas,
      getTileRect: (slotIndex: number) => {
        if (!this.slots.has(slotIndex)) return null;
        const col = slotIndex % PILE_ATLAS_GRID;
        const row = Math.floor(slotIndex / PILE_ATLAS_GRID);
        return {
          sx: col * PILE_ATLAS_TILE_SIZE,
          sy: row * PILE_ATLAS_TILE_SIZE,
          sw: PILE_ATLAS_TILE_SIZE,
          sh: PILE_ATLAS_TILE_SIZE,
        };
      },
    };
  }

  getPieces(): readonly ArchivedPieceRecord[] {
    return this.pieces;
  }

  getDeepFloorCanvas(): HTMLCanvasElement | null {
    return this.deepFloorCanvas;
  }

  getDeepFloorColumns(): readonly number[] {
    return this.deepFloorCols;
  }

  canArchiveWithoutOverflow(): boolean {
    return (
      this.pieces.length < BIN_RESOURCE_LIMITS.maxArchivedFragments ||
      this.archivedJobOrder.length > 1
    );
  }

  archiveJob(params: {
    jobId: string;
    texture: ActiveTextureSource | null;
    fragments: readonly {
      fragmentId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      angle: number;
      flipAngle: number;
      curlAmp: number;
      residualCurl: number;
      phase: number;
      fragment: Fragment;
    }[];
    bounds: WorldBounds;
    paintPieceOnDeepFloor?: (
      ctx: CanvasRenderingContext2D,
      piece: ArchivedPieceRecord,
      bounds: WorldBounds,
    ) => void;
  }): boolean {
    const { jobId, texture, fragments, bounds, paintPieceOnDeepFloor } = params;
    if (fragments.length === 0) return false;
    if (this.jobToSlot.has(jobId)) return true;

    while (
      this.slots.size >= PILE_ATLAS_MAX_SLOTS ||
      this.pieces.length + fragments.length > BIN_RESOURCE_LIMITS.maxArchivedFragments
    ) {
      const oldestId = this.archivedJobOrder[0];
      if (!oldestId) break;
      this.collapseOldestJobIntoDeepFloor(bounds, paintPieceOnDeepFloor);
    }

    let freeSlot = -1;
    for (let s = 0; s < PILE_ATLAS_MAX_SLOTS; s += 1) {
      if (!this.slots.has(s)) {
        freeSlot = s;
        break;
      }
    }
    if (freeSlot < 0) return false;

    if (typeof document !== 'undefined') {
      if (!this.atlasCanvas) {
        this.atlasCanvas = document.createElement('canvas');
        this.atlasCanvas.width = PILE_ATLAS_SIZE;
        this.atlasCanvas.height = PILE_ATLAS_SIZE;
        this.atlasCtx = this.atlasCanvas.getContext('2d');
      }
      if (this.atlasCtx) {
        const col = freeSlot % PILE_ATLAS_GRID;
        const row = Math.floor(freeSlot / PILE_ATLAS_GRID);
        const dx = col * PILE_ATLAS_TILE_SIZE;
        const dy = row * PILE_ATLAS_TILE_SIZE;
        this.atlasCtx.clearRect(dx, dy, PILE_ATLAS_TILE_SIZE, PILE_ATLAS_TILE_SIZE);
        if (texture) {
          this.atlasCtx.drawImage(
            texture.source,
            0,
            0,
            texture.width,
            texture.height,
            dx,
            dy,
            PILE_ATLAS_TILE_SIZE,
            PILE_ATLAS_TILE_SIZE,
          );
        }
      }
    }

    this.slots.set(freeSlot, {
      slotIndex: freeSlot,
      jobId,
      srcWidth: texture?.width ?? PILE_ATLAS_TILE_SIZE,
      srcHeight: texture?.height ?? PILE_ATLAS_TILE_SIZE,
    });
    this.jobToSlot.set(jobId, freeSlot);
    this.archivedJobOrder.push(jobId);

    const spanX = Math.max(1, bounds.binRightX - bounds.binLeftX);
    const spanY = Math.max(1, bounds.binBottomY - bounds.binTopY);

    for (const item of fragments) {
      this.pieces.push({
        fragmentId: item.fragmentId,
        jobId,
        slotIndex: freeSlot,
        xNorm: clamp((item.x - bounds.binLeftX) / spanX, 0.02, 0.98),
        yFromBottomNorm: clamp((bounds.binBottomY - item.y) / spanY, 0.015, 0.98),
        widthNorm: Math.max(0.004, item.width / spanX),
        heightNorm: Math.max(0.012, item.height / spanY),
        angle: item.angle,
        flipAngle: item.flipAngle,
        curlAmp: item.curlAmp,
        residualCurl: item.residualCurl,
        phase: item.phase,
        materialId: item.fragment.materialId,
        uv: item.fragment.uv,
        visualCount: item.fragment.visualCount ?? 1,
        ...(item.fragment.microChips ? { microChips: item.fragment.microChips } : {}),
      });
    }

    return true;
  }

  private collapseOldestJobIntoDeepFloor(
    bounds: WorldBounds,
    paintPieceOnDeepFloor?: (
      ctx: CanvasRenderingContext2D,
      piece: ArchivedPieceRecord,
      bounds: WorldBounds,
    ) => void,
  ): void {
    const oldestJobId = this.archivedJobOrder.shift();
    if (!oldestJobId) return;

    const slot = this.jobToSlot.get(oldestJobId);
    const jobPieces: ArchivedPieceRecord[] = [];
    for (let i = this.pieces.length - 1; i >= 0; i -= 1) {
      const p = this.pieces[i];
      if (p && p.jobId === oldestJobId) {
        jobPieces.push(p);
        this.pieces.splice(i, 1);
      }
    }
    jobPieces.reverse();

    const cols = BIN_CAPACITY_THRESHOLDS.columnCount;

    if (typeof document !== 'undefined' && jobPieces.length > 0 && paintPieceOnDeepFloor) {
      const targetW = Math.max(64, Math.round(bounds.width));
      const targetH = Math.max(64, Math.round(bounds.height));
      if (!this.deepFloorCanvas) {
        this.deepFloorCanvas = document.createElement('canvas');
        this.deepFloorCanvas.width = targetW;
        this.deepFloorCanvas.height = targetH;
        this.deepFloorCtx = this.deepFloorCanvas.getContext('2d');
        this.deepFloorWidth = targetW;
        this.deepFloorHeight = targetH;
      }
      if (this.deepFloorCtx) {
        for (const p of jobPieces) {
          paintPieceOnDeepFloor(this.deepFloorCtx, p, bounds);
        }
      }
    }

    for (const p of jobPieces) {
      this.deepFloorVisualCount += p.visualCount;
      this.deepFloorPieceCount += 1;
      const absCos = Math.abs(Math.cos(p.angle));
      const absSin = Math.abs(Math.sin(p.angle));
      const halfSpanX = (p.widthNorm * absCos + p.heightNorm * absSin) * 0.48;
      const halfSpanY = (p.widthNorm * absSin + p.heightNorm * absCos) * 0.45;
      const topNorm = clamp(p.yFromBottomNorm + halfSpanY, 0, 1);
      const cStart = clamp(Math.floor((p.xNorm - halfSpanX) * cols), 0, cols - 1);
      const cEnd = clamp(Math.floor((p.xNorm + halfSpanX) * cols), 0, cols - 1);
      for (let c = cStart; c <= cEnd; c += 1) {
        if (topNorm > (this.deepFloorCols[c] ?? 0)) {
          this.deepFloorCols[c] = topNorm;
        }
      }
    }

    if (slot !== undefined) {
      this.slots.delete(slot);
      this.jobToSlot.delete(oldestJobId);
      if (this.atlasCtx) {
        const col = slot % PILE_ATLAS_GRID;
        const row = Math.floor(slot / PILE_ATLAS_GRID);
        this.atlasCtx.clearRect(
          col * PILE_ATLAS_TILE_SIZE,
          row * PILE_ATLAS_TILE_SIZE,
          PILE_ATLAS_TILE_SIZE,
          PILE_ATLAS_TILE_SIZE,
        );
      }
    }
  }

  getGeometrySamples(bounds: WorldBounds): FragmentGeometrySample[] {
    const spanX = Math.max(1, bounds.binRightX - bounds.binLeftX);
    const spanY = Math.max(1, bounds.binBottomY - bounds.binTopY);
    const result: FragmentGeometrySample[] = [];

    for (const p of this.pieces) {
      result.push({
        x: bounds.binLeftX + p.xNorm * spanX,
        y: bounds.binBottomY - p.yFromBottomNorm * spanY,
        width: p.widthNorm * spanX,
        height: p.heightNorm * spanY,
        angle: p.angle,
        isSleeping: true,
        fragment: {
          id: p.fragmentId,
          textureId: p.jobId,
          uv: p.uv,
          width: p.widthNorm * spanX,
          height: p.heightNorm * spanY,
          materialId: p.materialId,
          seed: 0,
          visualCount: p.visualCount,
          ...(p.microChips ? { microChips: p.microChips } : {}),
        },
      });
    }

    // Include synthetic floor footprint proxy samples for collapsed deep-floor strata
    if (this.deepFloorPieceCount > 0) {
      const cols = BIN_CAPACITY_THRESHOLDS.columnCount;
      const colW = spanX / cols;
      for (let c = 0; c < cols; c += 1) {
        const hNorm = this.deepFloorCols[c] ?? 0;
        if (hNorm <= 0.005) continue;
        const hPx = hNorm * spanY;
        result.push({
          x: bounds.binLeftX + (c + 0.5) * colW,
          y: bounds.binBottomY - hPx * 0.5,
          width: colW,
          height: hPx,
          angle: 0,
          isSleeping: true,
          fragment: {
            id: `deepfloor:col:${String(c)}`,
            textureId: 'deepfloor',
            uv: [0, 0, 1, 1],
            width: colW,
            height: hPx,
            materialId: 'plain_paper',
            seed: c,
            visualCount: 0,
          },
        });
      }
    }

    return result;
  }

  /**
   * Shakes archived pieces gently: flattens steep upright sticks, shifts pieces slightly
   * sideways into lower air gaps, and reduces loose fluff without losing paper or textures.
   */
  applyShake(intensityNorm: number, rng: () => number): void {
    const settleFactor = clamp(0.03 + 0.05 * intensityNorm, 0.01, 0.09);
    for (const p of this.pieces) {
      const isTall = p.heightNorm > p.widthNorm * 1.8;
      if (isTall && Math.abs(Math.cos(p.angle)) > 0.25) {
        const target = normalizeHorizontalTargetAngle(p.angle);
        p.angle += (target - p.angle) * (0.28 + 0.22 * intensityNorm);
      } else {
        p.angle += (rng() - 0.5) * 0.08 * intensityNorm;
      }
      const xShift = (rng() - 0.5) * 0.018 * intensityNorm;
      p.xNorm = clamp(p.xNorm + xShift, 0.03, 0.97);
      p.yFromBottomNorm = clamp(
        p.yFromBottomNorm * (1 - settleFactor),
        0.02,
        0.96,
      );
      p.residualCurl = Math.max(0.4, p.residualCurl * 0.97);
    }

    for (let c = 0; c < this.deepFloorCols.length; c += 1) {
      const h = this.deepFloorCols[c] ?? 0;
      if (h > 0.01) {
        this.deepFloorCols[c] = clamp(h * (1 - settleFactor * 0.6), 0.01, 0.95);
      }
    }
  }

  /**
   * Compacts archived strips under descending mechanical platen without scaling textures:
   * closes vertical air voids, flattens steep strip tilt toward horizontal, and flattens curl.
   */
  applyCompactStep(platenHeightFromFloorNorm: number, stepFraction: number): void {
    const flattenRate = clamp(stepFraction, 0.05, 0.65);
    const maxAllowedCenterNorm = clamp(platenHeightFromFloorNorm - 0.025, 0.04, 0.95);

    for (const p of this.pieces) {
      const isTall = p.heightNorm > p.widthNorm * 1.8;
      const targetAngle = normalizeHorizontalTargetAngle(p.angle);
      p.angle += (targetAngle - p.angle) * (isTall ? flattenRate * 0.72 : flattenRate * 0.35);

      const compressedY = p.yFromBottomNorm * (1 - flattenRate * 0.28);
      if (compressedY > maxAllowedCenterNorm) {
        p.yFromBottomNorm = clamp(
          compressedY - (compressedY - maxAllowedCenterNorm) * 0.68,
          0.02,
          0.95,
        );
      } else {
        p.yFromBottomNorm = clamp(compressedY, 0.02, 0.95);
      }
      p.residualCurl = Math.max(0.35, p.residualCurl * (1 - flattenRate * 0.22));
    }

    for (let c = 0; c < this.deepFloorCols.length; c += 1) {
      const h = this.deepFloorCols[c] ?? 0;
      if (h > 0.01) {
        const next = Math.min(maxAllowedCenterNorm, h * (1 - flattenRate * 0.22));
        this.deepFloorCols[c] = clamp(next, 0.01, 0.95);
      }
    }
  }

  clear(): void {
    this.slots.clear();
    this.jobToSlot.clear();
    this.archivedJobOrder.length = 0;
    this.pieces.length = 0;
    this.deepFloorCols.fill(0);
    this.deepFloorVisualCount = 0;
    this.deepFloorPieceCount = 0;
    // Release backing pixel buffers on clear() so Empty Bin immediately frees atlas/deep-floor RAM;
    // archiveJob() and collapseOldestJobIntoDeepFloor() lazily re-allocate when needed.
    if (this.atlasCanvas) {
      this.atlasCanvas.width = 0;
      this.atlasCanvas.height = 0;
      this.atlasCtx = null;
      this.atlasCanvas = null;
    }
    if (this.deepFloorCanvas) {
      this.deepFloorCanvas.width = 0;
      this.deepFloorCanvas.height = 0;
      this.deepFloorCtx = null;
      this.deepFloorCanvas = null;
      this.deepFloorWidth = 0;
      this.deepFloorHeight = 0;
    }
  }

  dispose(): void {
    this.clear();
    this.atlasCtx = null;
    this.atlasCanvas = null;
    this.deepFloorCtx = null;
    this.deepFloorCanvas = null;
    this.deepFloorWidth = 0;
    this.deepFloorHeight = 0;
  }
}
