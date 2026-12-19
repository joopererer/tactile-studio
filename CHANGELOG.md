# Changelog

All notable changes to Tactile Studio are documented in this file.

## [0.2.0] — First Public Web / PWA Release (2026-12-19)

> **Status**: **Official First Public Release** (`v0.2.0`). Verified on real **PC Chrome/Edge (7/7 PASS)** and **Android Chrome (7/7 PASS)** at [https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com).

### Added
- **Tactile Studio Brand & Web Shell**: Official landing page (`/`), bilingual English / Simplified Chinese UI, brand banner, social preview, and real-time audio+video release demo (`demo-av.mp4` & `demo.gif`).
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
  - Build-time versioned precache manifest (`tactile-studio-shell-5e6207246d82`) covering SW template, HTML shell, manifest, icons, and all built JS/CSS chunks (including lazy `/play/shredly`).
  - **Safe multi-window update policy**: no forced `skipWaiting()` takeover or `controllerchange` auto-reload; scoped per-version caches; waits for all old clients to exit before activating; failed install cleans up only its own cache entry.
  - Five-surface privacy guarantee verified online and offline: zero user image persistence across Cache Storage, `localStorage`, `sessionStorage`, `IndexedDB`, or outbound network requests.
- **Cloudflare Workers Static Assets Deployment**: Live at `https://tactilestudio.joopererer.com` (`wrangler.jsonc` + `public/_headers`), with canonical / Open Graph metadata and `/index.html` 307 redirect handling.
- **Open-Source Governance**: MIT `LICENSE`, `THIRD_PARTY_LICENSES.md`, `ASSET_LICENSES.md`, English & Simplified Chinese READMEs, and curated product documentation under `docs/`.

### Known Limitations
- **iOS / iPadOS Safari** and **PC Firefox** remain **`PENDING`** real-device verification.
- Frame rates may dip on lower-end devices under high-density `2 mm` strip stacks; no universal 60 FPS claim is made.
- Under Cloudflare Workers pure static SPA routing, missing paths under `/assets/*` or `/icons/*` return `200 text/html`; `sw.js` explicitly blocks caching `text/html` under `/assets/*`.
- Under high-density stacking, Matter.js soft-solver constraints may trigger rare `floor` recovery events (`docs/KNOWN_ISSUES.md`).
- Virtual shredding is for relaxation only — it never modifies, uploads, or deletes original files.
