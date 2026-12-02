---
name: verify-protein-per-krona
description: Prove a change to Protein per krona (the Cloudflare Worker that ranks Swedish protein powders by kr per 100 g protein) works in the real app. Drives the web page in headless Chromium, the /api/prices JSON route and the daily cron price collection through scripts/control-protein-per-krona.mjs. Use after changing public/, worker/, the catalog, retailers or migrations, and before saying such a change works.
---

# Verify Protein per krona

Everything goes through one command, run from the repo root:

```bash
./scripts/control-protein-per-krona.mjs <command>
```

| Command | What it does |
| --- | --- |
| `doctor` | Read-only: node, wrangler, Chromium, verify D1 migrated and seeded, server up on a port we own, `/api/prices` serves the whole catalog. Prints the fix for each failure. |
| `migrate` | Applies `migrations/` to the verify D1 at `.wrangler/verify/state`. |
| `dev [--port 8799]` | Migrates, starts `wrangler dev --test-scheduled` on 127.0.0.1:8799 with its own D1 state, waits for `/api/prices`. |
| `stop` / `clean` | Stops what `dev` started (by pid group). `clean` also deletes `.wrangler/verify`. Evidence is kept. |
| `seed [--days 30]` | Writes SYNTHETIC observations for every catalog product into the verify D1. |
| `scheduled [--batch N] [--product ID]` | Fires the cron handler for batch N (05:N*5 UTC today) against live retailer pages. Prints each row as `wrote` (this run) or `kept` (an earlier ok row the collector does not overwrite with an error) and fails when the run wrote nothing, or with `--product` when that product was not written now. |
| `db "SELECT ..."` | Reads the verify D1. One SELECT only; anything after a `;` is refused. |
| `request METHOD PATH ...` | HTTP with `--status`, `--contains`, `--json EXPR` (over `data`), `--dump FILE`, `--origin URL`. Redirects are not followed, so `--status` is the requested route's own status. |
| `browse ...` | Headless Chromium over CDP; steps run in the order given (see Drive). Fails on console errors, exceptions, failed or 4xx/5xx requests. |
| `map [--check]` | Lists user-facing surfaces from source; `--check` proves the feature map covers them. |

The CLI is the only way in. Do not curl the dev server, write throwaway Playwright or CDP scripts, open the page in another browser to "check", copy rows into the D1 by hand, or rediscover routes and selectors from source when a feature file lists them. When the CLI lacks an action your task needs, add a subcommand or browse step to `scripts/control-protein-per-krona.mjs`, document it here, and use it.

## Launch

```bash
./scripts/control-protein-per-krona.mjs dev
```

It wraps `wrangler dev --test-scheduled --ip 127.0.0.1 --port 8799 --persist-to .wrangler/verify/state` with a random inspector port, detached, logging to `.wrangler/verify/dev.log`. Ready means it printed `ok ready at http://127.0.0.1:8799`; it polls `HEAD /api/prices` for up to 60 s. Worker and `public/` edits hot-reload; after a migration or a `wrangler.jsonc` change, `stop` and `dev` again.

Isolation: it never uses port 8787 or `.wrangler/state`, so the user's own `npm run dev` and local database are untouched and both can run at once. `dev` refuses a port held by another process; pass `--port`. One verification instance per checkout: if `doctor` shows one already running from another agent, drive it rather than starting a second, and do not `stop` it unless you started it.

Teardown: `./scripts/control-protein-per-krona.mjs stop` (keeps the D1) or `clean` (deletes it).

## Doctor

Run `./scripts/control-protein-per-krona.mjs doctor` first, and again whenever something looks off. Each `FAIL` line names its fix: `npm ci`, `migrate`, `dev`, `seed`. Exit code 0 means the instance is worth driving.

## Data and accounts

There is no login and no seed account: the site is public and read-only. The data is the D1 `observations` table (one row per product and Stockholm day). A fresh verify D1 is empty, so the page says "Inga aktuella priser". Two ways to fill it:

- `seed --days 30` (default for UI work): deterministic synthetic prices, `ok` status, the first flavour of each product. Fast and offline. Numbers on screen are fake; never quote them as real prices.
- `scheduled --batch N`: the real collector against live retailer pages, writing today's row for that batch's products. Use it when the change touches `worker/retailers.js`, `worker/flavours.js`, `worker/catalog.js` or `collect()`. Each batch is at most 40 polite GETs to public shop pages, the same traffic as the production cron.

Production (`https://protein-per-krona.plate-snap-admin.workers.dev`) can be read with `--origin` on `request` and `browse`. It has no write route. Google Analytics runs only on that host (see the analytics feature file).

## Drive

Load only the feature file for the surface you changed, from `features/README.md`. Browse steps:

