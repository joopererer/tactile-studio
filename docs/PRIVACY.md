# Privacy Policy & Data Boundaries

Tactile Studio is engineered as a **100% local-first browser simulation**.

## Application Privacy Guarantees

1. **Zero Image Uploads**: Any image you select or drop into Shredly is decoded and rendered strictly inside your browser's local memory (`blob:` / Canvas). It is never transmitted to any server.
2. **Zero File Modification or Deletion**: Shredly is a pure simulation. It never modifies, moves, or deletes your original files.
3. **Zero Accounts & Zero Tracking SDKs**: No login, no cookies, no analytics SDKs, no telemetry beacons, and no advertising trackers.
4. **No User Image Persistence**:
   - **Cache Storage** stores only same-origin static application shell assets (`/`, `/index.html`, `/manifest.webmanifest`, `/icons/*`, `/assets/*`).
   - **`localStorage`** stores only lightweight user preferences (language, cut mode, strip width, paper scale/preset, volume, quality preset) and aggregate local simulation counts.
   - **`sessionStorage`** stores no user image data or filenames.
   - **`IndexedDB`** is not used (`0` databases created).
5. **Service Worker Scope**: `sw.js` strictly ignores `blob:`, `data:`, cross-origin requests, and non-`GET` requests.

## Static Hosting Network Logs

While the **Tactile Studio application itself** collects no data and uploads no user content, the static HTTPS hosting provider (Cloudflare Workers Static Assets) operates standard network infrastructure that may temporarily process routine connection metadata (such as IP address, timestamp, HTTP request path, and TLS/DDoS security logs) in accordance with the provider's own privacy and security policies.
