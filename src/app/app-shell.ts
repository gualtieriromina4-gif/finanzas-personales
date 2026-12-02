import { LitElement, html, css } from 'lit';
import { registry } from './registry';
import { currentPath, resolve, startRouter } from './router';
import { on, type AppEvents } from '../core/events';
import { icon } from '../ui/icons';

interface Toast {
  id: number;
  message: string;
  kind: NonNullable<AppEvents['toast']['kind']>;
}

/** Menú simple: lo de todos los días a la vista; el resto, en "Más secciones". */
const MAIN = ['/', '/cargar', '/movimientos', '/flujo', '/asesor', '/simulador', '/tarjetas', '/cuentas'];
const LABELS: Record<string, string> = { '/flujo': 'Proyección', '/asesor': 'Invertir', '/simulador': 'Simulador de inversión' };
const MOBILE = ['/', '/cargar', '/movimientos', '/flujo', '/ajustes'];
const MOBILE_LABELS: Record<string, string> = { '/cargar': 'Cargar', '/ajustes': 'Más' };

export class FpApp extends LitElement {
  static properties = {
    path: { state: true },
    toasts: { state: true },
    showMore: { state: true },
  };

  declare path: string;
  declare toasts: Toast[];
  declare showMore: boolean;
  private toastSeq = 0;

  constructor() {
    super();
    this.path = currentPath();
    this.toasts = [];
    this.showMore = false;
  }

  connectedCallback(): void {
    super.connectedCallback();
    startRouter(() => {
      this.path = currentPath();
      window.scrollTo(0, 0);
    });
    on('toast', ({ message, kind = 'info' }) => {
      const t = { id: ++this.toastSeq, message, kind };
      this.toasts = [...this.toasts, t];
      setTimeout(() => (this.toasts = this.toasts.filter((x) => x.id !== t.id)), 4200);
    });
    // Atajos del buscador: Ctrl/Cmd+K en cualquier lado, "/" fuera de un campo de texto.
    window.addEventListener('keydown', (e) => {
      const typing = e.composedPath().some((el) => el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
        e.preventDefault();
        if (!location.hash.startsWith('#/buscar')) location.hash = '#/buscar';
      }
    });
  }

  private isActive(itemPath: string): boolean {
    if (itemPath === '/') return this.path === '/';
    return this.path === itemPath || this.path.startsWith(itemPath + '/');
  }

  render() {
    const match = resolve(this.path);
    const nav = registry.nav().map((n) => ({ ...n, label: LABELS[n.path] ?? n.label }));
    const main = nav.filter((n) => MAIN.includes(n.path));
    const rest = nav.filter((n) => !MAIN.includes(n.path) && n.path !== '/ajustes');
    const settings = nav.find((n) => n.path === '/ajustes');
    const more = this.showMore || rest.some((n) => this.isActive(n.path));
    const mobileNav = MOBILE.map((p) => nav.find((n) => n.path === p)).filter((n): n is (typeof nav)[number] => !!n).map((n) => ({ ...n, label: MOBILE_LABELS[n.path] ?? n.label }));
    const title = match?.route.title ?? 'No encontrado';
    document.title = `${title} · Finanzas`;

    return html`
      <aside class="sidebar">
        <div class="brand">
          <div class="logo">${icon('wallet', 20)}</div>
          <div>
            <div class="brand-name">Finanzas</div>
            <div class="brand-sub">Gestión personal</div>
          </div>
        </div>
        <a class="search" href="#/buscar">${icon('search', 17)}<span>Buscar</span><kbd>Ctrl K</kbd></a>
        <nav>
          ${main.map((n) => html`<a href="#${n.path}" class=${this.isActive(n.path) ? 'active' : ''}>${icon(n.icon, 19)}<span>${n.label}</span></a>`)}
          <button class="more" @click=${() => (this.showMore = !more)} aria-expanded=${more}>${icon(more ? 'chevronLeft' : 'chevronRight', 17)}<span>${more ? 'Menos' : 'Más secciones'}</span></button>
          ${more ? rest.map((n) => html`<a href="#${n.path}" class=${this.isActive(n.path) ? 'active sub' : 'sub'}>${icon(n.icon, 17)}<span>${n.label}</span></a>`) : null}
          ${settings ? html`<a href="#${settings.path}" class=${this.isActive(settings.path) ? 'active' : ''}>${icon(settings.icon, 19)}<span>${settings.label}</span></a>` : null}
        </nav>
        <div class="sidebar-foot">v${__APP_VERSION__} · datos locales</div>
      </aside>

      <header class="topbar">
        <div class="logo sm">${icon('wallet', 17)}</div>
        <span>${title}</span>
        <a class="tsearch" href="#/buscar" aria-label="Buscar">${icon('search', 21)}</a>
      </header>

      <main>
        ${match
          ? match.route.render(match.params)
          : html`<div class="notfound"><h1>Página no encontrada</h1><p><a href="#/">Volver al inicio</a></p></div>`}
      </main>

      ${(() => {
        const qa = registry.quickActions()[0];
        return qa && !this.path.endsWith('/nuevo') && !this.path.includes('/editar')
          ? html`<a class="fab" href="#${qa.href}" title=${qa.label} aria-label=${qa.label}>${icon(qa.icon, 26)}</a>`
          : null;
      })()}

      <nav class="bottomnav">
        ${mobileNav.map(
          (n) => html`<a href="#${n.path}" class=${this.isActive(n.path) ? 'active' : ''}>${icon(n.icon, 22)}<span>${n.label}</span></a>`,
        )}
      </nav>

      <div class="toasts" role="status" aria-live="polite">
        ${this.toasts.map((t) => html`<div class="toast ${t.kind}">${icon(t.kind === 'success' ? 'check' : t.kind === 'info' ? 'info' : 'alert', 18)}<span>${t.message}</span></div>`)}
      </div>
    `;
  }

