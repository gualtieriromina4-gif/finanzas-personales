import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { categoriesRepo, buildTree } from './service';
import { CATEGORY_COLORS, type Category, type CategoryKind } from './model';

interface Draft {
  id: string | null;
  name: string;
  kind: CategoryKind;
  parentId: string | null;
  color: string;
  archived: boolean;
}

export class FpCategories extends LitElement {
  static properties = { all: { state: true }, kind: { state: true }, draft: { state: true }, showArchived: { state: true }, error: { state: true } };
  declare all: Category[];
  declare kind: CategoryKind;
  declare draft: Draft | null;
  declare showArchived: boolean;
  declare error: string;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.all = [];
    this.kind = 'expense';
    this.draft = null;
    this.showArchived = false;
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
    this.all = await categoriesRepo.list();
  }

  private edit(c: Category) {
    this.error = '';
    this.draft = { id: c.id, name: c.name, kind: c.kind, parentId: c.parentId, color: c.color, archived: c.archived };
    this.scrollIntoForm();
  }

  private add(parentId: string | null) {
    this.error = '';
    const parent = parentId ? this.all.find((c) => c.id === parentId) : undefined;
    this.draft = { id: null, name: '', kind: this.kind, parentId, color: parent?.color ?? CATEGORY_COLORS[0], archived: false };
    this.scrollIntoForm();
  }

  private async scrollIntoForm() {
    await this.updateComplete;
    const el = this.renderRoot.querySelector('#cat-name') as HTMLInputElement | null;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el?.focus();
  }

  private async save(e: Event) {
    e.preventDefault();
    const d = this.draft!;
    const name = d.name.trim();
    if (!name) return void (this.error = 'Poné un nombre.');
    const dup = this.all.find((c) => c.id !== d.id && c.kind === d.kind && c.parentId === d.parentId && c.name.toLowerCase() === name.toLowerCase());
    if (dup) return void (this.error = 'Ya existe una categoría con ese nombre en el mismo lugar.');
    if (d.id) {
      await categoriesRepo.update(d.id, { name, parentId: d.parentId, color: d.color, archived: d.archived });
      // Las subcategorías heredan el color de la principal.
      if (!d.parentId) for (const ch of this.all.filter((c) => c.parentId === d.id && c.color !== d.color)) await categoriesRepo.update(ch.id, { color: d.color });
    } else {
      const siblings = this.all.filter((c) => c.kind === d.kind && c.parentId === d.parentId);
      await categoriesRepo.create({ name, kind: d.kind, parentId: d.parentId, color: d.color, order: siblings.reduce((m, c) => Math.max(m, c.order), -1) + 1, archived: false });
    }
    toast('Categoría guardada', 'success');
    this.draft = null;
  }

  private async toggleArchive() {
    const d = this.draft!;
    await categoriesRepo.update(d.id!, { archived: !d.archived });
    toast(d.archived ? 'Categoría reactivada' : 'Categoría archivada: ya no aparece al cargar movimientos', 'success');
    this.draft = null;
  }

  private renderForm() {
    const d = this.draft!;
    const roots = this.all.filter((c) => c.kind === d.kind && !c.parentId && c.id !== d.id);
    const hasChildren = d.id ? this.all.some((c) => c.parentId === d.id) : false;
    return html`<form class="card stack editor" @submit=${this.save}>
      <h2>${d.id ? 'Editar categoría' : 'Nueva categoría'}</h2>
      <div class="form-grid">
        <div class="field"><label>Nombre</label><input id="cat-name" .value=${d.name} @input=${(e: Event) => (this.draft = { ...d, name: (e.target as HTMLInputElement).value })} /></div>
        <div class="field"><label>Dentro de</label>
          <select ?disabled=${hasChildren} @change=${(e: Event) => (this.draft = { ...d, parentId: (e.target as HTMLSelectElement).value || null })}>
            <option value="" ?selected=${!d.parentId}>— Es categoría principal —</option>
            ${roots.map((r) => html`<option value=${r.id} ?selected=${d.parentId === r.id}>${r.name}</option>`)}
          </select>
          ${hasChildren ? html`<span class="help">Tiene subcategorías: sigue siendo principal.</span>` : null}
        </div>
      </div>
      ${!d.parentId
        ? html`<div class="field"><label>Color</label><div class="colors">${CATEGORY_COLORS.map((c) => html`<button type="button" class="sw ${d.color === c ? 'on' : ''}" style="background:${c}" @click=${() => (this.draft = { ...d, color: c })}></button>`)}</div></div>`
        : null}
      ${this.error ? html`<p class="error">${this.error}</p>` : null}
      <div class="row">
        <button class="btn primary" type="submit">Guardar</button>
        <button class="btn" type="button" @click=${() => (this.draft = null)}>Cancelar</button>
        ${d.id ? html`<span style="flex:1"></span><button class="btn" type="button" @click=${this.toggleArchive}>${icon('archive', 17)} ${d.archived ? 'Reactivar' : 'Archivar'}</button>` : null}
      </div>
      <p class="muted small">Las categorías no se borran (los movimientos viejos las siguen usando): se archivan.</p>
    </form>`;
  }

  render() {
    const tree = buildTree(this.all, this.kind, this.showArchived);
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Categorías</h1><p class="sub">Dos niveles: principal › subcategoría</p></div>
        <button class="btn primary" @click=${() => this.add(null)}>${icon('plus', 17)} Nueva categoría</button>
      </div>
      <div class="row bar">
        <div class="seg">
          <button class=${this.kind === 'expense' ? 'on' : ''} @click=${() => { this.kind = 'expense'; this.draft = null; }}>Gastos</button>
          <button class=${this.kind === 'income' ? 'on' : ''} @click=${() => { this.kind = 'income'; this.draft = null; }}>Ingresos</button>
        </div>
        <label class="muted small arch"><input type="checkbox" .checked=${this.showArchived} @change=${(e: Event) => (this.showArchived = (e.target as HTMLInputElement).checked)} /> Mostrar archivadas</label>
      </div>

      ${this.draft ? this.renderForm() : null}

      <div class="cats">
        ${tree.map(
          (n) => html`<section class="card cat">
            <div class="head">
              <span class="dot" style="background:${n.category.color}"></span>
              <button class="name" @click=${() => this.edit(n.category)}>${n.category.name}</button>
              ${n.category.archived ? html`<span class="badge">Archivada</span>` : null}
              <span style="flex:1"></span>
              <button class="icon-btn" title="Agregar subcategoría" @click=${() => this.add(n.category.id)}>${icon('plus', 18)}</button>
            </div>
            ${n.children.length
              ? html`<div class="kids">${n.children.map((c) => html`<button class="chip ${c.archived ? 'arch' : ''}" @click=${() => this.edit(c)}>${c.name}</button>`)}</div>`
              : null}
          </section>`,
        )}
      </div>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .bar { justify-content: space-between; margin-bottom: 14px; }
      .arch { display: flex; align-items: center; gap: 6px; cursor: pointer; }
      .arch input { width: 16px; height: 16px; min-height: 0; accent-color: var(--c-primary); }
      .editor { margin-bottom: 16px; border-color: var(--c-primary); }
      .cats { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
      .cat { padding: 12px 14px; }
      .head { display: flex; align-items: center; gap: 10px; }
      .name { font: inherit; font-weight: 650; border: 0; background: none; color: var(--text); cursor: pointer; padding: 4px 0; }
      .name:hover { color: var(--c-primary); }
      .kids { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
      .chip { font: inherit; font-size: 13px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-2); padding: 4px 10px; border-radius: 999px; cursor: pointer; }
      .chip:hover { border-color: var(--c-primary); color: var(--c-primary); }
      .chip.arch { text-decoration: line-through; opacity: 0.6; }
      .colors { display: flex; gap: 8px; flex-wrap: wrap; }
      .sw { width: 28px; height: 28px; border-radius: 50%; border: 3px solid transparent; cursor: pointer; padding: 0; }
      .sw.on { border-color: var(--surface); box-shadow: 0 0 0 2px var(--text); }
    `,
  ];
}
customElements.define('fp-categories', FpCategories);
