# Daily price collection

A cron (`*/5 5 * * *`) runs every five minutes from 05:00 UTC; each run reads the public retailer pages for one batch of catalog products, picks the flavour that is cheapest per gram of protein, and upserts one `observations` row per product and Stockholm day. Users see the result as today's prices on the page.

Surfaces: `cron:*/5 5 * * *`

## Sub-features

- `collect-batch` picks the batch from the scheduled minute (minute / 5) with at most 40 requests per batch.
- `collect-cheapest-flavour` stores the cheapest flavour's price, protein grams, flavour and weight.
- `collect-status` stores `ok`, `unavailable` (out of stock, no price) or `error` (page unreadable).
- `collect-upsert` keeps one row per product and day; a rerun replaces it unless the new result is an error and the old one is not.
- `collect-backfill` (`npm run backfill`, run by `npm run deploy`) records today's price for products with no rows yet.

## How to get to it (user POV)

- Wait for the morning run and reload the site: "Senaste priskontroll ..." shows the time of the newest observation.
- Operators run `npm run deploy`, which backfills new products against the remote D1.

## Driving it with control-protein-per-krona

Preconditions: dev running and migrated; network access to the retailer sites. `seed` is optional.

- **Run a batch.** Run `./scripts/control-protein-per-krona.mjs scheduled --batch 0`. It prints the batch's product ids, the handler outcome `{"outcome":"ok"}`, and one line per row (`wrote|kept <id> <status> <price_ore> <flavour>`). It fails unless every product in the batch has a row for today and at least one was written by this run. When verifying one product, add `--product <id>`: it fails unless that product's row says `wrote`. A `kept` row is an earlier ok row (synthetic if you ran `seed`) that an error did not overwrite, so it proves nothing about the collector.
- **Find the batch for a product.** Run `./scripts/control-protein-per-krona.mjs scheduled --batch N` for N = 0, 1, ... until the product id appears in the printout; an empty batch fails with `batch N is empty`.
- **Check the stored row.** Run `./scripts/control-protein-per-krona.mjs db "SELECT product_id, day, status, price_ore, protein_grams, flavour, weight_grams FROM observations WHERE product_id = '<id>' ORDER BY day DESC LIMIT 3"`.
- **See it on the page.** Run `./scripts/control-protein-per-krona.mjs browse --path / --wait '#products tr[data-product-id]' --select '#type=Alla typer (inkl. veganska)' --text 'tr[data-product-id="<id>"]' --screenshot run-<date>-collect/row.png`. The row shows the stored flavour and price.
- **Compare with the shop.** Run `npm run probe` (fetches every flavour live, writes nothing) and compare the product's lines with the stored row.

## Gotchas

- This hits real shops. Run single batches, not loops; never run the full day of batches back to back.
- `scheduled` overwrites today's seeded row for those products with live data, so the page mixes synthetic and live prices afterwards; say so in the report or `clean` and start over.
- The scheduled time is today at 05:N*5 UTC; the stored `day` is the Stockholm date of that time.
- `npm run backfill` without `--local` writes to the production D1. Do not run it during verification; it is not wired to the verify D1.
- A batch where every product fails throws "No retailer offers could be read" and `scheduled` reports outcome `exception`; check `.wrangler/verify/dev.log`.
