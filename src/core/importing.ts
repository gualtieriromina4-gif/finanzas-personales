/**
 * Importación de extractos (lógica pura): detección de columnas, fechas e importes
 * en formatos argentinos, huellas para duplicados y sugerencia de categorías.
 * El lector de archivos (CSV, Excel, HTML) vive en el módulo; acá solo hay tablas de celdas.
 */
import type { Cents } from './money';
import type { ISODate } from './dates';

export type Cell = string | number | boolean | Date | null;
export type Table = Cell[][];

export type DateFormat = 'dmy' | 'ymd' | 'mdy';
export type DecimalSep = ',' | '.';

export interface ColumnMapping {
  headerRow: number; // -1 = sin encabezado
  date: number;
  description: number;
  /** Importe con signo en una columna… */
  amount: number;
  /** …o débito y crédito en columnas separadas (-1 = no se usa). */
  debit: number;
  credit: number;
  /** Importe en dólares (resúmenes de tarjeta bimoneda). -1 = no se usa. */
  usdAmount: number;
  balance: number;
  reference: number;
  dateFormat: DateFormat;
  decimal: DecimalSep;
  /** Invertir el signo (p. ej. resúmenes de tarjeta, donde las compras vienen positivas). */
  invert: boolean;
}

export interface ParsedRow {
  line: number; // fila del archivo (1 = primera)
  date: ISODate;
  description: string;
  reference: string;
  amount: Cents; // con signo: negativo = sale plata
  currency: 'ARS' | 'USD';
  balance: Cents | null;
}

/* ───────── Normalización ───────── */

