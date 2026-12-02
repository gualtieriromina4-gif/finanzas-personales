/**
 * Del texto de un PDF (fragmentos con posición) a una tabla, para reusar el asistente de importación.
 * Pensado para resúmenes de banco y de tarjeta: cada movimiento es un renglón que empieza con fecha
 * y termina con uno o más importes. Las columnas de importe se reconocen por el encabezado
 * (Pesos / Dólares / Débito / Crédito / Saldo) según su posición horizontal.
 */
import type { Table } from './importing';
import { normalizeDesc } from './importing';
import { today } from './dates';

export interface TextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  page: number;
}

interface Tok {
  s: string;
  x0: number;
  x1: number;
}
interface Line {
  page: number;
  y: number;
  toks: Tok[];
  text: string;
}

const DATE_RE = /^(\d{1,2}[-/.](\d{1,2}|[A-Za-zÁÉÍÓÚáéíóú]{3,10})[-/.]\d{2,4}|\d{4}-\d{2}-\d{2})$/;
const DATE_SPLIT_RE = /^(\d{1,2})\s+([A-Za-z]{3,10})\.?\s+(\d{2,4})\b/; // "05 Nov 26"
const AMOUNT_RE = /^[-(]?\$?\s?-?\d{1,3}(\.\d{3})*,\d{2}\)?-?$|^[-(]?\$?\s?-?\d+,\d{2}\)?-?$/;

/** Separa cada fragmento en palabras con su posición aproximada. */
function tokens(items: TextItem[]): Tok[] {
  const out: Tok[] = [];
  for (const it of items) {
    const parts = it.str.split(/(\s+)/);
    const total = it.str.length || 1;
    let pos = 0;
    for (const p of parts) {
      if (p.trim()) out.push({ s: p, x0: it.x + (it.w * pos) / total, x1: it.x + (it.w * (pos + p.length)) / total });
      pos += p.length;
    }
  }
  return out.sort((a, b) => a.x0 - b.x0);
}

export function groupLines(items: TextItem[], tol = 2.5): Line[] {
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const lines: Array<{ page: number; y: number; items: TextItem[] }> = [];
  for (const it of sorted) {
    const l = lines[lines.length - 1];
    if (l && l.page === it.page && Math.abs(l.y - it.y) <= tol) l.items.push(it);
    else lines.push({ page: it.page, y: it.y, items: [it] });
  }
  return lines.map((l) => {
    const toks = tokens(l.items);
    return { page: l.page, y: l.y, toks, text: toks.map((t) => t.s).join(' ') };
  });
}

type Col = 'pesos' | 'usd' | 'debit' | 'credit' | 'balance';
const HEAD: Array<[Col, RegExp]> = [
  ['usd', /^(U\$S|USD|US\$|DOLARES|DÓLARES|U\$D)$/i],
  ['pesos', /^(\$|PESOS|IMPORTE|MONTO)$/i],
  ['debit', /^(DEBITOS?|DÉBITOS?|DEBE)$/i],
  ['credit', /^(CREDITOS?|CRÉDITOS?|HABER)$/i],
  ['balance', /^SALDO$/i],
];

function findHeader(lines: Line[]): { cols: Map<Col, number>; line: Line } | null {
  for (const l of lines) {
    const n = normalizeDesc(l.text);
    if (!/\bFECHA\b/.test(n)) continue;
    const cols = new Map<Col, number>();
    // El encabezado de movimientos tiene una columna de descripción (no confundir con "FECHA VTO / SALDO $ / PAGO MIN.")
    if (!/\b(DETALLE|DESCRIPCION|CONCEPTO|REFERENCIA|COMPROBANTE|MOVIMIENTO|MOVIMIENTOS|TRANSACCION)\b/.test(n)) continue;
    for (const t of l.toks) for (const [c, re] of HEAD) if (re.test(t.s.replace(/[.:]$/, '')) && !cols.has(c)) cols.set(c, t.x1);
    if (cols.size) return { cols, line: l };
  }
  return null;
}

function dateAt(l: Line): { date: string; used: number } | null {
  const t = l.toks;
  if (!t.length) return null;
  if (DATE_RE.test(t[0].s)) return { date: t[0].s, used: 1 };
  const three = t.slice(0, 3).map((x) => x.s).join(' ');
  const m = three.match(DATE_SPLIT_RE);
  if (m) return { date: `${m[1]} ${m[2]} ${m[3]}`, used: 3 };
  return null;
}

/** Arma una tabla Fecha | Descripción | importes… con los renglones que parecen movimientos. */
export interface StatementTotals {
  /** Saldo del resumen informado por el banco ("SALDO ACTUAL", "TOTAL A PAGAR"), como texto. */
  pesos: string | null;
  usd: string | null;
  /** Fechas del resumen (texto tal como figuran): cierre y vencimiento actuales y próximos. */
  dates?: { closing: string; due: string; nextClosing?: string; nextDue?: string } | null;
}

