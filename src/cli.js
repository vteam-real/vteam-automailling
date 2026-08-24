#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { google } from 'googleapis';
import { loadConfig } from './config.js';
import { authorize } from './auth.js';
import { runBulkMailer } from './app.js';

function usage() {
  return `Usage:
  npm start
  npm start -- --dry-run N
  npm start -- --config path/to/config.json

Options:
  --config PATH  Config file (default: config.json)
  --dry-run N    Print up to N unsent pass rows and N unsent fail rows; do not send or write
  --help         Show this help`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: 'config.json' },
      'dry-run': { type: 'string' },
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

  const config = await loadConfig(values.config);
  const auth = await authorize(config);
  await runBulkMailer({
    sheets: google.sheets({ version: 'v4', auth }),
    docs: google.docs({ version: 'v1', auth }),
    gmail: google.gmail({ version: 'v1', auth }),
    config,
    dryRunN,
  });
}

main().catch((error) => {
  console.error(`Fatal: ${error.message}`);
  process.exitCode = 1;
});
