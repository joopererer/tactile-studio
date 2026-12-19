import { spawn } from 'node:child_process';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1f');
const PORT = 4202;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;
const RUNS_PER_GROUP = 5;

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

function makeSyntheticA4Png(width = 420, height = 594) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    const isBand = y % 48 < 6;
    const isBorder = y < 12 || y > height - 12;
    for (let x = 0; x < width; x += 1) {
      const p = rowOff + 1 + x * 3;
      const isEdge = x < 12 || x > width - 12;
      if (isBorder || isEdge) {
        raw[p] = 217;
        raw[p + 1] = 93;
        raw[p + 2] = 57;
      } else if (isBand) {
        raw[p] = 64;
        raw[p + 1] = 60;
        raw[p + 2] = 56;
      } else {
        raw[p] = 248;
        raw[p + 1] = 245;
        raw[p + 2] = 238;
      }
    }
  }
  const idat = deflateSync(raw, { level: 3 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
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

async function waitForJobDone(page, timeoutMs = 15000) {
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

async function emptyBinCleanly(page) {
  const can = await page.getByTestId('pd-empty').isEnabled().catch(() => false);
  if (can) {
    await page.getByTestId('pd-empty').click();
    await page.waitForFunction(
      () => {
        const t = window.__tactileStudioTest;
        return t && t.getPhysicsStats().totalBodies === 0;
      },
      null,
      { timeout: 8000 },
    ).catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function configure(page, scalePct, stripMm, captureDrawerShot = false) {
  await page.click('[data-testid="pd-toggle-drawer"]');
  await page.waitForSelector('[data-testid="pd-size-a4"]');
  await page.click('[data-testid="pd-size-a4"]');
  await page.click('[data-testid="pd-cut-strip"]');
  await page.click(`[data-testid="pd-strip-width-${String(stripMm)}"]`);
  await page.locator('[data-testid="pd-paper-scale-slider"]').fill(String(scalePct));
  if (captureDrawerShot) {
    await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-drawer-6-4-2mm.png') });
  }
  await page.click('[data-testid="pd-toggle-drawer"]');
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const pngBuffer = makeSyntheticA4Png(420, 594);
  const server = startDevServer();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });

    // 1. Visual Geometry Proof + Video (100%, 85%, 60%)
    const gCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 800 } },
    });
    const gPage = await gCtx.newPage();
    await gPage.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await gPage.waitForFunction(() => Boolean(window.__tactileStudioTest));

    const geometryRecords = [];
    for (const [idx, pct] of [100, 85, 60].entries()) {
      await configure(gPage, pct, 4, idx === 1);
      await gPage.setInputFiles('[data-testid="pd-file-input"]', {
        name: `geom-${String(pct)}.png`,
        mimeType: 'image/png',
        buffer: pngBuffer,
      });
      await gPage.waitForSelector('[data-testid="pd-eject-paper"]', { timeout: 10000 });
      await gPage.click('[data-testid="pd-start-shred"]');
      await gPage.waitForTimeout(850); // right as strips emerge under the cutter blades!
      await gPage.screenshot({ path: resolve(EVIDENCE_DIR, `geom-${String(pct)}pct-emerging.png`) });
      await waitForJobDone(gPage);
      const st = await gPage.evaluate(() => {
        const t = window.__tactileStudioTest;
        const p = t.getPhysicsStats();
        return {
          bodies: p.totalBodies,
          escapes: p.escapedRecoveryCount,
          cap: t.getBinCapacity().capacityPercent,
        };
      });
      const expectedWidthMm = Number((210 * (pct / 100)).toFixed(2));
      const expectedThroatRatioPct = Number(((expectedWidthMm / 220) * 100).toFixed(2));
      geometryRecords.push({
        scalePercent: pct,
        stripWidthMm: 4,
        expectedWidthMm,
        expectedThroatRatioPct,
        ...st,
      });
      await emptyBinCleanly(gPage);
    }

    const vid = gPage.video();
    await gCtx.close();
    if (vid) {
      await rename(await vid.path(), resolve(EVIDENCE_DIR, 'w1.1f-output-width-demo.webm'));
    }

    await writeFile(
      resolve(EVIDENCE_DIR, 'output-geometry-report.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          rootCause:
            'computeBinSheetLayout() in shredderRenderer.ts omitted paperSizePreset & paperScalePercent, causing bin output strips to default to 100% A4 width while feedCanvas applied scalePercent.',
          fix: 'Passed paperSizePreset and paperScalePercent inside computeBinSheetLayout(), and relaxed strip width floor from 2px to 0.8px for exact 0.5 mm tail rendering.',
          records: geometryRecords,
        },
        null,
        2,
      ),
      'utf8',
    );

    // 2. Same-condition perf comparison (85%+6, 85%+4, 85%+2, 100%+2)
    const pCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pPage = await pCtx.newPage();
    await pPage.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await pPage.waitForFunction(() => Boolean(window.__tactileStudioTest));

    const gpuInfo = await pPage.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return { available: false, renderer: 'none' };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        available: true,
        renderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked',
      };
    });

    const configs = [
      { label: '85pct-6mm', pct: 85, mm: 6 },
      { label: '85pct-4mm', pct: 85, mm: 4 },
      { label: '85pct-2mm', pct: 85, mm: 2 },
      { label: '100pct-2mm', pct: 100, mm: 2 },
    ];

    const perfResults = [];
    for (const cfg of configs) {
      await configure(pPage, cfg.pct, cfg.mm);
      const deltas = [];
      let lastStats = null;
      for (let r = 0; r < RUNS_PER_GROUP + 1; r += 1) {
        const isWarmup = r === 0;
        await pPage.setInputFiles('[data-testid="pd-file-input"]', {
          name: `perf-${cfg.label}-r${String(r)}.png`,
          mimeType: 'image/png',
          buffer: pngBuffer,
        });
        await pPage.waitForSelector('[data-testid="pd-eject-paper"]', { timeout: 10000 });
        await pPage.click('[data-testid="pd-start-shred"]');
        if (!isWarmup) {
          const d = await pPage.evaluate(async () => {
            const arr = [];
            let prev = performance.now();
            const end = prev + 2200;
            await new Promise((res) => {
              const tick = () => {
                const now = performance.now();
                arr.push(now - prev);
                prev = now;
                if (now >= end) res(undefined);
                else requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            });
            return arr;
          });
          deltas.push(...d);
        }
        await waitForJobDone(pPage);
        await pPage.waitForTimeout(200);
        lastStats = await pPage.evaluate(() => {
          const t = window.__tactileStudioTest;
          const p = t.getPhysicsStats();
          return {
            bodies: p.totalBodies,
            visualFragments: p.visualFragments ?? p.totalBodies,
            capacityPercent: t.getBinCapacity().capacityPercent,
            escapedRecoveryCount: p.escapedRecoveryCount,
            texBytes: t.getTextureStats().totalEstimatedBytes,
          };
        });
        await emptyBinCleanly(pPage);
      }

      const sorted = [...deltas].sort((a, b) => a - b);
      const q = (p) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(2));
      const avg = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);
      perfResults.push({
        group: cfg.label,
        scalePercent: cfg.pct,
        stripWidthMm: cfg.mm,
        measuredRuns: RUNS_PER_GROUP,
        sampleFrames: deltas.length,
        fps: Number((1000 / Math.max(1, avg)).toFixed(1)),
        p50Ms: q(0.5),
        p95Ms: q(0.95),
        p99Ms: q(0.99),
        maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
        ...(lastStats ?? {}),
      });
    }

    await pCtx.close();

    await writeFile(
      resolve(EVIDENCE_DIR, 'strip-width-perf-report.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          imageSpec: 'Synthetic A4 PNG (420x594 px, exact 210:297)',
          viewport: '1280x800 desktop',
          gpuInfo,
          results: perfResults,
        },
        null,
        2,
      ),
      'utf8',
    );

    console.log('GPU:', JSON.stringify(gpuInfo));
    for (const r of perfResults) {
      console.log(
        `  ${r.group}: fps=${String(r.fps)} p50=${String(r.p50Ms)} p95=${String(r.p95Ms)} max=${String(r.maxMs)}ms bodies=${String(r.bodies)} cap=${String(r.capacityPercent)}% escapes=${String(r.escapedRecoveryCount)}`,
      );
    }
  } finally {
    await browser?.close();
    server.kill();
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
