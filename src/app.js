import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readApplicantRows, writeRowError, writeRowSuccess } from './sheets.js';
import { escapeHtml, renderDocument, renderPlainTemplate } from './templates.js';
import { sendHtmlEmail, validateEmail } from './mailer.js';

const SENT_WRITE_REVIEW_PREFIX = 'REVIEW_SENT_STATUS:';

function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
}

function duplicateKey(row, columns) {
  const email = normalize(row.data[columns.email]);
  const position = normalize(row.data[columns.position]).replaceAll(/\s+/g, ' ');
  return email && position ? `${email}\u0000${position}` : null;
}

export function findDuplicateRows(rows, columns) {
  const groups = new Map();
  for (const row of rows) {
    const key = duplicateKey(row, columns);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(row.rowNumber);
    groups.set(key, group);
  }
  return new Map([...groups].filter(([, rowNumbers]) => rowNumbers.length > 1));
}

async function retry(operation, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
    }
  }
  throw lastError;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function warnUnknownTokens(logger, rowNumber, tokenGroups) {
  const tokens = [...new Set(tokenGroups.flat())];
  if (tokens.length) logger.warn(`Row ${rowNumber}: unknown template token(s) left unchanged: ${tokens.join(', ')}`);
}

function validateRow(row, config, duplicateRows) {
  const columns = config.columns;
  const email = row.data[columns.email];
  const result = normalize(row.data[columns.result]);
  if (!validateEmail(email)) throw new Error(`Invalid recipient email: ${email || '(blank)'}`);
  if (!['pass', 'fail'].includes(result)) throw new Error(`Result must be pass or fail, received: ${row.data[columns.result] || '(blank)'}`);

  const key = duplicateKey(row, columns);
  if (key && duplicateRows.has(key)) {
    throw new Error(`Duplicate application for the same email and position; review Sheet rows ${duplicateRows.get(key).join(', ')}.`);
  }
  return { email: String(email).trim(), result };
}

async function loadTemplates(docs, config, { mailType = 'results' } = {}) {
  if (mailType === 'interview') {
    if (!config.interviewConfirmationDocId) {
      throw new Error('Interview mail requires interviewConfirmationDocId and its subject/column configuration.');
    }
    const interview = await docs.documents.get({ documentId: config.interviewConfirmationDocId });
    return { pass: null, fail: null, interview: interview.data };
  }
  const [pass, fail, collaboratorPass, collaboratorFail] = await Promise.all([
    docs.documents.get({ documentId: config.passDocId }),
    docs.documents.get({ documentId: config.failDocId }),
    config.collaboratorPassDocId ? docs.documents.get({ documentId: config.collaboratorPassDocId }) : null,
    config.collaboratorFailDocId ? docs.documents.get({ documentId: config.collaboratorFailDocId }) : null,
  ]);
  return {
    pass: pass.data,
    fail: fail.data,
    collaboratorPass: collaboratorPass?.data ?? pass.data,
    collaboratorFail: collaboratorFail?.data ?? fail.data,
    interview: null,
  };
}

function interviewValuesForRow(row, config) {
  return {
    ...row.data,
    name: row.data[config.columns.name],
  };
}

function renderInterview(template, row, config) {
  const values = interviewValuesForRow(row, config);
  const body = renderDocument(template, values, {
    replacements: {
      '[TÊN]': values.name,
    },
  });
  const subject = renderPlainTemplate(config.subjects.interviewConfirmation, values);
  return { body, subject, values };
}

function isCollaboratorRow(row, config) {
  const position = normalize(row.data[config.columns.position]).replaceAll(/\s+/g, ' ');
  return position === 'cộng tác viên';
}

function resultTemplateForRow(templates, row, config, result) {
  const key = isCollaboratorRow(row, config)
    ? `collaborator${result[0].toUpperCase()}${result.slice(1)}`
    : result;
  return templates[key];
}

function resultSubjectForRow(row, config, result) {
  const key = isCollaboratorRow(row, config)
    ? `collaborator${result[0].toUpperCase()}${result.slice(1)}`
    : result;
  return config.subjects[key] ?? config.subjects[result];
}

