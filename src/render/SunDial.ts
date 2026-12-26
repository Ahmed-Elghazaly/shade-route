/**
 * A small sky chart: the horizon as a circle, north up, the sun's path for the
 * day, and where it is now (closer to the centre = higher in the sky).
 */
const NS = 'http://www.w3.org/2000/svg';
const R = 50;
const C = 60;

const COMPASS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];

/** "SSW" for an azimuth in degrees. */
export function compassPoint(azimuth: number): string {
  return COMPASS[Math.round((((azimuth % 360) + 360) % 360) / 22.5) % 16] as string;
}

function project(az: number, el: number): [number, number] {
  const r = (R * (90 - Math.max(-10, el))) / 90;
  const a = (az * Math.PI) / 180;
  return [C + r * Math.sin(a), C - r * Math.cos(a)];
}

export function renderSunDial(
  root: HTMLElement,
  path: readonly { azimuth: number; elevation: number }[],
  now: { azimuth: number; elevation: number },
): void {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  const add = (name: string, attrs: Record<string, string | number>, text?: string): void => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text) e.textContent = text;
    svg.append(e);
  };
  add('circle', { cx: C, cy: C, r: R, fill: '#eef4fb', stroke: '#c9d6e6' });
  add('circle', { cx: C, cy: C, r: R * (60 / 90), fill: 'none', stroke: '#dbe5f0' });
  add('circle', { cx: C, cy: C, r: R * (30 / 90), fill: 'none', stroke: '#dbe5f0' });
  for (const [label, az] of [
    ['N', 0],
    ['E', 90],
    ['S', 180],
    ['W', 270],
  ] as const) {
    const [x, y] = project(az, -12);
    add(
      'text',
      { x, y: y + 3.5, 'text-anchor': 'middle', 'font-size': 9, fill: '#57534e', 'font-weight': 600 },
      label,
    );
  }
  const above = path.filter((p) => p.elevation > -0.8);
  if (above.length > 1) {
    const d = above
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'}${project(p.azimuth, p.elevation)
            .map((v) => v.toFixed(1))
            .join(',')}`,
      )
      .join('');
    add('path', { d, fill: 'none', stroke: '#f2a600', 'stroke-width': 1.5, 'stroke-dasharray': '2 2' });
  }
  const [sx, sy] = project(now.azimuth, now.elevation);
  if (now.elevation > -0.8) {
    add('line', { x1: C, y1: C, x2: sx, y2: sy, stroke: '#f2a600', 'stroke-width': 1 });
    add('circle', { cx: sx, cy: sy, r: 7, fill: '#f2a600', stroke: '#fff', 'stroke-width': 2 });
  } else {
    add('text', { x: C, y: C + 4, 'text-anchor': 'middle', 'font-size': 10, fill: '#57534e' }, 'Sun down');
  }
  const caption = document.createElement('div');
  caption.textContent =
    now.elevation > -0.8
      ? `${now.elevation.toFixed(1)}° high, ${compassPoint(now.azimuth)}`
      : 'Below the horizon';
  root.replaceChildren(svg, caption);
}
