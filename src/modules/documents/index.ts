import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { documentsSearch } from '../search/providers';
import './attachments';
import './documents-view';

export const documentsModule: AppModule = {
  id: 'documents',
  name: 'Documentos',
  stage: 'E11',
  routes: [
    { path: '/documentos', title: 'Documentos', render: () => html`<fp-documents></fp-documents>` },
    { path: '/documentos/:id', title: 'Documento', render: (p) => html`<fp-document .docId=${p.id}></fp-document>` },
  ],
  nav: [{ path: '/documentos', label: 'Documentos', icon: 'file', order: 35 }],
  search: [documentsSearch],
};
