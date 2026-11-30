import type { ReportData } from './service';
import { formatMonth } from '../../core/dates';

const money = (c: number) => Math.round(c) / 100;
const MONEY = '#,##0.00';
const head = (labels: string[]) => labels.map((value) => ({ value, fontWeight: 'bold' as const }));

/** Descarga el informe como Excel (.xlsx) con varias hojas. La librería se carga solo al exportar. */
export async function exportXlsx(d: ReportData): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const cat = (id: string) => d.categories.get(id);
  const parentName = (id: string) => {
    const c = cat(id);
    return c?.parentId ? cat(c.parentId)?.name ?? '' : c?.name ?? '';
  };
  const unit = d.real ? 'Pesos de hoy' : 'Pesos de cada mes';

  const resumen = [
    head(['Mes', 'Ingresos', 'Gastos', 'Resultado', 'Tasa de ahorro %']),
    ...d.rows.map((r) => [formatMonth(r.month), { value: money(r.income), format: MONEY }, { value: money(r.expense), format: MONEY }, { value: money(r.net), format: MONEY }, r.savingsRate == null ? null : Math.round(r.savingsRate * 10) / 10]),
    [{ value: 'Total', fontWeight: 'bold' as const }, { value: money(d.total.income), format: MONEY }, { value: money(d.total.expense), format: MONEY }, { value: money(d.total.net), format: MONEY }, d.total.savingsRate == null ? null : Math.round(d.total.savingsRate * 10) / 10],
    [],
    [d.inflationNote || unit],
  ];

  const ids = [...d.total.byCat.keys()].sort((a, b) => (d.total.byCat.get(b) ?? 0) - (d.total.byCat.get(a) ?? 0));
  const porMes = [
    head(['Categoría', ...d.rows.map((r) => formatMonth(r.month)), 'Total']),
    ...ids.map((id) => [cat(id)?.name ?? id, ...d.rows.map((r) => ({ value: money(r.byCat.get(id) ?? 0), format: MONEY })), { value: money(d.total.byCat.get(id) ?? 0), format: MONEY }]),
  ];

  const comparacion = [
    head(['Categoría', 'Promedio mensual', `Promedio ${formatMonth(d.prevRange.from)}–${formatMonth(d.prevRange.to)}`, 'Diferencia', 'Variación %', '% del gasto']),
    ...d.deltas
      .filter((x) => cat(x.categoryId)?.kind === 'expense')
      .map((x) => [cat(x.categoryId)?.name ?? '', { value: money(x.current), format: MONEY }, { value: money(x.previous), format: MONEY }, { value: money(x.diff), format: MONEY }, x.pct == null ? null : Math.round(x.pct * 10) / 10, Math.round(x.share * 10) / 10]),
  ];

  const movimientos = [
    head(['Fecha', 'Descripción', 'Categoría', 'Subcategoría', 'Cuenta', 'Tipo', 'Importe (pesos de cada mes)']),
    ...d.txs.map((t) => {
      const c = cat(t.categoryId);
      const income = c?.kind === 'income';
      return [
        { value: new Date(`${t.date}T12:00:00`), type: Date, format: 'dd/mm/yyyy' },
        t.description,
        parentName(t.categoryId),
        c?.parentId ? c.name : '',
        t.accountName,
        income ? 'Ingreso' : 'Gasto',
        { value: money(income ? -t.amount : t.amount), format: MONEY },
      ];
    }),
  ];

  const sheets = [
    { sheet: 'Resumen', data: resumen, columns: [{ width: 22 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 14 }] },
    { sheet: 'Categoría por mes', data: porMes, columns: [{ width: 26 }, ...d.rows.map(() => ({ width: 14 })), { width: 16 }] },
    { sheet: 'Comparación', data: comparacion, columns: [{ width: 26 }, { width: 18 }, { width: 22 }, { width: 14 }, { width: 12 }, { width: 12 }] },
    { sheet: 'Movimientos', data: movimientos, columns: [{ width: 12 }, { width: 40 }, { width: 20 }, { width: 22 }, { width: 18 }, { width: 10 }, { width: 18 }] },
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await writeXlsxFile(sheets as any).toFile(`informe_${d.from}_a_${d.to}.xlsx`);
}
