/**
 * Carga automática: elegís todos los resúmenes y extractos (PDF, Excel, CSV o fotos) y la app,
 * para cada uno, reconoce de qué banco y de qué cuenta o tarjeta es (o la crea), importa los
 * movimientos nuevos sin duplicar, arma transferencias propias y pagos de tarjeta, carga las
 * cuotas que faltan y deja el saldo o la deuda igual a la del banco. Todo se puede deshacer junto.
 */
import { today, addDays, type ISODate } from '../../core/dates';
import { formatMoney, type Cents } from '../../core/money';
import { normalizeDesc, installmentOf, withFingerprints, type ParsedRow } from '../../core/importing';
import { parseStatement, parseStatementTable, pickInstitution, type BankStatement } from '../../core/bankstatement';
import type { CardStatement } from '../../core/cardstatement';
import { getSettings, setSetting } from '../../data/settings';
import { accountsRepo, listAccounts, nextOrder } from '../accounts/service';
import { ACCOUNT_COLORS, type Account } from '../accounts/model';
import { categoriesRepo } from '../categories/service';
import { cardsRepo, plansRepo, listCards, deletePlan, type CardWithAccount } from '../cards/service';
import { applyStatement, matchCard, guessPaymentAccount } from '../cards/statement';
import { listDocuments, removeDocument } from '../documents/service';
import { prepareReview, commitImport, undoBatch, matchBankBalance, type ReviewRow, type ImportBatch } from '../importer/service';
import { pdfItems, imageItems, readTable, ReadError } from '../importer/reader';
import type { Card, CardNetwork } from '../cards/model';
import { collectFlows, flowProvider, type FlowItem } from '../../app/registry';

export interface FileResult {
  file: string;
  ok: boolean;
  kind: 'card' | 'bank' | null;
  /** "Visa Supervielle", "Galicia"… */
  title: string;
  created: boolean;
  imported: number;
  skipped: number;
  uncategorized: number;
  lines: string[];
  warnings: string[];
  href: string | null;
}

interface Undo {
  batches: ImportBatch[];
  accounts: Map<string, Pick<Account, 'openingBalance' | 'openingDate' | 'refs'>>;
  cards: Map<string, Card>;
  createdAccounts: string[];
  createdCards: string[];
  plans: string[];
  docs: string[];
  /** Previstos vencidos que se omitieron (ya estaban en los saldos del banco). */
  skipped: FlowItem[];
}

export interface LoadSession {
  results: FileResult[];
  undo: Undo;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const money = (c: Cents) => formatMoney(c, 'ARS', { decimals: 'auto' });
const fmtD = (d: ISODate) => d.split('-').reverse().join('/');

/** Código de banco al inicio del CBU / CVU → institución. */
const CBU_BANKS: Array<[RegExp, string]> = [
  [/^0000003/, 'Mercado Pago'], [/^007/, 'Galicia'], [/^011/, 'Nación'], [/^014/, 'Provincia'], [/^015/, 'ICBC'], [/^017/, 'BBVA'],
  [/^027/, 'Supervielle'], [/^029/, 'Ciudad'], [/^034/, 'Patagonia'], [/^044/, 'Hipotecario'], [/^072/, 'Santander'], [/^143/, 'Brubank'],
  [/^191/, 'Credicoop'], [/^285/, 'Macro'], [/^299/, 'Comafi'], [/^384/, 'Ualá'], [/^453/, 'Naranja X'],
];

type Ctx = {
  accounts: Account[];
  cards: CardWithAccount[];
  ownIds: Set<string>;
  ownNames: string[];
  undo: Undo;
};

async function snapshotAccount(ctx: Ctx, id: string) {
  if (ctx.undo.accounts.has(id) || ctx.undo.createdAccounts.includes(id)) return;
  const a = await accountsRepo.get(id);
  if (a) ctx.undo.accounts.set(id, { openingBalance: a.openingBalance, openingDate: a.openingDate, refs: a.refs });
}

/** Lee un archivo y decide qué es. */
async function readStatement(file: File, onProgress?: (pct: number) => void) {
  const name = file.name;
  if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|heic|heif|bmp)$/i.test(name)) return parseStatement(await imageItems(file, onProgress));
  const head = new Uint8Array((await file.slice(0, 5).arrayBuffer()));
  if (String.fromCharCode(...head) === '%PDF-') return parseStatement(await pdfItems(await file.arrayBuffer()));
  const { table } = await readTable(file);
  return parseStatementTable(table, name.replace(/_/g, ' '));
}

