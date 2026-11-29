import type { TemplateResult } from 'lit';

/**
 * Registro de módulos: el mecanismo que permite que la app crezca
 * sin modificar lo existente. Cada módulo DECLARA lo que aporta
 * (pantallas, menú, widgets del dashboard, alertas, búsqueda) y el
 * shell lo descubre acá. Agregar un módulo = crear su carpeta y
 * registrarlo en src/modules/index.ts.
 */

export interface RouteDef {
  /** Ruta con parámetros opcionales, ej. '/cuentas/:id'. */
  path: string;
  title: string;
  render: (params: Record<string, string>) => TemplateResult;
}

export interface NavItem {
  path: string;
  label: string;
  icon: string;
  order: number;
  /** Mostrar en la barra inferior del celular (máx. 4 + "Más"). */
  mobile?: boolean;
}

export interface DashboardWidget {
  id: string;
  order: number;
  /** Columnas sobre 12 en escritorio. */
  span: 4 | 6 | 8 | 12;
  render: () => TemplateResult;
}

export type AlertLevel = 'danger' | 'warning' | 'info' | 'success';

export interface AppAlert {
  id: string;
  level: AlertLevel;
  title: string;
  detail?: string;
  action?: { label: string; href: string };
}

export interface AlertProvider {
  id: string;
  getAlerts: () => Promise<AppAlert[]>;
}

export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
}

export interface SearchProvider {
  id: string;
  label: string;
  search: (query: string) => Promise<SearchResult[]>;
}

/** Acción rápida (botón flotante "+" del shell). */
export interface QuickAction {
  label: string;
  icon: string;
  href: string;
  order: number;
}

export interface AppModule {
  id: string;
  name: string;
  /** Etapa del plan en que se incorporó (documentación). */
  stage: string;
  routes?: RouteDef[];
  nav?: NavItem[];
  widgets?: DashboardWidget[];
  alerts?: AlertProvider[];
  search?: SearchProvider[];
  quickActions?: QuickAction[];
  /** Inicialización opcional (ej. suscribirse a eventos). */
  init?: () => Promise<void> | void;
}

const modules: AppModule[] = [];

export function registerModule(m: AppModule): void {
  if (modules.some((x) => x.id === m.id)) throw new Error(`Módulo duplicado: ${m.id}`);
  modules.push(m);
}

export const registry = {
  modules: () => [...modules],
  routes: () => modules.flatMap((m) => m.routes ?? []),
  nav: () => modules.flatMap((m) => m.nav ?? []).sort((a, b) => a.order - b.order),
  widgets: () => modules.flatMap((m) => m.widgets ?? []).sort((a, b) => a.order - b.order),
  alertProviders: () => modules.flatMap((m) => m.alerts ?? []),
  searchProviders: () => modules.flatMap((m) => m.search ?? []),
  quickActions: () => modules.flatMap((m) => m.quickActions ?? []).sort((a, b) => a.order - b.order),
};

const LEVEL_ORDER: Record<AlertLevel, number> = { danger: 0, warning: 1, info: 2, success: 3 };

/** Junta las alertas de todos los módulos, ordenadas por gravedad. */
export async function collectAlerts(): Promise<AppAlert[]> {
  const results = await Promise.allSettled(registry.alertProviders().map((p) => p.getAlerts()));
  const all = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  return all.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

export async function initModules(): Promise<void> {
  for (const m of modules) await m.init?.();
}
