import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRawMessage, sendHtmlEmail } from '../src/mailer.js';

test('builds base64url UTF-8 HTML MIME', () => {
  const raw = buildRawMessage({ to: 'ada@example.com', subject: 'Kết quả', html: '<p>Xin chào</p>' });
  const mime = Buffer.from(raw, 'base64url').toString('utf8');
  assert.match(mime, /To: ada@example\.com/);
  assert.match(mime, /Subject: =\?UTF-8\?B\?/);
  assert.match(mime, /Content-Type: text\/html/);
  assert.equal(/[+/=]/.test(raw), false);
});

test('rejects newline injection in subjects', () => {
  assert.throws(
    () => buildRawMessage({ to: 'ada@example.com', subject: 'Hello\nBcc: bad@example.com', html: 'x' }),
    /newline/,
  );
});

test('sends through Gmail as the authenticated user', async () => {
  let request;
  const gmail = { users: { messages: { send: async (value) => { request = value; return { data: { id: '1' } }; } } } };
  await sendHtmlEmail(gmail, { to: 'ada@example.com', subject: 'Hello', html: '<p>Hello</p>' });
  assert.equal(request.userId, 'me');
  assert.ok(request.requestBody.raw);
});
