/**
 * Reglas automáticas de categoría ("cuando diga CARREFOUR → Supermercado") y agrupación
 * de movimientos por comercio para ordenarlos en lote. Lógica pura, sin base de datos.
 */
import { normalizeDesc, descKey } from './importing';

export type RuleKind = 'expense' | 'income';

export interface MatchRule {
  id: string;
  /** Texto a buscar en la descripción (se normaliza: sin tildes, mayúsculas, sin símbolos). */
  pattern: string;
  /** contains = la palabra o frase aparece en cualquier parte; starts = la descripción empieza así. */
  match: 'contains' | 'starts';
  kind: RuleKind;
  categoryId: string;
  /** Solo para movimientos de esta cuenta (null = todas). */
  accountId: string | null;
  active: boolean;
}

export const normPattern = (p: string) => normalizeDesc(p);

/** Coincidencia por palabras completas: "CARREFOUR" encuentra "MERPAGO*CARREFOUR 1234" pero "CAR" no. */
export function ruleMatches(rule: Pick<MatchRule, 'pattern' | 'match'>, description: string): boolean {
  const p = normPattern(rule.pattern);
  if (!p) return false;
  const d = normalizeDesc(description);
  return rule.match === 'starts' ? d === p || d.startsWith(p + ' ') : ` ${d} `.includes(` ${p} `);
}

/** La regla que aplica: primero las de la cuenta, después la frase más larga (más específica). */
export function findRule<R extends MatchRule>(rules: R[], description: string, kind: RuleKind, accountId: string | null = null): R | null {
  let best: R | null = null;
  const score = (r: R) => (r.accountId ? 10_000 : 0) + normPattern(r.pattern).length;
  for (const r of rules) {
    if (!r.active || r.kind !== kind) continue;
    if (r.accountId && r.accountId !== accountId) continue;
    if (!ruleMatches(r, description)) continue;
    if (!best || score(r) > score(best)) best = r;
  }
  return best;
}

/** Frase sugerida para crear una regla desde una descripción ("MERPAGO*CARREFOUR 123" → "CARREFOUR"). */
export function suggestPattern(description: string): string {
  return descKey(description) || normalizeDesc(description).split(' ').slice(0, 2).join(' ');
}

export interface GroupItem {
  id: string;
  description: string;
  kind: RuleKind;
  amount: number;
  date: string;
  categoryId: string | null;
}

export interface MerchantGroup<T extends GroupItem = GroupItem> {
  key: string;
  kind: RuleKind;
  /** Descripción más frecuente del grupo, para mostrar. */
  label: string;
  pattern: string;
  items: T[];
  total: number;
  from: string;
  to: string;
  /** Cantidad de movimientos por categoría actual. */
  categories: Map<string | null, number>;
}

/** Agrupa por comercio (dos primeras palabras significativas) y tipo; los más repetidos primero. */
export function groupByMerchant<T extends GroupItem>(items: T[]): MerchantGroup<T>[] {
  const groups = new Map<string, MerchantGroup<T>>();
  for (const it of items) {
    const k = suggestPattern(it.description) || '(sin descripción)';
    const key = `${it.kind}|${k}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, kind: it.kind, label: it.description, pattern: k === '(sin descripción)' ? '' : k, items: [], total: 0, from: it.date, to: it.date, categories: new Map() };
      groups.set(key, g);
    }
    g.items.push(it);
    g.total += it.amount;
    if (it.date < g.from) g.from = it.date;
    if (it.date > g.to) g.to = it.date;
    g.categories.set(it.categoryId, (g.categories.get(it.categoryId) ?? 0) + 1);
  }
  for (const g of groups.values()) {
    const freq = new Map<string, number>();
    for (const it of g.items) freq.set(it.description, (freq.get(it.description) ?? 0) + 1);
    g.label = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0] || '(sin descripción)';
    g.items.sort((a, b) => b.date.localeCompare(a.date));
  }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || b.total - a.total);
}
