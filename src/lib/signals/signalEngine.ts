import { z } from 'zod';
import { INTELLIGENCE_TIMEFRAMES, type IntelligenceTimeframe } from '@/lib/market/intelligence';

export const StrictSignalOutputSchema = z
  .object({
    symbol: z.literal('XAUUSD'),
    decision: z.enum(['BUY', 'SELL', 'WAIT']),
    timeframe: z.enum(INTELLIGENCE_TIMEFRAMES),
    entry: z.number().positive().nullable(),
    stop_loss: z.number().positive().nullable(),
    take_profit: z.number().positive().nullable(),
    confidence: z.number().int().min(0).max(100),
    edge_score: z.number().int().min(0).max(100),
    strategy: z.string().min(1),
    reasons: z.array(z.string().min(1)).min(1),
    timestamp: z.number().int().positive(),
    data_source: z.string().min(1),
  })
  .superRefine((val, ctx) => {
    if (val.decision === 'WAIT') {
      if (val.entry !== null || val.stop_loss !== null || val.take_profit !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'WAIT signals must have null entry, stop_loss, and take_profit.',
        });
      }
      return;
    }

    if (val.entry === null || val.stop_loss === null || val.take_profit === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Actionable BUY/SELL signals require non-null entry, stop_loss, and take_profit.',
      });
      return;
    }

    if (val.decision === 'BUY' && !(val.stop_loss < val.entry && val.entry < val.take_profit)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'BUY signal geometry invalid: stop_loss < entry < take_profit required.',
      });
    }

    if (val.decision === 'SELL' && !(val.take_profit < val.entry && val.entry < val.stop_loss)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'SELL signal geometry invalid: take_profit < entry < stop_loss required.',
      });
    }
  });

export type StrictSignalOutput = z.infer<typeof StrictSignalOutputSchema>;

export function buildStrictSignal(params: {
  decision: 'BUY' | 'SELL' | 'WAIT';
  timeframe: IntelligenceTimeframe;
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  confidence: number;
  edgeScore: number;
  strategy: string;
  reasons: string[];
  timestamp: number;
  dataSource: string;
  isStaleOrInvalid?: boolean;
  sourceDisagreed?: boolean;
}): StrictSignalOutput {
  const forceWait = Boolean(params.isStaleOrInvalid || params.sourceDisagreed);
  const reasons = [...params.reasons];

  if (params.isStaleOrInvalid) {
    reasons.unshift('Market data is stale or incomplete; WAIT enforced.');
  }
  if (params.sourceDisagreed) {
    reasons.unshift('Market data source disagreement exceeded threshold; WAIT enforced.');
  }

  const decision = forceWait ? 'WAIT' : params.decision;
  const candidate: StrictSignalOutput = {
    symbol: 'XAUUSD',
    decision,
    timeframe: params.timeframe,
    entry: decision === 'WAIT' ? null : params.entry,
    stop_loss: decision === 'WAIT' ? null : params.stopLoss,
    take_profit: decision === 'WAIT' ? null : params.takeProfit,
    confidence: Math.max(0, Math.min(100, Math.round(forceWait ? 0 : params.confidence))),
    edge_score: Math.max(0, Math.min(100, Math.round(params.edgeScore))),
    strategy: params.strategy,
    reasons: reasons.length > 0 ? reasons : ['No qualifying setup; WAIT.'],
    timestamp: params.timestamp,
    data_source: params.dataSource,
  };

  return StrictSignalOutputSchema.parse(candidate);
}