/* ───────────────────────── Cuentas ───────────────────────── */

function institutionOf(a: Account): string | null {
  return pickInstitution(`${a.name} ${a.institution}`);
}

/** La cuenta de la app para un extracto: por número de cuenta/CBU, si no por banco. Si no hay, se crea. */
async function bankAccountFor(ctx: Ctx, st: BankStatement, fileName: string): Promise<{ acc: Account; created: boolean }> {
  const refs = [st.accountRef, st.cbu].filter((x): x is string => !!x);
  const liquid = ctx.accounts.filter((a) => a.kind === 'liquid' && !a.archived && a.currency === st.currency);
  let acc = liquid.find((a) => a.refs?.some((r) => refs.some((x) => x.endsWith(r) || r.endsWith(x))));
  if (!acc && st.bank) {
    const same = liquid.filter((a) => institutionOf(a) === st.bank && !a.refs?.length);
    // Si hay varias (ej. "Ualá" y "Ualá Adrián"), la de nombre más corto (la propia).
    acc = same.sort((a, b) => a.name.length - b.name.length)[0];
  }
  let created = false;
  if (!acc) {
    const name = st.bank ?? fileName.replace(/\.[a-z0-9]+$/i, '').slice(0, 30);
    const wallet = /Mercado Pago|Ualá|Naranja X|Brubank|Lemon/.test(name);
    acc = await accountsRepo.create({
      name: st.currency === 'USD' ? `${name} USD` : name, subtype: wallet ? 'wallet' : 'bank', kind: 'liquid', institution: st.bank ?? '',
      currency: st.currency, openingBalance: 0, openingDate: st.from ?? today(), color: ACCOUNT_COLORS[(await nextOrder()) % ACCOUNT_COLORS.length],
      order: await nextOrder(), archived: false, notes: 'Creada al cargar un extracto', refs,
    });
    ctx.undo.createdAccounts.push(acc.id);
    ctx.accounts.push(acc);
    created = true;
  } else if (refs.some((r) => !acc!.refs?.includes(r))) {
    await snapshotAccount(ctx, acc.id);
    acc = await accountsRepo.update(acc.id, { refs: [...new Set([...(acc.refs ?? []), ...refs])] });
    ctx.accounts = ctx.accounts.map((a) => (a.id === acc!.id ? acc! : a));
  }
  return { acc, created };
}

/** Cuenta de inversión "Plazo fijo <banco>" (se crea la primera vez). */
async function fixedTermAccount(ctx: Ctx, bank: string): Promise<Account> {
  const name = `Plazo fijo ${bank}`;
  let a = ctx.accounts.find((x) => x.subtype === 'fixed_term' && fold(x.name) === fold(name));
  if (!a) {
    a = await accountsRepo.create({
      name, subtype: 'fixed_term', kind: 'investment', institution: bank, currency: 'ARS', openingBalance: 0, openingDate: '2000-01-01',
      color: ACCOUNT_COLORS[4], order: await nextOrder(), archived: false, notes: 'Creada al cargar un extracto',
    });
    ctx.undo.createdAccounts.push(a.id);
    ctx.accounts.push(a);
  }
  return a;
}

/* ───────────────────────── Transferencias ───────────────────────── */

