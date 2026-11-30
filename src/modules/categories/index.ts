import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { categoriesSearch } from '../search/providers';
import { seedCategoriesIfNeeded } from './service';
import { on } from '../../core/events';
import './categories-view';

export const categoriesModule: AppModule = {
  id: 'categories',
  name: 'Categorías',
  stage: 'E1',
  routes: [{ path: '/categorias', title: 'Categorías', render: () => html`<fp-categories></fp-categories>` }],
  nav: [{ path: '/categorias', label: 'Categorías', icon: 'tag', order: 30 }],
  async init() {
    await seedCategoriesIfNeeded();
    on('data:replaced', () => void seedCategoriesIfNeeded());
  },
  search: [categoriesSearch],
};
