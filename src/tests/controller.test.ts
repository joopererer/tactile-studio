import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShredderController } from '../simulators/shredly/domain/shredderController';
import type { ActiveTextureSource } from '../simulators/shredly/engine/rendering/shredderRenderer';
import { useJobStore } from '../simulators/shredly/stores/jobStore';
import { useSettingsStore } from '../simulators/shredly/stores/settingsStore';
import { useStatsStore } from '../simulators/shredly/stores/statsStore';

function createMockTextureFactory(releasedLog: string[]) {
  let seq = 0;
  return (_url: string, w: number, h: number): Promise<ActiveTextureSource> => {
    const id = `tex-${String(++seq)}`;
    return Promise.resolve({
      source: {} as CanvasImageSource,
      width: w,
      height: h,
      release: () => {
        releasedLog.push(id);
      },
    });
  };
}

describe('ShredderController M2 physics & lifecycle', () => {
  afterEach(() => {
    useJobStore.getState().reset();
    useSettingsStore.getState().resetDefaults();
    useStatsStore.getState().resetStats();
  });

  it('keeps persistent pile across jobs, prevents bin overflow with BIN_FULL, and releases textures on emptyBin', async () => {
    const releasedTextures: string[] = [];
    // Explicit legacy 10 mm strip width matches the 20 + 20 + 20 > 44 fragment budget assertion
    useSettingsStore.getState().setStripWidthMm(10);
    const controller = new ShredderController({
      maxVisualFragments: 44, // Triggers BIN_FULL cleanly on 3rd job (20 + 20 + 20 > 44)
      loadTexture: createMockTextureFactory(releasedTextures),
    });

    await controller.init();

    const runOneSample = async () => {
      await controller.loadNextSample('zh-CN');
      await controller.startShred({ manualClock: true, seed: 42 });
      for (let i = 0; i < 80 && (controller.timeline.isRunning || controller.getPhysicsStats().awakeBodies > 0); i += 1) {
        controller.advanceManualClock(50);
      }
      await vi.waitFor(() => {
        expect(useJobStore.getState().currentJob?.state).toBe('completed');
      });
    };

    // Job 1 & Job 2 accumulate cleanly without losing Job 1 strips or closing Job 1 texture
    await runOneSample();
    const countAfter1 = controller.getPhysicsStats().totalBodies;
    expect(countAfter1).toBeGreaterThanOrEqual(18);
    expect(releasedTextures).toHaveLength(0); // Bin retains Job 1 texture

    await runOneSample();
    const countAfter2 = controller.getPhysicsStats().totalBodies;
    expect(countAfter2).toBe(countAfter1 + countAfter1);
    expect(releasedTextures).toHaveLength(0); // Both textures still retained by persistent bin

    // Job 3 should hit explicit RESOURCE_LIMIT before feeding and preserve existing pile
    await controller.loadNextSample('zh-CN');
    await controller.startShred({ manualClock: true, seed: 99 });
    expect(useJobStore.getState().lastErrorCode).toBe('RESOURCE_LIMIT');
    expect(useJobStore.getState().currentJob?.state).toBe('queued');
    expect(controller.getPhysicsStats().totalBodies).toBe(countAfter2);

    // Explicit Empty Bin releases bin bodies & retained textures without touching stats
    const simBeforeEmpty = useStatsStore.getState().simulationCount;
    controller.emptyBin();
    expect(controller.getPhysicsStats().totalBodies).toBe(0);
    expect(useJobStore.getState().binFragmentCount).toBe(0);
    expect(useJobStore.getState().lastErrorCode).toBeNull();
    expect(releasedTextures).toHaveLength(2);
    expect(useStatsStore.getState().simulationCount).toBe(simBeforeEmpty);
    expect(useStatsStore.getState().recycledCount).toBe(0);

    // Queued Job 3 can now shred immediately after emptying
    await controller.startShred({ manualClock: true, seed: 99 });
    for (let i = 0; i < 80 && (controller.timeline.isRunning || controller.getPhysicsStats().awakeBodies > 0); i += 1) {
      controller.advanceManualClock(50);
    }
    await vi.waitFor(() => {
      expect(useJobStore.getState().currentJob?.state).toBe('completed');
    });
    expect(useStatsStore.getState().simulationCount).toBe(3);

    controller.dispose();
    expect(releasedTextures).toHaveLength(3);
  });

  it('runs 20 consecutive synthetic images with explicit empty-bin cycles under dual capacity budget', async () => {
    const releasedTextures: string[] = [];
    const controller = new ShredderController({
      fullRatioOverride: 0.45,
      loadTexture: createMockTextureFactory(releasedTextures),
    });

    await controller.init();
    let emptyCount = 0;

    for (let n = 0; n < 20; n += 1) {
      await controller.loadNextSample('en');
      await controller.startShred({ manualClock: true, seed: 1000 + n });

      const err = useJobStore.getState().lastErrorCode;
      if (
        err === 'BIN_FULL' ||
        err === 'BIN_PHYSICALLY_FULL' ||
        err === 'LOCAL_THROAT_CLOG' ||
        err === 'RESOURCE_LIMIT'
      ) {
        controller.emptyBin();
        emptyCount += 1;
        await controller.startShred({ manualClock: true, seed: 1000 + n });
      }

      for (let step = 0; step < 90 && (controller.timeline.isRunning || controller.getPhysicsStats().awakeBodies > 0); step += 1) {
        controller.advanceManualClock(50);
      }

      await vi.waitFor(() => {
        expect(useJobStore.getState().currentJob?.state).toBe('completed');
      });
    }

    expect(emptyCount).toBeGreaterThanOrEqual(1);
    expect(useStatsStore.getState().simulationCount).toBe(20);
    expect(useStatsStore.getState().recycledCount).toBe(0);
    expect(useStatsStore.getState().recycledBytes).toBe(0);

    controller.dispose();
  }, 60_000);

  it('cancels active shred cleanly while preserving previously settled piles', async () => {
    const released: string[] = [];
    const controller = new ShredderController({
      loadTexture: createMockTextureFactory(released),
    });
    const cancelAudioSpy = vi.spyOn(controller.audio, 'onCancelJob');

    await controller.init();
    await controller.loadNextSample('en');
    await controller.startShred({ manualClock: true, seed: 7 });
    for (let i = 0; i < 80 && controller.timeline.isRunning; i += 1) {
      controller.advanceManualClock(50);
    }
    await vi.waitFor(() => {
      expect(useJobStore.getState().currentJob?.state).toBe('completed');
    });
    const settledCount = controller.getPhysicsStats().totalBodies;

    // Start second job and cancel mid-release
    await controller.loadNextSample('en');
    await controller.startShred({ manualClock: true, seed: 8 });
    for (let i = 0; i < 40; i += 1) {
      controller.advanceManualClock(50);
    }

    await controller.cancelCurrentJob();

    expect(controller.timeline.isRunning).toBe(false);
    expect(cancelAudioSpy).toHaveBeenCalled();
    // Only job 2's texture was released; job 1's settled pile & texture remain intact!
    expect(released).toHaveLength(1);
    expect(controller.getPhysicsStats().totalBodies).toBe(settledCount);
    expect(useStatsStore.getState().simulationCount).toBe(1);

    controller.dispose();
    expect(released).toHaveLength(2);
  });
});
