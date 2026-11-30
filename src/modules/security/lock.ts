import { LitElement, html, css, nothing } from 'lit';
import { icon } from '../../ui/icons';
import { getDB } from '../../data/db';
import { getPin, tryUnlock, lockWait, getLockMinutes } from './service';
import { getLocal } from '../../data/local';

/** Pantalla de bloqueo con PIN (tapa toda la app). */
export class FpLock extends LitElement {
  static properties = { pin: { state: true }, msg: { state: true }, wait: { state: true }, forgot: { state: true }, busy: { state: true } };
  declare pin: string;
  declare msg: string;
  declare wait: number;
  declare forgot: boolean;
  declare busy: boolean;
  private len = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onKey = (e: KeyboardEvent) => {
    if (this.forgot) return;
    if (/^\d$/.test(e.key)) this.press(e.key);
    else if (e.key === 'Backspace') this.pin = this.pin.slice(0, -1);
    else if (e.key === 'Enter') this.submit();
  };
  constructor() {
    super();
    this.pin = '';
    this.msg = '';
    this.wait = 0;
    this.forgot = false;
    this.busy = false;
  }
  async connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this.onKey);
    this.len = (await getLocal<number>('pinLen')) ?? 0;
    this.setWait(await lockWait());
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this.onKey);
    if (this.timer) clearInterval(this.timer);
  }
  private setWait(ms: number) {
    this.wait = Math.ceil(ms / 1000);
    if (this.timer) clearInterval(this.timer);
    if (this.wait > 0) this.timer = setInterval(() => (this.wait = Math.max(0, this.wait - 1)), 1000);
  }
  private press(d: string) {
    if (this.wait || this.busy || this.pin.length >= 8) return;
    this.pin += d;
    this.msg = '';
    if (this.len && this.pin.length === this.len) this.submit();
  }
  private async submit() {
    if (this.pin.length < 4 || this.busy) return;
    this.busy = true;
    const r = await tryUnlock(this.pin);
    this.busy = false;
    this.pin = '';
    if (r.ok) {
      this.dispatchEvent(new CustomEvent('unlocked'));
      return;
    }
    this.setWait(r.waitMs);
    this.msg = r.waitMs ? 'Demasiados intentos. Esperá un momento.' : `PIN incorrecto${r.left ? ` · te quedan ${r.left} intentos antes de una espera` : ''}`;
    const dots = this.renderRoot.querySelector('.dots');
    dots?.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }], { duration: 250 });
  }
  private async wipe() {
    const input = this.renderRoot.querySelector<HTMLInputElement>('#wipe');
    if (input?.value.trim().toUpperCase() !== 'BORRAR') {
      this.msg = 'Escribí BORRAR para confirmar.';
      return;
    }
    getDB().close();
    await getDB().delete();
    location.reload();
  }
  render() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
    const n = Math.max(4, this.len || this.pin.length);
    return html`<div class="wrap" role="dialog" aria-modal="true" aria-label="App bloqueada">
      <div class="logo">${icon('wallet', 26)}</div>
      ${this.forgot
        ? html`<h1>¿Olvidaste el PIN?</h1>
            <p class="sub">Por seguridad no se puede recuperar. Podés borrar los datos de este dispositivo y restaurar tu último backup desde Ajustes.</p>
            <p class="sub"><b>Se borra todo lo que no esté en un backup.</b> Escribí BORRAR para confirmar.</p>
            <input id="wipe" autocomplete="off" placeholder="BORRAR" />
            ${this.msg ? html`<p class="err">${this.msg}</p>` : nothing}
            <div class="row"><button class="ghost" @click=${() => { this.forgot = false; this.msg = ''; }}>Volver</button><button class="danger" @click=${this.wipe}>Borrar datos de este dispositivo</button></div>`
        : html`<h1>Ingresá tu PIN</h1>
            <div class="dots" aria-live="polite" aria-label="${this.pin.length} dígitos ingresados">${Array.from({ length: n }, (_, i) => html`<span class=${i < this.pin.length ? 'on' : ''}></span>`)}</div>
            <p class="err">${this.wait ? `Esperá ${this.wait} s` : this.msg}</p>
            <div class="pad">${keys.map((k) => (k === '' ? html`<span></span>` : html`<button ?disabled=${!!this.wait} aria-label=${k === '⌫' ? 'Borrar' : k} @click=${() => (k === '⌫' ? (this.pin = this.pin.slice(0, -1)) : this.press(k))}>${k}</button>`))}</div>
            ${!this.len ? html`<button class="enter" ?disabled=${this.pin.length < 4 || !!this.wait} @click=${this.submit}>Entrar</button>` : nothing}
            <button class="link" @click=${() => (this.forgot = true)}>Olvidé el PIN</button>`}
    </div>`;
  }
  static styles = css`
    :host { position: fixed; inset: 0; z-index: 1000; background: var(--bg); display: grid; place-items: center; font-family: inherit; color: var(--text); }
    .wrap { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 24px; max-width: 360px; width: 100%; text-align: center; }
    .logo { width: 54px; height: 54px; border-radius: 16px; background: var(--c-primary); color: var(--c-on-primary); display: grid; place-items: center; }
    h1 { font-size: 20px; margin: 4px 0 0; }
    .sub { color: var(--text-2); font-size: 14px; margin: 0; }
    .dots { display: flex; gap: 12px; margin: 8px 0 0; }
    .dots span { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--text-3); }
    .dots span.on { background: var(--c-primary); border-color: var(--c-primary); }
    .err { color: var(--c-danger); font-size: 13px; min-height: 18px; margin: 0; }
    .pad { display: grid; grid-template-columns: repeat(3, 72px); gap: 14px; }
    .pad button { width: 72px; height: 72px; border-radius: 50%; border: 1px solid var(--border); background: var(--surface); color: var(--text); font: inherit; font-size: 24px; font-weight: 600; cursor: pointer; }
    .pad button:active { background: var(--c-primary-soft); }
    .pad button:disabled { opacity: 0.4; }
    .enter, .danger, .ghost { font: inherit; font-weight: 600; border-radius: 12px; padding: 11px 18px; cursor: pointer; border: 1px solid var(--border); }
    .enter { background: var(--c-primary); color: var(--c-on-primary); border-color: var(--c-primary); min-width: 160px; }
    .enter:disabled { opacity: 0.5; }
    .danger { background: var(--c-danger); color: #fff; border-color: var(--c-danger); }
    .ghost { background: var(--surface); color: var(--text); }
    .row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
    .link { border: 0; background: none; color: var(--text-3); font: inherit; font-size: 13px; cursor: pointer; text-decoration: underline; }
    input { font: inherit; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; width: 100%; text-align: center; background: var(--surface); color: var(--text); }
  `;
}
customElements.define('fp-lock', FpLock);

let shown: Promise<void> | null = null;

/** Muestra el bloqueo (si hay PIN) y resuelve al desbloquear. */
export function lockNow(): Promise<void> {
  if (shown) return shown;
  shown = (async () => {
    if (!(await getPin())) return;
    const el = document.createElement('fp-lock');
    document.body.appendChild(el);
    (document.activeElement as HTMLElement | null)?.blur?.();
    await new Promise<void>((r) => el.addEventListener('unlocked', () => r(), { once: true }));
    el.remove();
  })().finally(() => (shown = null));
  return shown;
}

let watching = false;
/** Vuelve a bloquear tras inactividad o al volver a la app después de un rato. */
export function watchLock(): void {
  if (watching) return;
  watching = true;
  let last = Date.now();
  let hiddenAt = 0;
  const bump = () => (last = Date.now());
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const min = await getLockMinutes();
    if (min >= 0 && hiddenAt && Date.now() - hiddenAt >= min * 60_000) void lockNow().then(bump);
  });
  setInterval(async () => {
    const min = await getLockMinutes();
    if (min > 0 && Date.now() - last >= min * 60_000 && !document.hidden) void lockNow().then(bump);
  }, 20_000);
}
