import { Repository } from '../../data/repository';
import { getSettings, setSetting } from '../../data/settings';
import { SEED_CATEGORIES, type Category, type CategoryKind } from './model';

export const categoriesRepo = new Repository<Category>('categories');

/** Crea las categorías sugeridas una sola vez (si la tabla está vacía). */
export async function seedCategoriesIfNeeded(): Promise<void> {
  if (getSettings().categoriesSeeded) return;
  const existing = await categoriesRepo.list({ includeDeleted: true });
  if (existing.length === 0) {
    let order = 0;
    for (const c of SEED_CATEGORIES) {
      const parent = await categoriesRepo.create({ name: c.name, kind: c.kind, parentId: null, color: c.color, order: order++, archived: false });
      let childOrder = 0;
      for (const child of c.children) {
        await categoriesRepo.create({ name: child, kind: c.kind, parentId: parent.id, color: c.color, order: childOrder++, archived: false });
      }
    }
  }
  await setSetting('categoriesSeeded', true);
}

export interface CategoryNode {
  category: Category;
  children: Category[];
}

export function buildTree(all: Category[], kind: CategoryKind, includeArchived = false): CategoryNode[] {
  const visible = all.filter((c) => c.kind === kind && (includeArchived || !c.archived));
  const byOrder = (a: Category, b: Category) => a.order - b.order || a.name.localeCompare(b.name);
  return visible
    .filter((c) => !c.parentId)
    .sort(byOrder)
    .map((p) => ({ category: p, children: visible.filter((c) => c.parentId === p.id).sort(byOrder) }));
}

export function fullName(c: Category | undefined, byId: Map<string, Category>): string {
  if (!c) return 'Sin categoría';
  const parent = c.parentId ? byId.get(c.parentId) : undefined;
  return parent ? `${parent.name} › ${c.name}` : c.name;
}

/** Id de la categoría principal (para agrupar reportes). */
export function rootId(c: Category, byId: Map<string, Category>): string {
  return c.parentId && byId.has(c.parentId) ? c.parentId : c.id;
}

export async function categoryMap(): Promise<Map<string, Category>> {
  const all = await categoriesRepo.list({ includeDeleted: true });
  return new Map(all.map((c) => [c.id, c]));
}
