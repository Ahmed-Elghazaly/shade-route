/**
 * The page: wires the controls, the map, the route worker and the day chart.
 */
import type { AreaData } from '../area/types.ts';
import { BUNDLED } from '../data/areas.ts';
import type { RoutePair } from '../engine/session.ts';
import { isTaggedSource } from '../osm/heights.ts';
import type { Point } from '../route/planner.ts';
import { DayChart } from '../render/DayChart.ts';
import { MapView, type MarkerKind } from '../render/MapView.ts';
import { renderSunDial, compassPoint } from '../render/SunDial.ts';
import { ShadowSet, type Sun } from '../shade/shadows.ts';
import { sunDay, wallTime, zonedToInstant } from '../sun/day.ts';
import { sunPosition } from '../sun/spa.ts';
import { EngineClient } from './client.ts';
import {
  clock,
  distance,
  duration,
  isoDate,
  minutes,
  parseIsoDate,
  percent,
  signedDistance,
} from './format.ts';
import { areaFromFile, areaFromOverpass, boxAround, overpassQuery } from './importArea.ts';
import { formatState, parseState, type ViewState } from './state.ts';

/** Penalty slider positions: how many shaded metres one sunny metre is worth. */
export const PENALTIES = [1, 1.5, 2, 3, 4, 6, 10, 25] as const;
const DEFAULT_PENALTY = 4;

/** Downloads are offered only where the page may reach the Overpass API. */
const CAN_DOWNLOAD = import.meta.env.MODE !== 'demo';

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a typed getElementById
const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing #${id}`);
  return e as T;
};

interface DateParts {
  year: number;
  month: number;
  day: number;
}

export class App {
  private area!: AreaData;
  private client!: EngineClient;
  private readonly map: MapView;
  private readonly chart: DayChart;
  private custom: AreaData | undefined;
  private st: ViewState;
  private a: Point | undefined;
  private b: Point | undefined;
  private date: DateParts;
  private minute = 14 * 60;
  private penalty = DEFAULT_PENALTY;
  private speed = 1.3;
  private pair: RoutePair | undefined;
  private planSeq = 0;
  private planTimer = 0;
  private profileTimer = 0;
  private playing = false;
  private shadows: ShadowSet | undefined;
  private sun: Sun = { azimuth: 180, elevation: 45 };
  /** Exposed for the browser tests. */
  readonly debug = { plans: 0, lastPlanMs: 0, mode: '' as string };

  constructor() {
    const now = new Date();
    this.st = parseState(location.hash, BUNDLED[0]?.id ?? 'helsinki');
    this.date = this.st.date ?? { year: now.getFullYear(), month: 7, day: 15 };
    if (this.st.minute !== undefined) this.minute = this.st.minute;
    if (this.st.penalty !== undefined) this.penalty = this.st.penalty;
    if (this.st.speed !== undefined) this.speed = this.st.speed;
    this.map = new MapView($<HTMLCanvasElement>('map'), {
      onMarker: (kind, p) => {
        this.setEnd(kind, p);
      },
      onTap: (p, screen) => {
        this.showPopup(p, screen);
      },
      onHover: (p, screen) => {
        this.hover(p, screen);
      },
    });
    this.chart = new DayChart($('day-chart'));
    this.chart.onPick = (t) => {
      const w = wallTime(t, this.area.timeZone);
      this.minute = w.hour * 60 + w.minute;
      this.timeChanged(false);
    };
    this.bindControls();
    (window as unknown as { shadeway: App }).shadeway = this;
  }

  async start(): Promise<void> {
    const entry = BUNDLED.find((b) => b.id === this.st.area) ?? BUNDLED[0];
    if (!entry) throw new Error('No bundled area');
    const area = await entry.load();
    this.client = new EngineClient(area);
    this.debug.mode = this.client.mode;
    this.useArea(area, true);
  }

  // --- Area -------------------------------------------------------------------

