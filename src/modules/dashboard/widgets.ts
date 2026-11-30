import { LitElement, html, css } from 'lit';
import { ROADMAP } from '../../app/roadmap';
import { on } from '../../core/events';
import { formatDateTime } from '../../core/dates';
import { getSettings } from '../../data/settings';
import { getStorageStatus, formatBytes, type StorageStatus } from '../../data/storage';
import { CURRENT_SCHEMA_VERSION } from '../../data/schema';
import { getDB } from '../../data/db';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';

/** Widget: estado de los datos locales. */
export class FpDataStatusWidget extends LitElement {
  static properties = { storage: { state: true }, changes: { state: true } };
  declare storage: StorageStatus | null;
  declare changes: number;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.storage = null;
    this.changes = 0;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.load();
    const r = () => this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r), on('settings:changed', r)];
  }
  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }

  private async load() {
    [this.storage, this.changes] = await Promise.all([getStorageStatus(), getDB().table('auditLog').count()]);
  }

  render() {
    const s = getSettings();
    const st = this.storage;
    return html`<div class="card">
      <div class="card-head"><h2>Tus datos</h2><a class="hint" href="#/ajustes">Ajustes</a></div>
      <div class="rows">
        <div class="r">${icon('shield', 18)}<span>Almacenamiento protegido</span>
          ${st == null ? html`<span class="badge">…</span>` : st.persisted ? html`<span class="badge success">Sí</span>` : html`<span class="badge warning">No</span>`}
        </div>
        <div class="r">${icon('download', 18)}<span>Último backup</span>
          <span class="v">${s.lastBackupAt ? formatDateTime(s.lastBackupAt) : html`<span class="badge warning">Nunca</span>`}</span>
        </div>
        <div class="r">${icon('database', 18)}<span>Espacio usado</span><span class="v num">${formatBytes(st?.usageBytes ?? null)}</span></div>
        <div class="r">${icon('history', 18)}<span>Cambios registrados</span><span class="v num">${this.changes}</span></div>
        <div class="r">${icon('layers', 18)}<span>Versión de esquema</span><span class="v num">${CURRENT_SCHEMA_VERSION}</span></div>
      </div>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .rows { display: flex; flex-direction: column; }
      .r { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--border); color: var(--text-2); }
      .r:last-child { border-bottom: none; }
      .r span:nth-child(2) { flex: 1; color: var(--text); }
      .v { color: var(--text-2); font-size: 14px; }
      a.hint { text-decoration: none; }
    `,
  ];
}
customElements.define('fp-data-status-widget', FpDataStatusWidget);

/** Widget: plan de desarrollo. */
export class FpRoadmapWidget extends LitElement {
  static properties = { open: { state: true } };
  declare open: boolean;
  constructor() {
    super();
    this.open = false;
  }
  render() {
    const done = ROADMAP.filter((s) => s.status === 'done').length;
    const cur = ROADMAP.find((s) => s.status === 'current');
    if (!this.open)
      return html`<div class="card compact">
        <div class="card-head"><h2>Plan de desarrollo</h2><span class="hint">${done} de ${ROADMAP.length} etapas</span></div>
        <div class="pb"><span style="width:${(done / ROADMAP.length) * 100}%"></span></div>
        <div class="row">${cur ? html`<span class="small">En curso: <b>${cur.id} ${cur.name}</b> — ${cur.detail}</span>` : null}<span class="spacer"></span><button class="btn" @click=${() => (this.open = true)}>Ver plan</button></div>
      </div>`;
    return html`<div class="card">
      <div class="card-head"><h2>Plan de desarrollo</h2><button class="btn" @click=${() => (this.open = false)}>Ocultar</button></div>
      <ol>
        ${ROADMAP.map(
          (s) => html`<li class=${s.status}>
            <span class="dot"></span>
            <span class="id num">${s.id}</span>
            <div><strong>${s.name}</strong><span>${s.detail}</span></div>
            ${s.status === 'current' ? html`<span class="badge info">En curso</span>` : s.status === 'done' ? html`<span class="badge success">Lista</span>` : null}
          </li>`,
        )}
      </ol>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .pb { height: 8px; background: var(--surface-2); border-radius: 99px; overflow: hidden; margin: 4px 0 12px; }
      .pb span { display: block; height: 100%; background: var(--c-success); border-radius: 99px; }
      .spacer { flex: 1; }
      ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 4px 18px; }
      li { display: flex; align-items: center; gap: 10px; padding: 8px 0; }
      li div { display: flex; flex-direction: column; flex: 1; min-width: 0; }
      li div span { font-size: 12px; color: var(--text-3); }
      li strong { font-size: 14px; font-weight: 600; }
      .id { font-size: 12px; color: var(--text-3); width: 26px; }
      .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--border); flex: none; }
      li.done .dot { background: var(--c-success); }
      li.current .dot { background: var(--c-info); box-shadow: 0 0 0 4px var(--c-info-soft); }
      li.next strong { color: var(--text-2); }
    `,
  ];
}
customElements.define('fp-roadmap-widget', FpRoadmapWidget);
