import { expect, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';

interface ManifestJson {
  name?: string;
  short_name?: string;
  display?: string;
  start_url?: string;
  scope?: string;
  icons?: Array<{ src: string; sizes: string; purpose?: string }>;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePng(width = 120, height = 160): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((1 + width * 3) * height, 200);
  for (let y = 0; y < height; y += 1) raw[y * (1 + width * 3)] = 0;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('W2.6 manifest, icons, and build-time versioned Service Worker contract', async ({ request }) => {
  const manifestRes = await request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  const manifest = (await manifestRes.json()) as ManifestJson;
  expect(manifest.name).toBe('Tactile Studio');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.scope).toBe('/');

  const icons = manifest.icons ?? [];
  expect(icons.some((i) => i.sizes === '192x192')).toBe(true);
  expect(icons.some((i) => i.sizes === '512x512')).toBe(true);
  expect(icons.some((i) => i.purpose === 'maskable')).toBe(true);
  for (const icon of icons) {
    const res = await request.get(icon.src);
    expect(res.status(), `Icon failed to load: ${icon.src}`).toBe(200);
  }

  const swRes = await request.get('/sw.js');
  expect(swRes.status()).toBe(200);
  const swText = await swRes.text();
  const swCode = swText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  // Safe multi-window update policy (W2.7a): NEVER force skipWaiting() takeover
  expect(swCode).not.toContain('skipWaiting');
  expect(swCode).not.toContain('SKIP_WAITING');
  // Strict per-version cache isolation: no unscoped global caches.match()
  expect(swCode).toContain('caches.open(CACHE_NAME)');
  expect(swCode).not.toMatch(/\bcaches\.match\(/);
  // Versioned cache name injected at build time (NOT static v1)
  expect(swText).toMatch(/tactile-studio-shell-[0-9a-f]{12}/);
  // Lazy Shredly chunk MUST be included in build-time precache manifest
  expect(swText).toContain('ShredlyPlanD-');
});

test('W2.6 TRUE full offline: visit ONLY / online -> go offline -> first visit /play/shredly -> shred -> privacy audit', async ({
  page,
  context,
}) => {
  const secretFilename = 'private-secret-receipt-test.png';
  const outboundRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (req.method() !== 'GET' || (!url.startsWith('http://127.0.0.1') && !url.startsWith('blob:') && !url.startsWith('data:'))) {
      outboundRequests.push(`${req.method()} ${url}`);
    }
  });

  // 1. Fresh context: visit ONLY / online
  await page.goto('/');
  await expect(page.locator('[data-testid="studio-home"]')).toBeVisible();
  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((res) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          res();
        }, { once: true });
      });
    }
    return Boolean(reg.active && navigator.serviceWorker.controller);
  });
  expect(swReady).toBe(true);

  // 2. Cut network BEFORE ever visiting /play/shredly
  await context.setOffline(true);

  // 3. First-time navigation to lazy /play/shredly while completely OFFLINE
  await page.goto('/play/shredly');
  await expect(page.locator('[data-testid="shredly-plan-d"]')).toBeVisible({ timeout: 10000 });

  // 4. Load local synthetic PNG & shred completely offline
  await page.setInputFiles('[data-testid="pd-file-input"]', {
    name: secretFilename,
    mimeType: 'image/png',
    buffer: makePng(120, 160),
  });
  await expect(page.locator('[data-testid="pd-eject-paper"]')).toBeVisible({ timeout: 10000 });
  await page.click('[data-testid="pd-start-shred"]');
  await page.waitForTimeout(2600);

  // 5. Refresh /play/shredly while STILL offline
  await page.goto('/play/shredly');
  await expect(page.locator('[data-testid="shredly-plan-d"]')).toBeVisible({ timeout: 10000 });
  await context.setOffline(false);

  // 6. Full 5-surface privacy audit
  const audit = await page.evaluate(async (needle) => {
    const cacheUrls: string[] = [];
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      const c = await caches.open(name);
      for (const r of await c.keys()) cacheUrls.push(r.url);
    }
    const lsKeys: string[] = [];
    let lsLeaked = false;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i) ?? '';
      lsKeys.push(k);
      const v = localStorage.getItem(k) ?? '';
      if (v.includes(needle) || v.includes('data:image')) lsLeaked = true;
    }
    let ssLeaked = false;
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i) ?? '';
      const v = sessionStorage.getItem(k) ?? '';
      if (v.includes(needle) || v.includes('data:image')) ssLeaked = true;
    }
    const idbCount =
      typeof indexedDB.databases === 'function' ? (await indexedDB.databases()).length : 0;

    return { cacheNames, cacheUrls, lsKeys, lsLeaked, ssLeaked, idbCount };
  }, secretFilename);

  expect(outboundRequests).toEqual([]);
  expect(audit.lsLeaked).toBe(false);
  expect(audit.ssLeaked).toBe(false);
  expect(audit.idbCount).toBe(0);
  for (const u of audit.cacheUrls) {
    expect(u.startsWith('blob:')).toBe(false);
    expect(u.startsWith('data:')).toBe(false);
    expect(u.includes(secretFilename)).toBe(false);
  }
});
