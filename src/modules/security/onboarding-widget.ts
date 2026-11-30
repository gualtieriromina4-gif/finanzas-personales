import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { getSettings, setSetting } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { onboardingSteps, type Step } from './onboarding';

export class FpOnboarding extends LitElement {
  static properties = { steps: { state: true }, all: { state: true } };
  declare steps: Step[] | null;
  declare all: boolean;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.steps = null;
    this.all = false;
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    const r = () => this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r), on('settings:changed', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    this.steps = await onboardingSteps();
  }
  private async hide() {
    const l = getSettings().dashboardLayout;
    await setSetting('dashboardLayout', { order: l.order, hidden: [...new Set([...l.hidden, 'onboarding'])] });
  }
  render() {
    const st = this.steps;
    if (!st) return html`<div class="card"></div>`;
    const req = st.filter((s) => !s.optional);
    const done = st.filter((s) => s.done).length;
    const pending = st.filter((s) => !s.done);
    if (req.every((s) => s.done) && !this.all)
      return html`<div class="card ok"><div class="card-head"><h2>${icon('check', 18)} Todo listo</h2><button class="link" @click=${this.hide}>Ocultar</button></div>
        <p class="small muted">Ya cargaste lo esencial. ${pending.length ? html`Opcionales: ${pending.map((p) => p.label.toLowerCase()).join(', ')}.` : ''}</p></div>`;
    const show = this.all ? st : pending.slice(0, 5);
    return html`<div class="card">
      <div class="card-head"><h2>Primeros pasos</h2><span class="hint">${done} de ${st.length}</span></div>
      <div class="bar"><span style="width:${Math.round((done / st.length) * 100)}%"></span></div>
      <ul>${show.map((s) => html`<li class=${s.done ? 'done' : ''}><a href=${s.href}>
        <span class="dot">${s.done ? icon('ok', 14) : ''}</span>
        <span class="t"><b>${s.label}</b>${s.optional ? html` <span class="muted">(opcional)</span>` : ''}<br /><span class="small muted">${s.detail}</span></span>
        ${icon('chevronRight', 16)}</a></li>`)}</ul>
      <div class="foot"><button class="link" @click=${() => (this.all = !this.all)}>${this.all ? 'Ver solo pendientes' : 'Ver todos'}</button><button class="link" @click=${this.hide}>Ocultar</button></div>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .hint { font-size: 12px; color: var(--text-3); }
      .bar { height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden; margin-bottom: 8px; }
      .bar span { display: block; height: 100%; background: var(--c-primary); }
      ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
      li a { display: flex; gap: 10px; align-items: center; padding: 8px 0; text-decoration: none; color: inherit; border-bottom: 1px solid var(--border); }
      li:last-child a { border-bottom: 0; }
      .t { flex: 1; min-width: 0; line-height: 1.3; }
      .dot { flex: none; width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--border); display: grid; place-items: center; }
      li.done .dot { background: var(--c-success); border-color: var(--c-success); color: #fff; }
      li.done b { text-decoration: line-through; color: var(--text-3); }
      .foot { display: flex; justify-content: space-between; margin-top: 8px; }
      button.link { background: none; border: 0; color: var(--c-primary); cursor: pointer; padding: 0; font: inherit; font-size: 13px; }
      .ok h2 { display: inline-flex; gap: 6px; align-items: center; color: var(--c-success); }
    `,
  ];
}
customElements.define('fp-onboarding', FpOnboarding);
