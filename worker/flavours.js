import { fetchOffer } from './retailers.js';

// A Worker invocation may make at most 50 outgoing requests on the free plan. Keep headroom.
export const requestBudget = 40;
const pauseMilliseconds = 750;
const timeoutMilliseconds = 15000;

// Every tracked flavour of a product, with the product's shared fields filled in.
export function flavoursOf({ variants, ...product }) {
  return (variants ?? [{}]).map((variant) => ({ ...product, ...variant }));
}

function proteinGrams({ weight, protein }) {
  return weight * protein / 100;
}

function requestCount(product) {
  const flavours = flavoursOf(product);
  if (product.source === 'bulk') return flavours.length + 1;
  return new Set(flavours.map(({ page, url }) => page ?? url)).size;
}

// Splits the catalog into batches small enough for one scheduled invocation each.
export function batches(products) {
  const result = [];
  let requests = Infinity;
  for (const product of products) {
    const count = requestCount(product);
    if (count > requestBudget) throw new Error(`${product.id} needs ${count} requests`);
    if (requests + count > requestBudget) {
      result.push([]);
      requests = 0;
    }
    result.at(-1).push(product);
    requests += count;
  }
  return result;
}

// Spaces out requests to the same shop so it does not rate-limit the collection, and retries
// a rate-limited request twice after a growing wait. The retries fit within the request budget's headroom.
// The timeout starts when a request leaves the queue, not while it waits for its turn.
export function politeFetch(fetchPage = fetch, pause = pauseMilliseconds) {
  const queues = new Map();
  return (url, init) => {
    const host = new URL(url).host;
    const turn = (queues.get(host) ?? Promise.resolve()).then(() => withRetries(url, init));
    queues.set(host, turn.then(() => wait(pause), () => wait(pause)));
    return turn;
  };
  async function withRetries(url, init) {
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetchPage(url, { ...init, signal: AbortSignal.timeout(timeoutMilliseconds) });
      if (response.status !== 429 || attempt > 2) return response;
      await wait(pause * 6 * attempt);
    }
  }
  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}

// Prices every flavour and keeps the cheapest per gram of protein.
export async function priceProduct(product, fetchPage = fetch) {
  const pages = new Map();
  const offers = await Promise.all(flavoursOf(product).map(async (flavour) => {
    try {
      return { flavour, ...await fetchOffer(flavour, fetchPage, pages) };
    } catch (error) {
      console.warn('Price collection failed', product.id, flavour.flavour, error.message);
      return { flavour, status: 'error', priceOre: null };
    }
  }));
  const cheapest = offers.filter(({ status }) => status === 'ok')
    .sort((a, b) => a.priceOre / proteinGrams(a.flavour) - b.priceOre / proteinGrams(b.flavour))[0];
  if (cheapest) {
    const { flavour, priceOre } = cheapest;
    return { status: 'ok', priceOre, flavour: flavour.flavour, weight: flavour.weight, proteinGrams: proteinGrams(flavour) };
  }
  const status = offers.some(({ status }) => status === 'unavailable') ? 'unavailable' : 'error';
  return { status, priceOre: null, flavour: null, weight: null, proteinGrams: proteinGrams(product) };
}
