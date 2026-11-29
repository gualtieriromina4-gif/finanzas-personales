import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB, getDB } from '../src/data/db';
import { Repository } from '../src/data/repository';
import { historyOf } from '../src/data/audit';
import { loadSettings, setSetting, getSettings } from '../src/data/settings';
import { createBackup, validateBackup, restoreBackup } from '../src/data/backup';
import type { BaseRecord } from '../src/core/records';

interface Thing extends BaseRecord { name: string; file?: Blob }

let n = 0;
beforeEach(async () => {
  const db = new FinanceDB(`test-${++n}`);
  // Tabla de prueba adicional (simula un módulo futuro).
  db.version(999).stores({ things: '&id' });
  setDB(db);
  await db.open();
  await loadSettings();
});

describe('Repository', () => {
  it('crea, modifica y borra lógicamente con auditoría', async () => {
    const repo = new Repository<Thing>('things');
    const t = await repo.create({ name: 'Galicia' });
    expect(t.rev).toBe(1);
    await repo.update(t.id, { name: 'Banco Galicia' });
    await repo.remove(t.id);

    expect(await repo.list()).toHaveLength(0);
    const all = await repo.list({ includeDeleted: true });
    expect(all).toHaveLength(1);
    expect(all[0].name).toBe('Banco Galicia');
    expect(all[0].rev).toBe(3);

    const hist = await historyOf('things', t.id);
    expect(hist.map((h) => h.action)).toEqual(['create', 'update', 'delete']);

    await repo.restore(t.id);
    expect(await repo.list()).toHaveLength(1);
  });
});

describe('Settings', () => {
  it('guarda y recarga con valores por defecto', async () => {
    expect(getSettings().projectionHorizonMonths).toBe(24);
    await setSetting('userName', 'Romi');
    await loadSettings();
    expect(getSettings().userName).toBe('Romi');
  });
});

describe('Backup', () => {
  it('exporta e importa todo, incluidos archivos', async () => {
    const repo = new Repository<Thing>('things');
    await repo.create({ name: 'con archivo', file: new Blob(['hola PDF'], { type: 'application/pdf' }) });
    await setSetting('userName', 'Romi');

    const backup = JSON.parse(JSON.stringify(await createBackup()));
    expect(validateBackup(backup).ok).toBe(true);

    // Datos nuevos que deberían desaparecer al restaurar.
    await repo.create({ name: 'posterior' });
    await setSetting('userName', 'Otro');

    await restoreBackup(backup);
    await loadSettings();
    const things = await repo.list();
    expect(things.map((t) => t.name)).toEqual(['con archivo']);
    expect(await things[0].file!.text()).toBe('hola PDF');
    expect(things[0].file!.type).toBe('application/pdf');
    expect(getSettings().userName).toBe('Romi');
    // La restauración queda registrada en el historial.
    const imports = (await getDB().table('auditLog').toArray()).filter((a) => a.action === 'import');
    expect(imports).toHaveLength(1);
  });

  it('rechaza archivos ajenos o de versiones futuras', () => {
    expect(validateBackup({ app: 'otra' }).ok).toBe(false);
    expect(validateBackup({ app: 'finanzas-personales', format: 1, schemaVersion: 9999, tables: {} }).ok).toBe(false);
  });
});
