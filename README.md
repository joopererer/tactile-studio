<p align="center">
  <img src="docs/media/banner.png" alt="Tactile Studio — A little world of tactile satisfaction." width="100%" />
</p>

<p align="center">
  <strong>A little world of tactile satisfaction.</strong><br />
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://tactilestudio.joopererer.com"><strong>Live Demo</strong></a> ·
  <a href="https://tactilestudio.joopererer.com/play/shredly"><strong>Open Shredly</strong></a> ·
  <a href="https://github.com/joopererer/tactile-studio/releases/download/v0.2.0/demo-av.mp4"><strong>Watch Demo (with ASMR Audio)</strong></a>
</p>

---

**Tactile Studio** (`v0.2.0`) is a local-first browser & offline PWA studio for realistic physics, hands-on mechanical interactions, and immersive ASMR audio — with **zero accounts, zero uploads, zero tracking, and zero real file deletion**.

Try instantly in your browser before installing: **[https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com)**

## Live Demo

<p align="center">
  <img src="docs/media/demo.gif" alt="Shredly live demo — feeding, flexible strips, shake & compact" width="720" />
</p>

> 🔊 **With real mechanical ASMR audio (H.264 + AAC, 48 kHz stereo):** [Watch / Download `demo-av.mp4`](https://github.com/joopererer/tactile-studio/releases/download/v0.2.0/demo-av.mp4) (also stored at [`docs/media/demo-av.mp4`](docs/media/demo-av.mp4)).

---

## Flagship #1: Shredly — Shred & Relax

- **Three Cutting Modes**: **Strip** (`6 / 4 / 2 mm` selectable width, default `4 mm`), **Cross-cut**, and **Micro-cut**.
- **Multi-Image Sequential Queue**: Load multiple images at once, keep original aspect ratios, remove single items, and shred continuously.
- **Flexible Paper Physics**: **220 mm** virtual feed slot (`A4` max fit preset, adjustable paper scale defaulting to **85%**), **P1 flexible curling strips**, and lightweight **2.5D feed bend**.
- **Interactive Bin Controls**: **Shake**, **Compact**, and **Empty Bin** powered by Matter.js.
- **Mechanical ASMR Audio**: **28 deterministically synthesized** Web Audio API sound effects with continuous 0–100% volume control.
- **Zero-Scroll Responsive Layout**: Tailored for both desktop and Android mobile (`visualViewport` aware).

### Feature Gallery

| Multi-Image Queue | Strip Mode (`4 mm`) | Cross-cut Mode |
|---|---|---|
| ![Queue](docs/media/screenshot-queue.png) | ![Strip](docs/media/screenshot-strip.png) | ![Cross-cut](docs/media/screenshot-cross.png) |

| Micro-cut Mode | Shake & Compact | Mobile (`390×844`) |
|---|---|---|
| ![Micro-cut](docs/media/screenshot-micro.png) | ![Compaction](docs/media/screenshot-compaction.png) | ![Mobile](docs/media/screenshot-shredly-mobile.png) |

---

## Install as a PWA & Use Offline

- **PC (Chrome / Edge)**: Visit [https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com) and click **Install App** in the header or the address-bar install icon.
- **Android (Chrome)**: Tap **Install App** or open the browser menu → **Install app / Add to Home screen**.
- **Safe Multi-Window Updates**: New versions cache in isolation and activate cleanly after all open tabs/windows close — active shredding tasks and audio are never interrupted.

## Privacy & Simulation Safety

- Images are processed **100% inside local browser memory** (`blob:` / Canvas) — never uploaded, never modified, never deleted.
- Zero accounts, zero cookies, zero tracking SDKs, zero `IndexedDB` databases.
- **Note:** Shredly is a relaxation simulator only — **not** a secure file destruction tool. See [docs/PRIVACY.md](docs/PRIVACY.md).

---

## Browser & Platform Compatibility

| Platform | Status |
|---|---|
| PC Chrome / Edge | **7/7 PASS (Real Device)** |
| Android Chrome | **7/7 PASS (Real Device)** |
| PC Chromium (Playwright) | **Automated PASS** (full offline, privacy & A/B multi-window updates) |
| PC Firefox | **PENDING** (not yet real-device tested) |
| iPad / iOS Safari | **PENDING** (not yet real-device tested) |

Frame rates vary by device and strip density (no universal 60 FPS claim). See [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md).

---

## Studio Roadmap

| Module | Concept | Status |
|---|---|---|
| **Shredly** | Shred & Relax | **Available Now (`v0.2.0`)** |
| **Printly** | Print & Create | Coming Soon (Planned) |
| **Crushly** | Squeeze & Crush | Coming Soon (Planned) |
| **Airly** | Blow & Flow | Coming Soon (Planned) |

---

## Local Development & Documentation

- [Development Guide](docs/DEVELOPMENT_GUIDE.md) · [Architecture](docs/ARCHITECTURE.md) · [Deployment](docs/DEPLOYMENT.md)
- [Privacy Policy](docs/PRIVACY.md) · [Known Issues](docs/KNOWN_ISSUES.md) · [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md)
- [Release Notes](docs/RELEASE.md) · [W3 Next Steps](docs/W3_NEXT_STEPS.md)

## License

Original Tactile Studio source code and original assets are licensed under the [MIT License](LICENSE). Third-party dependencies and asset attributions are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) and [ASSET_LICENSES.md](ASSET_LICENSES.md).
