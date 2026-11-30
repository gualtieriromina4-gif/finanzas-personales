import type { FlowItem, FlowProvider } from '../../app/registry';
import { agenda, confirmOccurrence, skipOccurrence, reopenOccurrence } from './service';
import type { AgendaItem } from './model';

function toFlow(i: AgendaItem): FlowItem {
  const adj = i.rule.adjustment?.kind;
  return {
    key: `rule:${i.occ.key}`,
    providerId: 'rules',
    date: i.occ.date,
    amount: i.state?.status === 'confirmed' && i.state.amount != null ? i.state.amount : i.occ.amount,
    currency: 'ARS',
    direction: i.rule.type === 'income' ? 'in' : 'out',
    title: i.rule.name,
    accountId: i.rule.accountId,
    categoryId: i.rule.categoryId,
    status: i.status,
    estimated: i.occ.estimated,
    href: `#/recurrentes/${i.rule.id}`,
    canSkip: true,
    canForward: adj !== 'linked' && adj !== 'deposit',
    note: adj === 'deposit' ? 'Al confirmar, el depósito vigente pasa a ser el alquiler de este mes.' : undefined,
    raw: i,
  };
}

export const rulesFlowProvider: FlowProvider = {
  id: 'rules',
  list: async (from, to) => (await agenda(from, to)).map(toFlow),
  confirm: (item, input) => confirmOccurrence(item.raw as AgendaItem, input),
  skip: (item) => skipOccurrence(item.raw as AgendaItem),
  reopen: (item) => reopenOccurrence(item.raw as AgendaItem),
};
