import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1c');
const PORT = 4196;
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

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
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

async function measureBoxes(page) {
  return page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Number(r.x.toFixed(2)),
        y: Number(r.y.toFixed(2)),
        width: Number(r.width.toFixed(2)),
        height: Number(r.height.toFixed(2)),
      };
    };
    return {
      machine: pick('.pd-machine'),
      feed: pick('[data-testid="pd-feed-zone"]'),
      head: pick('.pd-head'),
      slot: pick('.pd-slot-bezel'),
      bin: pick('.pd-bin'),
      dock: pick('[data-testid="pd-thumb-dock"]'),
      hud: pick('[data-testid="pd-feed-status"]'),
      idleStrip: pick('.pd-idle-strip'),
    };
  });
}

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServer();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });

    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dPage = await desktopCtx.newPage();
    await dPage.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await dPage.waitForSelector('[data-testid="shredly-plan-d"]');
    const desktopEmpty = await measureBoxes(dPage);
    await dPage.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-idle.png') });

    await dPage.click('[data-testid="pd-load-sample"]');
    await dPage.waitForSelector('[data-testid="pd-eject-paper"]');
    await dPage.waitForTimeout(250);
    const desktopLoaded = await measureBoxes(dPage);
    await dPage.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-loaded.png') });

    await dPage.click('[data-testid="pd-toggle-drawer"]');
    await dPage.waitForSelector('[data-testid="pd-side-drawer"]');
    await dPage.waitForTimeout(150);
    const desktopDrawer = await measureBoxes(dPage);
    await dPage.screenshot({ path: resolve(EVIDENCE_DIR, 'desktop-drawer-paper-sizes.png') });
    await dPage.click('[data-testid="pd-toggle-drawer"]');
    await dPage.click('[data-testid="pd-eject-paper"]');
    await dPage.waitForTimeout(150);
    const desktopCleared = await measureBoxes(dPage);

    // Quick active perf measurement (single strip shred)
    await dPage.click('[data-testid="pd-load-sample"]');
    await dPage.waitForSelector('[data-testid="pd-start-shred"]');
    await dPage.click('[data-testid="pd-start-shred"]');
    const frameDeltas = await dPage.evaluate(async () => {
      const deltas = [];
      let prev = performance.now();
      const end = prev + 2800;
      await new Promise((res) => {
        const tick = () => {
          const now = performance.now();
          deltas.push(now - prev);
          prev = now;
          if (now >= end) res(undefined);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return deltas;
    });
    const sorted = [...frameDeltas].sort((a, b) => a - b);
    const pct = (p) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(2));
    const avgDt = frameDeltas.reduce((s, v) => s + v, 0) / Math.max(1, frameDeltas.length);
    const quickPerf = {
      sampleFrames: frameDeltas.length,
      fps: Number((1000 / Math.max(1, avgDt)).toFixed(1)),
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      p99Ms: pct(0.99),
      maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
      longFramesOver50Ms: frameDeltas.filter((d) => d > 50).length,
    };
    await desktopCtx.close();

    // Mobile screenshots & short viewport measurements
    const mobileReports = {};
    for (const vp of [
      { width: 390, height: 844, name: 'mobile-390x844' },
      { width: 390, height: 620, name: 'mobile-390x620' },
      { width: 360, height: 520, name: 'mobile-360x520' },
      { width: 320, height: 480, name: 'mobile-320x480' },
    ]) {
      const mCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const mPage = await mCtx.newPage();
      await mPage.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await mPage.waitForSelector('[data-testid="pd-thumb-dock"]');
      mobileReports[vp.name] = await measureBoxes(mPage);
      if (vp.name === 'mobile-390x620' || vp.name === 'mobile-360x520') {
        await mPage.screenshot({ path: resolve(EVIDENCE_DIR, `${vp.name}-idle.png`) });
      }
      if (vp.name === 'mobile-390x620') {
        await mPage.goto(`${BASE_URL}/play/shredly?vpdiag=1`, { waitUntil: 'networkidle' });
        await mPage.waitForSelector('[data-testid="pd-vp-diag"]');
        await mPage.screenshot({ path: resolve(EVIDENCE_DIR, 'mobile-390x620-vpdiag.png') });
      }
      await mCtx.close();
    }

    const report = {
      generatedAt: new Date().toISOString(),
      buildMode: 'vite-dev (with VITE_ENABLE_TEST_HOOKS=true for diag capture)',
      desktopGeometry: {
        empty: desktopEmpty,
        loaded: desktopLoaded,
        drawerOpen: desktopDrawer,
        cleared: desktopCleared,
      },
      mobileShortViewports: mobileReports,
      quickActivePerfStrip: quickPerf,
    };

    await writeFile(
      resolve(EVIDENCE_DIR, 'w1.1c-verification.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('W1.1c verification artifacts saved:', JSON.stringify(quickPerf));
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
