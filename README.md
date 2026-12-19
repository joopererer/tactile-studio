# Tactile Studio

> **Little simulations. Real satisfaction.**  
> [简体中文](README.zh-CN.md) · Version candidate: **`0.2.0`** (staging preparation — formal `v0.2.0` tag pending online review)

A local-first digital tactile studio built for the browser and offline-ready PWA. **Shredly** is the flagship #1 simulator: realistic paper shredding with flexible strips, 2.5D feed bend, interactive bin physics, and procedural mechanical ASMR audio — with **zero image uploads, zero accounts, zero tracking, and zero real file deletion**.

> **Online Experience**: [https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com) _(release candidate `0.2.0` · hosted on Cloudflare Workers Static Assets · pending final real-device acceptance; backup `workers.dev` URL documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md))_.

---

## Screenshots

| Desktop Feeding | Mobile (390×620) | Offline PWA |
|---|---|---|
| ![Shredly Desktop Feeding](docs/media/shredly-desktop-feeding.png) | ![Shredly Mobile Feeding](docs/media/shredly-mobile-feeding.png) | ![Shredly Offline PWA](docs/media/shredly-offline-pwa.png) |

---

## Flagship #1: Shredly Web

- **Three Cutting Modes**: **Strip** (`6 / 4 / 2 mm` selectable width, default `4 mm`), **Cross-cut**, and **Micro-cut**.
- **Multi-Image Sequential Queue**: Load multiple images, view aspect-ratio-preserved thumbnails, remove single items, and shred continuously.
- **Paper Materials & Flexible Simulation**: **220 mm** virtual feed slot (`A4` max fit preset, default **85%** scale), **5 paper material presets**, **P1 flexible paper strips** with continuous twist, and lightweight **2.5D feed bend**.
- **Mechanical ASMR Audio**: **28 deterministically synthesized** Web Audio API sound effects with continuous 0–100% volume control and safe user-gesture unlock.
- **Interactive Bin Controls**: **Shake**, **Compact**, and **Empty Bin** powered by Matter.js 2D rigid-body physics.
- **Responsive HMI A/B**: Zero-scroll primary controls on desktop and Android (`visualViewport` aware).
- **100% Local Privacy**: Images stay strictly in local browser memory (`blob:` / Canvas). Your original files are never uploaded, modified, or deleted. See [docs/PRIVACY.md](docs/PRIVACY.md).

---

## Install as a PWA & Use Offline

- **PC (Chrome / Edge)**: Visit the HTTPS site and click **Install App** in the header or the browser address-bar install icon.
- **Android (Chrome)**: Visit the HTTPS site and tap **Install App** or the browser menu **Install app / Add to Home screen**.
- **iOS / iPadOS (Safari)**: Tap **Share → Add to Home Screen** (_real-device verification currently `PENDING`_).
- **Safe Multi-Window Updates**: New versions cache safely in isolation and wait until all open tabs/windows are closed before activating — active shredding jobs and audio are never interrupted by a forced reload.

---

## Browser & Platform Support

| Platform | Status |
|---|---|
| PC Chrome / Edge | **7/7 PASS (Real Device)** |
| Android Chrome | **7/7 PASS (Real Device)** |
| PC Chromium (Playwright) | **Automated PASS** (incl. full offline & A/B multi-window update 7/7) |
| PC Firefox | **PENDING** (not yet real-device tested) |
| iPad / iOS Safari | **PENDING** (not yet real-device tested) |

See [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) for physics solver notes and compatibility details.

---

## Local Development & Build

Requires **Node.js 20+** (verified on Node `v22.18.0`) and npm.

```bash
npm ci
npm run dev       # Local dev server (http://127.0.0.1:5173)
npm run build     # TypeScript strict check + production Vite build to dist/
npm run preview   # Preview production build with Service Worker (http://127.0.0.1:4173)
```

Verification commands:

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
node scripts/verify-w2-7-pwa-update.mjs
node scripts/check-core-fingerprint.mjs
```

---

## Roadmap

Future concepts (**not yet built / unavailable in v0.2.0**): **Printly**, **Crushly**, and **Airly**. See [docs/ROADMAP.md](docs/ROADMAP.md).

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Development Guide](docs/DEVELOPMENT_GUIDE.md)
- [Privacy Policy](docs/PRIVACY.md)
- [Known Issues & Compatibility](docs/KNOWN_ISSUES.md)
- [Deployment (Cloudflare Workers Static Assets)](docs/DEPLOYMENT.md)
- [Roadmap](docs/ROADMAP.md)
- [Changelog](CHANGELOG.md)
- [Third-Party Licenses](THIRD_PARTY_LICENSES.md) · [Asset Licenses](ASSET_LICENSES.md)

---

## License

Original Tactile Studio source code and original assets are licensed under the [MIT License](LICENSE). Third-party dependencies retain their respective licenses as listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
