-- Second desk symbol (BTC/USD): auto trade settings and orders become symbol-aware.
-- Existing rows are gold, which is what the defaults record.
ALTER TABLE "AutoTradeSetting" ADD COLUMN "symbols" TEXT NOT NULL DEFAULT 'XAU/USD';
ALTER TABLE "AutoTradeSetting" ADD COLUMN "btcFixedLot" DOUBLE PRECISION NOT NULL DEFAULT 0.01;
ALTER TABLE "AutoTradeSetting" ADD COLUMN "btcMaxSpread" DOUBLE PRECISION NOT NULL DEFAULT 40;
ALTER TABLE "AutoTradeOrder" ADD COLUMN "symbol" TEXT NOT NULL DEFAULT 'XAU/USD';

CREATE INDEX "AiSignal_symbol_timeframe_createdAt_idx" ON "AiSignal"("symbol", "timeframe", "createdAt");
