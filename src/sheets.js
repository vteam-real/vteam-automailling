function quoteSheetName(sheetName) {
  return `'${sheetName.replaceAll("'", "''")}'`;
}

export function columnToA1(index) {
  let value = index + 1;
  let letters = '';
  while (value > 0) {
    value -= 1;
    letters = String.fromCharCode(65 + (value % 26)) + letters;
    value = Math.floor(value / 26);
  }
  return letters;
}

export async function readApplicantRows(sheets, config) {
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: config.spreadsheetId,
    range: `${quoteSheetName(config.sheetName)}!A:ZZZ`,
    valueRenderOption: 'FORMATTED_VALUE',
  });
  const values = response.data.values ?? [];
  if (values.length === 0) {
    throw new Error(`Worksheet "${config.sheetName}" is empty.`);
  }

  const headers = values[0].map((value) => String(value).trim());
  const duplicates = headers.filter((header, index) => header && headers.indexOf(header) !== index);
  if (duplicates.length) {
    throw new Error(`Duplicate Sheet headers: ${[...new Set(duplicates)].join(', ')}`);
  }

  const headerIndexes = Object.fromEntries(headers.map((header, index) => [header, index]));
  for (const configuredName of Object.values(config.columns)) {
    if (!(configuredName in headerIndexes)) {
      throw new Error(`Required Sheet header not found: ${configuredName}`);
    }
  }

  const rows = values.slice(1).map((valuesForRow, index) => {
    const data = Object.fromEntries(headers.map((header, columnIndex) => [header, String(valuesForRow[columnIndex] ?? '')]));
    return { rowNumber: index + 2, data };
  });
  return { headers, headerIndexes, rows };
}

function cellRange(config, columnIndex, rowNumber) {
  const column = columnToA1(columnIndex);
  return `${quoteSheetName(config.sheetName)}!${column}${rowNumber}`;
}

async function batchWrite(sheets, config, data) {
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: config.spreadsheetId,
    requestBody: {
      valueInputOption: 'RAW',
      data,
    },
  });
}

export async function writeRowSuccess(sheets, config, headerIndexes, rowNumber, timestamp, columnKeys = {}) {
  const statusKey = columnKeys.status ?? 'status';
  const sentDateKey = columnKeys.sentDate ?? 'sentDate';
  const errorKey = columnKeys.error ?? 'error';
  await batchWrite(sheets, config, [
    {
      range: cellRange(config, headerIndexes[config.columns[statusKey]], rowNumber),
      values: [['sent']],
    },
    {
      range: cellRange(config, headerIndexes[config.columns[sentDateKey]], rowNumber),
      values: [[timestamp]],
    },
    {
      range: cellRange(config, headerIndexes[config.columns[errorKey]], rowNumber),
      values: [['']],
    },
  ]);
}

export async function writeRowError(sheets, config, headerIndexes, rowNumber, error, columnKey = 'error') {
  await batchWrite(sheets, config, [
    {
      range: cellRange(config, headerIndexes[config.columns[columnKey]], rowNumber),
      values: [[String(error).replaceAll(/\s+/g, ' ').trim().slice(0, 500)]],
    },
  ]);
}
