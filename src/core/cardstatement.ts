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
  /** Cierre del resumen anterior (el período empieza al día siguiente). */
  prevClosing: ISODate | null;
  closing: ISODate | null;
  due: ISODate | null;
  nextClosing: ISODate | null;
  nextDue: ISODate | null;
  /** Saldo a pagar del resumen. */
  balance: Cents | null;
  balanceUsd: Cents | null;
  rows: ParsedRow[];
  installments: StatementInstallment[];
  /** Número de cuenta de la tarjeta (para reconocerla la próxima vez). */
  accountRef: string | null;
  /** Titular, tal como figura. */
  holder: string | null;
  /** Número de la cuenta bancaria de la que se debita el pago, si figura. */
  debitAccountRef: string | null;
}

export const BANKS: Array<[string, RegExp]> = [
  ['Galicia', /\bGALICIA\b|30-50000173-5/],
  ['Nación', /\bBANCO (DE LA )?NACION\b|\bBNA\b|30-50001091-2|\bELEGI\b/],
  ['Santander', /\bSANTANDER\b/],
  ['BBVA', /\bBBVA\b|\bFRANCES\b/],
  ['Macro', /\bMACRO\b/],
  ['Supervielle', /\bSUPERVIELLE\b|33-50000517-9/],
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

export function pickBank(text: string): string | null {
  let best: [string, number] | null = null;
  for (const [name, re] of BANKS) {
    const n = (text.match(new RegExp(re.source, 'g')) ?? []).length;
    if (n && (!best || n > best[1])) best = [name, n];
  }
  return best?.[0] ?? null;
}

const money = (s: string | null | undefined): Cents | null => (s ? parseAmount(s.replace('$', ''), ',') : null);

const DP = '(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{1,2}[ -]?(?:ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|SET|OCT|NOV|DIC)[A-Z]*\\.?[ -]?\\d{2,4})';
/** "30DIC26" (texto de fotos) → "30 DIC 26" */
const spaced = (s: string) => s.replace(/(\d)([A-Z])/g, '$1 $2').replace(/([A-Z])(\d)/g, '$1 $2');
const AP = '\\$?\\s?(-?\\d{1,3}(?:\\.\\d{3})*,\\d{2})';
const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/** Datos con rótulo ("FECHA CIERRE ACTUAL : 19/11/2026", "PROXIMO VTO. 12 Ene 27", "LIMITE DE COMPRAS : 5.000.000,00"). */
export function labeled(joined: string) {
  const d = (re: string) => {
    const m = joined.match(new RegExp(re + '\\s*:?\\s*' + DP));
    return m ? parseDate(spaced(m[m.length - 1]), 'dmy') : null;
  };
  const a = (re: string) => {
    const m = joined.match(new RegExp(re + '[^0-9$]{0,6}' + AP));
    return m ? parseAmount(m[1], ',') : null;
  };
  // Vencimiento actual: "FECHA VTO ... 01/12/2026" / "VENCIMIENTO ... 09 DIC 26", sin "ANT." ni "PROXIMO"
  const due = (() => {
    const re = new RegExp('(?<!PROXIMO\\s)(?<!PROXIMO\\s{2})\\b(?:VTO|VENCIMIENTO)\\b(?!\\.?\\s*ANT)[^0-9]{0,140}?' + DP, 'g');
    for (const m of joined.matchAll(re)) {
      const before = joined.slice(Math.max(0, m.index! - 10), m.index!);
      if (/PROXIMO\s*$/.test(before)) continue;
      return parseDate(spaced(m[1]), 'dmy');
    }
    return null;
  })();
  return {
    closing: d('(?:FECHA\\s+)?CIERRE\\s+ACTUAL') ?? d('FECHA\\s+CIERRE(?!\\s+ANT)'),
    prevClosing: d('CIERRE\\s+ANT(?:ERIOR)?\\.?'),
    nextClosing: d('PROXIMO\\s*(?:CIERRE)?(?!\\s*(?:VTO|VENC))'),
    nextDue: d('PROXIMO\\s+(?:VTO|VENC[A-Z]*)\\.?'),
    due,
    limit: a('LIMITES?\\s*(?:DE\\s+)?(?:COMPRAS?|CONTADO)?\\s*:?\\s*(?:COMPRAS?)?'),
    minimumPayment: a('PAGO\\s+MINIMO'),
    accountRef: joined.match(/(?:NRO\.?\s*DE\s*CUENTA|N° CUENTA|NUMERO DE CUENTA)\s*:?\s*(\d[\d-]{5,})/)?.[1]?.replace(/\D/g, '') ?? null,
    holder: joined.match(/TITULAR DE CUENTA\s*:?\s*([A-Z ]{5,40}?)(?=\s{2,}|\s+(?:DIRECCION|CUIT|$))/)?.[1]?.trim() ?? null,
    debitAccountRef: joined.match(/DEBITAREMOS DE SU\s*(?:C\.?\s?A\.?|C\.?AHORRO|CTA\.?|CUENTA)\s*0*(\d{6,})/)?.[1] ?? null,
  };
}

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
  const L = labeled(strip(lines.map((l) => l.text).join('  ')));
  // Resumen tipo Galicia: renglón de 6 fechas (cierre ant., vto. ant., cierre, vto., próx. cierre, próx. vto.)
  const six = lines.find((l) => l.toks.length === 6 && l.toks.every((t) => /^\d{1,2}-[A-Za-z]{3}-\d{2}$/.test(t.s)));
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
    limit: L.limit ?? amountNear(/\bDE COMPRAS?\b|\bLIMITE DE COMPRAS?\b|\bLIMITE COMPRAS?\b/),
    minimumPayment: L.minimumPayment ?? amountNear(/\bPAGO MINIMO\b/),
    prevClosing: L.prevClosing ?? (six ? pd(six.toks[0].s) : null),
    closing: pd(d?.closing) ?? L.closing, due: pd(d?.due) ?? L.due, nextClosing: pd(d?.nextClosing) ?? L.nextClosing, nextDue: pd(d?.nextDue) ?? L.nextDue,
    accountRef: L.accountRef ?? raw.match(/N° CUENTA:\s*(\d{6,})/)?.[1] ?? null,
    holder: L.holder ?? raw.match(/TOTAL CONSUMOS DE\s+([A-ZÑ ]{4,40}?)\s*(?:-?\d|$)/m)?.[1]?.trim() ?? null,
    debitAccountRef: L.debitAccountRef,
    balance: money(totals?.pesos), balanceUsd: money(totals?.usd),
    rows, installments,
  };
}
