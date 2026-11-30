import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate } from '../../core/dates';
import { getSettings, setSetting } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { PROFILES, QUESTIONNAIRE, profileFromAnswers, type ProfileId } from '../../core/advisor/profiles';
import { GLOSSARY } from '../../core/advisor/glossary';
import { instrument } from '../../core/instruments';
import type { Recommendation, Priority } from '../../core/advisor/engine';
import { runAdvisor, type AdvisorData } from './service';

const PRIO: Record<Priority, { label: string; cls: string }> = {
  alta: { label: 'Prioridad alta', cls: 'danger' },
  media: { label: 'Prioridad media', cls: 'warning' },
  baja: { label: 'Sugerencia', cls: 'info' },
};
const CAT: Record<Recommendation['category'], string> = { liquidez: 'Liquidez', emergencia: 'Emergencia', deuda: 'Deudas', inversion: 'Inversión', objetivos: 'Objetivos', riesgo: 'Riesgo', datos: 'Datos' };
const pct = (x: number | null, d = 1) => (x == null ? '—' : `${x.toLocaleString('es-AR', { maximumFractionDigits: d })}%`);
const months = (x: number) => `${x.toLocaleString('es-AR', { maximumFractionDigits: 1 })} meses`;

export const DISCLAIMER = 'El asesor analiza tus datos y sugiere; no decide ni ejecuta nada. Las tasas y supuestos cambian: verificá antes de operar. No reemplaza el consejo de un profesional matriculado.';

export function recCard(r: Recommendation, open: boolean, toggle: () => void) {
  const p = PRIO[r.priority];
  return html`<article class="rec ${r.priority}">
    <div class="rh"><span class="badge ${p.cls}">${p.label}</span><span class="cat">${CAT[r.category]}</span></div>
    <h3>${r.title}</h3>
    <p>${r.message}</p>
    ${r.action ? html`<p class="act">${icon('check', 15)} <b>Qué podrías hacer:</b> ${r.action}</p>` : nothing}
    <button class="why-btn" aria-expanded=${open} @click=${toggle}>${open ? 'Ocultar explicación' : '¿Por qué?'}</button>
    ${open
      ? html`<div class="why">
          <p>${r.why}</p>
          ${r.data.length ? html`<dl>${r.data.map((d) => html`<div><dt>${d.label}</dt><dd>${d.value}</dd></div>`)}</dl>` : nothing}
          ${r.glossary?.length ? html`<p class="small">Conceptos: ${r.glossary.filter((g) => GLOSSARY[g]).map((g, i) => html`${i ? ', ' : ''}<a href="#/glosario?t=${g}">${GLOSSARY[g].term}</a>`)}</p>` : nothing}
        </div>`
      : nothing}
  </article>`;
}

export const recStyles = css`
  .rec { border: 1px solid var(--border); border-left: 4px solid var(--c-info); border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 7px; background: var(--surface); }
  .rec.alta { border-left-color: var(--c-danger); }
  .rec.media { border-left-color: var(--c-warning); }
  .rec h3 { font-size: 16px; margin: 0; }
  .rec p { margin: 0; line-height: 1.45; }
  .rh { display: flex; gap: 8px; align-items: center; }
  .cat { font-size: 12px; color: var(--text-3); }
  .act { font-size: 14px; color: var(--text-2); display: flex; gap: 6px; align-items: baseline; }
  .act svg { flex: none; color: var(--c-success); position: relative; top: 2px; }
  .why-btn { align-self: flex-start; border: 0; background: none; color: var(--c-primary); font: inherit; font-weight: 600; font-size: 14px; padding: 2px 0; cursor: pointer; }
  .why { background: var(--surface-2); border-radius: 10px; padding: 11px 13px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; }
  dl { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 6px 14px; margin: 0; }
  dt { font-size: 12px; color: var(--text-3); }
  dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
`;

