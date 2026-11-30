import type { FlowItem, FlowProvider } from '../../app/registry';
import { today, addMonthsToKey, formatMonth } from '../../core/dates';
import { dueDate } from '../../core/cards';
import { holidaySet } from '../holidays/service';
import { listCards, cardOverview, futureInstallments, schedule, payCard, type CardWithAccount } from './service';

interface Raw {
  cw: CardWithAccount;
  period: string;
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
    const { cw, period } = item.raw as Raw;
    await payCard(cw, input.accountId, input.amount, input.date, period);
  },
};
