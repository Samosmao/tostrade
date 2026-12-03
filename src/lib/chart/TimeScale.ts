export function lowerBound<T>(items: readonly T[], value: number, key: (item: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(items[mid]!) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function timeScale(bars: readonly { time: number }[], interval: number) {
  const first = bars[0]?.time ?? 0;
  const last = bars[bars.length - 1]?.time ?? first;
  return {
    index(time: number) {
      if (!bars.length || time <= first) return (time - first) / interval;
      if (time >= last) return bars.length - 1 + (time - last) / interval;
      const hi = lowerBound(bars, time, (bar) => bar.time);
      const a = bars[hi - 1]!.time;
      return hi - 1 + (time - a) / (bars[hi]!.time - a);
    },
    time(index: number) {
      if (!bars.length || index <= 0) return first + index * interval;
      if (index >= bars.length - 1) return last + (index - bars.length + 1) * interval;
      const lo = Math.floor(index);
      const a = bars[lo]!.time;
      return a + (index - lo) * (bars[lo + 1]!.time - a);
    },
  };
}
