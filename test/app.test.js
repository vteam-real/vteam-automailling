import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findDuplicateRows, runBulkMailer } from '../src/app.js';

const headers = [
  'name', 'email', 'position', 'result', 'time', 'date', 'room',
  'interview_status', 'interview_sent_date', 'interview_error',
  'status', 'sent_date', 'error',
];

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

const interviewDoc = {
  body: { content: [{ paragraph: { elements: [{ textRun: {
    content: 'Interview {{name}} at {{time}}{{date}} in {{room}}\n',
  } }] } }] },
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
    docs: { documents: { get: async ({ documentId }) => ({ data: documentId === 'interview' ? interviewDoc : doc }) } },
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
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), 'vteam-dry-run-'));
  try {
    const result = await runBulkMailer({
      ...api,
      config: config(),
      dryRunN: 1,
      dryRunOutputDirectory: outputDirectory,
      logger: { log: (message) => output.push(message), warn() {}, error() {} },
    });
    assert.deepEqual(result.selected, { pass: 1, fail: 1, interview: 0 });
    assert.equal(api.sends.length, 0);
    assert.equal(api.writes.length, 0);
    assert.deepEqual(result.files, [
      path.join(outputDirectory, 'row-2-pass.html'),
      path.join(outputDirectory, 'row-4-fail.html'),
    ]);
    const passPreview = await readFile(result.files[0], 'utf8');
    assert.match(passPreview, /<!doctype html>/);
    assert.match(passPreview, /<title>Pass: A<\/title>/);
    assert.match(passPreview, /Hi Person 2, A/);
    assert.match(output.join('\n'), /Preview:/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('dry run renders interview confirmations for scheduled rows including sent result rows', async () => {
  const scheduled = row(2, 'a@example.com', 'A', 'pass', 'sent');
  Object.assign(scheduled.data, { time: '09:30, ', date: '30/08/2026', room: 'A101' });
  const api = services([scheduled]);
  const interviewConfig = config();
  interviewConfig.interviewConfirmationDocId = 'interview';
  interviewConfig.subjects.interviewConfirmation = 'Interview: {{name}}';
  Object.assign(interviewConfig.columns, {
    time: 'time', date: 'date', room: 'room',
    interviewStatus: 'interview_status',
    interviewSentDate: 'interview_sent_date',
    interviewError: 'interview_error',
  });
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), 'vteam-interview-dry-run-'));

  try {
    const result = await runBulkMailer({
      ...api,
      config: interviewConfig,
      mailType: 'interview',
      dryRunN: 1,
      dryRunOutputDirectory: outputDirectory,
      logger: quietLogger(),
    });
    assert.deepEqual(result.selected, { pass: 0, fail: 0, interview: 1 });
    assert.equal(api.sends.length, 0);
    assert.equal(api.writes.length, 0);
    assert.deepEqual(result.files, [path.join(outputDirectory, 'row-2-interview.html')]);
    const preview = await readFile(result.files[0], 'utf8');
    assert.match(preview, /Interview Person 2 at 09:30, 30\/08\/2026 in A101/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('interview mode sends only the interview template and uses separate tracking columns', async () => {
  const scheduled = row(2, 'a@example.com', 'A', 'pass', 'sent');
  Object.assign(scheduled.data, {
    time: '09:30, ', date: '30/08/2026', room: 'A101',
    interview_status: '', interview_sent_date: '', interview_error: '',
  });
  const completed = structuredClone(scheduled);
  Object.assign(completed.data, {
    interview_status: 'sent',
    interview_sent_date: '2026-08-25T03:00:00.000Z',
  });
  const api = services([scheduled], [completed]);
  const interviewConfig = config();
  interviewConfig.interviewConfirmationDocId = 'interview';
  interviewConfig.subjects.interviewConfirmation = 'Interview: {{name}}';
  Object.assign(interviewConfig.columns, {
    time: 'time', date: 'date', room: 'room',
    interviewStatus: 'interview_status',
    interviewSentDate: 'interview_sent_date',
    interviewError: 'interview_error',
  });

  const result = await runBulkMailer({
    ...api,
    config: interviewConfig,
    mailType: 'interview',
    logger: quietLogger(),
    now: () => new Date('2026-08-25T03:00:00.000Z'),
  });

  assert.deepEqual(result, { sent: 1, failed: 0, remaining: 0 });
  assert.equal(api.sends.length, 1);
  assert.equal(api.writes.length, 1);
  const mime = Buffer.from(api.sends[0].requestBody.raw, 'base64url').toString('utf8');
  assert.match(mime, /SW50ZXJ2aWV3OiBQZXJzb24gMg==/);
  assert.deepEqual(
    api.writes[0].requestBody.data.map((entry) => entry.range),
    ["'Applicants'!H2", "'Applicants'!I2", "'Applicants'!J2"],
  );
});
