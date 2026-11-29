import type { BaseRecord } from '../../core/records';
import type { Cents, Currency } from '../../core/money';
import type { ISODate } from '../../core/dates';

export type AccountKind = 'liquid' | 'investment' | 'asset' | 'liability';
export type AccountSubtype = 'bank' | 'wallet' | 'cash' | 'broker' | 'vehicle' | 'property' | 'card' | 'loan' | 'other_asset' | 'other_liability';

export interface Account extends BaseRecord {
  name: string;
  subtype: AccountSubtype;
  kind: AccountKind;
  institution: string;
  currency: Currency;
  /** Saldo inicial en términos naturales (en pasivos: deuda positiva). */
  openingBalance: Cents;
  openingDate: ISODate;
  color: string;
  order: number;
  archived: boolean;
  notes: string;
}

export const SUBTYPES: Record<AccountSubtype, { label: string; kind: AccountKind }> = {
  bank: { label: 'Cuenta bancaria', kind: 'liquid' },
  wallet: { label: 'Billetera virtual', kind: 'liquid' },
  cash: { label: 'Efectivo', kind: 'liquid' },
  broker: { label: 'Inversiones / broker', kind: 'investment' },
  vehicle: { label: 'Vehículo', kind: 'asset' },
  property: { label: 'Inmueble / lote', kind: 'asset' },
  other_asset: { label: 'Otro bien', kind: 'asset' },
  card: { label: 'Tarjeta de crédito', kind: 'liability' },
  loan: { label: 'Préstamo', kind: 'liability' },
  other_liability: { label: 'Otra deuda', kind: 'liability' },
};

export const KIND_LABEL: Record<AccountKind, string> = {
  liquid: 'Disponible',
  investment: 'Inversiones',
  asset: 'Bienes',
  liability: 'Deudas',
};

export const KIND_ORDER: AccountKind[] = ['liquid', 'investment', 'asset', 'liability'];

export const ACCOUNT_COLORS = ['#1f6f68', '#2f6fd1', '#6b4fbb', '#c0507a', '#d9822b', '#2f8a4c', '#8a6d3b', '#4b5563', '#0e8aa8', '#b7791f'];

/** Cuentas sugeridas (las que Romi mencionó en el pedido original). */
export const SUGGESTED_ACCOUNTS: Array<{ name: string; subtype: AccountSubtype; currency: Currency; color: string }> = [
  { name: 'Galicia', subtype: 'bank', currency: 'ARS', color: '#d9822b' },
  { name: 'Supervielle', subtype: 'bank', currency: 'ARS', color: '#c0507a' },
  { name: 'Santander', subtype: 'bank', currency: 'ARS', color: '#c8372d' },
  { name: 'BBVA', subtype: 'bank', currency: 'ARS', color: '#2f6fd1' },
  { name: 'Banco Nación', subtype: 'bank', currency: 'ARS', color: '#0e8aa8' },
  { name: 'Mercado Pago', subtype: 'wallet', currency: 'ARS', color: '#2f9fd8' },
  { name: 'Ualá', subtype: 'wallet', currency: 'ARS', color: '#4b5563' },
  { name: 'Naranja X', subtype: 'wallet', currency: 'ARS', color: '#e8692d' },
  { name: 'Efectivo', subtype: 'cash', currency: 'ARS', color: '#2f8a4c' },
  { name: 'Caja de ahorro en dólares', subtype: 'bank', currency: 'USD', color: '#1f6f68' },
  { name: 'IOL', subtype: 'broker', currency: 'ARS', color: '#6b4fbb' },
];