export function cellText(c: Cell): string {
  if (c == null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).replace(/\s+/g, ' ').trim();
}

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Texto comparable: mayúsculas, sin tildes, sin números largos (comprobantes) ni signos. */
export function normalizeDesc(s: string): string {
  return strip(s)
    .toUpperCase()
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Clave corta para agrupar movimientos parecidos (primeras palabras significativas). */
const NOISE = new Set(['COMPRA', 'DEBITO', 'DEB', 'CRED', 'CREDITO', 'PAGO', 'TARJETA', 'TARJ', 'VISA', 'MASTER', 'MASTERCARD', 'CON', 'EN', 'DE', 'LA', 'EL', 'POR', 'AUT', 'AUTOMATICO', 'OP', 'NRO', 'N', 'MP', 'MERPAGO', 'MERCADOPAGO', 'QR', 'POS', 'TRANSF', 'TRANSFERENCIA', 'TRF', 'RECIBIDA', 'RECIBIDO', 'ENVIADA', 'ENVIADO', 'INMEDIATA', 'DEBIN', 'CBU', 'CVU', 'A', 'DEL', 'Y']);
export function descKey(s: string): string {
  const words = normalizeDesc(s).split(' ').filter((w) => w.length > 1 && !NOISE.has(w) && !/^\d+$/.test(w));
  return words.slice(0, 2).join(' ');
}

/* ───────── Fechas ───────── */

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function valid(y: number, m: number, d: number): ISODate | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Fecha desde una celda: texto en el formato indicado, Date de Excel o número de serie de Excel. */
export function parseDate(c: Cell, fmt: DateFormat): ISODate | null {
  if (c == null || c === '') return null;
  if (c instanceof Date) return isNaN(c.getTime()) ? null : valid(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
  if (typeof c === 'number') {
    if (c < 20000 || c > 80000) return null; // serie Excel (1954–2119)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 86400000);
    return valid(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(c).trim();
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) return valid(+iso[1], +iso[2], +iso[3]);
  const named = s.match(/^(\d{1,2})[-/. ]+([A-Za-zÁÉÍÓÚáéíóú]{3,10})\.?[-/. ]+(\d{2,4})\b/);
  if (named) {
    const mi = monthIndex(named[2]);
    return mi ? valid(+named[3], mi, +named[1]) : null;
  }
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (!m) return null;
  const [a, b, y] = [+m[1], +m[2], +m[3]];
  if (fmt === 'mdy') return valid(y, a, b);
  return valid(y, b, a);
}

const MONTHS = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const MONTHS_EN: Record<string, number> = { JAN: 1, APR: 4, AUG: 8, DEC: 12 };
/** "nov", "Noviembre", "SET" → 11, 11, 9 */
export function monthIndex(name: string): number | null {
  const n = strip(name).toUpperCase().slice(0, 3);
  if (n === 'SET') return 9;
  const i = MONTHS.indexOf(n);
  return i >= 0 ? i + 1 : MONTHS_EN[n] ?? null;
}

/** Detecta el orden de la fecha mirando varias muestras. */
export function detectDateFormat(samples: Cell[]): DateFormat {
  let dmy = 0, mdy = 0, ymd = 0;
  for (const c of samples) {
    if (typeof c !== 'string') continue;
    const s = c.trim();
    if (/^\d{4}[-/.]/.test(s)) { ymd++; continue; }
    const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.]/);
    if (!m) continue;
    if (+m[1] > 12) dmy++;
    else if (+m[2] > 12) mdy++;
  }
  if (ymd && ymd >= dmy + mdy) return 'ymd';
  return mdy > dmy ? 'mdy' : 'dmy'; // en Argentina, por defecto día/mes
}

/* ───────── Importes ───────── */

/** Importe en centavos desde una celda: "$ -1.234,56", "(1.234,56)", "1.234,56-", "1,234.56", números de Excel. */
export function parseAmount(c: Cell, dec: DecimalSep): Cents | null {
  if (c == null || c === '') return null;
  if (typeof c === 'number') return Number.isFinite(c) ? Math.round(c * 100) : null;
  let s = String(c).trim();
  if (!s || s === '-') return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-\s*$/.test(s)) { neg = true; s = s.replace(/-\s*$/, ''); }
  s = s.replace(/[A-Za-z$€\s ]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (s.startsWith('+')) s = s.slice(1);
  if (dec === ',') s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const v = Math.round(parseFloat(s) * 100);
  return neg ? -v : v;
}

/** Detecta el separador decimal mirando muestras de texto. */
export function detectDecimal(samples: Cell[]): DecimalSep {
  let comma = 0, dot = 0;
  for (const c of samples) {
    if (typeof c !== 'string') continue;
    const s = c.replace(/[^\d.,]/g, '');
    if (/,\d{1,2}$/.test(s)) comma++;
    else if (/\.\d{1,2}$/.test(s) && !/\.\d{3}$/.test(s)) dot++;
    else if (/\.\d{3}(,|$)/.test(s)) comma++;
    else if (/,\d{3}(\.|$)/.test(s)) dot++;
  }
  return dot > comma ? '.' : ',';
}

/* ───────── Columnas ───────── */

const KEYS = {
  date: ['FECHA', 'FECHA MOVIMIENTO', 'FECHA OPERACION', 'FECHA DE OPERACION', 'DATE', 'FEC'],
  description: ['DESCRIPCION', 'CONCEPTO', 'DETALLE', 'MOVIMIENTO', 'LEYENDA', 'DESCRIPTION', 'COMERCIO', 'REFERENCIA ADICIONAL'],
  amount: ['IMPORTE', 'MONTO', 'VALOR', 'AMOUNT', 'IMPORTE EN PESOS', 'IMPORTE $', 'PESOS', 'NETO'],
  debit: ['DEBITO', 'DEBITOS', 'DEBE', 'EGRESO', 'EGRESOS', 'RETIRO', 'SALIDA'],
  credit: ['CREDITO', 'CREDITOS', 'HABER', 'INGRESO', 'INGRESOS', 'DEPOSITO', 'ENTRADA'],
  balance: ['SALDO', 'SALDO PARCIAL', 'BALANCE', 'SALDO DISPONIBLE'],
  usd: ['IMPORTE USD', 'DOLARES', 'U S', 'USD', 'IMPORTE DOLARES', 'IMPORTE U S'],
  reference: ['REFERENCIA', 'COMPROBANTE', 'NRO COMPROBANTE', 'NUMERO', 'NRO', 'ID', 'CODIGO', 'OPERACION'],
} as const;
type Role = keyof typeof KEYS;

function roleOf(header: string): Role | null {
  const h = normalizeDesc(header).replace(/\bEN\b|\bDE\b|\$/g, ' ').replace(/\s+/g, ' ').trim();
  if (!h) return null;
  let best: [Role, number] | null = null;
  for (const role of Object.keys(KEYS) as Role[]) {
    for (const k of KEYS[role]) {
      const score = h === k ? 3 : h.startsWith(k) ? 2 : h.includes(k) ? 1 : 0;
      if (score && (!best || score > best[1])) best = [role, score];
    }
  }
  return best?.[0] ?? null;
}

/** Firma del encabezado, para reconocer el mismo formato la próxima vez. */
export function headerSignature(table: Table, headerRow: number): string {
  if (headerRow < 0) return `cols:${Math.max(0, ...table.slice(0, 5).map((r) => r.length))}`;
  return (table[headerRow] ?? []).map((c) => normalizeDesc(cellText(c))).join('|');
}

/** Adivina encabezado y columnas. Siempre devuelve algo editable. */
export function autoMap(table: Table): ColumnMapping {
  const limit = Math.min(table.length, 30);
  let headerRow = -1, roles: Array<Role | null> = [];
  for (let i = 0; i < limit; i++) {
    const r = (table[i] ?? []).map((c) => (typeof c === 'string' ? roleOf(c) : null));
    const found = new Set(r.filter(Boolean));
    if (found.has('date') && (found.has('amount') || found.has('debit') || found.has('credit')) && found.size >= 2) {
      headerRow = i;
      roles = r;
      break;
    }
  }
  const pick = (role: Role) => roles.indexOf(role);
  let m: ColumnMapping = {
    headerRow, date: pick('date'), description: pick('description'), amount: pick('amount'), debit: pick('debit'), credit: pick('credit'),
    balance: pick('balance'), reference: pick('reference'), usdAmount: pick('usd'), dateFormat: 'dmy', decimal: ',', invert: false,
  };
  if (m.amount >= 0 && m.debit >= 0 && m.credit >= 0) m.amount = -1;
  if (headerRow < 0) m = guessWithoutHeader(table, m);
  const body = table.slice(headerRow + 1, headerRow + 60);
  if (m.date >= 0) m.dateFormat = detectDateFormat(body.map((r) => r[m.date]));
  const amountCols = [m.amount, m.debit, m.credit, m.balance, m.usdAmount].filter((c) => c >= 0);
  m.decimal = detectDecimal(body.flatMap((r) => amountCols.map((c) => r[c])));
  if (m.description < 0) {
    // La columna con más texto
    const used = new Set([m.date, m.amount, m.debit, m.credit, m.balance, m.reference, m.usdAmount]);
    const width = Math.max(0, ...body.map((r) => r.length));
    let best = -1, len = 0;
    for (let c = 0; c < width; c++) {
      if (used.has(c)) continue;
      const l = body.reduce((a, r) => a + (typeof r[c] === 'string' && !/^[\d\s.,$()-]+$/.test(r[c] as string) ? (r[c] as string).length : 0), 0);
      if (l > len) { len = l; best = c; }
    }
    m.description = best;
  }
  return m;
}

function guessWithoutHeader(table: Table, m: ColumnMapping): ColumnMapping {
  const body = table.slice(0, 40);
  const width = Math.max(0, ...body.map((r) => r.length));
  const score = (c: number, f: (x: Cell) => boolean) => body.filter((r) => f(r[c])).length;
  let date = -1, ds = 0;
  for (let c = 0; c < width; c++) {
    const s = score(c, (x) => parseDate(x, 'dmy') != null);
    if (s > ds) { ds = s; date = c; }
  }
  const nums: number[] = [];
  for (let c = 0; c < width; c++) if (c !== date && score(c, (x) => parseAmount(x, ',') != null || parseAmount(x, '.') != null) > body.length * 0.5) nums.push(c);
  return { ...m, date, amount: nums[0] ?? -1, balance: nums.length > 1 ? nums[nums.length - 1] : -1, usdAmount: -1 };
}

/** Convierte la tabla en movimientos. Ignora filas sin fecha o sin importe (títulos, totales). */
export function extractRows(table: Table, m: ColumnMapping): { rows: ParsedRow[]; skipped: number } {
  const rows: ParsedRow[] = [];
  let skipped = 0;
  for (let i = m.headerRow + 1; i < table.length; i++) {
    const r = table[i] ?? [];
    if (r.every((c) => c == null || c === '')) continue;
    const date = m.date >= 0 ? parseDate(r[m.date], m.dateFormat) : null;
    let amount: Cents | null = null;
    if (m.amount >= 0) amount = parseAmount(r[m.amount], m.decimal);
    else {
      const d = m.debit >= 0 ? parseAmount(r[m.debit], m.decimal) : null;
      const c = m.credit >= 0 ? parseAmount(r[m.credit], m.decimal) : null;
      if (d != null || c != null) amount = (c ? Math.abs(c) : 0) - (d ? Math.abs(d) : 0);
    }
    let currency: 'ARS' | 'USD' = 'ARS';
    if ((amount == null || amount === 0) && m.usdAmount >= 0) {
      const u = parseAmount(r[m.usdAmount], m.decimal);
      if (u) {
        amount = u;
        currency = 'USD';
      }
    }
    if (!date || amount == null || amount === 0) {
      skipped++;
      continue;
    }
    if (m.invert) amount = -amount;
    rows.push({
      line: i + 1,
      date,
      description: m.description >= 0 ? cellText(r[m.description]) : '',
      reference: m.reference >= 0 ? cellText(r[m.reference]) : '',
      amount,
      currency,
      balance: m.balance >= 0 ? parseAmount(r[m.balance], m.decimal) : null,
    });
  }
  return { rows, skipped };
}

/* ───────── Cuotas ───────── */

/** "C.02/06", "CUOTA 2/6", "02 DE 06" → { n: 2, of: 6 } (solo planes de 2 o más cuotas). */
export function installmentOf(desc: string): { n: number; of: number } | null {
  const d = normalizeDesc(desc.replace(/(\d)\s*\/\s*(\d)/g, '$1 DE $2'));
  const m = d.match(/\b(C|CUOTA|CTA|CUO)?\s*0?(\d{1,2}) DE 0?(\d{1,2})\b/);
  if (!m) return null;
  const n = +m[2], of = +m[3];
  // Sin "C." / "CUOTA", más de 24 suele ser mes/año ("MELI 11/26"), no cuotas.
  if (!m[1] && of > 24) return null;
  return of >= 2 && n >= 1 && n <= of && of <= 48 ? { n, of } : null;
}

/* ───────── Duplicados ───────── */

/** Huella estable de un movimiento importado. `n` distingue filas idénticas del mismo día. */
export function fingerprint(r: Pick<ParsedRow, 'date' | 'amount' | 'description'>, n: number): string {
  const d = normalizeDesc(r.description).replace(/\s/g, '').slice(0, 24);
  let h = 0;
  for (const ch of `${r.date}|${r.amount}|${d}`) h = (Math.imul(31, h) + ch.charCodeAt(0)) | 0;
  return `${r.date}:${r.amount}:${(h >>> 0).toString(36)}:${n}`;
}

export function withFingerprints<T extends Pick<ParsedRow, 'date' | 'amount' | 'description'>>(rows: T[]): Array<T & { fp: string }> {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = fingerprint(r, 0).replace(/:0$/, '');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...r, fp: `${base}:${n}` };
  });
}

