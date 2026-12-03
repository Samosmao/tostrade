-- Regime (trending / ranging) and cautions recorded with each signal. Older signals keep NULL and an empty list.
ALTER TABLE "AiSignal" ADD COLUMN "regime" TEXT;
ALTER TABLE "AiSignal" ADD COLUMN "adx" DOUBLE PRECISION;
ALTER TABLE "AiSignal" ADD COLUMN "cautionsJson" TEXT NOT NULL DEFAULT '[]';
