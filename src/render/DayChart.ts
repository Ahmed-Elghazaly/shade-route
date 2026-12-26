/**
 * How much of each route is in shade if you leave at another time of day: an
 * SVG line chart with a crosshair readout, a legend, and a table view.
 */
import type { ProfilePoint } from '../engine/session.ts';
import { CHART } from './palette.ts';

const NS = 'http://www.w3.org/2000/svg';
const W = 360;
const H = 170;
const PAD = { l: 34, r: 12, t: 10, b: 24 };

type Series = 'shadeRoute' | 'best' | 'shortest';
const SERIES: { key: Series; label: string; color: string; dash?: string }[] = [
  { key: 'shadeRoute', label: 'This shade route', color: CHART.shadeRoute },
  { key: 'best', label: 'Best route for that time', color: CHART.best },
  { key: 'shortest', label: 'Shortest route', color: CHART.shortest, dash: '5 4' },
];

function el<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export class DayChart {
  readonly root: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly tooltip: HTMLDivElement;
  private readonly table: HTMLTableSectionElement;
  private points: (ProfilePoint | undefined)[] = [];
  private times: number[] = [];
  private current = 0;
  private formatTime: (t: number) => string = (t) => new Date(t).toISOString().slice(11, 16);
  onPick: ((t: number) => void) | undefined;

  constructor(root: HTMLElement) {
    this.root = root;
    this.svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'daychart-svg', tabindex: 0 });
    this.svg.setAttribute('aria-label', 'Shade through the day for each route');
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'chart-tip';
    this.tooltip.hidden = true;
    const legend = document.createElement('ul');
    legend.className = 'chart-legend';
    for (const s of SERIES) {
      const li = document.createElement('li');
      const key = el('svg', { width: 18, height: 8, 'aria-hidden': 'true' });
      key.append(
        el('line', {
          x1: 0,
          y1: 4,
          x2: 18,
          y2: 4,
          stroke: s.color,
          'stroke-width': 2,
          ...(s.dash ? { 'stroke-dasharray': s.dash } : {}),
        }),
      );
      const span = document.createElement('span');
      span.textContent = s.label;
      li.append(key, span);
      legend.append(li);
    }
    const details = document.createElement('details');
    details.className = 'chart-table';
    const summary = document.createElement('summary');
    summary.textContent = 'Show as a table';
    const tbl = document.createElement('table');
    const head = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const h of ['Leave at', ...SERIES.map((s) => s.label)]) {
      const th = document.createElement('th');
      th.textContent = h;
      hr.append(th);
    }
    head.append(hr);
    this.table = document.createElement('tbody');
    tbl.append(head, this.table);
    details.append(summary, tbl);
    const wrap = document.createElement('div');
    wrap.className = 'chart-wrap';
    wrap.append(this.svg, this.tooltip);
    root.replaceChildren(legend, wrap, details);
    this.svg.addEventListener('pointermove', (e) => {
      this.hover(e.clientX);
    });
    this.svg.addEventListener('pointerleave', () => {
      this.tooltip.hidden = true;
      this.render();
    });
    this.svg.addEventListener('click', (e) => {
      const i = this.indexAt(e.clientX);
      const t = this.times[i];
      if (t !== undefined && this.points[i]) this.onPick?.(t);
    });
    this.svg.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = Math.max(
        0,
        Math.min(this.times.length - 1, this.nearest(this.current) + (e.key === 'ArrowRight' ? 1 : -1)),
      );
      const t = this.times[i];
      if (t !== undefined) this.onPick?.(t);
    });
  }

  reset(times: number[], current: number, formatTime: (t: number) => string): void {
    this.times = times;
    this.points = times.map(() => undefined);
    this.current = current;
    this.formatTime = formatTime;
    this.table.replaceChildren();
    this.render();
  }

  setCurrent(t: number): void {
    this.current = t;
    this.render();
  }

  add(index: number, p: ProfilePoint): void {
    this.points[index] = p;
    this.render();
    if (this.points.every((v) => v !== undefined)) this.fillTable();
  }

  get complete(): boolean {
    return this.points.length > 0 && this.points.every((v) => v !== undefined);
  }

  private x(t: number): number {
    const t0 = this.times[0] ?? 0;
    const t1 = this.times[this.times.length - 1] ?? 1;
    return PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r);
  }

  private y(f: number): number {
    return PAD.t + (1 - f) * (H - PAD.t - PAD.b);
  }

  private nearest(t: number): number {
    let best = 0;
    this.times.forEach((v, i) => {
      if (Math.abs(v - t) < Math.abs((this.times[best] as number) - t)) best = i;
    });
    return best;
  }

  private indexAt(clientX: number): number {
    const r = this.svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    let best = 0;
    this.times.forEach((t, i) => {
      if (Math.abs(this.x(t) - sx) < Math.abs(this.x(this.times[best] as number) - sx)) best = i;
    });
    return best;
  }

  private hover(clientX: number): void {
    const i = this.indexAt(clientX);
    const p = this.points[i];
    const t = this.times[i];
    if (!p || t === undefined) {
      this.tooltip.hidden = true;
      return;
    }
    this.render(i);
    this.tooltip.replaceChildren();
    const title = document.createElement('div');
    title.className = 'tip-title';
    title.textContent = `Leave at ${this.formatTime(t)}`;
    this.tooltip.append(title);
    for (const s of SERIES) {
      const row = document.createElement('div');
      row.className = 'tip-row';
      const key = document.createElement('span');
      key.className = 'tip-key';
      key.style.background = s.color;
      const v = document.createElement('strong');
      v.textContent = `${Math.round(p[s.key] * 100)}%`;
      const l = document.createElement('span');
      l.textContent = s.key === 'best' ? `${s.label} (${Math.round(p.bestLength)} m)` : s.label;
      row.append(key, v, l);
      this.tooltip.append(row);
    }
    const r = this.svg.getBoundingClientRect();
    const px = (this.x(t) / W) * r.width;
    this.tooltip.hidden = false;
    this.tooltip.style.left = `${Math.min(Math.max(0, px - 90), r.width - 190)}px`;
  }

  private render(hoverIndex = -1): void {
    const svg = this.svg;
    svg.replaceChildren();
    // Grid and axes.
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      svg.append(
        el('line', {
          x1: PAD.l,
          x2: W - PAD.r,
          y1: this.y(f),
          y2: this.y(f),
          stroke: CHART.grid,
          'stroke-width': 1,
        }),
      );
      const label = el('text', { x: PAD.l - 6, y: this.y(f) + 4, 'text-anchor': 'end', class: 'axis-label' });
      label.textContent = `${f * 100}%`;
      svg.append(label);
    }
    if (this.times.length < 2) return;
    const t0 = this.times[0] as number;
    const t1 = this.times[this.times.length - 1] as number;
    // Hour ticks.
    const hour = 3_600_000;
    const span = t1 - t0;
    const every = span > 14 * hour ? 3 : span > 6 * hour ? 2 : 1;
    for (let t = Math.ceil(t0 / hour) * hour; t <= t1; t += hour) {
      const label = this.formatTime(t);
      const hh = Number(label.slice(0, 2));
      if (!Number.isFinite(hh) || hh % every !== 0 || !label.endsWith(':00')) continue;
      const tx = el('text', { x: this.x(t), y: H - 6, 'text-anchor': 'middle', class: 'axis-label' });
      tx.textContent = label;
      svg.append(tx);
    }
    // Current departure.
    if (this.current >= t0 && this.current <= t1) {
      svg.append(
        el('line', {
          x1: this.x(this.current),
          x2: this.x(this.current),
          y1: PAD.t,
          y2: H - PAD.b,
          stroke: CHART.text,
          'stroke-width': 1,
          'stroke-dasharray': '2 3',
        }),
      );
    }
    for (const s of SERIES) {
      let d = '';
      this.points.forEach((p, i) => {
        if (!p) return;
        d += `${d === '' || !this.points[i - 1] ? 'M' : 'L'}${this.x(this.times[i] as number).toFixed(1)},${this.y(p[s.key]).toFixed(1)}`;
      });
      if (d) {
        svg.append(
          el('path', {
            d,
            fill: 'none',
            stroke: s.color,
            'stroke-width': 2,
            'stroke-linejoin': 'round',
            ...(s.dash ? { 'stroke-dasharray': s.dash } : {}),
          }),
        );
      }
    }
    if (hoverIndex >= 0) {
      const t = this.times[hoverIndex] as number;
      svg.append(
        el('line', {
          x1: this.x(t),
          x2: this.x(t),
          y1: PAD.t,
          y2: H - PAD.b,
          stroke: CHART.axis,
          'stroke-width': 1,
        }),
      );
      const p = this.points[hoverIndex];
      if (p) {
        for (const s of SERIES) {
          svg.append(
            el('circle', {
              cx: this.x(t),
              cy: this.y(p[s.key]),
              r: 4,
              fill: s.color,
              stroke: '#ffffff',
              'stroke-width': 2,
            }),
          );
        }
      }
    }
    const done = this.points.filter(Boolean).length;
    if (done < this.points.length) {
      const tx = el('text', { x: W - PAD.r, y: PAD.t + 12, 'text-anchor': 'end', class: 'axis-label' });
      tx.textContent = `Working out the day: ${Math.round((done / this.points.length) * 100)}%`;
      svg.append(tx);
    }
  }

  private fillTable(): void {
    this.table.replaceChildren();
    this.points.forEach((p, i) => {
      if (!p) return;
      const tr = document.createElement('tr');
      const cells = [
        this.formatTime(this.times[i] as number),
        ...SERIES.map((s) => `${Math.round(p[s.key] * 100)}%`),
      ];
      for (const c of cells) {
        const td = document.createElement('td');
        td.textContent = c;
        tr.append(td);
      }
      this.table.append(tr);
    });
  }
}
