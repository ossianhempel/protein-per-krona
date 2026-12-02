# Price comparison

The top of the page recommends the cheapest product per 100 g protein for the chosen protein type, and the "Jämför proteinpulver" table ranks every product of that type by kr per 100 g protein with its bag price, flavour, pack size and retailer.

Surfaces: `#jamfor`, `#type`

## Sub-features

- `compare-recommendation` shows the cheapest current product in `#recommendation` ("Rekommenderat köp just nu").
- `compare-table` lists one row per product in `#products`, cheapest first, with "Påse" price and retailer.
- `compare-type-filter` switches recommendation, table and chart between Vassle (default), Kasein, Soja, Ärta and "Alla typer (inkl. veganska)".
- `compare-missing-price` shows "Ej i lager", "Pris kunde inte hämtas" or "Äldre prisobservation" with "–" instead of a comparison price.
- `compare-updated` shows "Senaste priskontroll ..." under the table.

## How to get to it (user POV)

- Open `/`: the recommendation card is the first thing on the page.
- Choose "Jämför" in the top navigation, or scroll to "Jämför proteinpulver".
- Change the "Proteintyp" select above the chart.

## Driving it with control-protein-per-krona

Preconditions: baseline (dev running, seeded, doctor green).

- **Default whey view.** Run `./scripts/control-protein-per-krona.mjs browse --path / --wait '#products tr[data-product-id]' --text '#recommendation' --text '#products tr' --screenshot run-<date>-compare/whey.png`. The recommendation names a whey product and "per 100 g protein"; every row is a Vassle product and the kr / 100 g column ascends.
- **Switch type.** Add `--select '#type=Kasein' --text '#products tr' --expect-text '#recommendation=Kasein' --screenshot run-<date>-compare/kasein.png` to the same browse. Rows change to casein products only (8 at the time of writing) and the chart redraws.
- **All types.** Use `--select '#type=Alla typer (inkl. veganska)' --expect-count '#products tr[data-product-id]=25'` (25 = catalog size; check `request GET /api/prices --json 'data.products.length'` if the catalog changed).
- **Missing price.** Insert nothing by hand. Use `scheduled --batch N` on a batch with an out-of-stock flavour, or accept that synthetic data has no missing prices and say so.
- **Mobile layout.** Add `--viewport mobile` and `--screenshot ... --full-page`; the bag price moves into the `.mobile-price` note under the comparison price.

## Gotchas

- The type select is disabled until `/api/prices` answers; always `--wait` for a product row first.
- A row's link goes to the retailer page of the flavour that was cheapest that day; do not click it in verification (it leaves the site).
- Synthetic seed prices are fake and ignore flavours; only `scheduled` data exercises the "billigast av N smaker" choice for real.
- Ranking uses the last observation; with seed data every product has today's price, so stale-price notes never show.