/** Saldo final según el banco: el de la fila más reciente (respetando el orden del archivo). */
export function closingBalance(rows: ParsedRow[]): { date: ISODate; balance: Cents } | null {
  const withB = rows.filter((r) => r.balance != null);
  if (!withB.length) return null;
  const max = withB.reduce((a, r) => (r.date > a ? r.date : a), withB[0].date);
  const same = withB.filter((r) => r.date === max);
  // El último movimiento del día es el que no fue "saldo anterior" de ningún otro (saldo − importe).
  const last = same.filter((x) => !same.some((y) => y !== x && Math.abs(y.balance! - y.amount - x.balance!) <= 1));
  if (last.length === 1) return { date: last[0].date, balance: last[0].balance! };
  // Si no se puede saber así: si el archivo va de más nuevo a más viejo, el primero del día es el último.
  const desc = withB.length > 1 && withB[0].date > withB[withB.length - 1].date;
  const r = desc ? same[0] : same[same.length - 1];
  return { date: r.date, balance: r.balance! };
}

/* ───────── Categorías ───────── */

/** Palabras clave → nombre de categoría (de las sugeridas). Datos: se amplían sin tocar lógica. */
export const KEYWORD_CATEGORIES: Array<{ re: RegExp; expense?: string; income?: string }> = [
  { re: /\b(REMUNERACION DE SALDO|REMUNERACION SALDO|INTERESES PAGADOS|RENDIMIENTOS?)\b/, income: 'Intereses' },
  { re: /\b(HABERES|SUELDOS?|ACRED.*HAB|REMUNERACION|NOMINA)\b/, income: 'Mi sueldo' },
  { re: /\bAGUINALDO|\bSAC\b/, income: 'Aguinaldo' },
  { re: /\b(CARREFOUR|COTO|VEA|DIA|JUMBO|DISCO|CHANGOMAS|ATOMO|SUPERMERCADO|SUPER|MAXICONSUMO|VITAL|MAKRO|HIPERMERCADO|AUTOSERVICIO)\b/, expense: 'Supermercado' },
  { re: /\b(PEDIDOSYA|PEDIDOS YA|RAPPI|MCDONALDS|BURGER)\b/, expense: 'Delivery' },
  { re: /\b(VERDULERIA|CARNICERIA|FRUTERIA|GRANJA|POLLERIA)\b/, expense: 'Verdulería y carnicería' },
  { re: /\b(YPF|SHELL|AXION|PUMA|COMBUSTIBLE|ESTACION SERVICIO|GNC)\b/, expense: 'Combustible' },
  { re: /\b(PEAJE|ESTACIONAMIENTO|PARKING|AUSOL|AUBASA)\b/, expense: 'Estacionamiento y peajes' },
  { re: /\bEDEMSA\b/, expense: 'Edemsa' },
  { re: /\bECOGAS\b/, expense: 'Ecogas' },
  { re: /\b(AYSAM|AGUA)\b/, expense: 'Agua' },
  { re: /\b(FIBERTEL|TELECENTRO|ARLINK|STARLINK|INTERNET|PERSONAL FLOW|FLOW)\b/, expense: 'Internet' },
  { re: /\b(MOVISTAR|CLARO|PERSONAL|TUENTI)\b/, expense: 'Celular' },
  { re: /\b(NETFLIX|SPOTIFY|DISNEY|HBO|MAX|YOUTUBE|PRIME VIDEO|AMAZON PRIME|ICLOUD|APPLE COM|GOOGLE|PARAMOUNT|STAR PLUS|CRUNCHYROLL|CHATGPT|OPENAI|CLAUDE|ANTHROPIC)\b/, expense: 'Suscripciones' },
  { re: /\b(FARMACIA|FARMACITY|FARMACIAS)\b/, expense: 'Farmacia' },
  { re: /\b(OSDE|SWISS MEDICAL|GALENO|MEDIFE|OMINT|SANCOR SALUD|PREPAGA|OBRA SOCIAL|OSEP)\b/, expense: 'Prepaga / obra social' },
  { re: /\b(UBER|CABIFY|DIDI|SUBE|RED BUS)\b/, expense: 'Transporte' },
  { re: /\b(ATM|RENTAS|ADMINISTRACION TRIBUTARIA)\b/, expense: 'ATM automotor' },
  { re: /\b(SEGURO|SEGUROS|LA SEGUNDA|SANCOR|FEDERACION PATRONAL|RIVADAVIA|MAPFRE|ZURICH)\b/, expense: 'Seguros' },
  { re: /\b(ALQUILER|INMOBILIARIA)\b/, expense: 'Alquiler' },
  { re: /\b(UNIVERSIDAD|FACULTAD|MATRICULA|CUOTA ACADEMICA)\b/, expense: 'Facultad' },
  { re: /\b(LEY 25413|25 413|IMP DEB|IMP CRED|IMPUESTO DEB|IMPUESTO CRED|IIBB|INGRESOS BRUTOS|PERCEPCION|PERCEP|SELLOS|IVA|RG 5617|RG 4815|IMPUESTO PAIS)\b/, expense: 'Impuestos bancarios' },
  { re: /\b(COMISION|COM MANT|MANTENIMIENTO CUENTA|MANT CTA|SERVICIO DE CUENTA|PAQUETE)\b/, expense: 'Comisiones bancarias' },
  { re: /\b(INTERES|INTERESES|RENDIMIENTO|REND)\b/, expense: 'Intereses', income: 'Intereses' },
  { re: /\b(REINTEGRO|DEVOLUCION|CASHBACK|BONIFICACION)\b/, income: 'Reintegros' },
];

