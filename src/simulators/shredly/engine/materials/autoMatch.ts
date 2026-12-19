import type { MaterialId } from '../../domain/types';

export interface ImageMaterialFeatures {
  transparentRatio: number;
  meanLuminance: number;
  meanSaturation: number;
  aspectRatio: number;
  edgeDensity: number;
  warmBrownScore: number;
}

const SAMPLE_GRID = 32;
let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;

/**
 * Extracts deterministic local color, alpha, and edge heuristics from an RGBA sample buffer
 * (strictly local in-memory computation; nothing is uploaded or persisted).
 */
export function extractMaterialFeaturesFromRgba(
  rgba: Uint8ClampedArray,
  sampleW: number,
  sampleH: number,
  originalWidth: number,
  originalHeight: number,
): ImageMaterialFeatures {
  const count = Math.max(1, sampleW * sampleH);
  let transparentCount = 0;
  let lumSum = 0;
  let satSum = 0;
  let warmBrownHits = 0;
  let opaqueCount = 0;

  const lums = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const off = i * 4;
    const r = (rgba[off] ?? 0) / 255;
    const g = (rgba[off + 1] ?? 0) / 255;
    const b = (rgba[off + 2] ?? 0) / 255;
    const a = (rgba[off + 3] ?? 255) / 255;

    if (a < 0.75) {
      transparentCount += 1;
    }

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lums[i] = lum;

    if (a >= 0.2) {
      opaqueCount += 1;
      lumSum += lum;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      satSum += sat;

      if (r > g && g > b && r - b >= 0.12 && lum >= 0.32 && lum <= 0.78) {
        warmBrownHits += 1;
      }
    }
  }

  let edgeAcc = 0;
  let edgeSamples = 0;
  for (let y = 0; y < sampleH - 1; y += 1) {
    for (let x = 0; x < sampleW - 1; x += 1) {
      const idx = y * sampleW + x;
      const dx = Math.abs((lums[idx + 1] ?? 0) - (lums[idx] ?? 0));
      const dy = Math.abs((lums[idx + sampleW] ?? 0) - (lums[idx] ?? 0));
      if (dx + dy > 0.16) {
        edgeAcc += 1;
      }
      edgeSamples += 1;
    }
  }

  const denom = Math.max(1, opaqueCount);
  return {
    transparentRatio: transparentCount / count,
    meanLuminance: lumSum / denom,
    meanSaturation: satSum / denom,
    aspectRatio:
      originalHeight > 0 ? originalWidth / originalHeight : 1,
    edgeDensity: edgeSamples > 0 ? edgeAcc / edgeSamples : 0,
    warmBrownScore: warmBrownHits / denom,
  };
}

/**
 * Deterministic rule-based material heuristic classifier (priority order, plain_paper fallback).
 * Artistic heuristic only—does not claim AI or physical material spectroscopy.
 */
export function classifyMaterialFromFeatures(
  features: ImageMaterialFeatures,
): MaterialId {
  // 1. Alpha transparency strongly suggests translucent film overlay / graphic
  if (features.transparentRatio >= 0.12) {
    return 'film';
  }
  // 2. Elongated receipt proportions + high-luminance low-saturation paper -> thermal receipt
  if (
    (features.aspectRatio <= 0.56 || features.aspectRatio >= 2.2) &&
    features.meanLuminance >= 0.7 &&
    features.meanSaturation <= 0.24
  ) {
    return 'thermal_paper';
  }
  // 3. Warm tan/brown kraft paper palette
  if (features.warmBrownScore >= 0.32) {
    return 'kraft_paper';
  }
  // 4. Rich color saturation or dense photographic detail -> glossy photo paper
  if (features.meanSaturation >= 0.25 || features.edgeDensity >= 0.2) {
    return 'photo_paper';
  }
  // 5. Balanced default fallback
  return 'plain_paper';
}

/**
 * Samples a downscaled 32x32 Canvas view of `source` in memory and classifies materialId.
 */
export function classifyTextureMaterial(
  source: CanvasImageSource,
  originalWidth: number,
  originalHeight: number,
): MaterialId {
  if (typeof document === 'undefined') {
    return 'plain_paper';
  }
  try {
    if (!sharedSampleCanvas) {
      sharedSampleCanvas = document.createElement('canvas');
      sharedSampleCanvas.width = SAMPLE_GRID;
      sharedSampleCanvas.height = SAMPLE_GRID;
      sharedSampleCtx = sharedSampleCanvas.getContext('2d', {
        willReadFrequently: true,
      });
    }
    const ctx = sharedSampleCtx;
    if (!ctx) return 'plain_paper';

    ctx.clearRect(0, 0, SAMPLE_GRID, SAMPLE_GRID);
    ctx.drawImage(source, 0, 0, SAMPLE_GRID, SAMPLE_GRID);
    const data = ctx.getImageData(0, 0, SAMPLE_GRID, SAMPLE_GRID).data;
    const features = extractMaterialFeaturesFromRgba(
      data,
      SAMPLE_GRID,
      SAMPLE_GRID,
      originalWidth,
      originalHeight,
    );
    return classifyMaterialFromFeatures(features);
  } catch {
    return 'plain_paper';
  }
}
