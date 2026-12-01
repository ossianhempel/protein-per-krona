import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { dayNumber, plotSegments, pricePer100g, priceRank } from '../public/prices.js';
import { catalog } from '../worker/catalog.js';
import { batches, flavoursOf, politeFetch, priceProduct, requestBudget } from '../worker/flavours.js';
import worker, { batchFor, collect } from '../worker/index.js';
import { fetchOffer, readOffer } from '../worker/retailers.js';

const tyngre = flavoursOf(catalog.find(({ id }) => id === 'tyngre-whey-vanilla'))[0];
const core = flavoursOf(catalog.find(({ id }) => id === 'core-whey-vanilla'))[0];

function productPage(metadata) {
  return `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', ...metadata })}</script>`;
}

function offer(product, overrides = {}) {
  return { '@type': 'Offer', url: product.url, price: 399.95, priceCurrency: 'SEK', availability: 'https://schema.org/InStock', ...overrides };
}

test('the price is for the exact variant and out-of-stock listings have no price', () => {
  const offers = [
    offer(core, { sku: 'other', url: core.url + '9', price: 299 }),
    offer(core, { sku: core.sku }),
  ];
  assert.deepEqual(readOffer(productPage({ offers }), core), { status: 'ok', priceOre: 39995 });
  assert.throws(() => readOffer(productPage({ offers: offers.slice(0, 1) }), core), /Exact offer/);
  const unavailable = offer(tyngre, { availability: 'https://schema.org/OutOfStock' });
  assert.deepEqual(readOffer(productPage({ sku: tyngre.sku, offers: unavailable }), tyngre),
    { status: 'unavailable', priceOre: null });
  assert.throws(() => readOffer(productPage({ sku: tyngre.sku, offers: offer(tyngre, { priceCurrency: 'EUR' }) }), tyngre), /SEK/);
});

test('Gymgrossisten and MM Sports report the current one-bag price for the target variant', () => {
  const star = flavoursOf(catalog.find(({ id }) => id === 'star-whey80-vanilla'))[0];
  const body = flavoursOf(catalog.find(({ id }) => id === 'body-whey100-vanilla'))[0];
  const starPage = `
    <div>Ord.pris 449 kr</div>
    <div itemprop="offers">
      <meta itemprop="sku" content="587" />
      <meta itemprop="availability" content="InStock" />
      <meta itemprop="priceCurrency" content="SEK" />
      <meta itemprop="price" content="399.0" />
      <meta itemprop="url" content="https://www.gymgrossisten.com/whey-80-1-kg-vanilj/587.html" />
      <div itemprop="shippingDetails"></div>
    </div>`;
  const bodyPage = `
    <div>Engångsköp 379 kr</div>
    <div>Prenumeration 349 kr</div>
    <meta itemprop="priceCurrency" content="SEK" />
    <script>
      var productJSON = {"variants":{"5148":[[379,12,{},1,379,"B2411",0,0,449]],"54509":[[349,7,{},1,349,"B1234567"]]}};
    </script>`;
  assert.deepEqual(readOffer(starPage, star), { status: 'ok', priceOre: 39900 });
  assert.deepEqual(readOffer(bodyPage, body), { status: 'ok', priceOre: 37900 });
  assert.throws(() => readOffer(bodyPage, { ...body, variant: '54509' }), /Exact offer/);
});

