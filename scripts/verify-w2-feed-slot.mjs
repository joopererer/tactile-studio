import { spawn } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const OUT_DIR = resolve(ROOT, 'docs/evidence/w2/feed-slot-polish');
const MODE = process.argv[2] === 'before' ? 'before' : 'after';
const PORT = 4205;
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;

function startPreview() {
  return spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore', shell: process.platform === 'win32' },
  );
}

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
  await mkdir(OUT_DIR, { recursive: true });
  const srv = startPreview();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });

    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      ...(MODE === 'after' ? { recordVideo: { dir: OUT_DIR, size: { width: 1280, height: 800 } } } : {}),
    });
    const p = await ctx.newPage();
    await p.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await p.waitForSelector('[data-testid="pd-load-sample"]');

    // Desktop loaded (standby)
    await p.click('[data-testid="pd-load-sample"]');
    await p.waitForTimeout(250);
    await p.screenshot({ path: resolve(OUT_DIR, `${MODE}-desktop-standby.png`) });

    // Desktop mid-feed (right as paper enters toothed roller slot)
    await p.click('[data-testid="pd-start-shred"]');
    await p.waitForTimeout(750);
    await p.screenshot({ path: resolve(OUT_DIR, `${MODE}-desktop-feeding.png`) });

    if (MODE === 'after') {
      // Pause briefly for crisp inspection in video, then resume to complete
      await p.click('[data-testid="pd-start-shred"]');
      await p.waitForTimeout(450);
      await p.click('[data-testid="pd-start-shred"]');
      await p.waitForTimeout(2800);
      const vid = p.video();
      await ctx.close();
      if (vid) {
        await rename(await vid.path(), resolve(OUT_DIR, 'after-feed-slot-demo.webm'));
      }

      // Mobile 390x620 mid-feed
      const mCtx = await browser.newContext({ viewport: { width: 390, height: 620 } });
      const mp = await mCtx.newPage();
      await mp.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
      await mp.click('[data-testid="pd-dock-sample"]');
      await mp.waitForTimeout(250);
      await mp.click('[data-testid="pd-start-shred"]');
      await mp.waitForTimeout(750);
      await mp.screenshot({ path: resolve(OUT_DIR, 'after-mobile-390x620-feeding.png') });
      await mCtx.close();
    } else {
      await ctx.close();
    }
    console.log(`Captured ${MODE} feed-slot evidence.`);
  } finally {
    await browser?.close();
    srv.kill();
    process.exit(0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
