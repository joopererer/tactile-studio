import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1d');
const PORT = 4197;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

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

async function waitForJobDone(page, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const done = await page.evaluate(() => {
      const t = window.__tactileStudioTest;
      if (!t) return false;
      const s = t.getJobState();
      return s === 'completed' || s === null;
    });
    if (done) return;
    await page.waitForTimeout(150);
  }
}

async function measureMode(page, mode, stripWidthMm, screenshotName) {
  // Open drawer, pick cut mode + strip width, close drawer
  await page.click('[data-testid="pd-toggle-drawer"]');
  await page.waitForSelector(`[data-testid="pd-cut-${mode}"]`);
  await page.click(`[data-testid="pd-cut-${mode}"]`);
  if (mode === 'strip' && stripWidthMm) {
    await page.waitForSelector(`[data-testid="pd-strip-width-${String(stripWidthMm)}"]`);
    await page.click(`[data-testid="pd-strip-width-${String(stripWidthMm)}"]`);
    if (stripWidthMm === 10 && screenshotName === 'strip-width-10mm.png') {
      await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-strip-width-drawer.png') });
    }
  }
  await page.click('[data-testid="pd-toggle-drawer"]');

  // Ensure idle & load sample
  const hasIdle = await page.getByTestId('pd-load-sample').isVisible().catch(() => false);
  if (hasIdle) {
    await page.click('[data-testid="pd-load-sample"]');
  } else {
    await page.click('[data-testid="pd-start-shred"]');
  }
  await page.waitForTimeout(220);

  if (stripWidthMm === 10) {
    await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-feed-back-curl.png') });
  }

  // Start shredding
  await page.click('[data-testid="pd-start-shred"]');
  await page.waitForTimeout(650);

  if (stripWidthMm === 10) {
    await page.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-active-queue-thumb.png') });
  }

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

  await waitForJobDone(page);
  await page.waitForTimeout(300);
  if (screenshotName) {
    await page.screenshot({ path: resolve(EVIDENCE_DIR, screenshotName) });
  }

  const stats = await page.evaluate(() => {
    const t = window.__tactileStudioTest;
    const p = t.getPhysicsStats();
    const cap = t.getBinCapacity();
    return {
      bodies: p.totalBodies,
      visualFragments: p.visualFragments ?? p.totalBodies,
      escapedRecoveryCount: p.escapedRecoveryCount,
      escapeEvents: p.escapeEvents ?? [],
      capacityPercent: cap.capacityPercent,
      texBytes: t.getTextureStats().totalEstimatedBytes,
    };
  });

  // Clean bin for identical starting condition across modes
  const canEmpty = await page.getByTestId('pd-empty').isEnabled().catch(() => false);
  if (canEmpty) {
    await page.click('[data-testid="pd-empty"]');
    await page.waitForTimeout(850);
  }

  const sorted = [...deltas].sort((a, b) => a - b);
  const pct = (q) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0).toFixed(2));
  const avg = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);

  return {
    mode,
    stripWidthMm: stripWidthMm ?? null,
    sampleFrames: deltas.length,
    fps: Number((1000 / Math.max(1, avg)).toFixed(1)),
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    p99Ms: pct(0.99),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
    longFramesOver50Ms: deltas.filter((x) => x > 50).length,
    ...stats,
  };
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServer();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__tactileStudioTest));

    const results = [];
    results.push(await measureMode(page, 'strip', 10, 'strip-width-10mm.png'));
    results.push(await measureMode(page, 'strip', 6, 'strip-width-6mm.png'));
    results.push(await measureMode(page, 'strip', 4, 'strip-width-4mm.png'));
    results.push(await measureMode(page, 'cross', null, null));
    results.push(await measureMode(page, 'micro', null, null));
    await ctx.close();

    // Mobile 390x620 active thumbnail check
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 620 } });
    const mPage = await mCtx.newPage();
    await mPage.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('[data-testid="pd-dock-sample"]');
    await mPage.click('[data-testid="pd-dock-sample"]');
    await mPage.waitForTimeout(200);
    await mPage.click('[data-testid="pd-start-shred"]');
    await mPage.waitForTimeout(600);
    await mPage.screenshot({ path: resolve(EVIDENCE_DIR, 'mobile-390x620-active-thumb.png') });
    await mCtx.close();

    const report = {
      generatedAt: new Date().toISOString(),
      viewport: '1280x800 desktop (same-condition sequential run)',
      buildMode: 'vite-dev (with VITE_ENABLE_TEST_HOOKS=true)',
      comparisons: results,
    };

    await writeFile(
      resolve(EVIDENCE_DIR, 'w1.1d-perf-comparison.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('W1.1d comparison complete:');
    for (const r of results) {
      console.log(
        `  ${r.mode}${r.stripWidthMm ? `-${String(r.stripWidthMm)}mm` : ''}: fps=${String(r.fps)} p95=${String(r.p95Ms)}ms max=${String(r.maxMs)}ms bodies=${String(r.bodies)} cap=${String(r.capacityPercent)}% escapes=${String(r.escapedRecoveryCount)}`,
      );
    }
  } finally {
    await browser?.close();
    server.kill();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
