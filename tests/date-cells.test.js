// Dates reach the Excel as dates with a fixed format, not as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesAsDates, excelSerial } from '../src/core/date-cells.js';
import { workbookFiles, workbookBlob } from '../src/core/xlsx-book.js';

test('a day and a day with a time count as Excel does', () => {
  assert.equal(excelSerial('2026-11-17'), 46343);
  assert.equal(excelSerial('1900-03-01'), 61);
  assert.equal(excelSerial('2026-11-17 12:00'), 46343.5);
  assert.equal(excelSerial('2026-02-30'), null, 'no such day');
  assert.equal(excelSerial('2026-11'), null, 'a month is not a day');
});

test('only columns made of dates of one kind become dates', () => {
  const [sheet] = datesAsDates([{ name: 'Details', rows: [
    ['Worklog Date', 'Worklog Month', 'Summary', 'Exported At', 'Mixed'],
    ['2026-11-17', '2026-11', 'Fix 2026-11-17', '2026-12-08 11:01', '2026-11-17'],
    ['2026-12-01', '2026-12', 'Other', '2026-12-08 11:01', 'n/a'],
    ['', '2026-12', 'Blank day', '2026-12-08 11:01', '']
  ] }]);
  assert.deepEqual(sheet.rows[0], ['Worklog Date', 'Worklog Month', 'Summary', 'Exported At', 'Mixed']);
  assert.deepEqual(sheet.rows[1][0], { date: 46343, format: 'day' });
  assert.equal(sheet.rows[1][1], '2026-11', 'month stays text');
  assert.equal(sheet.rows[1][2], 'Fix 2026-11-17');
  assert.equal(sheet.rows[1][3].format, 'minute');
  assert.equal(sheet.rows[1][4], '2026-11-17', 'a column with other text stays text');
  assert.equal(sheet.rows[3][0], '', 'an empty cell stays empty');
});

test('the workbook writes them as dates with yyyy-mm-dd, wide enough to read', async () => {
  const sheets = datesAsDates([{ name: 'Details', rows: [['Worklog Date', 'Hours', 'Exported At'], ['2026-11-17', '0.5', '2026-12-08 11:01']] }]);
  const files = workbookFiles(sheets);
  const sheet = files.get('xl/worksheets/sheet1.xml');
  assert.match(sheet, /<c r="A2" s="1"><v>46343<\/v><\/c>/);
  assert.match(sheet, /<c r="C2" s="2"><v>46364\.459/);
  assert.match(sheet, /<col min="1" max="1" width="12" customWidth="1"\/>/);
  assert.match(sheet, /<c r="B2" t="s">/, 'hours stay text');
  assert.match(files.get('xl/styles.xml'), /formatCode="yyyy\\-mm\\-dd"/);
  assert.match(files.get('xl/styles.xml'), /<cellXfs count="3">/);
  const bytes = new Uint8Array(await workbookBlob(sheets).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04], 'a zip');
  assert.ok(new TextDecoder().decode(bytes).includes('s="1"><v>46343</v>'));
});
