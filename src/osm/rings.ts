/**
 * Assemble closed rings from the member ways of a multipolygon relation, the
 * way every OSM renderer has to: join ways end to end, reversing where needed.
 */

/** Join node-id chains into closed rings. Chains that cannot be closed are dropped. */
export function assembleRings(chains: readonly (readonly number[])[]): number[][] {
  const pending = chains.filter((c) => c.length >= 2).map((c) => [...c]);
  const rings: number[][] = [];
  while (pending.length > 0) {
    const ring = pending.pop() as number[];
    let grew = true;
    while (ring[0] !== ring[ring.length - 1] && grew) {
      grew = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < pending.length; i++) {
        const c = pending[i] as number[];
        if (c[0] === end) {
          ring.push(...c.slice(1));
        } else if (c[c.length - 1] === end) {
          ring.push(...c.slice(0, -1).reverse());
        } else continue;
        pending.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (ring.length >= 4 && ring[0] === ring[ring.length - 1]) rings.push(ring);
  }
  return rings;
}
