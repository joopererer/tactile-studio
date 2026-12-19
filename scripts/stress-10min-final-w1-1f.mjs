import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1f');
const PORT = 4204;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;
const DURATION_MS = 10 * 60 * 1000;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeA4Png(tag, width = 350, height = 495) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const rBase = 160 + ((tag * 37) % 80);
  const gBase = 140 + ((tag * 53) % 90);
  const bBase = 130 + ((tag * 71) % 100);
  for (let y = 0; y < height; y += 1) {
    const off = y * stride;
    raw[off] = 0;
    const stripe = y % 40 < 8;
    for (let x = 0; x < width; x += 1) {
      const p = off + 1 + x * 3;
      raw[p] = stripe ? 55 : rBase;
      raw[p + 1] = stripe ? 50 : gBase;
      raw[p + 2] = stripe ? 48 : bBase;
    }
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 3 })), pngChunk('IEND', Buffer.alloc(0))]);
}

function startDevServer() {
  return spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      env: { ...process.env, VITE_ENABLE_TEST_HOOKS: 'true' },
    },
  );
}

async function waitForServer(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForIdle(page, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const done = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      if (!t) return false;
      const s = t.getJobState();
      return s === 'completed' || s === null;
    });
    if (done) return;
    await page.waitForTimeout(160);
  }
}

