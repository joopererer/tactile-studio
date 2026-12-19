import type { JobErrorCode, JobMode, JobState } from './types';

export class JobStateError extends Error {
  readonly code: JobErrorCode;

  constructor(code: JobErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'JobStateError';
    this.code = code;
  }
}

const TERMINAL_STATES: ReadonlySet<JobState> = new Set([
  'completed',
  'cancelled',
  'failed',
  'unknown',
]);

const CANCELLABLE_STATES: ReadonlySet<JobState> = new Set([
  'queued',
  'feeding',
  'shredding',
  'pending_undo',
]);

export function isTerminalJobState(state: JobState): boolean {
  return TERMINAL_STATES.has(state);
}

export function isCancellableJobState(state: JobState): boolean {
  return CANCELLABLE_STATES.has(state);
}

/**
 * Validates state transitions per DEVELOPMENT.md §9:
 * - simulation: queued -> feeding -> shredding -> completed
 * - trash:      queued -> feeding -> shredding -> pending_undo -> committing -> completed
 * - queued/feeding/shredding/pending_undo can cancel -> cancelled
 * - committing CANNOT cancel
 * - any non-terminal state can enter failed or unknown
 * - terminal states never transition
 */
export function canTransitionJobState(
  from: JobState,
  to: JobState,
  mode: JobMode,
): boolean {
  if (isTerminalJobState(from)) {
    return false;
  }

  if (to === 'failed' || to === 'unknown') {
    return true;
  }

  if (to === 'cancelled') {
    return isCancellableJobState(from);
  }

  switch (from) {
    case 'queued':
      return to === 'feeding';
    case 'feeding':
      return to === 'shredding';
    case 'shredding':
      return mode === 'simulation' ? to === 'completed' : to === 'pending_undo';
    case 'pending_undo':
      return mode === 'trash' && to === 'committing';
    case 'committing':
      return mode === 'trash' && to === 'completed';
    default:
      return false;
  }
}

export function assertTransitionJobState(
  from: JobState,
  to: JobState,
  mode: JobMode,
): JobState {
  if (!canTransitionJobState(from, to, mode)) {
    throw new JobStateError(
      'INVALID_STATE_TRANSITION',
      `Cannot transition job from "${from}" to "${to}" in mode "${mode}"`,
    );
  }
  return to;
}

/**
 * Sample images are strictly forbidden from ever entering trash mode.
 */
export function resolveSafeJobMode(requestedMode: JobMode, isSample: boolean): JobMode {
  if (isSample) {
    return 'simulation';
  }
  return requestedMode;
}
