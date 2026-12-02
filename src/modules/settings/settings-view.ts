import { LitElement, html, css } from 'lit';
import { getSettings, setSetting, type Settings } from '../../data/settings';
import { createBackup, backupFileName, downloadJSON, validateBackup, restoreBackup } from '../../data/backup';
import { getStorageStatus, requestPersistence, formatBytes, type StorageStatus } from '../../data/storage';
import { recentAudit, type AuditEntry } from '../../data/audit';
import { CURRENT_SCHEMA_VERSION } from '../../data/schema';
import { formatMoney, parseMoney } from '../../core/money';
import { formatDateTime } from '../../core/dates';
import { on, toast } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog, passwordDialog, choiceDialog } from '../../ui/dialog';
import { planMerge } from '../../data/merge';
import { isEncryptedFile, decryptText, WrongPasswordError } from '../../core/crypto';
import { registry } from '../../app/registry';

const ACTION_LABEL: Record<string, string> = {
  create: 'Alta',
  update: 'Modificación',
  delete: 'Baja',
  restore: 'Restauración',
  import: 'Importación de backup',
  merge: 'Backup combinado',
};

const SETTING_LABEL: Record<string, string> = {
  userName: 'Nombre',
  theme: 'Tema',
  minCushion: 'Colchón mínimo',
  projectionHorizonMonths: 'Horizonte de proyección',
  assumedMonthlyInflation: 'Inflación mensual supuesta',
  backupReminderDays: 'Recordatorio de backup',
  variableSpendMode: 'Gasto variable (modo)',
  variableSpendManual: 'Gasto variable mensual',
  defaultRateType: 'Cotización para valuar',
  baseCurrency: 'Moneda base',
};

export async function exportBackupNow(): Promise<void> {
  const b = await createBackup();
  downloadJSON(b, backupFileName(b));
  await setSetting('lastBackupAt', b.exportedAt);
}

