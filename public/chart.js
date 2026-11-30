import { dayNumber, plotSegments } from './prices.js';
import { chartControls } from './chart-interaction.js';

const colours = [
  '#1d63dc', '#d94f21', '#0e8a7a', '#7c3aed', '#b87d00',
  '#d12c6a', '#2b8a3e', '#0284c7', '#9a3412', '#475569',
  '#65a30d', '#c026d3', '#4338ca', '#854d0e',
];
const shortDate = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateForDay = (day) => new Date(day * 86400000);

export function colourFor(index) {
  return colours[index % colours.length];
}

function svgElement(name, attributes, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createSwatch() {
  const marker = svgElement('svg', { viewBox: '0 0 10 10', class: 'swatch', 'aria-hidden': 'true' });
  marker.append(svgElement('circle', { cx: 5, cy: 5, r: 4 }));
  return marker;
}

function placeLabels(labels, minY, maxY, gap) {
  const positions = labels.map(({ point }) => Math.max(minY, Math.min(maxY, point.y)));
  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    for (let i = 1; i < positions.length; i++) {
      const overlap = positions[i - 1] + gap - positions[i];
      if (overlap > 0.01) {
        positions[i - 1] -= overlap / 2;
        positions[i] += overlap / 2;
        moved = true;
      }
    }
    if (positions[0] < minY) positions[0] = minY;
    for (let i = 1; i < positions.length; i++) {
      if (positions[i] < positions[i - 1] + gap) positions[i] = positions[i - 1] + gap;
    }
    const lastIndex = positions.length - 1;
    if (positions[lastIndex] > maxY) positions[lastIndex] = maxY;
    for (let i = lastIndex - 1; i >= 0; i--) {
      if (positions[i] > positions[i + 1] - gap) positions[i] = positions[i + 1] - gap;
    }
    if (!moved) break;
  }
  return positions;
}

