export type LabRouteId = 'hub' | 'hmi-a' | 'hmi-b' | 'paper-physics';

export type AppRoute =
  | { kind: 'home' }
  | { kind: 'simulator'; simulatorId: string }
  | { kind: 'lab'; labId: LabRouteId };

function normalizeBasePath(baseUrl: string): string {
  if (!baseUrl || baseUrl === '/') return '';
  return baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
}

export function getAppBasePath(): string {
  return normalizeBasePath(import.meta.env.BASE_URL || '/');
}

export function toAppUrl(routePath: string): string {
  const base = getAppBasePath();
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
  return `${base}${normalized}`;
}

export function parseRouteFromPathname(pathname: string): AppRoute {
  const base = getAppBasePath();
  let rel = pathname;
  if (base && rel.startsWith(base)) {
    rel = rel.slice(base.length) || '/';
  }
  const clean = rel.replace(/\/+$/, '') || '/';
  const match = /^\/play\/([a-z0-9-]+)$/i.exec(clean);
  if (match && match[1]) {
    return { kind: 'simulator', simulatorId: match[1].toLowerCase() };
  }
  if (typeof __TACTILE_LAB_ROUTES__ !== 'undefined' && __TACTILE_LAB_ROUTES__) {
    if (clean === '/lab') return { kind: 'lab', labId: 'hub' };
    if (clean === '/lab/hmi-a') return { kind: 'lab', labId: 'hmi-a' };
    if (clean === '/lab/hmi-b') return { kind: 'lab', labId: 'hmi-b' };
    if (clean === '/lab/paper-physics') return { kind: 'lab', labId: 'paper-physics' };
  }
  return { kind: 'home' };
}
