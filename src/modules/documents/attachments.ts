import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { addDocument, listDocuments, unlinkDocument, shrinkImage, formatSize, DOC_KINDS, type DocumentRecord, type LinkKey } from './service';

/** Adjuntos de una entidad. Uso: <fp-attachments .link=${'transaction:' + id}></fp-attachments> */
export class FpAttachments extends LitElement {
  static properties = { link: { type: String }, docs: { state: true }, busy: { state: true }, compact: { type: Boolean } };
  declare link: LinkKey;
  declare docs: DocumentRecord[];
  declare busy: boolean;
  declare compact: boolean;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.link = '';
    this.docs = [];
    this.busy = false;
    this.compact = false;
  }
  connectedCallback() {
    super.connectedCallback();
    this.unsubs = [on('data:changed', (e) => e.table === 'documents' && this.load()), on('data:replaced', () => this.load())];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  updated(ch: Map<string, unknown>) {
    if (ch.has('link')) this.load();
  }
  private async load() {
    this.docs = this.link ? await listDocuments(this.link) : [];
  }
  private async onFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    this.busy = true;
    try {
      for (const f of files) {
        if (f.size > 25 * 1024 * 1024) {
          toast(`"${f.name}" pesa más de 25 MB: no se adjuntó`, 'danger');
          continue;
        }
        await addDocument(await shrinkImage(f), { name: f.name, links: [this.link] });
      }
      toast(files.length === 1 ? 'Archivo adjuntado' : `${files.length} archivos adjuntados`, 'success');
    } finally {
      this.busy = false;
    }
  }
  private async unlink(d: DocumentRecord) {
    await unlinkDocument(d.id, this.link);
    toast('Quitado de acá (sigue en Documentos)', 'info');
  }
  render() {
    return html`<div class="att">
      <div class="head"><span class="ttl">${icon('paperclip', 16)} Adjuntos${this.docs.length ? ` (${this.docs.length})` : ''}</span>
        <label class="btn sm ${this.busy ? 'dis' : ''}">${icon('plus', 15)} ${this.busy ? 'Guardando…' : 'Adjuntar'}
          <input type="file" multiple hidden accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" ?disabled=${this.busy} @change=${this.onFiles} /></label>
      </div>
      ${this.docs.length
        ? html`<ul>${this.docs.map((d) => html`<li>
            <a href="#/documentos/${d.id}" class="doc">${icon(d.mime.startsWith('image/') ? 'image' : 'file', 17)}<span class="nm">${d.name}</span></a>
            <span class="small muted">${DOC_KINDS[d.kind]} · ${formatDate(d.date)} · ${formatSize(d.size)}</span>
            <button class="icon-btn" aria-label="Quitar ${d.name}" @click=${() => this.unlink(d)}>${icon('x', 15)}</button>
          </li>`)}</ul>`
        : this.compact ? nothing : html`<p class="small muted empty-t">Comprobantes, facturas, contratos… Se guardan en este dispositivo y viajan en el backup.</p>`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .att { display: flex; flex-direction: column; gap: 8px; }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ttl { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; }
      .btn.sm { padding: 5px 10px; font-size: 13px; min-height: 0; }
      .btn.dis { opacity: 0.6; pointer-events: none; }
      ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
      li { display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--border); }
      li:last-child { border-bottom: 0; }
      .doc { display: flex; align-items: center; gap: 7px; color: inherit; text-decoration: none; min-width: 0; }
      .doc:hover .nm { text-decoration: underline; }
      .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .empty-t { margin: 0; }
      @media (max-width: 560px) { li { grid-template-columns: 1fr auto; } li .small { grid-column: 1; grid-row: 2; } li .icon-btn { grid-row: 1 / span 2; grid-column: 2; } }
    `,
  ];
}
customElements.define('fp-attachments', FpAttachments);
