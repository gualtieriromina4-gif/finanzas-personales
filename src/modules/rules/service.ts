import { Repository } from '../../data/repository';
import { getDB } from '../../data/db';
import { writeAudit } from '../../data/audit';
import { getSettings } from '../../data/settings';
import { emit } from '../../core/events';
import { nowISO, today, addDays, monthKey, type ISODate, type MonthKey } from '../../core/dates';
import type { Cents } from '../../core/money';
import { occurrencesBetween, amountFor, type ScheduleContext, type Occurrence } from '../../core/schedule';
import { holidaySet } from '../holidays/service';
import { createTx, removeTx } from '../transactions/service';
import { toSpec, type AgendaItem, type OccurrenceState, type Rule } from './model';

export const rulesRepo = new Repository<Rule>('rules');

export async function listRules(): Promise<Rule[]> {
  return (await rulesRepo.list()).sort((a, b) => Number(b.active) - Number(a.active) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

export async function scheduleContext(rules?: Rule[]): Promise<ScheduleContext> {
  const all = rules ?? (await rulesRepo.list());
  return {
    holidays: await holidaySet(),
    monthlyInflation: getSettings().assumedMonthlyInflation,
    rules: new Map(all.map((r) => [r.id, toSpec(r)])),
  };
}

async function states(): Promise<Map<string, OccurrenceState>> {
  const all = (await getDB().table('occurrences').toArray()) as OccurrenceState[];
  return new Map(all.map((s) => [s.id, s]));
}

/**
 * Agenda: ocurrencias previstas entre dos fechas, cruzadas con lo confirmado/omitido.
 * Base del flujo de fondos (E4).
 */
export async function agenda(from: ISODate, to: ISODate): Promise<AgendaItem[]> {
  const rules = await rulesRepo.list();
  const ctx = await scheduleContext(rules);
  const st = await states();
  const t = today();
  const items: AgendaItem[] = [];
  for (const r of rules) {
    for (const occ of occurrencesBetween(toSpec(r), from, to, ctx)) {
      const s = st.get(occ.key) ?? null;
      const status = s && s.status !== 'pending' ? s.status : occ.date < t ? 'overdue' : 'pending';
      items.push({ occ, rule: r, state: s, status });
    }
  }
  return items.sort((a, b) => a.occ.date.localeCompare(b.occ.date) || a.rule.type.localeCompare(b.rule.type) || a.rule.name.localeCompare(b.rule.name));
}

/** Previstos aún no resueltos (pendientes y vencidos) en un rango. */
export async function openItems(from: ISODate, to: ISODate): Promise<AgendaItem[]> {
  return (await agenda(from, to)).filter((i) => i.status === 'pending' || i.status === 'overdue');
}

async function saveState(s: OccurrenceState, before: OccurrenceState | null) {
  await getDB().table('occurrences').put(s);
  await writeAudit('occurrences', s.id, before ? 'update' : 'create', before, s);
}

export interface ConfirmInput {
  amount: Cents;
  date: ISODate;
  accountId: string;
  /** Usar este importe como nuevo importe vigente de la regla desde este mes. */
  applyForward: boolean;
}

export async function confirmOccurrence(item: AgendaItem, input: ConfirmInput): Promise<void> {
  const { rule, occ } = item;
  // Datos necesarios para actualizar la regla, calculados antes de abrir la transacción.
  let rentForDeposit: Cents | null = null;
  if (rule.adjustment?.kind === 'deposit') {
    const ctx = await scheduleContext();
    const base = ctx.rules.get(rule.adjustment.ruleId);
    rentForDeposit = base ? amountFor(base, occ.period, ctx).amount : null;
  }
  const db = getDB();
  // Todo o nada: movimiento + estado de la ocurrencia + ajuste de la regla.
  await db.transaction('rw', ['transactions', 'postings', 'accounts', 'auditLog', 'occurrences', 'rules'], async () => {
    const tx = await createTx({
      type: rule.type,
      date: input.date,
      amount: input.amount,
      accountId: input.accountId,
      categoryId: rule.categoryId,
      merchant: rule.merchant,
      description: rule.name,
      notes: '',
      source: 'rule',
      sourceRef: occ.key,
    });
    const before = ((await db.table('occurrences').get(occ.key)) as OccurrenceState | undefined) ?? null;
    await saveState({ id: occ.key, ruleId: rule.id, period: occ.period, status: 'confirmed', transactionId: tx.id, amount: input.amount, date: input.date, at: nowISO() }, before);
    await adjustRuleAfterConfirm(rule.id, occ, input, rentForDeposit);
  });
  emit('data:changed', { table: 'occurrences', id: occ.key });
}

/** Actualiza la regla con lo que realmente pasó (dentro de la transacción de confirmación). */
async function adjustRuleAfterConfirm(ruleId: string, occ: Occurrence, input: ConfirmInput, rentForDeposit: Cents | null) {
  const db = getDB();
  const r = (await db.table('rules').get(ruleId)) as Rule;
  const patch: Partial<Rule> = {};
  const adj = r.adjustment;
  if (adj?.kind === 'deposit') {
    // La garantía se integró: el depósito vigente pasa a ser el alquiler de este mes.
    if (rentForDeposit != null) {
      patch.adjustment = { ...adj, currentDeposit: rentForDeposit };
      patch.amountFrom = occ.period;
    }
  } else if (input.amount !== occ.amount) {
    if (input.applyForward && (!adj || adj.kind === 'percent' || adj.kind === 'index')) {
      patch.amount = input.amount;
      patch.amountFrom = occ.period;
      const rest = { ...(r.overrides ?? {}) };
      delete rest[occ.period];
      patch.overrides = rest;
    } else {
      patch.overrides = { ...(r.overrides ?? {}), [occ.period]: input.amount };
    }
  }
  if (Object.keys(patch).length) {
    const after = { ...r, ...patch, updatedAt: nowISO(), rev: r.rev + 1 };
    await db.table('rules').put(after);
    await writeAudit('rules', r.id, 'update', r, after);
  }
}

export async function skipOccurrence(item: AgendaItem): Promise<void> {
  const db = getDB();
  await db.transaction('rw', ['occurrences', 'auditLog'], async () => {
    await saveState(
      { id: item.occ.key, ruleId: item.rule.id, period: item.occ.period, status: 'skipped', transactionId: null, amount: null, date: item.occ.date, at: nowISO() },
      item.state,
    );
  });
  emit('data:changed', { table: 'occurrences', id: item.occ.key });
}

/** Deshace una confirmación u omisión. Si había movimiento, se elimina (queda en el historial). */
export async function reopenOccurrence(item: AgendaItem): Promise<void> {
  if (item.state?.transactionId) await removeTx(item.state.transactionId);
  const db = getDB();
  await db.transaction('rw', ['occurrences', 'auditLog'], async () => {
    await saveState({ ...item.state!, status: 'pending', transactionId: null, at: nowISO() }, item.state);
  });
  emit('data:changed', { table: 'occurrences', id: item.occ.key });
}

/** Próxima ocurrencia de cada regla (para listar reglas). */
export async function nextOccurrences(): Promise<Map<string, Occurrence>> {
  const rules = await rulesRepo.list();
  const ctx = await scheduleContext(rules);
  const from = today();
  const to = addDays(from, 400);
  const st = await states();
  const out = new Map<string, Occurrence>();
  for (const r of rules) {
    const next = occurrencesBetween(toSpec(r), from, to, ctx).find((o) => !st.get(o.key) || st.get(o.key)!.status === 'pending');
    if (next) out.set(r.id, next);
  }
  return out;
}

export function currentMonth(): MonthKey {
  return monthKey(today());
}
