/** A binary min-heap of (item, priority) pairs, with lazy deletion left to the caller. */
export class MinHeap {
  private items: number[] = [];
  private prios: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, prio: number): void {
    const items = this.items;
    const prios = this.prios;
    let i = items.length;
    items.push(item);
    prios.push(prio);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((prios[p] as number) <= prio) break;
      items[i] = items[p] as number;
      prios[i] = prios[p] as number;
      i = p;
    }
    items[i] = item;
    prios[i] = prio;
  }

  /** Remove and return the item with the smallest priority. Throws if empty. */
  pop(): number {
    const items = this.items;
    const prios = this.prios;
    if (items.length === 0) throw new Error('Heap is empty');
    const top = items[0] as number;
    const lastItem = items.pop() as number;
    const lastPrio = prios.pop() as number;
    const n = items.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && (prios[r] as number) < (prios[l] as number) ? r : l;
        if ((prios[c] as number) >= lastPrio) break;
        items[i] = items[c] as number;
        prios[i] = prios[c] as number;
        i = c;
      }
      items[i] = lastItem;
      prios[i] = lastPrio;
    }
    return top;
  }
}
