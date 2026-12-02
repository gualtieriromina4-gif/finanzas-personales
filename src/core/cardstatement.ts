/**
 * Datos de un resumen de tarjeta de crédito leídos del PDF: banco, red, últimos 4 dígitos, límite,
 * pago mínimo, fechas, saldo a pagar y compras en cuotas. Lógica pura (recibe el texto con posiciones).
 */
import { groupLines, pdfLinesToTable, type TextItem } from './pdftext';
import { autoMap, extractRows, installmentOf, normalizeDesc, parseAmount, parseDate, type ParsedRow } from './importing';
import type { ISODate } from './dates';
import type { Cents } from './money';

export type Network = 'Visa' | 'Mastercard' | 'American Express' | 'Cabal' | 'Naranja' | 'Otra';

export interface StatementInstallment {
  date: ISODate;
  description: string;
  /** Importe de cada cuota (centavos, positivo). */
  amount: Cents;
  n: number;
  of: number;
  currency: 'ARS' | 'USD';
}

export interface CardStatement {
  bank: string | null;
  network: Network | null;
  last4: string | null;
  limit: Cents | null;
  minimumPayment: Cents | null;
  closing: ISODate | null;
  due: ISODate | null;
  nextClosing: ISODate | null;
  nextDue: ISODate | null;
  /** Saldo a pagar del resumen. */
  balance: Cents | null;
  balanceUsd: Cents | null;
  rows: ParsedRow[];
  installments: StatementInstallment[];
}

const BANKS: Array<[string, RegExp]> = [
  ['Galicia', /\bGALICIA\b|30-50000173-5/],
  ['Nación', /\bBANCO (DE LA )?NACION\b|\bBNA\b/],
  ['Santander', /\bSANTANDER\b/],
  ['BBVA', /\bBBVA\b|\bFRANCES\b/],
  ['Macro', /\bMACRO\b/],
  ['Supervielle', /\bSUPERVIELLE\b/],
  ['ICBC', /\bICBC\b/],
  ['Patagonia', /\bPATAGONIA\b/],
  ['Credicoop', /\bCREDICOOP\b/],
  ['Ciudad', /\bBANCO CIUDAD\b/],
  ['Provincia', /\bBANCO PROVINCIA\b|\bBAPRO\b/],
  ['Hipotecario', /\bHIPOTECARIO\b/],
  ['Comafi', /\bCOMAFI\b/],
  ['Brubank', /\bBRUBANK\b/],
  ['Naranja X', /\bNARANJA X\b/],
];

const AMOUNT = /^\$?-?\d{1,3}(\.\d{3})*,\d{2}$|^\$?-?\d+,\d{2}$/;

function pickNetwork(text: string): Network | null {
  if (/\bAMERICAN EXPRESS\b|\bAMEX\b/.test(text)) return 'American Express';
  if (/\bMASTERCARD\b|\bMASTER CARD\b/.test(text)) return 'Mastercard';
  if (/\bVISA\b/.test(text)) return 'Visa';
  if (/\bCABAL\b/.test(text)) return 'Cabal';
  if (/\bNARANJA\b/.test(text)) return 'Naranja';
  return null;
}

function pickBank(text: string): string | null {
  let best: [string, number] | null = null;
  for (const [name, re] of BANKS) {
    const n = (text.match(new RegExp(re.source, 'g')) ?? []).length;
    if (n && (!best || n > best[1])) best = [name, n];
  }
  return best?.[0] ?? null;
}

const money = (s: string | null | undefined): Cents | null => (s ? parseAmount(s.replace('$', ''), ',') : null);

export function parseCardStatement(items: TextItem[]): CardStatement {
  const lines = groupLines(items);
  const norm = lines.map((l) => normalizeDesc(l.text));
  const all = norm.join('\n');
  const raw = lines.map((l) => l.text.toUpperCase()).join('\n');
  const { table, totals } = pdfLinesToTable(items);

  // Importe "debajo" de un rótulo (bloques de encabezado: PAGO MÍNIMO / LÍMITE DE COMPRA…) o en el mismo renglón.
  const amountNear = (label: RegExp): Cents | null => {
    for (let i = 0; i < lines.length; i++) {
      if (!label.test(norm[i])) continue;
      const sameLine = lines[i].toks.filter((t) => AMOUNT.test(t.s.replace(/^\$/, '')));
      const toks = lines[i].toks;
      const k = toks.findLastIndex((_, idx) => [1, 2, 3, 4, 5].some((w) => label.test(normalizeDesc(toks.slice(idx, idx + w).map((x) => x.s).join(' ')))));
      const lbl = k >= 0 ? toks[k] : undefined;
      if (sameLine.length && lbl) {
        const after = sameLine.filter((t) => t.x0 >= lbl.x0).sort((a, b) => a.x0 - b.x0)[0];
        if (after) return money(after.s);
      }
      if (!lbl) continue;
      for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
        const am = lines[j].toks.filter((t) => AMOUNT.test(t.s.replace(/^\$/, '')));
        if (!am.length) continue;
        const best = am.sort((a, b) => Math.abs(a.x0 - lbl.x0) - Math.abs(b.x0 - lbl.x0))[0];
        if (Math.abs(best.x0 - lbl.x0) < 140) return money(best.s);
      }
    }
    return null;
  };

  const d = totals?.dates;
  const pd = (s?: string) => (s ? parseDate(s, 'dmy') : null);
  const rows = table.length > 1 ? extractRows(table, { ...autoMap(table), invert: true }).rows : [];
  const installments: StatementInstallment[] = [];
  for (const r of rows) {
    if (r.amount >= 0) continue;
    const inst = installmentOf(r.description);
    if (!inst || inst.n >= inst.of) continue;
    installments.push({ date: r.date, description: r.description.replace(/\b(C\.?|CUOTA\s*)?0?\d{1,2}\s*(\/|DE)\s*0?\d{1,2}\b/i, '').replace(/\s+/g, ' ').trim(), amount: -r.amount, n: inst.n, of: inst.of, currency: r.currency });
  }
  return {
    bank: pickBank(`${all}\n${raw}`),
    network: pickNetwork(all),
    last4: raw.match(/\bTARJETA (\d{4})\b/)?.[1] ?? raw.match(/(?:X{4}|\*{4}|TERMINADA EN|FINALIZADA EN)\s*(\d{4})\b/)?.[1] ?? null,
    limit: amountNear(/\bDE COMPRAS?\b|\bLIMITE DE COMPRAS?\b|\bLIMITE COMPRAS?\b/),
    minimumPayment: amountNear(/\bPAGO MINIMO\b/),
    closing: pd(d?.closing), due: pd(d?.due), nextClosing: pd(d?.nextClosing), nextDue: pd(d?.nextDue),
    balance: money(totals?.pesos), balanceUsd: money(totals?.usd),
    rows, installments,
  };
}
