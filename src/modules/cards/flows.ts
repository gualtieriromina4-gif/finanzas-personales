import type { FlowItem, FlowProvider } from '../../app/registry';
import { today, addMonthsToKey, formatMonth } from '../../core/dates';
import { dueDate } from '../../core/cards';
import { holidaySet } from '../holidays/service';
import { listCards, cardOverview, futureInstallments, schedule, payCard, payCardUsd, type CardWithAccount } from './service';
import { rateOn } from '../fx/service';
import { formatMoney } from '../../core/money';

interface Raw {
  cw: CardWithAccount;
  period: string;
  /** Pago de la parte en dólares: deuda en centavos de USD. */
  usd?: { accountId: string; amount: number };
}

/** Cotización para estimar en pesos el pago de dólares de la tarjeta (dólar tarjeta, si no oficial). */
async function cardRate(): Promise<number | null> {
  const r = (await rateOn('USD', today(), 'tarjeta')) ?? (await rateOn('USD', today(), 'oficial'));
  return r?.rate ?? null;
}

/** Pagos de resúmenes de tarjeta como flujos esperados (Agenda y flujo de fondos). */
export const cardsFlowProvider: FlowProvider = {
  id: 'cards',
  async list(from, to) {
    const H = await holidaySet();
    const t = today();
    const out: FlowItem[] = [];
    for (const cw of await listCards()) {
      const ov = await cardOverview(cw);
      const base = (period: string, date: string): Omit<FlowItem, 'amount' | 'status' | 'estimated' | 'subtitle'> => ({
        key: `card:${cw.card.id}:${period}`,
        providerId: 'cards',
        date,
        currency: 'ARS',
        direction: 'out',
        title: `Pago ${cw.account.name}`,
        accountId: cw.card.paymentAccountId,
        href: `#/tarjetas/${cw.card.id}`,
        canSkip: false,
        canForward: false,
        raw: { cw, period } satisfies Raw,
      });
      const lc = ov.lastClosed;
      if (lc.debtAtClosing > 0 && lc.due >= from && lc.due <= to) {
        const paid = lc.dueAmount === 0;
        out.push({
          ...base(lc.period, lc.due),
          amount: paid ? lc.debtAtClosing : lc.dueAmount,
          status: paid ? 'confirmed' : lc.due < t ? 'overdue' : 'pending',
          estimated: false,
          subtitle: `Resumen ${formatMonth(lc.period)}${!paid && lc.paidAfterClosing ? ' · pago parcial' : ''}`,
        });
      }
      if (ov.open.estimate > 0 && ov.open.due >= from && ov.open.due <= to) {
        out.push({ ...base(ov.open.period, ov.open.due), amount: ov.open.estimate, status: 'pending', estimated: true, subtitle: `Resumen ${formatMonth(ov.open.period)} (en curso)` });
      }
      if (ov.usd) {
        const rate = await cardRate();
        const pesos = (usdCents: number) => (rate ? Math.round((usdCents * rate) / 100) : null);
        const u = ov.usd;
        const ul = u.lastClosed;
        const add = (period: string, date: string, usdAmt: number, status: FlowItem['status'], estimated: boolean, subtitle: string) =>
          out.push({
            ...base(period, date), key: `cardusd:${cw.card.id}:${period}`, title: `Pago ${cw.account.name} (dólares)`, amount: pesos(usdAmt), status, estimated, subtitle,
            note: `Deuda en dólares: ${formatMoney(usdAmt, 'USD')}. En pesos se estima al dólar tarjeta; al confirmar indicá lo que pagaste.`,
            raw: { cw, period, usd: { accountId: u.account.id, amount: usdAmt } } satisfies Raw,
          });
        if (ul.debtAtClosing > 0 && ul.due >= from && ul.due <= to) {
          const paid = ul.dueAmount === 0;
          add(ul.period, ul.due, paid ? ul.debtAtClosing : ul.dueAmount, paid ? 'confirmed' : ul.due < t ? 'overdue' : 'pending', !paid, `Resumen ${formatMonth(ul.period)} · ${formatMoney(paid ? ul.debtAtClosing : ul.dueAmount, 'USD')}`);
        }
        if (u.openEstimate > 0 && ov.open.due >= from && ov.open.due <= to) add(ov.open.period, ov.open.due, u.openEstimate, 'pending', true, `Resumen ${formatMonth(ov.open.period)} (en curso) · ${formatMoney(u.openEstimate, 'USD')}`);
      }
      const future = await futureInstallments(cw.card.id);
      for (let m = addMonthsToKey(ov.open.period, 1); ; m = addMonthsToKey(m, 1)) {
        const due = dueDate(schedule(cw.card), m, H);
        if (due > to) break;
        const amt = future.get(m) ?? 0;
        if (amt > 0 && due >= from) out.push({ ...base(m, due), amount: amt, status: 'pending', estimated: true, subtitle: `Resumen ${formatMonth(m)} · solo cuotas` });
      }
    }
    return out;
  },
  async confirm(item, input) {
    const { cw, period, usd } = item.raw as Raw;
    if (usd) await payCardUsd(cw, usd.accountId, input.accountId, input.amount, usd.amount, input.date, period);
    else await payCard(cw, input.accountId, input.amount, input.date, period);
  },
};
