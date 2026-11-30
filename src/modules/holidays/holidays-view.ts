import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, formatDate, isValidISODate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog } from '../../ui/dialog';
import { holidaysRepo, invalidateHolidays, type Holiday } from './service';

const KIND_LABEL: Record<Holiday['kind'], string> = { feriado: 'Feriado', no_laborable: 'No laborable', provincial: 'Provincial' };

export class FpHolidays extends LitElement {
  static properties = { list: { state: true }, date: { state: true }, name: { state: true }, kind: { state: true }, error: { state: true } };
  declare list: Holiday[];
  declare date: string;
  declare name: string;
  declare kind: Holiday['kind'];
  declare error: string;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.list = [];
    this.date = today();
    this.name = '';
    this.kind = 'feriado';
    this.error = '';
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    const r = () => this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    this.list = (await holidaysRepo.list()).sort((a, b) => a.date.localeCompare(b.date));
  }

  private async add(e: Event) {
    e.preventDefault();
    if (!isValidISODate(this.date)) return void (this.error = 'Fecha inválida.');
    if (!this.name.trim()) return void (this.error = 'Poné un nombre.');
    if (this.list.some((h) => h.date === this.date)) return void (this.error = 'Esa fecha ya está cargada.');
    this.error = '';
    await holidaysRepo.create({ date: this.date, name: this.name.trim(), kind: this.kind });
    invalidateHolidays();
    this.name = '';
    toast('Feriado agregado: los vencimientos se recalculan solos', 'success');
  }

  private async onDelete(h: Holiday) {
    if (!(await confirmDialog({ title: 'Quitar feriado', message: `${formatDate(h.date)} — ${h.name}`, confirmLabel: 'Quitar', danger: true }))) return;
    await holidaysRepo.remove(h.id);
    invalidateHolidays();
  }

  render() {
    const years = [...new Set(this.list.map((h) => h.date.slice(0, 4)))];
    return html`<div class="page narrow">
      <div class="page-header"><div><h1>Feriados</h1><p class="sub">Definen los días hábiles para cobros y vencimientos</p></div></div>
      <form class="card stack" @submit=${this.add}>
        <h2>Agregar</h2>
        <div class="form-grid">
          <div class="field"><label>Fecha</label><input type="date" .value=${this.date} @change=${(e: Event) => (this.date = (e.target as HTMLInputElement).value)} /></div>
          <div class="field"><label>Nombre</label><input .value=${this.name} placeholder="Ej: Santiago Apóstol" @input=${(e: Event) => (this.name = (e.target as HTMLInputElement).value)} /></div>
          <div class="field"><label>Tipo</label>
            <select @change=${(e: Event) => (this.kind = (e.target as HTMLSelectElement).value as Holiday['kind'])}>
              ${Object.entries(KIND_LABEL).map(([k, l]) => html`<option value=${k} ?selected=${this.kind === k}>${l}</option>`)}
            </select>
          </div>
        </div>
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row"><button class="btn primary" type="submit">Agregar</button><span class="muted small">Todos los tipos cuentan como día no hábil.</span></div>
      </form>
      ${years.map(
        (y) => html`<section class="card" style="margin-top:16px">
          <div class="card-head"><h2>${y}</h2><span class="hint">${this.list.filter((h) => h.date.startsWith(y)).length}</span></div>
          ${this.list.filter((h) => h.date.startsWith(y)).map(
            (h) => html`<div class="list-row nohover">
              <span class="num d">${formatDate(h.date, 'long').replace(/ de \d{4}$/, '')}</span>
              <div class="main"><span class="t">${h.name}</span></div>
              <span class="badge ${h.kind === 'feriado' ? '' : 'info'}">${KIND_LABEL[h.kind]}</span>
              <button class="icon-btn" title="Quitar" @click=${() => this.onDelete(h)}>${icon('trash', 17)}</button>
            </div>`,
          )}
        </section>`,
      )}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .d { width: 190px; font-size: 14px; color: var(--text-2); }
      .nohover { cursor: default; }
      .nohover:hover { background: none; }
      @media (max-width: 640px) { .d { width: 120px; font-size: 13px; } }
    `,
  ];
}
customElements.define('fp-holidays', FpHolidays);
