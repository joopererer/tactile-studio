# Deployment (Cloudflare Workers Static Assets)

Tactile Studio is deployed as a pure static frontend + PWA on **Cloudflare Workers Static Assets** with zero backend Worker code.

## Production URLs

- **Primary Custom Domain**: `https://tactilestudio.joopererer.com`
- **Backup Workers Subdomain**: `https://tactile-studio.joopererer.workers.dev`

## Configuration Files

- `wrangler.jsonc`:
  - `name`: `tactile-studio`
  - `workers_dev`: `true`
  - `routes`: `[{ "pattern": "tactilestudio.joopererer.com", "custom_domain": true }]`
  - `assets.directory`: `./dist`
  - `assets.not_found_handling`: `"single-page-application"`
- `public/_headers` (copied to `dist/_headers` during `npm run build`):
  - `no-cache, no-store, must-revalidate` for `/`, `/index.html`, and `/sw.js`
  - `no-cache, must-revalidate` + `application/manifest+json` for `/manifest.webmanifest`
  - `public, max-age=31536000, immutable` for hashed `/assets/*`
  - Security headers including `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Strict-Transport-Security`, and a strict CSP permitting local `blob:` / `data:` images, Web Audio, Canvas, and same-origin Service Worker.

## Cloudflare Static Routing Notes

- On Cloudflare Workers Static Assets, `/index.html` returns `307 -> /`, so `sw.js` precaches `'/'` and safely strips `response.redirected` on offline navigation fallback.
- With pure static `not_found_handling: "single-page-application"`, missing paths under `/assets/*` or `/icons/*` return `200 text/html` from the CDN. To prevent cache poisoning without adding a backend Worker, `sw.js` explicitly refuses to store any `text/html` response under `/assets/*`.

## Build & Deploy

```bash
npm ci
npm run build
npx wrangler deploy
```

> Never set `VITE_ENABLE_TEST_HOOKS=true` or `VITE_ENABLE_W1_1A_LAB=true` in production builds.
> Never commit Cloudflare tokens or `.dev.vars`.

## Updates & Rollback

- **Updates**: Deploying a new `dist/` publishes a new `sw.js` with a new `tactile-studio-shell-<sha256-12>` cache name. Existing open tabs keep running undisturbed until all tabs are closed and reopened.
- **Rollback**: Use Cloudflare Workers version history / `npx wrangler rollback` once a previous production deployment exists. On the very first deployment, there is no prior version to roll back to yet.
