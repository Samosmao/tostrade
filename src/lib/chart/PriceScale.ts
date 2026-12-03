export function priceScale(low: number, high: number, top: number, bottom: number, padding = 0.08, digits = 2) {
  const extent = Math.max(high - low, Math.abs(high) * 0.00002, 10 ** -digits);
  const pad = extent * padding + (extent - (high - low)) / 2;
  const min = low - pad;
  const max = high + pad;
  const range = max - min;
  const raw = range / Math.max(2, (bottom - top) / 56);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((n) => n * power >= raw) ?? 10) * power;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step); i * step <= max; i++) ticks.push(i * step);
  return {
    ticks,
    y: (value: number) => top + ((max - value) / range) * (bottom - top),
    value: (y: number) => max - ((y - top) / (bottom - top)) * range,
  };
}
