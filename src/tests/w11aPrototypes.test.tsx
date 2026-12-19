import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPbdChain,
  deriveStripFlexParams,
  evaluateP1Centerline,
  stepP2Chain,
} from '../prototypes/w1_1a/flexiblePaperModel';
import { ContinuousVolumeKnob } from '../simulators/shredly/ui/ContinuousVolumeKnob';
import { CutModeKnobWithIcons } from '../simulators/shredly/ui/CutModeKnobWithIcons';

afterEach(() => {
  cleanup();
});

describe('W1.1a Flexible Paper Model (P1 & P2 Determinism, Material & Bounds)', () => {
  it('derives deterministic per-strip curvature and differentiates thermal vs photo paper', () => {
    const a1 = deriveStripFlexParams(12345, 'thermal_paper', 110);
    const a2 = deriveStripFlexParams(12345, 'thermal_paper', 110);
    expect(a1).toEqual(a2);

    const thermal = deriveStripFlexParams(999, 'thermal_paper', 110);
    const photo = deriveStripFlexParams(999, 'photo_paper', 110);
    expect(thermal.baseArchPx).toBeGreaterThan(photo.baseArchPx);
    expect(Math.abs(thermal.helicalTwistRad)).toBeGreaterThan(Math.abs(photo.helicalTwistRad));
  });

  it('preserves strip length without rubbery stretching and retains residual curl when sleeping in P1', () => {
    const flex = deriveStripFlexParams(20261219, 'plain_paper', 112);
    const sleeping = evaluateP1Centerline({
      stripH: 112,
      speed: 0,
      timeSec: 4.5,
      phase: 1.2,
      swayFreq: 2.5,
      flipAngle: 0.2,
      isSleeping: true,
      flex,
      segments: 10,
    });

    expect(sleeping.samples).toHaveLength(11);
    expect(sleeping.maxDeviationPx).toBeGreaterThan(3);
    expect(sleeping.maxDeviationPx).toBeLessThanOrEqual(112 * 0.26 + 0.01);

    // Total polyline arc length stays realistic (no rubber elongation > 1.25x)
    let arcLen = 0;
    for (let i = 0; i < sleeping.samples.length - 1; i += 1) {
      const p0 = sleeping.samples[i];
      const p1 = sleeping.samples[i + 1];
      if (p0 && p1) {
        arcLen += Math.hypot(p1.x - p0.x, p1.y - p0.y);
      }
    }
    expect(arcLen).toBeGreaterThan(92);
    expect(arcLen).toBeLessThan(135);
  });

  it('keeps P2 5-node PBD chain strictly inside bin walls and floor', () => {
    const bounds = {
      width: 360,
      height: 360,
      binTopY: 16,
      binBottomY: 346,
      binLeftX: 12,
      binRightX: 348,
    };
    const flex = deriveStripFlexParams(777, 'plain_paper', 100);
    const chain = createPbdChain('frag-1', 100, 5);
    const fakeSnap = {
      fragmentId: 'frag-1',
      jobId: 'job-1',
      fragment: {
        id: 'frag-1',
        textureId: 'tex-1',
        uv: [0, 0, 0.1, 1] as [number, number, number, number],
        width: 10,
        height: 100,
        materialId: 'plain_paper' as const,
        seed: 777,
      },
      x: 20,
      y: 335,
      width: 10,
      height: 100,
      angle: 0.4,
      speed: 2.5,
      isSleeping: false,
      flipAngle: 0,
      curlAmp: 4,
      swayFreq: 2.2,
      phase: 0.5,
      residualCurl: 3,
    };

    for (let step = 0; step < 30; step += 1) {
      stepP2Chain(chain, fakeSnap, bounds, flex, 1 / 60);
    }

    for (let i = 0; i < chain.nodeCount; i += 1) {
      expect(chain.xs[i]).toBeGreaterThanOrEqual(bounds.binLeftX);
      expect(chain.xs[i]).toBeLessThanOrEqual(bounds.binRightX);
      expect(chain.ys[i]).toBeGreaterThanOrEqual(bounds.binTopY);
      expect(chain.ys[i]).toBeLessThanOrEqual(bounds.binBottomY);
    }
  });
});

describe('W1.1a Continuous Volume Knob & Cut Mode Icons', () => {
  it('adjusts volume continuously via keyboard/drag and supports independent mute', () => {
    const onVol = vi.fn();
    const onMute = vi.fn();
    render(
      <ContinuousVolumeKnob
        volume={0.5}
        muted={false}
        language="zh-CN"
        onVolumeChange={onVol}
        onToggleMute={onMute}
      />,
    );

    const knob = screen.getByTestId('lab-volume-knob');
    expect(screen.getByTestId('lab-volume-value')).toHaveTextContent('50%');

    fireEvent.keyDown(knob, { key: 'ArrowUp' });
    expect(onVol).toHaveBeenCalledWith(0.55);

    fireEvent.keyDown(knob, { key: 'End' });
    expect(onVol).toHaveBeenCalledWith(1);

    fireEvent.keyDown(knob, { key: 'Home' });
    expect(onVol).toHaveBeenCalledWith(0);

    fireEvent.click(screen.getByTestId('lab-mute-btn'));
    expect(onMute).toHaveBeenCalledTimes(1);
  });

  it('renders 3 monochrome cut-mode icons and selects discrete modes', () => {
    const onChange = vi.fn();
    render(
      <CutModeKnobWithIcons
        cutMode="strip"
        disabled={false}
        language="zh-CN"
        onChange={onChange}
      />,
    );

    expect(screen.getByTestId('lab-cut-icon-strip')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('lab-cut-icon-cross'));
    expect(onChange).toHaveBeenCalledWith('cross');

    fireEvent.click(screen.getByTestId('lab-cut-icon-micro'));
    expect(onChange).toHaveBeenCalledWith('micro');
  });
});
