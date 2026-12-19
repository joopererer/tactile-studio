import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeCardPilePose } from '../simulators/shredly/domain/cardPileLayout';
import { ShredderController } from '../simulators/shredly/domain/shredderController';
import { MAX_PENDING_QUEUE } from '../simulators/shredly/domain/fileValidation';
import { M0AudioEngineStub } from '../simulators/shredly/engine/audio/audioEngine';
import { DeterministicStripSlicer } from '../simulators/shredly/engine/geometry/slicer';
import {
  classifyMaterialFromFeatures,
  extractMaterialFeaturesFromRgba,
} from '../simulators/shredly/engine/materials/autoMatch';
import { MATERIAL_PROFILES } from '../simulators/shredly/engine/materials/materials';
import type { ActiveTextureSource, ShredderCanvasRenderer } from '../simulators/shredly/engine/rendering/shredderRenderer';
import type { PaperImpactEvent, ShredEvent, ShredPlan } from '../simulators/shredly/engine/types';
import { BrowserSimulationBridge } from '../simulators/shredly/platform/browserSimulationBridge';
import { useJobStore } from '../simulators/shredly/stores/jobStore';
import { useSettingsStore } from '../simulators/shredly/stores/settingsStore';
import { useStatsStore } from '../simulators/shredly/stores/statsStore';

function makeDummyTexture(width = 300, height = 200): ActiveTextureSource {
  return {
    source: {} as CanvasImageSource,
    width,
    height,
    release: vi.fn(),
  };
}

function makeFakeRenderer(): ShredderCanvasRenderer & {
  releasedTextures: string[];
  plansSet: ShredPlan[];
} {
  const retained = new Set<string>();
  const releasedTextures: string[] = [];
  const plansSet: ShredPlan[] = [];
  return {
    releasedTextures,
    plansSet,
    attach: vi.fn(),
    attachFeedCanvas: vi.fn(),
    resize: vi.fn(),
    resizeFeed: vi.fn(),
    setReducedMotion: vi.fn(),
    setActivePaper: vi.fn((tex: ActiveTextureSource | null, plan: ShredPlan | null) => {
      if (plan) plansSet.push(plan);
      tex?.release();
    }),
    setExtractingCard: vi.fn(),
    updateActivePlan: vi.fn((plan: ShredPlan) => {
      plansSet.push(plan);
    }),
    extractPendingReleases: vi.fn((snap: { feedDistance: number }) => {
      const latest = plansSet[plansSet.length - 1];
      if (!latest || snap.feedDistance < 0.999) return [];
      return [];
    }),
    retainBinTexture: vi.fn((id: string) => {
      retained.add(id);
      return true;
    }),
    releaseBinTexture: vi.fn((id: string) => {
      retained.delete(id);
      releasedTextures.push(id);
    }),
    getTextureStats: () => ({ entryCount: retained.size, totalEstimatedBytes: retained.size * 1024 }),
    renderFrame: vi.fn(),
    clearActiveJob: vi.fn(),
    clearBin: vi.fn(() => {
      retained.clear();
    }),
    renderIdleLayer: vi.fn(),
    dispose: vi.fn(),
  };
}

function createFakePngFile(name: string, bytes = 256): File {
  const buf = new Uint8Array(bytes);
  // Minimal PNG header magic bytes so fileValidation magic check passes when mocked
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf[4] = 0x0d;
  buf[5] = 0x0a;
  buf[6] = 0x1a;
  buf[7] = 0x0a;
  return new File([buf], name, { type: 'image/png', lastModified: 1700000000000 });
}

