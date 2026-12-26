/// <reference lib="webworker" />
/**
 * Route planning off the main thread. Messages are answered in order; a newer
 * profile request cancels an older one between points.
 */
import type { AreaData } from './area/types.ts';
import { type PlanQuery, type RoutePair, Session } from './engine/session.ts';

export type WorkerRequest =
  | { readonly type: 'init'; readonly area: AreaData }
  | { readonly type: 'plan'; readonly id: number; readonly query: PlanQuery }
  | {
      readonly type: 'profile';
      readonly id: number;
      readonly query: PlanQuery;
      readonly pair: RoutePair;
      readonly times: readonly number[];
    };

export type WorkerResponse =
  | { readonly type: 'ready' }
  | { readonly type: 'plan'; readonly id: number; readonly pair: RoutePair | undefined; readonly ms: number }
  | {
      readonly type: 'profile';
      readonly id: number;
      readonly index: number;
      readonly point: import('./engine/session.ts').ProfilePoint;
    }
  | { readonly type: 'error'; readonly id: number; readonly message: string };

declare const self: DedicatedWorkerGlobalScope;

let session: Session | undefined;
let latestProfile = 0;

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      session = new Session(msg.area);
      post({ type: 'ready' });
    } else if (msg.type === 'plan') {
      const s = need();
      const t0 = performance.now();
      const pair = s.plan(msg.query);
      post({ type: 'plan', id: msg.id, pair, ms: performance.now() - t0 });
    } else {
      latestProfile = msg.id;
      void runProfile(msg.id, msg.query, msg.pair, msg.times);
    }
  } catch (err) {
    post({
      type: 'error',
      id: 'id' in msg ? msg.id : 0,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};

async function runProfile(
  id: number,
  query: PlanQuery,
  pair: RoutePair,
  times: readonly number[],
): Promise<void> {
  const s = need();
  for (let i = 0; i < times.length; i++) {
    if (id !== latestProfile) return;
    post({ type: 'profile', id, index: i, point: s.profilePoint(query, pair, times[i] as number) });
    // Let newer messages in between points.
    await new Promise((r) => setTimeout(r, 0));
  }
}

function need(): Session {
  if (!session) throw new Error('Worker used before init');
  return session;
}

function post(m: WorkerResponse): void {
  self.postMessage(m);
}
