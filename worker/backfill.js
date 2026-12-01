// Records today's price for catalog products that have no observations yet, so a newly
// added product appears on the site right after deploy instead of after the next daily run.
// `--all` refreshes today's price for every product, for example after its flavours change.
import { execFileSync } from 'node:child_process';
import { catalog } from './catalog.js';
import { politeFetch, priceProduct } from './flavours.js';

const location = process.argv.includes('--local') ? '--local' : '--remote';

function d1(sql) {
  const output = execFileSync('npx', ['wrangler', 'd1', 'execute', 'PRICES', location, '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(output)[0].results;
}

const known = new Set(d1('SELECT DISTINCT product_id FROM observations').map(({ product_id }) => product_id));
const refreshAll = process.argv.includes('--all');
const added = refreshAll ? catalog : catalog.filter(({ id }) => !known.has(id));
if (added.length === 0) {
  console.log('No new products to fetch.');
  process.exit(0);
}

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(Date.now());
const observedAt = new Date().toISOString();
const quote = (text) => (text == null ? 'NULL' : `'${String(text).replaceAll("'", "''")}'`);
const fetchPage = politeFetch();
const rows = [];
await Promise.all(added.map(async (product) => {
  const { status, priceOre, proteinGrams, flavour, weight } = await priceProduct(product, fetchPage);
  console.log(product.id, status, priceOre, flavour ?? '');
  if (status === 'error') {
    // Leave the product without observations so the next run retries it.
    process.exitCode = 1;
    return;
  }
  rows.push(`(${quote(product.id)}, '${day}', '${observedAt}', '${status}', ${priceOre ?? 'NULL'}, ${proteinGrams}, ${quote(flavour)}, ${weight ?? 'NULL'})`);
}));

if (rows.length > 0) {
  d1(`INSERT INTO observations (product_id, day, observed_at, status, price_ore, protein_grams, flavour, weight_grams)
    VALUES ${rows.join(', ')} ON CONFLICT (product_id, day) DO UPDATE SET
      observed_at = excluded.observed_at, status = excluded.status, price_ore = excluded.price_ore,
      protein_grams = excluded.protein_grams, flavour = excluded.flavour, weight_grams = excluded.weight_grams`);
  console.log(`Saved today's price for ${rows.length} product(s).`);
}
