// Minimal CSV reader/writer (RFC 4180 style) so the project needs no CSV
// dependency. Handles quoted fields, doubled quotes, commas and line breaks
// inside quotes, CRLF line endings and a UTF-8 byte order mark.

/**
 * Parse CSV text into an array of row objects keyed by the (lower-cased,
 * trimmed) header names.
 *
 * The delimiter is detected from the header line: a Dutch-locale Excel saves
 * "CSV" with semicolons, so if the header contains semicolons and no commas we
 * read the file as semicolon-separated.
 */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM

  const headerLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = headerLine.includes(';') && !headerLine.includes(',') ? ';' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'; // "" inside quotes = one literal quote
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      inQuotes = true; // quote at the start of a field opens a quoted field
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  // Last line without trailing newline
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop completely empty lines
  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmpty.length === 0) return [];

  const header = nonEmpty[0].map((h) => h.trim().toLowerCase());
  return nonEmpty.slice(1).map((cells) => {
    const obj = {};
    header.forEach((name, idx) => {
      obj[name] = (cells[idx] ?? '').trim();
    });
    return obj;
  });
}

function escapeCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Turn an array of objects into CSV text. `columns` fixes the column order;
 * values that are missing become empty cells.
 */
export function toCsv(rows, columns) {
  const lines = [columns.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => escapeCell(row[c])).join(','));
  }
  return lines.join('\n') + '\n';
}
