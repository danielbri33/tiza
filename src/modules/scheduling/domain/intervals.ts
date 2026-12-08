/** Intervalo de tiempo semiabierto [startsAt, endsAt), como tstzrange en Postgres. */
export type Interval = { startsAt: Date; endsAt: Date };

const t = (d: Date) => d.getTime();

/** Une intervalos que se solapan o se tocan. Devuelve una lista ordenada. */
export function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = [...intervals]
    .filter((i) => t(i.endsAt) > t(i.startsAt))
    .sort((a, b) => t(a.startsAt) - t(b.startsAt));
  const out: Interval[] = [];
  for (const current of sorted) {
    const last = out.at(-1);
    if (last && t(current.startsAt) <= t(last.endsAt)) {
      if (t(current.endsAt) > t(last.endsAt)) last.endsAt = current.endsAt;
    } else {
      out.push({ startsAt: current.startsAt, endsAt: current.endsAt });
    }
  }
  return out;
}

/** Resta `remove` a `base`: lo que queda de base sin tocar ningún intervalo de remove. */
export function subtractIntervals(
  base: readonly Interval[],
  remove: readonly Interval[],
): Interval[] {
  const holes = mergeIntervals(remove);
  const out: Interval[] = [];
  for (const window of mergeIntervals(base)) {
    let cursor = t(window.startsAt);
    const end = t(window.endsAt);
    for (const hole of holes) {
      if (t(hole.endsAt) <= cursor || t(hole.startsAt) >= end) continue;
      if (t(hole.startsAt) > cursor) {
        out.push({ startsAt: new Date(cursor), endsAt: hole.startsAt });
      }
      cursor = Math.max(cursor, t(hole.endsAt));
    }
    if (cursor < end) out.push({ startsAt: new Date(cursor), endsAt: new Date(end) });
  }
  return out;
}

/** ¿Se solapan? (tocarse en un borde no cuenta, igual que tstzrange &&) */
export function overlaps(a: Interval, b: Interval): boolean {
  return t(a.startsAt) < t(b.endsAt) && t(b.startsAt) < t(a.endsAt);
}