export class FpSettings extends LitElement {
  static properties = {
    s: { state: true },
    storage: { state: true },
    audit: { state: true },
    busy: { state: true },
  };
  declare s: Settings;
  declare storage: StorageStatus | null;
  declare audit: AuditEntry[];
  declare busy: boolean;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.s = getSettings();
    this.storage = null;
    this.audit = [];
    this.busy = false;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.refresh();
    const r = () => this.refresh();
    this.unsubs = [on('settings:changed', r), on('data:replaced', r), on('data:changed', r)];
  }
  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }

  private async refresh() {
    this.s = getSettings();
    [this.storage, this.audit] = await Promise.all([getStorageStatus(), recentAudit(20)]);
  }

  private async save<K extends keyof Settings>(key: K, value: Settings[K]) {
    if (this.s[key] === value) return;
    await setSetting(key, value);
    toast('Cambios guardados', 'success');
  }

  private onMoney(e: Event, key: 'minCushion' | 'variableSpendManual') {
    const input = e.target as HTMLInputElement;
    const v = parseMoney(input.value);
    if (v == null || v < 0) {
      toast('Importe inválido. Ejemplo: 500.000', 'warning');
      input.value = formatMoney(this.s[key], 'ARS', { symbol: false });
      return;
    }
    input.value = formatMoney(v, 'ARS', { symbol: false });
    this.save(key, v);
  }

  private onNumber(e: Event, key: 'projectionHorizonMonths' | 'assumedMonthlyInflation' | 'backupReminderDays', min: number, max: number) {
    const input = e.target as HTMLInputElement;
    const v = Number(input.value.replace(',', '.'));
    if (!Number.isFinite(v) || v < min || v > max) {
      toast(`Ingresá un valor entre ${min} y ${max}`, 'warning');
      input.value = String(this.s[key]);
      return;
    }
    this.save(key, v);
  }

  private async onExport() {
    this.busy = true;
    try {
      await exportBackupNow();
      toast('Backup descargado', 'success');
    } catch (e) {
      console.error(e);
      toast('No se pudo generar el backup', 'danger');
    } finally {
      this.busy = false;
    }
  }

  private async mergeImport(backup: import('../../data/backup').BackupFile) {
    this.busy = true;
    try {
      const plan = await planMerge(backup);
      const t = plan.totals;
      const NAMES: Record<string, string> = { transactions: 'movimientos', accounts: 'cuentas', categories: 'categorías', rules: 'recurrentes', cards: 'tarjetas', budgets: 'presupuestos', goals: 'objetivos', documents: 'documentos', categoryRules: 'reglas de categoría', loans: 'préstamos', installmentPlans: 'compras en cuotas' };
      const lines = Object.entries(plan.stats)
        .filter(([n, s]) => NAMES[n] && (s.added || s.updated))
        .map(([n, s]) => `• ${NAMES[n]}: ${[s.added ? `${s.added} nuevos` : '', s.updated ? `${s.updated} actualizados` : ''].filter(Boolean).join(', ')}`);
      const uni = Object.entries(plan.unified).filter(([n]) => n === 'accounts' || n === 'categories' || n === 'rules' || n === 'cards');
      const msg = [
        !t.added && !t.updated ? 'El backup no trae nada nuevo para este dispositivo.' : `Se van a sumar ${t.added} registros y actualizar ${t.updated}.`,
        ...lines,
        t.kept ? `Se conservan ${t.kept} registros de este dispositivo porque son más nuevos.` : '',
        uni.length ? `Se reconocen como iguales por tener el mismo nombre: ${uni.map(([n, v]) => `${v.length} ${NAMES[n]}`).join(', ')}${plan.unified.accounts?.length ? ` (${plan.unified.accounts.slice(0, 4).join(', ')}${plan.unified.accounts.length > 4 ? '…' : ''})` : ''}.` : '',
        'Antes se descarga un backup de este dispositivo, por seguridad.',
      ].filter(Boolean).join('\n');
      this.busy = false;
      if (!t.added && !t.updated) return toast('El backup no trae nada nuevo', 'info');
      if (!(await confirmDialog({ title: 'Combinar backup', message: msg, confirmLabel: 'Combinar' }))) return;
      this.busy = true;
      await exportBackupNow();
      await plan.apply();
      toast(`Backup combinado: ${t.added} nuevos, ${t.updated} actualizados`, 'success');
    } catch (err) {
      console.error(err);
      toast('No se pudo combinar. No se modificó ningún dato.', 'danger');
    } finally {
      this.busy = false;
    }
  }

  private async onImportFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      toast('El archivo no es un JSON válido', 'danger');
      return;
    }
    if (isEncryptedFile(raw)) {
      const enc = raw;
      let opened = false;
      while (!opened) {
        const pw = await passwordDialog({ title: 'Backup cifrado', message: 'Este backup está protegido. Ingresá la contraseña con la que se creó.', confirmLabel: 'Abrir' });
        if (pw == null) return;
        try {
          raw = JSON.parse(await decryptText(enc, pw));
          opened = true;
        } catch (err) {
          if (err instanceof WrongPasswordError) toast('Contraseña incorrecta', 'danger');
          else return void toast('No se pudo abrir el backup cifrado', 'danger');
        }
      }
    }
    const v = validateBackup(raw);
    if (!v.ok) {
      toast(v.error, 'danger');
      return;
    }
    const total = Object.values(v.backup.counts ?? {}).reduce((a, b) => a + b, 0);
    const mode = await choiceDialog({
      title: 'Importar backup',
      message: `Backup del ${formatDateTime(v.backup.exportedAt)} con ${total} registros. ¿Qué querés hacer con los datos de este dispositivo?`,
      choices: [
        { value: 'merge', primary: true, label: 'Combinar con lo que hay acá', detail: 'Suma lo nuevo de cada lado y, si algo cambió en los dos, queda lo más reciente. Ideal para pasar datos entre la PC y el celular.' },
        { value: 'replace', danger: true, label: 'Reemplazar todo', detail: 'Este dispositivo queda igual al backup. Lo que cargaste acá y no está en el backup se pierde.' },
      ],
    });
    if (!mode) return;
    if (mode === 'merge') return this.mergeImport(v.backup);
    const ok = await confirmDialog({
      title: 'Restaurar backup',
      message:
        `Backup del ${formatDateTime(v.backup.exportedAt)} con ${total} registros.\n\n` +
        'Esto REEMPLAZA todos los datos actuales de este dispositivo. ' +
        'Antes de restaurar se descargará automáticamente un backup de los datos actuales, por seguridad.',
      confirmLabel: 'Restaurar',
      danger: true,
    });
    if (!ok) return;
    this.busy = true;
    try {
      await exportBackupNow();
      await restoreBackup(v.backup);
      toast('Backup restaurado correctamente', 'success');
    } catch (err) {
      console.error(err);
      toast('Falló la restauración. No se modificó ningún dato.', 'danger');
    } finally {
      this.busy = false;
    }
  }

  private async onPersist() {
    const ok = await requestPersistence();
    toast(ok ? 'Almacenamiento protegido activado' : 'El navegador no lo permitió todavía. Instalá la app o usala más seguido y reintentá.', ok ? 'success' : 'warning');
    this.refresh();
  }

  private describe(a: AuditEntry): string {
    if (a.table === 'settings') return `${SETTING_LABEL[a.recordId] ?? a.recordId}`;
    if (a.table === 'system') return 'Datos completos';
    return `${a.table}`;
  }

  render() {
    const s = this.s;
    const st = this.storage;
    return html`
      <div class="page">
        <div class="page-header">
          <div><h1>Ajustes</h1><p class="sub">Preferencias, backup y estado de los datos</p></div>
        </div>

        <div class="grid">
          ${(() => {
            const extra = registry.nav().filter((n) => !n.mobile);
            return extra.length
              ? html`<section class="card span-12 more">
                  <div class="card-head"><h2>Más secciones</h2></div>
                  <div class="links">${extra.map((n) => html`<a class="btn" href="#${n.path}">${icon(n.icon, 17)} ${n.label}</a>`)}</div>
                </section>`
              : null;
          })()}

          <section class="card span-6">
            <div class="card-head"><h2>General</h2></div>
            <div class="form-grid">
              <div class="field">
                <label for="name">Tu nombre</label>
                <input id="name" .value=${s.userName} placeholder="Cómo te saluda la app" @change=${(e: Event) => this.save('userName', (e.target as HTMLInputElement).value.trim())} />
              </div>
              <div class="field">
                <label for="theme">Tema</label>
                <select id="theme" @change=${(e: Event) => this.save('theme', (e.target as HTMLSelectElement).value as Settings['theme'])}>
                  <option value="auto" ?selected=${s.theme === 'auto'}>Automático</option>
                  <option value="light" ?selected=${s.theme === 'light'}>Claro</option>
                  <option value="dark" ?selected=${s.theme === 'dark'}>Oscuro</option>
                </select>
              </div>
            </div>
          </section>

          <section class="card span-6">
            <div class="card-head"><h2>Proyecciones</h2><a class="hint" href="#/flujo">Ver flujo de fondos</a></div>
            <div class="form-grid">
              <div class="field">
                <label for="cushion">Colchón mínimo ($)</label>
                <input id="cushion" inputmode="decimal" .value=${formatMoney(s.minCushion, 'ARS', { symbol: false })} @change=${(e: Event) => this.onMoney(e, 'minCushion')} />
                <span class="help">Saldo que nunca querés tocar.</span>
              </div>
              <div class="field">
                <label for="infl">Inflación mensual supuesta (%)</label>
                <input id="infl" inputmode="decimal" .value=${String(s.assumedMonthlyInflation)} @change=${(e: Event) => this.onNumber(e, 'assumedMonthlyInflation', 0, 50)} />
                <span class="help">Para proyectar montos que ajustan.</span>
              </div>
              <div class="field">
                <label for="vm">Gasto variable mensual</label>
                <select id="vm" @change=${(e: Event) => this.save('variableSpendMode', (e.target as HTMLSelectElement).value as Settings['variableSpendMode'])}>
                  <option value="auto" ?selected=${s.variableSpendMode === 'auto'}>Automático (promedio 3 meses)</option>
                  <option value="manual" ?selected=${s.variableSpendMode === 'manual'}>Lo indico yo</option>
                </select>
                <span class="help">Súper, salidas, nafta… lo que no está en Recurrentes ni en cuotas.</span>
              </div>
              ${s.variableSpendMode === 'manual'
                ? html`<div class="field">
                    <label for="vmm">Gasto variable por mes ($)</label>
                    <input id="vmm" inputmode="decimal" .value=${formatMoney(s.variableSpendManual, 'ARS', { symbol: false })} @change=${(e: Event) => this.onMoney(e, 'variableSpendManual')} />
                  </div>`
                : null}
              <div class="field">
                <label for="hz">Horizonte (meses)</label>
                <input id="hz" inputmode="numeric" .value=${String(s.projectionHorizonMonths)} @change=${(e: Event) => this.onNumber(e, 'projectionHorizonMonths', 3, 60)} />
              </div>
            </div>
          </section>

          <section class="card span-8">
            <div class="card-head"><h2>Backup</h2>
              ${s.lastBackupAt ? html`<span class="hint">Último: ${formatDateTime(s.lastBackupAt)}</span>` : html`<span class="badge warning">Sin backups</span>`}
            </div>
            <p class="muted small explain">
              Tus datos viven solo en este navegador. El backup descarga <strong>todo</strong> (incluido el historial) en un archivo JSON.
              Guardalo en Drive o similar. También sirve para pasar los datos entre la PC y el celular: exportás en uno e importás en el otro eligiendo <strong>Combinar</strong>, así no se pierde lo que cargaste en cada uno.
            </p>
            <div class="row">
              <button class="btn primary" ?disabled=${this.busy} @click=${this.onExport}>${icon('download', 17)} Exportar backup</button>
              <label class="btn ${this.busy ? 'disabled' : ''}">
                ${icon('upload', 17)} Importar backup
                <input type="file" accept="application/json,.json" hidden ?disabled=${this.busy} @change=${this.onImportFile} />
              </label>
            </div>
            <p class="small muted">¿Querés un backup con contraseña, automático en una carpeta o bloquear la app con PIN? <a href="#/seguridad">Seguridad y backups</a></p>
            <div class="field remind">
              <label for="rem">Recordarme hacer backup cada (días)</label>
              <input id="rem" inputmode="numeric" .value=${String(s.backupReminderDays)} @change=${(e: Event) => this.onNumber(e, 'backupReminderDays', 1, 90)} />
            </div>
          </section>

          <section class="card span-4">
            <div class="card-head"><h2>Almacenamiento</h2></div>
            <div class="stack">
              <div class="row between">
                <span>Protegido contra borrado</span>
                ${st == null ? html`<span class="badge">…</span>` : st.persisted ? html`<span class="badge success">Activo</span>` : html`<span class="badge warning">Inactivo</span>`}
              </div>
              <div class="row between"><span>Espacio usado</span><span class="num muted">${formatBytes(st?.usageBytes ?? null)}</span></div>
              <div class="row between"><span>Versión de esquema</span><span class="num muted">${CURRENT_SCHEMA_VERSION}</span></div>
              ${st && !st.persisted ? html`<button class="btn" @click=${this.onPersist}>${icon('shield', 17)} Activar protección</button>` : null}
            </div>
          </section>

          <section class="card span-12">
            <div class="card-head"><h2>Historial de cambios</h2><span class="hint">Nada se borra: todo queda registrado</span></div>
            ${this.audit.length
              ? html`<div class="table-wrap"><table>
                  <thead><tr><th>Fecha</th><th>Acción</th><th>Qué</th><th>Valor</th></tr></thead>
                  <tbody>
                    ${this.audit.map(
                      (a) => html`<tr>
                        <td class="num nowrap">${formatDateTime(a.at)}</td>
                        <td>${ACTION_LABEL[a.action] ?? a.action}</td>
                        <td>${this.describe(a)}</td>
                        <td class="muted val">${a.table === 'settings' ? this.fmtValue(a.recordId, a.after) : ''}</td>
                      </tr>`,
                    )}
                  </tbody>
                </table></div>`
              : html`<p class="empty">Todavía no hay cambios registrados.</p>`}
          </section>
        </div>
      </div>
    `;
  }

  private fmtValue(key: string, v: unknown): string {
    if ((key === 'minCushion' || key === 'variableSpendManual') && typeof v === 'number') return formatMoney(v);
    if (key === 'variableSpendMode') return v === 'manual' ? 'Manual' : 'Automático';
    if (key === 'assumedMonthlyInflation') return `${v} %`;
    if (key === 'projectionHorizonMonths') return `${v} meses`;
    if (key === 'backupReminderDays') return `${v} días`;
    if (key === 'theme') return ({ auto: 'Automático', light: 'Claro', dark: 'Oscuro' } as Record<string, string>)[String(v)] ?? String(v);
    return String(v ?? '');
  }

  static styles = [
    sharedStyles,
    css`
      .between { justify-content: space-between; }
      .links { display: flex; gap: 8px; flex-wrap: wrap; }
      .explain { margin-bottom: 14px; max-width: 640px; }
      .remind { margin-top: 16px; max-width: 280px; }
      label.btn { position: relative; }
      label.btn.disabled { opacity: 0.5; pointer-events: none; }
      .table-wrap { overflow-x: auto; }
      .nowrap { white-space: nowrap; }
      .val { max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
    `,
  ];
}

customElements.define('fp-settings', FpSettings);