  private useArea(area: AreaData, fromUrl = false): void {
    this.area = area;
    if (this.client.mode === 'worker' || this.debug.plans > 0) this.client.setArea(area);
    this.map.setArea(area);
    const places = area.places;
    this.a =
      (fromUrl ? this.st.a : undefined) ??
      (places[0] ? { x: places[0].x, y: places[0].y } : centre(area, -0.2));
    this.b =
      (fromUrl ? this.st.b : undefined) ??
      (places[1] ? { x: places[1].x, y: places[1].y } : centre(area, 0.2));
    this.fillAreaSelect();
    this.fillPlaceSelects();
    this.renderDataSummary();
    this.map.setMarkers({ start: this.a, end: this.b });
    this.timeChanged(true);
    requestAnimationFrame(() => {
      this.map.fitRoutes();
    });
  }

  private fillAreaSelect(): void {
    const sel = $<HTMLSelectElement>('area-select');
    sel.replaceChildren();
    for (const b of BUNDLED) sel.append(new Option(b.name, b.id));
    if (this.custom) sel.append(new Option(this.custom.name, 'custom'));
    sel.value = this.area.id;
  }

  private fillPlaceSelects(): void {
    for (const [id, kind] of [
      ['from-select', 'start'],
      ['to-select', 'end'],
    ] as const) {
      const sel = $<HTMLSelectElement>(id);
      sel.replaceChildren();
      this.area.places.forEach((p, i) => {
        sel.append(new Option(p.name, String(i)));
      });
      sel.append(new Option('Point on the map', 'map'));
      this.syncPlaceSelect(kind);
    }
  }

  private syncPlaceSelect(kind: MarkerKind): void {
    const sel = $<HTMLSelectElement>(kind === 'start' ? 'from-select' : 'to-select');
    const p = kind === 'start' ? this.a : this.b;
    const i = this.area.places.findIndex((q) => p && Math.hypot(q.x - p.x, q.y - p.y) < 1);
    sel.value = i >= 0 ? String(i) : 'map';
  }

  private renderDataSummary(): void {
    const s = this.area.stats;
    const total = Object.values(s.areaBySource).reduce((x, y) => x + y, 0);
    const tagged = s.areaBySource.height + s.areaBySource.levels;
    const el = $('data-summary');
    el.replaceChildren();
    const p = document.createElement('p');
    p.style.margin = '0';
    p.textContent =
      `${this.area.name}: ${s.buildings.toLocaleString('en')} buildings and ${distance(s.walkLengthM)} of ` +
      `streets and paths. ${percent(total > 0 ? tagged / total : 0)} of the building footprint has a tagged ` +
      `height; the rest is estimated and hatched on the map. OpenStreetMap data as of ${this.area.dataDate}.`;
    el.append(p);

    const about = $('about-data');
    about.replaceChildren();
    const h = document.createElement('h3');
    h.textContent = `Where this area's heights come from`;
    const table = document.createElement('table');
    const rows: [string, number, number][] = [
      ['Measured height tag', s.bySource.height, s.areaBySource.height],
      ['Storeys × 3 m', s.bySource.levels, s.areaBySource.levels],
      ['Estimated from tagged neighbours', s.bySource.neighbours, s.areaBySource.neighbours],
      ['Default for the kind of building', s.bySource.type, s.areaBySource.type],
    ];
    const head = document.createElement('tr');
    for (const t of ['Source', 'Buildings', 'Footprint']) {
      const th = document.createElement('th');
      th.textContent = t;
      head.append(th);
    }
    table.append(head);
    for (const [label, n, a] of rows) {
      const tr = document.createElement('tr');
      for (const [v, num] of [
        [label, false],
        [String(n), true],
        [percent(total > 0 ? a / total : 0), true],
      ] as const) {
        const td = document.createElement('td');
        td.textContent = v;
        if (num) td.className = 'num';
        tr.append(td);
      }
      table.append(tr);
    }
    const src = document.createElement('p');
    src.textContent = `Source: ${this.area.dataSource}. © OpenStreetMap contributors, available under the Open Database Licence (ODbL).`;
    about.append(h, table, src);
  }

  // --- Time and sun -------------------------------------------------------------