```
--path P            navigate and wait for load        --wait CSS        wait until visible
--click CSS         real mouse click at the centre    --hover CSS       real mouse move (tooltips)
--select CSS=VALUE  choose an <option> by value/text and fire change
--text CSS          print innerText of every match    --expect-text CSS=TEXT
--expect-no-request TEXT  fail if any request so far had TEXT in its URL
--expect-count CSS=N | CSS=>=N | CSS=<N (visible matches only)
--eval JS           print a value                     --sleep MS
--screenshot FILE [--full-page]   --viewport desktop|mobile|WxH   --origin URL   --allow-errors
```

An unknown flag fails the run, so a typo cannot skip an assertion. Without `--origin`, `request` and `browse` refuse to run unless this checkout's `dev` instance is up. `--full-page` applies to every screenshot in that `browse` call; use two calls if you need both kinds. `--wait`, `--click`, `--hover` and `--select` act on the first visible match of the selector, and `--expect-count` counts visible matches only. Visible means `checkVisibility()`: hidden chips, rows of other protein types and rows inside a closed `<details>` (such as `#history`) do not count. `--select` fails on a disabled control or option, and `--path` fails when the page does not finish loading within 20 s. The page fills itself from `/api/prices` after load, so the first step after `--path /` is almost always `--wait '#products tr[data-product-id]'`. `CSS=VALUE` steps split at the first `=` outside `[...]` and quotes, so `--expect-text '#products tr[data-product-id="star-whey80-vanilla"]=Star'` works. Stable handles: element ids from `public/index.html` (`#type`, `#range button[data-days="90"]`, `#series`, `#history`, `#history-date`, `#clear-highlight`, `#recommendation`, `#products`), `data-product-id` on rows, chips, chart series and labels, `aria-pressed` on range buttons and chart labels, `data-highlight="selected|muted"`. Product ids come from `worker/catalog.js` (for example `star-whey80-vanilla`).

Example, the default whey view on a phone:

```bash
./scripts/control-protein-per-krona.mjs browse --viewport mobile --path / --wait '#products tr[data-product-id]' \
  --expect-text '#recommendation=per 100 g protein' --screenshot run-<date>/mobile-home.png --full-page
```

## Evidence

Files given to `--screenshot` and `--dump` are relative paths under `.wrangler/verify-evidence/`; absolute paths and `..` are refused and survive `stop` and `clean`. Use one folder per run, for example `run-2026-12-01-type-filter/`. A proof is:

- The real user path: open `/`, use the control the way a person would (`--click`, `--select`), not a call into `app.js` internals or a hand-edited DOM.
- The action and the resulting state: a screenshot or `--text` before and after, plus an `--expect-*` assertion that fails when the feature is broken.
- Side effects checked at their source: for collection changes, `scheduled` output plus `db "SELECT ... FROM observations WHERE day = '<today>'"`; for API changes, `request ... --json`.
- A clean console: `browse` fails on console errors, page exceptions and failed requests unless you pass `--allow-errors`; do not pass it to hide a real failure.
- Say whether the data was synthetic (`seed`) or live (`scheduled`).

`npm run probe` is a dry run of collection: it fetches live retailer pages (network) but writes nothing to D1. Do not cite it as proof that collection stores rows.

## Cleanup

```bash
./scripts/control-protein-per-krona.mjs clean
```

It kills the process group of the wrangler it started (pid in `.wrangler/verify/dev.pid`), never by name, checks the port is free, and deletes `.wrangler/verify`. `stop` only signals the saved pid while it is still this checkout's wrangler, so a reused pid is never killed. Each `browse` starts and kills its own Chromium with a temporary profile, so nothing browser-side outlives a command. Run `clean` after failed attempts too. Evidence in `.wrangler/verify-evidence/` stays; delete a run folder only when the user no longer needs it.

## Proof ladder

1. Local: `dev`, `seed` or `scheduled`, drive the feature, capture evidence. This covers the UI, the API and the collector.
2. Live retailer formats: `scheduled --batch N` for the batch holding the changed product (find it with `db` or the batch printout), or `npm run probe` to read every flavour without writing.
3. Production, read-only, after `npm run deploy`: `request GET /api/prices --origin https://protein-per-krona.plate-snap-admin.workers.dev --json '...'` and `browse --origin ...`. The deploy does not report its commit, so there is no `health --sha`; prove a shipped change by observing the changed behavior on production (a new product id in `/api/prices`, the new UI text).
4. The real cron runs 05:00-06:00 UTC; a collector change is fully proven when the next day's production rows look right.

## Helpers

- `./scripts/control-protein-per-krona.mjs map` prints the surface inventory derived from `public/index.html` (sections, ids on controls), `worker/index.js` (`/api/...` routes) and `wrangler.jsonc` (crons).
- `./scripts/control-protein-per-krona.mjs map --check` fails when a feature file cites a surface that no longer exists, a surface has neither a feature file nor an exemption in `features/README.md`, or the README index and the files disagree. `npm test` runs it (`test/feature-map.test.js`). Each feature file lists its surfaces on one `Surfaces:` line in backticks.
