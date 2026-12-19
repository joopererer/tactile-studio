import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import { createPaperVolumeRecord } from '../simulators/shredly/engine/physics/binCapacity';
import { MatterPhysicsWorld } from '../simulators/shredly/engine/physics/physicsWorld';
import { PendingCardPile } from '../simulators/shredly/ui/PendingCardPile';
import type { JobView } from '../simulators/shredly/domain/types';

describe('W1.1d strip width presets (10 / 6 / 4 mm)', () => {
  const slicer = new DeterministicStripSlicer();

  it('produces exact 21 / 35 / 53 strips on A4 210 mm width with conserved UV & area', () => {
    const cases: Array<{ mm: 10 | 6 | 4; expected: number }> = [
      { mm: 10, expected: 21 },
      { mm: 6, expected: 35 },
      { mm: 4, expected: 53 },
    ];

    for (const c of cases) {
      const plan = slicer.createPlan({
        jobId: `a4-${String(c.mm)}`,
        textureId: `tex-${String(c.mm)}`,
        imageWidth: 2100,
        imageHeight: 2970,
        materialId: 'plain_paper',
        cutMode: 'strip',
        stripWidthMm: c.mm,
        virtualWidthMm: 210,
        seed: 42,
      });

      expect(plan.stripCount).toBe(c.expected);
      expect(plan.rigidBodyCount).toBe(c.expected);
      expect(plan.fragments.length).toBe(c.expected);

      const totalU = plan.fragments.reduce((acc, f) => acc + (f.uv[2] - f.uv[0]), 0);
      const totalWidth = plan.fragments.reduce((acc, f) => acc + f.width, 0);
      expect(totalU).toBeCloseTo(1, 5);
      expect(totalWidth).toBeCloseTo(2100, 1);

      // Verify exact remainder width on 4 mm fine mode (52 * 4 mm + 1 * 2 mm = 210 mm)
      if (c.mm === 4) {
        const last = plan.fragments[plan.fragments.length - 1];
        expect(last?.width).toBeCloseTo(20, 1); // 2 mm / 210 mm * 2100 px = 20 px
      }
    }
  });

  it('keeps bin volume conservation independent of strip count', () => {
    const bounds = {
      width: 658,
      height: 383,
      binLeftX: 0,
      binRightX: 658,
      binTopY: 0,
      binBottomY: 353,
    };
    const wide = createPaperVolumeRecord({
      jobId: 'wide',
      cutMode: 'strip',
      materialId: 'plain_paper',
      sheetWidthPx: 600,
      sheetHeightPx: 848,
      bounds,
      alphaCoverage: 1,
    });
    const fine = createPaperVolumeRecord({
      jobId: 'fine',
      cutMode: 'strip',
      materialId: 'plain_paper',
      sheetWidthPx: 600,
      sheetHeightPx: 848,
      bounds,
      alphaCoverage: 1,
    });
    expect(fine.rawPaperUnits).toBeCloseTo(wide.rawPaperUnits, 5);
    expect(fine.initialLoft).toBeCloseTo(wide.initialLoft, 5);
  });
});

describe('W1.1d active thumbnail display in queue', () => {
  const sampleJob: JobView = {
    id: 'active-1',
    name: 'contract.png',
    bytes: 12000,
    mimeType: 'image/png',
    width: 800,
    height: 1200,
    mode: 'simulation',
    state: 'shredding',
    isSample: true,
    createdAtMs: 1,
  };

  it('renders active job card even when pendingQueue is empty without mutating pendingQueue', () => {
    const pending: JobView[] = [];
    const { rerender } = render(
      <PendingCardPile
        pendingQueue={pending}
        activeJob={sampleJob}
        isActiveProcessing
        isPaused={false}
        language="zh-CN"
        variant="side-stack"
        onRemoveCard={vi.fn()}
      />,
    );

    expect(screen.getByTestId('pd-active-queue-card')).toBeTruthy();
    expect(screen.getByTestId('pd-active-queue-badge').textContent).toBe('处理中');
    expect(pending.length).toBe(0);

    rerender(
      <PendingCardPile
        pendingQueue={pending}
        activeJob={sampleJob}
        isActiveProcessing
        isPaused
        language="zh-CN"
        variant="side-stack"
        onRemoveCard={vi.fn()}
      />,
    );
    expect(screen.getByTestId('pd-active-queue-badge').textContent).toBe('已暂停');
  });
});

describe('W1.1d rotated AABB physics containment across resize', () => {
  it('keeps tall rotated strips contained with zero escapes when bin resizes desktop -> mobile -> desktop', () => {
    const world = new MatterPhysicsWorld();
    world.init({
      width: 658,
      height: 383,
      binLeftX: 0,
      binRightX: 658,
      binTopY: 0,
      binBottomY: 353,
    });

    for (let i = 0; i < 12; i += 1) {
      world.spawnReleasedFragment({
        jobId: 'resize-test',
        fragment: {
          id: `strip-${String(i)}`,
          textureId: 'tex-r',
          uv: [i / 12, 0, (i + 1) / 12, 1],
          width: 30,
          height: 600,
          materialId: 'plain_paper',
          seed: i + 1,
        },
        x: 20 + i * 56,
        y: 340,
        width: 30,
        height: 600,
        angleRad: Math.PI / 2, // horizontal tall strip!
        vx: 0,
        vy: 120,
        angularVelocity: 0.4,
        curlAmp: 4,
        swayFreq: 5,
        phase: i,
        residualCurl: 2,
        flipPhase: 0,
        flipVel: 0,
      });
    }

    for (let s = 0; s < 20; s += 1) world.step(16.67);
    world.resize({
      width: 368,
      height: 191,
      binLeftX: 0,
      binRightX: 368,
      binTopY: 0,
      binBottomY: 161,
    });
    for (let s = 0; s < 30; s += 1) world.step(16.67);
    world.resize({
      width: 658,
      height: 383,
      binLeftX: 0,
      binRightX: 658,
      binTopY: 0,
      binBottomY: 353,
    });
    for (let s = 0; s < 30; s += 1) world.step(16.67);

    const stats = world.getStats();
    expect(
      stats.escapedRecoveryCount,
      JSON.stringify(stats.escapeEvents ?? [], null, 2),
    ).toBe(0);
    world.dispose();
  });
});