export function drawChart(container, series, today, days, onSelect) {
  const end = dayNumber(today);
  const plots = series.map(({ product, colour }) => ({
    colour: colourFor(colour),
    product,
    segments: plotSegments(product.history, end - days + 1, end),
  })).filter(({ segments }) => segments.length > 0);
  const points = plots.flatMap(({ segments }) => segments.flat());
  if (points.length === 0) {
    container.replaceChildren();
    container.setAttribute('aria-label', 'Inga prisobservationer för urvalet');
    return 'Inga prisobservationer för urvalet.';
  }

  const width = container.clientWidth;
  const compact = width < 540;
  const labelGap = compact ? 38 : 37;
  const top = 28;
  const labelHalf = 15;
  const height = Math.max(260, plots.length * labelGap + top + 40);
  const bottom = height - 28;
  const labelInsetTop = top + labelHalf;
  const labelInsetBottom = bottom - labelHalf;
  const left = 34;
  const labelArea = compact ? 156 : 226;
  const leaderGap = compact ? 16 : 26;
  const right = Math.max(left + 110, width - labelArea);

  const first = Math.min(...points.map(({ day }) => day));
  const last = Math.max(...points.map(({ day }) => day));
  const dateCount = new Set(points.map(({ day }) => day)).size;
  const low = Math.min(...points.map(({ price }) => price));
  const high = Math.max(...points.map(({ price }) => price));
  const span = high - low;
  const step = span <= 35 ? 5 : span <= 70 ? 10 : Math.ceil(span / 60) * 10;
  const min = span === 0
    ? Math.max(0, Math.floor(low / step) * step - step)
    : Math.max(0, Math.floor((low - step * 0.25) / step) * step);
  const max = span === 0
    ? Math.ceil(high / step) * step + step
    : Math.max(min + step * 2, Math.ceil((high + step * 0.25) / step) * step);

  const x = (day) => first === last ? (left + right) / 2 : left + (day - first) / (last - first) * (right - left);
  const y = (cost) => bottom - (cost - min) / (max - min) * (bottom - top);
  const svg = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });

  svg.append(svgElement('text', { x: 0, y: 12, class: 'chart-unit' }, 'kr / 100 g protein'));

  for (let tick = min; tick <= max; tick += step) {
    const lineClass = tick === min ? 'chart-grid chart-grid-base' : 'chart-grid';
    svg.append(
      svgElement('line', { x1: left, x2: right, y1: y(tick), y2: y(tick), class: lineClass }),
      svgElement('text', { x: left - 8, y: y(tick) + 4, 'text-anchor': 'end', class: 'chart-tick' }, tick),
    );
  }

  const dateTicks = Math.min(width < 470 ? 3 : 6, last - first + 1);
  for (let i = 0; i < dateTicks; i++) {
    const day = dateTicks === 1 ? first : Math.round(first + (last - first) * i / (dateTicks - 1));
    const anchor = dateTicks === 1 ? 'middle' : i === 0 ? 'start' : i === dateTicks - 1 ? 'end' : 'middle';
    svg.append(svgElement('text', {
      x: x(day),
      y: height - 7,
      'text-anchor': anchor,
      class: 'chart-tick',
    }, shortDate.format(dateForDay(day))));
  }

  const groups = new Map();
  for (const plot of plots) {
    const { product, colour } = plot;
    plot.segments = plot.segments.map((segment) => segment.map((point) =>
      ({ ...point, x: x(point.day), y: y(point.price) })));
    const group = svgElement('g', { class: 'chart-series', 'data-product-id': product.id });
    group.style.setProperty('--brand-colour', colour);
    svg.append(group);
    groups.set(product.id, group);
    const { segments } = plot;
    for (const [segmentIndex, segment] of segments.entries()) {
      const isLastSegment = segmentIndex === segments.length - 1;
      if (segment.length > 1) {
        group.append(svgElement('polyline', {
          points: segment.map(({ x, y }) => `${x},${y}`).join(' '),
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }));
      }
      for (const [index, point] of segment.entries()) {
        const prev = segment[index - 1];
        const next = segment[index + 1];
        const isLastPoint = isLastSegment && index === segment.length - 1;
        const isGapEdge = (index === 0 && (segmentIndex > 0 || point.day > first)) ||
          (index === segment.length - 1 && !isLastSegment);
        const isChange = (prev && prev.price !== point.price) || (next && next.price !== point.price);
        if (segment.length === 1 || dateCount <= 2 || isLastPoint || isGapEdge || isChange) {
          group.append(svgElement('circle', {
            cx: point.x,
            cy: point.y,
            r: isLastPoint ? 3.75 : isChange ? 3 : 2.5,
            class: isLastPoint ? 'chart-dot chart-dot-end' : 'chart-dot',
          }));
        }
      }
    }
  }

  const labels = plots.map((plot) => ({ plot, point: plot.segments.at(-1).at(-1) }))
    .sort((a, b) => a.point.y - b.point.y || a.plot.product.brand.localeCompare(b.plot.product.brand, 'sv'));
  const labelPositions = placeLabels(labels, labelInsetTop, labelInsetBottom, labelGap);
  const labelX = right + leaderGap;
  const anchors = labels.map(({ plot, point }, index) => {
    const labelY = labelPositions[index];
    if (point.day === last) {
      const startX = point.x + 5;
      const endX = labelX - 4;
      const midX = (startX + endX) / 2;
      const d = Math.abs(labelY - point.y) < 0.5
        ? `M${startX} ${point.y} L${endX} ${labelY}`
        : `M${startX} ${point.y} C${midX} ${point.y}, ${midX} ${labelY}, ${endX} ${labelY}`;
      groups.get(plot.product.id).append(svgElement('path', { d, class: 'chart-leader' }));
    }
    return { plot, point, x: labelX, y: labelY };
  });

  const guide = svgElement('line', { x1: 0, x2: 0, y1: top, y2: bottom, class: 'chart-guide', hidden: '' });
  const focusDot = svgElement('circle', { cx: 0, cy: 0, r: 5, class: 'chart-focus-dot', hidden: '' });
  svg.append(guide, focusDot);

  container.replaceChildren(...chartControls(container, svg, plots, anchors, 4, onSelect, { guide, focusDot }));
  const count = dateCount === 1 ? 'En dag med prisdata' : `${dateCount} dagar med prisdata`;
  container.setAttribute('aria-label', `Kronor per 100 gram protein. ${count}. Värdena finns i tabellen nedan.`);
  if (dateCount === 1) return 'Första mätningen. Linjer visas när det finns priser för flera dagar i följd.';
  return `${count} · luckor betyder att en prisobservation saknas.`;
}
