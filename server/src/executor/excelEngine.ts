// ─── Excel Engine — Deterministic Spreadsheet Generation ───────────────────
//
// Replaces ad-hoc Python script generation with a built-in, zero-dependency
// Excel/CSV/HTML table generator. Supports:
//   .csv  — RFC 4180 compliant CSV
//   .xlsx — Minimal valid XLSX built from raw ZIP + XML (no npm deps)
//   .html — Styled HTML table that Excel can import
//
// P1 FIX: Brittle script generation for Excel/Sheets
// ────────────────────────────────────────────────────────────────────────────

import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import * as zlib from 'zlib';
import { exec } from 'child_process';
import ExcelJS from 'exceljs';
import { StepResult } from '../types';

// ─── Path Resolution ──────────────────────────────────────────────────────────

export function resolveExcelPath(filePath: string): string {
  const home = os.homedir();
  filePath = filePath
    .replace(/^~[/\\]/, home + path.sep)
    .replace(/^\/Users\/[^/\\]+[/\\]/, home + path.sep)
    .replace(/^\/home\/[^/\\]+[/\\]/, home + path.sep);
  if (process.platform === 'win32') filePath = filePath.replace(/\//g, '\\');
  return path.isAbsolute(filePath) ? filePath : path.join(home, filePath);
}

// ─── XML Escaping ─────────────────────────────────────────────────────────────

function escapeXml(str: unknown): string {
  // Strip XML 1.0 illegal control characters and escape special entities
  return String(str ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ─── CSV Generator ────────────────────────────────────────────────────────────

function escapeCSVField(field: unknown): string {
  const str = String(field ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function generateCSV(headers: string[], rows: string[][]): string {
  const lines: string[] = [];
  lines.push(headers.map(escapeCSVField).join(','));
  for (const row of rows) {
    // Pad or truncate row to match header count
    const paddedRow = headers.map((_, i) => escapeCSVField(row[i] ?? ''));
    lines.push(paddedRow.join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

// ─── HTML Table Generator ─────────────────────────────────────────────────────

export function generateHTMLTable(headers: string[], rows: string[][]): string {
  const escH = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const headerCells = headers.map(h => `      <th>${escH(h)}</th>`).join('\n');
  const bodyRows = rows.map((row, ri) => {
    const bgColor = ri % 2 === 0 ? '#ffffff' : '#f2f6fa';
    const cells = headers.map((_, ci) => `      <td>${escH(row[ci] ?? '')}</td>`).join('\n');
    return `    <tr style="background:${bgColor}">\n${cells}\n    </tr>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>NEXUS Report</title>
  <style>
    body { font-family: Calibri, Arial, sans-serif; margin: 20px; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #bfc6ce; padding: 8px 12px; text-align: left; }
    th { background: #1f4e79; color: #ffffff; font-weight: bold; }
    tr:nth-child(even) { background: #f2f6fa; }
    tr:hover { background: #e3ebf3; }
  </style>
</head>
<body>
  <table>
    <thead>
    <tr>
${headerCells}
    </tr>
    </thead>
    <tbody>
${bodyRows}
    </tbody>
  </table>
</body>
</html>`;
}

// ─── Minimal XLSX Generator (Zero Dependencies) ───────────────────────────────

/**
 * Build a valid .xlsx file using only Node.js built-in modules.
 * XLSX = ZIP archive containing XML files.
 */
export function generateXLSX(
  headers: string[],
  rows: string[][],
  sheetName = 'Results',
): Buffer {
  const safeSheetName = escapeXml(sheetName.slice(0, 31));

  // Collect all unique strings for the shared strings table
  const allStrings: string[] = [...headers];
  for (const row of rows) {
    for (let ci = 0; ci < headers.length; ci++) {
      allStrings.push(row[ci] ?? '');
    }
  }

  // Build shared strings XML
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${allStrings.length}" uniqueCount="${allStrings.length}">
${allStrings.map(s => `<si><t>${escapeXml(s)}</t></si>`).join('\n')}
</sst>`;

  // Build worksheet XML
  function colLetter(ci: number): string {
    let result = '';
    let n = ci;
    while (n >= 0) {
      result = String.fromCharCode(65 + (n % 26)) + result;
      n = Math.floor(n / 26) - 1;
    }
    return result;
  }

  let sheetRows = '';
  // Header row (style index 1 = bold/filled)
  let headerCells = '';
  for (let ci = 0; ci < headers.length; ci++) {
    const ref = `${colLetter(ci)}1`;
    headerCells += `<c r="${ref}" t="s" s="1"><v>${ci}</v></c>`;
  }
  sheetRows += `<row r="1">${headerCells}</row>\n`;

  // Data rows
  for (let ri = 0; ri < rows.length; ri++) {
    let rowCells = '';
    for (let ci = 0; ci < headers.length; ci++) {
      const ref = `${colLetter(ci)}${ri + 2}`;
      const ssIndex = headers.length + ri * headers.length + ci;
      rowCells += `<c r="${ref}" t="s" s="0"><v>${ssIndex}</v></c>`;
    }
    sheetRows += `<row r="${ri + 2}">${rowCells}</row>\n`;
  }

  // Column widths (handle multi-line text safely)
  const cols = headers.map((h, ci) => {
    const maxLen = Math.max(
      String(h ?? '').length,
      ...rows.map(r => String(r[ci] ?? '').length)
    );
    const width = Math.min(70, Math.max(10, maxLen + 2));
    return `<col min="${ci + 1}" max="${ci + 1}" width="${width}" bestFit="1" customWidth="1"/>`;
  }).join('');

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
           xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <cols>${cols}</cols>
  <sheetData>
${sheetRows}
  </sheetData>
</worksheet>`;

  // Styles XML (0 = wrapped top-aligned body cell, 1 = bold white text on dark blue header)
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">
      <alignment vertical="top" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" wrapText="1"/>
    </xf>
  </cellXfs>
</styleSheet>`;

  // Workbook XML
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`;

  // Build ZIP archive
  const files: { name: string; data: Buffer }[] = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf-8') },
    { name: '_rels/.rels', data: Buffer.from(relsXml, 'utf-8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf-8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf-8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(worksheetXml, 'utf-8') },
    { name: 'xl/styles.xml', data: Buffer.from(stylesXml, 'utf-8') },
    { name: 'xl/sharedStrings.xml', data: Buffer.from(sharedStringsXml, 'utf-8') },
  ];

  return buildZipBuffer(files);
}

// ─── Minimal ZIP Builder ──────────────────────────────────────────────────────

interface ZipEntry {
  name: string;
  data: Buffer;
}

function buildZipBuffer(files: ZipEntry[]): Buffer {
  const entries: {
    name: Buffer;
    compressed: Buffer;
    uncompressedSize: number;
    compressedSize: number;
    crc32: number;
    offset: number;
  }[] = [];

  const buffers: Buffer[] = [];
  let offset = 0;

  // Write local file headers + compressed data
  for (const file of files) {
    const nameBuffer = Buffer.from(file.name, 'utf-8');
    const uncompressed = file.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const crc = crc32(uncompressed);

    const entryOffset = offset;

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);  // Local file header signature
    localHeader.writeUInt16LE(20, 4);           // Version needed (2.0)
    localHeader.writeUInt16LE(0, 6);            // General purpose flags
    localHeader.writeUInt16LE(8, 8);            // Compression method (deflate)
    localHeader.writeUInt16LE(0, 10);           // Last mod time
    localHeader.writeUInt16LE(0, 12);           // Last mod date
    localHeader.writeUInt32LE(crc, 14);         // CRC-32
    localHeader.writeUInt32LE(compressed.length, 18);    // Compressed size
    localHeader.writeUInt32LE(uncompressed.length, 22);  // Uncompressed size
    localHeader.writeUInt16LE(nameBuffer.length, 26);    // File name length
    localHeader.writeUInt16LE(0, 28);           // Extra field length

    buffers.push(localHeader, nameBuffer, compressed);
    offset += 30 + nameBuffer.length + compressed.length;

    entries.push({
      name: nameBuffer,
      compressed,
      uncompressedSize: uncompressed.length,
      compressedSize: compressed.length,
      crc32: crc,
      offset: entryOffset,
    });
  }

  // Write central directory
  const centralDirOffset = offset;

  for (const entry of entries) {
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);  // Central directory signature
    centralHeader.writeUInt16LE(20, 4);           // Version made by
    centralHeader.writeUInt16LE(20, 6);           // Version needed
    centralHeader.writeUInt16LE(0, 8);            // Flags
    centralHeader.writeUInt16LE(8, 10);           // Compression
    centralHeader.writeUInt16LE(0, 12);           // Time
    centralHeader.writeUInt16LE(0, 14);           // Date
    centralHeader.writeUInt32LE(entry.crc32, 16);
    centralHeader.writeUInt32LE(entry.compressedSize, 20);
    centralHeader.writeUInt32LE(entry.uncompressedSize, 24);
    centralHeader.writeUInt16LE(entry.name.length, 28);
    centralHeader.writeUInt16LE(0, 30);           // Extra length
    centralHeader.writeUInt16LE(0, 32);           // Comment length
    centralHeader.writeUInt16LE(0, 34);           // Disk start
    centralHeader.writeUInt16LE(0, 36);           // Internal attrs
    centralHeader.writeUInt32LE(0, 38);           // External attrs
    centralHeader.writeUInt32LE(entry.offset, 42);

    buffers.push(centralHeader, entry.name);
    offset += 46 + entry.name.length;
  }

  const centralDirSize = offset - centralDirOffset;

  // End of central directory
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);  // EOCD signature
  eocd.writeUInt16LE(0, 4);           // Disk number
  eocd.writeUInt16LE(0, 6);           // Central dir start disk
  eocd.writeUInt16LE(entries.length, 8);   // Entries on this disk
  eocd.writeUInt16LE(entries.length, 10);  // Total entries
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);          // Comment length

  buffers.push(eocd);

  return Buffer.concat(buffers);
}

// ─── CRC-32 ───────────────────────────────────────────────────────────────────

const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ─── Table Data Parser ────────────────────────────────────────────────────────

/**
 * Parse raw scraped text into structured table data.
 * Attempts to detect column separators: pipe, tab, comma.
 */
export function parseTableData(rawText: string): {
  headers: string[];
  rows: string[][];
} {
  const lines = rawText
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  if (lines.length === 0) {
    return { headers: ['Data'], rows: [] };
  }

  // Detect separator
  const firstLine = lines[0];
  let separator: string;
  if (firstLine.includes(' | ')) {
    separator = ' | ';
  } else if (firstLine.includes('|')) {
    separator = '|';
  } else if (firstLine.includes('\t')) {
    separator = '\t';
  } else if (firstLine.includes(',') && firstLine.split(',').length > 1) {
    separator = ',';
  } else {
    // No separator detected — treat each line as a single-column row
    return {
      headers: ['Data'],
      rows: lines.map(l => [l]),
    };
  }

  const headerLine = lines[0];
  const headers = headerLine.split(separator).map(h => h.trim()).filter(Boolean);

  // Skip separator lines (e.g. "---|---")
  const dataLines = lines.slice(1).filter(l => !l.match(/^[-|=\s]+$/));

  const rows = dataLines.map(line => {
    const cells = line.split(separator).map(c => c.trim());
    // Pad to match header count
    while (cells.length < headers.length) cells.push('');
    return cells.slice(0, headers.length);
  });

  return { headers, rows };
}

// ─── Main Entry Point ─────────────────────────────────────────────────────────

/**
 * Create an Excel-compatible file (CSV, XLSX, or HTML) with the given data.
 * Auto-opens on Windows.
 */
export async function createExcelFile(
  filePath: string,
  headers: string[],
  rows: string[][],
  sheetName?: string,
): Promise<StepResult> {
  let resolved = resolveExcelPath(filePath);
  const ext = path.extname(resolved).toLowerCase();

  await fs.mkdir(path.dirname(resolved), { recursive: true });

  let format: string;

  if (ext === '.csv') {
    const csv = generateCSV(headers, rows);
    await fs.writeFile(resolved, csv, 'utf-8');
    format = 'CSV';
  } else if (ext === '.xlsx') {
    const xlsxBuf = generateXLSX(headers, rows, sheetName);
    await fs.writeFile(resolved, xlsxBuf);
    format = 'XLSX';
  } else if (ext === '.html' || ext === '.htm' || ext === '.xls') {
    const html = generateHTMLTable(headers, rows);
    await fs.writeFile(resolved, html, 'utf-8');
    format = ext === '.xls' ? 'XLS-HTML' : 'HTML';
  } else {
    // Default to XLSX when extension is omitted/unknown
    resolved = ext ? resolved : `${resolved}.xlsx`;
    const xlsxBuf = generateXLSX(headers, rows, sheetName);
    await fs.writeFile(resolved, xlsxBuf);
    format = 'XLSX';
  }

  const stat = await fs.stat(resolved);
  console.log(
    `[ExcelEngine] Created ${format}: ${resolved} (${headers.length} cols × ${rows.length} rows, ${stat.size}B)`
  );

  // Auto-open on Windows
  if (process.platform === 'win32') {
    exec(`start "" "${resolved}"`, (err) => {
      if (err) console.warn('[ExcelEngine] Failed to auto-open:', err.message);
    });
  }

  return {
    success: true,
    path: resolved,
    message: `Created ${format} file: ${resolved} (${headers.length} columns × ${rows.length} rows)`,
  };
}

function normalizedHeader(value: string): string {
  return value.trim().toLocaleLowerCase();
}

async function loadExistingSheet(filePath: string, sheetName: string | undefined, headers: string[]) {
  const resolved = resolveExcelPath(filePath);
  if (path.extname(resolved).toLowerCase() !== '.xlsx') throw new Error('Spreadsheet updates currently support .xlsx files only');
  await fs.access(resolved);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolved);
  const worksheet = sheetName ? workbook.getWorksheet(sheetName) : workbook.worksheets[0];
  if (!worksheet) throw new Error(`Sheet "${sheetName ?? '(first sheet)'}" was not found`);
  const actual = (worksheet.getRow(1).values as unknown[]).slice(1).map(value => String(value ?? '').trim());
  if (actual.length !== headers.length || actual.some((header, i) => normalizedHeader(header) !== normalizedHeader(headers[i] ?? ''))) {
    throw new Error(`Workbook headers do not match. Found [${actual.join(', ')}]; expected [${headers.join(', ')}]`);
  }
  return { workbook, worksheet, resolved };
}

async function saveWorkbook(workbook: ExcelJS.Workbook, resolved: string): Promise<void> {
  const temporary = `${resolved}.nexus-tmp`;
  await workbook.xlsx.writeFile(temporary);
  await fs.rename(temporary, resolved);
}

export async function appendExcelRows(filePath: string, headers: string[], rows: string[][], sheetName?: string): Promise<StepResult> {
  const { workbook, worksheet, resolved } = await loadExistingSheet(filePath, sheetName, headers);
  rows.forEach(row => worksheet.addRow(headers.map((_, i) => row[i] ?? '')));
  await saveWorkbook(workbook, resolved);
  return { success: true, path: resolved, message: `Appended ${rows.length} row(s) to ${worksheet.name}`, rowsAppended: rows.length };
}

export async function upsertExcelRows(filePath: string, headers: string[], rows: string[][], uniqueKeyColumn: string, sheetName?: string): Promise<StepResult> {
  const { workbook, worksheet, resolved } = await loadExistingSheet(filePath, sheetName, headers);
  const keyIndex = headers.findIndex(header => normalizedHeader(header) === normalizedHeader(uniqueKeyColumn));
  if (keyIndex < 0) throw new Error(`Unique key column "${uniqueKeyColumn}" is not in the provided headers`);
  const rowByKey = new Map<string, number>();
  for (let rowNo = 2; rowNo <= worksheet.rowCount; rowNo += 1) {
    const key = String(worksheet.getRow(rowNo).getCell(keyIndex + 1).value ?? '').trim();
    if (key) rowByKey.set(key, rowNo);
  }
  let inserted = 0;
  let updated = 0;
  for (const row of rows) {
    const values = headers.map((_, i) => row[i] ?? '');
    const key = String(values[keyIndex] ?? '').trim();
    if (!key) throw new Error(`Cannot upsert a row without a value in "${uniqueKeyColumn}"`);
    const rowNo = rowByKey.get(key);
    if (rowNo) {
      const target = worksheet.getRow(rowNo);
      values.forEach((value, i) => { target.getCell(i + 1).value = value; });
      target.commit();
      updated += 1;
    } else {
      worksheet.addRow(values);
      rowByKey.set(key, worksheet.rowCount);
      inserted += 1;
    }
  }
  await saveWorkbook(workbook, resolved);
  return { success: true, path: resolved, message: `Updated ${worksheet.name}: ${inserted} inserted, ${updated} updated`, rowsInserted: inserted, rowsUpdated: updated };
}