/* ───────── Pantalla principal ───────── */
export class FpAdvisor extends LitElement {
  static properties = { d: { state: true }, open: { state: true }, err: { state: true } };
  declare d: AdvisorData | null;
  declare open: Set<string>;
  declare err: string | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.d = null;
    this.open = new Set();
    this.err = null;
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    const r = () => this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r), on('settings:changed', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    try {
      this.d = await runAdvisor();
      this.err = null;
    } catch (e) {
      this.err = e instanceof Error ? e.message : String(e);
    }
  }
  private toggle(id: string) {
    const s = new Set(this.open);
    s.has(id) ? s.delete(id) : s.add(id);
    this.open = s;
  }
  render() {
    if (this.err) return html`<div class="page"><p class="error">No se pudo calcular: ${this.err}</p></div>`;
    const d = this.d;
    if (!d) return html`<div class="page"><p class="muted">Analizando tu situación…</p></div>`;
    const { result: r, situation: s, assumptions: a, profile: p } = d;
    const dg = r.diagnosis;
    const totalLayers = r.layers.reduce((x, l) => x + l.amount, 0) || 1;
    const colors = ['var(--c-primary)', 'var(--c-success)', 'var(--c-danger)', 'var(--c-warning)', 'var(--c-info)'];
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Asesor financiero</h1><p class="sub">Diagnóstico y sugerencias según tus datos${p ? html` · perfil <b>${p.label.toLowerCase()}</b>` : ''}</p></div>
        <div class="row">
          <a class="btn" href="#/asesor/perfil">${icon('settings', 17)} ${p ? 'Cambiar perfil' : 'Definir perfil'}</a>
          <a class="btn" href="#/mercado">${icon('trend', 17)} Mercado</a>
        </div>
      </div>
      <p class="disc">${icon('info', 16)} ${DISCLAIMER}</p>

      <div class="grid">
        <section class="card span-12">
          <div class="card-head"><h2>Diagnóstico</h2><span class="hint">al ${formatDate(s.today)}</span></div>
          <div class="kpis">
            ${this.kpi('Disponible en pesos', money(s.liquidARS, 'ARS', { decimals: 'never' }), `${months(dg.liquidityMonths)} de gastos`)}
            ${this.kpi('Libre en 60 días', money(r.free60, 'ARS', { decimals: 'never' }), 'lo que no hace falta para pagos ni colchón')}
            ${this.kpi('Fondo de emergencia', months(dg.emergencyMonths), p ? `objetivo ${p.emergencyMonths} meses` : 'objetivo 3 a 6 meses', dg.emergencyMonths >= (p?.emergencyMonths ?? 6) ? 'pos' : dg.emergencyMonths < 3 ? 'neg' : '')}
            ${this.kpi('Tasa de ahorro', pct(dg.savingsRate, 0), html`${money(s.monthlySurplus, 'ARS', { decimals: 'never' })}/mes proyectado`, (dg.savingsRate ?? 0) < 0 ? 'neg' : (dg.savingsRate ?? 0) >= 15 ? 'pos' : '')}
            ${this.kpi('Cuotas de deudas', pct(dg.debtServiceRatio, 0), 'del ingreso mensual', (dg.debtServiceRatio ?? 0) > 30 ? 'neg' : '')}
            ${this.kpi('Ahorro en dólares', pct(dg.usdShare, 0), p ? `mínimo sugerido ${p.minUsdPct}%` : 'moneda dura')}
          </div>
        </section>

        <section class="card span-7">
          <div class="card-head"><h2>Recomendaciones</h2><span class="hint">${r.recommendations.length}</span></div>
          ${r.recommendations.length
            ? html`<div class="recs">${r.recommendations.map((x) => recCard(x, this.open.has(x.id), () => this.toggle(x.id)))}</div>`
            : html`<p class="empty">Todo en orden según tus datos. Volvé a mirar cuando cambie algo.</p>`}
        </section>

        <section class="card span-5">
          <div class="card-head"><h2>Cómo ordenar tu dinero</h2></div>
          <p class="small muted">Cada peso tiene un trabajo. Se cubre en este orden: primero lo que necesitás pronto, después la seguridad, después el crecimiento.</p>
          <div class="stack-bar">${r.layers.map((l, i) => (l.amount > 0 ? html`<span style="width:${(l.amount / totalLayers) * 100}%;background:${colors[i]}" title=${l.label}></span>` : nothing))}</div>
          <ol class="layers">
            ${r.layers.map((l, i) => html`<li>
              <div class="lh"><span class="dot" style="background:${colors[i]}"></span><strong>${l.label}</strong><span class="num">${money(l.amount, 'ARS', { decimals: 'never' })}</span></div>
              ${l.target ? html`<div class="small muted">meta ${money(l.target, 'ARS', { decimals: 'never' })}${l.amount < l.target ? ` · faltan ${money(l.target - l.amount, 'ARS', { decimals: 'never' })}` : ' · cubierta'}</div>` : nothing}
              <div class="small"><b>Dónde:</b> ${l.where}</div>
              <div class="small muted">${l.why}</div>
            </li>`)}
          </ol>
          ${r.longTermAllocation.length
            ? html`<div class="divider"></div>
              <h3 class="h3">Reparto sugerido del largo plazo (${p!.label.toLowerCase()})</h3>
              <div class="alloc">${r.longTermAllocation.map((x) => html`<div class="ar">
                <span>${x.label}</span><span class="muted small">${instrument(x.cls)?.currency === 'USD' ? 'USD' : 'ARS'} · riesgo ${instrument(x.cls)?.risk ?? '—'}/5</span><span class="num">${x.pct}%</span><span class="num">${money(x.amount, 'ARS', { decimals: 'never' })}</span>
              </div>`)}</div>
              <p class="small muted">Son porcentajes de referencia para tu perfil, no una orden de compra. El momento y el instrumento concreto lo decidís vos.</p>`
            : !p
              ? html`<p class="small"><a href="#/asesor/perfil">Respondé 6 preguntas</a> para ver un reparto sugerido.</p>`
              : nothing}
        </section>

        <section class="card span-12">
          <div class="card-head"><h2>Datos y supuestos usados</h2><a class="hint" href="#/mercado">Editar supuestos</a></div>
          <dl class="assum">
            <div><dt>Inflación mensual</dt><dd>${pct(a.inflationMonthly, 2)}</dd><span class="small muted">${a.inflationSource}</span></div>
            <div><dt>Plazo fijo (TNA)</dt><dd>${pct(a.fixedTermTna, 2)}</dd><span class="small muted">${a.fixedTermBank ?? 'sin dato'}</span></div>
            <div><dt>FCI money market (TNA)</dt><dd>${pct(a.moneyMarketTna, 2)}</dd><span class="small muted">Mercado Fondo</span></div>
            <div><dt>Mejor remunerada tuya</dt><dd>${pct(a.bestRemuneradaTna, 2)}</dd><span class="small muted">cargada en tus cuentas</span></div>
            <div><dt>Devaluación supuesta</dt><dd>${pct(a.devaluationMonthly, 2)} mensual</dd><span class="small muted">supuesto editable</span></div>
            <div><dt>Ingreso / gasto mensual</dt><dd>${money(s.monthlyIncome, 'ARS', { decimals: 'never' })} / ${money(s.monthlyExpenses, 'ARS', { decimals: 'never' })}</dd><span class="small muted">promedio proyectado 12 meses</span></div>
          </dl>
          ${a.marketDate ? html`<p class="small muted">Datos de mercado al ${formatDate(a.marketDate)}.</p>` : html`<p class="small muted">Sin datos de mercado todavía: las sugerencias usan solo tus datos.</p>`}
          <p class="small"><a href="#/glosario">Glosario de conceptos</a></p>
        </section>
      </div>
    </div>`;
  }
  private kpi(label: string, value: unknown, sub: unknown, tone = '') {
    return html`<div class="kpi"><span class="muted small">${label}</span><strong class="num ${tone}">${value}</strong><span class="small muted">${sub}</span></div>`;
  }
  static styles = [
    sharedStyles,
    recStyles,
    css`
      .span-7 { grid-column: span 7; }
      .span-5 { grid-column: span 5; }
      @media (max-width: 900px) { .span-7, .span-5 { grid-column: span 12; } }
      .disc { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; color: var(--text-2); background: var(--c-info-soft); border-radius: 10px; padding: 10px 12px; margin: -6px 0 16px; }
      .disc svg { flex: none; color: var(--c-info); }
      .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 12px; }
      .kpi { display: flex; flex-direction: column; gap: 3px; background: var(--surface-2); border-radius: 12px; padding: 12px 14px; }
      .kpi strong { font-size: 20px; }
      .recs { display: flex; flex-direction: column; gap: 10px; }
      .stack-bar { display: flex; height: 12px; border-radius: 99px; overflow: hidden; background: var(--surface-2); margin: 12px 0; }
      .layers { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 14px; }
      .layers li { display: flex; flex-direction: column; gap: 3px; }
      .lh { display: flex; align-items: center; gap: 8px; }
      .lh strong { flex: 1; font-size: 14px; }
      .h3 { font-size: 14px; margin: 0 0 8px; }
      .alloc { display: flex; flex-direction: column; }
      .ar { display: grid; grid-template-columns: 1fr auto 44px 110px; gap: 8px; padding: 7px 0; border-bottom: 1px solid var(--border); font-size: 14px; align-items: center; }
      .ar .num { text-align: right; }
      .assum { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px 18px; margin: 0 0 8px; }
      .assum div { display: flex; flex-direction: column; gap: 2px; }
      .hint { font-size: 12px; color: var(--text-3); }
      @media (max-width: 560px) { .ar { grid-template-columns: 1fr 40px 96px; } .ar span:nth-child(2) { display: none; } }
    `,
  ];
}
customElements.define('fp-advisor', FpAdvisor);

/* ───────── Perfil ───────── */
export class FpAdvisorProfile extends LitElement {
  static properties = { answers: { state: true } };
  declare answers: Array<number | null>;
  constructor() {
    super();
    this.answers = QUESTIONNAIRE.map(() => null);
  }
  private async choose(id: ProfileId) {
    await setSetting('investorProfile', id);
    toast(`Perfil ${PROFILES[id].label.toLowerCase()} guardado`, 'success');
    this.requestUpdate();
  }
  render() {
    const cur = getSettings().investorProfile;
    const done = this.answers.every((x) => x != null);
    const suggested = done ? profileFromAnswers(this.answers as number[]) : null;
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Perfil de inversora</h1><p class="sub">Define cuánto riesgo y plazo acepta tu ahorro de largo plazo. Lo podés cambiar cuando quieras.</p></div>
        <a class="btn" href="#/asesor">Volver al asesor</a>
      </div>
      <div class="grid">
        <section class="card span-7">
          <div class="card-head"><h2>Cuestionario</h2><span class="hint">${this.answers.filter((x) => x != null).length}/${QUESTIONNAIRE.length}</span></div>
          ${QUESTIONNAIRE.map((q, i) => html`<fieldset>
            <legend>${i + 1}. ${q.text}</legend>
            ${q.options.map((o, j) => html`<label class="opt"><input type="radio" name=${q.id} .checked=${this.sel[i] === j} @change=${() => this.pick(i, j, o.score)} /> ${o.label}</label>`)}
          </fieldset>`)}
          ${suggested
            ? html`<div class="sugg">
                <p>Según tus respuestas, tu perfil es <b>${PROFILES[suggested].label.toLowerCase()}</b>.</p>
                <button class="btn primary" @click=${() => this.choose(suggested)}>Usar perfil ${PROFILES[suggested].label.toLowerCase()}</button>
              </div>`
            : nothing}
        </section>
        <section class="card span-5">
          <div class="card-head"><h2>O elegilo directamente</h2></div>
          <div class="profiles">
            ${Object.values(PROFILES).map((p) => html`<button class="prof ${cur === p.id ? 'on' : ''}" @click=${() => this.choose(p.id)}>
              <div class="ph"><strong>${p.label}</strong>${cur === p.id ? html`<span class="badge success">Actual</span>` : nothing}</div>
              <span class="small">${p.description}</span>
              <span class="small muted">Emergencia ${p.emergencyMonths} meses · renta variable hasta ${p.maxEquityPct}% · dólares mín. ${p.minUsdPct}%</span>
              <span class="small muted">${Object.entries(p.longTermMix).map(([k, v]) => `${instrument(k as never)?.label ?? k} ${v}%`).join(' · ')}</span>
            </button>`)}
          </div>
        </section>
      </div>
    </div>`;
  }
  private sel: number[] = QUESTIONNAIRE.map(() => -1);
  private pick(i: number, j: number, score: number) {
    this.sel[i] = j;
    const a = [...this.answers];
    a[i] = score;
    this.answers = a;
  }
  static styles = [
    sharedStyles,
    css`
      .span-7 { grid-column: span 7; }
      .span-5 { grid-column: span 5; }
      @media (max-width: 900px) { .span-7, .span-5 { grid-column: span 12; } }
      fieldset { border: 0; padding: 0; margin: 0 0 16px; display: flex; flex-direction: column; gap: 6px; }
      legend { font-weight: 600; margin-bottom: 6px; }
      .opt { display: flex; gap: 9px; align-items: center; padding: 8px 10px; border: 1px solid var(--border); border-radius: 10px; cursor: pointer; font-size: 14px; }
      .opt input { width: auto; min-height: 0; }
      .opt:has(input:checked) { border-color: var(--c-primary); background: var(--c-primary-soft); }
      .sugg { background: var(--c-success-soft); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
      .sugg p { margin: 0; }
      .profiles { display: flex; flex-direction: column; gap: 10px; }
      .prof { text-align: left; font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 5px; cursor: pointer; }
      .prof.on { border-color: var(--c-primary); background: var(--c-primary-soft); }
      .ph { display: flex; justify-content: space-between; align-items: center; }
      .hint { font-size: 12px; color: var(--text-3); }
    `,
  ];
}
customElements.define('fp-advisor-profile', FpAdvisorProfile);

