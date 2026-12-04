import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans-condensed/latin-400.css';
import '@fontsource/ibm-plex-sans-condensed/latin-500.css';
import '@fontsource/ibm-plex-sans-condensed/latin-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/shell.css';
import App from './App';
import { hydrateAll } from './core/store';
import { applyAppearance } from './core/settings';
import { startScheduler } from './core/data';
import { resumeGpsIfGranted } from './core/location';
import { startWatchers } from './core/watch';
// Stores must exist before hydration, including those owned by adapters.
import './core/userdata';
import './core/knowledge';
import './core/dossier';
import './sources/finance';
import { startNetLogging } from './sources/net';

async function boot() {
  applyAppearance();
  await hydrateAll();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  startScheduler();
  startNetLogging();
  startWatchers();
  void resumeGpsIfGranted();
  const splash = document.getElementById('boot');
  requestAnimationFrame(() => {
    splash?.classList.add('gone');
    setTimeout(() => splash?.remove(), 320);
  });
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* offline support unavailable (e.g. file:// or blocked) — the app still runs */
    });
  }
}
void boot();
