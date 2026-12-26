/** The areas bundled with the app. Each loads on demand. */
import type { AreaData } from '../area/types.ts';

export interface BundledArea {
  readonly id: string;
  readonly name: string;
  readonly load: () => Promise<AreaData>;
}

export const BUNDLED: readonly BundledArea[] = [
  {
    id: 'helsinki',
    name: 'Central Helsinki',
    load: async () => (await import('./helsinki.json')).default as unknown as AreaData,
  },
];
