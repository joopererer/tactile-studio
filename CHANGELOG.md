# Changelog

All notable changes to Tactile Studio are documented in this file.

## [0.2.0] — Release Candidate (Staging / Pre-Release)

> **Status**: Final release candidate prepared for online staging verification. Formal Git tag `v0.2.0` and GitHub Release will be created only after human online acceptance on PC and Android.

### Added
- **Tactile Studio Web Shell**: Minimal studio home (`/`) with lazy-loaded simulator entry (`/play/shredly`) and bilingual Chinese / English UI toggle.
- **Shredly Web Flagship Simulator** (core frozen, pure local-memory simulation):
  - Responsive **HMI A/B** fusion layout with PC / Android zero-scroll primary controls (`visualViewport` height adaptation).
  - **220 mm** virtual feed slot with **A4** max fit preset (`Auto / A4 / ISO B5 / A5 / A6 / 4×6"`), default **85%** paper scale (`60%–100%`), and strict aspect-ratio preservation.
  - **P1 flexible paper strips** with continuous twist, material stiffness differentiation (5 paper materials), and matte paper backing.
  - Lightweight **2.5D feed bend** and aligned toothed-roller feed slot entry.
  - Three cutting modes: **Strip** (`6 / 4 / 2 mm` selectable width, default `4 mm`; legacy `10 mm` retained internally for backward compatibility), **Cross-cut**, and **Micro-cut**.
  - Multi-image pending queue with sequential auto-feeding, active/paused card thumbnails, and single-item removal.
  - Interactive bin controls: **Shake**, **Compact**, and **Empty Bin**.
  - **28 deterministic Web Audio API** procedural sound effects with continuous 0–100% volume control and safe user-gesture audio unlock.
- **Offline-First PWA**:
  - Build-time versioned precache manifest (`tactile-studio-shell-<sha256-12>`) including lazy-loaded `/play/shredly` chunks.
  - **Safe multi-window update policy**: no forced `skipWaiting()` takeover or `controllerchange` auto-reload; each Service Worker version reads/writes only its own cache and waits for all old clients to exit before activating.
  - Five-surface privacy guarantee verified in automated tests: zero user image persistence across Cache Storage, `localStorage`, `sessionStorage`, `IndexedDB`, or outbound network requests.
- **Cloudflare Workers Static Assets Deployment Config**: Added `wrangler.jsonc` and `public/_headers` with SPA navigation fallback, cache revalidation rules, and security/CSP headers.
- **Open-Source Release Preparation**: Added MIT `LICENSE`, `THIRD_PARTY_LICENSES.md`, `ASSET_LICENSES.md`, English & Simplified Chinese READMEs, and curated product documentation under `docs/`.

### Known Notes
- Under high-density `2 mm` / `4 mm` stacking, Matter.js soft-solver floor settling may trigger rare `floor` recovery events (zero side-wall escapes observed in baseline tests; documented in `docs/KNOWN_ISSUES.md`).
- iOS / iPadOS Safari and desktop Firefox remain `PENDING` real-device verification.
