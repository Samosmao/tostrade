import type { ChartDrawing } from '@/types/drawing';
import type { Timeframe } from '@/types/market';

// The existing IndexedDB repository owns writes. UTC seconds and price are
// renderer-independent, so existing layouts and records need no migration.
export function drawingsForPane(drawings: ChartDrawing[], timeframe: Timeframe, symbol = 'XAU/USD') {
  return drawings.filter((drawing) =>
    drawing.symbol === symbol && (drawing.timeframeScope === 'ALL' || drawing.timeframeScope.includes(timeframe))
  );
}
