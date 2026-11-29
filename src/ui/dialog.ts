/** Diálogo de confirmación accesible basado en <dialog> nativo. */
export function confirmDialog(opts: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'fp-dialog';
    const h = document.createElement('h2');
    h.textContent = opts.title;
    const p = document.createElement('p');
    p.textContent = opts.message;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const cancel = document.createElement('button');
    cancel.textContent = opts.cancelLabel ?? 'Cancelar';
    const ok = document.createElement('button');
    ok.textContent = opts.confirmLabel ?? 'Aceptar';
    ok.className = opts.danger ? 'danger' : 'primary';
    actions.append(cancel, ok);
    d.append(h, p, actions);
    document.body.appendChild(d);
    const close = (v: boolean) => {
      d.close();
      d.remove();
      resolve(v);
    };
    cancel.onclick = () => close(false);
    ok.onclick = () => close(true);
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(false);
    });
    d.showModal();
    cancel.focus();
  });
}
