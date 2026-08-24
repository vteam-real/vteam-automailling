import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig } from '../src/config.js';

function validConfig() {
  return {
    spreadsheetId: 'sheet-id',
    sheetName: 'Applicants',
    passDocId: 'pass-id',
    failDocId: 'fail-id',
    delayMs: 1500,
    subjects: { pass: 'Pass {{position}}', fail: 'Fail {{position}}' },
    columns: {
      name: 'name', email: 'email', position: 'position', result: 'result',
      status: 'status', sentDate: 'sent_date', error: 'error',
    },
  };
}

test('validates a complete configuration', () => {
  assert.doesNotThrow(() => validateConfig(validConfig()));
});

test('rejects placeholder IDs', () => {
  const placeholder = validConfig();
  placeholder.spreadsheetId = 'REPLACE_WITH_SHEET_ID';
  assert.throws(() => validateConfig(placeholder), /placeholder/);
});
