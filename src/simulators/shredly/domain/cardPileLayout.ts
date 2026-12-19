import { createSeededRng, hashStringToSeed } from '../engine/geometry/slicer';

export interface CardPilePose {
  /** Normalized center X within .dropzone-stage [0..1] */
  cxNorm: number;
  /** Normalized center Y within .dropzone-stage [0..1] */
  cyNorm: number;
  /** Card box width normalized to stage width [0..1] */
  widthNorm: number;
  /** Card box height normalized to stage height [0..1] */
  heightNorm: number;
  /** Deterministic rotation in degrees [-8, +8] */
  angleDeg: number;
  /** Stacking layer index (highest for front/next card) */
  zIndex: number;
  scale: number;
}

export const MAX_VISIBLE_PILE_CARDS = 6;

/**
 * Computes a deterministic, semi-fan scattered photo stack pose for a card at `stackIndex`
 * (0 = front card next to extract). Seeded purely by `jobId` so re-renders, appends,
 * and window resizes never cause cards to jump randomly.
 *
 * Strictly preserves the image's exact original aspect ratio across ALL image shapes:
 * portrait, landscape, square, wide panorama, and ultra-tall screenshots.
 */
export function computeCardPilePose(
  jobId: string,
  stackIndex: number,
  visibleCount: number,
  imageWidth: number,
  imageHeight: number,
  stageAspect = 1.6,
  compact = false,
): CardPilePose {
  const safeCount = Math.max(1, Math.min(MAX_VISIBLE_PILE_CARDS, visibleCount));
  const safeStageAspect = Math.max(0.4, stageAspect);
  const seed = hashStringToSeed(jobId);
  const rng = createSeededRng(seed);
  const rJitterX = rng() * 2 - 1;
  const rJitterY = rng() * 2 - 1;
  const rAngle = rng() * 2 - 1;

  // Exact original aspect ratio — never clamped independently!
  const imgAspect =
    imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : 1;
  const maxCardW = compact ? 0.44 : 0.42;
  const maxCardH = compact ? 0.64 : 0.68;

  // Fit uniformly inside (maxCardW x maxCardH) while preserving exact imgAspect:
  // (widthNorm * stageW) / (heightNorm * stageH) === (widthNorm * safeStageAspect) / heightNorm === imgAspect
  let widthNorm = maxCardW;
  let heightNorm = (widthNorm * safeStageAspect) / imgAspect;
  if (heightNorm > maxCardH) {
    heightNorm = maxCardH;
    widthNorm = (heightNorm * imgAspect) / safeStageAspect;
  }

  // Only enforce a uniform minimum visual footprint by scaling BOTH axes together
  const minW = compact ? 0.08 : 0.07;
  const minH = compact ? 0.14 : 0.14;
  if (widthNorm < minW && heightNorm < minH) {
    const boost = Math.min(minW / Math.max(0.001, widthNorm), maxCardH / Math.max(0.001, heightNorm));
    widthNorm *= boost;
    heightNorm *= boost;
  }

  if (stackIndex === 0) {
    // Lead card sits front-center slightly lower toward the extraction feed mouth
    return {
      cxNorm: 0.5 + rJitterX * 0.014,
      cyNorm: 0.52 + rJitterY * 0.012,
      widthNorm,
      heightNorm,
      angleDeg: Number((rAngle * 2.4).toFixed(2)),
      zIndex: 20,
      scale: 1,
    };
  }

  // Remaining cards fan in an organic desk arc behind the lead card
  const fanSpan = compact ? 0.21 : 0.28;
  const centeredSlot =
    safeCount <= 2
      ? stackIndex % 2 === 1
        ? -0.75
        : 0.75
      : ((stackIndex - 1) / Math.max(1, safeCount - 2)) * 2 - 1;

  const angleBias = centeredSlot * 5.6 + rAngle * 2.4;
  const clampedAngle = Math.max(-8, Math.min(8, angleBias));

  const cxNorm = 0.5 + centeredSlot * fanSpan + rJitterX * 0.022;
  const cyNorm =
    0.43 - Math.abs(centeredSlot) * 0.032 + stackIndex * 0.012 + rJitterY * 0.016;

  return {
    cxNorm: Math.max(0.16, Math.min(0.84, cxNorm)),
    cyNorm: Math.max(0.24, Math.min(0.66, cyNorm)),
    widthNorm,
    heightNorm,
    angleDeg: Number(clampedAngle.toFixed(2)),
    zIndex: Math.max(1, 20 - stackIndex * 2),
    scale: Math.max(0.89, 0.985 - stackIndex * 0.016),
  };
}
