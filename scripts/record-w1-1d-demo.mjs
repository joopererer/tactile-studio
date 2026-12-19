import { spawn } from 'node:child_process';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const EVIDENCE_DIR = resolve(ROOT, 'docs/evidence/w1.1d');
const PORT = 4199;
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

async function run() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const server = startDevServer();
  let browser;
  try {
    await waitForServer(`${BASE_URL}/play/shredly`);
    browser = await chromium.launch({ headless: true });

    // Record real-speed WebM demo (video track; audio is Web Audio API synthetic in browser)
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: EVIDENCE_DIR, size: { width: 1280, height: 800 } },
    });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/play/shredly`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="pd-load-sample"]');

    // 1. Load tall sample -> pause briefly so 2.5D backward curl is clearly visible
    await page.click('[data-testid="pd-load-sample"]');
    await page.waitForTimeout(1000);

    // 2. Start shredding -> show active processing thumbnail + pause -> resume -> complete
    await page.click('[data-testid="pd-start-shred"]');
    await page.waitForTimeout(900);
    await page.click('[data-testid="pd-start-shred"]'); // Pause
    await page.waitForTimeout(900);
    await page.click('[data-testid="pd-start-shred"]'); // Resume
    await page.waitForTimeout(3200);

    // 3. Switch strip width to 6 mm -> shred another sample
    await page.click('[data-testid="pd-toggle-drawer"]');
    await page.waitForSelector('[data-testid="pd-strip-width-6"]');
    await page.click('[data-testid="pd-strip-width-6"]');
    await page.waitForTimeout(500);
    await page.click('[data-testid="pd-toggle-drawer"]');

    const idleVisible = await page.getByTestId('pd-load-sample').isVisible().catch(() => false);
    if (idleVisible) {
      await page.click('[data-testid="pd-load-sample"]');
    } else {
      await page.click('[data-testid="pd-start-shred"]');
    }
    await page.waitForTimeout(700);
    await page.click('[data-testid="pd-start-shred"]');
    await page.waitForTimeout(3400);

    // 4. Mobile 390x620 shot inside video
    await page.setViewportSize({ width: 390, height: 620 });
    await page.waitForTimeout(900);

    const video = page.video();
    await ctx.close();
    if (video) {
      const savedPath = await video.path();
      await rename(savedPath, resolve(EVIDENCE_DIR, 'w1.1d-final-demo-av.webm'));
    }

    await writeFile(
      resolve(EVIDENCE_DIR, 'w1.1d-demo-meta.json'),
      JSON.stringify(
        {
          file: 'w1.1d-final-demo-av.webm',
          generatedAt: new Date().toISOString(),
          note: 'Playwright Chromium recordVideo captures video-only WebM (no embedded audio track; Web Audio API is synthesized client-side during live user playback).',
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log('Recorded w1.1d-final-demo-av.webm');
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
