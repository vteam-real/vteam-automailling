import { readApplicantRows, writeRowError, writeRowSuccess } from './sheets.js';
import { renderDocument, renderPlainTemplate } from './templates.js';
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

async function loadTemplates(docs, config) {
  const [pass, fail] = await Promise.all([
    docs.documents.get({ documentId: config.passDocId }),
    docs.documents.get({ documentId: config.failDocId }),
  ]);
  return { pass: pass.data, fail: fail.data };
}

async function runDryRun({ docs, config, rows, dryRunN, logger }) {
  const templates = await loadTemplates(docs, config);
  const selected = { pass: 0, fail: 0 };
  let rendered = 0;
  for (const row of rows) {
    if (normalize(row.data[config.columns.status]) === 'sent') continue;
    const result = normalize(row.data[config.columns.result]);
    if (!['pass', 'fail'].includes(result) || selected[result] >= dryRunN) continue;

    const body = renderDocument(templates[result], row.data);
    const subject = renderPlainTemplate(config.subjects[result], row.data);
    warnUnknownTokens(logger, row.rowNumber, [body.unknownTokens, subject.unknownTokens]);
    logger.log(`\n===== DRY RUN: row ${row.rowNumber} (${result}) =====`);
    logger.log(`To: ${row.data[config.columns.email]}`);
    logger.log(`Subject: ${subject.text}`);
    logger.log(body.html);
    selected[result] += 1;
    rendered += 1;
  }
  logger.log(`\nDry run complete: ${selected.pass} pass, ${selected.fail} fail, ${rendered} total. No messages or Sheet updates were made.`);
  return { dryRun: true, rendered, selected };
}

export async function runBulkMailer({
  sheets,
  docs,
  gmail,
  config,
  dryRunN = null,
  logger = console,
  now = () => new Date(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}) {
  const initial = await readApplicantRows(sheets, config);
  if (dryRunN !== null) return runDryRun({ docs, config, rows: initial.rows, dryRunN, logger });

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

    const body = renderDocument(templates[validated.result], row.data);
    const subject = renderPlainTemplate(config.subjects[validated.result], row.data);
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
