import { useSyncExternalStore } from 'react';

/**
 * Hash routing: #/module/sub. Hash URLs need no server rewrites, so deep
 * links and reloads work on GitHub Pages and from an installed PWA.
 */
export interface Route {
  module: string;
  sub: string;
}

function parse(): Route {
  const [module = '', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  return { module: module || 'command', sub: rest.join('/') };
}

let current = parse();
const subs = new Set<() => void>();
window.addEventListener('hashchange', () => {
  current = parse();
  subs.forEach((f) => f());
});

export function go(path: string, replace = false) {
  const target = `#/${path.replace(/^\/+/, '')}`;
  if (location.hash === target) return;
  if (replace) history.replaceState(null, '', target);
  else location.hash = target;
  if (replace) {
    current = parse();
    subs.forEach((f) => f());
  }
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => current,
  );
}
export const getRoute = () => current;
