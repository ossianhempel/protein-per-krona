# Protein per krona verification map

This directory is the maintained source for verifying what users of Protein per krona see and get. Read this index, then open only the feature file for the surface you changed.

## Baseline preconditions

- `./scripts/control-protein-per-krona.mjs dev` is running at `http://127.0.0.1:8799` with the verify D1 (`.wrangler/verify/state`), never the user's `npm run dev` on 8787.
- `./scripts/control-protein-per-krona.mjs seed --days 30` has filled the D1, unless the recipe says to use `scheduled`.
- `./scripts/control-protein-per-krona.mjs doctor` exits 0.

## Driving conventions

- Every action goes through `./scripts/control-protein-per-krona.mjs`. No ad-hoc curl, Playwright or CDP scripts.
- Start each browse with `--path / --wait '#products tr[data-product-id]'`: the page fills itself from `/api/prices` after load.
- Prefer ids from `public/index.html`, `data-product-id`, `aria-pressed` and `data-highlight` over DOM position.
- The page is Swedish. Assert on the Swedish strings quoted in the feature files.
- Run `./scripts/control-protein-per-krona.mjs map --check` after editing this map. `npm test` runs it too.

## Proof and skip reporting

- Capture the action and the resulting state: `--text` or a screenshot before and after, plus an `--expect-*` that would fail if the feature broke.
- Save evidence under `.wrangler/verify-evidence/run-<date>-<feature>/`.
- State whether the data was synthetic (`seed`) or live (`scheduled`).
- Report an entry point you could not reach with the command you tried. Do not report it as verified through another path.

## Feature entry contract

Each feature file has an H1, one paragraph, a `Surfaces:` line listing its inventoried surfaces in backticks, and four H2s in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with control-protein-per-krona`, `Gotchas`.

## Features

- [Price comparison](./price-comparison.md) covers the recommendation card, the ranked comparison table and the protein type filter.
- [Price history chart](./price-history-chart.md) covers the chart, period buttons, series chips, highlighting, tooltips and the observations table.
- [Prices API](./prices-api.md) covers the public `/api/prices` JSON.
- [Daily price collection](./daily-price-collection.md) covers the cron that reads retailer prices into D1.
- [Analytics consent](./analytics-consent.md) covers the Google Analytics opt-in banner on the production host.

## Exempt surfaces

Surfaces: `#proteinkvalitet`

- `#proteinkvalitet` is static text and links (DIAAS table); it has no behavior to drive. Check it with `browse --text '#proteinkvalitet'` if you edit its copy.
