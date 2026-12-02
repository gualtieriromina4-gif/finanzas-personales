import { getDB } from '../../data/db';
import { getSettings } from '../../data/settings';
import { diffDays, today, toISODate } from '../../core/dates';
import { getPin } from './service';

export interface Step {
  id: string;
  label: string;
  detail: string;
  href: string;
  done: boolean;
  optional?: boolean;
}

const alive = (r: { deletedAt?: string | null }) => !r.deletedAt;

/** Lista de "Primeros pasos": qué falta cargar para que proyecciones y asesor sean confiables. */
export async function onboardingSteps(): Promise<Step[]> {
  const db = getDB();
  const s = getSettings();
  const [accounts, rules, cards, budgets, market, pin, manualTx] = await Promise.all([
    db.table('accounts').filter(alive).toArray() as Promise<Array<{ kind: string; archived?: boolean }>>,
    db.table('rules').filter(alive).toArray() as Promise<Array<{ type: string }>>,
    db.table('cards').filter(alive).count(),
    db.table('budgets').filter(alive).count(),
    db.table('marketData').count(),
    getPin(),
    db.table('transactions').filter((t: { deletedAt?: string | null; source?: string }) => alive(t) && (t.source === 'manual' || t.source === 'import')).count(),
  ]);
  const others = manualTx ? await (await import('../organize/service')).othersCount(3) : 0;
  const liquid = accounts.filter((a) => a.kind === 'liquid' && !a.archived).length;
  const backupDays = s.lastBackupAt ? diffDays(toISODate(new Date(s.lastBackupAt)), today()) : null;
  return [
    { id: 'accounts', label: 'Cargá tus cuentas con el saldo de hoy', detail: 'Bancos, billeteras y efectivo. Es la base de todo lo demás.', href: '#/cuentas', done: liquid > 0 },
    { id: 'income', label: 'Sueldos y otros ingresos fijos', detail: 'Como reglas recurrentes, con el día de cobro.', href: '#/recurrentes', done: rules.some((r) => r.type === 'income') },
    { id: 'fixed', label: 'Gastos fijos (alquiler, servicios…)', detail: 'También como recurrentes; el alquiler se ajusta por ICL.', href: '#/recurrentes', done: rules.some((r) => r.type === 'expense') },
    { id: 'variable', label: 'Gasto variable del mes', detail: 'Importá un extracto o cargá un estimado en Ajustes → Proyección.', href: '#/importar', done: manualTx > 0 || (s.variableSpendMode === 'manual' && s.variableSpendManual > 0) },
    { id: 'organize', label: 'Ordenar lo que quedó en "Otros"', detail: 'Pasalo a su categoría y creá reglas para lo próximo.', href: '#/ordenar', done: others === 0 && manualTx > 0, optional: true },
    { id: 'cards', label: 'Tarjetas de crédito', detail: 'Con lo que debés hoy y las cuotas pendientes.', href: '#/tarjetas', done: cards > 0, optional: true },
    { id: 'profile', label: 'Tu perfil de inversora', detail: 'Así el asesor ajusta las recomendaciones a vos.', href: '#/asesor/perfil', done: !!s.investorProfile },
    { id: 'budgets', label: 'Presupuestos por categoría', detail: 'La app te sugiere montos según lo que gastás.', href: '#/presupuestos', done: budgets > 0, optional: true },
    { id: 'market', label: 'Datos de mercado', detail: 'Dólar, inflación y tasas para valuar y comparar.', href: '#/mercado', done: market > 0 },
    { id: 'backup', label: 'Un backup reciente', detail: 'Tus datos viven solo en este dispositivo.', href: '#/seguridad', done: backupDays != null && backupDays <= s.backupReminderDays },
    { id: 'pin', label: 'PIN para abrir la app', detail: 'Recomendado en el celular.', href: '#/seguridad', done: !!pin, optional: true },
  ];
}
