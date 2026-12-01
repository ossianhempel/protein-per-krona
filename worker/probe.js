// Prints every tracked flavour's current price without writing to the database.
import { catalog } from './catalog.js';
import { flavoursOf, politeFetch } from './flavours.js';
import { fetchOffer } from './retailers.js';

const fetchPage = politeFetch();
await Promise.all(catalog.map(async (product) => {
  const pages = new Map();
  for (const flavour of flavoursOf(product)) {
    try {
      const { status, priceOre } = await fetchOffer(flavour, fetchPage, pages);
      const perProtein = priceOre && (priceOre * 100 / (flavour.weight * flavour.protein)).toFixed(2);
      console.log(product.id, '|', flavour.flavour, '|', status, priceOre ?? '', perProtein ? `${perProtein} kr/100 g protein` : '');
    } catch (error) {
      console.error(product.id, '|', flavour.flavour, '|', error.message, error.cause?.message ?? '');
      process.exitCode = 1;
    }
  }
}));
