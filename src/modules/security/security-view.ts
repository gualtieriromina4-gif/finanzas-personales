import { LitElement, html, css, nothing } from 'lit';
import { toast } from '../../core/events';
import { formatDateTime } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { passwordDialog, confirmDialog } from '../../ui/dialog';
import { downloadJSON } from '../../data/backup';
import {
  getPin, setPin, removePin, tryUnlock, getLockMinutes, setLockMinutes, encryptedBackup,
  folderSupported, getAutoConfig, setAutoConfig, chooseFolder, writeFolderBackup, folderPermission, type AutoBackupConfig,
} from './service';
import { watchLock } from './lock';

const LOCK_OPTIONS: Array<[number, string]> = [[0, 'Apenas salgo de la app'], [1, 'Después de 1 minuto'], [5, 'Después de 5 minutos'], [15, 'Después de 15 minutos'], [-1, 'Solo al abrir la app']];

export class FpSecurity extends LitElement {
  static properties = { hasPin: { state: true }, lockMin: { state: true }, auto: { state: true }, perm: { state: true }, busy: { state: true }, pinForm: { state: true }, err: { state: true } };
  declare hasPin: boolean;
  declare lockMin: number;
  declare auto: AutoBackupConfig | null;
  declare perm: string;
  declare busy: boolean;
  declare pinForm: 'new' | 'change' | null;
  declare err: string;
  constructor() {
    super();
    this.hasPin = false;
    this.lockMin = 5;
    this.auto = null;
    this.perm = 'none';
    this.busy = false;
    this.pinForm = null;
    this.err = '';
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
  }
  private async load() {
    this.hasPin = !!(await getPin());
    this.lockMin = await getLockMinutes();
    this.auto = await getAutoConfig();
    this.perm = folderSupported() ? await folderPermission(false) : 'none';
  }

  /* ───────── PIN ───────── */
  private async savePin(e: Event) {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '';
    this.err = '';
    if (this.pinForm === 'change') {
      const r = await tryUnlock(val('cur'));
      if (!r.ok) return void (this.err = r.waitMs ? 'Demasiados intentos, esperá un momento.' : 'El PIN actual no es correcto.');
    }
    const a = val('a'), b = val('b');
    if (!/^\d{4,8}$/.test(a)) return void (this.err = 'El PIN tiene que tener entre 4 y 8 números.');
    if (a !== b) return void (this.err = 'Los PIN no coinciden.');
    if (/^(\d)\1+$/.test(a) || '0123456789'.includes(a) || '9876543210'.includes(a)) return void (this.err = 'Elegí un PIN menos fácil de adivinar (no 1111 ni 1234).');
    await setPin(a);
    this.pinForm = null;
    watchLock();
    toast('PIN guardado', 'success');
    this.load();
  }
  private async onRemovePin() {
    const pin = await passwordDialog({ title: 'Quitar el PIN', message: 'Ingresá tu PIN actual para quitarlo.', confirmLabel: 'Quitar' });
    if (pin == null) return;
    const r = await tryUnlock(pin);
    if (!r.ok) return toast('PIN incorrecto', 'danger');
    await removePin();
    toast('PIN quitado', 'success');
    this.load();
  }