  static styles = css`
    :host { display: block; min-height: 100vh; }
    *, *::before, *::after { box-sizing: border-box; }
    a { text-decoration: none; color: inherit; }

    .sidebar {
      position: fixed; inset: 0 auto 0 0; width: var(--sidebar-w);
      background: var(--surface); border-right: 1px solid var(--border);
      display: flex; flex-direction: column; padding: 18px 12px; z-index: 10;
    }
    .brand { display: flex; align-items: center; gap: 11px; padding: 4px 10px 22px; }
    .logo {
      width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center;
      background: var(--c-primary); color: var(--c-on-primary);
    }
    .logo.sm { width: 30px; height: 30px; border-radius: 8px; }
    .brand-name { font-weight: 700; font-size: 16px; }
    .brand-sub { font-size: 12px; color: var(--text-3); }
    .search {
      display: flex; align-items: center; gap: 9px; margin: 0 4px 12px; padding: 8px 11px; border-radius: 10px;
      border: 1px solid var(--border); background: var(--surface-2); color: var(--text-3); font-size: 14px;
    }
    .search:hover { border-color: var(--c-primary); color: var(--text-2); }
    .search span { flex: 1; }
    .search kbd { font: inherit; font-size: 11px; border: 1px solid var(--border); border-radius: 5px; padding: 0 5px; background: var(--surface); }
    nav { flex: 1; min-height: 0; overflow-y: auto; margin: 0 -4px; padding: 0 4px; }
    .tsearch { margin-left: auto; width: 40px; height: 40px; display: grid; place-items: center; border-radius: 10px; color: var(--text-2); }
    nav a {
      display: flex; align-items: center; gap: 11px; padding: 9px 12px; border-radius: 9px;
      color: var(--text-2); font-weight: 550; font-size: 14px; margin-bottom: 2px;
    }
    nav a:hover { background: var(--surface-2); color: var(--text); }
    nav a.active { background: var(--c-primary-soft); color: var(--c-primary); }
    nav a.sub { font-size: 13.5px; padding: 7px 12px 7px 22px; }
    .more { display: flex; align-items: center; gap: 11px; width: 100%; padding: 9px 12px; border: 0; background: none; border-radius: 9px; color: var(--text-3); font: inherit; font-weight: 600; font-size: 13px; cursor: pointer; margin: 4px 0 2px; }
    .more:hover { background: var(--surface-2); color: var(--text-2); }
    .sidebar-foot { margin-top: auto; padding: 10px 12px; font-size: 12px; color: var(--text-3); }

    .topbar, .bottomnav { display: none; }
    .fab {
      position: fixed; right: 28px; bottom: 28px; width: 56px; height: 56px; border-radius: 18px;
      display: grid; place-items: center; background: var(--c-primary); color: var(--c-on-primary);
      box-shadow: var(--shadow-lg); z-index: 20; transition: transform 0.15s;
    }
    .fab:hover { transform: translateY(-2px); }
    main { margin-left: var(--sidebar-w); min-height: 100vh; }
    .notfound { padding: 48px 24px; text-align: center; }

    .toasts {
      position: fixed; right: 20px; bottom: 100px; display: flex; flex-direction: column; gap: 8px; z-index: 50;
    }
    .toast {
      display: flex; align-items: center; gap: 10px; max-width: 380px;
      background: var(--text); color: var(--bg); padding: 11px 15px; border-radius: 11px;
      box-shadow: var(--shadow-lg); font-size: 14px; animation: in 0.2s ease-out;
    }
    .toast.success svg { color: var(--c-success); }
    .toast.warning svg { color: var(--c-warning); }
    .toast.danger svg { color: var(--c-danger); }
    @keyframes in { from { transform: translateY(8px); opacity: 0; } }

    @media print {
      .sidebar, .topbar, .bottomnav, .fab, .toasts { display: none !important; }
      main { margin: 0 !important; padding: 0 !important; }
    }
    @media (max-width: 900px) {
      .sidebar { display: none; }
      main { margin-left: 0; padding-top: var(--topbar-h); padding-bottom: calc(var(--bottomnav-h) + env(safe-area-inset-bottom)); }
      .topbar {
        display: flex; align-items: center; gap: 10px; position: fixed; inset: 0 0 auto 0; height: var(--topbar-h);
        padding: 0 16px; background: var(--surface); border-bottom: 1px solid var(--border); z-index: 10;
        font-weight: 650; font-size: 16px;
      }
      .bottomnav {
        display: flex; position: fixed; inset: auto 0 0 0; height: calc(var(--bottomnav-h) + env(safe-area-inset-bottom));
        padding-bottom: env(safe-area-inset-bottom);
        background: var(--surface); border-top: 1px solid var(--border); z-index: 10;
      }
      .bottomnav a {
        flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
        font-size: 11px; font-weight: 600; color: var(--text-3); margin: 0; border-radius: 0; padding: 0;
      }
      .bottomnav a.active { color: var(--c-primary); background: none; }
      .fab { right: 16px; bottom: calc(var(--bottomnav-h) + 16px + env(safe-area-inset-bottom)); }
      .toasts { left: 12px; right: 12px; bottom: calc(var(--bottomnav-h) + 84px + env(safe-area-inset-bottom)); }
      .toast { max-width: none; }
    }
  `;
}

customElements.define('fp-app', FpApp);
