import { memoUntilChange } from '../../data/memo';
import { collectFlows } from '../../app/registry';
import { getSettings } from '../../data/settings';
import { getDB } from '../../data/db';
import { today, addDays, addMonths, addMonthsToKey, monthKey, daysInMonth, type ISODate } from '../../core/dates';
import type { Cents } from '../../core/money';
import { project, availableToday, purchaseCapacity, balanceOn, minBetween, firstBelow, monthly, type ProjFlow, type ProjInput, type Projection, type AvailableToday, type MonthRow } from '../../core/projection';
import { listAccounts } from '../accounts/service';
import { accountBalances } from '../transactions/service';
import type { Transaction, Posting } from '../transactions/model';

export interface VariableEstimate {
  monthly: Cents;
  mode: 'auto' | 'manual';
  /** Meses con datos usados para el promedio automático. */
  basisMonths: string[];
  hasHistory: boolean;
}

/**
 * Gasto variable: gastos reales en pesos cargados a mano o importados (no los que vienen de reglas
 * ni cuotas, que ya están en la proyección), promedio de los últimos 3 meses completos.
 */
export async function variableEstimate(): Promise<VariableEstimate> {
  const s = getSettings();
  const t = today();
  const months = [1, 2, 3].map((i) => addMonthsToKey(monthKey(t), -i));
  const from = `${months[2]}-01`;
  const [ly, lm] = months[0].split('-').map(Number);
  const to = `${months[0]}-${String(daysInMonth(ly, lm)).padStart(2, '0')}`;
  const db = getDB();
  const txs = ((await db.table('transactions').where('date').between(from, to, true, true).toArray()) as Transaction[]).filter(
    (x) => !x.deletedAt && x.type === 'expense' && x.status === 'real' && (x.source === 'manual' || x.source === 'import'),
  );
  const ids = new Set(txs.map((x) => x.id));
  const posts = txs.length ? ((await db.table('postings').where('transactionId').anyOf([...ids]).toArray()) as Posting[]) : [];
  const byMonth = new Map<string, Cents>();
  for (const p of posts) {
    if (!p.categoryId || p.currency !== 'ARS' || p.deletedAt) continue;
    const m = monthKey(p.date);
    byMonth.set(m, (byMonth.get(m) ?? 0) + p.amount);
  }
  const basis = months.filter((m) => (byMonth.get(m) ?? 0) > 0);
  const auto = basis.length ? Math.round(basis.reduce((a, m) => a + byMonth.get(m)!, 0) / basis.length) : 0;
  return s.variableSpendMode === 'manual'
    ? { monthly: s.variableSpendManual, mode: 'manual', basisMonths: basis, hasHistory: basis.length > 0 }
    : { monthly: auto, mode: 'auto', basisMonths: basis, hasHistory: basis.length > 0 };
}

export interface CashflowResult {
  input: ProjInput;
  projection: Projection;
  months: MonthRow[];
  available: AvailableToday;
  capacity: Cents;
  milestones: Array<{ label: string; date: ISODate; balance: Cents }>;
  min12: { date: ISODate; balance: Cents };
  belowCushion: { date: ISODate; balance: Cents } | null;
  negative: { date: ISODate; balance: Cents } | null;
  variable: VariableEstimate;
  cushion: Cents;
  /** Datos que la proyección no pudo usar. */
  warnings: string[];
  usdLiquid: Cents;
  liquidAccounts: number;
}

/**
 * Proyección completa. `extra` permite simular (ej. "¿y si compro esto?") sin guardar nada.
 */
const cachedCashflow = memoUntilChange(() => computeCashflow([]));

/** Flujo de fondos proyectado. Sin flujos extra se cachea hasta que cambien los datos. */
export function buildCashflow(extra: ProjFlow[] = []): Promise<CashflowResult> {
  return extra.length ? computeCashflow(extra) : cachedCashflow();
}

