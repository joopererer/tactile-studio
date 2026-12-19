import { afterEach, describe, expect, it } from 'vitest';
import { ShredderController } from '../simulators/shredly/domain/shredderController';
import { BrowserSimulationBridge } from '../simulators/shredly/platform/browserSimulationBridge';
import { useJobStore } from '../simulators/shredly/stores/jobStore';

function makePngFile(name: string, extraPad = 0, lastModified = 1_700_000_000_000): File {
  // Valid minimal PNG signature + IHDR bytes (setup.ts mocks createImageBitmap for valid magic)
  const header = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82,
    0, 0, 0, 120, 0, 0, 0, 160,
    8, 2, 0, 0, 0,
  ]);
  const bytes = new Uint8Array(header.length + extraPad);
  bytes.set(header, 0);
  return new File([bytes], name, { type: 'image/png', lastModified });
}

function makeInvalidTextFile(name: string): File {
  return new File(['not an image'], name, { type: 'text/plain', lastModified: 1_700_000_000_123 });
}

describe('P0 Multi-Image Queue, Visibility & Lifecycle Regression', () => {
  let controller: ShredderController | null = null;

  afterEach(() => {
    controller?.dispose();
    controller = null;
    useJobStore.getState().reset();
  });

  it('loads 2, 4, and 10 valid images into pendingQueue with unique IDs and preview URLs', async () => {
    controller = new ShredderController({ bridge: new BrowserSimulationBridge() });
    await controller.init();

    // Load 2 images
    const two = [makePngFile('img-a.png', 10), makePngFile('img-b.png', 20)];
    await controller.loadFiles(two);
    let st = useJobStore.getState();
    expect(st.currentJob).toBeNull();
    expect(st.pendingQueue).toHaveLength(2);
    expect(new Set(st.pendingQueue.map((j) => j.id)).size).toBe(2);
    expect(st.pendingQueue.every((j) => Boolean(j.previewUrl))).toBe(true);

    // Add 2 more (total 4, including same-name file with different size)
    const twoMore = [makePngFile('img-a.png', 35), makePngFile('img-d.png', 40)];
    await controller.loadFiles(twoMore);
    st = useJobStore.getState();
    expect(st.pendingQueue).toHaveLength(4);

    // Add 8 more -> caps at 10 and reports QUEUE_FULL for overflow
    const eightMore = Array.from({ length: 8 }, (_, i) =>
      makePngFile(`batch-${String(i)}.png`, 50 + i * 7),
    );
    await controller.loadFiles(eightMore);
    st = useJobStore.getState();
    expect(st.pendingQueue).toHaveLength(10);
    expect(st.lastErrorCode).toBe('QUEUE_FULL');
  });

  it('isolates invalid files mixed with valid images and rejects exact duplicates', async () => {
    controller = new ShredderController({ bridge: new BrowserSimulationBridge() });
    await controller.init();

    const valid1 = makePngFile('good-1.png', 12, 1000);
    const bad = makeInvalidTextFile('corrupt.txt');
    const valid2 = makePngFile('good-2.png', 24, 2000);

    await controller.loadFiles([valid1, bad, valid2]);
    let st = useJobStore.getState();
    expect(st.pendingQueue).toHaveLength(2);
    expect(st.pendingQueue.map((j) => j.name)).toEqual(['good-1.png', 'good-2.png']);
    expect(st.lastErrorCode).toBe('INVALID_FILE_TYPE');

    // Exact duplicate of valid1 is rejected without dropping existing items
    await controller.loadFiles([makePngFile('good-1.png', 12, 1000)]);
    st = useJobStore.getState();
    expect(st.pendingQueue).toHaveLength(2);
    expect(st.lastErrorCode).toBe('DUPLICATE_IMAGE');
  });

  it('supports removing individual pending items, clearing queue, and re-selecting same files', async () => {
    controller = new ShredderController({ bridge: new BrowserSimulationBridge() });
    await controller.init();

    const f1 = makePngFile('one.png', 11, 5000);
    const f2 = makePngFile('two.png', 22, 5000);
    const f3 = makePngFile('three.png', 33, 5000);
    await controller.loadFiles([f1, f2, f3]);
    expect(useJobStore.getState().pendingQueue).toHaveLength(3);

    // Remove middle card
    const midId = useJobStore.getState().pendingQueue[1]?.id ?? '';
    await controller.removePendingCard(midId);
    expect(useJobStore.getState().pendingQueue.map((j) => j.name)).toEqual([
      'one.png',
      'three.png',
    ]);

    // Clear entire pending queue
    await controller.clearPendingQueue();
    expect(useJobStore.getState().pendingQueue).toHaveLength(0);
    expect(useJobStore.getState().visualPhase).toBe('idle');

    // Re-selecting the exact same files succeeds (fingerprints were released!)
    await controller.loadFiles([f1, f2]);
    expect(useJobStore.getState().pendingQueue).toHaveLength(2);
  });
});