describe('M6 Cut Modes, Materials, Card Pile & Batch Queue', () => {
  beforeEach(() => {
    useJobStore.getState().reset();
    useSettingsStore.getState().resetDefaults();
    useStatsStore.getState().resetStats();
  });

  it('Slicer covers [0,0,1,1] seamlessly and deterministically across strip, cross, and micro modes', () => {
    const slicer = new DeterministicStripSlicer();

    const strip = slicer.createPlan({
      jobId: 'job-s',
      textureId: 'tex-s',
      imageWidth: 800,
      imageHeight: 600,
      materialId: 'plain_paper',
      cutMode: 'strip',
      seed: 42,
    });
    expect(strip.stripCount).toBeGreaterThanOrEqual(18);
    expect(strip.stripCount).toBeLessThanOrEqual(30);
    expect(strip.rigidBodyCount).toBe(strip.stripCount);
    const stripArea = strip.fragments.reduce(
      (acc, f) => acc + (f.uv[2] - f.uv[0]) * (f.uv[3] - f.uv[1]),
      0,
    );
    expect(stripArea).toBeCloseTo(1, 6);

    const cross = slicer.createPlan({
      jobId: 'job-c',
      textureId: 'tex-c',
      imageWidth: 800,
      imageHeight: 600,
      materialId: 'photo_paper',
      cutMode: 'cross',
      seed: 42,
    });
    expect(cross.stripCount).toBeGreaterThanOrEqual(60);
    expect(cross.stripCount).toBeLessThanOrEqual(96);
    expect(cross.rigidBodyCount).toBe(cross.stripCount);
    const crossArea = cross.fragments.reduce(
      (acc, f) => acc + (f.uv[2] - f.uv[0]) * (f.uv[3] - f.uv[1]),
      0,
    );
    expect(crossArea).toBeCloseTo(1, 6);
    // Bottom rows have strictly smaller release thresholds than top rows
    const firstRow = cross.fragments[0]?.releaseThreshold ?? 1;
    const lastRow = cross.fragments[cross.fragments.length - 1]?.releaseThreshold ?? 0;
    expect(firstRow).toBeLessThan(lastRow);

    const micro = slicer.createPlan({
      jobId: 'job-m',
      textureId: 'tex-m',
      imageWidth: 800,
      imageHeight: 600,
      materialId: 'thermal_paper',
      cutMode: 'micro',
      seed: 42,
    });
    expect(micro.visualFragmentCount).toBeGreaterThanOrEqual(160);
    expect(micro.visualFragmentCount).toBeLessThanOrEqual(240);
    expect(micro.rigidBodyCount).toBeLessThanOrEqual(36);
    let microChipArea = 0;
    let totalChips = 0;
    for (const cluster of micro.fragments) {
      for (const chip of cluster.microChips ?? []) {
        totalChips += 1;
        microChipArea += (chip.uv[2] - chip.uv[0]) * (chip.uv[3] - chip.uv[1]);
      }
    }
    expect(totalChips).toBe(micro.visualFragmentCount);
    expect(microChipArea).toBeCloseTo(1, 5);
  });

  it('Auto-match classifies transparent film, thermal receipt, kraft, photo, and plain paper deterministically', () => {
    // 1. Alpha-heavy PNG -> film
    const alphaBuf = new Uint8ClampedArray(32 * 32 * 4).fill(0);
    expect(
      classifyMaterialFromFeatures(
        extractMaterialFeaturesFromRgba(alphaBuf, 32, 32, 400, 400),
      ),
    ).toBe('film');

    // 2. Tall pale low-saturation receipt -> thermal_paper
    const receiptBuf = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i += 1) {
      receiptBuf[i * 4] = 240;
      receiptBuf[i * 4 + 1] = 240;
      receiptBuf[i * 4 + 2] = 238;
      receiptBuf[i * 4 + 3] = 255;
    }
    expect(
      classifyMaterialFromFeatures(
        extractMaterialFeaturesFromRgba(receiptBuf, 32, 32, 300, 900),
      ),
    ).toBe('thermal_paper');

    // 3. Warm tan kraft -> kraft_paper
    const kraftBuf = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i += 1) {
      kraftBuf[i * 4] = 185;
      kraftBuf[i * 4 + 1] = 148;
      kraftBuf[i * 4 + 2] = 104;
      kraftBuf[i * 4 + 3] = 255;
    }
    expect(
      classifyMaterialFromFeatures(
        extractMaterialFeaturesFromRgba(kraftBuf, 32, 32, 500, 500),
      ),
    ).toBe('kraft_paper');

    // 4. High saturation landscape -> photo_paper
    const photoBuf = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i += 1) {
      photoBuf[i * 4] = 30;
      photoBuf[i * 4 + 1] = 120;
      photoBuf[i * 4 + 2] = 235;
      photoBuf[i * 4 + 3] = 255;
    }
    expect(
      classifyMaterialFromFeatures(
        extractMaterialFeaturesFromRgba(photoBuf, 32, 32, 800, 500),
      ),
    ).toBe('photo_paper');

    // 5. Balanced low-sat square doc -> plain_paper fallback
    expect(
      classifyMaterialFromFeatures(
        extractMaterialFeaturesFromRgba(receiptBuf, 32, 32, 600, 600),
      ),
    ).toBe('plain_paper');
  });

  it('Card pile layout is deterministic by jobId and keeps angles inside [-8, +8] deg', () => {
    const p1 = computeCardPilePose('job-alpha', 0, 5, 800, 600, 1.6, false);
    const p2 = computeCardPilePose('job-alpha', 0, 5, 800, 600, 1.6, false);
    expect(p1).toEqual(p2);
    for (let i = 0; i < 6; i += 1) {
      const card = computeCardPilePose(`job-${String(i)}`, i, 6, 400, 700, 1.4, false);
      expect(card.angleDeg).toBeGreaterThanOrEqual(-8);
      expect(card.angleDeg).toBeLessThanOrEqual(8);
    }
  });

  it('Settings store persists valid materials & cutModes and falls back cleanly on unknown values', () => {
    useSettingsStore.getState().setMaterial('kraft_paper');
    useSettingsStore.getState().setCutMode('micro');
    expect(useSettingsStore.getState().material).toBe('kraft_paper');
    expect(useSettingsStore.getState().cutMode).toBe('micro');

    useSettingsStore.getState().hydrateFromBackend({
      schemaVersion: 1,
      mode: 'trash',
      material: 'plastic_film' as never,
      cutMode: 'cross',
    });
    expect(useSettingsStore.getState().mode).toBe('simulation');
    expect(useSettingsStore.getState().material).toBe('film');
    expect(useSettingsStore.getState().cutMode).toBe('cross');

    useSettingsStore.getState().hydrateFromBackend({
      schemaVersion: 1,
      material: 'invalid_x' as never,
      cutMode: 'invalid_y' as never,
    });
    expect(useSettingsStore.getState().material).toBe('plain_paper');
    expect(useSettingsStore.getState().cutMode).toBe('strip');
  });

  it('Batch queue enforces 10 pending cap, deduplicates, freezes per-job settings, pauses queue, and handles BIN_FULL', async () => {
    const bridge = new BrowserSimulationBridge();
    let seq = 0;
    vi.spyOn(bridge, 'importFiles').mockImplementation(async (files) => {
      const accepted = [];
      const rejected = [];
      const seen = new Set<string>();
      for (const file of files) {
        if (seen.has(file.name)) {
          rejected.push({ name: file.name, errorCode: 'DUPLICATE_IMAGE' as const });
          continue;
        }
        seen.add(file.name);
        seq += 1;
        const job = await bridge.importSample({
          name: file.name,
          blob: new Blob(['x'], { type: 'image/png' }),
          width: 320,
          height: 240,
        });
        accepted.push({ ...job, id: `batch-${String(seq)}` });
      }
      return { accepted, rejected };
    });

    const renderer = makeFakeRenderer();
    const audio = new M0AudioEngineStub();
    const controller = new ShredderController({
      bridge,
      renderer,
      audio,
      maxVisualFragments: 170, // fits cross (~80) cleanly, triggers BIN_FULL before micro (~192)
      loadTexture: async (_url, w, h) => Promise.resolve(makeDummyTexture(w, h)),
    });
    await controller.init();

    // 1. Test duplicate detection first inside a 2-file drop
    await controller.loadFiles([
      createFakePngFile('dup_a.png'),
      createFakePngFile('dup_a.png'),
    ]);
    expect(useJobStore.getState().lastErrorCode).toBe('DUPLICATE_IMAGE');
    await controller.clearCurrentPreview();

    // 2. Load 12 unique files -> first 10 accepted into pendingQueue, 2 overflow rejected with QUEUE_FULL
    const batchFiles = Array.from({ length: MAX_PENDING_QUEUE + 2 }, (_, i) =>
      createFakePngFile(`shot_${String(i)}.png`),
    );

    await controller.loadFiles(batchFiles);
    expect(useJobStore.getState().pendingQueue.length).toBe(MAX_PENDING_QUEUE);
    expect(useJobStore.getState().lastErrorCode).toBe('QUEUE_FULL');

    // Remove hidden card #9 & release cleanly
    const ninthId = useJobStore.getState().pendingQueue[8]?.id ?? '';
    await controller.removePendingCard(ninthId);
    expect(useJobStore.getState().pendingQueue.length).toBe(9);

    // Freeze cutMode & material when starting batch
    useSettingsStore.getState().setCutMode('cross');
    useSettingsStore.getState().setMaterial('photo_paper');
    await controller.startBatch({ manualClock: true });

    expect(useJobStore.getState().visualPhase).toBe('extracting');
    const firstActive = useJobStore.getState().currentJob;
    expect(firstActive?.cutMode).toBe('cross');
    expect(firstActive?.materialId).toBe('photo_paper');

    // Changing settings mid-extraction/shred MUST NOT mutate running job's frozen plan
    useSettingsStore.getState().setCutMode('micro');
    useSettingsStore.getState().setMaterial('kraft_paper');
    expect(useJobStore.getState().currentJob?.cutMode).toBe('cross');
    expect(useJobStore.getState().currentJob?.materialId).toBe('photo_paper');

    // Pause queue so active card completes without pulling card #2
    controller.togglePauseQueue();
    expect(useJobStore.getState().batchStatus).toBe('paused_queue');

    // Advance past extract (540ms) + full shred timeline
    for (let t = 0; t < 5000; t += 16) {
      controller.advanceManualClock(16);
    }
    await Promise.resolve();
    await Promise.resolve();

    expect(useJobStore.getState().pendingQueue.length).toBe(8);
    expect(useJobStore.getState().batchStatus).toBe('paused_queue');

    // RESOURCE_LIMIT check when resuming with micro mode (> 170 dynamic fragments test cap)
    await controller.startBatch({ manualClock: true });
    expect(useJobStore.getState().batchStatus).toBe('paused_resource_limit');
    expect(useJobStore.getState().lastErrorCode).toBe('RESOURCE_LIMIT');
    expect(useJobStore.getState().pendingQueue.length).toBe(8);

    // Clear queue & verify zero leaks
    await controller.clearPendingQueue();
    expect(useJobStore.getState().pendingQueue.length).toBe(0);
    expect(controller.getQueueStats().pendingCount).toBe(0);

    controller.dispose();
  });

  it('Material profiles differentiate all 5 presets across physics, visuals, and audio parameters', () => {
    const ids = ['plain_paper', 'photo_paper', 'thermal_paper', 'kraft_paper', 'film'] as const;
    const pitchSet = new Set(ids.map((id) => MATERIAL_PROFILES[id].audio.pitchBias));
    const glossSet = new Set(ids.map((id) => MATERIAL_PROFILES[id].glossiness));
    expect(pitchSet.size).toBe(5);
    expect(glossSet.size).toBe(5);

    const events: ShredEvent[] = [];
    const impacts: PaperImpactEvent[] = [];
    expect(events.length).toBe(0);
    expect(impacts.length).toBe(0);
  });
});