async function computeCashflow(extra: ProjFlow[]): Promise<CashflowResult> {
  const s = getSettings();
  const t = today();
  const end = addMonths(t, Math.max(12, s.projectionHorizonMonths));
  const accounts = await listAccounts();
  const balances = await accountBalances(accounts);
  const liquidARS = accounts.filter((a) => a.kind === 'liquid' && a.currency === 'ARS');
  const opening = liquidARS.reduce((sum, a) => sum + (balances.get(a.id) ?? 0), 0);
  const usdLiquid = accounts.filter((a) => a.kind === 'liquid' && a.currency === 'USD').reduce((sum, a) => sum + (balances.get(a.id) ?? 0), 0);
  const kindById = new Map(accounts.map((a) => [a.id, a.kind]));
  const openingById = new Map(accounts.map((a) => [a.id, a.openingDate]));

  const warnings: string[] = [];
  const flows: ProjFlow[] = [];
  for (const f of await collectFlows(addDays(t, -62), end)) {
    if (f.status !== 'pending' && f.status !== 'overdue') continue;
    if (f.currency !== 'ARS') continue;
    const k = f.accountId ? kindById.get(f.accountId) : null;
    // Flujos de cuentas de inversión o bienes no son liquidez.
    if (k === 'investment' || k === 'asset') continue;
    // Un vencido anterior al saldo inicial de su cuenta ya está incluido en ese saldo (o no ocurrió).
    if (f.status === 'overdue' && f.accountId && f.date < (openingById.get(f.accountId) ?? '')) continue;
    if (f.amount == null) {
      warnings.push(`"${f.title}" (${f.date.split('-').reverse().join('/')}) no tiene importe y no se proyecta.`);
      continue;
    }
    flows.push({
      date: f.date,
      amount: f.direction === 'in' ? f.amount : -f.amount,
      label: f.title,
      kind: f.direction === 'in' ? 'income' : f.providerId === 'cards' ? 'card' : 'fixed',
      estimated: f.estimated,
    });
  }
  flows.push(...extra);

  const variable = await variableEstimate();
  if (variable.mode === 'auto' && !variable.hasHistory)
    warnings.push('Todavía no hay historial de gastos variables: la proyección no descuenta súper, salidas, etc. Cargá un estimado en Ajustes.');
  if (usdLiquid) warnings.push('Los dólares no se suman a la proyección en pesos (se muestran aparte).');

  // Reparto exacto: la suma de los días de un mes da justo el importe mensual (sin errores de redondeo).
  const variableFor = (d: ISODate) => {
    const [y, m, day] = d.split('-').map(Number);
    const dim = daysInMonth(y, m);
    return Math.round((variable.monthly * day) / dim) - Math.round((variable.monthly * (day - 1)) / dim);
  };
  const input: ProjInput = { start: t, end, openingBalance: opening, flows, variableFor };
  const projection = project(input);
  const cushion = s.minCushion;
  const milestones = [1, 3, 6, 12].map((n) => {
    const date = addMonths(t, n);
    return { label: n === 1 ? '1 mes' : `${n} meses`, date, balance: balanceOn(projection, date) };
  });
  const below = firstBelow(projection, cushion);
  const neg = firstBelow(projection, 0);
  return {
    input, projection, months: monthly(projection, opening), available: availableToday(input, cushion),
    capacity: purchaseCapacity(projection, cushion, 365), milestones, min12: minBetween(projection, t, addMonths(t, 12)),
    belowCushion: below ? { date: below.date, balance: below.balance } : null,
    negative: neg ? { date: neg.date, balance: neg.balance } : null,
    variable, cushion, warnings, usdLiquid, liquidAccounts: liquidARS.length,
  };
}

/** Flujos extra para simular una compra: contado hoy, o N cuotas en los próximos vencimientos. */
export function purchaseFlows(amount: Cents, installments: number, firstDate: ISODate, label: string): ProjFlow[] {
  if (installments <= 1) return [{ date: firstDate, amount: -amount, label, kind: 'extra', estimated: false }];
  const per = Math.floor(amount / installments);
  return Array.from({ length: installments }, (_, i) => ({
    date: addMonths(firstDate, i),
    amount: -(i === 0 ? amount - per * (installments - 1) : per),
    label: `${label} (cuota ${i + 1}/${installments})`,
    kind: 'extra' as const,
    estimated: false,
  }));
}
