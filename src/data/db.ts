import Dexie from 'dexie';
import { SCHEMA_VERSIONS } from './schema';

export const DB_NAME = 'finanzas-personales';

export class FinanceDB extends Dexie {
  constructor(name = DB_NAME) {
    super(name);
    for (const v of SCHEMA_VERSIONS) {
      const ver = this.version(v.version).stores(v.stores);
      if (v.upgrade) ver.upgrade(v.upgrade);
    }
  }

  tableNames(): string[] {
    return this.tables.map((t) => t.name);
  }
}

let instance: FinanceDB | null = null;

/** Instancia única de la base. En tests se puede reemplazar con setDB(). */
export function getDB(): FinanceDB {
  if (!instance) instance = new FinanceDB();
  return instance;
}

export function setDB(db: FinanceDB): void {
  instance = db;
}
