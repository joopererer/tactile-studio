# Development Guide

## Prerequisites

- Node.js 20+ (verified with Node `v22.18.0`)
- npm

## Setup & Local Commands

```bash
# 1. Install locked dependencies
npm ci

# 2. Start local dev server (binds to 127.0.0.1:5173; Service Worker disabled in dev)
npm run dev

# 3. Build production bundle (runs TypeScript strict check + Vite build)
npm run build

# 4. Preview production build locally (enables Service Worker & PWA install testing)
npm run preview
```

## Verification Suite

| Command | Purpose |
|---|---|
| `npm run typecheck` | Strict TypeScript checking (`tsconfig.json` & `tsconfig.node.json`) |
| `npm run lint` | ESLint type-aware linting |
| `npm test` | Vitest unit & integration test suite |
| `npm run build` | Production build to `dist/` with versioned SW precache injection |
| `npm run test:e2e` | Playwright E2E suite against production preview (includes full offline & privacy checks) |
| `node scripts/verify-w2-7-pwa-update.mjs` | Multi-window A/B Service Worker update safety verification |
| `node scripts/check-core-fingerprint.mjs` | Verifies the frozen 40-file `src/simulators/shredly/` SHA-256 fingerprint |

## LAN Testing (Trusted Wi-Fi Only)

- `npm run dev:lan` / `npm run preview:lan` bind temporarily to `0.0.0.0`.
- Stop immediately with `Ctrl + C` after testing.
- Note: Mobile PWA installation and Service Worker registration require `localhost` (e.g., via `adb reverse tcp:4173 tcp:4173` on Android) or trusted HTTPS.

## Important Rules

- `src/simulators/shredly/` is currently frozen at `v0.2.0`. Always run `node scripts/check-core-fingerprint.mjs` before and after any repository change.
- Never commit secrets, `.env.local`, `.dev.vars`, or personal test images.
- Keep tests grounded in synthetically generated media only.
