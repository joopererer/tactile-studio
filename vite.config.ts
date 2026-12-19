import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function tactilePwaPrecachePlugin(): Plugin {
  let outDir = path.resolve(import.meta.dirname, 'dist');
  return {
    name: 'tactile-pwa-precache',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      const assetsDir = path.join(outDir, 'assets');
      if (!fs.existsSync(swPath) || !fs.existsSync(assetsDir)) return;

      const assetFiles = fs
        .readdirSync(assetsDir)
        .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
        .sort()
        .map((f) => `/assets/${f}`);

      const hash = crypto.createHash('sha256');
      for (const rel of assetFiles) {
        hash.update(rel);
        hash.update(fs.readFileSync(path.join(outDir, rel.slice(1))));
      }
      const shortHash = hash.digest('hex').slice(0, 12);
      const cacheName = `tactile-studio-shell-${shortHash}`;

      let swSource = fs.readFileSync(swPath, 'utf8');
      swSource = swSource.replace(
        /const CACHE_NAME = '[^']+';/,
        `const CACHE_NAME = '${cacheName}';`,
      );
      swSource = swSource.replace(
        /const EXTRA_PRECACHE_ASSETS = \[\];/,
        `const EXTRA_PRECACHE_ASSETS = ${JSON.stringify(assetFiles)};`,
      );
      fs.writeFileSync(swPath, swSource, 'utf8');
    },
  };
}

const pkg = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'),
) as { version: string };

export default defineConfig(({ mode }) => ({
  base: process.env.VITE_BASE_URL ?? '/',
  plugins: [react(), tactilePwaPrecachePlugin()],
  clearScreen: false,
  define: {
    __TACTILE_TEST_HOOKS__: JSON.stringify(
      mode !== 'production' || process.env.VITE_ENABLE_TEST_HOOKS === 'true',
    ),
    __TACTILE_LAB_ROUTES__: JSON.stringify(
      mode !== 'production' || process.env.VITE_ENABLE_W1_1A_LAB === 'true',
    ),
    __TACTILE_APP_VERSION__: JSON.stringify(
      process.env.VITE_APP_VERSION ?? pkg.version,
    ),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
}));
