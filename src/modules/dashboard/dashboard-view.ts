import { LitElement, html, css } from 'lit';
import { registry, collectAlerts, type AppAlert, type DashboardWidget } from '../../app/registry';
import { on } from '../../core/events';
import { today, formatDate } from '../../core/dates';
import { getSettings, setSetting } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';

const ALERT_ICON: Record<AppAlert['level'], string> = { danger: 'alert', warning: 'clock', info: 'info', success: 'check' };

/** Widgets que no se muestran en el inicio simple (se pueden sumar con Personalizar). */
const DEFAULT_HIDDEN = ['balances', 'networth', 'health', 'budgets', 'goals', 'data-status', 'roadmap', 'onboarding'];

export class FpDashboard extends LitElement {
  static properties = { alerts: { state: true }, allAlerts: { state: true }, editing: { state: true } };
  declare alerts: AppAlert[] | null;
  declare allAlerts: boolean;
  declare editing: boolean;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.alerts = null;
    this.allAlerts = false;
    this.editing = false;
  }

  /** Widgets en el orden elegido (los nuevos van en su lugar por defecto). */
  private layout(): { visible: DashboardWidget[]; hidden: DashboardWidget[] } {
    const saved = getSettings().dashboardLayout;
    // Inicio simple por defecto: cargar, disponible y proyección, gastos del mes, tarjetas, vencimientos e inversión.
    const custom = saved.order.length > 0 || saved.hidden.length > 0;
    const order = saved.order;
    const hidden = custom ? saved.hidden : DEFAULT_HIDDEN;
    const all = registry.widgets();
    const pos = (w: DashboardWidget) => {
      const i = order.indexOf(w.id);
      if (i >= 0) return i * 1000;
      // Sin posición guardada: se ubica después del widget guardado con orden por defecto inmediatamente menor.
      const prev = all.filter((x) => x.order <= w.order && order.includes(x.id)).sort((a, b) => b.order - a.order)[0];
      return prev ? order.indexOf(prev.id) * 1000 + 1 + w.order / 10000 : -1 + w.order / 10000;
    };
    const sorted = order.length ? [...all].sort((a, b) => pos(a) - pos(b)) : all;
    return { visible: sorted.filter((w) => !hidden.includes(w.id)), hidden: sorted.filter((w) => hidden.includes(w.id)) };
  }

  private async saveLayout(visible: DashboardWidget[], hidden: string[]) {
    await setSetting('dashboardLayout', { order: visible.map((w) => w.id), hidden });
  }

  private async move(id: string, dir: -1 | 1) {
    const { visible } = this.layout();
    const i = visible.findIndex((w) => w.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= visible.length) return;
    [visible[i], visible[j]] = [visible[j], visible[i]];
    await this.saveLayout(visible, this.layout().hidden.map((w) => w.id));
  }

  private async setHidden(id: string, hide: boolean) {
    const { visible } = this.layout();
    const hidden = new Set(this.layout().hidden.map((w) => w.id));
    hide ? hidden.add(id) : hidden.delete(id);
    await this.saveLayout(visible, [...hidden]);
  }

  private async resetLayout() {
    await setSetting('dashboardLayout', { order: [], hidden: [] });
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.load();
    const reload = () => this.load();
    this.unsubs = [on('data:changed', reload), on('data:replaced', reload), on('settings:changed', reload)];
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }

  private async load() {
    this.alerts = await collectAlerts();
  }

  private greeting(): string {
    const h = new Date().getHours();
    const g = h < 12 ? 'Buen día' : h < 20 ? 'Buenas tardes' : 'Buenas noches';
    const name = getSettings().userName.trim();
    return name ? `${g}, ${name}` : g;
  }

  render() {
    const date = formatDate(today(), 'long');
    return html`
      <div class="page">
        <div class="page-header">
          <div>
            <h1>${this.greeting()}</h1>
            <p class="sub">${date.charAt(0).toUpperCase() + date.slice(1)}</p>
          </div>
          <button class="btn ${this.editing ? 'primary' : ''}" @click=${() => (this.editing = !this.editing)}>${icon(this.editing ? 'check' : 'settings', 17)} ${this.editing ? 'Listo' : 'Personalizar'}</button>
        </div>

        ${this.alerts && this.alerts.length
          ? html`<section class="alerts">
              ${(this.allAlerts ? this.alerts : this.alerts.slice(0, this.alertLimit())).map(
                (a) => html`<div class="alert ${a.level}">
                  <span class="ai">${icon(ALERT_ICON[a.level], 19)}</span>
                  <div class="at">
                    <strong>${a.title}</strong>
                    ${a.detail ? html`<span>${a.detail}</span>` : null}
                  </div>
                  ${a.action ? html`<a class="btn" href=${a.action.href}>${a.action.label}</a>` : null}
                </div>`,
              )}
              ${this.alerts.length > this.alertLimit()
                ? html`<button class="more" @click=${() => (this.allAlerts = !this.allAlerts)}>${this.allAlerts ? 'Ver menos avisos' : `Ver ${this.alerts.length - this.alertLimit()} ${this.alerts.length - this.alertLimit() === 1 ? 'aviso' : 'avisos'} más`}</button>`
                : null}
            </section>`
          : null}

        ${this.editing ? this.renderEditor() : null}

        <div class="grid dash">
          ${this.layout().visible.map((w) => html`<div class="span-${w.span}">${w.render()}</div>`)}
        </div>
      </div>
    `;
  }

  /** En el celular se muestra un aviso (el más importante); en la PC, tres. */
  private alertLimit(): number {
    return typeof matchMedia !== 'undefined' && matchMedia('(max-width: 640px)').matches ? 1 : 3;
  }

  private renderEditor() {
    const { visible, hidden } = this.layout();
    return html`<section class="card editor">
      <div class="card-head"><h2>Personalizar el inicio</h2><button class="btn" @click=${this.resetLayout}>${icon('undo', 16)} Restablecer</button></div>
      <p class="small muted">Ordená los bloques con las flechas y ocultá los que no uses. Se guarda en este dispositivo.</p>
      <ol class="wl">
        ${visible.map((w, i) => html`<li>
          <span class="nm">${w.title ?? w.id}</span>
          <button class="icon-btn" aria-label="Subir ${w.title}" ?disabled=${i === 0} @click=${() => this.move(w.id, -1)}>${icon('arrowUp', 17)}</button>
          <button class="icon-btn" aria-label="Bajar ${w.title}" ?disabled=${i === visible.length - 1} @click=${() => this.move(w.id, 1)}>${icon('arrowDown', 17)}</button>
          <button class="icon-btn" aria-label="Ocultar ${w.title}" @click=${() => this.setHidden(w.id, true)}>${icon('x', 17)}</button>
        </li>`)}
      </ol>
      ${hidden.length
        ? html`<div class="hid"><span class="small muted">Ocultos:</span>${hidden.map((w) => html`<button class="btn" @click=${() => this.setHidden(w.id, false)}>${icon('plus', 15)} ${w.title ?? w.id}</button>`)}</div>`
        : null}
    </section>`;
  }

  static styles = [
    sharedStyles,
    css`
      .alerts { display: flex; flex-direction: column; gap: 10px; margin-bottom: 18px; }
      .more { align-self: flex-start; border: 0; background: none; color: var(--c-primary); font: inherit; font-weight: 600; font-size: 14px; cursor: pointer; padding: 2px 4px; }
      .dash { grid-auto-flow: row dense; }
      .editor { margin-bottom: 16px; border: 1px dashed var(--c-primary); }
      .wl { list-style: none; padding: 0; margin: 8px 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 6px 16px; }
      .wl li { display: flex; align-items: center; gap: 2px; border-bottom: 1px solid var(--border); padding: 4px 0; }
      .wl .nm { flex: 1; font-size: 14px; }
      .icon-btn[disabled] { opacity: 0.3; cursor: default; }
      .hid { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
      .alert {
        display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: var(--radius);
        border: 1px solid var(--border); background: var(--surface);
        border-left-width: 4px;
      }
      .alert .ai { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 9px; flex: none; }
      .alert .at { display: flex; flex-direction: column; flex: 1; min-width: 0; }
      .alert .at span { color: var(--text-2); font-size: 13px; }
      .alert.danger { border-left-color: var(--c-danger); } .alert.danger .ai { background: var(--c-danger-soft); color: var(--c-danger); }
      .alert.warning { border-left-color: var(--c-warning); } .alert.warning .ai { background: var(--c-warning-soft); color: var(--c-warning); }
      .alert.info { border-left-color: var(--c-info); } .alert.info .ai { background: var(--c-info-soft); color: var(--c-info); }
      .alert.success { border-left-color: var(--c-success); } .alert.success .ai { background: var(--c-success-soft); color: var(--c-success); }
      @media (max-width: 640px) {
        .alert { flex-wrap: wrap; align-items: flex-start; }
        .alert .at { flex-basis: calc(100% - 46px); }
        .alert .btn { margin-left: 46px; padding: 7px 12px; font-size: 13px; }
      }
    `,
  ];
}

customElements.define('fp-dashboard', FpDashboard);
