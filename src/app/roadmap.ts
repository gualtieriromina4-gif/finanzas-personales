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
  { id: 'E2', name: 'Reglas recurrentes', detail: 'Feriados, sueldos, aguinaldo, fijos, alquiler ICL', status: 'done' },
  { id: 'E3', name: 'Tarjetas y cuotas', detail: 'Tarjetas, cuotas, resúmenes, pagos', status: 'done' },
  { id: 'E4', name: 'Flujo de fondos', detail: 'Proyección, disponible hoy, capacidad de compra', status: 'done' },
  { id: 'E5', name: 'Patrimonio e inversiones', detail: 'Bienes, inversiones, préstamos con tasa, objetivos', status: 'done' },
  { id: 'E6', name: 'Asesor financiero', detail: 'Perfil, diagnóstico, recomendaciones y datos de mercado automáticos', status: 'done' },
  { id: 'E7', name: 'Simulador de estrategias', detail: 'Comparar estrategias a 1, 3 y 5 años', status: 'done' },
  { id: 'E8', name: 'Importar CSV/Excel', detail: 'Extractos del banco: mapeo y duplicados', status: 'done' },
  { id: 'E9', name: 'Dashboard completo', detail: 'Inicio personalizable, salud financiera e indicadores', status: 'done' },
  { id: 'E10', name: 'Presupuestos', detail: 'Por categoría, semáforo, proyección y sugerencias', status: 'done' },
  { id: 'E11', name: 'Documentos y buscador', detail: 'Adjuntos y búsqueda global', status: 'done' },
  { id: 'E12', name: 'PDF y conciliación', detail: 'Resúmenes PDF, tarjetas en dólares e inconsistencias', status: 'done' },
  { id: 'E13', name: 'Informes y salud', detail: 'Gráficos, comparaciones, pesos de hoy, Excel y PDF', status: 'done' },
  { id: 'E14', name: 'Seguridad y puesta a punto', detail: 'PIN, backup cifrado y automático, primeros pasos', status: 'done' },
  { id: 'E15', name: 'Ordenar movimientos', detail: 'Recategorizar en lote y reglas automáticas por comercio', status: 'done' },
  { id: 'E16', name: 'Combinar backups', detail: 'Pasar datos entre la PC y el celular sin perder lo de ninguno', status: 'done' },
  { id: 'E17', name: 'Carga automática', detail: 'Todos los resúmenes de una vez, sin pasos manuales; inicio simple', status: 'current' },
];