async function autoTransfers(ctx: Ctx, review: ReviewRow[], acc: Account, card: CardWithAccount | null) {
  const bank = institutionOf(acc) ?? acc.name;
  for (const r of review) {
    const d = normalizeDesc(r.description);
    const digits = r.description.replace(/[^\d ]/g, ' ');
    if (card) {
      // En el resumen: "SU PAGO" es el pago desde tu cuenta bancaria.
      if (r.amount > 0 && /\b(SU PAGO|PAGO EN PESOS|PAGO EN DOLARES|PAGO RECIBIDO)\b/.test(d) && card.card.paymentAccountId && card.card.paymentAccountId !== acc.id)
        Object.assign(r, { type: 'transfer', toAccountId: card.card.paymentAccountId, categoryId: null, suggested: 'palabra clave' });
      continue;
    }
    // Pago de tarjeta desde la cuenta
    if (r.amount < 0 && /\bPAGO\b.*\bTARJ|\bPAGO (VISA|MASTER|AMEX)|\bTARJ\w*\b.*\bPAGO/.test(d)) {
      const net: CardNetwork | null = /\bVISA\b/.test(d) ? 'Visa' : /\bMASTER/.test(d) ? 'Mastercard' : /\bAMEX|AMERICAN/.test(d) ? 'American Express' : null;
      const byRef = ctx.cards.find((c) => c.card.accountRef && digits.includes(c.card.accountRef.replace(/^0+/, '')));
      const byBank = ctx.cards.filter((c) => (!net || c.card.network === net) && (c.card.paymentAccountId === acc.id || fold(c.card.bank) === fold(bank)));
      const target = byRef ?? (byBank.length === 1 ? byBank[0] : null);
      if (target) Object.assign(r, { type: 'transfer', toAccountId: target.account.id, categoryId: null, suggested: 'palabra clave' });
      continue;
    }
    // Plazo fijo
    if (/\bPLAZO FIJO\b|\bP\.? ?FIJO\b/.test(d)) {
      const pf = await fixedTermAccount(ctx, bank);
      Object.assign(r, { type: 'transfer', toAccountId: pf.id, categoryId: null, suggested: 'palabra clave' });
      continue;
    }
    // Transferencia entre cuentas propias: por CUIL / nombre, y la cuenta destino por el CBU.
    if (/\bTRANSF|\bTRANSFERENCIA|\bCREDITO POR TRANSF/.test(d)) {
      const own = /\bCUENTA PROPIA\b/.test(d) || [...ctx.ownIds].some((id) => digits.includes(id)) || ctx.ownNames.some((n) => n && d.includes(n));
      if (!own) continue;
      const cbu = digits.match(/\b(\d{18,22})\b/)?.[1];
      const inst = cbu ? CBU_BANKS.find(([re]) => re.test(cbu))?.[1] : null;
      if (!inst) continue;
      const cands = ctx.accounts
        .filter((a) => a.id !== acc.id && a.kind === 'liquid' && !a.archived && a.currency === acc.currency && institutionOf(a) === pickInstitution(inst))
        .sort((a, b) => a.name.length - b.name.length);
      if (cands[0]) Object.assign(r, { type: 'transfer', toAccountId: cands[0].id, categoryId: null, suggested: 'palabra clave' });
    }
  }
}

/* ───────────────────────── Importar y conciliar ───────────────────────── */

async function importRows(ctx: Ctx, acc: Account, rows: ParsedRow[], fileName: string, card: CardWithAccount | null, usdAccount: Account | null) {
  const cats = await categoriesRepo.list();
  const other = (kind: 'expense' | 'income') => cats.find((c) => c.kind === kind && /^otros (gastos|ingresos)$/i.test(c.name))?.id ?? cats.find((c) => c.kind === kind)!.id;
  const { rows: review } = await prepareReview(acc, rows, usdAccount);
  await autoTransfers(ctx, review, acc, card);
  for (const r of review) r.include = r.status === 'new' || r.status === 'before_opening';
  const chosen = review.filter((r) => r.include);
  const skipped = review.length - chosen.length;
  if (!chosen.length) return { imported: 0, skipped, uncategorized: 0 };
  for (const id of new Set(chosen.flatMap((r) => [r.accountId, r.toAccountId].filter((x): x is string => !!x)))) await snapshotAccount(ctx, id);
  const res = await commitImport(acc, fileName, review, { expense: other('expense'), income: other('income') });
  ctx.undo.batches.push(res.batch);
  const uncategorized = chosen.filter((r) => r.type !== 'transfer' && !r.categoryId).length;
  return { imported: res.created, skipped, uncategorized };
}

