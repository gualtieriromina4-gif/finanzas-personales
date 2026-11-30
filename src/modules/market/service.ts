/**
 * Datos de mercado automáticos. Fuentes públicas, sin clave y sin enviar datos personales:
 *  - DolarAPI (dolarapi.com): cotizaciones del dólar.
 *  - ArgentinaDatos (api.argentinadatos.com): inflación INDEC, tasas de plazo fijo (BCRA), FCI money market.
 * Si una fuente falla, se conserva el último dato guardado y se informa el error.
 * Nuevas fuentes = nuevos `MarketSource` en SOURCES, sin tocar el resto.
 */
import { getDB } from '../../data/db';
import { getSettings, setSetting } from '../../data/settings';
import { emit } from '../../core/events';
import { nowISO, today, toISODate, diffDays, type ISODate } from '../../core/dates';
import { ratesRepo } from '../fx/service';
import type { ExchangeRate, RateType } from '../fx/model';

export interface MarketRecord<T = unknown> {
  id: string;
  value: T;
  /** Fecha del dato según la fuente. */
  date: ISODate;
  source: string;
  fetchedAt: string;
  error?: string | null;
}

export interface InflationData {
  series: Array<{ month: string; value: number }>; // % mensual
  last: number;
  lastMonth: string;
  avg3: number;
  yearly: number; // interanual compuesta
}

export interface FixedTermRate {
  bank: string;
  tnaClients: number; // %
  tnaNonClients: number; // %
}

export interface MoneyMarketData {
  fund: string;
  tna: number; // % anualizada a partir de la variación de cuotaparte
  from: ISODate;
  to: ISODate;
}

const TIMEOUT = 12_000;

async function getJSON<T>(url: string): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

export async function getMarket<T>(id: string): Promise<MarketRecord<T> | undefined> {
  return (await getDB().table('marketData').get(id)) as MarketRecord<T> | undefined;
}

async function putMarket<T>(rec: MarketRecord<T>): Promise<void> {
  await getDB().table('marketData').put(rec);
}

async function markError(id: string, source: string, err: unknown) {
  const prev = await getMarket(id);
  const msg = err instanceof Error ? (err.name === 'AbortError' ? 'Tiempo de espera agotado' : err.message) : String(err);
  await putMarket({ id, value: prev?.value ?? null, date: prev?.date ?? '', source, fetchedAt: prev?.fetchedAt ?? '', error: msg });
}

interface MarketSource {
  id: string;
  label: string;
  source: string;
  run: () => Promise<void>;
}

/* ───────── Dólar ───────── */
const CASA_TO_TYPE: Record<string, RateType> = { oficial: 'oficial', bolsa: 'mep', blue: 'blue', tarjeta: 'tarjeta' };

async function fetchDollars() {
  const data = await getJSON<Array<{ casa: string; venta: number | null; fechaActualizacion: string }>>('https://dolarapi.com/v1/dolares');
  const existing = (await ratesRepo.list()) as ExchangeRate[];
  let date = today();
  for (const d of data) {
    const type = CASA_TO_TYPE[d.casa];
    if (!type || !d.venta) continue;
    date = toISODate(new Date(d.fechaActualizacion));
    const rate = Math.round(d.venta * 100);
    const same = existing.find((r) => r.currency === 'USD' && r.type === type && r.date === date);
    if (same) {
      if (same.rate !== rate) await ratesRepo.update(same.id, { rate, notes: 'DolarAPI (automático)' });
    } else await ratesRepo.create({ date, currency: 'USD', type, rate, notes: 'DolarAPI (automático)' });
  }
  await putMarket({ id: 'dollar', value: data, date, source: 'DolarAPI', fetchedAt: nowISO(), error: null });
}

/* ───────── Inflación ───────── */
async function fetchInflation() {
  const data = await getJSON<Array<{ fecha: string; valor: number }>>('https://api.argentinadatos.com/v1/finanzas/indices/inflacion');
  const series = data.slice(-24).map((d) => ({ month: d.fecha.slice(0, 7), value: d.valor }));
  if (!series.length) throw new Error('Sin datos');
  const last3 = series.slice(-3);
  const last12 = series.slice(-12);
  const value: InflationData = {
    series,
    last: series.at(-1)!.value,
    lastMonth: series.at(-1)!.month,
    avg3: Math.round((last3.reduce((a, x) => a + x.value, 0) / last3.length) * 100) / 100,
    yearly: Math.round((last12.reduce((a, x) => a * (1 + x.value / 100), 1) - 1) * 1000) / 10,
  };
  await putMarket({ id: 'inflation', value, date: data.at(-1)!.fecha, source: 'ArgentinaDatos (INDEC)', fetchedAt: nowISO(), error: null });
  const s = getSettings();
  if (s.inflationMode === 'auto' && value.avg3 > 0 && value.avg3 !== s.assumedMonthlyInflation) await setSetting('assumedMonthlyInflation', value.avg3);
}