/* ───────── Glosario ───────── */
export class FpGlossary extends LitElement {
  render() {
    const t = new URLSearchParams(location.hash.split('?')[1] ?? '').get('t');
    const items = Object.entries(GLOSSARY).sort((a, b) => a[1].term.localeCompare(b[1].term));
    return html`<div class="page">
      <div class="page-header"><div><h1>Glosario</h1><p class="sub">Los conceptos que usa el asesor, explicados simple.</p></div><a class="btn" href="#/asesor">Volver al asesor</a></div>
      <div class="card"><dl>${items.map(([k, g]) => html`<div id=${k} class=${t === k ? 'hl' : ''}><dt>${g.term}</dt><dd>${g.text}</dd></div>`)}</dl></div>
    </div>`;
  }
  updated() {
    const t = new URLSearchParams(location.hash.split('?')[1] ?? '').get('t');
    if (t) this.renderRoot.querySelector(`#${CSS.escape(t)}`)?.scrollIntoView({ block: 'center' });
  }
  static styles = [
    sharedStyles,
    css`
      dl { margin: 0; display: flex; flex-direction: column; }
      dl div { padding: 12px 6px; border-bottom: 1px solid var(--border); border-radius: 8px; }
      dl div:last-child { border-bottom: 0; }
      dl div.hl { background: var(--c-primary-soft); }
      dt { font-weight: 700; margin-bottom: 4px; }
      dd { margin: 0; color: var(--text-2); line-height: 1.5; }
    `,
  ];
}
customElements.define('fp-glossary', FpGlossary);