const MONTHS = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Renglón que es solo una fecha, como en las capturas de la app del banco: "Hoy", "Ayer",
 * "28 de noviembre", "Viernes 28 nov", "28/11". Devuelve dd/mm/aaaa o null.
 */
export function headerDate(text: string, ref: string): string | null {
  const n = normalizeDesc(text).replace(/^(LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO|DOMINGO)\s+/, '');
  const [ry, rm, rd] = ref.split('-').map(Number);
  const fmt = (d: Date) => `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  if (n === 'HOY') return fmt(new Date(Date.UTC(ry, rm - 1, rd)));
  if (n === 'AYER') return fmt(new Date(Date.UTC(ry, rm - 1, rd - 1)));
  let m = n.match(/^(\d{1,2}) (?:DE )?([A-Z]{3,10})(?: (?:DE )?(\d{4}))?$/);
  let day: number, mon: number, year: number | null;
  if (m) {
    const k = MONTHS.indexOf(m[2].slice(0, 3).replace('SET', 'SEP'));
    if (k < 0) return null;
    day = +m[1]; mon = k + 1; year = m[3] ? +m[3] : null;
  } else {
    m = text.trim().match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
    if (!m) return null;
    day = +m[1]; mon = +m[2]; year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
  }
  if (day < 1 || day > 31 || mon < 1 || mon > 12) return null;
  // Sin año: el más reciente que no sea futuro.
  const y = year ?? (mon > rm || (mon === rm && day > rd) ? ry - 1 : ry);
  return `${pad2(day)}/${pad2(mon)}/${y}`;
}

const NO_DEC = /^\d{1,3}(\.\d{3})+$|^\d{1,6}$/;

/**
 * Importes al final del renglón. Une el signo y el "$" sueltos ("-$ 1.500,00", "− $ 1.500") y acepta
 * importes sin centavos cuando vienen después de un "$" (capturas de apps).
 */
function trailingAmounts(rest: Tok[]): Tok[] {
  const out: Tok[] = [];
  const isSign = (t?: Tok) => !!t && /^([-−–+]|[-−–+]?\$)$/.test(t.s);
  while (rest.length) {
    const last = rest[rest.length - 1];
    // "=417.631,66": en fotos el signo menos a veces se lee como "=" o "~"
    const m = last.s.replace(/^[=~](?=\$?\d)/, '-').match(/^([-−–+]?)(\$?)([-−–]?)(.+)$/)!;
    const body = m[4];
    let neg = /[-−–]/.test(m[1] + m[3]);
    let dollar = !!m[2];
    // Signo y "$" sueltos antes del número (hasta dos fragmentos: "−" "$")
    let k = rest.length - 2;
    while (k >= rest.length - 3 && isSign(rest[k])) {
      if (/[-−–]/.test(rest[k].s)) neg = true;
      if (rest[k].s.includes('$')) dollar = true;
      k--;
    }
    const ok = AMOUNT_RE.test(body) || (dollar && NO_DEC.test(body));
    if (!ok) break;
    const first = rest[k + 1];
    rest.splice(k + 1);
    out.unshift({ s: (neg ? '-' : '') + body, x0: first.x0, x1: last.x1 });
  }
  return out;
}

export function pdfLinesToTable(items: TextItem[], opts: { today?: string } = {}): { table: Table; lines: number; totals: StatementTotals | null } {
  const refDate = opts.today ?? today();
  const lines = groupLines(items);
  const found = findHeader(lines);
  const head = found?.cols ?? null;
  const headIdx = found ? lines.indexOf(found.line) : -1;
  const cols: Col[] = head ? [...head.keys()] : ['pesos', 'balance'];
  // Extractos bancarios (débito/crédito/saldo): la descripción sigue en los renglones de abajo.
  const bankLike = !!head && (head.has('debit') || head.has('credit') || head.has('balance'));
  let lastRow: unknown[] | null = null;
  let lastY = 0;
  let extraLines = 0;
  const rows: Table = [];
  let totals: StatementTotals | null = null;
  let dates: StatementTotals['dates'] = null;
  let pendingTotal = false;
  let current: string | null = null; // fecha de encabezado (capturas: "Hoy", "28 de noviembre")
  const headed: Table = [];
  for (const [li, l] of lines.entries()) {
    // Renglón con solo fechas (encabezado del resumen de tarjeta). Galicia/Visa/Master:
    // cierre anterior, vto. anterior, cierre actual, vto. actual, próximo cierre, próximo vto.
    if (!dates && l.toks.length >= 4 && l.toks.length <= 6 && l.toks.every((t) => DATE_RE.test(t.s))) {
      const t = l.toks.map((x) => x.s);
      dates = t.length === 6 ? { closing: t[2], due: t[3], nextClosing: t[4], nextDue: t[5] } : { closing: t[0], due: t[1], nextClosing: t[2], nextDue: t[3] };
      continue;
    }
    const d = dateAt(l);
    const hd = !d || l.toks.length <= 4 ? headerDate(l.text, refDate) : null;
    if (hd) {
      current = hd;
      continue;
    }
    if (!d) {
      const nt = normalizeDesc(l.text);
      // "Saldo disponible" con el importe en el renglón de abajo (capturas de apps)
      if (!totals && pendingTotal) {
        pendingTotal = false;
        const am = trailingAmounts([...l.toks]);
        if (am.length && am.length === l.toks.length - (l.toks.length - am.length) && l.toks.length <= 3) {
          totals = { pesos: am[am.length - 1].s, usd: null };
          continue;
        }
      }
      if (!totals && /\b(SALDO ACTUAL|TOTAL A PAGAR|SALDO A PAGAR|SALDO DEL RESUMEN|SALDO FINAL|SALDO DISPONIBLE|DINERO DISPONIBLE|SALDO EN CUENTA)\b/.test(nt)) {
        const am = trailingAmounts([...l.toks]).length ? trailingAmounts([...l.toks]) : l.toks.filter((t) => AMOUNT_RE.test(t.s));
        if (!am.length) pendingTotal = true;
        if (am.length) {
          const pick = (c: Col) => (head?.has(c) ? am.slice().sort((a, b) => Math.abs(a.x1 - head.get(c)!) - Math.abs(b.x1 - head.get(c)!))[0] : null);
          const p = head?.has('pesos') ? pick('pesos') : am[0];
          const u = head?.has('usd') ? pick('usd') : null;
          totals = { pesos: p && p !== u ? p.s : null, usd: u && u !== p ? u.s : null };
        }
        continue;
      }
      // Continuación de la descripción del movimiento anterior (extractos bancarios)
      if (bankLike && lastRow && l.page === (lastRow as unknown as { page?: number }).page && Math.abs(lastY - l.y) <= 13 && extraLines < 4 && !trailingAmounts([...l.toks]).length) {
        lastRow[2] = `${lastRow[2]} ${l.text}`.trim();
        lastY = l.y;
        extraLines++;
        continue;
      }
      lastRow = null;
      // Movimiento sin fecha propia debajo de una fecha de encabezado (capturas de apps)
      if (current) {
        const rest = [...l.toks];
        const am = trailingAmounts(rest);
        const desc = rest.map((t) => t.s).join(' ').trim();
        if (am.length && desc && !/\b(SALDO|TOTAL)\b/.test(nt)) headed.push([current, null, desc, am[0].s, am.length > 1 ? am[am.length - 1].s : null]);
      }
      continue;
    }
    if (headIdx >= 0 && li < headIdx) continue; // antes del encabezado de movimientos: datos del resumen
    const rest = l.toks.slice(d.used);
    // Importes al final del renglón
    const amounts = trailingAmounts(rest);
    if (!amounts.length) continue;
    // Número de comprobante al principio: va a su propia columna
    let ref = rest.length > 1 && /^\d{4,}$/.test(rest[0].s) ? rest.shift()!.s : '';
    // …o al final, antes de los importes (resúmenes de tarjeta: "COMPROBANTE" a la derecha de la descripción)
    if (!ref && rest.length > 1 && /^\d{5,}\*?$/.test(rest[rest.length - 1].s)) ref = rest.pop()!.s.replace('*', '');
    const desc = rest.map((t) => t.s).join(' ');
    const cells = new Map<Col, string>();
    if (head) {
      for (const a of amounts) {
        let best: Col | null = null;
        let dist = Infinity;
        for (const [c, x] of head) {
          const dd = Math.abs(a.x1 - x);
          if (dd < dist && !cells.has(c)) {
            dist = dd;
            best = c;
          }
        }
        if (best) cells.set(best, a.s);
      }
    } else {
      cells.set('pesos', amounts[0].s);
      if (amounts.length > 1) cells.set('balance', amounts[amounts.length - 1].s);
    }
    const row = [d.date, ref || null, desc, ...cols.map((c) => cells.get(c) ?? null)];
    rows.push(row);
    lastRow = Object.assign(row, { page: l.page }) as unknown[];
    lastY = l.y;
    extraLines = 0;
  }
  const label: Record<Col, string> = { pesos: 'Importe', usd: 'Importe USD', debit: 'Débito', credit: 'Crédito', balance: 'Saldo' };
  if (dates) totals = { pesos: totals?.pesos ?? null, usd: totals?.usd ?? null, dates };
  // Captura de app (sin renglones con fecha propia): Fecha | Descripción | Importe | Saldo
  if (rows.length < 2 && headed.length > rows.length) {
    const withBal = headed.some((r) => r[4] != null);
    const t: Table = [['Fecha', 'Comprobante', 'Descripción', 'Importe', ...(withBal ? ['Saldo'] : [])], ...headed.map((r) => (withBal ? r : r.slice(0, 4)))];
    return { table: t, lines: lines.length, totals };
  }
  return { table: [['Fecha', 'Comprobante', 'Descripción', ...cols.map((c) => label[c])], ...rows], lines: lines.length, totals };
}