function previewDocument(subject, body) {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body>
${body}
</body>
</html>
`;
}

async function runDryRun({ docs, config, rows, dryRunN, mailType, outputDirectory, logger }) {
  const templates = await loadTemplates(docs, config, { mailType });
  const absoluteOutputDirectory = path.resolve(outputDirectory);
  await mkdir(absoluteOutputDirectory, { recursive: true });
  const selected = { pass: 0, fail: 0, interview: 0 };
  const files = [];
  let rendered = 0;

  async function exportPreview(row, type, recipient, subject, body) {
    warnUnknownTokens(logger, row.rowNumber, [body.unknownTokens, subject.unknownTokens]);
    logger.log(`\n===== DRY RUN: row ${row.rowNumber} (${type}) =====`);
    logger.log(`To: ${recipient}`);
    logger.log(`Subject: ${subject.text}`);
    logger.log(body.html);
    const previewPath = path.join(absoluteOutputDirectory, `row-${row.rowNumber}-${type}.html`);
    await writeFile(previewPath, previewDocument(subject.text, body.html), 'utf8');
    files.push(previewPath);
    logger.log(`Preview: ${previewPath}`);
    selected[type] += 1;
    rendered += 1;
  }

  for (const row of rows) {
    const recipient = row.data[config.columns.email];
    const result = normalize(row.data[config.columns.result]);
    if (
      mailType === 'results'
      &&
      normalize(row.data[config.columns.status]) !== 'sent'
      && ['pass', 'fail'].includes(result)
      && selected[result] < dryRunN
    ) {
      const body = renderDocument(resultTemplateForRow(templates, row, config, result), row.data);
      const subject = renderPlainTemplate(resultSubjectForRow(row, config, result), row.data);
      await exportPreview(row, result, recipient, subject, body);
    }

    if (
      mailType === 'interview'
      && selected.interview < dryRunN
    ) {
      const interviewValues = interviewValuesForRow(row, config);
      const requiredValues = [recipient, interviewValues.name];
      if (requiredValues.every((value) => String(value ?? '').trim())) {
        const { body, subject } = renderInterview(templates.interview, row, config);
        await exportPreview(row, 'interview', recipient, subject, body);
      }
    }
  }
  logger.log(`\nDry run complete: ${selected.pass} pass, ${selected.fail} fail, ${selected.interview} interview, ${rendered} total. HTML previews: ${absoluteOutputDirectory}. No messages or Sheet updates were made.`);
  return { dryRun: true, rendered, selected, outputDirectory: absoluteOutputDirectory, files };
}

async function runInterviewMailer({ sheets, docs, gmail, config, initial, logger, now, sleep }) {
  const pendingRows = initial.rows;
  const templates = pendingRows.length ? await loadTemplates(docs, config, { mailType: 'interview' }) : null;
  let sent = 0;
  let failed = 0;
  let attemptedGmail = false;

  for (const row of pendingRows) {
    const values = interviewValuesForRow(row, config);
    const email = String(row.data[config.columns.email] ?? '').trim();
    let validationError = null;
    if (!validateEmail(email)) validationError = `Invalid recipient email: ${email || '(blank)'}`;
    else if (!String(values.name ?? '').trim()) validationError = 'Missing interview field: name.';
    if (validationError) {
      failed += 1;
      logger.error(`Row ${row.rowNumber}: ${validationError}`);
      continue;
    }

    const { body, subject } = renderInterview(templates.interview, row, config);
    warnUnknownTokens(logger, row.rowNumber, [body.unknownTokens, subject.unknownTokens]);
    if (attemptedGmail && config.delayMs > 0) await sleep(config.delayMs);
    attemptedGmail = true;
    try {
      await sendHtmlEmail(gmail, { to: email, subject: subject.text, html: body.html });
      sent += 1;
      logger.log(`Row ${row.rowNumber}: interview confirmation sent to ${email}.`);
    } catch (error) {
      failed += 1;
      logger.error(`Row ${row.rowNumber}: ${errorMessage(error)}`);
    }
  }

  logger.log(`\nInterview run complete: ${sent} sent, ${failed} failed. No Sheet updates were made.`);
  return { sent, failed };
}

export async function runBulkMailer({
  sheets,
  docs,
  gmail,
  config,
  mailType = 'results',
  dryRunN = null,
  dryRunOutputDirectory = 'dry-run-output',
  logger = console,
  now = () => new Date(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}) {
  if (!['results', 'interview'].includes(mailType)) {
    throw new Error('mailType must be "results" or "interview".');
  }
  if (mailType === 'interview' && !config.interviewConfirmationDocId) {
    throw new Error('Interview mail requires interviewConfirmationDocId and its subject/column configuration.');
  }
  const initial = await readApplicantRows(sheets, config);
  if (dryRunN !== null) {
    return runDryRun({
      docs,
      config,
      rows: initial.rows,
      dryRunN,
      mailType,
      outputDirectory: dryRunOutputDirectory,
      logger,
    });
  }

  if (mailType === 'interview') {
    return runInterviewMailer({ sheets, docs, gmail, config, initial, logger, now, sleep });
  }

  const duplicateRows = findDuplicateRows(initial.rows, config.columns);
  const hasEligibleRows = initial.rows.some((row) => normalize(row.data[config.columns.status]) !== 'sent');
  const templates = hasEligibleRows ? await loadTemplates(docs, config) : null;
  let sent = 0;
  let failed = 0;
  let attemptedGmail = false;

  for (const row of initial.rows) {
    if (normalize(row.data[config.columns.status]) === 'sent') continue;
    if (String(row.data[config.columns.error]).startsWith(SENT_WRITE_REVIEW_PREFIX)) {
      failed += 1;
      logger.error(`Row ${row.rowNumber}: skipped because Gmail previously accepted it but Sheet confirmation requires review.`);
      continue;
    }

    let validated;
    try {
      validated = validateRow(row, config, duplicateRows);
    } catch (error) {
      failed += 1;
      const message = errorMessage(error);
      logger.error(`Row ${row.rowNumber}: ${message}`);
      try {
        await retry(() => writeRowError(sheets, config, initial.headerIndexes, row.rowNumber, message));
      } catch (writeError) {
        logger.error(`Row ${row.rowNumber}: could not write error to Sheet: ${errorMessage(writeError)}`);
      }
      continue;
    }

    const body = renderDocument(resultTemplateForRow(templates, row, config, validated.result), row.data);
    const subject = renderPlainTemplate(resultSubjectForRow(row, config, validated.result), row.data);
    warnUnknownTokens(logger, row.rowNumber, [body.unknownTokens, subject.unknownTokens]);

    if (attemptedGmail && config.delayMs > 0) await sleep(config.delayMs);
    attemptedGmail = true;
    let gmailAccepted = false;
    let acceptedAt;
    try {
      await sendHtmlEmail(gmail, { to: validated.email, subject: subject.text, html: body.html });
      gmailAccepted = true;
      acceptedAt = now().toISOString();
      sent += 1;
      await retry(() => writeRowSuccess(sheets, config, initial.headerIndexes, row.rowNumber, acceptedAt));
      logger.log(`Row ${row.rowNumber}: sent to ${validated.email} (${validated.result}).`);
    } catch (error) {
      failed += 1;
      const detail = errorMessage(error);
      const message = gmailAccepted
        ? `${SENT_WRITE_REVIEW_PREFIX} [accepted_at=${acceptedAt}] Gmail accepted the message, but the sent status could not be saved. Verify Gmail Sent before changing this row. ${detail}`
        : detail;
      logger.error(`Row ${row.rowNumber}: ${message}`);
      try {
        await retry(() => writeRowError(sheets, config, initial.headerIndexes, row.rowNumber, message));
      } catch (writeError) {
        logger.error(`Row ${row.rowNumber}: could not write error to Sheet: ${errorMessage(writeError)}`);
      }
    }
  }

  const final = await readApplicantRows(sheets, config);
  const remaining = final.rows.filter((row) => normalize(row.data[config.columns.status]) !== 'sent').length;
  logger.log(`\nRun complete: ${sent} sent, ${failed} failed/review, ${remaining} remaining.`);
  return { sent, failed, remaining };
}
