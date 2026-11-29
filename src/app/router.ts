import { registry, type RouteDef } from './registry';
import { emit } from '../core/events';

/**
 * Router por hash (#/ruta). Funciona sin servidor y en GitHub Pages.
 */

export interface Match {
  route: RouteDef;
  params: Record<string, string>;
  query: URLSearchParams;
}

export function currentPath(): string {
  const h = location.hash.replace(/^#/, '');
  return h.split('?')[0] || '/';
}

function currentQuery(): URLSearchParams {
  const h = location.hash.replace(/^#/, '');
  return new URLSearchParams(h.split('?')[1] ?? '');
}

export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const s = path.split('/').filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return params;
}

export function resolve(path = currentPath()): Match | null {
  for (const route of registry.routes()) {
    const params = matchPath(route.path, path);
    if (params) return { route, params, query: currentQuery() };
  }
  return null;
}

export function navigate(path: string): void {
  location.hash = '#' + path;
}

export function startRouter(onChange: () => void): void {
  window.addEventListener('hashchange', () => {
    emit('route:changed', { path: currentPath() });
    onChange();
  });
}