export interface CatRef {
  id: string;
  name: string;
  kind: 'expense' | 'income';
}

export interface HistoryItem {
  description: string;
  categoryId: string;
  kind: 'expense' | 'income';
}

export type Suggestion = { categoryId: string; source: 'regla' | 'historial' | 'palabra clave' } | null;

/** Regla automática mínima que entiende el sugeridor (ver core/categorize). */
export type SuggestRule = (description: string, kind: 'expense' | 'income', accountId: string | null) => string | null;

/** Sugeridor de categorías: aprende de tus movimientos y, si no hay historial, usa palabras clave. */
export function makeSuggester(history: HistoryItem[], categories: CatRef[], rule?: SuggestRule) {
  const exact = new Map<string, Map<string, number>>();
  const byKey = new Map<string, Map<string, number>>();
  const add = (m: Map<string, Map<string, number>>, k: string, cat: string) => {
    if (!k) return;
    const x = m.get(k) ?? new Map();
    x.set(cat, (x.get(cat) ?? 0) + 1);
    m.set(k, x);
  };
  for (const h of history) {
    add(exact, `${h.kind}|${normalizeDesc(h.description)}`, h.categoryId);
    add(byKey, `${h.kind}|${descKey(h.description)}`, h.categoryId);
  }
  const top = (x?: Map<string, number>) => (x ? [...x.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined);
  const byName = (name: string, kind: 'expense' | 'income') => categories.find((c) => c.kind === kind && strip(c.name).toUpperCase() === strip(name).toUpperCase());
  return (description: string, kind: 'expense' | 'income', accountId: string | null = null): Suggestion => {
    const r = rule?.(description, kind, accountId);
    if (r && categories.some((c) => c.id === r)) return { categoryId: r, source: 'regla' };
    const h = top(exact.get(`${kind}|${normalizeDesc(description)}`)) ?? top(byKey.get(`${kind}|${descKey(description)}`));
    if (h && categories.some((c) => c.id === h)) return { categoryId: h, source: 'historial' };
    const d = normalizeDesc(description);
    for (const k of KEYWORD_CATEGORIES) {
      const name = kind === 'expense' ? k.expense : k.income;
      if (name && k.re.test(d)) {
        const c = byName(name, kind);
        if (c) return { categoryId: c.id, source: 'palabra clave' };
      }
    }
    return null;
  };
}
