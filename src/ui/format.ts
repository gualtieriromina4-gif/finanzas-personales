import { html } from 'lit';
import { formatMoney, type Cents, type Currency } from '../core/money';

/** Importe formateado con estilo numérico. tone: color según signo. */
export function money(cents: Cents, currency: Currency = 'ARS', opts: { tone?: 'auto' | 'income' | 'none'; signed?: boolean; decimals?: 'auto' | 'always' | 'never' } = {}) {
  const { tone = 'none', signed = false, decimals = 'auto' } = opts;
  const cls = tone === 'income' || (tone === 'auto' && cents > 0) ? 'pos' : tone === 'auto' && cents < 0 ? 'neg' : '';
  return html`<span class="num ${cls}">${formatMoney(cents, currency, { signed, decimals })}</span>`;
}

export function back(fallback: string): void {
  if (history.length > 1) history.back();
  else location.hash = '#' + fallback;
}