  private departMs(minute = this.minute): number {
    return zonedToInstant(
      { ...this.date, hour: Math.floor(minute / 60), minute: minute % 60 },
      this.area.timeZone,
    );
  }

  private timeChanged(restartProfile: boolean): void {
    const t = this.departMs();
    const pos = sunPosition({
      timeMs: t,
      latitude: this.area.origin.lat,
      longitude: this.area.origin.lon,
      elevation: this.area.elevation,
    });
    this.sun = { azimuth: pos.azimuth, elevation: pos.elevation };
    this.shadows = new ShadowSet(this.area.buildings, this.sun);
    this.map.setShadows(this.shadows);
    $<HTMLInputElement>('time-slider').value = String(this.minute);
    $<HTMLInputElement>('time').value = clockOf(this.minute);
    $<HTMLInputElement>('date').value = isoDate(this.date);
    $<HTMLInputElement>('penalty').value = String(nearestIndex(this.penalty));
    $<HTMLSelectElement>('speed').value = this.speed.toFixed(1);
    this.renderPenaltyText();
    this.renderSun();
    this.chart.setCurrent(t);
    this.schedulePlan(restartProfile);
    this.syncUrl();
  }

  private dayCache: { key: string; day: ReturnType<typeof sunDay>; path: Sun[] } | undefined;

  private sunDayNow(): { day: ReturnType<typeof sunDay>; path: Sun[] } {
    const key = `${this.area.id}:${isoDate(this.date)}`;
    if (this.dayCache?.key !== key) {
      const { lat, lon } = this.area.origin;
      const day = sunDay(this.date, lat, lon, this.area.timeZone, this.area.elevation);
      const path: Sun[] = [];
      for (let m = 0; m <= 1440; m += 15) {
        const p = sunPosition({ timeMs: this.departMs(Math.min(m, 1439)), latitude: lat, longitude: lon });
        path.push({ azimuth: p.azimuth, elevation: p.elevation });
      }
      this.dayCache = { key, day, path };
      this.paintSliderNight(day);
    }
    return this.dayCache;
  }

  private paintSliderNight(day: ReturnType<typeof sunDay>): void {
    const slider = $<HTMLInputElement>('time-slider');
    const tz = this.area.timeZone;
    const frac = (t: number | undefined, fallback: number): number => {
      if (t === undefined) return fallback;
      const w = wallTime(t, tz);
      return ((w.hour * 60 + w.minute) / 1440) * 100;
    };
    if (day.kind === 'polar-night') {
      slider.style.background = '#cdd3e6';
      return;
    }
    const r = frac(day.sunrise, 0);
    const s = frac(day.sunset, 100);
    slider.style.background = `linear-gradient(90deg, #cdd3e6 ${r}%, #ffe3a3 ${r}%, #ffe3a3 ${s}%, #cdd3e6 ${s}%)`;
  }

  private renderSun(): void {
    const { day, path } = this.sunDayNow();
    renderSunDial($('sundial'), path, this.sun);
    const tz = this.area.timeZone;
    const line = $('sun-line');
    line.replaceChildren();
    const lead = document.createElement('strong');
    const rest = document.createElement('span');
    if (this.sun.elevation < 0.05) {
      lead.textContent = 'The sun is down at this time. ';
      rest.textContent = 'Every street is in shade.';
    } else {
      lead.textContent = `Sun ${this.sun.elevation.toFixed(1)}° above the horizon, in the ${compassPoint(this.sun.azimuth)}. `;
      const k = 1 / Math.tan((this.sun.elevation * Math.PI) / 180);
      rest.textContent = `A 20 m building casts a ${Math.round((20 - 1.5) * k)} m shadow at head height.`;
    }
    const riseSet = document.createElement('div');
    riseSet.textContent =
      day.kind === 'normal'
        ? `Sunrise ${day.sunrise !== undefined ? clock(day.sunrise, tz) : '–'} · highest at ${clock(day.noon, tz)} (${day.noonElevation.toFixed(1)}°) · sunset ${day.sunset !== undefined ? clock(day.sunset, tz) : '–'}`
        : day.kind === 'polar-day'
          ? 'The sun does not set on this date.'
          : 'The sun does not rise on this date.';
    line.append(lead, rest, riseSet);
  }