  /* ───────── Backups ───────── */
  private async onEncryptedBackup() {
    const pw = await passwordDialog({ title: 'Backup cifrado', message: 'Elegí una contraseña de al menos 8 caracteres. Sin ella el backup no se puede abrir: guardala en un lugar seguro.', confirm: true, minLength: 8, confirmLabel: 'Descargar' });
    if (pw == null) return;
    this.busy = true;
    try {
      const { file, backup } = await encryptedBackup(pw);
      downloadJSON(file, `finanzas-backup-cifrado_${backup.exportedAt.slice(0, 10)}.json`);
      const { setSetting } = await import('../../data/settings');
      await setSetting('lastBackupAt', backup.exportedAt);
      toast('Backup cifrado descargado', 'success');
    } finally {
      this.busy = false;
    }
  }
  private async onChooseFolder() {
    try {
      const name = await chooseFolder();
      if ((await getAutoConfig()).encrypt && !(await getAutoConfig()).password) await this.askAutoPassword();
      const r = await writeFolderBackup(true);
      toast(r.ok ? `Carpeta "${name}" lista. Primer backup guardado.` : r.error, r.ok ? 'success' : 'warning');
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) toast('No se pudo usar esa carpeta', 'danger');
    }
    this.load();
  }
  private async askAutoPassword(): Promise<boolean> {
    const pw = await passwordDialog({
      title: 'Contraseña de los backups automáticos',
      message: 'Se usa para cifrar las copias de la carpeta (por ejemplo si está en Google Drive). Queda guardada solo en esta PC; anotala para poder abrir el backup en otro dispositivo.',
      confirm: true, minLength: 8, confirmLabel: 'Guardar',
    });
    if (pw == null) return false;
    await setAutoConfig({ password: pw, encrypt: true });
    return true;
  }
  private async onRunNow() {
    this.busy = true;
    const r = await writeFolderBackup(true);
    this.busy = false;
    toast(r.ok ? `Backup guardado: ${r.file}` : r.error, r.ok ? 'success' : 'danger');
    this.load();
  }
  private async set(patch: Partial<AutoBackupConfig>) {
    if (patch.encrypt && !(this.auto?.password) && !(await this.askAutoPassword())) return this.load();
    await setAutoConfig(patch);
    this.load();
  }
  private async onStopAuto() {
    if (!(await confirmDialog({ title: 'Desactivar backups automáticos', message: 'Los archivos que ya se guardaron quedan en la carpeta.', confirmLabel: 'Desactivar' }))) return;
    await setAutoConfig({ enabled: false });
    this.load();
  }

  render() {
    const a = this.auto;
    return html`<div class="page narrow">
      <div class="page-header"><div><h1>Seguridad y backups</h1><p class="sub">Protegé el acceso a la app y guardá copias de tus datos</p></div></div>

      <section class="card">
        <div class="card-head"><h2>${icon('shield', 18)} Bloqueo con PIN</h2>${this.hasPin ? html`<span class="badge success">Activado</span>` : html`<span class="badge">Desactivado</span>`}</div>
        <p class="small muted">Pide un PIN para abrir la app en este dispositivo. Útil en el celular. El PIN no se puede recuperar: si lo olvidás, hay que borrar los datos del dispositivo y restaurar un backup.</p>
        ${this.pinForm
          ? html`<form class="pf" @submit=${this.savePin}>
              ${this.pinForm === 'change' ? html`<input name="cur" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN actual" />` : nothing}
              <input name="a" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="Nuevo PIN (4 a 8 números)" />
              <input name="b" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="Repetí el PIN" />
              ${this.err ? html`<p class="error">${this.err}</p>` : nothing}
              <div class="row"><button class="btn primary" type="submit">Guardar PIN</button><button class="btn" type="button" @click=${() => { this.pinForm = null; this.err = ''; }}>Cancelar</button></div>
            </form>`
          : html`<div class="row">
              ${this.hasPin
                ? html`<button class="btn" @click=${() => (this.pinForm = 'change')}>Cambiar PIN</button><button class="btn" @click=${this.onRemovePin}>Quitar PIN</button>`
                : html`<button class="btn primary" @click=${() => (this.pinForm = 'new')}>${icon('shield', 16)} Activar PIN</button>`}
            </div>`}
        ${this.hasPin
          ? html`<div class="field mt"><label for="lm">Volver a pedirlo</label>
              <select id="lm" @change=${async (e: Event) => { await setLockMinutes(Number((e.target as HTMLSelectElement).value)); this.load(); }}>
                ${LOCK_OPTIONS.map(([v, l]) => html`<option value=${v} ?selected=${this.lockMin === v}>${l}</option>`)}
              </select></div>`
          : nothing}
        <p class="small muted note">${icon('info', 14)} El PIN protege el acceso a la app. Los datos siguen guardados en el navegador de este dispositivo; para que nadie más los vea, usá también el bloqueo de pantalla del celular o la PC.</p>
      </section>

      <section class="card">
        <div class="card-head"><h2>${icon('download', 18)} Backup cifrado</h2></div>
        <p class="small muted">Igual que el backup de Ajustes, pero protegido con contraseña: conviene si lo vas a guardar en Drive, mandar por mail o pasar al celular. Para restaurarlo, se importa desde Ajustes y la app pide la contraseña.</p>
        <button class="btn primary" ?disabled=${this.busy} @click=${this.onEncryptedBackup}>${icon('download', 16)} Descargar backup cifrado</button>
      </section>

      <section class="card">
        <div class="card-head"><h2>${icon('repeat', 18)} Backup automático en una carpeta</h2>${a?.enabled && a.folderName ? html`<span class="badge success">Activo</span>` : nothing}</div>
        ${!folderSupported()
          ? html`<p class="small muted">Disponible en la PC con Chrome o Edge. En el celular usá "Exportar backup" o el backup cifrado.</p>`
          : html`<p class="small muted">Cada vez que abrís la app en esta PC guarda un backup en la carpeta que elijas (uno por día). <b>Tip:</b> si elegís una carpeta de Google Drive para PC, la copia queda en la nube y la podés importar en el celular.</p>
            ${a?.folderName
              ? html`<dl class="st">
                  <div><dt>Carpeta</dt><dd>${a.folderName}</dd></div>
                  <div><dt>Último backup automático</dt><dd>${a.lastRun ? formatDateTime(a.lastRun) : 'todavía no'}</dd></div>
                  <div><dt>Cifrado</dt><dd>${a.encrypt && a.password ? 'Sí, con contraseña' : 'No'}</dd></div>
                </dl>
                ${this.perm === 'prompt' ? html`<p class="warn small">${icon('alert', 14)} El navegador pide confirmar el permiso de la carpeta: tocá "Hacer backup ahora".</p>` : nothing}
                ${a.lastError ? html`<p class="error small">Último error: ${a.lastError}</p>` : nothing}
                <div class="form-grid">
                  <div class="field"><label for="ev">Frecuencia</label>
                    <select id="ev" @change=${(e: Event) => this.set({ everyDays: Number((e.target as HTMLSelectElement).value) })}>
                      ${[[1, 'Todos los días'], [3, 'Cada 3 días'], [7, 'Una vez por semana']].map(([v, l]) => html`<option value=${v} ?selected=${a.everyDays === v}>${l}</option>`)}
                    </select></div>
                  <div class="field"><label for="enc">Cifrar las copias</label>
                    <select id="enc" @change=${(e: Event) => this.set({ encrypt: (e.target as HTMLSelectElement).value === '1' })}>
                      <option value="1" ?selected=${a.encrypt}>Sí (recomendado si la carpeta está en la nube)</option>
                      <option value="0" ?selected=${!a.encrypt}>No</option>
                    </select></div>
                </div>
                <div class="row mt">
                  <button class="btn primary" ?disabled=${this.busy} @click=${this.onRunNow}>${icon('download', 16)} Hacer backup ahora</button>
                  <button class="btn" @click=${this.onChooseFolder}>Cambiar carpeta</button>
                  ${a.encrypt ? html`<button class="btn" @click=${() => this.askAutoPassword().then(() => this.load())}>Cambiar contraseña</button>` : nothing}
                  ${a.enabled ? html`<button class="btn" @click=${this.onStopAuto}>Desactivar</button>` : html`<button class="btn" @click=${() => this.set({ enabled: true })}>Activar</button>`}
                </div>`
              : html`<button class="btn primary" @click=${this.onChooseFolder}>${icon('plus', 16)} Elegir carpeta</button>`}`}
      </section>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      section.card { margin-bottom: 16px; display: flex; flex-direction: column; gap: 10px; }
      .card-head h2 { display: inline-flex; align-items: center; gap: 8px; }
      .pf { display: flex; flex-direction: column; gap: 8px; max-width: 320px; }
      .mt { margin-top: 6px; }
      .note { display: flex; gap: 6px; align-items: flex-start; background: var(--surface-2); border-radius: 10px; padding: 8px 10px; margin: 4px 0 0; }
      .note svg { flex: none; margin-top: 2px; }
      .warn { color: var(--c-warning); display: flex; gap: 6px; align-items: center; margin: 0; }
      .st { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 16px; margin: 0; }
      .st dt { font-size: 12px; color: var(--text-3); }
      .st dd { margin: 0; font-weight: 600; }
    `,
  ];
}
customElements.define('fp-security', FpSecurity);
