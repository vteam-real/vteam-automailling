import { readFile } from 'node:fs/promises';
import path from 'node:path';

const REQUIRED_STRING_FIELDS = [
  'spreadsheetId',
  'sheetName',
  'passDocId',
  'failDocId',
];

const REQUIRED_COLUMNS = [
  'name',
  'email',
  'position',
  'result',
  'status',
  'sentDate',
  'error',
];

const INTERVIEW_COLUMNS = [
  'time',
  'date',
  'room',
  'interviewStatus',
  'interviewSentDate',
  'interviewError',
];

export async function loadConfig(configPath) {
  const absolutePath = path.resolve(configPath);
  let parsed;
  try {
    parsed = JSON.parse(await readFile(absolutePath, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read config ${absolutePath}: ${error.message}`);
  }

  const withDefaults = {
    delayMs: 1500,
    ...parsed,
  };
  validateConfig(withDefaults);
  const baseDirectory = path.dirname(absolutePath);
  return {
    ...withDefaults,
    credentialsPath: path.resolve(baseDirectory, withDefaults.credentialsPath ?? 'credentials.json'),
    tokenPath: path.resolve(baseDirectory, withDefaults.tokenPath ?? 'token.json'),
  };
}

export function validateConfig(config) {
  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof config[field] !== 'string' || !config[field].trim()) {
      throw new Error(`Config field "${field}" must be a non-empty string.`);
    }
    if (config[field].startsWith('REPLACE_WITH_')) {
      throw new Error(`Replace the placeholder value for config field "${field}".`);
    }
  }

  if (!Number.isInteger(config.delayMs) || config.delayMs < 0) {
    throw new Error('Config field "delayMs" must be a non-negative integer.');
  }

  if (!config.subjects || typeof config.subjects.pass !== 'string' || typeof config.subjects.fail !== 'string') {
    throw new Error('Config must define string subjects.pass and subjects.fail templates.');
  }
  if (!config.subjects.pass.trim() || !config.subjects.fail.trim()) {
    throw new Error('Pass and fail subject templates cannot be empty.');
  }

  const hasInterviewDoc = config.interviewConfirmationDocId !== undefined;
  const hasInterviewSubject = config.subjects.interviewConfirmation !== undefined;
  if (hasInterviewDoc !== hasInterviewSubject) {
    throw new Error('Config must define both interviewConfirmationDocId and subjects.interviewConfirmation, or neither.');
  }
  if (hasInterviewDoc) {
    if (typeof config.interviewConfirmationDocId !== 'string' || !config.interviewConfirmationDocId.trim()) {
      throw new Error('Config field "interviewConfirmationDocId" must be a non-empty string.');
    }
    if (config.interviewConfirmationDocId.startsWith('REPLACE_WITH_')) {
      throw new Error('Replace the placeholder value for config field "interviewConfirmationDocId".');
    }
    if (typeof config.subjects.interviewConfirmation !== 'string' || !config.subjects.interviewConfirmation.trim()) {
      throw new Error('Interview confirmation subject template cannot be empty.');
    }
  }

  if (!config.columns || typeof config.columns !== 'object') {
    throw new Error('Config must define a columns mapping.');
  }
  for (const column of REQUIRED_COLUMNS) {
    if (typeof config.columns[column] !== 'string' || !config.columns[column].trim()) {
      throw new Error(`Config column mapping "${column}" must be a non-empty string.`);
    }
  }
  if (hasInterviewDoc) {
    for (const column of INTERVIEW_COLUMNS) {
      if (typeof config.columns[column] !== 'string' || !config.columns[column].trim()) {
        throw new Error(`Config column mapping "${column}" must be a non-empty string when interview confirmation is configured.`);
      }
    }
  }
  const configuredColumns = hasInterviewDoc ? [...REQUIRED_COLUMNS, ...INTERVIEW_COLUMNS] : REQUIRED_COLUMNS;
  const mappedNames = configuredColumns.map((key) => config.columns[key].trim());
  if (new Set(mappedNames).size !== mappedNames.length) {
    throw new Error('Each configured column name must be unique.');
  }
}