async function readTelemetry(page) {
  return page.evaluate(() => {
    const t = window.__tactileStudioTest;
    const p = t.getPhysicsStats();
    const tex = t.getTextureStats();
    const mem = performance.memory;
    return {
      jobState: t.getJobState(),
      queueCount: t.getPendingQueueCount(),
      awakeBodies: p.awakeBodies,
      totalBodies: p.totalBodies,
      textureBytes: tex.totalEstimatedBytes,
      activeVoices: t.getAudioTelemetry()?.activeVoices ?? 0,
      escapedRecoveryCount: p.escapedRecoveryCount,
      escapeEvents: p.escapeEvents ?? [],
      capacityPercent: t.getBinCapacity().capacityPercent,
      heapMB: mem ? Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(2)) : 0,
    };
  });
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const pngA = makeA4Png(1);
  const pngB = makeA4Png(2);
  const server = startDevServer();
  const startedAt = Date.now();
  let browser;
  let exitCode = 0;

  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({
      headless: true,
      args: ['--enable-precise-memory-info'],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();

    let consoleErrors = 0;
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors += 1;
    });
    page.on('pageerror', () => {
      consoleErrors += 1;
    });

    await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

    const profiles = [
      { label: '85-4mm', pct: 85, mm: 4, multi: false },
      { label: '85-2mm-multi', pct: 85, mm: 2, multi: true },
      { label: '100-2mm', pct: 100, mm: 2, multi: false },
      { label: '85-6mm', pct: 85, mm: 6, multi: false },
    ];

    let completedRuns = 0;
    let peakActiveBodies = 0;
    let peakTotalBodies = 0;
    let peakTextureBytes = 0;
    let peakHeapMB = 0;
    const windows = [];

    while (Date.now() - startedAt < DURATION_MS) {
      const prof = profiles[completedRuns % profiles.length];
      // Configure via drawer only when idle/completed
      const drawerBtn = page.getByTestId('pd-toggle-drawer');
      if (await drawerBtn.isVisible().catch(() => false)) {
        await drawerBtn.click();
        await page.waitForSelector('[data-testid="pd-size-a4"]');
        await page.click('[data-testid="pd-size-a4"]');
        await page.click('[data-testid="pd-cut-strip"]');
        await page.click(`[data-testid="pd-strip-width-${String(prof.mm)}"]`);
        await page.locator('[data-testid="pd-paper-scale-slider"]').fill(String(prof.pct));
        await drawerBtn.click();
      }

      if (prof.multi) {
        await page.setInputFiles('[data-testid="pd-file-input"]', [
          { name: `m1-${String(completedRuns)}.png`, mimeType: 'image/png', buffer: pngA },
          { name: `m2-${String(completedRuns)}.png`, mimeType: 'image/png', buffer: pngB },
        ]);
      } else {
        await page.setInputFiles('[data-testid="pd-file-input"]', {
          name: `s-${String(completedRuns)}.png`,
          mimeType: 'image/png',
          buffer: completedRuns % 2 === 0 ? pngA : pngB,
        });
      }
      await page.waitForTimeout(180);
      await page.getByTestId('pd-start-shred').click();

      // Occasional pause/resume & desktop<->mobile resize checks
      if (completedRuns % 7 === 3) {
        await page.waitForTimeout(400);
        await page.getByTestId('pd-start-shred').click(); // pause
        await page.waitForTimeout(250);
        await page.getByTestId('pd-start-shred').click(); // resume
      }
      if (completedRuns % 9 === 4) {
        await page.setViewportSize({ width: 390, height: 620 });
        await page.waitForTimeout(150);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.waitForTimeout(150);
      }

      await waitForIdle(page, 18000);
      // For multi-image run, wait until queue drains or pause clears
      if (prof.multi) {
        await page.waitForFunction(
          () => {
            const t = window.__tactileStudioTest;
            return t && t.getPendingQueueCount() === 0;
          },
          null,
          { timeout: 15000 },
        ).catch(() => {});
        await waitForIdle(page, 15000);
      }

      completedRuns += 1;
      const snap = await readTelemetry(page);
      peakActiveBodies = Math.max(peakActiveBodies, snap.awakeBodies);
      peakTotalBodies = Math.max(peakTotalBodies, snap.totalBodies);
      peakTextureBytes = Math.max(peakTextureBytes, snap.textureBytes);
      peakHeapMB = Math.max(peakHeapMB, snap.heapMB);

      // Shake / compact / empty cycle
      if (completedRuns % 3 === 0) {
        const canShake = await page.getByTestId('pd-shake').isEnabled().catch(() => false);
        if (canShake) {
          await page.getByTestId('pd-shake').click();
          await page.waitForTimeout(280);
        }
      }
      if (completedRuns % 4 === 0) {
        const canCompact = await page.getByTestId('pd-compact').isEnabled().catch(() => false);
        if (canCompact) {
          await page.getByTestId('pd-compact').click();
          await page.waitForTimeout(280);
        }
      }
      if (completedRuns % 2 === 0 || snap.capacityPercent >= 70 || snap.totalBodies >= 80) {
        const canEmpty = await page.getByTestId('pd-empty').isEnabled().catch(() => false);
        if (canEmpty) {
          await page.getByTestId('pd-empty').click();
          await page.waitForTimeout(450);
        }
      }

      if (completedRuns % 5 === 0) {
        const w = {
          elapsedSec: Math.round((Date.now() - startedAt) / 1000),
          completedRuns,
          profile: prof.label,
          bodies: snap.totalBodies,
          texBytes: snap.textureBytes,
          cap: snap.capacityPercent,
          escapes: snap.escapedRecoveryCount,
          heapMB: snap.heapMB,
        };
        windows.push(w);
        console.log(
          `[w1.1f-stress] t=${String(w.elapsedSec)}s runs=${String(w.completedRuns)} (${w.profile}) bodies=${String(w.bodies)} cap=${String(w.cap)}% escapes=${String(w.escapes)} heap=${String(w.heapMB)}MB`,
        );
      }
    }

    // --- Clean Shutdown & True Zero-Resource Verification ---
    const preSettleSnapshot = await readTelemetry(page);
    console.log('[w1.1f-stress] preSettleSnapshot:', JSON.stringify(preSettleSnapshot));

    // 1. Eject any queued paper or cancel active job via real UI buttons
    const ejectBtn = page.getByTestId('pd-eject-paper');
    if (await ejectBtn.isVisible().catch(() => false)) {
      await ejectBtn.click();
      await page.waitForTimeout(250);
    }
    const cancelBtn = page.getByTestId('pd-cancel');
    if (await cancelBtn.isEnabled().catch(() => false)) {
      await cancelBtn.click();
      await page.waitForTimeout(300);
    }
    // 2. Empty waiting queue if any items remain
    const clearQueueBtn = page.getByTestId('pd-tray-clear');
    if (await clearQueueBtn.isVisible().catch(() => false)) {
      await clearQueueBtn.click();
      await page.waitForTimeout(200);
    }
    // 3. Empty virtual collector bin
    const emptyBtn = page.getByTestId('pd-empty');
    if (await emptyBtn.isEnabled().catch(() => false)) {
      await emptyBtn.click();
    }
    // 4. Wait for real resource release
    await page.waitForFunction(
      () => {
        const t = window.__tactileStudioTest;
        return (
          t &&
          t.getPhysicsStats().totalBodies === 0 &&
          t.getTextureStats().totalEstimatedBytes === 0 &&
          (t.getAudioTelemetry()?.activeVoices ?? 0) === 0 &&
          t.getPendingQueueCount() === 0
        );
      },
      null,
      { timeout: 15000 },
    ).catch(() => {});
    await page.waitForTimeout(400);

    const finalStateAfterEmpty = await readTelemetry(page);
    const durationMs = Date.now() - startedAt;
    const allZero =
      finalStateAfterEmpty.totalBodies === 0 &&
      finalStateAfterEmpty.textureBytes === 0 &&
      finalStateAfterEmpty.activeVoices === 0 &&
      finalStateAfterEmpty.queueCount === 0 &&
      (finalStateAfterEmpty.jobState === null || finalStateAfterEmpty.jobState === 'completed') &&
      consoleErrors === 0;

    if (!allZero) exitCode = 1;

    const report = {
      generatedAt: new Date().toISOString(),
      status: allZero ? 'PASS' : 'FAIL',
      exitCode,
      durationMs,
      completedRuns,
      consoleErrors,
      escapedRecoveryCount: finalStateAfterEmpty.escapedRecoveryCount,
      escapeEvents: finalStateAfterEmpty.escapeEvents,
      peakActiveBodies,
      peakTotalBodies,
      peakTextureBytes,
      peakHeapMB,
      preSettleSnapshot,
      finalStateAfterEmpty: {
        bodies: finalStateAfterEmpty.totalBodies,
        textureBytes: finalStateAfterEmpty.textureBytes,
        activeVoices: finalStateAfterEmpty.activeVoices,
        queueCount: finalStateAfterEmpty.queueCount,
        jobState: finalStateAfterEmpty.jobState,
      },
      windows,
    };

    await writeFile(
      resolve(EVIDENCE_DIR, 'stress-10min-final-report.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log(
      `[w1.1f-stress] DONE [${report.status}]: runs=${String(completedRuns)} dur=${String(durationMs)}ms errors=${String(consoleErrors)} escapes=${String(report.escapedRecoveryCount)} final=${JSON.stringify(report.finalStateAfterEmpty)}`,
    );
    await ctx.close();
  } finally {
    await browser?.close();
    server.kill();
    process.exit(exitCode);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
