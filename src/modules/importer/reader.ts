/**
 * Lectura de archivos a una tabla de celdas. CSV/TXT (con detección de separador y codificación),
 * Excel .xlsx y los ".xls" que en realidad son tablas HTML (muy común en home banking).
 * Las librerías se cargan solo cuando se usan.
 */
import type { Table, Cell } from '../../core/importing';

export class ReadError extends Error {}

function decode(buf: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  // Muchos bancos exportan en Windows-1252: si aparecen caracteres inválidos, se reintenta.
  if (utf8.includes('�')) return new TextDecoder('windows-1252').decode(buf);
  return utf8.replace(/^﻿/, '');
}

async function readCsv(text: string): Promise<Table> {
  const Papa = (await import('papaparse')).default;
  const res = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy', delimitersToGuess: [';', ',', '\t', '|'] });
  if (!res.data.length) throw new ReadError('El archivo está vacío.');
  return res.data.map((r) => r.map((c) => (c === '' ? null : c)));
}

function readHtml(text: string): Table {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const tables = [...doc.querySelectorAll('table')];
  if (!tables.length) throw new ReadError('No se encontró ninguna tabla en el archivo.');
  // Tablas anidadas: se usa la que tenga más filas propias.
  const best = tables.map((t) => [...t.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr')]).sort((a, b) => b.length - a.length)[0];
  return best.map((tr) => [...tr.querySelectorAll(':scope > td, :scope > th')].map((td) => (td.textContent?.replace(/\s+/g, ' ').trim() || null) as Cell));
}

async function readXlsx(file: Blob): Promise<Table> {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets = await readXlsxFile(file);
  const best = sheets.map((s) => s.data as unknown as Table).sort((a, b) => b.length - a.length)[0];
  if (!best?.length) throw new ReadError('La planilla está vacía.');
  return best;
}

export async function readTable(file: File): Promise<Table> {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 8));
  const isZip = head[0] === 0x50 && head[1] === 0x4b; // .xlsx
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0; // .xls viejo
  if (isZip) return readXlsx(file);
  if (isOle) throw new ReadError('Es un Excel en formato viejo (.xls). Abrilo con Excel o Google Sheets y guardalo como .xlsx o CSV, y volvé a intentar.');
  const text = decode(buf);
  if (/^\s*</.test(text) && /<table/i.test(text)) return readHtml(text);
  if (/^%PDF/.test(text)) throw new ReadError('Es un PDF. La importación de PDF llega en una etapa posterior; por ahora usá la descarga en Excel o CSV del banco.');
  return readCsv(text);
}
