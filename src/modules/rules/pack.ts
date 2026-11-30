/**
 * Plantillas de reglas: archivo JSON que se importa SUMANDO reglas (no reemplaza datos).
 * Las cuentas y categorías se indican por nombre ("Galicia", "Vivienda › Alquiler")
 * y se resuelven contra las existentes. Las reglas vinculadas se referencian por `key`.
 */
import type { Adjustment, DayRule, Frequency } from '../../core/schedule';
import type { Cents } from '../../core/money';
import type { MonthKey } from '../../core/dates';
import { listAccounts } from '../accounts/service';
import { categoriesRepo, fullName } from '../categories/service';
import { rulesRepo } from './service';
import type { Rule } from './model';

export interface PackRule {
  key: string;
  name: string;
  type: 'income' | 'expense';
  account: string;
  category: string;
  merchant?: string;
  notes?: string;
  amount: Cents;
  amountFrom: MonthKey;
  dayRule: DayRule;
  frequency: Frequency;
  startMonth: MonthKey;
  endMonth: MonthKey | null;
  adjustment: (Adjustment & { rule?: string }) | null;
}

export interface RulesPack {
  app: 'finanzas-personales';
  kind: 'rules-pack';
  version: 1;
  rules: PackRule[];
}

export interface ResolvedPack {
  rules: Array<{ p: PackRule; accountId: string; categoryId: string; accountName: string; categoryName: string }>;
  errors: string[];
}

const norm = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s*[›>]\s*/g, '>');

export function parsePack(raw: unknown): RulesPack {
  const p = raw as Partial<RulesPack>;
  if (!p || p.app !== 'finanzas-personales' || p.kind !== 'rules-pack' || !Array.isArray(p.rules)) throw new Error('El archivo no es una plantilla de reglas de esta app.');
  return p as RulesPack;
}

export async function resolvePack(pack: RulesPack): Promise<ResolvedPack> {
  const accounts = await listAccounts();
  const cats = await categoriesRepo.list();
  const byId = new Map(cats.map((c) => [c.id, c]));
  const errors: string[] = [];
  const out: ResolvedPack['rules'] = [];
  for (const p of pack.rules) {
    const acc = accounts.find((a) => norm(a.name) === norm(p.account));
    const cat = cats.find((c) => c.kind === p.type && !c.archived && (norm(fullName(c, byId)) === norm(p.category) || norm(c.name) === norm(p.category)));
    if (!acc) errors.push(`"${p.name}": no encontré la cuenta "${p.account}".`);
    if (!cat) errors.push(`"${p.name}": no encontré la categoría "${p.category}".`);
    if (p.adjustment && 'rule' in p.adjustment && p.adjustment.rule && !pack.rules.some((r) => r.key === p.adjustment!.rule))
      errors.push(`"${p.name}": hace referencia a una regla que no está en la plantilla.`);
    if (acc && cat) out.push({ p, accountId: acc.id, categoryId: cat.id, accountName: acc.name, categoryName: fullName(cat, byId) });
  }
  return { rules: out, errors };
}

/** Crea las reglas. Devuelve la cantidad creada. */
export async function importPack(resolved: ResolvedPack): Promise<number> {
  const idByKey = new Map<string, string>();
  // Primero las reglas sin vínculos, para tener sus ids.
  const ordered = [...resolved.rules].sort((a, b) => Number(!!a.p.adjustment && 'rule' in a.p.adjustment) - Number(!!b.p.adjustment && 'rule' in b.p.adjustment));
  for (const { p, accountId, categoryId } of ordered) {
    let adjustment: Rule['adjustment'] = null;
    if (p.adjustment) {
      const { rule: ref, ...rest } = p.adjustment as Adjustment & { rule?: string };
      adjustment = { ...rest } as Adjustment;
      if (ref && (adjustment.kind === 'linked' || adjustment.kind === 'deposit')) adjustment = { ...adjustment, ruleId: idByKey.get(ref) ?? '' };
    }
    const r = await rulesRepo.create({
      name: p.name, type: p.type, accountId, categoryId, merchant: p.merchant ?? '', notes: p.notes ?? '',
      amount: p.amount, amountFrom: p.amountFrom, dayRule: p.dayRule, frequency: p.frequency,
      startMonth: p.startMonth, endMonth: p.endMonth, adjustment, overrides: {}, active: true,
    });
    idByKey.set(p.key, r.id);
  }
  return ordered.length;
}
