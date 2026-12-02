# Price history chart

The chart under the recommendation draws each visible product's kr per 100 g protein over the chosen period, lets the user hide series, highlight products by clicking a line or label, read exact prices in a tooltip, and open the same observations as a table for one date.

Surfaces: `#prishistorik`, `#chart`, `#range`, `#series`, `#clear-highlight`, `#history`, `#history-date`

## Sub-features

- `chart-period` switches between "30 dagar", "90 dagar" and "1 år" (`#range button[data-days]`, `aria-pressed`).
- `chart-series-toggle` hides or shows a product with its chip in `#series` ("Visa i diagrammet").
- `chart-highlight` marks a product when its line (`.chart-series`) or label (`.chart-label`) is clicked; other products get `data-highlight="muted"` and "Rensa markering" (`#clear-highlight`) appears.
- `chart-tooltip` shows product, price, date, flavour and bag price on hover (`.chart-tooltip`).
- `chart-history-table` lists every visible product's observation for the date chosen in `#history-date` inside `#history` ("Visa observationer som tabell").
- `chart-gaps` leaves a gap where a day has no observation; `#chart-status` describes the data.

## How to get to it (user POV)

- Open `/`; the chart is directly under the recommendation ("Prishistorik" in the navigation).
- Click a period button, a chip, a line or a label; hover over a line.
- Expand "Visa observationer som tabell" below the chips.

## Driving it with control-protein-per-krona

Preconditions: baseline, seeded with `--days 30` or more (use `seed --days 120` to see a difference between 30 and 90 days).

- **Period.** Run `./scripts/control-protein-per-krona.mjs browse --path / --wait '.chart-series' --click '#range button[data-days="90"]' --expect-count '#range button[aria-pressed="true"][data-days="90"]=1' --text '#chart-status' --screenshot run-<date>-chart/90d.png`. The x axis spans 90 days and the status text updates.
- **Highlight.** Add `--click '.chart-label' --expect-count '.chart-label[aria-pressed="true"]=1' --wait '#clear-highlight' --screenshot run-<date>-chart/highlight.png`, then `--click '#clear-highlight' --expect-count '[data-highlight="selected"]=0'`.
- **Hide a series.** Add `--click '#series label[data-product-id]' --expect-count '.chart-series=<visible minus one>'`. The chip's checkbox clears and its line disappears.
- **Tooltip.** Add `--hover '.chart-series' --wait '.chart-tooltip' --text '.chart-tooltip'`. The tooltip shows "kr / 100 g protein" and a date.
- **Observations table.** Add `--click '#history summary' --select '#history-date=<YYYY-MM-DD>' --text '#history-rows tr'`. One row per visible product for that date.

## Gotchas

- `--hover` on `.chart-series` aims at the group's bounding-box centre, which may be empty space between points; if no tooltip appears, hover `.chart-label` first or use `--eval` to read a point position and report that the hover missed.
- The chart redraws on resize and on every filter change, so `.chart-series` handles are replaced; re-query after each step (the CLI does this per step).
- `#history` stays hidden when the period has no dates; that is correct behavior on an empty D1, not a bug.
