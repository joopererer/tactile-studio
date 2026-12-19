# Tactile Studio v0.2.0 — First Public Release

> **A little world of tactile satisfaction.**  
> **Live Experience:** https://tactilestudio.joopererer.com  
> **Direct Shredly Entry:** https://tactilestudio.joopererer.com/play/shredly

This is the **first public Web / PWA release** of **Tactile Studio**, featuring our first flagship simulator: **Shredly — Shred & Relax**.

## Highlights
- **Try Instantly in Browser**: No downloads, no accounts, no setup required.
- **Shredly Paper Shredder Simulator**:
  - Three cutting modes: **Strip** (`6 / 4 / 2 mm` selectable widths, default `4 mm`), **Cross-cut**, and **Micro-cut**
  - **220 mm** virtual feed slot (`A4` max fit preset, default **85%** paper scale)
  - **P1 flexible paper strips** with continuous curl/twist and **2.5D feed bend**
  - **Multi-image sequential queue** with aspect-ratio-preserved thumbnails
  - **Interactive bin controls**: Shake, Compact, and Empty Bin (Matter.js physics)
  - **28 deterministic Web Audio API** procedural mechanical ASMR sound effects
- **Offline-First PWA**: Installable on **PC (Chrome/Edge)** and **Android (Chrome)** with versioned precaching and safe multi-window wait-for-exit updates.
- **100% Local Privacy**: Images are processed strictly in local browser memory (`blob:` / Canvas) — zero uploads, zero accounts, zero tracking SDKs, zero modification or deletion of original files.

## Real Audio + Video Demo
See the attached **`demo-av.mp4`** release asset (H.264 + AAC, 1.0x real-time capture with live Web Audio ASMR soundtrack) or preview `docs/media/demo.gif` in the repository README.

## Verified Platforms
- **PC Chrome / Edge:** 7/7 PASS (Real Device)
- **Android Chrome:** 7/7 PASS (Real Device)

## Known Limitations
- **iOS / iPadOS Safari** and **PC Firefox** have not yet been real-device verified (`PENDING`).
- Frame pacing may dip on lower-end devices under high-density `2 mm` strip stacks.
- Cloudflare Workers pure static SPA routing returns `200 text/html` for missing `/assets/*` paths; the Service Worker explicitly blocks caching HTML under `/assets/*`.
- Shredly is purely for relaxation and tactile simulation — it does **not** securely delete or modify original files.

## Roadmap (Coming Soon — Not Yet Built)
- **Printly** — Print & Create
- **Crushly** — Squeeze & Crush
- **Airly** — Blow & Flow

## License
Original Tactile Studio code and assets are licensed under the **MIT License**. Third-party dependencies retain their respective licenses (`THIRD_PARTY_LICENSES.md`).
