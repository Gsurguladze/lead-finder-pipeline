import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { buildJwt, createSheetsClient, toValues } from '../src/sheets.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const serviceAccount = { client_email: 'demo@project.iam.gserviceaccount.com', private_key: privateKey, token_uri: 'https://oauth2.googleapis.com/token' };

test('JWT is RS256-signed with the spreadsheets scope', () => {
  const jwt = buildJwt({ clientEmail: serviceAccount.client_email, privateKey, tokenUri: serviceAccount.token_uri, now: 1000 });
  const [h, c, sig] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.iss, serviceAccount.client_email);
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/spreadsheets');
  assert.equal(claims.exp - claims.iat, 3600);
  const v = createVerify('RSA-SHA256');
  v.update(`${h}.${c}`);
  assert.equal(v.verify(publicKey, Buffer.from(sig, 'base64url')), true);
});

test('toValues: header row, then rows in column order, blanks for missing values', () => {
  assert.deepEqual(toValues(['a', 'b'], [{ a: 1, b: null }, { b: 'x' }]), [['a', 'b'], [1, ''], ['', 'x']]);
});

function fakeGoogle({ existingTabs = [] } = {}) {
  const calls = [];
  const tabs = new Set(existingTabs);
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'tok', expires_in: 3600 });
    if (url.endsWith(':batchUpdate')) {
      const title = JSON.parse(init.body).requests[0].addSheet.properties.title;
      if (tabs.has(title)) return json(400, { error: { message: `A sheet with the name "${title}" already exists.` } });
      tabs.add(title);
      return json(200, {});
    }
    if (init.method === 'PUT') return json(200, { updatedCells: JSON.parse(init.body).values.flat().length });
    return json(404, {});
  };
  return { calls, fetchImpl };
}

test('writeTable signs in once, adds a tab and writes the values', async () => {
  const g = fakeGoogle();
  const client = createSheetsClient({ serviceAccount, fetchImpl: g.fetchImpl });
  const r = await client.writeTable('SHEET1', 'hvac-charlotte', ['business', 'score'], [{ business: 'A', score: 90 }]);
  assert.deepEqual(r, { tab: 'hvac-charlotte', rows: 1, updatedCells: 4 });
  assert.equal(g.calls.filter((c) => c.url.includes('oauth2')).length, 1);
  const put = g.calls.find((c) => c.init.method === 'PUT');
  assert.equal(put.url, `https://sheets.googleapis.com/v4/spreadsheets/SHEET1/values/${encodeURIComponent("'hvac-charlotte'!A1")}?valueInputOption=RAW`);
  assert.equal(put.init.headers.authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(put.init.body).values, [['business', 'score'], ['A', 90]]);
});

test('writeTable picks a free tab name when the name is taken', async () => {
  const g = fakeGoogle({ existingTabs: ['leads', 'leads-2'] });
  const client = createSheetsClient({ serviceAccount, fetchImpl: g.fetchImpl });
  const r = await client.writeTable('SHEET1', 'leads', ['a'], []);
  assert.equal(r.tab, 'leads-3');
});

test('writeTable explains a spreadsheet that is not shared with the service account', async () => {
  const fetchImpl = async (url) =>
    url.includes('oauth2')
      ? { ok: true, status: 200, json: async () => ({ access_token: 't' }) }
      : { ok: false, status: 403, json: async () => ({ error: { message: 'The caller does not have permission' } }) };
  const client = createSheetsClient({ serviceAccount, fetchImpl });
  await assert.rejects(client.writeTable('SHEET1', 'x', ['a'], []), /Share it with demo@project\.iam\.gserviceaccount\.com/);
});
