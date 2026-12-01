// Records today's price for catalog products that have no observations yet, so a newly
// added product appears on the site right after deploy instead of after the next daily run.
import { execFileSync } from 'node:child_process';
import { catalog } from './catalog.js';
import { fetchOffer } from './retailers.js';

const location = process.argv.includes('--local') ? '--local' : '--remote';

function d1(sql) {
  const output = execFileSync('npx', ['wrangler', 'd1', 'execute', 'PRICES', location, '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(output)[0].results;
}

const known = new Set(d1('SELECT DISTINCT product_id FROM observations').map(({ product_id }) => product_id));
const added = catalog.filter(({ id }) => !known.has(id));
if (added.length === 0) {
  console.log('No new products to fetch.');
  process.exit(0);
}

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(Date.now());
const observedAt = new Date().toISOString();
const rows = [];
for (const product of added) {
  if (!/^[a-z0-9-]+$/.test(product.id)) throw new Error(`Unexpected product ID ${product.id}`);
  try {
    const { status, priceOre } = await fetchOffer(product);
    console.log(product.id, status, priceOre);
    rows.push(`('${product.id}', '${day}', '${observedAt}', '${status}', ${priceOre ?? 'NULL'}, ${product.weight * product.protein / 100})`);
  } catch (error) {
    // Leave the product without observations so the next run retries it.
    console.error(product.id, 'failed:', error.message);
    process.exitCode = 1;
  }
}

if (rows.length > 0) {
  d1(`INSERT INTO observations (product_id, day, observed_at, status, price_ore, protein_grams)
    VALUES ${rows.join(', ')} ON CONFLICT (product_id, day) DO NOTHING`);
  console.log(`Saved today's price for ${rows.length} new product(s).`);
}
