# Asset Licenses

All visual, audio, and sample assets included in the public Tactile Studio repository are original project works or deterministically generated in code. No third-party stock photos, audio recordings, copyrighted icons, or external web fonts are bundled.

| Asset / Category | Location | Source | License |
|---|---|---|---|
| Application Icons (`icon-192.svg`, `icon-512.svg`, `icon-maskable.svg`) | `public/icons/` | Original vector artwork created for Tactile Studio | MIT |
| Cut-mode Icons & Mechanical UI Controls | `src/simulators/shredly/ui/` | Original inline SVG & CSS | MIT |
| Paper Material Procedural Textures & Shredder Styling | `src/simulators/shredly/engine/rendering/`, `planD.css` | Procedurally generated via Canvas / CSS | MIT |
| Mechanical & Paper ASMR Sound Effects (28 presets) | `src/simulators/shredly/engine/audio/proceduralSamples.ts`, `src/simulators/shredly/assets/sounds/manifest.json` | 100% deterministically synthesized via Web Audio API | MIT |
| Synthetic Sample Documents | `src/simulators/shredly/assets/syntheticSamples.ts` | Programmatically generated synthetic graphics (no personal photos) | MIT |
| Public README Screenshots | `docs/media/` | Captured by Playwright using synthetic sample PNGs only | MIT |
| Fonts | System UI font stacks | Operating system fonts (zero bundled font files) | System / OS |

> The MIT license covers only original Tactile Studio assets. Any third-party libraries remain under their original licenses as documented in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