  private renderPenaltyText(): void {
    const p = this.penalty;
    $('penalty-text').textContent =
      p === 1
        ? 'Shortest route, whatever the sun.'
        : `A metre in the sun counts as much as ${p} metres in the shade, so you'd walk up to ${formatNumber(p - 1)} extra shaded metres to skip one sunny metre.`;
  }

  // --- Routes -------------------------------------------------------------------

  private schedulePlan(restartProfile: boolean): void {
    clearTimeout(this.planTimer);
    this.planTimer = window.setTimeout(() => {
      void this.plan(restartProfile);
    }, 30);
  }

  private async plan(restartProfile: boolean): Promise<void> {
    if (!this.a || !this.b) return;
    const seq = ++this.planSeq;
    const query = {
      from: this.a,
      to: this.b,
      departMs: this.departMs(),
      sunPenalty: this.penalty,
      speed: this.speed,
    };
    const res = await this.client.plan(query);
    if (seq !== this.planSeq) return;
    this.debug.plans++;
    this.debug.lastPlanMs = res.ms;
    this.debug.mode = this.client.mode;
    this.pair = res.pair;
    this.map.setRoutes(res.pair);
    this.renderResults();
    if (res.pair && (restartProfile || !this.chart.complete) && !this.playing) {
      clearTimeout(this.profileTimer);
      const pair = res.pair;
      this.profileTimer = window.setTimeout(() => {
        this.startProfile(pair);
      }, 250);
    }
  }

