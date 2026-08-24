export function validateEmail(email) {
  const value = String(email).trim();
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/[\r\n]/.test(value);
}

export function buildRawMessage({ to, subject, html }) {
  if (!validateEmail(to)) throw new Error(`Invalid recipient email: ${to}`);
  if (!subject.trim()) throw new Error('Rendered subject is empty.');
  if (/[\r\n]/.test(subject)) throw new Error('Rendered subject contains a newline.');

  const encodedSubject = Buffer.from(subject, 'utf8').toString('base64');
  const encodedBody = Buffer.from(html, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
  const mime = [
    `To: ${to.trim()}`,
    `Subject: =?UTF-8?B?${encodedSubject}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
  ].join('\r\n');
  return Buffer.from(mime, 'utf8').toString('base64url');
}

export async function sendHtmlEmail(gmail, message) {
  return gmail.users.messages.send({
    userId: 'me',
    requestBody: { raw: buildRawMessage(message) },
  });
}