/* ───────── Plazo fijo ───────── */
async function fetchFixedTerm() {
  const data = await getJSON<Array<{ entidad: string; tnaClientes: number | null; tnaNoClientes: number | null }>>('https://api.argentinadatos.com/v1/finanzas/tasas/plazoFijo');
  const value: FixedTermRate[] = data
    .map((d) => ({ bank: d.entidad, tnaClients: Math.round((d.tnaClientes ?? 0) * 10000) / 100, tnaNonClients: Math.round((d.tnaNoClientes ?? 0) * 10000) / 100 }))
    .filter((d) => d.tnaClients > 0 || d.tnaNonClients > 0)
    .sort((a, b) => Math.max(b.tnaClients, b.tnaNonClients) - Math.max(a.tnaClients, a.tnaNonClients));
  await putMarket({ id: 'fixedTerm', value, date: today(), source: 'ArgentinaDatos (BCRA)', fetchedAt: nowISO(), error: null });
}

/* ───────── FCI money market (ej. Mercado Pago = "Mercado Fondo") ───────── */
const MM_FUNDS = ['Mercado Fondo - Clase A'];

async function fetchMoneyMarket() {
  type Row = { fondo: string; fecha: string; vcp: number };
  const [last, prev] = await Promise.all([
    getJSON<Row[]>('https://api.argentinadatos.com/v1/finanzas/fci/mercadoDinero/ultimo'),
    getJSON<Row[]>('https://api.argentinadatos.com/v1/finanzas/fci/mercadoDinero/penultimo'),
  ]);
  const value: MoneyMarketData[] = [];
  for (const name of MM_FUNDS) {
    const a = prev.find((r) => r.fondo === name);
    const b = last.find((r) => r.fondo === name);
    if (!a || !b || !a.vcp || !b.vcp) continue;
    const days = Math.max(1, diffDays(a.fecha.slice(0, 10), b.fecha.slice(0, 10)));
    value.push({ fund: name, tna: Math.round(((b.vcp / a.vcp - 1) * 365 * 10000) / days) / 100, from: a.fecha.slice(0, 10), to: b.fecha.slice(0, 10) });
  }
  if (!value.length) throw new Error('No se encontró el fondo');
  await putMarket({ id: 'moneyMarket', value, date: value[0].to, source: 'ArgentinaDatos (CAFCI)', fetchedAt: nowISO(), error: null });
}

export const SOURCES: MarketSource[] = [
  { id: 'dollar', label: 'Dólar', source: 'DolarAPI', run: fetchDollars },
  { id: 'inflation', label: 'Inflación', source: 'ArgentinaDatos (INDEC)', run: fetchInflation },
  { id: 'fixedTerm', label: 'Tasas de plazo fijo', source: 'ArgentinaDatos (BCRA)', run: fetchFixedTerm },
  { id: 'moneyMarket', label: 'FCI money market', source: 'ArgentinaDatos (CAFCI)', run: fetchMoneyMarket },
];

let running: Promise<{ ok: number; failed: string[] }> | null = null;

/** Actualiza todas las fuentes (en paralelo). Nunca lanza: los errores quedan registrados. */
export function refreshMarket(): Promise<{ ok: number; failed: string[] }> {
  if (running) return running;
  running = (async () => {
    const res = await Promise.allSettled(SOURCES.map((s) => s.run()));
    const failed: string[] = [];
    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      if (r.status === 'rejected') {
        failed.push(SOURCES[i].label);
        await markError(SOURCES[i].id, SOURCES[i].source, r.reason);
      }
    }
    emit('data:changed', { table: 'marketData' });
    return { ok: res.length - failed.length, failed };
  })().finally(() => (running = null));
  return running;
}

/** Actualiza si está activado y el último dato tiene más de 6 horas. */
export async function refreshIfStale(): Promise<void> {
  if (!getSettings().marketAuto || typeof fetch === 'undefined') return;
  const d = await getMarket('dollar');
  const age = d?.fetchedAt ? Date.now() - new Date(d.fetchedAt).getTime() : Infinity;
  if (age > 6 * 3600_000 || d?.error) await refreshMarket();
}

export interface MarketSnapshot {
  inflation: MarketRecord<InflationData> | undefined;
  fixedTerm: MarketRecord<FixedTermRate[]> | undefined;
  moneyMarket: MarketRecord<MoneyMarketData[]> | undefined;
  dollar: MarketRecord<unknown> | undefined;
}

export async function marketSnapshot(): Promise<MarketSnapshot> {
  const [inflation, fixedTerm, moneyMarket, dollar] = await Promise.all([
    getMarket<InflationData>('inflation'), getMarket<FixedTermRate[]>('fixedTerm'), getMarket<MoneyMarketData[]>('moneyMarket'), getMarket('dollar'),
  ]);
  return { inflation, fixedTerm, moneyMarket, dollar };
}

/** Bancos grandes para la tasa de referencia por defecto. */
export const BIG_BANKS = ['NACION', 'GALICIA', 'SANTANDER', 'BBVA', 'MACRO', 'PROVINCIA DE BUENOS AIRES', 'ICBC', 'CREDICOOP', 'SUPERVIELLE', 'CIUDAD'];

/** TNA de plazo fijo de referencia: banco elegido, o el mejor de los bancos grandes. */
export function referenceFixedTerm(rates: FixedTermRate[] | undefined, bank: string): FixedTermRate | null {
  if (!rates?.length) return null;
  if (bank) {
    const b = rates.find((r) => r.bank === bank);
    if (b) return b;
  }
  const big = rates.filter((r) => BIG_BANKS.some((k) => r.bank.toUpperCase().includes(k)));
  return (big.length ? big : rates).slice().sort((a, b) => b.tnaClients - a.tnaClients)[0] ?? null;
}