/** Deja el saldo (o la deuda) de la cuenta igual al del banco en esa fecha. */
async function reconcile(ctx: Ctx, accountId: string, date: ISODate, balance: Cents, warnings: string[]): Promise<Cents | null> {
  await snapshotAccount(ctx, accountId);
  try {
    return await matchBankBalance(accountId, date, balance);
  } catch (e) {
    warnings.push(e instanceof Error ? e.message : String(e));
    return null;
  }
}

/* ───────────────────────── Tarjetas ───────────────────────── */

/** "(Adrian)" si la tarjeta es de otra persona: el nombre que ya usás en tus cuentas, si aparece. */
function holderSuffix(ctx: Ctx, holder: string | null): string {
  const me = fold(getSettings().userName || '').split(' ')[0];
  if (!holder || !me || fold(holder).includes(me)) return '';
  const words = fold(holder).split(/\s+/).filter((w) => w.length >= 3);
  // Un nombre que ya usás en tus cuentas ("Uala Adrian"), aunque el resumen lo abrevie ("ADR").
  const tokens = ctx.accounts.flatMap((a) => fold(a.name).split(/\s+/)).filter((t) => t.length >= 3);
  const known = words.map((w) => tokens.find((t) => t.startsWith(w) || w.startsWith(t))).find(Boolean);
  const pick = known ?? words[0];
  return pick ? ` (${pick.charAt(0).toUpperCase()}${pick.slice(1)})` : '';
}

async function loadCard(ctx: Ctx, st: CardStatement, file: File): Promise<FileResult> {
  const res: FileResult = { file: file.name, ok: true, kind: 'card', title: '', created: false, imported: 0, skipped: 0, uncategorized: 0, lines: [], warnings: [], href: null };
  const match = matchCard(ctx.cards, st);
  const network = (st.network ?? match?.card.network ?? 'Visa') as CardNetwork;
  const bank = st.bank ?? match?.card.bank ?? '';
  // Cuenta desde la que se paga: la del número que figura en "Debitaremos de su cuenta…", o la del mismo banco
  const byRef = st.debitAccountRef ? ctx.accounts.find((a) => a.refs?.some((r) => r.endsWith(st.debitAccountRef!) || st.debitAccountRef!.endsWith(r))) : undefined;
  const paymentAccountId = match?.card.paymentAccountId ?? byRef?.id ?? (await guessPaymentAccount(bank));
  if (match) {
    ctx.undo.cards.set(match.card.id, { ...match.card });
    await snapshotAccount(ctx, match.account.id);
  }
  const plansBefore = new Set((await plansRepo.list()).map((p) => p.id));
  const docsBefore = new Set((await listDocuments()).map((d) => d.id));
  const r = await applyStatement({
    st, cardId: match?.card.id ?? null, name: `${network} ${bank}`.trim() + holderSuffix(ctx, st.holder), bank, network,
    last4: st.last4 ?? match?.card.last4 ?? '', limit: st.limit ?? match?.card.limit ?? 0, paymentAccountId, paid: false,
    installments: st.installments, file: { blob: file, name: file.name }, setDebt: false,
  });
  ctx.undo.plans.push(...(await plansRepo.list()).filter((p) => !plansBefore.has(p.id)).map((p) => p.id));
  ctx.undo.docs.push(...(await listDocuments()).filter((d) => !docsBefore.has(d.id)).map((d) => d.id));
  if (r.created) {
    ctx.undo.createdCards.push(r.card.id);
    ctx.undo.createdAccounts.push(r.card.accountId);
  }
  ctx.cards = await listCards();
  ctx.accounts = await listAccounts();
  const cw = ctx.cards.find((c) => c.card.id === r.card.id)!;
  res.title = cw.account.name;
  res.created = r.created;
  res.href = `#/tarjetas/${cw.card.id}`;

  // Movimientos: las cuotas van al mes del resumen; lo anterior al período, al inicio del período.
  const start = st.prevClosing ? addDays(st.prevClosing, 1) : null;
  const rows = st.rows.map((x) => {
    let date = x.date;
    if (installmentOf(x.description) && st.closing) date = st.closing;
    else if (start && date < start) date = start;
    return { ...x, date };
  });
  const usdAcc = cw.card.usdAccountId ? ctx.accounts.find((a) => a.id === cw.card.usdAccountId) ?? null : null;
  const imp = await importRows(ctx, cw.account, withFingerprints(rows), file.name, cw, usdAcc);
  Object.assign(res, imp);
  if (st.closing && st.balance != null) await reconcile(ctx, cw.account.id, st.closing, st.balance, res.warnings);
  if (usdAcc && st.closing && st.balanceUsd != null) await reconcile(ctx, usdAcc.id, st.closing, st.balanceUsd, res.warnings);

  res.lines.push(
    `Debés ${money(st.balance ?? 0)}${st.balanceUsd ? ` + US$ ${formatMoney(st.balanceUsd, 'USD', { symbol: false })}` : ''}${st.due ? `, vence el ${fmtD(st.due)}` : ''}${st.minimumPayment ? ` (mínimo ${money(st.minimumPayment)})` : ''}.`,
  );
  if (st.nextClosing) res.lines.push(`Próximo cierre ${fmtD(st.nextClosing)}${st.nextDue ? `, vence ${fmtD(st.nextDue)}` : ''}.`);
  const left = st.installments.filter((i) => i.currency === 'ARS');
  if (left.length) res.lines.push(`${left.length} compra${left.length === 1 ? '' : 's'} en cuotas: faltan ${money(left.reduce((a, i) => a + i.amount * (i.of - i.n), 0))}.`);
  if (!paymentAccountId) res.warnings.push('No sé desde qué cuenta se paga: elegila en la tarjeta.');
  if (!st.closing || st.balance == null) res.warnings.push(`No pude leer ${!st.closing ? 'la fecha de cierre' : 'el saldo a pagar'} del resumen: revisá la deuda en la tarjeta${/\.(png|jpe?g|heic|webp)$/i.test(file.name) ? ' o probá con el PDF' : ''}.`);
  return res;
}

