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

/** Pide una contraseña (con confirmación opcional). Devuelve null si se cancela. */
export function passwordDialog(opts: { title: string; message: string; confirm?: boolean; minLength?: number; confirmLabel?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    const min = opts.minLength ?? 1;
    const d = document.createElement('dialog');
    d.className = 'fp-dialog';
    const h = document.createElement('h2');
    h.textContent = opts.title;
    const p = document.createElement('p');
    p.textContent = opts.message;
    const mk = (ph: string) => {
      const i = document.createElement('input');
      i.type = 'password';
      i.placeholder = ph;
      i.autocomplete = opts.confirm ? 'new-password' : 'current-password';
      i.className = 'fp-dialog-input';
      return i;
    };
    const a = mk('Contraseña');
    const b = opts.confirm ? mk('Repetila') : null;
    const err = document.createElement('div');
    err.className = 'fp-dialog-error';
    const actions = document.createElement('div');
    actions.className = 'actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancelar';
    const ok = document.createElement('button');
    ok.textContent = opts.confirmLabel ?? 'Aceptar';
    ok.className = 'primary';
    actions.append(cancel, ok);
    const form = document.createElement('form');
    form.method = 'dialog';
    form.append(a, ...(b ? [b] : []), err, actions);
    d.append(h, p, form);
    document.body.appendChild(d);
    const close = (v: string | null) => {
      d.close();
      d.remove();
      resolve(v);
    };
    cancel.onclick = () => close(null);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (a.value.length < min) return void (err.textContent = `Usá al menos ${min} caracteres.`);
      if (b && a.value !== b.value) return void (err.textContent = 'Las contraseñas no coinciden.');
      close(a.value);
    };
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(null);
    });
    d.showModal();
    a.focus();
  });
}

/** Diálogo con varias opciones. Devuelve el valor elegido o null si se cancela. */
export function choiceDialog<T extends string>(opts: {
  title: string;
  message: string;
  choices: Array<{ value: T; label: string; detail?: string; primary?: boolean; danger?: boolean }>;
}): Promise<T | null> {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'fp-dialog';
    const h = document.createElement('h2');
    h.textContent = opts.title;
    const p = document.createElement('p');
    p.textContent = opts.message;
    const list = document.createElement('div');
    list.className = 'fp-dialog-choices';
    const close = (v: T | null) => {
      d.close();
      d.remove();
      resolve(v);
    };
    for (const c of opts.choices) {
      const b = document.createElement('button');
      b.className = `fp-choice${c.primary ? ' primary' : ''}${c.danger ? ' danger' : ''}`;
      const t = document.createElement('strong');
      t.textContent = c.label;
      b.append(t);
      if (c.detail) {
        const s = document.createElement('span');
        s.textContent = c.detail;
        b.append(s);
      }
      b.onclick = () => close(c.value);
      list.append(b);
    }
    const actions = document.createElement('div');
    actions.className = 'actions';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancelar';
    cancel.onclick = () => close(null);
    actions.append(cancel);
    d.append(h, p, list, actions);
    document.body.appendChild(d);
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(null);
    });
    d.showModal();
    cancel.focus();
  });
}
