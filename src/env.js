// Reads .env without any dependency. Real environment variables win over the file.
import fs from 'node:fs';
import { PATHS } from './config.js';

export function parseEnv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, ''); // inline comment
    }
    out[key] = value;
  }
  return out;
}

export function loadEnv(file = PATHS.envFile) {
  let fromFile = {};
  try {
    fromFile = parseEnv(fs.readFileSync(file, 'utf8'));
  } catch {
    // no .env yet — fine
  }
  const get = (k) => (process.env[k] ?? fromFile[k] ?? '').trim();
  return {
    GOOGLE_PLACES_API_KEY: get('GOOGLE_PLACES_API_KEY'),
    PAGESPEED_API_KEY: get('PAGESPEED_API_KEY'),
    REOON_API_KEY: get('REOON_API_KEY'),
    envFileFound: Object.keys(fromFile).length > 0,
  };
}
