import './lib/install.ts';
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { startTheme } from './lib/theme.ts';

startTheme();

// After an update, a page that was already open still asks for the old, renamed code files and gets
// nothing useful back. Loading the page again picks up the new version. At most once every 10 seconds,
// so a phone with no connection does not reload in a loop.
window.addEventListener('vite:preloadError', (event) => {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem('trek.reloadedAt')) || 0;
    if (Date.now() - last > 10_000) sessionStorage.setItem('trek.reloadedAt', String(Date.now()));
  } catch {
    return; // no session storage: leave the normal error screen
  }
  if (Date.now() - last <= 10_000 || !navigator.onLine) return;
  event.preventDefault();
  window.location.reload();
});

// Ask the browser not to evict our data when the phone runs low on space.
void navigator.storage?.persist?.().catch(() => false);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
