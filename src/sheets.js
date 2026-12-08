// EXPORT to Google Sheets with a service account. No dependencies: the OAuth token is a JWT signed
// with Node's crypto module, then the Sheets API v4 is called with fetch.
//
// Setup (once): create a service account in Google Cloud, enable the Google Sheets API, download the
// JSON key, put its path in GOOGLE_SERVICE_ACCOUNT_FILE (.env), and share the spreadsheet with the
// service account's email address (Editor). The key file never goes into git.
import { createSign } from 'node:crypto';
import fs from 'node:fs';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

const b64url = (input) => Buffer.from(input).toString('base64url');

/** Signed JWT for the OAuth 2.0 JWT-bearer flow. */
export function buildJwt({ clientEmail, privateKey, tokenUri, now = Math.floor(Date.now() / 1000) }) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: clientEmail, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(privateKey).toString('base64url')}`;
}

export function loadServiceAccount(file) {
  if (!file) throw new Error('GOOGLE_SERVICE_ACCOUNT_FILE is not set (path to the service account JSON key).');
  const key = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!key.client_email || !key.private_key) throw new Error(`${file} is not a service account key (client_email / private_key missing).`);
  return key;
}

/** Converts row objects to a 2-D array: header row first, then one row per object. */
export function toValues(columns, rows) {
  return [columns, ...rows.map((r) => columns.map((c) => (r[c] === null || r[c] === undefined ? '' : r[c])))];
}

export function createSheetsClient({ serviceAccount, fetchImpl = fetch }) {
  let token = null;

  async function accessToken() {
    if (token && token.expires > Date.now() + 60_000) return token.value;
    const tokenUri = serviceAccount.token_uri || 'https://oauth2.googleapis.com/token';
    const assertion = buildJwt({ clientEmail: serviceAccount.client_email, privateKey: serviceAccount.private_key, tokenUri });
    const res = await fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) throw new Error(`Google sign-in failed (HTTP ${res.status}): ${json.error_description || json.error || 'no token'}`);
    token = { value: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  async function call(url, method, body) {
    const res = await fetchImpl(url, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  }

  return {
    /** Adds a new tab (a numbered suffix if the name is taken) and writes the table into it. */
    async writeTable(spreadsheetId, tabName, columns, rows) {
      let tab = tabName;
      for (let n = 2; ; n++) {
        const r = await call(`${SHEETS}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, 'POST', {
          requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }],
        });
        if (r.ok) break;
        const msg = r.json?.error?.message || '';
        if (r.status === 400 && /already exists/i.test(msg) && n < 20) {
          tab = `${tabName}-${n}`;
          continue;
        }
        if (r.status === 403 || r.status === 404) {
          throw new Error(`Cannot open spreadsheet ${spreadsheetId} (HTTP ${r.status}). Share it with ${serviceAccount.client_email} as Editor.`);
        }
        throw new Error(`Could not add tab "${tab}" (HTTP ${r.status}): ${msg}`);
      }
      const values = toValues(columns, rows);
      const range = encodeURIComponent(`'${tab}'!A1`);
      const w = await call(`${SHEETS}/${encodeURIComponent(spreadsheetId)}/values/${range}?valueInputOption=RAW`, 'PUT', { values });
      if (!w.ok) throw new Error(`Could not write rows (HTTP ${w.status}): ${w.json?.error?.message || ''}`);
      return { tab, rows: rows.length, updatedCells: w.json.updatedCells ?? null };
    },
  };
}
