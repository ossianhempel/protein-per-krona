import { catalog } from './catalog.js';
import { batches, flavoursOf, politeFetch, priceProduct } from './flavours.js';

const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' });
const dayMilliseconds = 86400000;
// The cron runs every five minutes from 05:00 UTC; each run collects one batch.
const batchMinutes = 5;

export async function collect(db, scheduledTime, fetchPage = politeFetch(), products = catalog) {
  const day = dayFormat.format(scheduledTime);
  const statement = db.prepare(`
    INSERT INTO observations (product_id, day, observed_at, status, price_ore, protein_grams, flavour, weight_grams)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (product_id, day) DO UPDATE SET
      observed_at = excluded.observed_at, status = excluded.status,
      price_ore = excluded.price_ore, protein_grams = excluded.protein_grams,
      flavour = excluded.flavour, weight_grams = excluded.weight_grams
    WHERE excluded.observed_at > observations.observed_at
      AND (excluded.status <> 'error' OR observations.status = 'error')
  `);

  const results = await Promise.all(products.map((product) => priceProduct(product, fetchPage)));

  const observedAt = new Date().toISOString();
  await db.batch(products.map(({ id }, index) => {
    const { status, priceOre, proteinGrams, flavour, weight } = results[index];
    return statement.bind(id, day, observedAt, status, priceOre, proteinGrams, flavour, weight);
  }));

  const saved = results.filter(({ status }) => status !== 'error').length;
  console.log('Price collection finished', { day, saved, total: products.length });
  if (saved === 0) throw new Error('No retailer offers could be read');
}

// Some shops refuse requests from Cloudflare Workers; the Mac mini collects those (see mac/README.md).
const workerProducts = catalog.filter(({ collector }) => collector !== 'mac');

export function batchFor(scheduledTime, products = workerProducts) {
  const slot = Math.floor(new Date(scheduledTime).getUTCMinutes() / batchMinutes);
  return batches(products)[slot] ?? [];
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/prices') {
      return new Response('Sidan finns inte.', { status: 404 });
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    const today = dayFormat.format(Date.now());
    const since = dayFormat.format(Date.now() - 364 * dayMilliseconds);
    const observations = await env.PRICES.batch(catalog.map(({ id }) => env.PRICES.prepare(`
      SELECT day, observed_at AS observedAt, status, price_ore AS priceOre,
        protein_grams AS proteinGrams, flavour, weight_grams AS weight
      FROM observations WHERE product_id = ? AND day >= ? ORDER BY day
    `).bind(id, since)));

    const products = catalog.map((product, index) => {
      const { source, sku, variant, page, variants, collector, ...shared } = product;
      return {
        ...shared,
        flavours: flavoursOf(product).map(({ flavour, url, weight, protein }) => ({ flavour, url, weight, protein })),
        history: observations[index].results,
      };
    });
    const headers = { 'Cache-Control': 'public, max-age=120', 'Content-Type': 'application/json; charset=utf-8' };
    if (request.method === 'HEAD') return new Response(null, { headers });
    return new Response(JSON.stringify({ today, products }), { headers });
  },

  async scheduled(event, env) {
    const products = batchFor(event.scheduledTime);
    if (products.length > 0) await collect(env.PRICES, event.scheduledTime, politeFetch(), products);
  },
};
