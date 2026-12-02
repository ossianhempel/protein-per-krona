# Prices API

`GET /api/prices` returns the whole catalog with each product's flavours and up to 365 days of observations as JSON (prices in öre). The page reads it, and the footer links to it as "Prisdata (JSON)".

Surfaces: `/api/prices`

## Sub-features

- `api-shape` returns `{ today, products: [{ id, brand, name, type, ingredient, weight, protein, retailer, flavours[], history[] }] }`.
- `api-history` holds `{ day, observedAt, status, priceOre, proteinGrams, flavour, weight }` per day, oldest first, at most 365 days.
- `api-methods` answers GET and HEAD; other methods get 405 with `Allow: GET, HEAD`; other paths outside `public/` get 404 "Sidan finns inte.".
- `api-cache` sends `Cache-Control: public, max-age=120`.

## How to get to it (user POV)

- Choose "Prisdata (JSON)" in the page footer.
- Request `/api/prices` directly (it is documented in the README as public data).

## Driving it with control-protein-per-krona

Preconditions: baseline.

- **Shape.** Run `./scripts/control-protein-per-krona.mjs request GET /api/prices --status 200 --json 'data.products.length === 25' --json 'data.products.every((p) => Array.isArray(p.flavours) && p.flavours.length > 0)' --dump run-<date>-api/prices.json`.
- **History.** Add `--json 'data.products[0].history.at(-1).day === data.today'` after `seed`, or check a specific product with `--json 'data.products.find((p) => p.id === "star-whey80-vanilla").history.length'`.
- **No internal fields.** `--json 'data.products.every((p) => !("source" in p) && !("variants" in p) && !("sku" in p))'`.
- **Methods.** `request POST /api/prices --status 405` and `request HEAD /api/prices --status 200`.
- **Production, read-only.** Add `--origin https://protein-per-krona.plate-snap-admin.workers.dev` to any GET above.

## Gotchas

- `today` and `day` are Stockholm calendar days, not UTC; near midnight they differ from `date -u`.
- Production responses can be up to 120 s old because of the cache header.
- The catalog size changes when products are added; read it from `worker/catalog.js` instead of hard-coding 25 in a new assertion.
