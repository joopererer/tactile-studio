export interface DragFeedThresholds {
  /** Downward distance in CSS px required to latch/engage paper feed */
  engagePx: number;
  /** Lower hysteresis threshold in CSS px to disengage once latched */
  disengagePx: number;
  /** Maximum visual pull distance in CSS px */
  maxOffsetPx: number;
}

export const DEFAULT_DRAG_FEED_THRESHOLDS: DragFeedThresholds = {
  engagePx: 38,
  disengagePx: 24,
  maxOffsetPx: 76,
};

export interface DragFeedState {
  activePointerId: number | null;
  startX: number;
  startY: number;
  offsetY: number;
  latched: boolean;
}

export function createIdleDragFeedState(): DragFeedState {
  return {
    activePointerId: null,
    startX: 0,
    startY: 0,
    offsetY: 0,
    latched: false,
  };
}

export function beginDragFeed(
  pointerId: number,
  clientX: number,
  clientY: number,
): DragFeedState {
  return {
    activePointerId: pointerId,
    startX: clientX,
    startY: clientY,
    offsetY: 0,
    latched: false,
  };
}

/**
 * Updates downward drag-to-feed state with hysteresis so small jitters near
 * the threshold do not flicker between ready and latched states.
 */
export function updateDragFeed(
  state: DragFeedState,
  pointerId: number,
  clientX: number,
  clientY: number,
  thresholds: DragFeedThresholds = DEFAULT_DRAG_FEED_THRESHOLDS,
): DragFeedState {
  if (state.activePointerId !== pointerId) return state;

  const dx = clientX - state.startX;
  const dy = clientY - state.startY;

  // If user is clearly dragging horizontally before latching, ignore
  if (!state.latched && Math.abs(dx) > Math.max(24, Math.abs(dy) * 1.4)) {
    return {
      ...state,
      offsetY: 0,
      latched: false,
    };
  }

  const clampedY = Math.max(0, Math.min(thresholds.maxOffsetPx, dy));
  const nextLatched = state.latched
    ? clampedY >= thresholds.disengagePx
    : clampedY >= thresholds.engagePx;

  return {
    ...state,
    offsetY: clampedY,
    latched: nextLatched,
  };
}

export function finishDragFeed(
  state: DragFeedState,
  pointerId: number,
): { nextState: DragFeedState; shouldTriggerFeed: boolean } {
  if (state.activePointerId !== pointerId) {
    return { nextState: state, shouldTriggerFeed: false };
  }
  return {
    nextState: createIdleDragFeedState(),
    shouldTriggerFeed: state.latched,
  };
}
