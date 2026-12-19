import { describe, expect, it } from 'vitest';
import {
  assertTransitionJobState,
  canTransitionJobState,
  JobStateError,
  resolveSafeJobMode,
} from '../simulators/shredly/domain/jobStateMachine';

describe('jobStateMachine', () => {
  it('follows simulation lifecycle directly from shredding to completed without pending_undo', () => {
    expect(canTransitionJobState('queued', 'feeding', 'simulation')).toBe(true);
    expect(canTransitionJobState('feeding', 'shredding', 'simulation')).toBe(true);
    expect(canTransitionJobState('shredding', 'completed', 'simulation')).toBe(true);
    expect(canTransitionJobState('shredding', 'pending_undo', 'simulation')).toBe(false);
    expect(canTransitionJobState('pending_undo', 'committing', 'simulation')).toBe(false);
  });

  it('supports trash mode undo window and locks cancellation once committing begins', () => {
    expect(canTransitionJobState('shredding', 'pending_undo', 'trash')).toBe(true);
    expect(canTransitionJobState('pending_undo', 'cancelled', 'trash')).toBe(true);
    expect(canTransitionJobState('pending_undo', 'committing', 'trash')).toBe(true);
    expect(canTransitionJobState('committing', 'cancelled', 'trash')).toBe(false);
    expect(canTransitionJobState('committing', 'completed', 'trash')).toBe(true);
  });

  it('forbids transitions out of terminal states', () => {
    for (const terminal of ['completed', 'cancelled', 'failed', 'unknown'] as const) {
      expect(canTransitionJobState(terminal, 'queued', 'simulation')).toBe(false);
      expect(() =>
        assertTransitionJobState(terminal, 'feeding', 'simulation'),
      ).toThrow(JobStateError);
    }
  });

  it('forces sample images to simulation mode regardless of requested mode', () => {
    expect(resolveSafeJobMode('trash', true)).toBe('simulation');
    expect(resolveSafeJobMode('simulation', true)).toBe('simulation');
    expect(resolveSafeJobMode('trash', false)).toBe('trash');
  });
});
