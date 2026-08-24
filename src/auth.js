import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { google } from 'googleapis';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

function extractClient(credentials) {
  const client = credentials.installed;
  if (!client?.client_id || !client?.client_secret) {
    throw new Error('OAuth credentials must be downloaded for a Desktop app and contain an "installed" client.');
  }
  return client;
}

async function readJson(filePath, description) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${description} ${filePath}: ${error.message}`);
  }
}

async function tryReadToken(tokenPath) {
  try {
    return JSON.parse(await readFile(tokenPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Cannot read OAuth token ${tokenPath}: ${error.message}`);
  }
}

async function saveToken(tokenPath, tokens) {
  await writeFile(tokenPath, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  await chmod(tokenPath, 0o600);
}

function waitForAuthorizationCode(oauth2Client, logger) {
  return new Promise((resolve, reject) => {
    const state = randomBytes(24).toString('hex');
    let settled = false;
    let timeout;
    const server = createServer((request, response) => {
      const requestUrl = new URL(request.url, 'http://127.0.0.1');
      if (requestUrl.pathname !== '/') {
        response.writeHead(404).end('Not found');
        return;
      }

      const error = requestUrl.searchParams.get('error');
      const code = requestUrl.searchParams.get('code');
      const returnedState = requestUrl.searchParams.get('state');
      if (error || !code || returnedState !== state) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Authorization failed. You can close this tab.');
        finish(new Error(error ? `Google authorization failed: ${error}` : 'Invalid OAuth callback.'));
        return;
      }

      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Authorization complete. You can close this tab and return to the terminal.');
      finish(null, code);
    });

    function finish(error, code) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      server.close(() => (error ? reject(error) : resolve(code)));
    }

    server.on('error', (error) => finish(error));
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const redirectUri = `http://127.0.0.1:${address.port}`;
      oauth2Client.redirectUri = redirectUri;
      const url = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: SCOPES,
        state,
      });
      logger.log('\nOpen this URL in your browser to authorize the app:\n');
      logger.log(url);
      logger.log('\nWaiting for the Google OAuth callback...');
    });

    timeout = setTimeout(() => finish(new Error('OAuth authorization timed out after 5 minutes.')), 5 * 60 * 1000);
  });
}

export async function authorize({ credentialsPath, tokenPath, logger = console }) {
  const credentials = await readJson(credentialsPath, 'OAuth credentials');
  const client = extractClient(credentials);
  const savedTokens = await tryReadToken(tokenPath);

  if (savedTokens) {
    const oauth2Client = new google.auth.OAuth2(client.client_id, client.client_secret);
    oauth2Client.setCredentials(savedTokens);
    return oauth2Client;
  }

  const oauth2Client = new google.auth.OAuth2(client.client_id, client.client_secret);
  const code = await waitForAuthorizationCode(oauth2Client, logger);
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);
  await saveToken(tokenPath, tokens);
  logger.log(`OAuth token saved to ${tokenPath}`);
  return oauth2Client;
}
