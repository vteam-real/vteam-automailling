# VTeam Applicant Automail

A resumable Node.js CLI that reads applicant results from Google Sheets, renders pass/fail Google Docs as HTML, sends through Gmail, and writes the result back to the Sheet.

Each Sheet row is one application. The same applicant can apply to several positions and receives one position-specific email per row. Rows with the same normalized email **and** position are held for manual duplicate review.

## Prerequisites

- Node.js 20 or newer
- A Google account that can edit the applicant Sheet, read both template Docs, and send from Gmail
- These exact headers in row 1 (or equivalent names configured in `columns`):

  `name`, `email`, `position`, `result`, `status`, `sent_date`, `error`

Other headers can be used as `{{token}}` placeholders in a template. Result values must be `pass` or `fail` (case and surrounding whitespace are ignored).

## Google OAuth setup

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable **Google Sheets API**, **Google Docs API**, and **Gmail API** under **APIs & Services → Library**.
3. Configure the OAuth consent screen. For an external app in testing, add the Gmail account that will send mail as a test user.
4. Under **APIs & Services → Credentials**, create an **OAuth client ID** with application type **Desktop app**.
5. Download the client JSON, place it in this directory, and rename it to `credentials.json`.

The first run prints a Google authorization URL and waits on a temporary localhost callback. Open the URL, approve access, and return to the terminal. The resulting refresh credentials are stored in `token.json` with owner-only permissions.

`credentials.json`, `token.json`, and `config.json` are ignored by Git. Treat all three as private. If OAuth scopes or accounts change, delete `token.json` and authorize again.

## Install and configure

```bash
npm install
cp config.example.json config.json
```

Edit `config.json`:

```json
{
  "spreadsheetId": "your-spreadsheet-id",
  "sheetName": "Form Responses 1",
  "passDocId": "your-pass-document-id",
  "failDocId": "your-fail-document-id",
  "delayMs": 1500,
  "subjects": {
    "pass": "Application result for {{position}}",
    "fail": "Application result for {{position}}"
  },
  "columns": {
    "name": "name",
    "email": "email",
    "position": "position",
    "result": "result",
    "status": "status",
    "sentDate": "sent_date",
    "error": "error"
  },
  "credentialsPath": "credentials.json",
  "tokenPath": "token.json"
}
```

`delayMs` may be omitted; it defaults to `1500` milliseconds between Gmail calls.

IDs are the strings found in the corresponding Google URLs. For example, a Sheet URL contains `/spreadsheets/d/SHEET_ID/` and a Doc URL contains `/document/d/DOC_ID/`.

Keep `{{position}}` in each subject when applicants may apply to multiple departments. Template tokens are matched to Sheet headers after trimming the token name. Unknown tokens are left visible and reported as warnings; known columns with blank values render as blank.

When `position` is `cộng tác viên` (case- and whitespace-insensitive), an immediately preceding `ban` in `ban {{position}}` is removed automatically. Other position values and other occurrences of `ban` are unchanged.

The HTML renderer preserves document width; paragraphs and line breaks; alignment, line spacing, paragraph spacing, indentation, direction, shading, and borders; email-safe lists; fixed-width tables, merged cells, row heights, padding, vertical alignment, backgrounds, and borders; bold, italic, underline, strikethrough, superscript/subscript, small caps, links, font family, weight, size, and text/background color. Inline images are rendered at their Docs dimensions, and thin drawing objects are preserved as horizontal or vertical rules.

The renderer uses inline CSS and presentation tables because those survive Gmail and common email clients more reliably than document-oriented HTML. Font families still require the recipient to have the selected font installed. Google Docs and HTML email are different layout systems, so pagination, floating/complex drawings, and client-specific font substitution cannot be pixel-identical; attach a PDF when exact print-layout fidelity is required.

## Validate with a dry run

Render up to two unsent pass rows and two unsent fail rows:

```bash
npm start -- --dry-run 2
```

Dry-run mode reads the Sheet and Docs and prints recipient, subject, and HTML. It does not call Gmail or update the Sheet.

## Send the batch

Run once today:

```bash
npm start
```

The CLI:

1. Skips rows whose status is `sent`.
2. Holds exact email-and-position duplicates and records their conflicting row numbers in `error`.
3. Sends eligible rows sequentially, waiting 1500 ms by default between Gmail calls.
4. Writes `sent`, an ISO timestamp, and clears `error` after each successful message.
5. Records row-level failures and continues with the rest of the batch.
6. Continues until every eligible unsent row has been attempted.

The application does not impose a daily send cap. Google Workspace and Gmail may still enforce account-level sending limits; provider rejections are recorded on the affected Sheet row and do not erase successful sends.

At the end, the CLI prints messages sent in this invocation, failures/review rows, and unsent rows remaining.

To use another config file:

```bash
npm start -- --config config.production.json
```

## Duplicate and recovery handling

- `same email + different position`: separate valid applications; send each row independently.
- `same email + same position`: do not send either unsent row until a recruiter removes or corrects the redundant row.
- `same email + same position where one row is already sent`: keep the sent row unchanged and hold the unsent duplicate.
- Gmail accepted a message but its Sheet success write failed: the script writes a `REVIEW_SENT_STATUS:` marker when possible. Future runs skip that row. Check Gmail Sent, then manually set its status/timestamp rather than resending blindly.

There is no transaction spanning Gmail and Sheets. The recovery marker and write retries minimize the narrow failure window, but operators should always investigate a printed `REVIEW_SENT_STATUS:` warning.

## Tests

```bash
npm test
```

Tests use mocked Google clients and do not access a real Google account.
