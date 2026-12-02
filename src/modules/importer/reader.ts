/**
 * Lectura de archivos a una tabla de celdas. CSV/TXT (con detección de separador y codificación),
 * Excel .xlsx, los ".xls" que en realidad son tablas HTML (muy común en home banking) y PDF con texto.
 * Las librerías se cargan solo cuando se usan.
 */
import type { Table, Cell } from '../../core/importing';
import { pdfLinesToTable, type TextItem, type StatementTotals } from '../../core/pdftext';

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

/** Texto con posición de cada fragmento de un PDF (no escaneado). */
export async function pdfItems(buf: ArrayBuffer): Promise<TextItem[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  } catch (e) {
    if (e instanceof Error && /password/i.test(e.name + e.message)) throw new ReadError('El PDF tiene contraseña. Abrilo, guardalo sin contraseña (o imprimilo como PDF) y volvé a intentar.');
    throw new ReadError('No se pudo abrir el PDF.');
  }
  const items: TextItem[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 40); p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    for (const it of tc.items as Array<{ str?: string; transform?: number[]; width?: number }>) {
      if (!it.str || !it.transform) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width ?? it.str.length * 5, page: p });
    }
  }
  await doc.cleanup?.();
  if (!items.length) throw new ReadError('El PDF no tiene texto (parece escaneado). Descargá el resumen digital desde el home banking.');
  return items;
}

/** PDF con texto (no escaneado): se arman renglones con posición y se convierten en tabla. */
async function readPdf(buf: ArrayBuffer): Promise<ReadResult> {
  const items = await pdfItems(buf);
  const { table, totals } = pdfLinesToTable(items);
  if (table.length < 2) throw new ReadError('No encontré movimientos en el PDF (renglones que empiecen con fecha y terminen con un importe). Probá con la descarga en Excel o CSV.');
  return { table, totals };
}

/**
 * Foto o captura de pantalla: se lee el texto en el dispositivo (Tesseract, en español) y cada
 * renglón reconocido se pasa como un renglón del PDF, para reusar la misma lectura de movimientos.
 */
export async function imageItems(file: Blob, onProgress?: (pct: number) => void): Promise<TextItem[]> {
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const base = new URL('ocr/', document.baseURI).href;
  const worker = await createWorker('spa', OEM.LSTM_ONLY, {
    workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true, workerBlobURL: false,
    logger: (m) => m.status === 'recognizing text' && onProgress?.(Math.round(m.progress * 100)),
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1', user_defined_dpi: '300' });
    const { data } = await worker.recognize(await prepareImage(file), {}, { blocks: true });
    const items: TextItem[] = [];
    let row = 0;
    for (const b of data.blocks ?? [])
      for (const p of b.paragraphs)
        for (const l of p.lines) {
          row++;
          for (const w of l.words) {
            if (!w.text.trim()) continue;
            // y sintética por renglón: groupLines agrupa exacto lo que Tesseract ya agrupó.
            items.push({ str: w.text, x: w.bbox.x0, y: -row * 10, w: w.bbox.x1 - w.bbox.x0, page: 1 });
          }
        }
    if (!items.length) throw new ReadError('No pude leer texto en la imagen. Probá con una captura más nítida o el PDF del banco.');
    return items;
  } finally {
    await worker.terminate();
  }
}

/**
 * Mejora la imagen antes de leerla: la agranda (capturas chicas), la pasa a grises y estira el
 * contraste (fondos de color, papel). Mejora mucho la lectura de importes y fechas.
 */
async function prepareImage(file: Blob): Promise<HTMLCanvasElement | Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(3, Math.max(1, 2400 / bmp.width));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height);
    const px = img.data;
    const hist = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) {
      const y = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
      px[i] = y;
      hist[y]++;
    }
    const total = px.length / 4;
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255 && (acc += hist[lo]) < total * 0.02; lo++);
    acc = 0;
    for (; hi > 0 && (acc += hist[hi]) < total * 0.02; hi--);
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < px.length; i += 4) {
      const v = Math.max(0, Math.min(255, ((px[i] - lo) * 255) / span));
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    g.putImageData(img, 0, 0);
    return c;
  } catch {
    return file;
  }
}

async function readImage(file: Blob, onProgress?: (pct: number) => void): Promise<ReadResult> {
  const items = await imageItems(file, onProgress);
  const { table, totals } = pdfLinesToTable(items);
  if (table.length < 2 && !totals?.pesos) throw new ReadError('No encontré movimientos ni saldo en la imagen. Probá con una captura donde se vean la fecha, la descripción y el importe, o con el PDF del banco.');
  return { table, totals, image: true };
}

export interface ReadResult {
  /** Se leyó de una foto o captura (los datos pueden tener errores de lectura: revisarlos). */
  image?: boolean;
  table: Table;
  /** Saldos informados en un resumen PDF (para conciliar). */
  totals?: StatementTotals | null;
}

export async function readTable(file: File, onProgress?: (pct: number) => void): Promise<ReadResult> {
  if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|heic|heif|bmp)$/i.test(file.name)) return readImage(file, onProgress);
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 8));
  const isZip = head[0] === 0x50 && head[1] === 0x4b; // .xlsx
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0; // .xls viejo
  if (isZip) return { table: await readXlsx(file) };
  if (isOle) throw new ReadError('Es un Excel en formato viejo (.xls). Abrilo con Excel o Google Sheets y guardalo como .xlsx o CSV, y volvé a intentar.');
  const text = decode(buf);
  if (/^\s*</.test(text) && /<table/i.test(text)) return { table: readHtml(text) };
  if (/^%PDF/.test(text)) return readPdf(buf);
  return { table: await readCsv(text) };
}
