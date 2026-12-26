/** Colours of the map, kept in one place so the legend and the canvas agree. */
export const PALETTE = {
  ground: '#f4efe6',
  park: '#d5e6c3',
  water: '#bcd7ea',
  coast: '#8fb4cf',
  street: '#ffffff',
  streetCasing: '#d8cfc1',
  footway: '#c9b9a3',
  shadow: 'rgb(52, 62, 150)',
  shadowAlpha: 0.36,
  buildingLow: [235, 228, 217] as const,
  buildingHigh: [160, 146, 132] as const,
  buildingEdge: 'rgba(70, 58, 48, 0.55)',
  estimatedHatch: 'rgba(70, 58, 48, 0.2)',
  routeShade: '#257de0',
  routeSun: '#f47230',
  routeCasing: '#ffffff',
  shortest: '#3a3744',
  start: '#1b64be',
  end: '#b2361f',
  hover: '#d6451b',
} as const;

/** Fill colour for a building of a given height. */
export function buildingFill(height: number): string {
  const t = Math.max(0, Math.min(1, height / 50));
  const [r0, g0, b0] = PALETTE.buildingLow;
  const [r1, g1, b1] = PALETTE.buildingHigh;
  const mix = (a: number, b: number): number => Math.round(a + (b - a) * t);
  return `rgb(${mix(r0, r1)}, ${mix(g0, g1)}, ${mix(b0, b1)})`;
}

/** Day-profile chart series: default categorical slots 1 and 3 (validated), plus grey context. */
export const CHART = {
  shadeRoute: '#257de0',
  best: '#00b894',
  shortest: '#6b6875',
  grid: '#e6e1d8',
  axis: '#666666',
  text: '#191919',
} as const;
