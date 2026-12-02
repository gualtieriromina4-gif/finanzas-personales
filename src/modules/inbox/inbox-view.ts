import { LitElement, html, css, nothing } from 'lit';
import { toast } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog } from '../../ui/dialog';
import { loadFiles, undoSession, type LoadSession } from './service';

const ACCEPT = '.pdf,.xlsx,.xls,.csv,.txt,application/pdf,image/*,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';

/** Archivos elegidos desde el Inicio, para procesarlos al abrir esta pantalla. */
let pending: File[] | null = null;
export function loadFromHome(files: File[]) {
  pending = files;
  location.hash = '#/cargar';
}

export class FpInbox extends LitElement {
  static properties = { busy: { state: true }, status: { state: true }, session: { state: true }, over: { state: true } };
  declare busy: boolean;
  declare status: string;
  declare session: LoadSession | null;
  declare over: boolean;

  constructor() {
    super();
    this.busy = false;
    this.status = '';
    this.session = null;
    this.over = false;
  }
  connectedCallback() {
    super.connectedCallback();
    if (pending?.length) {
      const f = pending;
      pending = null;
      void this.run(f);
    }
  }

  private async run(files: File[]) {
    if (!files.length || this.busy) return;
    this.busy = true;
    this.session = null;
    try {
      this.session = await loadFiles(files, (m) => (this.status = m));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'danger');
    } finally {
      this.busy = false;
      this.status = '';
    }
  }
  private onPick(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    void this.run(files);
  }
  private onDrop(e: DragEvent) {
    e.preventDefault();
    this.over = false;
    void this.run([...(e.dataTransfer?.files ?? [])]);
  }
  private async onUndo() {
    if (!this.session) return;
    if (!(await confirmDialog({ title: 'Deshacer la carga', message: 'Se borran los movimientos importados, las tarjetas y cuentas creadas y se vuelven los saldos a como estaban.', confirmLabel: 'Deshacer', danger: true }))) return;
    this.busy = true;
    await undoSession(this.session.undo);
    this.busy = false;
    this.session = null;
    toast('Carga deshecha', 'success');
  }

  render() {
    const s = this.session;
    const ok = s?.results.filter((r) => r.ok) ?? [];
    const imported = ok.reduce((a, r) => a + r.imported, 0);
    const nocat = ok.reduce((a, r) => a + r.uncategorized, 0);
    return html`<div class="page narrow">
      <div class="page-header"><div>
        <h1>Cargar resúmenes</h1>
        <p class="sub">Elegí todos los resúmenes y extractos del mes juntos —tarjetas y bancos, en PDF, Excel o foto— y la app hace el resto.</p>
      </div></div>

      <label class="drop ${this.over ? 'over' : ''} ${this.busy ? 'busy' : ''}"
        @dragover=${(e: DragEvent) => { e.preventDefault(); this.over = true; }} @dragleave=${() => (this.over = false)} @drop=${this.onDrop}>
        ${this.busy ? html`<span class="spin"></span>` : icon('upload', 30)}
        <strong>${this.busy ? this.status || 'Procesando…' : s ? 'Cargar más archivos' : 'Elegir archivos'}</strong>
        <span class="small muted">${this.busy ? 'No cierres la app hasta que termine.' : 'Podés elegir varios a la vez. Se leen en tu dispositivo: no se suben a ningún lado.'}</span>
        <input type="file" multiple accept=${ACCEPT} hidden ?disabled=${this.busy} @change=${this.onPick} />
      </label>

      ${s
        ? html`
          <section class="card done">
            <div class="row between"><h2>${icon('check', 20)} Listo: ${imported} movimiento${imported === 1 ? '' : 's'} nuevo${imported === 1 ? '' : 's'}</h2>
              <button class="btn" ?disabled=${this.busy} @click=${this.onUndo}>${icon('undo', 16)} Deshacer todo</button></div>
            <p class="small muted">Saldos y deudas quedaron iguales a los del banco. Los movimientos que ya estaban cargados no se duplicaron.</p>
            <div class="row">
              <a class="btn primary" href="#/">Ver el inicio</a>
              ${nocat ? html`<a class="btn" href="#/ordenar">${icon('wand', 16)} Ordenar ${nocat} sin categoría</a>` : nothing}
            </div>
          </section>
          ${s.results.map((r) => html`<section class="card res ${r.ok ? '' : 'bad'}">
            <div class="rh">
              <span class="ic">${icon(!r.ok ? 'alert' : r.kind === 'card' ? 'wallet' : r.kind === 'bank' ? 'bank' : 'calendar', 20)}</span>
              <div class="grow">
                ${r.href ? html`<a class="t" href=${r.href}>${r.title}</a>` : html`<span class="t">${r.title}</span>`}
                ${r.created ? html` <span class="badge success">Nueva</span>` : nothing}
                ${r.file ? html`<div class="small muted">${r.file}</div>` : nothing}
              </div>
              ${r.ok && r.kind ? html`<div class="num small right"><b>${r.imported}</b> nuevos${r.skipped ? html`<br /><span class="muted">${r.skipped} ya estaban</span>` : nothing}</div>` : nothing}
            </div>
            ${r.lines.length ? html`<ul class="small">${r.lines.map((l) => html`<li>${l}</li>`)}</ul>` : nothing}
            ${r.warnings.map((w) => html`<p class="small warn">${icon('alert', 14)} ${w}</p>`)}
          </section>`)}`
        : html`<section class="card help small muted">
            <b>Qué hace con cada archivo</b>
            <ul>
              <li>Reconoce el banco y si es una tarjeta o una cuenta. Si no existe en la app, la crea.</li>
              <li>Carga los movimientos nuevos y los categoriza con lo que ya aprendió.</li>
              <li>Los pagos de tarjeta, plazos fijos y transferencias entre tus cuentas no cuentan como gasto.</li>
              <li>Deja el saldo de cada cuenta y la deuda de cada tarjeta igual a lo que dice el banco, con las fechas de cierre, vencimiento y las cuotas que faltan.</li>
            </ul>
          </section>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .drop { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 34px 18px; border: 2px dashed var(--border); border-radius: 16px; background: var(--surface); cursor: pointer; color: var(--c-primary); margin-bottom: 16px; }
      .drop strong { color: var(--text); font-size: 17px; }
      .drop.over { border-color: var(--c-primary); background: var(--c-primary-soft); }
      .drop.busy { cursor: progress; }
      .spin { width: 30px; height: 30px; border-radius: 50%; border: 3px solid var(--border); border-top-color: var(--c-primary); animation: s 0.8s linear infinite; }
      @keyframes s { to { transform: rotate(360deg); } }
      section.card { margin-bottom: 12px; display: flex; flex-direction: column; gap: 8px; }
      .done h2 { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--c-success); font-size: 18px; }
      .between { justify-content: space-between; }
      .rh { display: flex; gap: 12px; align-items: flex-start; }
      .ic { width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; background: var(--surface-2); color: var(--c-primary); flex: none; }
      .bad .ic { color: var(--c-danger); }
      .grow { flex: 1; min-width: 0; }
      .t { font-weight: 700; color: var(--text); text-decoration: none; }
      a.t:hover { text-decoration: underline; }
      .right { text-align: right; }
      ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
      .warn { color: var(--c-warning); display: flex; gap: 6px; align-items: center; margin: 0; }
      .help ul { margin-top: 6px; }
    `,
  ];
}
customElements.define('fp-inbox', FpInbox);

/** Tarjeta del inicio: elegir los archivos sin entrar a otra pantalla. */
export class FpInboxWidget extends LitElement {
  render() {
    return html`<label class="card cta">
      <span class="ic">${icon('upload', 26)}</span>
      <span class="tx"><b>Cargar resúmenes del mes</b><span class="small muted">Elegí los PDF, Excel o fotos de tus bancos y tarjetas, todos juntos.</span></span>
      <span class="btn primary">Elegir archivos</span>
      <input type="file" multiple accept=${ACCEPT} hidden @change=${(e: Event) => { const i = e.target as HTMLInputElement; const f = [...(i.files ?? [])]; i.value = ''; if (f.length) loadFromHome(f); }} />
    </label>`;
  }
  static styles = [
    sharedStyles,
    css`
      .cta { display: flex; align-items: center; gap: 14px; cursor: pointer; border: 1.5px solid var(--c-primary); }
      .ic { width: 48px; height: 48px; border-radius: 12px; display: grid; place-items: center; background: var(--c-primary-soft); color: var(--c-primary); flex: none; }
      .tx { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .tx b { font-size: 16px; }
      @media (max-width: 640px) { .cta { flex-wrap: wrap; } .cta .btn { width: 100%; justify-content: center; } }
    `,
  ];
}
customElements.define('fp-inbox-widget', FpInboxWidget);
