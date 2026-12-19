import { createHash } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function createSyntheticPngBuffer(width: number, height: number): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * rowStride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = rowOff + 1 + x * 3;
      raw[px] = (235 - Math.floor((y / height) * 40)) & 0xff;
      raw[px + 1] = (225 - Math.floor((x / width) * 35)) & 0xff;
      raw[px + 2] = 210;
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test.describe('Tactile Studio W1.0 · Shredly Plan D E2E (Production Preview)', () => {
  test('Home -> Shredly Plan D -> local file hash intact -> queue -> controls -> privacy & route round-trip', async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    const consoleErrors: string[] = [];

    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('http://127.0.0.1:') &&
        !url.startsWith('http://localhost:') &&
        !url.startsWith('blob:') &&
        !url.startsWith('data:')
      ) {
        externalRequests.push(url);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(String(err));
    });

    // 1. Studio Home
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('studio-home')).toBeVisible();
    await expect(page.getByTestId('launch-shredly')).toBeVisible();

    // 2. Launch Shredly (/play/shredly)
    await page.getByTestId('launch-shredly').click();
    await expect(page).toHaveURL(/\/play\/shredly$/);
    await expect(page.getByTestId('shredly-plan-d')).toBeVisible();
    await expect(page.getByTestId('shredly-plan-d')).toHaveAttribute('data-layout-mode', 'desktop');

    // Public production build must NOT expose debug/test hook global
    const hasPublicTestHook = await page.evaluate(() => '__tactileStudioTest' in window);
    expect(hasPublicTestHook).toBe(false);

    // 3. Open desktop collapsible side drawer, switch cut mode, paper size, material & quality
    await expect(page.getByTestId('pd-side-drawer')).toHaveCount(0);
    await page.getByTestId('pd-toggle-drawer').click();
    await expect(page.getByTestId('pd-side-drawer')).toBeVisible();
    await page.getByTestId('pd-cut-cross').click();
    await page.getByTestId('pd-size-a6').click();
    await page.getByTestId('pd-size-auto').click();
    await page.getByTestId('pd-mat-kraft_paper').click();
    await page.getByTestId('pd-quality-high').click();
    await page.getByTestId('pd-toggle-drawer').click();
    await expect(page.getByTestId('pd-side-drawer')).toHaveCount(0);

    // 4. Chassis rotary knob & original monochrome cut-mode icons step cleanly
    await page.getByTestId('lab-cut-knob').click();
    await page.getByTestId('lab-cut-icon-strip').click();

    // 4b. Continuous volume knob responds to keyboard/drag and independent mute preserves level
    const volKnob = page.getByTestId('lab-volume-knob');
    await volKnob.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('lab-volume-value')).toHaveText('60%');
    await page.getByTestId('lab-mute-btn').click();
    await expect(page.getByTestId('lab-volume-value')).toHaveText('静音');
    await page.getByTestId('lab-mute-btn').click();
    await expect(page.getByTestId('lab-volume-value')).toHaveText('60%');

    // 5. Local synthetic PNG file selection & SHA-256 integrity check
    const tmpFile = join(tmpdir(), `tactile-studio-synth-${String(Date.now())}.png`);
    const pngBytes = createSyntheticPngBuffer(160, 220);
    await writeFile(tmpFile, pngBytes);
    const hashBefore = createHash('sha256').update(await readFile(tmpFile)).digest('hex');

    try {
      await page.getByTestId('pd-file-input').setInputFiles(tmpFile);
      await expect(page.getByTestId('pd-feed-status')).toContainText('tactile-studio-synth-');

      // Drag paper downward to feed into rollers
      const feedBox = await page.getByTestId('pd-feed-zone').boundingBox();
      expect(feedBox).not.toBeNull();
      if (feedBox) {
        const cx = feedBox.x + feedBox.width / 2;
        const cy = feedBox.y + feedBox.height * 0.45;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy + 56, { steps: 6 });
        await page.mouse.up();
      }

      // Mid-shred pause & resume
      await page.waitForTimeout(700);
      await page.getByTestId('pd-start-shred').click();
      await page.waitForTimeout(200);
      await page.getByTestId('pd-start-shred').click();

      // Wait for settle and verify bin actions enable
      await expect(page.getByTestId('pd-empty')).toBeEnabled({ timeout: 8000 });
      await page.getByTestId('pd-shake').click();
      await page.waitForTimeout(450);
      await page.getByTestId('pd-compact').click();
      await page.waitForTimeout(450);

      // Resize viewport from desktop -> mobile -> desktop without losing bin shreds
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByTestId('shredly-plan-d')).toHaveAttribute('data-layout-mode', 'mobile');
      await expect(page.getByTestId('pd-thumb-dock')).toBeVisible();
      await expect(page.getByTestId('pd-empty')).toBeEnabled();

      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(page.getByTestId('shredly-plan-d')).toHaveAttribute('data-layout-mode', 'desktop');
      await expect(page.getByTestId('pd-empty')).toBeEnabled();

      // Empty virtual bin
      await page.getByTestId('pd-empty').click();
      await expect(page.getByTestId('pd-empty')).toBeDisabled({ timeout: 5000 });

      // Verify original file SHA-256 completely unchanged
      const hashAfter = createHash('sha256').update(await readFile(tmpFile)).digest('hex');
      expect(hashAfter).toBe(hashBefore);
    } finally {
      await unlink(tmpFile).catch(() => {});
    }

    // 6. Verify localStorage contains no image data URLs or file paths
    const storageDump = await page.evaluate(() => JSON.stringify(window.localStorage));
    expect(storageDump).not.toContain('data:image');
    expect(storageDump).not.toContain('tactile-studio-synth-');

    // 7. Route round-trip back to Studio Home & re-enter
    await page.getByTestId('pd-back-home').click();
    await expect(page.getByTestId('studio-home')).toBeVisible();
    await page.getByTestId('launch-shredly').click();
    await expect(page.getByTestId('shredly-plan-d')).toBeVisible();

    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('Mobile 390x844 & Narrow Landscape 844x390 thumb dock, bottom sheet, and >=44px targets', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();

    await page.goto('/play/shredly', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('shredly-plan-d')).toHaveAttribute('data-layout-mode', 'mobile');
    await expect(page.getByTestId('pd-thumb-dock')).toBeVisible();

    // Check primary thumb targets >= 44px height
    for (const id of ['pd-dock-pick', 'pd-start-shred', 'pd-dock-sample', 'pd-empty', 'pd-open-sheet']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box).not.toBeNull();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    // Load sample via dock, swipe down to feed, open bottom sheet
    await page.getByTestId('pd-dock-sample').click();
    await page.waitForTimeout(300);

    const feedBox = await page.getByTestId('pd-feed-zone').boundingBox();
    expect(feedBox).not.toBeNull();
    if (feedBox) {
      const cx = feedBox.x + feedBox.width / 2;
      const cy = feedBox.y + feedBox.height * 0.4;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx, cy + 56, { steps: 6 });
      await page.mouse.up();
    }

    await expect(page.getByTestId('pd-empty')).toBeEnabled({ timeout: 8000 });

    await page.getByTestId('pd-open-sheet').click();
    await expect(page.getByTestId('pd-mobile-sheet')).toBeVisible();
    await page.getByTestId('pd-close-sheet').click();
    await expect(page.getByTestId('pd-mobile-sheet')).toHaveCount(0);

    // Rotate to narrow landscape (844x390) without losing bin shreds
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByTestId('shredly-plan-d')).toHaveAttribute(
      'data-layout-mode',
      'landscape-compact',
    );
    await expect(page.getByTestId('pd-empty')).toBeEnabled();

    await context.close();
  });

  test('P0 Multi-Image Regression: 3 distinct images visibly render in pile, allow removal, and shred sequentially', async ({
    page,
  }) => {
    const ts = String(Date.now());
    const f1 = join(tmpdir(), `tactile-multi-1-${ts}.png`);
    const f2 = join(tmpdir(), `tactile-multi-2-${ts}.png`);
    const f3 = join(tmpdir(), `tactile-multi-3-${ts}.png`);

    // Load 3 distinct aspect-ratio images (portrait, landscape, square)
    await writeFile(f1, createSyntheticPngBuffer(120, 220));
    await writeFile(f2, createSyntheticPngBuffer(260, 120));
    await writeFile(f3, createSyntheticPngBuffer(160, 160));
    const h1Before = createHash('sha256').update(await readFile(f1)).digest('hex');
    const h2Before = createHash('sha256').update(await readFile(f2)).digest('hex');

    try {
      await page.goto('/play/shredly', { waitUntil: 'networkidle' });

      // Select 3 images at once -> desktop HMI B external side tray appears cleanly
      await page.getByTestId('pd-file-input').setInputFiles([f1, f2, f3]);

      await expect(page.getByTestId('pd-side-tray')).toBeVisible();
      await expect(page.getByTestId('pd-pending-pile')).toBeVisible();
      await expect(page.getByTestId('pd-pile-card-0')).toBeVisible();
      await expect(page.getByTestId('pd-pile-card-1')).toBeVisible();
      await expect(page.getByTestId('pd-pile-card-2')).toBeVisible();

      // Verify exact original aspect ratios preserved on every thumbnail card & img
      const imgStats = await page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('[data-testid="pd-pending-pile"] img'));
        return imgs.map((el) => {
          const img = el as HTMLImageElement;
          const rect = img.getBoundingClientRect();
          const style = window.getComputedStyle(img);
          return {
            src: img.src,
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            boxAspect: rect.height > 0 ? rect.width / rect.height : 0,
            natAspect: img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 0,
            objectFit: style.objectFit,
          };
        });
      });

      expect(imgStats).toHaveLength(3);
      expect(new Set(imgStats.map((s) => s.src)).size).toBe(3);
      for (const st of imgStats) {
        expect(st.complete).toBe(true);
        expect(st.naturalWidth).toBeGreaterThan(0);
        expect(st.naturalHeight).toBeGreaterThan(0);
        expect(st.objectFit).toBe('contain');
        expect(Math.abs(st.boxAspect - st.natAspect)).toBeLessThan(0.15);
      }

      // Active / extracting canvas z-index must be strictly above waiting pile
      const layerOrder = await page.evaluate(() => {
        const canvas = document.querySelector('.pd-active-extract-layer');
        const cz = canvas ? Number.parseInt(window.getComputedStyle(canvas).zIndex || '0', 10) : 0;
        return { canvasZ: cz };
      });
      expect(layerOrder.canvasZ).toBeGreaterThan(2);

      // Remove 3rd card -> 2 remain visibly rendered
      await page.getByTestId('pd-pile-remove-2').click();
      await expect(page.getByTestId('pd-pile-card-2')).toHaveCount(0);
      await expect(page.getByTestId('pd-pile-card-0')).toBeVisible();
      await expect(page.getByTestId('pd-pile-card-1')).toBeVisible();

      // Start batch shredding of the 2 remaining images
      await page.getByTestId('pd-start-shred').click();

      // Wait until both images finish shredding (pending pile empties & bin has shreds)
      await expect(page.getByTestId('pd-pending-pile')).toHaveCount(0, { timeout: 14000 });
      await expect(page.getByTestId('pd-empty')).toBeEnabled({ timeout: 8000 });

      // Verify original files are 100% untouched
      const h1After = createHash('sha256').update(await readFile(f1)).digest('hex');
      const h2After = createHash('sha256').update(await readFile(f2)).digest('hex');
      expect(h1After).toBe(h1Before);
      expect(h2After).toBe(h2Before);
    } finally {
      await unlink(f1).catch(() => {});
      await unlink(f2).catch(() => {});
      await unlink(f3).catch(() => {});
    }
  });
});
