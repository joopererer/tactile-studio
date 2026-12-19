import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1e');
const PORT = 4201;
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

async function runGroup(page, label, scalePercent, stripWidthMm, pngBuffer, shotName) {
  await page.click('[data-testid="pd-toggle-drawer"]');
  await page.waitForSelector('[data-testid="pd-size-a4"]');
  await page.click('[data-testid="pd-size-a4"]');
  await page.click('[data-testid="pd-cut-strip"]');
  await page.click(`[data-testid="pd-strip-width-${String(stripWidthMm)}"]`);
  // Set paper scale range input cleanly using native setter + input event
  await page.locator('[data-testid="pd-paper-scale-slider"]').fill(String(scalePercent));
  if (scalePercent === 85 && stripWidthMm === 4) {
    await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-drawer-scale-85.png') });
  }
  await page.click('[data-testid="pd-toggle-drawer"]');

  const allDeltas = [];
  let lastStats = null;
  for (let r = 0; r < RUNS_PER_GROUP + 1; r += 1) {
    const isWarmup = r === 0;
    await page.setInputFiles('[data-testid="pd-file-input"]', {
      name: `a4-${label}-run${String(r)}.png`,
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await page.waitForSelector('[data-testid="pd-eject-paper"]', { timeout: 10000 });
    await page.click('[data-testid="pd-start-shred"]');

    if (!isWarmup) {
      const deltas = await page.evaluate(async () => {
        const d = [];
        let prev = performance.now();
        const end = prev + 2200;
        await new Promise((res) => {
          const tick = () => {
            const now = performance.now();
            d.push(now - prev);
            prev = now;
            if (now >= end) res(undefined);
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        return d;
      });
      allDeltas.push(...deltas);
    }

    await waitForJobDone(page);
    await page.waitForTimeout(200);
    if (r === RUNS_PER_GROUP && shotName) {
      await page.screenshot({ path: resolve(EVIDENCE_DIR, shotName) });
    }
    lastStats = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      const p = t.getPhysicsStats();
      const cap = t.getBinCapacity();
      return {
        bodies: p.totalBodies,
        visualFragments: p.visualFragments ?? p.totalBodies,
        escapedRecoveryCount: p.escapedRecoveryCount,
        capacityPercent: cap.capacityPercent,
        texBytes: t.getTextureStats().totalEstimatedBytes,
      };
    });
    await emptyBinCleanly(page);
  }

  const sorted = [...allDeltas].sort((a, b) => a - b);
  const pct = (q) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0).toFixed(2));
  const avg = allDeltas.reduce((s, v) => s + v, 0) / Math.max(1, allDeltas.length);

  return {
    group: label,
    scalePercent,
    stripWidthMm,
    measuredRuns: RUNS_PER_GROUP,
    sampleFrames: allDeltas.length,
    fps: Number((1000 / Math.max(1, avg)).toFixed(1)),
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    p99Ms: pct(0.99),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
    ...(lastStats ?? {}),
  };
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const pngBuffer = makeSyntheticA4Png(420, 594);
  const server = startDevServer();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

    const gpuInfo = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return { available: false, renderer: 'none' };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        available: true,
        renderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked',
      };
    });

    const groups = [];
    groups.push(await runGroup(page, 'A-100pct-10mm', 100, 10, pngBuffer, 'group-A-100pct-10mm.png'));
    groups.push(await runGroup(page, 'B-100pct-4mm', 100, 4, pngBuffer, 'group-B-100pct-4mm.png'));
    groups.push(await runGroup(page, 'C-85pct-10mm', 85, 10, pngBuffer, 'group-C-85pct-10mm.png'));
    groups.push(await runGroup(page, 'D-85pct-4mm', 85, 4, pngBuffer, 'group-D-85pct-4mm.png'));
    await ctx.close();

    // Mobile 390x620 default 85% screenshot
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 620 } });
    const mPage = await mCtx.newPage();
    await mPage.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await mPage.setInputFiles('[data-testid="pd-file-input"]', {
      name: 'a4-mobile-85.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });
    await mPage.waitForSelector('[data-testid="pd-eject-paper"]', { timeout: 10000 });
    await mPage.waitForTimeout(250);
    await mPage.screenshot({ path: resolve(EVIDENCE_DIR, 'mobile-390x620-a4-85pct.png') });
    await mCtx.close();

    const report = {
      generatedAt: new Date().toISOString(),
      imageSpec: 'Synthetic A4 PNG (420x594 px, exact 210:297 aspect ratio, identical buffer across all 4 groups)',
      viewport: '1280x800 desktop (deviceScaleFactor=1)',
      gpuInfo,
      groups,
    };

    await writeFile(
      resolve(EVIDENCE_DIR, 'paper-scale-comparison.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('GPU:', JSON.stringify(gpuInfo));
    for (const g of groups) {
      console.log(
        `  ${g.group}: fps=${String(g.fps)} p50=${String(g.p50Ms)} p95=${String(g.p95Ms)} max=${String(g.maxMs)}ms bodies=${String(g.bodies)} cap=${String(g.capacityPercent)}% escapes=${String(g.escapedRecoveryCount)}`,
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
