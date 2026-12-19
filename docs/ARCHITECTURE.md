# Tactile Studio — Architecture

Tactile Studio is a pure client-side React + TypeScript + Vite web application designed to host lightweight, tactile physics simulations with zero backend dependencies.

## High-Level Structure

```text
src/
├── app/                     # Studio shell, home page (/), router, global styles
├── studio/                  # Simulator registry and lifecycle interfaces
├── shared/                  # Cross-simulator utilities (PWA controller, gestures, audio unlock, quality)
├── simulators/
│   └── shredly/             # Flagship #1: Shredly Web (CORE FROZEN)
│       ├── assets/          # Procedural sound manifest & synthetic sample generators
│       ├── domain/          # Controller, job state machine, paper size math, file validation
│       ├── engine/          # Matter.js physics, slicer, P1 flexible strip renderer, Web Audio engine
│       ├── platform/        # Pure browser simulation bridge (zero Tauri/filesystem deletion)
│       ├── stores/          # Zustand stores (job, settings, local stats)
│       └── ui/              # Responsive HMI A/B UI components and CSS
└── tests/                   # Vitest unit & integration tests
public/
├── icons/                   # Original vector PWA icons (192, 512, maskable)
├── manifest.webmanifest     # Web App Manifest (standalone, root scope)
├── sw.js                    # Safe multi-window offline Service Worker template
└── _headers                 # Cloudflare Workers Static Assets HTTP response headers
```

## Key Technical Decisions

1. **Single-Package Local-First App**: No backend server, no database, no user account, no analytics SDK, and zero image uploads.
2. **Production Build Isolation**: Vite compile-time flags (`__TACTILE_TEST_HOOKS__`, `__TACTILE_LAB_ROUTES__`) strip all dev lab routes and diagnostic hooks from production bundles.
3. **Versioned Offline Shell**: A custom Vite plugin (`tactilePwaPrecachePlugin`) injects a SHA-256 cache name (`tactile-studio-shell-<12hex>`) and all hashed `/assets/*.{js,css}` chunks (including the lazy-loaded `ShredlyPlanD-*` bundle) into `dist/sw.js` at build time.
4. **Safe Multi-Window PWA Updates**:
   - Never calls `skipWaiting()` during install or from cross-tab messages.
   - Never calls `window.location.reload()` on `controllerchange`.
   - Each Service Worker version reads/writes only its own `caches.open(CACHE_NAME)` scope.
   - New versions remain in `waiting` until all existing tabs close, preventing lost shredding jobs, interrupted audio, or premature cache eviction.
5. **Reproducible Core Fingerprint**: `scripts/check-core-fingerprint.mjs` verifies the 40-file frozen `src/simulators/shredly/` directory matches its approved SHA-256 digest (`0d5a8f5e976319cca678dbcff46a3d81945eac0ab0e801134631c6b9a4e7183a`).