test('a product group keeps the price tied to the requested Myprotein variant', () => {
  const target = flavoursOf(catalog.find(({ id }) => id === 'myprotein-impact-whey-vanilla'))[0];
  const variant = (sku, offers) => ({ '@type': 'Product', sku, offers });
  const data = { '@graph': [{ '@type': 'ProductGroup', hasVariant: [
    variant('wrong-flavour', offer(target, { price: 199 })),
    variant(target.sku, offer(target, { url: target.url + '9', price: 299 })),
    variant(target.sku, offer(target, { price: 455 })),
  ] }] };
  const page = `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
  assert.deepEqual(readOffer(page, target), { status: 'ok', priceOre: 45500 });
});

test('Bulk uses the guest price and stock for the resolved Swedish variant', async () => {
  const target = flavoursOf(catalog.find(({ id }) => id === 'bulk-pure-whey-vanilla'))[0];
  const settings = ['x-api-key', 'environment-id', 'website-code', 'store-view-code', 'store-code', 'customer-group'];
  const priceForSku = (sku, inStock = true) => async (url, init) => {
    const request = new URL(url);
    if (request.pathname === '/se/configs.json') {
      return Response.json({ data: settings.map((field) => ({ key: `commerce-${field}`, value: `swedish-${field}` })) });
    }
    assert.equal(request.pathname, '/se/cs-graphql');
    assert.deepEqual(JSON.parse(request.searchParams.get('variables')), {
      sku: 'BPB-WPC8-0000',
      optionIds: [btoa('configurable/179/25'), btoa('configurable/178/26')],
    });
    const headers = new Headers(init.headers);
    for (const field of settings) {
      assert.equal(headers.get(field === 'x-api-key' ? field : `magento-${field}`), `swedish-${field}`);
    }
    return Response.json({ data: { refineProduct: {
      sku, inStock, price: { final: { amount: { value: 425, currency: 'SEK' } } },
    } } });
  };
  assert.deepEqual(await fetchOffer(target, priceForSku(target.sku)), { status: 'ok', priceOre: 42500 });
  assert.deepEqual(await fetchOffer(target, priceForSku(target.sku, false)), { status: 'unavailable', priceOre: null });
  await assert.rejects(() => fetchOffer(target, priceForSku('another-size')), /Exact offer/);
});

test('rank uses kronor per 100 g of protein and ignores stale or unavailable prices', () => {
  const current = { status: 'ok', day: '2026-11-20', priceOre: 30000, proteinGrams: 750 };
  const product = { history: [current] };
  assert.equal(pricePer100g(current), 40);
  assert.equal(priceRank(product, '2026-11-21'), 40);
  assert.equal(priceRank(product, '2026-11-22'), Infinity);
  assert.equal(priceRank({ history: [current, { day: '2026-11-21', status: 'unavailable' }] }, '2026-11-21'), Infinity);
});

test('the chart connects adjacent observations and leaves a gap across missing days', () => {
  const observed = (day, priceOre) => ({ day, priceOre, proteinGrams: 500, status: 'ok' });
  const history = [
    observed('2026-11-16', 30000), observed('2026-11-17', 25000),
    { day: '2026-11-18', status: 'error' }, observed('2026-11-19', 24000),
    observed('2026-11-20', 24000),
  ];
  assert.deepEqual(plotSegments(history, dayNumber('2026-11-16'), dayNumber('2026-11-19')).map((segment) =>
    segment.map(({ price }) => price)), [[60, 50], [48]]);
});

test('a scheduled collection saves verified observations without erasing prices on a failed same-day retry', async () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const migration of ['0001_observations.sql', '0002_observed_flavour.sql']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  try {
    const db = {
      prepare(sql) {
        const query = sqlite.prepare(sql);
        return { bind: (...args) => () => ({ results: query.all(...args) }) };
      },
      async batch(statements) {
        return statements.map((execute) => execute());
      },
    };
    const now = Date.now();
    await collect(db, now, async (url) => url === tyngre.url
      ? new Response(productPage({ sku: tyngre.sku, offers: offer(tyngre) }))
      : new Response(null, { status: 503 }));
    await assert.rejects(() => collect(db, now, async () => new Response(null, { status: 503 })), /No retailer offers/);

    const response = await worker.fetch(new Request('https://tracker.example/api/prices'), { PRICES: db });
    const { products } = await response.json();
    assert.deepEqual(products.find(({ id }) => id === tyngre.id).history.map(({ status, priceOre, proteinGrams, flavour }) =>
      ({ status, priceOre, proteinGrams, flavour })), [{ status: 'ok', priceOre: 39995, proteinGrams: tyngre.weight * tyngre.protein / 100, flavour: tyngre.flavour }]);
    assert.ok(products.filter(({ id }) => id !== tyngre.id).every(({ history }) =>
      history.length === 1 && history[0].status === 'error' && history[0].priceOre === null));
  } finally {
    sqlite.close();
  }
});

test('every flavour is a 750–1000 g pack so prices compare like for like', () => {
  for (const { id, flavour, weight, protein } of catalog.flatMap(flavoursOf)) {
    assert.ok(weight >= 750 && weight <= 1000, `${id} ${flavour} weighs ${weight} g`);
    assert.ok(protein > 0 && protein < 100 && flavour, `${id} ${flavour} needs a flavour and protein figure`);
  }
});

test('a product takes the price of its cheapest flavour per gram of protein', async () => {
  const product = {
    id: 'demo', source: 'shopify', weight: 1000, protein: 80, page: 'https://shop.example/whey',
    variants: [
      { flavour: 'Vanilj', url: 'https://shop.example/whey?variant=1' },
      // Cheaper per pack, but less protein makes it dearer per gram of protein.
      { flavour: 'Choklad', url: 'https://shop.example/whey?variant=2', protein: 60 },
      { flavour: 'Jordgubb', url: 'https://shop.example/whey?variant=3', weight: 900 },
      { flavour: 'Kola', url: 'https://shop.example/whey?variant=4' },
    ],
  };
  const prices = { 1: [400, 'InStock'], 2: [320, 'InStock'], 3: [355, 'InStock'], 4: [100, 'OutOfStock'] };
  const offers = Object.entries(prices).map(([variant, [price, stock]]) => ({
    '@type': 'Offer', url: `https://shop.example/whey?variant=${variant}`, price, priceCurrency: 'SEK',
    availability: `https://schema.org/${stock}`,
  }));
  let requests = 0;
  const fetchPage = async (url) => {
    requests += 1;
    assert.equal(url, product.page);
    return new Response(productPage({ offers }));
  };
  assert.deepEqual(await priceProduct(product, fetchPage),
    { status: 'ok', priceOre: 35500, flavour: 'Jordgubb', weight: 900, proteinGrams: 720 });
  assert.equal(requests, 1);

  const soldOut = offers.map((offer) => ({ ...offer, availability: 'https://schema.org/OutOfStock' }));
  assert.equal((await priceProduct(product, async () => new Response(productPage({ offers: soldOut })))).status, 'unavailable');
  assert.equal((await priceProduct(product, async () => new Response(null, { status: 503 }))).status, 'error');
});

