import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { on, toast } from '../../core/events';
import { formatMoney } from '../../core/money';
import { formatDate } from '../../core/dates';
import type { MerchantGroup, RuleKind } from '../../core/categorize';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog } from '../../ui/dialog';
import { categoriesRepo, buildTree, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { recategorizeBulk } from '../transactions/service';
import {
  organizeGroups, periodFrom, saveCategoryRule, removeCategoryRule, listCategoryRules, applyRule, applyAllRules,
  undoRecategorize, ruleMatchesExisting, isOther, categoryRulesRepo, RuleError, type OrgItem, type Scope, type RuleInput,
} from './service';
import type { CategoryRule } from './model';

interface Pick {
  categoryId: string;
  makeRule: boolean;
  pattern: string;
  excluded: Set<string>;
}

const PAGE = 25;

export class FpOrganize extends LitElement {
  static properties = {
    tab: { state: true }, scope: { state: true }, months: { state: true }, q: { state: true }, groups: { state: true },
    open: { state: true }, picks: { state: true }, undo: { state: true }, rules: { state: true }, ruleForm: { state: true },
    preview: { state: true }, busy: { state: true }, shown: { state: true }, ruleErr: { state: true },
  };
  declare tab: 'sort' | 'rules';
  declare scope: Scope;
  declare months: number | null;
  declare q: string;
  declare groups: MerchantGroup<OrgItem>[] | null;
  declare open: Set<string>;
  declare picks: Map<string, Pick>;
  declare undo: { prev: Map<string, string>; label: string; ruleId?: string } | null;
  declare rules: CategoryRule[];
  declare ruleForm: (RuleInput & { id?: string; applyNow: boolean }) | null;
  declare preview: number | null;
  declare busy: boolean;
  declare shown: number;
  declare ruleErr: string;
  private cats: Category[] = [];
  private catById = new Map<string, Category>();
  private accounts: Account[] = [];
  private unsubs: Array<() => void> = [];
  private qTimer = 0;
  private pvTimer = 0;

  constructor() {
    super();
    const p = new URLSearchParams(location.hash.split('?')[1] ?? '');
    this.tab = p.get('tab') === 'reglas' ? 'rules' : 'sort';
    this.scope = p.get('ver') === 'todos' ? 'all' : 'others';
    this.months = 12;
    this.q = p.get('q') ?? '';
    this.groups = null;
    this.open = new Set();
    this.picks = new Map();
    this.undo = null;
    this.rules = [];
    this.ruleForm = null;
    this.preview = null;
    this.busy = false;
    this.shown = PAGE;
    this.ruleErr = '';
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    const r = () => !this.busy && this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    this.cats = (await categoriesRepo.list()).filter((c) => !c.archived);
    this.catById = new Map((await categoriesRepo.list({ includeDeleted: true })).map((c) => [c.id, c]));
    this.accounts = await listAccounts();
    this.rules = await listCategoryRules();
    this.groups = await organizeGroups(this.scope, periodFrom(this.months), this.q);
  }
  private reload(reset = true) {
    if (reset) {
      this.open = new Set();
      this.shown = PAGE;
    }
    this.groups = null;
    this.load();
  }

  /* ───────── helpers ───────── */
  private catName = (id: string | null) => (id ? fullName(this.catById.get(id), this.catById) : 'Sin categoría');
  private money = (c: number) => formatMoney(c, 'ARS', { decimals: 'never' });
  private catSelect(kind: RuleKind, value: string, onPick: (id: string) => void, label = 'Categoría'): TemplateResult {
    const tree = buildTree(this.cats, kind);
    return html`<select aria-label=${label} @change=${(e: Event) => onPick((e.target as HTMLSelectElement).value)}>
      <option value="" ?selected=${!value}>Elegí una categoría…</option>
      ${tree.map((n) => html`<optgroup label=${n.category.name}>
        <option value=${n.category.id} ?selected=${value === n.category.id}>${n.category.name}${n.children.length ? ' (general)' : ''}</option>
        ${n.children.map((c) => html`<option value=${c.id} ?selected=${value === c.id}>${c.name}</option>`)}
      </optgroup>`)}
    </select>`;
  }
  private pick(g: MerchantGroup<OrgItem>): Pick {
    let p = this.picks.get(g.key);
    if (!p) {
      const known = [...g.categories.keys()].filter((c): c is string => !!c && !isOther(this.catById.get(c)));
      p = { categoryId: known.length === 1 && this.scope === 'all' ? known[0] : '', makeRule: !!g.pattern, pattern: g.pattern, excluded: new Set() };
      this.picks.set(g.key, p);
    }
    return p;
  }
  private setPick(key: string, patch: Partial<Pick>) {
    const p = this.picks.get(key)!;
    this.picks = new Map(this.picks).set(key, { ...p, ...patch });
  }
  private toggle(key: string) {
    const s = new Set(this.open);
    s.has(key) ? s.delete(key) : s.add(key);
    this.open = s;
  }

  /* ───────── acciones ───────── */
  private async applyGroup(g: MerchantGroup<OrgItem>) {
    const p = this.pick(g);
    if (!p.categoryId) return toast('Elegí la categoría', 'warning');
    const ids = g.items.filter((i) => !p.excluded.has(i.id)).map((i) => i.id);
    if (!ids.length) return toast('No hay movimientos marcados', 'warning');
    this.busy = true;
    try {
      const prev = await recategorizeBulk(ids, p.categoryId);
      let extra = 0;
      let ruleId: string | undefined;
      if (p.makeRule && p.pattern.trim()) {
        const existing = new Set(this.rules.map((r) => r.id));
        const rule = await saveCategoryRule({ pattern: p.pattern, match: 'contains', kind: g.kind, categoryId: p.categoryId, accountId: null });
        if (!existing.has(rule.id)) ruleId = rule.id;
        // La regla también ordena los "Otros" más viejos que el período que estás viendo.
        const more = await applyRule(rule, 'others');
        extra = more.size;
        more.forEach((v, k) => prev.has(k) || prev.set(k, v));
        await categoryRulesRepo.update(rule.id, { applied: (rule.applied ?? 0) + prev.size });
      }
      const name = this.catName(p.categoryId);
      this.undo = { prev, ruleId, label: `${prev.size} movimiento${prev.size === 1 ? '' : 's'} pasaron a ${name}${extra ? ` (incluye ${extra} anteriores)` : ''}${p.makeRule && p.pattern.trim() ? '. Regla creada para los próximos.' : '.'}` };
      this.picks.delete(g.key);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo aplicar', 'danger');
    } finally {
      this.busy = false;
      this.reload(false);
    }
  }
  private async doUndo() {
    if (!this.undo) return;
    this.busy = true;
    await undoRecategorize(this.undo.prev);
    if (this.undo.ruleId) await removeCategoryRule(this.undo.ruleId);
    this.busy = false;
    this.undo = null;
    toast('Cambios deshechos', 'success');
    this.reload(false);
  }
  private async onApplyAll() {
    this.busy = true;
    const prev = await applyAllRules();
    this.busy = false;
    if (!prev.size) return toast('No hay movimientos en "Otros" que coincidan con tus reglas', 'info');
    this.undo = { prev, label: `Tus reglas ordenaron ${prev.size} movimiento${prev.size === 1 ? '' : 's'}.` };
    this.reload(false);
  }

  /* reglas */
  private editRule(r?: CategoryRule) {
    this.ruleErr = '';
    this.ruleForm = r
      ? { id: r.id, pattern: r.pattern, match: r.match, kind: r.kind, categoryId: r.categoryId, accountId: r.accountId, active: r.active, applyNow: true }
      : { pattern: '', match: 'contains', kind: 'expense', categoryId: '', accountId: null, active: true, applyNow: true };
    this.updatePreview();
  }
  private patchRule(patch: Partial<NonNullable<FpOrganize['ruleForm']>>) {
    this.ruleForm = { ...this.ruleForm!, ...patch };
    clearTimeout(this.pvTimer);
    this.pvTimer = window.setTimeout(() => this.updatePreview(), 250);
  }
  private async updatePreview() {
    const f = this.ruleForm;
    if (!f || f.pattern.trim().length < 3) return void (this.preview = null);
    this.preview = (await ruleMatchesExisting({ ...f, categoryId: f.categoryId || '__none__' }, 'others')).length;
  }
  private async saveRule(e: Event) {
    e.preventDefault();
    const f = this.ruleForm!;
    if (!f.categoryId) return void (this.ruleErr = 'Elegí la categoría.');
    try {
      this.busy = true;
      const r = await saveCategoryRule(f, f.id);
      let msg = 'Regla guardada';
      if (f.applyNow && f.active !== false) {
        const prev = await applyRule(r, 'others');
        if (prev.size) {
          this.undo = { prev, label: `La regla "${r.pattern}" ordenó ${prev.size} movimiento${prev.size === 1 ? '' : 's'}.` };
          msg += ` y aplicada a ${prev.size}`;
        }
      }
      toast(msg, 'success');
      this.ruleForm = null;
    } catch (err) {
      this.ruleErr = err instanceof RuleError ? err.message : 'No se pudo guardar';
    } finally {
      this.busy = false;
      this.load();
    }
  }
  private async delRule(r: CategoryRule) {
    if (!(await confirmDialog({ title: 'Eliminar regla', message: `"${r.pattern}" → ${this.catName(r.categoryId)}. Los movimientos ya ordenados no cambian.`, confirmLabel: 'Eliminar', danger: true }))) return;
    await removeCategoryRule(r.id);
    this.load();
  }
  private async toggleRule(r: CategoryRule) {
    await saveCategoryRule({ ...r, active: !r.active }, r.id);
    this.load();
  }

  /* ───────── render ───────── */
  render() {
    return html`<div class="page">
      <div class="page-header"><div><h1>Ordenar movimientos</h1><p class="sub muted">Pasá a su categoría lo que quedó en "Otros" y creá reglas para que lo próximo llegue ordenado</p></div></div>
      <div class="seg tabs">
        <button class=${this.tab === 'sort' ? 'on' : ''} @click=${() => (this.tab = 'sort')}>Para ordenar</button>
        <button class=${this.tab === 'rules' ? 'on' : ''} @click=${() => (this.tab = 'rules')}>Reglas automáticas${this.rules.length ? ` (${this.rules.length})` : ''}</button>
      </div>
      ${this.undo
        ? html`<div class="undo card">${icon('check', 18)}<span>${this.undo.label}</span><button class="btn" ?disabled=${this.busy} @click=${this.doUndo}>${icon('undo', 16)} Deshacer</button><button class="icon-btn" aria-label="Cerrar" @click=${() => (this.undo = null)}>${icon('x', 16)}</button></div>`
        : nothing}
      ${this.tab === 'sort' ? this.renderSort() : this.renderRules()}
    </div>`;
  }

  private renderSort() {
    const gs = this.groups;
    const total = gs?.reduce((a, g) => a + g.items.length, 0) ?? 0;
    return html`
      <section class="filters">
        <div class="seg">
          <button class=${this.scope === 'others' ? 'on' : ''} @click=${() => { this.scope = 'others'; this.picks = new Map(); this.reload(); }}>En "Otros"</button>
          <button class=${this.scope === 'all' ? 'on' : ''} @click=${() => { this.scope = 'all'; this.picks = new Map(); this.reload(); }}>Todos</button>
        </div>
        <select aria-label="Período" @change=${(e: Event) => { const v = (e.target as HTMLSelectElement).value; this.months = v === 'all' ? null : Number(v); this.reload(); }}>
          ${[[3, 'Últimos 3 meses'], [12, 'Últimos 12 meses'], ['all', 'Todo']].map(([v, l]) => html`<option value=${v} ?selected=${String(this.months ?? 'all') === String(v)}>${l}</option>`)}
        </select>
        <input class="q" type="search" placeholder="Buscar comercio (ej. UBER)" .value=${this.q}
          @input=${(e: Event) => { this.q = (e.target as HTMLInputElement).value; clearTimeout(this.qTimer); this.qTimer = window.setTimeout(() => this.reload(), 300); }} />
      </section>
      ${gs == null
        ? html`<div class="card empty">Cargando…</div>`
        : !gs.length
          ? html`<div class="card empty">${this.scope === 'others'
              ? html`${icon('check', 22)}<p><b>No hay nada en "Otros"${this.q ? ' con esa búsqueda' : ' en este período'}.</b></p><p class="small">Si querés corregir categorías ya asignadas, elegí "Todos".</p>`
              : html`<p>No hay movimientos${this.q ? ' con esa búsqueda' : ''}.</p>`}</div>`
          : html`<p class="small muted count">${total} movimiento${total === 1 ? '' : 's'} en ${gs.length} grupo${gs.length === 1 ? '' : 's'}, los más repetidos primero.${this.scope === 'others' && this.rules.length ? html` <button class="link" ?disabled=${this.busy} @click=${this.onApplyAll}>Aplicar mis reglas</button>` : nothing}</p>
            <div class="groups">${gs.slice(0, this.shown).map((g) => this.renderGroup(g))}</div>
            ${gs.length > this.shown ? html`<button class="btn more" @click=${() => (this.shown += PAGE)}>Ver más grupos (${gs.length - this.shown})</button>` : nothing}`}`;
  }

  private renderGroup(g: MerchantGroup<OrgItem>) {
    const p = this.pick(g);
    const isOpen = this.open.has(g.key);
    const n = g.items.length - p.excluded.size;
    const cats = [...g.categories.entries()].sort((a, b) => b[1] - a[1]);
    return html`<article class="card group">
      <div class="gh">
        <button class="gt" @click=${() => this.toggle(g.key)} aria-expanded=${isOpen}>
          <span class="chev ${isOpen ? 'open' : ''}">${icon('chevronRight', 16)}</span>
          <span class="gl"><b>${g.label}</b>
            <span class="small muted">${g.items.length} ${g.kind === 'expense' ? 'gasto' : 'ingreso'}${g.items.length === 1 ? '' : 's'} · ${this.money(g.total)} · ${g.from === g.to ? formatDate(g.from) : `${formatDate(g.from)} a ${formatDate(g.to)}`}</span>
            ${this.scope === 'all' ? html`<span class="chips">${cats.map(([c, k]) => html`<span class="chip ${isOther(this.catById.get(c ?? '')) ? 'other' : ''}">${this.catName(c)}${cats.length > 1 ? ` · ${k}` : ''}</span>`)}</span>` : nothing}
          </span>
        </button>
      </div>
      <div class="act">
        ${this.catSelect(g.kind, p.categoryId, (id) => this.setPick(g.key, { categoryId: id }), `Categoría para ${g.label}`)}
        <button class="btn primary" ?disabled=${this.busy || !p.categoryId || !n} @click=${() => this.applyGroup(g)}>Pasar ${n}</button>
      </div>
      ${g.pattern || p.pattern
        ? html`<label class="rule small"><input type="checkbox" .checked=${p.makeRule} @change=${(e: Event) => this.setPick(g.key, { makeRule: (e.target as HTMLInputElement).checked })} />
            <span>Crear regla: cuando la descripción diga</span>
            <input class="pat" .value=${p.pattern} ?disabled=${!p.makeRule} aria-label="Texto de la regla" @input=${(e: Event) => this.setPick(g.key, { pattern: (e.target as HTMLInputElement).value })} />
            <span>usar esta categoría</span></label>`
        : nothing}
      ${isOpen
        ? html`<ul class="items">${g.items.map((i) => html`<li>
            <label><input type="checkbox" .checked=${!p.excluded.has(i.id)} @change=${(e: Event) => {
              const s = new Set(p.excluded);
              (e.target as HTMLInputElement).checked ? s.delete(i.id) : s.add(i.id);
              this.setPick(g.key, { excluded: s });
            }} />
            <span class="d small">${formatDate(i.date)}</span>
            <span class="ds">${i.description || '(sin descripción)'}${this.scope === 'all' ? html`<br /><span class="small muted">${this.catName(i.categoryId)}</span>` : nothing}</span>
            <span class="num">${formatMoney(i.amount, i.currency, { decimals: 'never' })}</span></label>
            <a class="icon-btn" href="#/movimientos/${i.id}/editar" aria-label="Abrir movimiento">${icon('edit', 15)}</a>
          </li>`)}</ul>`
        : nothing}
    </article>`;
  }

  private renderRules() {
    const f = this.ruleForm;
    const acc = (id: string | null) => (id ? this.accounts.find((a) => a.id === id)?.name ?? 'cuenta archivada' : 'todas las cuentas');
    return html`
      <section class="card intro small muted">
        ${icon('info', 16)}<span>Las reglas se usan al importar extractos y resúmenes (antes que lo aprendido de tu historial) y para ordenar lo que está en "Otros". Buscan palabras completas en la descripción, sin importar mayúsculas ni tildes.</span>
      </section>
      <div class="row toolbar">
        <button class="btn primary" @click=${() => this.editRule()}>${icon('plus', 16)} Nueva regla</button>
        ${this.rules.length ? html`<button class="btn" ?disabled=${this.busy} @click=${this.onApplyAll}>Aplicar a lo que está en "Otros"</button>` : nothing}
      </div>
      ${f
        ? html`<form class="card rf" @submit=${this.saveRule}>
            <h2>${f.id ? 'Editar regla' : 'Nueva regla'}</h2>
            <div class="form-grid">
              <div class="field"><label for="rp">Cuando la descripción</label>
                <div class="pair"><select id="rm" aria-label="Cómo buscar" @change=${(e: Event) => this.patchRule({ match: (e.target as HTMLSelectElement).value as 'contains' | 'starts' })}>
                  <option value="contains" ?selected=${f.match === 'contains'}>contenga</option>
                  <option value="starts" ?selected=${f.match === 'starts'}>empiece con</option>
                </select><input id="rp" placeholder="CARREFOUR" .value=${f.pattern} @input=${(e: Event) => this.patchRule({ pattern: (e.target as HTMLInputElement).value })} /></div></div>
              <div class="field"><label for="rk">Tipo</label>
                <select id="rk" @change=${(e: Event) => this.patchRule({ kind: (e.target as HTMLSelectElement).value as RuleKind, categoryId: '' })}>
                  <option value="expense" ?selected=${f.kind === 'expense'}>Gasto</option><option value="income" ?selected=${f.kind === 'income'}>Ingreso</option>
                </select></div>
              <div class="field"><label>Categoría</label>${this.catSelect(f.kind, f.categoryId, (id) => this.patchRule({ categoryId: id }))}</div>
              <div class="field"><label for="ra">En la cuenta</label>
                <select id="ra" @change=${(e: Event) => this.patchRule({ accountId: (e.target as HTMLSelectElement).value || null })}>
                  <option value="" ?selected=${!f.accountId}>Todas</option>
                  ${this.accounts.filter((a) => a.kind === 'liquid' || a.kind === 'liability').map((a) => html`<option value=${a.id} ?selected=${f.accountId === a.id}>${a.name}</option>`)}
                </select></div>
            </div>
            ${this.preview
              ? html`<label class="small chk"><input type="checkbox" .checked=${f.applyNow} @change=${(e: Event) => (this.ruleForm = { ...f, applyNow: (e.target as HTMLInputElement).checked })} />
                  Aplicarla ya a ${this.preview} movimiento${this.preview === 1 ? '' : 's'} que están en "Otros"</label>`
              : this.preview === 0 ? html`<p class="small muted">Hoy no coincide con nada de lo que está en "Otros"; se va a usar en las próximas importaciones.</p>` : nothing}
            ${this.ruleErr ? html`<p class="error">${this.ruleErr}</p>` : nothing}
            <div class="row"><button class="btn primary" type="submit" ?disabled=${this.busy}>Guardar</button><button class="btn" type="button" @click=${() => (this.ruleForm = null)}>Cancelar</button></div>
          </form>`
        : nothing}
      ${!this.rules.length
        ? html`<div class="card empty"><p>Todavía no tenés reglas.</p><p class="small">La forma más rápida de crearlas es desde "Para ordenar": al pasar un grupo a su categoría, la regla se crea sola.</p></div>`
        : html`<div class="card rules">${this.rules.map((r) => html`<div class="rr ${r.active ? '' : 'off'}">
            <div class="rt"><b>"${r.pattern}"</b> <span class="muted small">${r.match === 'starts' ? 'al inicio' : ''}</span> ${icon('chevronRight', 14)} <b>${this.catName(r.categoryId)}</b>
              <div class="small muted">${r.kind === 'expense' ? 'Gastos' : 'Ingresos'} · ${acc(r.accountId)}${r.applied ? ` · ordenó ${r.applied}` : ''}${r.active ? '' : ' · pausada'}</div></div>
            <div class="ra">
              <button class="icon-btn" title=${r.active ? 'Pausar' : 'Activar'} aria-label=${r.active ? 'Pausar' : 'Activar'} @click=${() => this.toggleRule(r)}>${icon(r.active ? 'clock' : 'repeat', 16)}</button>
              <button class="icon-btn" title="Editar" aria-label="Editar" @click=${() => this.editRule(r)}>${icon('edit', 16)}</button>
              <button class="icon-btn" title="Eliminar" aria-label="Eliminar" @click=${() => this.delRule(r)}>${icon('trash', 16)}</button>
            </div></div>`)}</div>`}`;
  }

  static styles = [
    sharedStyles,
    css`
      .sub { margin: 4px 0 0; }
      .tabs { margin-bottom: 14px; }
      .undo { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; padding: 10px 14px; border-left: 4px solid var(--c-success); }
      .undo span { flex: 1; }
      .undo > svg { color: var(--c-success); flex: none; }
      .filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 12px; }
      .filters .q { flex: 1; min-width: 200px; }
      .filters select { width: auto; flex: none; }
      .count { margin: 0 0 10px; }
      button.link { background: none; border: 0; color: var(--c-primary); cursor: pointer; font: inherit; padding: 0; font-weight: 600; }
      .groups { display: flex; flex-direction: column; gap: 10px; }
      .group { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; }
      .gt { display: flex; gap: 8px; align-items: flex-start; background: none; border: 0; padding: 0; text-align: left; font: inherit; color: inherit; cursor: pointer; width: 100%; }
      .chev { margin-top: 2px; transition: transform 0.15s; color: var(--text-3); }
      .chev.open { transform: rotate(90deg); }
      .gl { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .gl b { overflow-wrap: anywhere; }
      .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
      .chip { font-size: 12px; background: var(--surface-2); border-radius: 999px; padding: 2px 8px; }
      .chip.other { background: var(--c-warning-soft, #fdf1dc); }
      .act { display: flex; gap: 8px; flex-wrap: wrap; }
      .act select { flex: 1; min-width: 200px; }
      .rule { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: var(--text-2); }
      input[type='checkbox'] { width: 18px; height: 18px; flex: none; padding: 0; margin: 0; accent-color: var(--c-primary); }
      .rule .pat { width: 160px; padding: 4px 8px; font-weight: 600; text-transform: uppercase; }
      .items { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); }
      .items li { display: flex; align-items: center; gap: 6px; border-bottom: 1px solid var(--border); }
      .items li:last-child { border-bottom: 0; }
      .items label { display: grid; grid-template-columns: auto 74px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 7px 0; flex: 1; cursor: pointer; }
      .items .ds { overflow-wrap: anywhere; font-size: 14px; }
      .items .d { color: var(--text-3); }
      .more { margin: 12px auto 0; display: flex; }
      .intro { display: flex; gap: 8px; align-items: flex-start; margin-bottom: 12px; }
      .intro svg { flex: none; margin-top: 2px; }
      .toolbar { margin-bottom: 12px; }
      .rf { display: flex; flex-direction: column; gap: 12px; margin-bottom: 12px; }
      .rf h2 { margin: 0; font-size: 16px; }
      .rf .form-grid > .field:first-child { grid-column: span 2; }
      @media (max-width: 640px) { .rf .form-grid > .field:first-child { grid-column: auto; } }
      .pair { display: flex; gap: 6px; }
      .pair select { flex: none; width: auto; }
      .pair input { flex: 1; min-width: 0; text-transform: uppercase; }
      .chk { display: flex; gap: 8px; align-items: center; }
      .rules { padding: 4px 16px; }
      .rr { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-bottom: 1px solid var(--border); }
      .rr:last-child { border-bottom: 0; }
      .rr.off { opacity: 0.55; }
      .rt { flex: 1; min-width: 0; }
      .rt svg { vertical-align: -2px; color: var(--text-3); }
      .ra { display: flex; flex: none; }
      @media (max-width: 640px) {
        .items label { grid-template-columns: auto minmax(0, 1fr) auto; }
        .items .d { display: none; }
        .act select { min-width: 0; width: 100%; }
        .act .btn { width: 100%; justify-content: center; }
      }
    `,
  ];
}
customElements.define('fp-organize', FpOrganize);
