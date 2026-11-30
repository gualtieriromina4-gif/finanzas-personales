import { LitElement, html, css, nothing } from 'lit';
import { registry, type SearchResult } from '../../app/registry';
import { parseQuery, matchScore, highlight } from '../../core/search';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';

interface Group {
  id: string;
  label: string;
  results: SearchResult[];
}

const RECENT_KEY = 'fp.recentSearches';
function recent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
  } catch {
    return [];
  }
}
function remember(q: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...recent().filter((x) => x !== q)].slice(0, 6)));
  } catch {
    /* sin almacenamiento */
  }
}

export class FpSearch extends LitElement {
  static properties = { q: { state: true }, groups: { state: true }, busy: { state: true } };
  declare q: string;
  declare groups: Group[] | null;
  declare busy: boolean;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  constructor() {
    super();
    this.q = new URLSearchParams(location.hash.split('?')[1] ?? '').get('q') ?? '';
    this.groups = null;
    this.busy = false;
  }
  firstUpdated() {
    const input = this.renderRoot.querySelector('input');
    input?.focus();
    if (this.q) this.run();
  }
  private onInput(e: Event) {
    this.q = (e.target as HTMLInputElement).value;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 160);
  }
  private async run() {
    const q = this.q.trim();
    const my = ++this.seq;
    history.replaceState(null, '', `#/buscar${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    if (q.length < 2) {
      this.groups = null;
      return;
    }
    this.busy = true;
    const pq = parseQuery(q);
    const pages: SearchResult[] = registry
      .nav()
      .map((n) => ({ n, s: matchScore({ ...pq, amount: null }, [n.label]) }))
      .filter((x) => x.s)
      .map(({ n, s }) => ({ id: n.path, title: n.label, subtitle: 'Sección', href: `#${n.path}`, score: s, icon: n.icon }));
    const provs = registry.searchProviders();
    const res = await Promise.allSettled(provs.map((p) => p.search(q)));
    if (my !== this.seq) return;
    const groups: Group[] = [];
    if (pages.length) groups.push({ id: 'pages', label: 'Secciones', results: pages });
    res.forEach((r, i) => {
      if (r.status === 'fulfilled' && r.value.length) groups.push({ id: provs[i].id, label: provs[i].label, results: r.value });
      if (r.status === 'rejected') console.error('[buscar]', provs[i].id, r.reason);
    });
    this.groups = groups;
    this.busy = false;
  }
  private onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      const first = this.groups?.[0]?.results[0];
      if (first) this.open(first);
    }
  }
  private open(r: SearchResult) {
    if (this.q.trim()) remember(this.q.trim());
    location.hash = r.href.replace(/^#/, '');
  }
  private hl(text: string) {
    const words = parseQuery(this.q).words;
    return highlight(text, words).map((p) => (p.hit ? html`<mark>${p.t}</mark>` : p.t));
  }
  render() {
    const g = this.groups;
    const total = g?.reduce((a, x) => a + x.results.length, 0) ?? 0;
    const rec = recent();
    return html`<div class="page">
      <div class="box">
        ${icon('search', 20)}
        <input type="search" placeholder="Buscar movimientos, cuentas, documentos, importes…" aria-label="Buscar" .value=${this.q} @input=${this.onInput} @keydown=${this.onKey} enterkeyhint="search" autocomplete="off" />
      </div>
      <p class="small muted tip">Probá con un comercio ("carrefour"), un importe ("25.000"), una categoría o el nombre de un archivo. Atajo: <kbd>Ctrl</kbd>+<kbd>K</kbd> o <kbd>/</kbd>.</p>
      ${!g
        ? rec.length
          ? html`<section class="card"><div class="card-head"><h2>Búsquedas recientes</h2></div>${rec.map((r) => html`<button class="list-row rb" @click=${() => { this.q = r; this.run(); }}>${icon('history', 17)} ${r}</button>`)}</section>`
          : nothing
        : !total
          ? html`<p class="empty">${this.busy ? 'Buscando…' : `Nada encontrado para "${this.q}".`}</p>`
          : g.map((grp) => html`<section class="card grp">
              <div class="card-head"><h2>${grp.label}</h2><span class="hint">${grp.results.length}${grp.results.length >= 40 ? '+' : ''}</span></div>
              ${grp.results.map((r) => html`<a class="list-row" href=${r.href} @click=${() => this.q.trim() && remember(this.q.trim())}>
                <span class="ic">${icon(r.icon ?? 'search', 17)}</span>
                <span class="grow"><span class="t">${this.hl(r.title)}</span>${r.subtitle ? html`<span class="small muted s">${this.hl(r.subtitle)}</span>` : nothing}</span>
                ${r.amount ? html`<span class="num amt">${r.amount}</span>` : nothing}
              </a>`)}
            </section>`)}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .box { display: flex; align-items: center; gap: 10px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 4px 14px; box-shadow: var(--shadow); color: var(--text-3); position: sticky; top: 8px; z-index: 2; }
      .box input { border: 0; box-shadow: none; font-size: 17px; padding: 12px 0; background: transparent; outline: none; }
      .tip { margin: 8px 4px 16px; }
      kbd { font: inherit; font-size: 11px; border: 1px solid var(--border); border-radius: 4px; padding: 0 4px; background: var(--surface-2); }
      .grp { margin-bottom: 14px; }
      .hint { font-size: 12px; color: var(--text-3); }
      .ic { width: 32px; height: 32px; border-radius: 9px; background: var(--surface-2); display: grid; place-items: center; color: var(--text-2); flex: none; }
      .grow { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .t, .s { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .amt { white-space: nowrap; font-weight: 600; }
      mark { background: var(--c-warning-soft); color: inherit; border-radius: 3px; padding: 0 1px; }
      .rb { width: 100%; border: 0; background: none; font: inherit; color: inherit; text-align: left; gap: 10px; }
    `,
  ];
}
customElements.define('fp-search', FpSearch);
