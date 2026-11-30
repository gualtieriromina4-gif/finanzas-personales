import { getDB } from '../../data/db';
import { writeAudit } from '../../data/audit';
import { emit } from '../../core/events';
import { newId, type BaseRecord } from '../../core/records';
import { nowISO, today, formatDate, type ISODate } from '../../core/dates';
import { accountsRepo } from '../accounts/service';
import { rulesRepo } from '../rules/service';
import { cardsRepo } from '../cards/service';
import { loansRepo } from '../loans/service';
import { goalsRepo } from '../goals/service';
import type { Transaction } from '../transactions/model';

export type DocKind = 'comprobante' | 'factura' | 'resumen' | 'contrato' | 'garantia' | 'otro';
export const DOC_KINDS: Record<DocKind, string> = {
  comprobante: 'Comprobante / ticket',
  factura: 'Factura',
  resumen: 'Resumen (banco o tarjeta)',
  contrato: 'Contrato',
  garantia: 'Garantía de producto',
  otro: 'Otro',
};

/** Vínculo con otra entidad: "transaction:<id>", "account:<id>", "rule:<id>", "card:<id>", "loan:<id>", "goal:<id>". */
export type LinkKey = string;
export type LinkType = 'transaction' | 'account' | 'rule' | 'card' | 'loan' | 'goal';

export interface DocumentRecord extends BaseRecord {
  name: string;
  mime: string;
  size: number;
  blob: Blob;
  kind: DocKind;
  date: ISODate;
  notes: string;
  links: LinkKey[];
}

export type DocMeta = Omit<DocumentRecord, keyof BaseRecord | 'blob' | 'size' | 'mime'>;

const table = () => getDB().table<DocumentRecord, string>('documents');
/** El historial guarda los datos del documento, nunca el archivo (no duplicar espacio). */
const meta = (d: DocumentRecord | undefined) => (d ? { ...d, blob: undefined } : null);

export async function addDocument(file: Blob, m: Partial<DocMeta> & { name: string }): Promise<DocumentRecord> {
  const now = nowISO();
  const doc: DocumentRecord = {
    id: newId(), createdAt: now, updatedAt: now, deletedAt: null, rev: 1,
    name: m.name, mime: file.type || 'application/octet-stream', size: file.size, blob: file,
    kind: m.kind ?? guessKind(m.name, file.type), date: m.date ?? today(), notes: m.notes ?? '', links: m.links ?? [],
  };
  await getDB().transaction('rw', 'documents', 'auditLog', async () => {
    await table().add(doc);
    await writeAudit('documents', doc.id, 'create', null, meta(doc));
  });
  emit('data:changed', { table: 'documents', id: doc.id });
  return doc;
}

export async function updateDocument(id: string, patch: Partial<DocMeta>): Promise<void> {
  await getDB().transaction('rw', 'documents', 'auditLog', async () => {
    const before = await table().get(id);
    if (!before) throw new Error('El documento no existe.');
    const after = { ...before, ...patch, updatedAt: nowISO(), rev: before.rev + 1 };
    await table().put(after);
    await writeAudit('documents', id, 'update', meta(before), meta(after));
  });
  emit('data:changed', { table: 'documents', id });
}

export async function removeDocument(id: string): Promise<void> {
  await getDB().transaction('rw', 'documents', 'auditLog', async () => {
    const before = await table().get(id);
    if (!before) return;
    await table().put({ ...before, deletedAt: nowISO(), updatedAt: nowISO(), rev: before.rev + 1 });
    await writeAudit('documents', id, 'delete', meta(before), null);
  });
  emit('data:changed', { table: 'documents', id });
}

export async function getDocument(id: string): Promise<DocumentRecord | undefined> {
  return table().get(id);
}

