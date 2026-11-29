import { LitElement, html, css } from 'lit';
import { registry, collectAlerts, type AppAlert } from '../../app/registry';
import { on } from '../../core/events';
import { today, formatDate } from '../../core/dates';
import { getSettings } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';

const ALERT_ICON: Record<AppAlert['level'], string> = { danger: 'alert', warning: 'clock', info: 'info', success: 'check' };

export class FpDashboard extends LitElement {
  static properties = { alerts: { state: true } };
  declare alerts: AppAlert[] | null;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.alerts = null;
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
        </div>

        ${this.alerts && this.alerts.length
          ? html`<section class="alerts">
              ${this.alerts.map(
                (a) => html`<div class="alert ${a.level}">
                  <span class="ai">${icon(ALERT_ICON[a.level], 19)}</span>
                  <div class="at">
                    <strong>${a.title}</strong>
                    ${a.detail ? html`<span>${a.detail}</span>` : null}
                  </div>
                  ${a.action ? html`<a class="btn" href=${a.action.href}>${a.action.label}</a>` : null}
                </div>`,
              )}
            </section>`
          : null}

        <div class="grid">
          ${registry.widgets().map((w) => html`<div class="span-${w.span}">${w.render()}</div>`)}
        </div>
      </div>
    `;
  }

  static styles = [
    sharedStyles,
    css`
      .alerts { display: flex; flex-direction: column; gap: 10px; margin-bottom: 18px; }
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