/* ───────────────────────── Bancos ───────────────────────── */

async function loadBank(ctx: Ctx, st: BankStatement, file: File): Promise<FileResult> {
  const res: FileResult = { file: file.name, ok: true, kind: 'bank', title: '', created: false, imported: 0, skipped: 0, uncategorized: 0, lines: [], warnings: [], href: null };
  if (!st.rows.length && !st.balance) throw new ReadError('No encontré movimientos ni saldo.');
  if (st.taxId) ctx.ownIds.add(st.taxId);
  const { acc, created } = await bankAccountFor(ctx, st, file.name);
  res.title = acc.name;
  res.created = created;
  res.href = `#/cuentas/${acc.id}`;
  if (st.rows.length) Object.assign(res, await importRows(ctx, acc, withFingerprints(st.rows), file.name, null, null));
  if (st.balance) {
    const delta = await reconcile(ctx, acc.id, st.balance.date, st.balance.balance, res.warnings);
    res.lines.push(`Saldo ${money(st.balance.balance)} al ${fmtD(st.balance.date)}${delta == null ? '' : ', igual al del banco'}.`);
  }
  if (st.from && st.to) res.lines.unshift(`Movimientos del ${fmtD(st.from)} al ${fmtD(st.to)}.`);
  return res;
}

/* ───────────────────────── Sesión ───────────────────────── */

export type ReadFile = { file: File; st: Awaited<ReturnType<typeof readStatement>> | null; err: string | null };

export async function loadFiles(files: File[], onStatus?: (msg: string) => void): Promise<LoadSession> {
  // 1) Leer y reconocer todo
  const read: ReadFile[] = [];
  for (const [i, f] of files.entries()) {
    onStatus?.(`Leyendo ${i + 1} de ${files.length}: ${f.name}`);
    try {
      read.push({ file: f, st: await readStatement(f, (pct) => onStatus?.(`Leyendo la imagen ${f.name}… ${pct}%`)), err: null });
    } catch (e) {
      read.push({ file: f, st: null, err: e instanceof ReadError ? e.message : 'No se pudo leer el archivo.' });
    }
  }
  return processStatements(read, onStatus);
}

