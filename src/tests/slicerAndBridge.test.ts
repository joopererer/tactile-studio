import { describe, expect, it, vi } from 'vitest';
import {
  computeEmergingStripUv,
  DeterministicStripSlicer,
  hashStringToSeed,
} from '../simulators/shredly/engine/geometry/slicer';
import { BrowserSimulationBridge } from '../simulators/shredly/platform/browserSimulationBridge';
import { MINIMAL_VALID_PNG_BYTES } from '../simulators/shredly/assets/syntheticSamples';

describe('DeterministicStripSlicer & UV emergence', () => {
  it('partitions [0, 1] UV range contiguously without gaps or overlap and is reproducible by seed', () => {
    const slicer = new DeterministicStripSlicer();
    const planA = slicer.createPlan({
      jobId: 'job-1',
      textureId: 'tex-1',
      imageWidth: 800,
      imageHeight: 600,
      materialId: 'plain_paper',
      stripCount: 24,
      seed: 123456,
    });
    const planB = slicer.createPlan({
      jobId: 'job-1',
      textureId: 'tex-1',
      imageWidth: 800,
      imageHeight: 600,
      materialId: 'plain_paper',
      stripCount: 24,
      seed: 123456,
    });

    expect(planA.fragments).toHaveLength(24);
    expect(planA).toEqual(planB);

    let cursor = 0;
    let totalWidth = 0;
    for (const frag of planA.fragments) {
      expect(frag.uv[0]).toBeCloseTo(cursor, 10);
      expect(frag.uv[2]).toBeGreaterThan(frag.uv[0]);
      cursor = frag.uv[2];
      totalWidth += frag.width;
    }
    expect(cursor).toBeCloseTo(1, 10);
    expect(totalWidth).toBeCloseTo(800, 6);
  });

  it('keeps strip counts within 18–30 across extreme aspect ratios and preserves UV coverage', () => {
    const slicer = new DeterministicStripSlicer();
    for (const [w, h] of [
      [1400, 180],
      [180, 1400],
      [64, 64],
    ] as const) {
      const plan = slicer.createPlan({
        jobId: `aspect-${String(w)}x${String(h)}`,
        textureId: 'tex',
        imageWidth: w,
        imageHeight: h,
        materialId: 'plain_paper',
      });
      expect(plan.stripCount).toBeGreaterThanOrEqual(18);
      expect(plan.stripCount).toBeLessThanOrEqual(30);
      expect(plan.fragments[0]?.uv[0]).toBe(0);
      expect(plan.fragments[plan.fragments.length - 1]?.uv[2]).toBe(1);
    }

    expect(hashStringToSeed('abc')).toBe(hashStringToSeed('abc'));
    expect(hashStringToSeed('abc')).not.toBe(hashStringToSeed('abd'));
  });

  it('computes monotonic bottom-first strip emergence after throat delay', () => {
    expect(computeEmergingStripUv(0.05, 0.1).emergingRatio).toBe(0);
    const mid = computeEmergingStripUv(0.55, 0.1);
    expect(mid.emergingRatio).toBeCloseTo(0.5, 5);
    expect(mid.vTop).toBeCloseTo(0.5, 5);
    expect(mid.vBottom).toBe(1);

    const end = computeEmergingStripUv(1, 0.1);
    expect(end.emergingRatio).toBe(1);
    expect(end.vTop).toBe(0);
    expect(end.vBottom).toBe(1);
  });
});

describe('BrowserSimulationBridge', () => {
  it('refuses trash mode, loads synthetic samples in simulation mode, and revokes Blob URLs on cancel/complete/dispose', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
    const bridge = new BrowserSimulationBridge();

    const caps = await bridge.getCapabilities();
    expect(caps.trashModeSupported).toBe(false);
    expect(caps.platform).toBe('browser');

    const fakeFile = new File([MINIMAL_VALID_PNG_BYTES], 'test.png', {
      type: 'image/png',
    });
    const rejectedResult = await bridge.importFiles([fakeFile], 'trash');
    expect(rejectedResult.accepted).toHaveLength(0);
    expect(rejectedResult.rejected[0]?.errorCode).toBe('TRASH_NOT_AVAILABLE');

    const sampleJob = await bridge.importSample({
      name: 'sample.png',
      blob: new Blob([MINIMAL_VALID_PNG_BYTES], { type: 'image/png' }),
      width: 1,
      height: 1,
    });

    expect(sampleJob.mode).toBe('simulation');
    expect(sampleJob.isSample).toBe(true);
    expect(sampleJob.previewUrl).toBeTruthy();

    const cancelled = await bridge.cancelJob(sampleJob.id);
    expect(cancelled?.state).toBe('cancelled');
    expect(cancelled?.previewUrl).toBeUndefined();
    expect(revokeSpy).toHaveBeenCalled();

    const secondJob = await bridge.importSample({
      name: 'sample2.png',
      blob: new Blob([MINIMAL_VALID_PNG_BYTES], { type: 'image/png' }),
      width: 1,
      height: 1,
    });
    await bridge.transitionJobState(secondJob.id, 'feeding');
    await bridge.transitionJobState(secondJob.id, 'shredding');
    const done = await bridge.transitionJobState(secondJob.id, 'completed');
    expect(done?.state).toBe('completed');
    expect(done?.previewUrl).toBeUndefined();

    bridge.dispose();
    revokeSpy.mockRestore();
  });
});