test('the catalog splits into batches that fit the cron runs and the request limit', () => {
  const workerProducts = catalog.filter(({ collector }) => collector !== 'mac');
  const runs = batches(workerProducts);
  assert.ok(runs.length <= 12, `${runs.length} batches need more than one hour of five-minute runs`);
  assert.deepEqual(runs.flat().map(({ id }) => id), workerProducts.map(({ id }) => id));
  // Shops that block Cloudflare Workers are left to the Mac mini.
  const scheduled = new Set(Array.from({ length: 12 }, (_, slot) => batchFor(Date.UTC(2026, 11, 1, 5, slot * 5)))
    .flat().map(({ id }) => id));
  for (const { id, collector } of catalog) assert.equal(scheduled.has(id), collector !== 'mac', id);
  assert.deepEqual(batchFor(Date.UTC(2026, 11, 1, 5, 0)), runs[0]);
  assert.deepEqual(batchFor(Date.UTC(2026, 11, 1, 5, 55)), runs[11] ?? []);
  const oversized = { id: 'huge', source: 'tyngre', weight: 900, protein: 80,
    variants: Array.from({ length: requestBudget + 1 }, (_, index) => ({ flavour: `${index}`, url: `https://x.example/${index}` })) };
  assert.throws(() => batches([oversized]), /huge needs/);
});

test('a rate-limited shop is retried after a wait', async () => {
  const statuses = [429, 429, 200];
  const fetchPage = politeFetch(async () => new Response(null, { status: statuses.shift() }), 1);
  assert.equal((await fetchPage('https://shop.example/a')).status, 200);
  const alwaysLimited = politeFetch(async () => new Response(null, { status: 429 }), 1);
  assert.equal((await alwaysLimited('https://shop.example/a')).status, 429);
});