/** 2) Cargar lo leído (las tarjetas primero: los pagos del banco se cruzan con ellas). */
export async function processStatements(read: ReadFile[], onStatus?: (msg: string) => void): Promise<LoadSession> {
  const undo: Undo = { batches: [], accounts: new Map(), cards: new Map(), createdAccounts: [], createdCards: [], plans: [], docs: [], skipped: [] };
  const s = getSettings();
  const ctx: Ctx = {
    accounts: await listAccounts(), cards: await listCards(), undo,
    ownIds: new Set((s.ownTaxIds ?? []).filter(Boolean)),
    ownNames: [],
  };
  // Quién soy: titulares de las cuentas y tarjetas que tienen mi nombre
  const me = fold(s.userName || '').split(' ')[0];
  for (const x of read) {
    const holder = x.st?.kind === 'card' ? x.st.card.holder : null;
    if (holder && me && fold(holder).includes(me)) ctx.ownNames.push(normalizeDesc(holder).split(' ').filter((w) => w.length > 2 && fold(w) !== me)[0] ?? '');
    if (x.st?.kind === 'bank' && x.st.bank.taxId && me && fold(x.st.raw).includes(me)) ctx.ownIds.add(x.st.bank.taxId);
  }
  ctx.ownNames = ctx.ownNames.filter(Boolean).map((n) => `${n}`);
  const order = (x: ReadFile) => (x.st?.kind === 'card' ? 0 : 1);
  const results: FileResult[] = [];
  for (const x of read.sort((a, b) => order(a) - order(b))) {
    if (!x.st) {
      results.push({ file: x.file.name, ok: false, kind: null, title: x.file.name, created: false, imported: 0, skipped: 0, uncategorized: 0, lines: [], warnings: [x.err!], href: null });
      continue;
    }
    onStatus?.(`Cargando ${x.file.name}`);
    try {
      results.push(x.st.kind === 'card' ? await loadCard(ctx, x.st.card, x.file) : await loadBank(ctx, x.st.bank, x.file));
    } catch (e) {
      results.push({ file: x.file.name, ok: false, kind: x.st.kind, title: x.file.name, created: false, imported: 0, skipped: 0, uncategorized: 0, lines: [], warnings: [e instanceof Error ? e.message : String(e)], href: null });
    }
  }
  if (ctx.ownIds.size) await setSetting('ownTaxIds', [...ctx.ownIds]);
  // Previstos vencidos (sueldos, servicios) anteriores al saldo del banco: ya están en ese saldo.
  const accs = new Map((await listAccounts()).map((a) => [a.id, a]));
  for (const f of await collectFlows(addDays(today(), -400), today())) {
    const a = f.accountId ? accs.get(f.accountId) : undefined;
    const touched = a && (undo.accounts.has(a.id) || undo.createdAccounts.includes(a.id));
    if (f.status === 'overdue' && f.canSkip && a && touched && f.date < a.openingDate && f.providerId !== 'cards') {
      await flowProvider(f.providerId)?.skip?.(f);
      undo.skipped.push(f);
    }
  }
  if (undo.skipped.length) results.push({ file: '', ok: true, kind: null, title: 'Previstos viejos', created: false, imported: 0, skipped: 0, uncategorized: 0, lines: [`Se omitieron ${undo.skipped.length} cobros o pagos previstos anteriores a los saldos del banco (ya están incluidos en esos saldos).`], warnings: [], href: '#/agenda' });
  return { results, undo };
}

/** Deshace todo lo que hizo una carga. */
export async function undoSession(u: Undo): Promise<void> {
  if (u.skipped.length) {
    const keys = new Set(u.skipped.map((f) => f.key));
    const dates = u.skipped.map((f) => f.date).sort();
    for (const f of await collectFlows(dates[0], dates[dates.length - 1]))
      if (keys.has(f.key) && f.status === 'skipped') await flowProvider(f.providerId)?.reopen?.(f);
  }
  for (const b of [...u.batches].reverse()) await undoBatch(b);
  for (const id of u.plans) await deletePlan(id);
  for (const id of u.docs) await removeDocument(id);
  for (const [id, c] of u.cards) await cardsRepo.update(id, { ...c });
  for (const id of u.createdCards) await cardsRepo.remove(id);
  for (const [id, a] of u.accounts) await accountsRepo.update(id, a);
  for (const id of u.createdAccounts) await accountsRepo.remove(id);
}
