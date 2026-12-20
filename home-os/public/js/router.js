// Client-side routes and the shared registries for actions and inputs.
export const globalActions = {};
export const globalInputs = {};
export const registerActions = (obj) => Object.assign(globalActions, obj);
export const registerInputs = (obj) => Object.assign(globalInputs, obj);

let onNavigate = () => {};
export function setNavigateHandler(fn) { onNavigate = fn; }

export function navigate(path, { replace = false } = {}) {
  if (path === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  onNavigate();
  window.scrollTo({ top: 0 });
}
window.addEventListener('popstate', () => onNavigate());
