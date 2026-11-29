/**
 * Lista de módulos activos. Para sumar un módulo nuevo:
 * 1. Crear src/modules/<nombre>/index.ts exportando un AppModule.
 * 2. Agregarlo a esta lista.
 * Nada más del sistema necesita cambiar.
 */
import type { AppModule } from '../app/registry';
import { dashboardModule } from './dashboard';
import { settingsModule } from './settings';

export const MODULES: AppModule[] = [dashboardModule, settingsModule];
