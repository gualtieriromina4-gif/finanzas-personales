/** Plan de desarrollo por etapas (se muestra en el dashboard). */
export interface Stage {
  id: string;
  name: string;
  detail: string;
  status: 'done' | 'current' | 'next';
}

export const ROADMAP: Stage[] = [
  { id: 'E0', name: 'Base', detail: 'Estructura, diseño, base de datos, backup', status: 'done' },
  { id: 'E1', name: 'Cuentas y movimientos', detail: 'Cuentas, categorías, monedas, gastos, transferencias', status: 'done' },
  { id: 'E2', name: 'Reglas recurrentes', detail: 'Feriados, sueldos, aguinaldo, fijos, alquiler ICL', status: 'current' },
  { id: 'E3', name: 'Tarjetas y cuotas', detail: 'Tarjetas, cuotas, resúmenes, pagos', status: 'next' },
  { id: 'E4', name: 'Flujo de fondos', detail: 'Proyección, disponible hoy, capacidad de compra', status: 'next' },
  { id: 'E5', name: 'Dashboard', detail: 'Panel principal y alertas', status: 'next' },
  { id: 'E6', name: 'Presupuestos', detail: 'Por categoría con semáforo', status: 'next' },
  { id: 'E7', name: 'Patrimonio y objetivos', detail: 'Bienes, evolución, objetivos', status: 'next' },
  { id: 'E8', name: 'Documentos y buscador', detail: 'Adjuntos y búsqueda global', status: 'next' },
  { id: 'E9', name: 'Importar CSV/Excel', detail: 'Asistente de mapeo y duplicados', status: 'next' },
  { id: 'E10', name: 'PDF y conciliación', detail: 'Resúmenes de tarjeta e inconsistencias', status: 'next' },
  { id: 'E11', name: 'Informes y salud', detail: 'Gráficos e indicadores', status: 'next' },
  { id: 'E12', name: 'Simulador', detail: 'Impacto de compras futuras', status: 'next' },
];
