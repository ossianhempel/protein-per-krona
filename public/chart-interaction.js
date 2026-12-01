import { flavourLabel } from './prices.js';

const brandLogos = {
  'Star Nutrition': 'star-nutrition.png',
  'Body Science': 'body-science.png',
  Core: 'core.png',
  Tyngre: 'tyngre.png',
  Bulk: 'bulk.png',
  'Optimum Nutrition': 'optimum-nutrition.png',
  GAAM: 'gaam.png',
  Myprotein: 'myprotein.png',
};
const date = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'UTC' });
const sek = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayMilliseconds = 86400000;

function distanceSquared(point, start, end = start) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  const progress = length ? ((point.x - start.x) * dx + (point.y - start.y) * dy) / length : 0;
  const fraction = Math.max(0, Math.min(1, progress));
  return (point.x - start.x - dx * fraction) ** 2 + (point.y - start.y - dy * fraction) ** 2;
}

function nearestObservation(plots, position, radius, dotRadius) {
  let nearest;
  let shortest = radius ** 2;
  for (const plot of plots) {
    const { product, segments } = plot;
    for (const [segmentIndex, segment] of segments.entries()) {
      const first = segment[0];
      const last = segment.at(-1);
      // Inside a date gap, only the visible endpoint dot should respond.
      const inGap = (position.x < first.x && segmentIndex > 0) ||
        (position.x > last.x && segmentIndex < segments.length - 1);
      const hitRadius = inGap ? dotRadius : radius;
      if (position.x < first.x - hitRadius || position.x > last.x + hitRadius) continue;
      const points = inGap ? [position.x < first.x ? first : last] : segment;
      for (const [index, start] of points.entries()) {
        const end = points[index + 1] ?? start;
        if (position.x < start.x - radius || position.x > end.x + radius) continue;
        const distance = distanceSquared(position, start, end);
        // Equal distances favor the series painted on top.
        if (distance > shortest || distance > hitRadius ** 2) continue;
        shortest = distance;
        const point = Math.abs(position.x - start.x) <= Math.abs(position.x - end.x) ? start : end;
        nearest = { product, point, colour: plot.colour };
      }
    }
  }
  return nearest;
}

function offerDetails(product, point) {
  const observedDate = new Date(point.day * dayMilliseconds);
  const day = observedDate.toISOString().slice(0, 10);
  const observation = product.history.find((entry) => entry.day === day);
  const { priceOre } = observation;
  return {
    dateLabel: date.format(observedDate),
    variant: flavourLabel(product, observation),
    normalized: sek.format(point.price),
    pack: `${sek.format(priceOre / 100)} hos ${product.retailer}`,
  };
}

function seriesLabel(product, point, anchor) {
  const offer = offerDetails(product, point);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chart-label';
  button.dataset.productId = product.id;
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-label', `${product.brand} ${product.name}, ${offer.dateLabel}, ${offer.normalized} per 100 g protein`);
  const description = document.createElement('span');
  description.id = `chart-price-${product.id}`;
  description.hidden = true;
  description.textContent = `${offer.variant}. Påse ${offer.pack}.`;
  button.setAttribute('aria-describedby', description.id);
  button.style.top = `${anchor.y}px`;
  button.style.left = `${anchor.x}px`;

  const head = document.createElement('span');
  head.className = 'chart-label-head';
  const logo = brandLogos[product.brand];
  if (logo) {
    const image = new Image();
    image.src = `./brands/${logo}`;
    image.alt = product.brand;
    head.append(image);
  } else {
    const brand = document.createElement('strong');
    brand.className = 'chart-label-brand';
    brand.textContent = product.brand;
    head.append(brand);
  }
  const price = document.createElement('span');
  price.className = 'chart-label-price';
  price.textContent = offer.normalized;
  head.append(price);

  const name = document.createElement('span');
  name.className = 'chart-label-name';
  name.textContent = product.name;
  button.append(head, name, description);
  return button;
}

