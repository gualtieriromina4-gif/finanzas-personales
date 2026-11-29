import { css } from 'lit';

/** Estilos compartidos por todas las vistas (se incluyen en `static styles`). */
export const sharedStyles = css`
  :host { display: block; }
  *, *::before, *::after { box-sizing: border-box; }
  h1, h2, h3 { margin: 0; line-height: 1.25; }
  h1 { font-size: 24px; font-weight: 700; letter-spacing: -0.01em; }
  h2 { font-size: 16px; font-weight: 650; }
  h3 { font-size: 14px; font-weight: 600; }
  p { margin: 0; }
  a { color: var(--c-primary); }

  .page { padding: 24px; max-width: 1180px; margin: 0 auto; }
  .page-header { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 20px; flex-wrap: wrap; }
  .page-header .sub { color: var(--text-2); margin-top: 4px; }

  .grid { display: grid; gap: 16px; grid-template-columns: repeat(12, 1fr); }
  .span-12 { grid-column: span 12; }
  .span-8 { grid-column: span 8; }
  .span-6 { grid-column: span 6; }
  .span-4 { grid-column: span 4; }
  @media (max-width: 900px) {
    .span-8, .span-6, .span-4 { grid-column: span 12; }
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 18px;
  }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
  .card-head .hint { color: var(--text-3); font-size: 13px; }
  .stack { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .muted { color: var(--text-2); }
  .small { font-size: 13px; }
  .num { font-family: var(--font-num); font-variant-numeric: tabular-nums; }
  .divider { height: 1px; background: var(--border); margin: 6px 0; }

  .btn {
    font: inherit; font-weight: 600; font-size: 14px;
    display: inline-flex; align-items: center; gap: 8px;
    padding: 9px 15px; border-radius: var(--radius-sm);
    border: 1px solid var(--border); background: var(--surface); color: var(--text);
    cursor: pointer; transition: background 0.15s, border-color 0.15s;
    text-decoration: none; white-space: nowrap;
  }
  .btn:hover { background: var(--surface-2); }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn.primary { background: var(--c-primary); border-color: var(--c-primary); color: var(--c-on-primary); }
  .btn.primary:hover { background: var(--c-primary-hover); }
  .btn.danger { color: var(--c-danger); border-color: color-mix(in srgb, var(--c-danger) 40%, var(--border)); }
  .btn svg { width: 17px; height: 17px; }

  .field { display: flex; flex-direction: column; gap: 6px; }
  .field label { font-size: 13px; font-weight: 600; color: var(--text-2); }
  .field .help { font-size: 12px; color: var(--text-3); }
  input, select, textarea {
    font: inherit; color: var(--text); background: var(--surface);
    border: 1px solid var(--border); border-radius: var(--radius-sm);
    padding: 9px 11px; min-height: 40px; width: 100%;
  }
  input:focus, select:focus, textarea:focus { outline: 2px solid color-mix(in srgb, var(--c-primary) 45%, transparent); outline-offset: 0; border-color: var(--c-primary); }
  .form-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }

  .badge {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 999px;
    background: var(--surface-2); color: var(--text-2);
  }
  .badge.danger { background: var(--c-danger-soft); color: var(--c-danger); }
  .badge.warning { background: var(--c-warning-soft); color: var(--c-warning); }
  .badge.info { background: var(--c-info-soft); color: var(--c-info); }
  .badge.success { background: var(--c-success-soft); color: var(--c-success); }

  .empty { text-align: center; color: var(--text-3); padding: 28px 12px; }

  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th { text-align: left; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-3); font-weight: 600; padding: 8px; border-bottom: 1px solid var(--border); }
  td { padding: 10px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
  tr:last-child td { border-bottom: none; }

  @media (max-width: 640px) {
    .page { padding: 16px 14px; }
    h1 { font-size: 21px; }
  }
`;
