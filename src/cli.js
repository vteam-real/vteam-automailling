#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { google } from 'googleapis';
import { loadConfig } from './config.js';
import { authorize } from './auth.js';
import { runBulkMailer } from './app.js';

function usage() {
  return `Usage:
  npm start -- --mail-type results
  npm start -- --mail-type interview
  npm start -- --mail-type TYPE --dry-run N
  npm start -- --mail-type TYPE --dry-run N --dry-run-output path/to/previews
  npm start -- --mail-type TYPE --config path/to/config.json

Options:
  --config PATH  Config file (default: config.json)
  --mail-type TYPE  Required: send/preview "results" or "interview"
  --dry-run N    Preview up to N rows of the selected mail type; do not send or update the Sheet
  --dry-run-output PATH  HTML preview directory (default: dry-run-output)
  --help         Show this help`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: 'config.json' },
      'mail-type': { type: 'string' },
      'dry-run': { type: 'string' },
      'dry-run-output': { type: 'string', default: 'dry-run-output' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  });

  if (values.help) {
    console.log(usage());
    return;
  }

  let dryRunN = null;
  if (values['dry-run'] !== undefined) {
    dryRunN = Number(values['dry-run']);
    if (!Number.isInteger(dryRunN) || dryRunN < 1) throw new Error('--dry-run must be a positive integer.');
  }
  if (!['results', 'interview'].includes(values['mail-type'])) {
    throw new Error('--mail-type must be "results" or "interview".');
  }

  const config = await loadConfig(values.config);
  const auth = await authorize(config);
  await runBulkMailer({
    sheets: google.sheets({ version: 'v4', auth }),
    docs: google.docs({ version: 'v1', auth }),
    gmail: google.gmail({ version: 'v1', auth }),
    config,
    mailType: values['mail-type'],
    dryRunN,
    dryRunOutputDirectory: values['dry-run-output'],
  });
}

main().catch((error) => {
  console.error(`Fatal: ${error.message}`);
  process.exitCode = 1;
});
