import { getDB } from '../../data/db';
import { Repository } from '../../data/repository';
import { findRule, normPattern, ruleMatches, groupByMerchant, type GroupItem, type MerchantGroup, type RuleKind } from '../../core/categorize';
import { addMonths, today, type ISODate } from '../../core/dates';
import type { Cents, Currency } from '../../core/money';
import type { SuggestRule } from '../../core/importing';
import { recategorizeBulk } from '../transactions/service';
import type { Posting, Transaction } from '../transactions/model';
import type { Category } from '../categories/model';
import type { CategoryRule } from './model';

export const categoryRulesRepo = new Repository<CategoryRule>('categoryRules');

export const isOther = (c: Pick<Category, 'name'> | undefined) => !!c && /^otros (gastos|ingresos)$/i.test(c.name);

export async function listCategoryRules(): Promise<CategoryRule[]> {
  return (await categoryRulesRepo.list()).sort((a, b) => normPattern(a.pattern).localeCompare(normPattern(b.pattern)));
}

export interface RuleInput {
  pattern: string;
  match: 'contains' | 'starts';
  kind: RuleKind;
  categoryId: string;
  accountId: string | null;
  active?: boolean;
}

export class RuleError extends Error {}

/** Crea o modifica una regla. Si ya hay una con la misma frase, tipo y cuenta, la reemplaza. */
export async function saveCategoryRule(input: RuleInput, id?: string): Promise<CategoryRule> {
  const pattern = normPattern(input.pattern);
  if (pattern.length < 3) throw new RuleError('Escribí al menos 3 letras del comercio (por ejemplo CARREFOUR).');
  const data = { pattern, match: input.match, kind: input.kind, categoryId: input.categoryId, accountId: input.accountId, active: input.active ?? true };
  const same = (await categoryRulesRepo.list()).find((r) => r.id !== id && r.pattern === pattern && r.kind === input.kind && r.accountId === input.accountId);
  if (same) {
    if (id) await categoryRulesRepo.remove(id);
    return categoryRulesRepo.update(same.id, data);
  }
  return id ? categoryRulesRepo.update(id, data) : categoryRulesRepo.create({ ...data, applied: 0 });
}

export const removeCategoryRule = (id: string) => categoryRulesRepo.remove(id);

/** Función para el importador: categoría que asigna una regla, o null. */
export async function ruleSuggester(): Promise<SuggestRule> {
  const rules = (await listCategoryRules()).filter((r) => r.active);
  return (description, kind, accountId) => findRule(rules, description, kind, accountId)?.categoryId ?? null;
}

/* ───────── Movimientos a ordenar ───────── */

export interface OrgItem extends GroupItem {
  accountId: string;
  currency: Currency;
  source: Transaction['source'];
}

export type Scope = 'others' | 'all';

export function periodFrom(months: number | null): ISODate {
  return months == null ? '0000-01-01' : addMonths(today(), -months);
}

/** Gastos e ingresos reales del período (los "Otros" o todos), con su categoría actual. */
export async function organizeItems(scope: Scope, fromDate: ISODate): Promise<OrgItem[]> {
  const db = getDB();
  const cats = new Map(((await db.table('categories').toArray()) as Category[]).map((c) => [c.id, c]));
  const txs = ((await db.table('transactions').where('date').between(fromDate, '9999-12-31', true, true).toArray()) as Transaction[]).filter(
    (t) => !t.deletedAt && t.status === 'real' && (t.type === 'expense' || t.type === 'income'),
  );
  if (!txs.length) return [];
  const posts = (await db.table('postings').where('transactionId').anyOf(txs.map((t) => t.id)).toArray()) as Posting[];
  const byTx = new Map<string, Posting[]>();
  for (const p of posts) if (!p.deletedAt) (byTx.get(p.transactionId) ?? byTx.set(p.transactionId, []).get(p.transactionId)!).push(p);
  const out: OrgItem[] = [];
  for (const t of txs) {
    const ps = byTx.get(t.id) ?? [];
    const acc = ps.find((p) => p.accountId);
    const cat = ps.find((p) => p.categoryId);
    if (!acc || !cat) continue;
    if (scope === 'others' && !isOther(cats.get(cat.categoryId!))) continue;
    out.push({
      id: t.id, description: t.description || t.merchant || '', kind: t.type as RuleKind, amount: Math.abs(acc.amount) as Cents, date: t.date,
      categoryId: cat.categoryId, accountId: acc.accountId!, currency: acc.currency, source: t.source,
    });
  }
  return out;
}

export async function organizeGroups(scope: Scope, fromDate: ISODate, text = ''): Promise<MerchantGroup<OrgItem>[]> {
  let items = await organizeItems(scope, fromDate);
  const q = text.trim();
  if (q) items = items.filter((i) => ruleMatches({ pattern: q, match: 'contains' }, i.description) || i.description.toLowerCase().includes(q.toLowerCase()));
  return groupByMerchant(items);
}

/** Cuántos "Otros" (u otros movimientos) cambiarían con esta regla. */
export async function ruleMatchesExisting(rule: Pick<RuleInput, 'pattern' | 'match' | 'kind' | 'accountId' | 'categoryId'>, scope: Scope = 'others'): Promise<OrgItem[]> {
  const items = await organizeItems(scope, '0000-01-01');
  return items.filter((i) => i.kind === rule.kind && (!rule.accountId || i.accountId === rule.accountId) && i.categoryId !== rule.categoryId && ruleMatches(rule, i.description));
}

/** Aplica una regla a lo ya cargado. */
export async function applyRule(rule: CategoryRule, scope: Scope = 'others'): Promise<Map<string, string>> {
  const hits = await ruleMatchesExisting(rule, scope);
  const prev = await recategorizeBulk(hits.map((h) => h.id), rule.categoryId);
  if (prev.size) await categoryRulesRepo.update(rule.id, { applied: (rule.applied ?? 0) + prev.size });
  return prev;
}

/** Aplica todas las reglas activas a lo que está en "Otros". */
export async function applyAllRules(): Promise<Map<string, string>> {
  const rules = (await listCategoryRules()).filter((r) => r.active);
  if (!rules.length) return new Map();
  const items = await organizeItems('others', '0000-01-01');
  const target = new Map<string, string>();
  for (const i of items) {
    const r = findRule(rules, i.description, i.kind, i.accountId);
    if (r && r.categoryId !== i.categoryId) target.set(i.id, r.categoryId);
  }
  return recategorizeBulk([...target.keys()], (id) => target.get(id) ?? null);
}

/** Deshace un cambio en lote: cada movimiento vuelve a su categoría anterior. */
export function undoRecategorize(prev: Map<string, string>): Promise<Map<string, string>> {
  return recategorizeBulk([...prev.keys()], (id) => prev.get(id) ?? null);
}

/** Cantidad de movimientos en "Otros" en los últimos 3 meses (para el aviso del inicio). */
export async function othersCount(months = 3): Promise<number> {
  return (await organizeItems('others', periodFrom(months))).length;
}

/** Después de cargar a mano un gasto/ingreso en "Otros": ¿hay una regla para él? */
export async function ruleFor(description: string, kind: RuleKind, accountId: string | null): Promise<CategoryRule | null> {
  if (!description.trim()) return null;
  return findRule((await listCategoryRules()).filter((r) => r.active), description, kind, accountId);
}
