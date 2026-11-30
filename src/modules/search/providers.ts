/**
 * Proveedores de búsqueda de cada módulo. Cada módulo los registra en su index (campo `search`).
 */
import { getDB } from '../../data/db';
import type { SearchProvider, SearchResult } from '../../app/registry';
import { parseQuery, matchScore, type ParsedQuery } from '../../core/search';
import { formatDate } from '../../core/dates';
import { formatMoney } from '../../core/money';
import type { Transaction, Posting } from '../transactions/model';
import type { Account } from '../accounts/model';
import type { Category } from '../categories/model';

const LIMIT = 40;
const top = (r: SearchResult[]) => r.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, LIMIT);
async function rows<T>(table: string): Promise<T[]> {
  return ((await getDB().table(table).toArray()) as Array<T & { deletedAt?: string | null }>).filter((r) => !r.deletedAt);
}

export const transactionsSearch: SearchProvider = {
  id: 'transactions',
  label: 'Movimientos',
  async search(query) {
    const q = parseQuery(query);
    const [txs, posts, accs, cats] = await Promise.all([rows<Transaction>('transactions'), rows<Posting>('postings'), rows<Account>('accounts'), rows<Category>('categories')]);
    const acc = new Map(accs.map((a) => [a.id, a]));
    const cat = new Map(cats.map((c) => [c.id, c]));
    const byTx = new Map<string, Posting[]>();
    for (const p of posts) (byTx.get(p.transactionId) ?? byTx.set(p.transactionId, []).get(p.transactionId)!).push(p);
    const out: SearchResult[] = [];
    for (const t of txs) {
      const ps = byTx.get(t.id) ?? [];
      const ap = ps.filter((p) => p.accountId);
      const cp = ps.find((p) => p.categoryId);
      const names = ap.map((p) => acc.get(p.accountId!)?.name ?? '');
      const catName = cp ? cat.get(cp.categoryId!)?.name ?? '' : t.type === 'transfer' ? 'Transferencia' : '';
      const s = matchScore(q, [t.description, t.merchant, t.notes, catName, ...names], ap.map((p) => p.amount));
      if (!s) continue;
      const main = ap.find((p) => (t.type === 'income' ? p.amount > 0 : p.amount < 0)) ?? ap[0];
      out.push({
        id: t.id, title: t.description || catName || 'Movimiento', score: s + t.date.localeCompare('2000') / 1e6,
        subtitle: `${formatDate(t.date)} · ${[catName, names.join(' → ')].filter(Boolean).join(' · ')}${t.status === 'planned' ? ' · previsto' : ''}`,
        amount: main ? formatMoney(main.amount, main.currency, { signed: t.type !== 'transfer' }) : undefined,
        href: `#/movimientos/${t.id}/editar`, icon: 'list',
      });
    }
    return top(out);
  },
};

function simple<T extends { id: string }>(id: string, label: string, table: string, fields: (r: T) => Array<string | null | undefined>, toResult: (r: T) => Omit<SearchResult, 'id' | 'score'>, filter?: (r: T) => boolean): SearchProvider {
  return {
    id, label,
    async search(query) {
      const q: ParsedQuery = parseQuery(query);
      if (!q.words.length) return [];
      const out: SearchResult[] = [];
      for (const r of await rows<T>(table)) {
        if (filter && !filter(r)) continue;
        const s = matchScore({ ...q, amount: null }, fields(r));
        if (s) out.push({ id: r.id, score: s, ...toResult(r) });
      }
      return top(out);
    },
  };
}

export const accountsSearch = simple<Account>('accounts', 'Cuentas', 'accounts', (a) => [a.name, a.institution, a.notes], (a) => ({ title: a.name, subtitle: [a.institution, a.currency, a.archived ? 'archivada' : ''].filter(Boolean).join(' · '), href: `#/cuentas/${a.id}`, icon: 'bank' }));
export const categoriesSearch = simple<Category>('categories', 'Categorías', 'categories', (c) => [c.name], (c) => ({ title: c.name, subtitle: c.kind === 'expense' ? 'Categoría de gasto' : 'Categoría de ingreso', href: '#/categorias', icon: 'tag' }));

interface Named { id: string; name: string; notes?: string; merchant?: string }
export const rulesSearch = simple<Named>('rules', 'Recurrentes', 'rules', (r) => [r.name, r.merchant, r.notes], (r) => ({ title: r.name, subtitle: 'Regla recurrente', href: `#/recurrentes/${r.id}`, icon: 'repeat' }));
export const goalsSearch = simple<Named>('goals', 'Objetivos', 'goals', (g) => [g.name, g.notes], (g) => ({ title: g.name, subtitle: 'Objetivo', href: `#/objetivos/${g.id}`, icon: 'check' }));

interface DocRow { id: string; name: string; notes: string; kind: string; date: string }
export const documentsSearch = simple<DocRow>('documents', 'Documentos', 'documents', (d) => [d.name, d.notes, d.kind], (d) => ({ title: d.name, subtitle: `Documento · ${formatDate(d.date)}`, href: `#/documentos/${d.id}`, icon: 'file' }));
