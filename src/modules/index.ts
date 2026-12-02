/**
 * Lista de módulos activos. Para sumar un módulo nuevo:
 * 1. Crear src/modules/<nombre>/index.ts exportando un AppModule.
 * 2. Agregarlo a esta lista.
 * Nada más del sistema necesita cambiar.
 */
import type { AppModule } from '../app/registry';
import { dashboardModule } from './dashboard';
import { inboxModule } from './inbox';
import { accountsModule } from './accounts';
import { transactionsModule } from './transactions';
import { categoriesModule } from './categories';
import { fxModule } from './fx';
import { cashflowModule } from './cashflow';
import { rulesModule } from './rules';
import { cardsModule } from './cards';
import { networthModule } from './networth';
import { loansModule } from './loans';
import { goalsModule } from './goals';
import { advisorModule } from './advisor';
import { marketModule } from './market';
import { simulatorModule } from './simulator';
import { importerModule } from './importer';
import { healthModule } from './health';
import { budgetsModule } from './budgets';
import { documentsModule } from './documents';
import { searchModule } from './search';
import { reportsModule } from './reports';
import { holidaysModule } from './holidays';
import { securityModule } from './security';
import { organizeModule } from './organize';
import { settingsModule } from './settings';

export const MODULES: AppModule[] = [dashboardModule, inboxModule, cashflowModule, reportsModule, transactionsModule, organizeModule, importerModule, budgetsModule, rulesModule, accountsModule, cardsModule, networthModule, goalsModule, healthModule, advisorModule, simulatorModule, marketModule, loansModule, categoriesModule, fxModule, holidaysModule, documentsModule, searchModule, securityModule, settingsModule];
