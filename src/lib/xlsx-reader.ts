/**
 * Minimal .xlsx reader: enough to pull the rows out of the bulk-upload
 * template, and nothing more.
 *
 * SheetJS is the obvious choice but its npm build carries an unfixed
 * high-severity advisory, and exceljs pulls a vulnerable transitive uuid. An
 * xlsx is a zip of XML, so unzipping with fflate and reading the few elements
 * we care about avoids shipping either.
 */

/** A cell reference like "AB12" -> zero-based column index. */
function columnIndexFromRef(ref: string): number {
  const letters = ref.replace(/[0-9]/g, '');
  let index = 0;
  for (const char of letters) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

function textOf(node: Element | null): string {
  if (!node) return '';
  // Shared strings split runs across <t> elements; concatenating preserves them.
  const parts = Array.from(node.getElementsByTagName('t')).map((t) => t.textContent ?? '');
  return parts.length ? parts.join('') : node.textContent ?? '';
}

function parseXml(bytes: Uint8Array): Document {
  const xml = new TextDecoder().decode(bytes);
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function rowsFromSheet(sheet: Document, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  for (const rowEl of Array.from(sheet.getElementsByTagName('row'))) {
    const cells: string[] = [];
    for (const cellEl of Array.from(rowEl.getElementsByTagName('c'))) {
      const ref = cellEl.getAttribute('r') ?? '';
      const index = ref ? columnIndexFromRef(ref) : cells.length;
      const type = cellEl.getAttribute('t');

      let value: string;
      if (type === 's') {
        const i = Number(textOf(cellEl.getElementsByTagName('v')[0] ?? null));
        value = Number.isFinite(i) ? sharedStrings[i] ?? '' : '';
      } else if (type === 'inlineStr') {
        value = textOf(cellEl.getElementsByTagName('is')[0] ?? null);
      } else {
        value = textOf(cellEl.getElementsByTagName('v')[0] ?? null);
      }

      // Gaps are real: a skipped cell must not shift later columns left.
      while (cells.length < index) cells.push('');
      cells[index] = value;
    }
    rows.push(cells);
  }
  return rows;
}

/**
 * Rows of the first worksheet whose header row contains `requiredHeader`.
 * Matching on content rather than sheet name keeps working if the sheet is
 * renamed, and skips the Instructions sheet without hard-coding its name.
 */
export async function readWorkbookRows(
  data: ArrayBuffer,
  requiredHeader = 'phonenumber'
): Promise<string[][]> {
  const { unzipSync } = await import('fflate');

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(data));
  } catch {
    throw new Error('That file could not be read as an Excel workbook.');
  }

  const sharedStringsFile = files['xl/sharedStrings.xml'];
  const sharedStrings = sharedStringsFile
    ? Array.from(parseXml(sharedStringsFile).getElementsByTagName('si')).map((si) => textOf(si))
    : [];

  const sheetPaths = Object.keys(files)
    .filter((name) => name.startsWith('xl/worksheets/') && name.endsWith('.xml'))
    .sort();
  if (!sheetPaths.length) throw new Error('That workbook contains no worksheets.');

  const wanted = requiredHeader.toLowerCase();
  for (const path of sheetPaths) {
    const rows = rowsFromSheet(parseXml(files[path]), sharedStrings);
    const header = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase().replace(/[^a-z0-9]+/g, ''));
    if (header.includes(wanted)) return rows;
  }

  throw new Error(`No sheet in that workbook has a ${requiredHeader} column.`);
}

/** Render workbook rows as CSV text so both upload paths share one parser. */
export function rowsToCsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const value = cell ?? '';
          return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
        })
        .join(',')
    )
    .join('\n');
}
