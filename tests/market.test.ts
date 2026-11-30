import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings, getSettings } from '../src/data/settings';
import { refreshMarket, marketSnapshot, referenceFixedTerm } from '../src/modules/market/service';
import { rateOn } from '../src/modules/fx/service';

let n = 0;
beforeEach(async () => {
  const db = new FinanceDB(`mk-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
});

function mockFetch(fail: string[] = []) {
  vi.stubGlobal('fetch', async (url: string) => {
    if (fail.some((f) => url.includes(f))) return { ok: false, status: 500, json: async () => ({}) };
    let body: unknown = [];
    if (url.includes('dolarapi')) body = [
      { casa: 'oficial', venta: 1625, fechaActualizacion: '2026-11-27T18:55:00.000Z' },
      { casa: 'bolsa', venta: 1661.9, fechaActualizacion: '2026-11-29T11:57:00.000Z' },
      { casa: 'blue', venta: 1650, fechaActualizacion: '2026-11-29T11:57:00.000Z' },
    ];
    else if (url.includes('inflacion')) body = [{ fecha: '2026-08-31', valor: 1.7 }, { fecha: '2026-09-30', valor: 1.9 }, { fecha: '2026-10-31', valor: 2.2 }];
    else if (url.includes('plazoFijo')) body = [
      { entidad: 'BANCO DE LA NACION ARGENTINA', tnaClientes: 0.1925, tnaNoClientes: 0 },
      { entidad: 'BANCO DE GALICIA Y BUENOS AIRES S.A.', tnaClientes: 0.1825, tnaNoClientes: 0 },
      { entidad: 'BANCO CHICO', tnaClientes: 0.25, tnaNoClientes: 0.25 },
    ];
    else if (url.includes('mercadoDinero/ultimo')) body = [{ fondo: 'Mercado Fondo - Clase A', fecha: '2026-11-27', vcp: 101.5 }];
    else if (url.includes('mercadoDinero/penultimo')) body = [{ fondo: 'Mercado Fondo - Clase A', fecha: '2026-11-26', vcp: 101.44 }];
    return { ok: true, status: 200, json: async () => body };
  });
}

describe('datos de mercado', () => {
  it('trae dólar, inflación, tasas y money market', async () => {
    mockFetch();
    const r = await refreshMarket();
    expect(r.failed).toEqual([]);
    expect((await rateOn('USD', '2026-11-29', 'mep'))!.rate).toBe(166_190);
    const m = await marketSnapshot();
    expect(m.inflation!.value.avg3).toBe(1.93);
    expect(getSettings().assumedMonthlyInflation).toBe(1.93);
    expect(m.fixedTerm!.value[0].tnaClients).toBe(25);
    expect(referenceFixedTerm(m.fixedTerm!.value, '')!.bank).toContain('NACION');
    expect(m.moneyMarket!.value[0].tna).toBeCloseTo(21.6, 0);
  });
  it('si una fuente falla, conserva lo anterior y registra el error', async () => {
    mockFetch();
    await refreshMarket();
    mockFetch(['plazoFijo']);
    const r = await refreshMarket();
    expect(r.failed).toEqual(['Tasas de plazo fijo']);
    const m = await marketSnapshot();
    expect(m.fixedTerm!.error).toBeTruthy();
    expect(m.fixedTerm!.value.length).toBe(3);
  });
});
