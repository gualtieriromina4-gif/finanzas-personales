/**
 * Reconocer un archivo del banco sin preguntar nada: si es un resumen de tarjeta o un extracto de
 * cuenta, de qué banco, qué cuenta (número), titular, movimientos y saldo final. Lógica pura.
 */
import { groupLines, pdfLinesToTable, type TextItem } from './pdftext';
import { autoMap, extractRows, closingBalance, normalizeDesc, parseAmount, parseDate, cellText, type ParsedRow, type Table } from './importing';
import { parseCardStatement, pickBank, type CardStatement } from './cardstatement';
import type { ISODate } from './dates';
import type { Cents } from './money';

export interface BankStatement {
  bank: string | null;
  /** Billeteras: Mercado Pago, Ualá, Naranja X… (mismo tratamiento que un banco). */
  currency: 'ARS' | 'USD';
  accountType: string | null;
  /** Número de cuenta (solo dígitos) y CBU, para reconocerla. */
  accountRef: string | null;
  cbu: string | null;
  holder: string | null;
  /** CUIT/CUIL del titular (solo dígitos). */
  taxId: string | null;
  rows: ParsedRow[];
  /** Saldo al final del extracto y su fecha. */
  balance: { date: ISODate; balance: Cents } | null;
  from: ISODate | null;
  to: ISODate | null;
}

export type Statement = { kind: 'card'; card: CardStatement; raw: string } | { kind: 'bank'; bank: BankStatement; raw: string };

const up = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

const WALLETS: Array<[string, RegExp]> = [
  ['Mercado Pago', /MERCADO ?PAGO/],
  ['Ualá', /\bUALA\b/],
  ['Naranja X', /NARANJA X/],
  ['Brubank', /BRUBANK/],
  ['Lemon', /\bLEMON\b/],
];

export function pickInstitution(text: string): string | null {
  const t = up(text);
  for (const [n, re] of WALLETS) if (re.test(t)) return n;
  return pickBank(t);
}

/** ¿Resumen de tarjeta? Tiene cierre, vencimiento/pago mínimo y saldo a pagar. */
export function isCardStatement(raw: string): boolean {
  const t = up(raw);
  return /\bCIERRE\b/.test(t) && /\bPAGO\s+MIN/.test(t) && /(SALDO ACTUAL|TOTAL A PAGAR|SALDO A PAGAR)/.test(t);
}

function bankMeta(raw: string) {
  const t = up(raw);
  const usd = /(CAJA DE AHORRO|CUENTA CORRIENTE|CUENTA)\s+(EN\s+)?(DOLARES|U\$S|USD)/.test(t);
  const type = t.match(/(CAJA DE AHORRO|CUENTA CORRIENTE|CUENTA SUELDO|CUENTA UNICA|CUENTA REMUNERADA)/)?.[1] ?? null;
  const num = t.match(/(?:NUMERO DE CUENTA|NRO\.? DE CUENTA|N° DE CUENTA|CUENTA N°|N° CUENTA)\s*:?\s*(?:N°\s*)?(\d[\d\-/ ]{5,20}\d)/)?.[1] ?? t.match(/\bN°\s*(\d{4,}[\d\- ]*\d)/)?.[1] ?? null;
  const cbu = t.match(/\b(?:CBU|CVU)\s*:?\s*(\d{22})\b/)?.[1] ?? t.match(/\b(\d{22})\b/)?.[1] ?? null;
  const tax = t.match(/\b(?:CUIL|CUIT)[^0-9]{0,40}(\d{2}-?\d{8}-?\d)\b/)?.[1]?.replace(/\D/g, '') ?? null;
  return { usd, type, accountRef: num ? num.replace(/\D/g, '') : null, cbu, taxId: tax };
}

function finish(rows: ParsedRow[], raw: string, extraDates: ISODate[]): BankStatement {
  const meta = bankMeta(raw);
  const dates = rows.map((r) => r.date).sort();
  const cb = closingBalance(rows);
  // El extracto puede llegar hasta una fecha posterior al último movimiento ("Período: 04/11 al 27/11").
  const to = [...dates, ...extraDates].sort().pop() ?? null;
  const balance = cb && to && to > cb.date && rows.every((r) => r.date <= cb.date) ? { date: to, balance: cb.balance } : cb;
  return {
    bank: pickInstitution(raw), currency: meta.usd ? 'USD' : 'ARS', accountType: meta.type, accountRef: meta.accountRef, cbu: meta.cbu,
    holder: null, taxId: meta.taxId, rows, balance, from: dates[0] ?? null, to,
  };
}

/** Lee un PDF (o una imagen ya pasada a texto) y decide qué es. */
export function parseStatement(items: TextItem[]): Statement {
  const lines = groupLines(items);
  const raw = lines.map((l) => l.text).join('\n');
  if (isCardStatement(raw)) return { kind: 'card', card: parseCardStatement(items), raw };
  const { table, totals } = pdfLinesToTable(items);
  const rows = table.length > 1 ? extractRows(table, autoMap(table)).rows : [];
  // Fechas del encabezado (período del extracto)
  const head = up(raw).split('\n').slice(0, 30).join(' ');
  const extra = [...head.matchAll(/\b(\d{2}\/\d{2}\/\d{4})\b/g)].map((m) => parseDate(m[1], 'dmy')).filter((d): d is ISODate => !!d);
  const st = finish(rows, raw, extra);
  if (!st.balance && totals?.pesos) {
    const p = parseAmount(totals.pesos, ',');
    if (p != null) st.balance = { date: st.to ?? new Date().toISOString().slice(0, 10), balance: p };
  }
  return { kind: 'bank', bank: st, raw };
}

/** Planilla o CSV del home banking. El nombre del archivo suele decir el banco y la cuenta. */
export function parseStatementTable(table: Table, fileName: string): Statement {
  const m = autoMap(table);
  // "Concepto" + "Detalle": se usan los dos (el detalle dice a quién se transfirió).
  const head = (table[m.headerRow] ?? []).map((c) => normalizeDesc(cellText(c ?? null)));
  const extraDesc = head.findIndex((h, i) => i !== m.description && /^(DETALLE|DESCRIPCION|CONCEPTO|REFERENCIA)$/.test(h));
  const merged: Table = extraDesc >= 0 && m.description >= 0
    ? table.map((r, i) => (i <= m.headerRow ? r : r.map((c, j) => (j === m.description ? [cellText(c ?? null), cellText(r[extraDesc] ?? null)].filter(Boolean).join(' · ') : c))))
    : table;
  const rows = extractRows(merged, m).rows;
  const raw = `${fileName}\n${table.slice(0, Math.max(0, m.headerRow)).map((r) => r.map((c) => cellText(c ?? null)).join(' ')).join('\n')}`;
  const st = finish(rows, raw, []);
  const fromName = fileName.replace(/\.[a-z0-9]+$/i, '').match(/(\d{6,})[-_ ]?(\d{3})?/);
  if (!st.accountRef && fromName) st.accountRef = (fromName[1] + (fromName[2] ?? '')).replace(/^0+/, '');
  return { kind: 'bank', bank: st, raw };
}
