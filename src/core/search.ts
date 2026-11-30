/**
 * Búsqueda (lógica pura): texto sin tildes ni mayúsculas, todas las palabras deben aparecer,
 * y números que se interpretan como importes ("25000", "25.000", "$ 25.000,50").
 */
import type { Cents } from './money';

export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export interface ParsedQuery {
  words: string[];
  /** Importe buscado (centavos), si la consulta parece un número. */
  amount: Cents | null;
  /** El número tal como se escribió (también puede ser parte de un texto, ej. "ley 25413"). */
  amountText: string | null;
  raw: string;
}

export function parseQuery(q: string): ParsedQuery {
  const raw = q.trim();
  const tokens = fold(raw).split(/\s+/).filter(Boolean);
  let amount: Cents | null = null;
  let amountText: string | null = null;
  const words: string[] = [];
  for (const t of tokens) {
    const n = t.replace(/^\$/, '');
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(n)) {
      const v = Math.round(parseFloat(n.replace(/\./g, '').replace(',', '.')) * 100);
      if (amount == null && v > 0) {
        amount = v;
        amountText = n;
        continue;
      }
    }
    if (t !== '$') words.push(t);
  }
  return { words, amount, amountText, raw };
}

/** Puntaje de coincidencia (0 = no coincide). */
export function matchScore(q: ParsedQuery, fields: Array<string | null | undefined>, amounts: Cents[] = []): number {
  if (!q.words.length && q.amount == null) return 0;
  const hay = fold(fields.filter(Boolean).join(' \u0001 '));
  let score = 0;
  for (const w of q.words) {
    const i = hay.indexOf(w);
    if (i < 0) return 0;
    score += i === 0 || /[\s\u0001(*.,/-]/.test(hay[i - 1]) ? 3 : 1; // comienzo de palabra vale más
  }
  if (q.amount != null) {
    const byAmount = amounts.some((a) => Math.abs(Math.abs(a) - q.amount!) <= Math.max(100, q.amount! * 0.005));
    const byText = !!q.amountText && hay.includes(q.amountText);
    if (!byAmount && !byText) return 0;
    score += byAmount ? 5 : 2;
  }
  return score;
}

/** Fragmentos para resaltar las palabras encontradas. */
export function highlight(text: string, words: string[]): Array<{ t: string; hit: boolean }> {
  if (!words.length || !text) return [{ t: text, hit: false }];
  const f = fold(text);
  const marks = new Array(text.length).fill(false);
  for (const w of words) {
    let i = f.indexOf(w);
    while (i >= 0) {
      for (let k = i; k < i + w.length; k++) marks[k] = true;
      i = f.indexOf(w, i + w.length);
    }
  }
  const out: Array<{ t: string; hit: boolean }> = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === marks[i]) last.t += text[i];
    else out.push({ t: text[i], hit: marks[i] });
  }
  return out;
}
