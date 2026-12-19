# Third-Party Licenses

Tactile Studio's original source code is licensed under the [MIT License](LICENSE).
Third-party libraries remain licensed under their respective original licenses.

## Runtime Dependencies

| Package | Version (`package-lock.json`) | License | Usage |
|---|---|---|---|
| `react` | `19.3.1` | MIT | UI rendering |
| `react-dom` | `19.3.1` | MIT | Browser DOM rendering |
| `zustand` | `5.1.0` | MIT | Lightweight client-side state stores |
| `matter-js` | `^0.20.0` (locked in `package-lock.json`) | MIT | 2D rigid-body physics for shredded paper strips |

## Development, Build & Test Tooling

| Package | License |
|---|---|
| `vite`, `@vitejs/plugin-react` | MIT |
| `typescript`, `typescript-eslint` | Apache-2.0 / MIT |
| `eslint`, `@eslint/js`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh` | MIT |
| `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` | MIT |
| `@playwright/test` | Apache-2.0 |
| `@types/*` | MIT |

For the complete transitive dependency tree and exact resolved versions, see `package-lock.json`.
