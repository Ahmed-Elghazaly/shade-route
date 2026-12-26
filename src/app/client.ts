/**
 * Talks to the route worker, or runs the same code on the page if workers are
 * unavailable (some sandboxed frames refuse them).
 */
import type { AreaData } from '../area/types.ts';
import { type PlanQuery, type ProfilePoint, type RoutePair, Session } from '../engine/session.ts';
import type { WorkerRequest, WorkerResponse } from '../worker.ts';

export interface PlanResult {
  readonly pair: RoutePair | undefined;
  readonly ms: number;
}

export class EngineClient {
  private worker: Worker | undefined;
  private local: Session | undefined;
  private area: AreaData;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (r: PlanResult) => void; query: PlanQuery }>();
  private profileHandler: ((id: number, index: number, p: ProfilePoint) => void) | undefined;
  private localProfile = 0;
  /** Where the work runs, for the about panel and the tests. */
  mode: 'worker' | 'page' = 'page';

  constructor(area: AreaData) {
    this.area = area;
    try {
      this.worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        this.onMessage(ev.data);
      };
      this.worker.onerror = () => {
        this.fallBack();
      };
      this.post({ type: 'init', area });
      this.mode = 'worker';
    } catch {
      this.fallBack();
    }
  }

  private fallBack(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.mode = 'page';
    this.local ??= new Session(this.area);
    // Anything the worker had not answered is redone here.
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      void this.plan(p.query).then(p.resolve);
    }
  }

  private post(m: WorkerRequest): void {
    this.worker?.postMessage(m);
  }

  private onMessage(m: WorkerResponse): void {
    if (m.type === 'plan') {
      this.pending.get(m.id)?.resolve({ pair: m.pair, ms: m.ms });
      this.pending.delete(m.id);
    } else if (m.type === 'profile') {
      this.profileHandler?.(m.id, m.index, m.point);
    } else if (m.type === 'error') {
      console.error('Route worker:', m.message);
      this.pending.get(m.id)?.resolve({ pair: undefined, ms: 0 });
      this.pending.delete(m.id);
    }
  }

  setArea(area: AreaData): void {
    this.area = area;
    this.local = this.local ? new Session(area) : undefined;
    this.post({ type: 'init', area });
  }

  plan(query: PlanQuery): Promise<PlanResult> {
    if (!this.worker) {
      this.local ??= new Session(this.area);
      const t0 = performance.now();
      const pair = this.local.plan(query);
      return Promise.resolve({ pair, ms: performance.now() - t0 });
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, { resolve, query });
      this.post({ type: 'plan', id, query });
    });
  }

  /** Start a day profile; points arrive through `onPoint`. Returns the profile's id. */
  profile(
    query: PlanQuery,
    pair: RoutePair,
    times: readonly number[],
    onPoint: (id: number, index: number, p: ProfilePoint) => void,
  ): number {
    const id = this.nextId++;
    this.profileHandler = onPoint;
    if (this.worker) {
      this.post({ type: 'profile', id, query, pair, times });
      return id;
    }
    this.local ??= new Session(this.area);
    const s = this.local;
    this.localProfile = id;
    let i = 0;
    const step = (): void => {
      if (this.localProfile !== id || i >= times.length) return;
      onPoint(id, i, s.profilePoint(query, pair, times[i] as number));
      i++;
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
    return id;
  }
}
