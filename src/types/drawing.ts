import { z } from 'zod';
import { TIMEFRAMES, Timeframe, TimeframeSchema } from './market';

export const DRAWING_TOOL_TYPES = [
  'CROSSHAIR',
  'TRENDLINE',
  'HORIZONTAL_LINE',
  'VERTICAL_LINE',
  'RAY',
  'RECTANGLE',
  'SR_ZONE',
  'FIBONACCI',
  'TEXT',
  'ARROW',
  'PRICE_RANGE',
  'LONG_POSITION',
  'SHORT_POSITION',
] as const;

export type DrawingToolType = (typeof DRAWING_TOOL_TYPES)[number];

export type NonPointerDrawingTool = Exclude<DrawingToolType, 'CROSSHAIR'>;

export const DrawingAnchorSchema = z.object({
  /** UTC Unix timestamp in seconds */
  time: z.number().finite(),
  /** Price coordinate in XAU/USD */
  price: z.number().positive().finite(),
});

export type DrawingAnchor = z.infer<typeof DrawingAnchorSchema>;

export const DrawingStyleSchema = z.object({
  color: z.string().min(3).max(32),
  fillColor: z.string().optional(),
  lineWidth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  lineStyle: z.enum(['solid', 'dashed', 'dotted']),
  opacity: z.number().min(0.05).max(1).default(0.2),
  fontSize: z.number().min(10).max(28).default(12),
});

export type DrawingStyle = z.infer<typeof DrawingStyleSchema>;

export const ChartDrawingSchema = z.object({
  id: z.string().min(1),
  symbol: z.string().regex(/^[A-Z]{3}\/[A-Z]{3}$/),
  type: z.enum([
    'TRENDLINE',
    'HORIZONTAL_LINE',
    'VERTICAL_LINE',
    'RAY',
    'RECTANGLE',
    'SR_ZONE',
    'FIBONACCI',
    'TEXT',
    'ARROW',
    'PRICE_RANGE',
    'LONG_POSITION',
    'SHORT_POSITION',
  ]),
  /** Timeframes where this drawing is visible ('ALL' or array of specific timeframes) */
  timeframeScope: z.union([z.literal('ALL'), z.array(TimeframeSchema)]),
  createdOnTimeframe: TimeframeSchema,
  /**
   * Anchor coordinates:
   * - HORIZONTAL_LINE / VERTICAL_LINE / TEXT: 1 anchor [p1]
   * - TRENDLINE / RAY / RECTANGLE / SR_ZONE / FIBONACCI / ARROW / PRICE_RANGE: 2 anchors [p1, p2]
   * - LONG_POSITION / SHORT_POSITION: 3 anchors [entryAnchor, stopLossAnchor, takeProfitAnchor]
   */
  points: z.array(DrawingAnchorSchema).min(1).max(4),
  style: DrawingStyleSchema,
  label: z.string().max(200).optional(),
  locked: z.boolean().default(false),
  hidden: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type ChartDrawing = z.infer<typeof ChartDrawingSchema>;

export type MultiChartMode = 'SINGLE' | 'SPLIT_2' | 'GRID_4';

export const SingleChartPaneConfigSchema = z.object({
  paneId: z.string(),
  timeframe: TimeframeSchema,
  chartType: z.enum(['candlestick', 'line', 'area', 'bars']),
  showIndicators: z.boolean(),
  showSignals: z.boolean(),
  showDrawings: z.boolean(),
  enabledIndicators: z.array(z.string()),
});

export type SingleChartPaneConfig = z.infer<typeof SingleChartPaneConfigSchema>;

export const SavedChartLayoutSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  mode: z.enum(['SINGLE', 'SPLIT_2', 'GRID_4']),
  syncCrosshair: z.boolean().default(true),
  syncTimeScale: z.boolean().default(false),
  panes: z.array(SingleChartPaneConfigSchema).min(1).max(4),
  drawings: z.array(ChartDrawingSchema),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type SavedChartLayout = z.infer<typeof SavedChartLayoutSchema>;
