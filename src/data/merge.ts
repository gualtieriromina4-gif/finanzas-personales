/**
 * Combinar un backup con los datos de este dispositivo (en lugar de reemplazarlos).
 * Pensado para quien usa la app en la PC y en el celular y pasa backups a mano.
 *
 * Reglas:
 * 1. Lo que existe en un solo lado se suma.
 * 2. Si el mismo registro está en los dos lados, queda la versión modificada más recientemente
 *    (incluye los borrados lógicos: un borrado más nuevo también se pasa).
 * 3. Lo creado por separado en cada dispositivo que es "lo mismo" (la cuenta Galicia, la categoría
 *    Supermercado, la regla del alquiler, la confirmación del sueldo de noviembre, un movimiento
 *    importado del mismo extracto) se unifica por nombre o clave natural, para no duplicarlo.
 *    Todas las referencias del backup a esos ids se cambian por los de este dispositivo.
 * 4. Las líneas de cada movimiento viajan con su movimiento. El historial (auditoría) se une.
 * 5. Tema y diseño del inicio quedan como estaban en este dispositivo.
 */
import { getDB } from './db';
import { writeAudit } from './audit';
import { loadSettings } from './settings';
import { emit } from '../core/events';
import { DEVICE_ONLY_TABLES } from './schema';
import { deserialize, type BackupFile } from './backup';

type Row = Record<string, unknown>;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LOCAL_SETTINGS = new Set(['theme', 'dashboardLayout']);
const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

function remap<T>(v: T, map: Map<string, string>): T {
  if (!map.size) return v;
  if (typeof v === 'string') return v.replace(UUID, (m) => map.get(m) ?? m) as T;
  if (Array.isArray(v)) return v.map((x) => remap(x, map)) as T;
  if (v && typeof v === 'object' && !(v instanceof Blob)) {
    const out: Row = {};
    for (const [k, x] of Object.entries(v)) out[k] = remap(x, map);
    return out as T;
  }
  return v;
}

const stamp = (r: Row | undefined) => String(r?.updatedAt ?? r?.fetchedAt ?? r?.at ?? '');

/**
 * Dos registros creados por separado (ej. la cuenta Galicia en cada dispositivo): gana el que se
 * editó después de crearlo; si se editaron los dos, el más reciente; si ninguno, queda el de acá.
 */
function unifiedWins(backup: Row, local: Row): boolean {
  const edited = (r: Row) => Number(r.rev ?? 1) > 1;
  if (edited(backup) && !edited(local)) return true;
  if (edited(backup) && edited(local)) return stamp(backup) > stamp(local);
  return false;
}

export interface MergeTableStats {
  added: number;
  updated: number;
  kept: number;
}

export interface MergePlan {
  stats: Record<string, MergeTableStats>;
  /** Registros creados por separado que se reconocieron como el mismo (ej. "Galicia"). */
  unified: Record<string, string[]>;
  totals: { added: number; updated: number; kept: number; unified: number };
  apply: () => Promise<void>;
}

