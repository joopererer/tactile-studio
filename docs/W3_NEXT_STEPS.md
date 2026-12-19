# Tactile Studio — W3 Next Steps (Handover)

> **Status:** Planning handover only. **Do NOT begin implementation until explicitly approved by the project lead.**  
> **Baseline:** `Tactile Studio v0.2.0` (`src/simulators/shredly/` frozen at 40 files, SHA-256 `0d5a8f5e976319cca678dbcff46a3d81945eac0ab0e801134631c6b9a4e7183a`).

## Proposed W3 Objectives

1. **Multi-Simulator Registry & Studio Shell**:
   - Expand `src/studio/registry.ts` to cleanly support multiple independent simulators with shared metadata, availability flags, and lazy route loading.
   - Standardize studio navigation chrome without altering Shredly's frozen HMI layout.
2. **Shared Input Abstraction**:
   - Extract reusable pointer, drag, wheel, and touch gesture primitives from Shredly patterns into `src/shared/input/` only when genuinely reused by a second simulator.
3. **Unified Audio Lifecycle & Unlock**:
   - Standardize `AudioContext` gesture unlock, pause/resume on visibility change, mute persistence, and voice teardown across simulators.
4. **Quality & Performance Tiers**:
   - Formalize DPR caps, particle/body budgets, and `prefers-reduced-motion` handling as shared simulator contracts.
5. **Simulator Start/Stop & Resource Release Contract**:
   - Define strict mount/unmount teardown checks (timers, `rAF`, Web Audio nodes, Canvas textures, `blob:` URLs).
6. **Feasibility Design: `TactileArtifact` Protocol**:
   - Explore a local-memory-only artifact exchange contract (e.g., future **Printly → Shredly** workflows) without adding persistence or server uploads.
7. **Printly Research & Prototype Plan (D0–D5)**:
   - Conduct lightweight technical scoping and prototype comparison for **Printly — Print & Create** before any production implementation.

## Guardrails

- Keep **Shredly** `v0.2.0` core frozen and regression-tested.
- Do **not** prematurely install heavy engines (e.g., Three.js, Rapier) before a concrete prototype proves they are necessary.
- Continue maintaining zero accounts, zero uploads, zero telemetry, and offline-first PWA compatibility.