export function chartControls(container, svg, plots, anchors, dotRadius, onSelect, { guide, focusDot }) {
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';
  tooltip.hidden = true;
  tooltip.setAttribute('aria-hidden', 'true');
  const heading = document.createElement('strong');
  const detail = document.createElement('div');
  detail.className = 'chart-tooltip-meta';
  const price = document.createElement('div');
  price.className = 'chart-tooltip-price';
  const pack = document.createElement('div');
  pack.className = 'chart-tooltip-meta';
  tooltip.append(heading, price, detail, pack);
  let previous;
  let hoveredId = null;

  function setHover(productId) {
    if (hoveredId === productId) return;
    hoveredId = productId;
    for (const element of container.querySelectorAll('[data-product-id]')) {
      if (productId && element.dataset.productId === productId) element.dataset.hover = 'true';
      else delete element.dataset.hover;
    }
  }

  function showIndicator(point, colour) {
    guide.setAttribute('x1', point.x);
    guide.setAttribute('x2', point.x);
    guide.removeAttribute('hidden');
    focusDot.setAttribute('cx', point.x);
    focusDot.setAttribute('cy', point.y);
    focusDot.style.fill = colour;
    focusDot.removeAttribute('hidden');
  }

  function hideIndicator() {
    guide.setAttribute('hidden', '');
    focusDot.setAttribute('hidden', '');
  }

  function showTooltip({ product, point, colour }, position) {
    if (previous?.product !== product || previous.point !== point) {
      previous = { product, point };
      const offer = offerDetails(product, point);
      heading.textContent = `${product.brand} ${product.name}`;
      price.textContent = `${offer.normalized} / 100 g protein`;
      detail.textContent = `${offer.dateLabel} · ${offer.variant}`;
      pack.textContent = offer.pack;
    }
    setHover(product.id);
    showIndicator(point, colour);
    tooltip.hidden = false;
    const right = position.x + 12;
    const left = right + tooltip.offsetWidth <= container.clientWidth ? right : position.x - tooltip.offsetWidth - 12;
    tooltip.style.left = `${Math.max(0, left)}px`;
    const above = position.y - tooltip.offsetHeight - 10;
    tooltip.style.top = `${above >= 0 ? above : position.y + 12}px`;
  }

  function hideTooltip() {
    tooltip.hidden = true;
    setHover(null);
    hideIndicator();
  }

  function pointerPosition(event) {
    const rect = svg.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  svg.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const position = pointerPosition(event);
    const hit = nearestObservation(plots, position, 12, dotRadius);
    svg.classList.toggle('chart-hit', Boolean(hit));
    if (hit) showTooltip(hit, position);
    else hideTooltip();
  });
  svg.addEventListener('pointerleave', () => {
    svg.classList.remove('chart-hit');
    hideTooltip();
  });
  svg.addEventListener('click', (event) => {
    const position = pointerPosition(event);
    const hit = nearestObservation(plots, position, event.pointerType === 'touch' ? 18 : 12, dotRadius);
    if (!hit) {
      hideTooltip();
      return;
    }
    onSelect(hit.product.id);
    showTooltip(hit, position);
  });

  const buttons = anchors.map(({ plot, point, x, y }) => {
    const { product, colour } = plot;
    const button = seriesLabel(product, point, { x, y });
    button.style.setProperty('--brand-colour', colour);
    const showLatest = () => showTooltip({ product, point, colour }, { x: point.x, y: point.y });
    button.addEventListener('focus', showLatest);
    button.addEventListener('blur', hideTooltip);
    button.addEventListener('pointerenter', showLatest);
    button.addEventListener('pointerleave', hideTooltip);
    button.addEventListener('click', () => {
      onSelect(product.id);
      showLatest();
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideTooltip();
    });
    return button;
  });
  return [svg, ...buttons, tooltip];
}
