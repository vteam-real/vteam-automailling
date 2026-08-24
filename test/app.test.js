import test from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicateRows, runBulkMailer } from '../src/app.js';

const headers = ['name', 'email', 'position', 'result', 'status', 'sent_date', 'error'];

function config(overrides = {}) {
  return {
    spreadsheetId: 'sheet', sheetName: 'Applicants', passDocId: 'pass', failDocId: 'fail',
    delayMs: 1500,
    subjects: { pass: 'Pass: {{position}}', fail: 'Fail: {{position}}' },
    columns: {
      name: 'name', email: 'email', position: 'position', result: 'result',
      status: 'status', sentDate: 'sent_date', error: 'error',
    },
    ...overrides,
  };
}

function row(rowNumber, email, position, result = 'pass', status = '', sentDate = '', error = '') {
  return { rowNumber, data: { name: `Person ${rowNumber}`, email, position, result, status, sent_date: sentDate, error } };
}

function values(rows) {
  return [headers, ...rows.map((item) => headers.map((header) => item.data[header]))];
}

const doc = {
  body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Hi {{name}}, {{position}}\n' } }] } }] },
};

function services(initialRows, finalRows = initialRows) {
  const writes = [];
  const sends = [];
  let reads = 0;
  return {
    writes,
    sends,
    sheets: {
      spreadsheets: {
        values: {
          get: async () => ({ data: { values: values(reads++ === 0 ? initialRows : finalRows) } }),
          batchUpdate: async (request) => { writes.push(request); return { data: {} }; },
        },
      },
    },
    docs: { documents: { get: async () => ({ data: doc }) } },
    gmail: { users: { messages: { send: async (request) => { sends.push(request); return { data: { id: String(sends.length) } }; } } } },
  };
}

function quietLogger() {
  return { log() {}, warn() {}, error() {} };
}

test('distinguishes different positions but flags normalized email-position duplicates', () => {
  const rows = [
    row(2, 'ADA@example.com', 'Design'),
    row(3, 'ada@example.com', 'Engineering'),
    row(4, ' ada@example.com ', '  design  '),
  ];
  const duplicates = findDuplicateRows(rows, config().columns);
  assert.equal(duplicates.size, 1);
  assert.deepEqual([...duplicates.values()][0], [2, 4]);
});

test('sends separate applications, flags exact duplicates, delays, and reports remaining', async () => {
  const initialRows = [
    row(2, 'multi@example.com', 'Design', 'pass'),
    row(3, 'multi@example.com', 'Engineering', 'fail'),
    row(4, 'dup@example.com', 'Sales', 'pass'),
    row(5, ' DUP@example.com ', ' sales ', 'fail'),
  ];
  const finalRows = [
    row(2, 'multi@example.com', 'Design', 'pass', 'sent', '2026-08-23T03:00:00.000Z'),
    row(3, 'multi@example.com', 'Engineering', 'fail', 'sent', '2026-08-23T03:01:00.000Z'),
    initialRows[2], initialRows[3],
  ];
  const api = services(initialRows, finalRows);
  const sleeps = [];
  const result = await runBulkMailer({
    ...api,
    config: config(),
    logger: quietLogger(),
    now: () => new Date('2026-08-23T03:00:00.000Z'),
    sleep: async (ms) => { sleeps.push(ms); },
  });

  assert.equal(api.sends.length, 2);
  assert.equal(api.writes.length, 4);
  assert.deepEqual(sleeps, [1500]);
  assert.deepEqual(result, { sent: 2, failed: 2, remaining: 2 });
});

test('sends pending rows even when another row was already sent today', async () => {
  const sentToday = row(2, 'sent@example.com', 'A', 'pass', 'sent', '2026-08-23T02:00:00.000Z');
  const pending = row(3, 'pending@example.com', 'B');
  const finalRows = [sentToday, row(3, 'pending@example.com', 'B', 'pass', 'sent', '2026-08-23T03:00:00.000Z')];
  const api = services([sentToday, pending], finalRows);
  const result = await runBulkMailer({
    ...api,
    config: config(),
    logger: quietLogger(),
    now: () => new Date('2026-08-23T03:00:00.000Z'),
  });
  assert.equal(api.sends.length, 1);
  assert.deepEqual(result, { sent: 1, failed: 0, remaining: 0 });
});

test('dry run renders N per result without Gmail or Sheet writes', async () => {
  const initialRows = [
    row(2, 'a@example.com', 'A', 'pass'),
    row(3, 'b@example.com', 'B', 'pass'),
    row(4, 'c@example.com', 'C', 'fail'),
    row(5, 'd@example.com', 'D', 'fail'),
  ];
  const api = services(initialRows);
  const output = [];
  const result = await runBulkMailer({
    ...api,
    config: config(),
    dryRunN: 1,
    logger: { log: (message) => output.push(message), warn() {}, error() {} },
  });
  assert.deepEqual(result.selected, { pass: 1, fail: 1 });
  assert.equal(api.sends.length, 0);
  assert.equal(api.writes.length, 0);
  assert.match(output.join('\n'), /DRY RUN/);
});
