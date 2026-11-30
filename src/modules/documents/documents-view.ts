import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog } from '../../ui/dialog';
import { back } from '../../ui/format';
import { fold } from '../../core/search';
import { listAccounts } from '../accounts/service';
import { rulesRepo } from '../rules/service';
import { cardsRepo } from '../cards/service';
import { loansRepo } from '../loans/service';
import { goalsRepo } from '../goals/service';
import {
  addDocument, listDocuments, getDocument, updateDocument, removeDocument, linkDocument, unlinkDocument, describeLinks, shrinkImage, formatSize,
  DOC_KINDS, type DocumentRecord, type DocKind, type LinkInfo,
} from './service';

/* ───────── Lista ───────── */
export class FpDocuments extends LitElement {
  static properties = { docs: { state: true }, q: { state: true }, kind: { state: true }, busy: { state: true }, linked: { state: true } };
  declare docs: DocumentRecord[] | null;
  declare q: string;
  declare kind: DocKind | '';
  declare busy: boolean;
  declare linked: Map<string, number>;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.docs = null;
    this.q = '';
    this.kind = '';
    this.busy = false;
    this.linked = new Map();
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
    this.docs = await listDocuments();
  }
  private async onFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    this.busy = true;
    let last: DocumentRecord | null = null;
    for (const f of files) {
      if (f.size > 25 * 1024 * 1024) {
        toast(`"${f.name}" pesa más de 25 MB: no se guardó`, 'danger');
        continue;
      }
      last = await addDocument(await shrinkImage(f), { name: f.name });
    }
    this.busy = false;
    if (files.length === 1 && last) location.hash = `#/documentos/${last.id}`;
    else toast(`${files.length} documentos guardados`, 'success');
  }
  render() {
    const docs = this.docs;
    const q = fold(this.q.trim());
    const shown = (docs ?? []).filter((d) => (!this.kind || d.kind === this.kind) && (!q || fold(`${d.name} ${d.notes}`).includes(q)));
    const total = (docs ?? []).reduce((a, d) => a + d.size, 0);
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Documentos</h1><p class="sub">Comprobantes, facturas, resúmenes y contratos, guardados en este dispositivo</p></div>
        <label class="btn primary ${this.busy ? 'dis' : ''}">${icon('upload', 17)} ${this.busy ? 'Guardando…' : 'Subir archivos'}
          <input type="file" multiple hidden accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" @change=${this.onFiles} /></label>
      </div>
      <section class="card">
        <div class="filters">
          <input type="search" placeholder="Buscar por nombre o nota" .value=${this.q} @input=${(e: Event) => (this.q = (e.target as HTMLInputElement).value)} />
          <select aria-label="Tipo" @change=${(e: Event) => (this.kind = (e.target as HTMLSelectElement).value as DocKind | '')}>
            <option value="">Todos los tipos</option>
            ${Object.entries(DOC_KINDS).map(([k, v]) => html`<option value=${k} ?selected=${this.kind === k}>${v}</option>`)}
          </select>
        </div>
        ${docs == null
          ? html`<p class="muted">Cargando…</p>`
          : !docs.length
            ? html`<p class="empty">Todavía no guardaste documentos. También podés adjuntarlos desde un movimiento, una cuenta o una regla.</p>`
            : shown.length
              ? shown.map((d) => html`<a class="list-row" href="#/documentos/${d.id}">
                  <span class="ic">${icon(d.mime.startsWith('image/') ? 'image' : 'file', 20)}</span>
                  <span class="grow"><strong>${d.name}</strong><span class="small muted">${DOC_KINDS[d.kind]} · ${formatDate(d.date)} · ${formatSize(d.size)}${d.links.length ? ` · ${d.links.length} vínculo${d.links.length > 1 ? 's' : ''}` : ' · sin vincular'}</span></span>
                  ${icon('chevronRight', 18)}
                </a>`)
              : html`<p class="empty">Nada coincide con el filtro.</p>`}
        ${docs?.length ? html`<p class="small muted foot">${docs.length} documentos · ${formatSize(total)} · se incluyen en el backup.</p>` : nothing}
      </section>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .btn.dis { opacity: 0.6; pointer-events: none; }
      .filters { display: grid; grid-template-columns: 1fr 220px; gap: 8px; margin-bottom: 8px; }
      .ic { width: 38px; height: 38px; border-radius: 10px; background: var(--surface-2); display: grid; place-items: center; color: var(--text-2); flex: none; }
      .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .grow strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
      .foot { margin: 10px 0 0; }
      @media (max-width: 560px) { .filters { grid-template-columns: 1fr; } }
    `,
  ];
}
customElements.define('fp-documents', FpDocuments);

/* ───────── Detalle ───────── */
interface Target { key: string; label: string }

export class FpDocument extends LitElement {
  static properties = { docId: { type: String }, doc: { state: true }, url: { state: true }, links: { state: true }, targets: { state: true }, linkType: { state: true } };
  declare docId: string;
  declare doc: DocumentRecord | null | undefined;
  declare url: string | null;
  declare links: LinkInfo[];
  declare targets: Record<string, Target[]>;
  declare linkType: string;
  constructor() {
    super();
    this.docId = '';
    this.doc = null;
    this.url = null;
    this.links = [];
    this.targets = {};
    this.linkType = 'account';
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    if (this.url) URL.revokeObjectURL(this.url);
  }
  updated(ch: Map<string, unknown>) {
    if (ch.has('docId')) this.load(true);
  }
  private async load(fresh = false) {
    const d = await getDocument(this.docId);
    this.doc = d && !d.deletedAt ? d : undefined;
    if (!this.doc) return;
    if (fresh) {
      if (this.url) URL.revokeObjectURL(this.url);
      this.url = URL.createObjectURL(this.doc.blob);
    }
    this.links = await describeLinks(this.doc.links);
    if (fresh) await this.loadTargets();
  }
  private async loadTargets() {
    const accs = await listAccounts();
    const name = (id: string) => accs.find((a) => a.id === id)?.name ?? '';
    this.targets = {
      account: accs.map((a) => ({ key: `account:${a.id}`, label: a.name })),
      rule: (await rulesRepo.list()).map((r) => ({ key: `rule:${r.id}`, label: r.name })),
      card: (await cardsRepo.list()).map((c) => ({ key: `card:${c.id}`, label: name(c.accountId) || 'Tarjeta' })),
      loan: (await loansRepo.list()).map((l) => ({ key: `loan:${l.id}`, label: name(l.accountId) || 'Préstamo' })),
      goal: (await goalsRepo.list()).map((g) => ({ key: `goal:${g.id}`, label: g.name })),
    };
  }
  private async save(patch: Partial<DocumentRecord>) {
    await updateDocument(this.docId, patch);
    await this.load();
  }
  private async addLink(key: string) {
    if (!key) return;
    await linkDocument(this.docId, key);
    await this.load();
    toast('Vinculado', 'success');
  }
  private async onDelete() {
    if (!(await confirmDialog({ title: 'Eliminar documento', message: 'Deja de aparecer en todos lados. Queda registrado en el historial.', confirmLabel: 'Eliminar', danger: true }))) return;
    await removeDocument(this.docId);
    toast('Documento eliminado', 'success');
    back('/documentos');
  }
  render() {
    const d = this.doc;
    if (d === null) return html`<div class="page"><p class="muted">Cargando…</p></div>`;
    if (!d) return html`<div class="page"><p class="empty">El documento no existe. <a href="#/documentos">Volver</a></p></div>`;
    const isImg = d.mime.startsWith('image/');
    const isPdf = d.mime === 'application/pdf';
    const avail = (this.targets[this.linkType] ?? []).filter((t) => !d.links.includes(t.key));
    return html`<div class="page">
      <div class="page-header">
        <div><h1 class="ttl">${d.name}</h1><p class="sub">${DOC_KINDS[d.kind]} · ${formatSize(d.size)}</p></div>
        <div class="row">
          ${this.url ? html`<a class="btn" href=${this.url} download=${d.name}>${icon('download', 17)} Descargar</a>` : nothing}
          ${this.url ? html`<a class="btn" href=${this.url} target="_blank" rel="noopener">${icon('file', 17)} Abrir</a>` : nothing}
          <button class="btn danger" @click=${this.onDelete}>${icon('trash', 17)}</button>
        </div>
      </div>
      <div class="grid">
        <section class="card span-7 prev">
          ${isImg && this.url
            ? html`<img src=${this.url} alt=${d.name} />`
            : isPdf && this.url
              ? html`<object data=${this.url} type="application/pdf" aria-label=${d.name}><p class="muted">Tu navegador no muestra PDF acá. <a href=${this.url} target="_blank" rel="noopener">Abrirlo</a>.</p></object>`
              : html`<p class="empty">${icon('file', 30)}<br />Sin vista previa para este tipo de archivo. Usá Abrir o Descargar.</p>`}
        </section>
        <section class="card span-5">
          <div class="form-grid one">
            <div class="field"><label for="n">Nombre</label><input id="n" .value=${d.name} @change=${(e: Event) => this.save({ name: (e.target as HTMLInputElement).value.trim() || d.name })} /></div>
            <div class="field"><label for="k">Tipo</label>
              <select id="k" @change=${(e: Event) => this.save({ kind: (e.target as HTMLSelectElement).value as DocKind })}>
                ${Object.entries(DOC_KINDS).map(([k, v]) => html`<option value=${k} ?selected=${d.kind === k}>${v}</option>`)}
              </select></div>
            <div class="field"><label for="dt">Fecha</label><input id="dt" type="date" .value=${d.date} @change=${(e: Event) => this.save({ date: (e.target as HTMLInputElement).value || d.date })} /></div>
            <div class="field"><label for="nt">Notas</label><textarea id="nt" rows="3" .value=${d.notes} placeholder="Ej: garantía hasta 2028, número de factura…" @change=${(e: Event) => this.save({ notes: (e.target as HTMLTextAreaElement).value })}></textarea></div>
          </div>
          <div class="divider"></div>
          <h3 class="h3">Vinculado a</h3>
          ${this.links.length
            ? this.links.map((l) => html`<div class="lk"><a href=${l.href} class=${l.exists ? '' : 'gone'}>${l.label}</a>
                <button class="icon-btn" aria-label="Desvincular" @click=${async () => { await unlinkDocument(d.id, l.key); await this.load(); }}>${icon('x', 15)}</button></div>`)
            : html`<p class="small muted">Sin vínculos. Para vincularlo a un movimiento, abrí el movimiento y usá "Adjuntar", o elegí acá:</p>`}
          <div class="addl">
            <select aria-label="Tipo de vínculo" @change=${(e: Event) => (this.linkType = (e.target as HTMLSelectElement).value)}>
              <option value="account">Cuenta</option><option value="rule">Recurrente</option><option value="card">Tarjeta</option><option value="loan">Préstamo</option><option value="goal">Objetivo</option>
            </select>
            <select aria-label="Elegir" @change=${(e: Event) => { const s = e.target as HTMLSelectElement; this.addLink(s.value); s.value = ''; }}>
              <option value="">${avail.length ? 'Vincular a…' : 'No hay más para vincular'}</option>
              ${avail.map((t) => html`<option value=${t.key}>${t.label}</option>`)}
            </select>
          </div>
        </section>
      </div>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .ttl { overflow-wrap: anywhere; }
      .span-7 { grid-column: span 7; }
      .span-5 { grid-column: span 5; }
      @media (max-width: 900px) { .span-7, .span-5 { grid-column: span 12; } }
      .prev { display: flex; align-items: center; justify-content: center; min-height: 260px; padding: 10px; }
      .prev img { max-width: 100%; max-height: 75vh; border-radius: 8px; }
      .prev object { width: 100%; height: 75vh; border: 0; border-radius: 8px; }
      .form-grid.one { grid-template-columns: 1fr; }
      .h3 { font-size: 14px; margin: 0 0 8px; }
      .lk { display: flex; align-items: center; justify-content: space-between; padding: 5px 0; border-bottom: 1px solid var(--border); font-size: 14px; }
      .lk a { color: var(--c-primary); text-decoration: none; }
      .lk a.gone { color: var(--text-3); text-decoration: line-through; }
      .addl { display: grid; grid-template-columns: 140px 1fr; gap: 8px; margin-top: 10px; }
    `,
  ];
}
customElements.define('fp-document', FpDocument);