/** Arma el plan sin escribir nada (para mostrar qué va a pasar). */
export async function planMerge(backup: BackupFile): Promise<MergePlan> {
  const db = getDB();
  const tables = db.tables.filter((t) => !DEVICE_ONLY_TABLES.has(t.name));
  const known = new Set(tables.map((t) => t.name));
  const pk = (name: string) => String(db.table(name).schema.primKey.keyPath);

  const local = new Map<string, Row[]>();
  for (const t of tables) local.set(t.name, (await t.toArray()) as Row[]);
  const incoming = new Map<string, Row[]>();
  for (const [name, rows] of Object.entries(backup.tables)) if (known.has(name)) incoming.set(name, (deserialize(rows) as Row[]).filter((r) => r && typeof r === 'object'));

  const idMap = new Map<string, string>();
  /** Ids locales de registros que también se crearon por separado en el otro dispositivo. */
  const unifiedIds = new Set<string>();
  const unified: Record<string, string[]> = {};
  const L = (n: string) => local.get(n) ?? [];
  const B = (n: string) => (incoming.get(n) ?? []).map((r) => remap(r, idMap));

  /** Unifica los registros del backup que no existen acá pero tienen la misma clave natural que uno local. */
  const dedupe = (name: string, key: (r: Row, side: 'local' | 'backup') => string | null, filter: (r: Row) => boolean = () => true, label: (r: Row) => string = (r) => String(r.name ?? r.pattern ?? r.date ?? '')) => {
    const localIds = new Set(L(name).map((r) => String(r.id)));
    const byKey = new Map<string, Row>();
    // Preferir el registro vigente si hay varios con la misma clave.
    for (const r of L(name).filter(filter).sort((a, b) => Number(!!a.deletedAt) - Number(!!b.deletedAt)).reverse()) {
      const k = key(r, 'local');
      if (k) byKey.set(k, r);
    }
    for (const r of B(name).filter(filter)) {
      if (localIds.has(String(r.id))) continue;
      const k = key(r, 'backup');
      const hit = k ? byKey.get(k) : undefined;
      if (hit && hit.id !== r.id) {
        idMap.set(String(r.id), String(hit.id));
        unifiedIds.add(String(hit.id));
        (unified[name] ??= []).push(label(r));
      }
    }
  };

  // Orden: primero lo que otros registros referencian.
  dedupe('categories', (r) => `${r.kind}|${norm(r.name)}`, (r) => !r.parentId);
  dedupe('categories', (r) => `${r.kind}|${r.parentId}|${norm(r.name)}`, (r) => !!r.parentId);
  dedupe('accounts', (r) => `${norm(r.name)}|${r.currency}`);
  dedupe('cards', (r) => String(r.accountId));
  dedupe('rules', (r) => `${r.type}|${norm(r.name)}`);
  dedupe('loans', (r) => `${norm(r.name ?? r.lender)}|${r.accountId}`);
  dedupe('goals', (r) => `${r.kind ?? ''}|${norm(r.name)}`);
  dedupe('installmentPlans', (r) => `${r.cardId}|${norm(r.description)}|${r.firstStatement}|${r.total ?? r.amount ?? ''}`, undefined, (r) => String(r.description ?? ''));
  dedupe('budgets', (r) => `${r.categoryId}|${r.fromMonth}`, undefined, () => 'presupuesto');
  dedupe('categoryRules', (r) => `${r.pattern}|${r.kind}|${r.accountId}`);
  dedupe('holidays', (r) => String(r.date));
  dedupe('exchangeRates', (r) => `${r.currency}|${r.type}|${r.date}`, undefined, () => 'cotización');
  dedupe('valuations', (r) => `${r.accountId}|${r.date}`, undefined, () => 'valuación');
  dedupe('snapshots', (r) => String(r.month), undefined, (r) => String(r.month));
  dedupe('importProfiles', (r) => `${r.signature}|${r.accountId}`);
  // Movimientos: los generados por la app (sueldo de un mes, cuota, pago de tarjeta) por su origen;
  // los importados, por la huella de la fila del extracto y la cuenta.
  const accOf = (name: 'local' | 'backup') => {
    const m = new Map<string, string>();
    const rows = name === 'local' ? L('postings') : B('postings');
    for (const p of rows) if (p.accountId && !m.has(String(p.transactionId))) m.set(String(p.transactionId), String(p.accountId));
    return m;
  };
  const accLocal = accOf('local');
  const accBackup = accOf('backup');
  dedupe(
    'transactions',
    (r, side) => {
      const ref = r.sourceRef ? String(r.sourceRef) : '';
      if (!ref) return null;
      if (ref.startsWith('imp:')) return `imp|${ref.split(':').slice(2).join(':')}|${(side === 'local' ? accLocal : accBackup).get(String(r.id)) ?? ''}`;
      return ref;
    },
    undefined,
    (r) => String(r.description ?? ''),
  );
  // Ocurrencias de reglas: su id es `${regla}:${período}`, así que se unifican solas al cambiar el id de la regla.

  // Plan por tabla
  const stats: Record<string, MergeTableStats> = {};
  const puts = new Map<string, Row[]>();
  const winners = new Set<string>(); // movimientos que vienen del backup
  for (const name of known) {
    if (name === 'postings') continue;
    const key = pk(name);
    const locals = new Map(L(name).map((r) => [String(r[key]), r]));
    const st: MergeTableStats = { added: 0, updated: 0, kept: 0 };
    const out: Row[] = [];
    for (const r of B(name)) {
      const id = String(r[key]);
      const l = locals.get(id);
      if (name === 'auditLog') {
        if (!l) out.push(r);
        continue;
      }
      if (name === 'settings') {
        if (LOCAL_SETTINGS.has(id)) continue;
        if (id === 'lastBackupAt') {
          if (!l || String(r.value ?? '') > String(l.value ?? '')) out.push(r);
          continue;
        }
      }
      if (!l) {
        out.push(r);
        st.added++;
      } else if (unifiedIds.has(id) ? unifiedWins(r, l) : stamp(r) > stamp(l)) {
        out.push(r);
        st.updated++;
      } else {
        st.kept += unifiedIds.has(id) || stamp(r) === stamp(l) ? 0 : 1;
        continue;
      }
      if (name === 'transactions') winners.add(id);
    }
    if (out.length) puts.set(name, out);
    if (name !== 'auditLog' && name !== 'settings' && (st.added || st.updated || st.kept)) stats[name] = st;
  }
  const newPostings = B('postings').filter((p) => winners.has(String(p.transactionId)));

  const totals = { added: 0, updated: 0, kept: 0, unified: idMap.size };
  for (const s of Object.values(stats)) {
    totals.added += s.added;
    totals.updated += s.updated;
    totals.kept += s.kept;
  }

  const apply = async () => {
    await db.transaction('rw', tables, async () => {
      if (winners.size) await db.table('postings').where('transactionId').anyOf([...winners]).delete();
      if (newPostings.length) await db.table('postings').bulkPut(newPostings);
      for (const [name, rows] of puts) await db.table(name).bulkPut(rows);
      await writeAudit('system', 'backup', 'merge', null, { exportedAt: backup.exportedAt, totals, unified: Object.fromEntries(Object.entries(unified).map(([k, v]) => [k, v.length])) });
    });
    await loadSettings();
    emit('data:replaced', { source: 'import' });
  };
  return { stats, unified, totals, apply };
}