  private startProfile(pair: RoutePair): void {
    if (!this.a || !this.b) return;
    const { day } = this.sunDayNow();
    const t0 = day.sunrise ?? this.departMs(0);
    const t1 = day.sunset ?? this.departMs(1439);
    const span = t1 - t0;
    const stepMin = Math.max(15, Math.ceil(span / 60_000 / 40 / 15) * 15);
    const step = stepMin * 60_000;
    const times: number[] = [];
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) times.push(t);
    if (times.length < 2) return;
    const tz = this.area.timeZone;
    this.chart.reset(times, this.departMs(), (t) => clock(t, tz));
    const query = {
      from: this.a,
      to: this.b,
      departMs: this.departMs(),
      sunPenalty: this.penalty,
      speed: this.speed,
    };
    const id = this.client.profile(query, pair, times, (pid, index, p) => {
      if (pid === id) this.chart.add(index, p);
    });
  }

  private renderResults(): void {
    const root = $('results');
    root.replaceChildren();
    const pair = this.pair;
    if (!pair) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'No walking route joins these two points.';
      root.append(p);
      return;
    }
    const { shade, shortest } = pair;
    const sunnyS = (r: typeof shade): number => (r.length - r.shaded) / this.speed;
    const verdict = document.createElement('p');
    verdict.className = 'verdict';
    if (this.sun.elevation < 0.05) {
      verdict.textContent = 'The sun is down, so every route is in shade. This is the shortest one.';
    } else if (this.penalty === 1) {
      verdict.textContent = `The shortest route is ${percent(shortest.shaded / shortest.length)} in shade. Move the slider above to trade distance for shade.`;
    } else if (shade.length - shortest.length < 0.5) {
      verdict.textContent = `The shortest route is already the shadiest choice at this setting: ${percent(shade.shaded / shade.length)} in shade.`;
    } else {
      const saved = sunnyS(shortest) - sunnyS(shade);
      verdict.textContent = `The shade route walks ${Math.round(shade.length - shortest.length)} m further and spends ${minutes(Math.max(0, saved))} less in the sun: ${percent(shade.shaded / shade.length)} in shade instead of ${percent(shortest.shaded / shortest.length)}.`;
    }
    root.append(verdict);
    const cards = document.createElement('div');
    cards.className = 'cards';
    const same = shade === shortest || Math.abs(shade.length - shortest.length) < 0.5;
    cards.append(this.card(shade, same ? 'Your route' : 'Shade route', 'shade', same ? undefined : shortest));
    if (!same) cards.append(this.card(shortest, 'Shortest route', 'short'));
    root.append(cards);
  }

  private card(
    r: RoutePair['shade'],
    title: string,
    kind: 'shade' | 'short',
    vs?: RoutePair['shade'],
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = `card ${kind === 'shade' ? 'shade' : ''}`;
    card.dataset.route = kind;
    const head = document.createElement('div');
    head.className = 'card-head';
    const sw = document.createElement('span');
    sw.className = `swatch ${kind}`;
    const t = document.createElement('span');
    t.textContent = title;
    head.append(sw, t);
    const metrics = document.createElement('div');
    metrics.className = 'metrics';
    const frac = r.length > 0 ? r.shaded / r.length : 0;
    for (const [v, k] of [
      [distance(r.length), vs ? signedDistance(r.length - vs.length) : 'distance'],
      [duration(r.durationS), 'walking'],
      [percent(frac), `in shade · ${minutes((r.length - r.shaded) / this.speed)} in sun`],
    ] as const) {
      const m = document.createElement('div');
      m.className = 'metric';
      const vv = document.createElement('div');
      vv.className = 'v';
      vv.textContent = v;
      const kk = document.createElement('div');
      kk.className = 'k';
      kk.textContent = k;
      m.append(vv, kk);
      metrics.append(m);
    }
    const bar = document.createElement('div');
    bar.className = 'shadebar';
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${percent(frac)} of the way in shade`);
    // Show the stretches in order along the walk.
    let pos = 0;
    for (let i = 0; i < r.stretches.length; i += 2) {
      const s0 = r.stretches[i] as number;
      const s1 = r.stretches[i + 1] as number;
      bar.append(seg(s0 - pos, r.length, 'transparent'), seg(s1 - s0, r.length, 'var(--shade)'));
      pos = s1;
    }
    card.append(head, metrics, bar);
    const note = document.createElement('p');
    note.className = 'note';
    const taggedFrac = r.length > 0 ? r.tagged / r.length : 0;
    note.textContent =
      Math.abs(taggedFrac - frac) < 0.005
        ? 'All of this shade comes from buildings with tagged heights.'
        : `${percent(taggedFrac)} is shade from buildings with tagged heights alone; the rest relies on estimated heights.`;
    card.append(note);
    if (r.streets.length > 0) {
      const st = document.createElement('div');
      st.className = 'streets';
      st.textContent = `Via ${r.streets.slice(0, 6).join(', ')}${r.streets.length > 6 ? '…' : ''}`;
      card.append(st);
    }
    return card;
  }

  // --- Map interaction ----------------------------------------------------------

  private setEnd(kind: MarkerKind, p: Point): void {
    if (kind === 'start') this.a = p;
    else this.b = p;
    this.map.setMarkers({ start: this.a, end: this.b });
    this.syncPlaceSelect(kind);
    this.schedulePlan(true);
    this.syncUrl();
  }

  private popupAt: Point | undefined;

  private showPopup(p: Point, screen: { x: number; y: number }): void {
    const popup = $('popup');
    this.popupAt = p;
    popup.hidden = false;
    const wrap = $('map-wrap').getBoundingClientRect();
    popup.style.left = `${Math.min(screen.x + 8, wrap.width - 150)}px`;
    popup.style.top = `${Math.min(screen.y + 8, wrap.height - 100)}px`;
    $('popup-a').focus({ preventScroll: true });
  }

  private hidePopup(): void {
    $('popup').hidden = true;
    this.popupAt = undefined;
  }

  private hover(p: Point | undefined, screen: { x: number; y: number }): void {
    const tip = $('tooltip');
    if (!p || !this.shadows) {
      tip.hidden = true;
      this.map.setHoverBuilding(-1);
      return;
    }
    const bi = this.map.buildingAt(p);
    this.map.setHoverBuilding(bi);
    tip.replaceChildren();
    if (bi >= 0) {
      const b = this.area.buildings[bi];
      if (!b) return;
      const name = document.createElement('strong');
      name.textContent = b.name ?? 'Building';
      const how: Record<string, string> = {
        height: 'from its height tag',
        levels: 'from its storey count',
        neighbours: 'estimated from tagged buildings nearby',
        type: 'a default for this kind of building',
      };
      const d = document.createElement('div');
      d.textContent = `${formatNumber(b.height)} m tall${b.minHeight > 0 ? ` (from ${formatNumber(b.minHeight)} m up)` : ''}, ${how[b.source] ?? ''}.`;
      const id = document.createElement('div');
      id.textContent = `OpenStreetMap ${b.osm.startsWith('r') ? 'relation' : 'way'} ${b.osm.slice(1)}`;
      tip.append(name, d, id);
    } else {
      const blocker = this.shadows.rayBlocker(p.x, p.y);
      const s = document.createElement('span');
      if (blocker === Number.POSITIVE_INFINITY) {
        s.className = 't-shade';
        s.textContent = 'Shade: the sun is down';
      } else if (blocker >= 0) {
        const b = this.area.buildings[blocker];
        s.className = 't-shade';
        s.textContent = 'In shade';
        tip.append(s);
        const d = document.createElement('div');
        d.textContent = b
          ? `${b.name ? `${b.name}, ` : ''}${formatNumber(b.height)} m${isTaggedSource(b.source) ? '' : ' (estimated)'}, blocks the sun.`
          : '';
        tip.append(d);
        this.placeTip(tip, screen);
        return;
      } else {
        s.className = 't-sun';
        s.textContent = 'In the sun';
      }
      tip.append(s);
    }
    this.placeTip(tip, screen);
  }

  private placeTip(tip: HTMLElement, screen: { x: number; y: number }): void {
    tip.hidden = false;
    const wrap = $('map-wrap').getBoundingClientRect();
    tip.style.left = `${Math.min(screen.x + 14, wrap.width - 270)}px`;
    tip.style.top = `${Math.min(screen.y + 14, wrap.height - 80)}px`;
  }

  // --- Controls -----------------------------------------------------------------

  private bindControls(): void {
    $('popup-a').addEventListener('click', () => {
      if (this.popupAt) this.setEnd('start', this.popupAt);
      this.hidePopup();
    });
    $('popup-b').addEventListener('click', () => {
      if (this.popupAt) this.setEnd('end', this.popupAt);
      this.hidePopup();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hidePopup();
    });
    document.addEventListener('pointerdown', (e) => {
      const popup = $('popup');
      if (!popup.hidden && !popup.contains(e.target as Node) && e.target !== this.map.canvas)
        this.hidePopup();
    });
    this.map.canvas.addEventListener('pointerdown', () => {
      this.hidePopup();
    });

    $<HTMLSelectElement>('area-select').addEventListener('change', (e) => {
      const id = (e.target as HTMLSelectElement).value;
      if (id === 'custom' && this.custom) {
        this.useArea(this.custom);
        return;
      }
      const entry = BUNDLED.find((b) => b.id === id);
      if (entry)
        void entry.load().then((a) => {
          this.useArea(a);
        });
    });
    for (const [id, kind] of [
      ['from-select', 'start'],
      ['to-select', 'end'],
    ] as const) {
      $<HTMLSelectElement>(id).addEventListener('change', (e) => {
        const v = (e.target as HTMLSelectElement).value;
        const place = this.area.places[Number(v)];
        if (place) {
          this.setEnd(kind, { x: place.x, y: place.y });
          this.map.fitRoutes();
        }
      });
    }
    $('swap').addEventListener('click', () => {
      [this.a, this.b] = [this.b, this.a];
      this.map.setMarkers({ start: this.a, end: this.b });
      this.syncPlaceSelect('start');
      this.syncPlaceSelect('end');
      this.schedulePlan(true);
      this.syncUrl();
    });
    $<HTMLInputElement>('date').addEventListener('change', (e) => {
      const d = parseIsoDate((e.target as HTMLInputElement).value);
      if (d) {
        this.date = d;
        this.timeChanged(true);
      }
    });
    for (const chip of document.querySelectorAll<HTMLButtonElement>('[data-date]')) {
      chip.addEventListener('click', () => {
        const v = chip.dataset.date ?? '';
        if (v === 'today') {
          const w = wallTime(Date.now(), this.area.timeZone);
          this.date = { year: w.year, month: w.month, day: w.day };
          this.minute = (Math.round((w.hour * 60 + w.minute) / 5) * 5) % 1440;
        } else {
          const [m, d] = v.split('-').map(Number);
          this.date = { year: this.date.year, month: m ?? 6, day: d ?? 21 };
        }
        this.timeChanged(true);
      });
    }
    $<HTMLInputElement>('time-slider').addEventListener('input', (e) => {
      this.minute = Number((e.target as HTMLInputElement).value);
      this.timeChanged(false);
    });
    $<HTMLInputElement>('time-slider').addEventListener('change', () => {
      this.timeChanged(false);
    });
    $<HTMLInputElement>('time').addEventListener('change', (e) => {
      const m = /^(\d{1,2}):(\d{2})/.exec((e.target as HTMLInputElement).value);
      if (m) {
        this.minute = Number(m[1]) * 60 + Number(m[2]);
        this.timeChanged(false);
      }
    });
    $<HTMLInputElement>('penalty').addEventListener('input', (e) => {
      this.penalty = PENALTIES[Number((e.target as HTMLInputElement).value)] ?? DEFAULT_PENALTY;
      this.renderPenaltyText();
      this.schedulePlan(true);
      this.syncUrl();
    });
    $<HTMLSelectElement>('speed').addEventListener('change', (e) => {
      this.speed = Number((e.target as HTMLSelectElement).value);
      this.schedulePlan(true);
      this.syncUrl();
    });
    $('play').addEventListener('click', () => {
      this.togglePlay();
    });
    $('zoom-in').addEventListener('click', () => {
      this.map.zoomBy(1.5);
    });
    $('zoom-out').addEventListener('click', () => {
      this.map.zoomBy(1 / 1.5);
    });
    $('zoom-fit').addEventListener('click', () => {
      this.map.fitRoutes();
    });
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
      btn.addEventListener('click', () => {
        btn.closest('dialog')?.close();
      });
    }
    $('about-open').addEventListener('click', () => {
      $<HTMLDialogElement>('about').showModal();
    });
    $('import-open').addEventListener('click', () => {
      this.openImport();
    });
    this.bindImport();
    window.addEventListener('hashchange', () => {
      if (location.hash === this.lastHash) return;
      const st = parseState(location.hash, this.area.id);
      if (st.a) this.a = st.a;
      if (st.b) this.b = st.b;
      if (st.date) this.date = st.date;
      if (st.minute !== undefined) this.minute = st.minute;
      if (st.penalty !== undefined) this.penalty = st.penalty;
      this.map.setMarkers({ start: this.a, end: this.b });
      this.timeChanged(true);
    });
  }

  private togglePlay(): void {
    this.playing = !this.playing;
    const btn = $('play');
    btn.setAttribute('aria-pressed', String(this.playing));
    btn.textContent = this.playing ? '❚❚' : '▶';
    btn.setAttribute('aria-label', this.playing ? 'Pause' : 'Play the day');
    if (!this.playing) {
      this.timeChanged(false);
      return;
    }
    const { day } = this.sunDayNow();
    const tz = this.area.timeZone;
    const minuteOf = (t: number | undefined, fb: number): number => {
      if (t === undefined) return fb;
      const w = wallTime(t, tz);
      return w.hour * 60 + w.minute;
    };
    const rise = Math.floor(minuteOf(day.sunrise, 0) / 5) * 5;
    const set = Math.ceil(minuteOf(day.sunset, 1435) / 5) * 5;
    if (this.minute >= set || this.minute < rise) this.minute = rise;
    let last = 0;
    const tick = (now: number): void => {
      if (!this.playing) return;
      if (now - last > 90) {
        last = now;
        this.minute += 5;
        if (this.minute > set) {
          this.togglePlay();
          return;
        }
        this.timeChanged(false);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private lastHash = '';

  private syncUrl(): void {
    if (this.area.id === 'custom') return;
    const hash = formatState({
      area: this.area.id,
      ...(this.a ? { a: this.a } : {}),
      ...(this.b ? { b: this.b } : {}),
      date: this.date,
      minute: this.minute,
      penalty: this.penalty,
      speed: this.speed,
    });
    if (hash === location.hash) return;
    this.lastHash = hash;
    try {
      history.replaceState(null, '', hash);
    } catch {
      // Some sandboxed frames refuse history changes; the link just won't update.
    }
  }

  // --- Your own area ------------------------------------------------------------

  private openImport(): void {
    const tz = $<HTMLInputElement>('import-tz');
    if (!tz.value) tz.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const list = $('tz-list');
    if (list.childElementCount === 0) {
      const zones =
        (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.(
          'timeZone',
        ) ?? [];
      for (const z of zones) list.append(new Option(z));
    }
    $('download-block').hidden = !CAN_DOWNLOAD;
    this.updateQuery();
    $<HTMLDialogElement>('import').showModal();
  }

  private updateQuery(): void {
    const lat = Number($<HTMLInputElement>('dl-lat').value) || 30.0444;
    const lon = Number($<HTMLInputElement>('dl-lon').value) || 31.2357;
    const r = Number($<HTMLInputElement>('dl-radius').value) || 600;
    const box = boxAround(lat, lon, r);
    $('query-text').textContent = overpassQuery(box[1], box[0], box[3], box[2]);
  }

  private bindImport(): void {
    const status = $('import-status');
    const say = (text: string, error = false): void => {
      status.textContent = text;
      status.classList.toggle('error', error);
    };
    const opts = (): { name: string; timeZone: string } => {
      const timeZone = $<HTMLInputElement>('import-tz').value.trim() || 'UTC';
      try {
        new Intl.DateTimeFormat('en', { timeZone });
      } catch {
        throw new Error(`"${timeZone}" is not a time zone name, such as Africa/Cairo.`);
      }
      return { name: $<HTMLInputElement>('import-name').value.trim() || 'My area', timeZone };
    };
    const open = (area: AreaData): void => {
      this.custom = area;
      this.useArea(area);
      say('');
      $<HTMLDialogElement>('import').close();
    };
    for (const id of ['dl-lat', 'dl-lon', 'dl-radius']) {
      $(id).addEventListener('input', () => {
        this.updateQuery();
      });
    }
    $('copy-query').addEventListener('click', () => {
      void navigator.clipboard.writeText($('query-text').textContent).then(
        () => {
          say('Query copied.');
        },
        () => {
          say('Copying is blocked here; select the query and copy it by hand.', true);
        },
      );
    });
    $<HTMLInputElement>('import-file').addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      say(`Reading ${file.name}…`);
      void (async () => {
        try {
          open(await areaFromFile(file, opts()));
        } catch (err) {
          say(err instanceof Error ? err.message : String(err), true);
        }
      })();
    });
    $('dl-go').addEventListener('click', () => {
      say('Downloading from OpenStreetMap… this can take a minute.');
      void (async () => {
        try {
          const lat = Number($<HTMLInputElement>('dl-lat').value);
          const lon = Number($<HTMLInputElement>('dl-lon').value);
          const r = Number($<HTMLInputElement>('dl-radius').value);
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85)
            throw new Error('Check the latitude and longitude.');
          open(await areaFromOverpass(lat, lon, r, opts()));
        } catch (err) {
          say(err instanceof Error ? err.message : String(err), true);
        }
      })();
    });
  }
}

function seg(len: number, total: number, color: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.style.width = `${(Math.max(0, len) / Math.max(1, total)) * 100}%`;
  s.style.background = color;
  return s;
}

function centre(area: AreaData, f: number): Point {
  const [x0, y0, x1, y1] = area.bounds;
  return { x: (x0 + x1) / 2 + (x1 - x0) * f, y: (y0 + y1) / 2 };
}

function clockOf(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

function nearestIndex(p: number): number {
  let best = 0;
  PENALTIES.forEach((v, i) => {
    if (Math.abs(v - p) < Math.abs((PENALTIES[best] as number) - p)) best = i;
  });
  return best;
}

function formatNumber(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
