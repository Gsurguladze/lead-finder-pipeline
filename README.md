# Lead finder pipeline

> **Demo project.** Everything in this repository runs on fictional sample data (the `.test` businesses in `fixtures/`). No real business data is included.

A small command-line tool that connects three Google APIs into one workflow:

1. **Google Places API** finds local businesses for a search such as "HVAC contractor in Charlotte, NC".
2. **Website audit + PageSpeed Insights API** check each business's homepage: mobile speed, HTTPS, mobile layout, tap-to-call phone number, footer year, website builder and online booking.
3. **Scoring** ranks every business from 0 to 100: a weak website and a healthy business (good rating, many reviews) score highest.
4. **Export** writes a CSV file and, optionally, a new tab in a **Google Sheet** (Sheets API with a service account).

It is adapted from a pipeline I use to research clients for my own web studio. This public version only reads technical website signals. It does not collect email addresses or personal names, and it never contacts anyone.

![Terminal output of an offline demo run](docs/terminal.png)

![Results table, sorted by score](docs/results.png)

## Try it in 30 seconds (no API key, no cost)

Requires Node.js 22 or newer. There are no dependencies, so there is nothing to install.

```
git clone https://github.com/Gsurguladze/lead-finder-pipeline.git
cd lead-finder-pipeline
npm run demo
npm test
```

`npm run demo` runs the whole pipeline offline on the fictional data and saves two CSV files in `output/`.

## Run it for real

1. Copy `.env.example` to `.env`.
2. In Google Cloud, enable **Places API (New)** and **PageSpeed Insights API**, create API keys and put them in `.env`. Set a budget alert and a daily quota on the Places key.
3. Run a search:

```
node src/cli.js find --industry "Plumber" --metro "Tampa, FL" --max 20
```

| Option | What it does |
|---|---|
| `--max N` | How many businesses to look up (1 to 60). 20 businesses = 1 Places request. |
| `--sheet ID` | Also write the results to a new tab in this Google Sheet. |
| `--no-pagespeed` | Skip the speed test: much faster, but no speed numbers. |
| `--estimate` | Print the number of paid requests and the cost, then stop. |
| `--dry-run` | Use the fictional data in `fixtures/` (no network, no key). |
| `--out DIR` | Save CSV files somewhere other than `output/`. |
| `--concurrency N` | Websites checked in parallel (default 3, max 6). |

### Google Sheets export

1. In Google Cloud, enable the **Google Sheets API**, create a service account and download its JSON key. Keep the key file outside the repository.
2. Put the key's path in `.env` as `GOOGLE_SERVICE_ACCOUNT_FILE`.
3. Share your spreadsheet with the service account's email address as **Editor**.
4. Add `--sheet <spreadsheet id>` to the command. Each run creates a new tab named after the search and date, with a frozen header row.

The Sheets client signs the OAuth token (a JWT) with Node's built-in `crypto` module, so it needs no Google SDK.

## How the score works

| Part | Signals | Max points |
|---|---|---|
| Weak website | PageSpeed mobile score, load time on phones, no HTTPS, no mobile layout, no tap-to-call, old footer year, no online booking, DIY builder, site down | 60 |
| Healthy business | Google rating, number of reviews, business is operational | 40 |

All weights live in `src/config.js`. Every row includes a `score_breakdown` column (for example `PageSpeed 31 +18 | no HTTPS +8 | ... = 100`), so a score can always be explained.

## Design decisions

- **Cost safety.** The tool prints the number of paid Places requests before it starts and refuses to run above a hard cap (60 results per search, 30 requests per command).
- **Polite website checks.** At most 1 request per second per site, a 12-second timeout, `robots.txt` is respected, and the user agent names the tool and links to this repository.
- **Phone-first.** Websites are visited with a phone user agent, because builders such as Wix serve a different page (with its call button) only to phones.
- **No personal data.** Only technical signals are read. No email addresses, names or form data.
- **Testable.** Every network call (Places, websites, PageSpeed, Google Sheets) goes through a small client that can be replaced by a fake in tests. 26 tests run offline in about one second.

## Project layout

```
src/
  cli.js        command line
  places.js     Google Places API (New) text search, paging, cost estimate
  fetcher.js    polite website fetcher (rate limit, robots.txt, https->http fallback)
  extract.js    reads website signals from HTML
  pagespeed.js  PageSpeed Insights API client
  audit.js      runs the homepage audit for one business
  score.js      0-100 score with a readable breakdown
  sheets.js     Google Sheets export with a service account
  pipeline.js   ties the stages together and writes the CSV files
fixtures/       fictional Places response, websites and PageSpeed results
test/           node:test suites
```

## How it was built

Built with Claude Code (an AI coding agent). I wrote the instructions and reviewed every change. Every stage is covered by the offline tests above.

## Licence

MIT
