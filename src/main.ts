import './ui/global.css';
import { registerModule, initModules } from './app/registry';
import { MODULES } from './modules';
import { getDB } from './data/db';
import { loadSettings, getSettings } from './data/settings';
import { requestPersistence } from './data/storage';
import { on } from './core/events';

function applyTheme() {
  const t = getSettings().theme;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#171e27' : '#ffffff');
}

async function boot() {
  try {
    await getDB().open(); // aplica migraciones pendientes
    await loadSettings();
  } catch (e) {
    console.error(e);
    document.body.innerHTML = `<div style="padding:32px;font-family:system-ui"><h2>No se pudo abrir la base de datos</h2><p>${String(e)}</p></div>`;
    return;
  }
  applyTheme();
  on('settings:changed', ({ key }) => key === 'theme' && applyTheme());
  on('data:replaced', applyTheme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  // Bloqueo con PIN antes de mostrar cualquier dato.
  const { lockNow, watchLock } = await import('./modules/security/lock');
  await lockNow();
  watchLock();

  for (const m of MODULES) registerModule(m);
  await initModules();
  await import('./app/app-shell');
  document.body.appendChild(document.createElement('fp-app'));

  // Pedir almacenamiento persistente sin molestar (si el navegador lo concede solo).
  requestPersistence().catch(() => {});
}

boot();
