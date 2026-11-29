import type { BaseRecord } from '../../core/records';

export type CategoryKind = 'expense' | 'income';

export interface Category extends BaseRecord {
  name: string;
  kind: CategoryKind;
  /** null = categoría principal. Dos niveles: Vivienda › Alquiler. */
  parentId: string | null;
  color: string;
  order: number;
  archived: boolean;
}

export const CATEGORY_COLORS = ['#1f6f68', '#2f6fd1', '#6b4fbb', '#c0507a', '#d9822b', '#2f8a4c', '#8a6d3b', '#0e8aa8', '#b7791f', '#c8372d', '#4b5563', '#7c8a2e'];

/** Categorías sugeridas, se crean la primera vez (luego son 100% editables). */
export const SEED_CATEGORIES: Array<{ name: string; kind: CategoryKind; color: string; children: string[] }> = [
  { name: 'Vivienda', kind: 'expense', color: '#1f6f68', children: ['Alquiler', 'Garantía', 'Municipalidad', 'ATM inmobiliario', 'Mantenimiento hogar'] },
  { name: 'Servicios', kind: 'expense', color: '#2f6fd1', children: ['Edemsa', 'Ecogas', 'Agua', 'Internet', 'Celular'] },
  { name: 'Transporte', kind: 'expense', color: '#d9822b', children: ['Combustible', 'ATM automotor', 'Seguro auto', 'Mantenimiento vehículo', 'Estacionamiento y peajes'] },
  { name: 'Alimentación', kind: 'expense', color: '#2f8a4c', children: ['Supermercado', 'Delivery', 'Verdulería y carnicería'] },
  { name: 'Salud', kind: 'expense', color: '#c8372d', children: ['Farmacia', 'Prepaga / obra social', 'Consultas'] },
  { name: 'Educación', kind: 'expense', color: '#6b4fbb', children: ['Facultad', 'Matrículas', 'Libros y materiales'] },
  { name: 'Personal', kind: 'expense', color: '#c0507a', children: ['Ropa', 'Cuidado personal'] },
  { name: 'Ocio', kind: 'expense', color: '#0e8aa8', children: ['Salidas', 'Suscripciones', 'Viajes'] },
  { name: 'Seguros', kind: 'expense', color: '#8a6d3b', children: [] },
  { name: 'Regalos', kind: 'expense', color: '#b7791f', children: [] },
  { name: 'Financieros', kind: 'expense', color: '#4b5563', children: ['Intereses', 'Comisiones bancarias', 'Impuestos bancarios'] },
  { name: 'Otros gastos', kind: 'expense', color: '#7c8a2e', children: [] },
  { name: 'Sueldos', kind: 'income', color: '#2f8a4c', children: ['Mi sueldo', 'Sueldo pareja', 'Aguinaldo'] },
  { name: 'Rendimientos', kind: 'income', color: '#1f6f68', children: ['Intereses', 'Inversiones'] },
  { name: 'Reintegros', kind: 'income', color: '#2f6fd1', children: [] },
  { name: 'Otros ingresos', kind: 'income', color: '#7c8a2e', children: [] },
];
