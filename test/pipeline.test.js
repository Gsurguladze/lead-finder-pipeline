import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCsvRecords } from '../src/csv.js';
import { createDeps, LEAD_COLUMNS, runFind } from '../src/pipeline.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lead-finder-test-'));
const quiet = () => {};

test('dry-run find: full pipeline on fictional data writes a ranked CSV + a no-website CSV', async () => {
  const dir = tmp();
  try {
    const deps = createDeps({ dryRun: true });
    const r = await runFind({ industry: 'HVAC contractor', metro: 'Charlotte, NC', max: 40, dataDir: dir, currentYear: 2026, log: quiet }, deps);
    assert.equal(r.found, 8);
    assert.equal(r.leads.length, 5);
    assert.equal(r.noWebsite.length, 2);
    assert.ok(r.skipped.some((s) => /CLOSED_PERMANENTLY/.test(s.reason)));

    const { header, records } = readCsvRecords(r.files.leads);
    assert.deepEqual(header, LEAD_COLUMNS);
    assert.ok(!header.some((h) => /email|owner|first_name|phone/.test(h)), 'no contact columns');
    const top = records[0];
    assert.equal(top.business, 'Demo Comfort Heating & Air');
    assert.equal(top.score, '100');
    assert.equal(top.has_https, 'no');
    assert.equal(top.has_tap_to_call, 'no');
    assert.equal(top.copyright_year, '2017');
    assert.equal(top.platform, 'Wix');
    assert.equal(top.website, 'http://democomfort-hvac.test/'); // utm stripped
    assert.ok(top.problem_1 && top.problem_2);

    const byName = Object.fromEntries(records.map((x) => [x.business, x]));
    assert.equal(byName['Brightline Mechanical'].has_online_booking, 'yes');
    assert.match(byName['Deadlink Heating'].problem_1, /did not load/);
    const scores = records.map((x) => Number(x.score));
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));

    const nw = readCsvRecords(r.files.noWebsite).records;
    assert.deepEqual(nw.map((x) => x.business).sort(), ['Old Town Furnace Co', 'Queen City Air']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dry-run find with a sheet client writes the same rows to a new tab', async () => {
  const dir = tmp();
  try {
    const calls = [];
    const client = {
      async writeTable(id, tab, columns, rows) {
        calls.push({ id, tab, columns, rows });
        return { tab, rows: rows.length };
      },
    };
    const deps = createDeps({ dryRun: true });
    const r = await runFind(
      { industry: 'HVAC contractor', metro: 'Charlotte, NC', max: 20, dataDir: dir, log: quiet, sheet: { client, spreadsheetId: 'SHEET123' } },
      deps,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, 'SHEET123');
    assert.match(calls[0].tab, /^hvac-contractor-charlotte-nc-\d{8}$/);
    assert.deepEqual(calls[0].columns, LEAD_COLUMNS);
    assert.equal(calls[0].rows.length, r.leads.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cost safety: --max above 60 is refused before any request', async () => {
  const deps = createDeps({ dryRun: true });
  await assert.rejects(runFind({ industry: 'x', metro: 'y', max: 61, log: quiet }, deps), /above 60/);
  assert.equal(deps.places.requests, 0, 'nothing was requested');
});
