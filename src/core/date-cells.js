// Dates go to the Excel as real dates with their format set in the file —
// "2026-11-17" and "2026-11-17 09:30" — not as text. Text dates were turned
// into dates by Excel on paste in the reader's own format (11/17/2026 on one
// desk, 17.11.2026 on another) or stayed text, so one column mixed the two.
// A date cell keeps its value and its format wherever it is pasted.

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MINUTE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/;

// Excel counts days from 1899-12-30; the time of day is the fraction.
export function excelSerial(text) {
  const m = MINUTE.exec(text) || DAY.exec(text);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0'] = m;
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  const back = new Date(ms);
  if (back.getUTCMonth() !== +mo - 1 || back.getUTCDate() !== +d) return null;
  return ms / 86400000 + 25569;
}

const kindOf = (value) => {
  if (typeof value !== 'string') return null;
  if (DAY.test(value) && excelSerial(value) !== null) return 'day';
  if (MINUTE.test(value) && excelSerial(value) !== null) return 'minute';
  return null;
};

// A column is a date column when every value in it is a date of one kind:
// "2026-11" (a month) or a summary's text stays as it is.
export function datesAsDates(sheets) {
  return (sheets || []).map((sheet) => {
    const [header = [], ...body] = sheet.rows || [];
    const kinds = header.map((_, i) => {
      const values = body.map((r) => r[i]).filter((v) => v !== null && v !== undefined && v !== '');
      if (!values.length) return null;
      const kind = kindOf(values[0]);
      return kind && values.every((v) => kindOf(v) === kind) ? kind : null;
    });
    if (!kinds.some(Boolean)) return sheet;
    const rows = body.map((row) => row.map((v, i) => (kinds[i] && v !== '' && v != null ? { date: excelSerial(v), format: kinds[i] } : v)));
    return { ...sheet, rows: [header, ...rows] };
  });
}
