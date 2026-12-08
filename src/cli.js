#!/usr/bin/env node
// Command line entry point. Run `node src/cli.js help` for usage.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv } from './env.js';
import { createDeps, runFind } from './pipeline.js';
import { createSheetsClient, loadServiceAccount } from './sheets.js';

const HELP = `
Lead finder: finds local businesses on Google Maps, audits their websites and scores them.
It never contacts anyone and does not collect email addresses or personal names.

  node src/cli.js find --industry "HVAC contractor" --metro "Charlotte, NC" [--max 20] [--sheet SPREADSHEET_ID]

Options
  --max N              how many businesses to look up (1-60, default 20). 20 = 1 Places request.
  --sheet ID           also write the results to a new tab in this Google Sheet (needs a service account).
  --no-pagespeed       skip the PageSpeed test (much faster, but no speed numbers).
  --estimate           only print the request and cost estimate, then stop.
  --dry-run            use the fictional example data in fixtures/ (no internet, no API key, no cost).
  --places-fixture F   use a saved Places response file F instead of calling Google (websites are still visited).
  --out DIR            where to save CSV files (default: output/).
  --concurrency N      businesses checked in parallel (default 3, max 6).
`;

export function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const opts = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) {
      opts._.push(a);
      continue;
    }
    const [key, inline] = a.slice(2).split(/=(.*)/s);
    const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (inline !== undefined) opts[camel] = inline;
    else if (rest[i + 1] !== undefined && !rest[i + 1].startsWith('--')) opts[camel] = rest[++i];
    else opts[camel] = true;
  }
  return { command, opts };
}

async function main() {
  const { command, opts } = parseArgs(process.argv.slice(2));
  if (command !== 'find' || opts.help) {
    console.log(HELP);
    if (!['help', 'find'].includes(command)) process.exitCode = 1;
    return;
  }
  if (!opts.industry || !opts.metro) throw new Error('find needs --industry and --metro.');
  const env = loadEnv();

  if (!opts.dryRun && !opts.placesFixture && !env.GOOGLE_PLACES_API_KEY && !opts.estimate) {
    console.error('GOOGLE_PLACES_API_KEY is not set (see .env.example).');
    console.error('Try the offline demo:  node src/cli.js find --industry "HVAC contractor" --metro "Charlotte, NC" --dry-run');
    process.exitCode = 1;
    return;
  }

  const deps = createDeps({
    env,
    dryRun: !!opts.dryRun,
    placesFixture: opts.placesFixture ? path.resolve(String(opts.placesFixture)) : '',
    pagespeed: !opts.noPagespeed,
  });
  let sheet = null;
  if (opts.sheet && !opts.estimate) {
    const serviceAccount = loadServiceAccount(env.GOOGLE_SERVICE_ACCOUNT_FILE);
    sheet = { client: createSheetsClient({ serviceAccount }), spreadsheetId: String(opts.sheet) };
  }
  await runFind(
    {
      industry: String(opts.industry),
      metro: String(opts.metro),
      max: opts.max ?? 20,
      dataDir: opts.out ? path.resolve(String(opts.out)) : undefined,
      estimateOnly: !!opts.estimate,
      concurrency: opts.concurrency ? Math.max(1, Math.min(6, Number(opts.concurrency))) : undefined,
      sheet,
    },
    deps,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  });
}
