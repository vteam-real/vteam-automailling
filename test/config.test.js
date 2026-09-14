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

test('validates interview confirmation config as an optional pair', () => {
  const complete = validConfig();
  complete.interviewConfirmationDocId = 'interview-id';
  complete.subjects.interviewConfirmation = 'Interview for {{name}}';
  assert.doesNotThrow(() => validateConfig(complete));

  const incomplete = validConfig();
  incomplete.interviewConfirmationDocId = 'interview-id';
  assert.throws(() => validateConfig(incomplete), /both interviewConfirmationDocId/);
});

test('validates collaborator result templates and subjects as a complete set', () => {
  const complete = validConfig();
  complete.collaboratorPassDocId = 'collaborator-pass';
  complete.collaboratorFailDocId = 'collaborator-fail';
  complete.subjects.collaboratorPass = 'CTV pass';
  complete.subjects.collaboratorFail = 'CTV fail';
  assert.doesNotThrow(() => validateConfig(complete));

  delete complete.subjects.collaboratorFail;
  assert.throws(() => validateConfig(complete), /subjects.collaboratorFail/);
});
