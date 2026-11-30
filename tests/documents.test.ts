import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB, getDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { addDocument, listDocuments, linkDocument, unlinkDocument, removeDocument, describeLinks, guessKind, getDocument } from '../src/modules/documents/service';

let n = 0;
beforeEach(async () => {
  const db = new FinanceDB(`doc-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
});

describe('documentos', () => {
  it('guarda el archivo, se vincula y desvincula, y el historial no copia el archivo', async () => {
    const acc = await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 0, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' });
    const d = await addDocument(new Blob(['hola'], { type: 'application/pdf' }), { name: 'Resumen noviembre.pdf' });
    expect(d.kind).toBe('resumen');
    await linkDocument(d.id, `account:${acc.id}`);
    expect((await listDocuments(`account:${acc.id}`)).length).toBe(1);
    const info = await describeLinks((await getDocument(d.id))!.links);
    expect(info[0].label).toBe('Cuenta: Galicia');
    const audit = await getDB().table('auditLog').where('recordId').equals(d.id).toArray();
    expect(audit.every((a: { after: { blob?: unknown } | null }) => !a.after || a.after.blob === undefined)).toBe(true);
    await unlinkDocument(d.id, `account:${acc.id}`);
    expect((await listDocuments(`account:${acc.id}`)).length).toBe(0);
    await removeDocument(d.id);
    expect((await listDocuments()).length).toBe(0);
  });
  it('tipo según nombre', () => {
    expect(guessKind('Contrato alquiler 2025.pdf', 'application/pdf')).toBe('contrato');
    expect(guessKind('IMG_2026.jpg', 'image/jpeg')).toBe('comprobante');
    expect(guessKind('FC A 0001.pdf', 'application/pdf')).toBe('factura');
  });
});