export async function listDocuments(link?: LinkKey): Promise<DocumentRecord[]> {
  const rows = link ? await table().where('links').equals(link).toArray() : await table().toArray();
  return rows.filter((d) => !d.deletedAt).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export async function linkDocument(id: string, link: LinkKey): Promise<void> {
  const d = await getDocument(id);
  if (d && !d.links.includes(link)) await updateDocument(id, { links: [...d.links, link] });
}

export async function unlinkDocument(id: string, link: LinkKey): Promise<void> {
  const d = await getDocument(id);
  if (d) await updateDocument(id, { links: d.links.filter((l) => l !== link) });
}

export function guessKind(name: string, mime: string): DocKind {
  const n = name.toLowerCase();
  if (/resumen|extracto|estado de cuenta/.test(n)) return 'resumen';
  if (/factura|fc[-_ ]|invoice/.test(n)) return 'factura';
  if (/contrato|alquiler|locaci/.test(n)) return 'contrato';
  if (/garant/.test(n)) return 'garantia';
  if (mime.startsWith('image/') || /ticket|comprobante|recibo|transferencia/.test(n)) return 'comprobante';
  return 'otro';
}

export interface LinkInfo {
  key: LinkKey;
  type: LinkType;
  label: string;
  href: string;
  exists: boolean;
}

const TYPE_LABEL: Record<LinkType, string> = { transaction: 'Movimiento', account: 'Cuenta', rule: 'Recurrente', card: 'Tarjeta', loan: 'Préstamo', goal: 'Objetivo' };

/** Nombre legible y enlace de cada vínculo. */
export async function describeLinks(keys: LinkKey[]): Promise<LinkInfo[]> {
  const out: LinkInfo[] = [];
  for (const key of keys) {
    const [type, id] = key.split(':') as [LinkType, string];
    let label = '';
    let href = '';
    let exists = true;
    if (type === 'transaction') {
      const t = (await getDB().table('transactions').get(id)) as Transaction | undefined;
      exists = !!t && !t.deletedAt;
      label = t ? `${t.description || 'Movimiento'} (${formatDate(t.date)})` : 'Movimiento eliminado';
      href = `#/movimientos/${id}/editar`;
    } else if (type === 'account') {
      const a = await accountsRepo.get(id);
      exists = !!a && !a.deletedAt;
      label = a?.name ?? 'Cuenta eliminada';
      href = `#/cuentas/${id}`;
    } else if (type === 'rule') {
      const r = await rulesRepo.get(id);
      exists = !!r && !r.deletedAt;
      label = r?.name ?? 'Regla eliminada';
      href = `#/recurrentes/${id}`;
    } else if (type === 'card') {
      const c = await cardsRepo.get(id);
      exists = !!c && !c.deletedAt;
      label = c ? (await accountsRepo.get(c.accountId))?.name ?? 'Tarjeta' : 'Tarjeta eliminada';
      href = `#/tarjetas/${id}`;
    } else if (type === 'loan') {
      const l = await loansRepo.get(id);
      exists = !!l && !l.deletedAt;
      label = l ? (await accountsRepo.get(l.accountId))?.name ?? 'Préstamo' : 'Préstamo eliminado';
      href = `#/prestamos/${id}`;
    } else if (type === 'goal') {
      const g = await goalsRepo.get(id);
      exists = !!g && !g.deletedAt;
      label = g?.name ?? 'Objetivo eliminado';
      href = `#/objetivos/${id}`;
    }
    out.push({ key, type, label: `${TYPE_LABEL[type] ?? type}: ${label}`, href, exists });
  }
  return out;
}

export async function documentsSize(): Promise<number> {
  return (await listDocuments()).reduce((a, d) => a + d.size, 0);
}

/** Achica fotos grandes (celular) para no llenar el almacenamiento ni el backup. Solo en el navegador. */
export async function shrinkImage(file: File, maxSide = 2000, quality = 0.82): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1_500_000 || typeof createImageBitmap === 'undefined') return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
    return out && out.size < file.size ? out : file;
  } catch {
    return file;
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('es-AR', { maximumFractionDigits: 0 })} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`;
}
