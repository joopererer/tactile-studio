import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP_ROOT = path.join(ROOT, 'test-results', 'w27b-cache-tests');
const EVIDENCE_DIR = path.join(ROOT, 'docs', 'evidence', 'w2.7b');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function extractCacheName(outDir) {
  const txt = fs.readFileSync(path.join(outDir, 'sw.js'), 'utf8');
  const m = txt.match(/const CACHE_NAME = '([^']+)';/);
  if (!m) throw new Error(`CACHE_NAME not found in ${outDir}/sw.js`);
  return m[1];
}

function buildWithPublicOverride(label, overrideFn) {
  const outDir = path.join(TMP_ROOT, label);
  fs.rmSync(outDir, { recursive: true, force: true });
  const backup = new Map();
  try {
    if (overrideFn) overrideFn(backup);
    execSync(`npx vite build --outDir "${outDir}"`, {
      cwd: ROOT,
      stdio: 'pipe',
    });
    return { outDir, cacheName: extractCacheName(outDir) };
  } finally {
    for (const [filePath, originalContent] of backup.entries()) {
      fs.writeFileSync(filePath, originalContent, 'utf8');
    }
  }
}

function createSwitchableServer(initialDir) {
  let activeDir = initialDir;
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    let filePath = path.join(activeDir, pathname === '/' ? 'index.html' : pathname);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (pathname.startsWith('/assets/')) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      filePath = path.join(activeDir, 'index.html');
    }
    const ext = path.extname(filePath);
    const headers = { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' };
    if (pathname === '/sw.js' || ext === '.html' || pathname === '/manifest.webmanifest') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    } else if (pathname.startsWith('/assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
  return {
    setDir(d) {
      activeDir = d;
    },
    listen() {
      return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

async function run() {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  try {
    console.log('[1/4] Testing deterministic build cache fingerprints...');
    const base1 = buildWithPublicOverride('base-1');
    const base2 = buildWithPublicOverride('base-2');
    assert(base1.cacheName === base2.cacheName, `Identical builds must match: ${base1.cacheName} vs ${base2.cacheName}`);
    console.log(`  PASS Reproducible: ${base1.cacheName}`);

    const swOnly = buildWithPublicOverride('sw-only', (backup) => {
      const p = path.join(ROOT, 'public', 'sw.js');
      const orig = fs.readFileSync(p, 'utf8');
      backup.set(p, orig);
      fs.writeFileSync(p, `${orig}\n// W2.7b sw-only cache fingerprint probe\n`, 'utf8');
    });
    assert(swOnly.cacheName !== base1.cacheName, 'SW-only edit MUST change CACHE_NAME');
    console.log(`  PASS SW-only change: ${base1.cacheName} -> ${swOnly.cacheName}`);

    const manifestOnly = buildWithPublicOverride('manifest-only', (backup) => {
      const p = path.join(ROOT, 'public', 'manifest.webmanifest');
      const orig = fs.readFileSync(p, 'utf8');
      backup.set(p, orig);
      fs.writeFileSync(p, orig.replace('"Tactile"', '"Tactile Studio Test"'), 'utf8');
    });
    assert(manifestOnly.cacheName !== base1.cacheName, 'Manifest-only edit MUST change CACHE_NAME');
    console.log(`  PASS Manifest-only change: ${base1.cacheName} -> ${manifestOnly.cacheName}`);

    const iconOnly = buildWithPublicOverride('icon-only', (backup) => {
      const p = path.join(ROOT, 'public', 'icons', 'icon-192.svg');
      const orig = fs.readFileSync(p, 'utf8');
      backup.set(p, orig);
      fs.writeFileSync(p, `${orig}\n<!-- icon-probe -->\n`, 'utf8');
    });
    assert(iconOnly.cacheName !== base1.cacheName, 'Icon-only edit MUST change CACHE_NAME');
    console.log(`  PASS Icon-only change: ${base1.cacheName} -> ${iconOnly.cacheName}`);

    // Create fail build (missing precached asset)
    const failDir = path.join(TMP_ROOT, 'fail-build');
    fs.cpSync(swOnly.outDir, failDir, { recursive: true });
    const failSwPath = path.join(failDir, 'sw.js');
    let failSw = fs.readFileSync(failSwPath, 'utf8');
    failSw = failSw.replace(
      /const CACHE_NAME = '[^']+';/,
      "const CACHE_NAME = 'tactile-studio-shell-faildeadbeef';",
    );
    failSw = failSw.replace(
      /const EXTRA_PRECACHE_ASSETS = \[/,
      'const EXTRA_PRECACHE_ASSETS = ["/assets/intentionally-missing.js",',
    );
    fs.writeFileSync(failSwPath, failSw, 'utf8');

    console.log('[2/4] Testing live multi-window SW-only update (base -> sw-only)...');
    const srv = createSwitchableServer(base1.outDir);
    const origin = await srv.listen();
    const browser = await chromium.launch({ headless: true });
    let swOnlyResult;
    let failCleanupResult;

    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const win1 = await context.newPage();
      await win1.goto(`${origin}/`);
      await win1.waitForSelector('[data-testid="studio-home"]');
      await win1.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', () => r(), { once: true }));
        }
        window.__w27bAlive = 'SW_ONLY_WIN1_ALIVE';
      });

      // Switch to SW-only updated build
      srv.setDir(swOnly.outDir);
      const win2 = await context.newPage();
      await win2.goto(`${origin}/`);
      await win2.waitForSelector('[data-testid="pwa-update-banner"]', { timeout: 15000 });

      const bothOpen = await win2.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration('/');
        return { hasWaiting: Boolean(reg?.waiting), cacheKeys: (await caches.keys()).sort() };
      });
      const win1Alive = await win1.evaluate(() => window.__w27bAlive);
      assert(win1Alive === 'SW_ONLY_WIN1_ALIVE', 'Win1 MUST NOT reload on SW-only update');
      assert(bothOpen.hasWaiting, 'SW-only update MUST wait while Win1 is open');
      assert(bothOpen.cacheKeys.includes(base1.cacheName), 'Old cache MUST remain while Win1 open');
      assert(bothOpen.cacheKeys.includes(swOnly.cacheName), 'New SW-only cache MUST be isolated');

      // Close both windows -> open Win3 -> SW-only activates cleanly
      await win1.close();
      await win2.close();
      await new Promise((r) => setTimeout(r, 400));

      const win3 = await context.newPage();
      await win3.goto(`${origin}/`);
      await win3.waitForFunction(
        async (expected) => {
          const reg = await navigator.serviceWorker.getRegistration('/');
          const keys = await caches.keys();
          return Boolean(reg?.active && !reg?.waiting && keys.length === 1 && keys[0] === expected);
        },
        swOnly.cacheName,
        { timeout: 15000 },
      );

      // Verify offline launch works on SW-only activated build
      await context.setOffline(true);
      await win3.goto(`${origin}/play/shredly`);
      await win3.waitForSelector('[data-testid="shredly-plan-d"]', { timeout: 10000 });
      await context.setOffline(false);

      swOnlyResult = { status: 'PASS', bothOpen, activeAfterExit: swOnly.cacheName };
      console.log('  PASS SW-only multi-window update & offline cold start');

      console.log('[3/4] Testing failed install self-cleanup...');
      srv.setDir(failDir);
      const failState = await win3.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration('/');
        try {
          await reg?.update();
        } catch {
          // expected
        }
        await new Promise((r) => setTimeout(r, 1500));
        return {
          hasActive: Boolean(reg?.active),
          hasWaiting: Boolean(reg?.waiting),
          cacheKeys: (await caches.keys()).sort(),
        };
      });
      assert(failState.hasActive, 'Healthy SW MUST remain active');
      assert(!failState.hasWaiting, 'Failed SW MUST NOT enter waiting');
      assert(failState.cacheKeys.includes(swOnly.cacheName), 'Healthy cache MUST stay intact');
      assert(
        !failState.cacheKeys.includes('tactile-studio-shell-faildeadbeef'),
        `Failed install MUST clean up its own cache entry, got: ${JSON.stringify(failState.cacheKeys)}`,
      );
      failCleanupResult = { status: 'PASS', ...failState };
      console.log('  PASS Failed install cleaned up ONLY its own cache entry');
    } finally {
      await browser.close();
      await srv.close();
    }

    const report = {
      timestamp: new Date().toISOString(),
      reproducible: { status: 'PASS', cacheA: base1.cacheName, cacheB: base2.cacheName },
      swOnlyHash: { status: 'PASS', from: base1.cacheName, to: swOnly.cacheName },
      manifestOnlyHash: { status: 'PASS', from: base1.cacheName, to: manifestOnly.cacheName },
      iconOnlyHash: { status: 'PASS', from: base1.cacheName, to: iconOnly.cacheName },
      swOnlyMultiWindowUpdate: swOnlyResult,
      failedInstallSelfCleanup: failCleanupResult,
    };
    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'pwa-cache-version-report.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    console.log('[4/4] Saved docs/evidence/w2.7b/pwa-cache-version-report.json');
  } finally {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
