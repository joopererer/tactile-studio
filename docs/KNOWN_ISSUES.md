# Known Issues & Compatibility Notes

## Physics & Simulation Notes

- **High-Density Soft-Solver Floor Settling**: Under dense `2 mm` or `4 mm` strip stacking (up to `maxActiveBodies = 120`), Matter.js soft-solver constraints can allow strips to settle slightly past the bottom floor boundary (`~8–21 px`). The engine detects and recovers these strips cleanly (`reason: "floor"`). Zero side-wall escapes or runaway crashes were observed in baseline multi-seed and 10-minute stress tests.
- **No Universal 60 FPS Claim**: Frame pacing varies by device GPU, screen refresh rate, DPR, and paper strip density. Automated headless runs are performed in software rasterization environments and do not substitute for physical hardware testing.
- **10-Minute Stress Test Historical Notes**: Earlier internal stress-test runs recorded a transient `activeVoices = 1` tail sound (`bin_empty` one-shot decaying naturally via `onended`) and a final idle-button wait timeout in an older test script. Those historical records remain preserved in the offline local archive rather than erased.

## Browser & Platform Compatibility

| Platform / Browser | Web Use | PWA Install | Offline Start & Shred | Audio & Lifecycle | Status |
|---|---|---|---|---|---|
| PC Chrome / Edge | PASS | PASS | PASS | PASS | **7/7 PASS (Real Device)** |
| Android Chrome | PASS | PASS | PASS | PASS (incl. background/lock recovery) | **7/7 PASS (Real Device)** |
| PC Chromium (Playwright) | PASS | Automated check | PASS (incl. A/B multi-window update 7/7) | PASS | **AUTOMATED PASS** |
| PC Firefox | Untested | Standard prompt unsupported | Untested | Untested | **PENDING** |
| iPad / iOS Safari | Untested | Share → Add to Home Screen | Untested | Untested | **PENDING** |

## PWA Multi-Window Update Behavior

- When a new version is deployed while an older tab is still open, the new version installs safely into its own isolated cache and remains in `waiting` state.
- Users must **close all open Tactile Studio tabs/windows and reopen** to activate the updated version. This avoids forced reloads, lost shredding queues, or interrupted audio.
