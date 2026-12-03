-- Signal desk: server-side signal records with automatic TP/SL tracking
CREATE TABLE "AiSignal" (
    "id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL DEFAULT 'XAU/USD',
    "timeframe" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "strategyName" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "entry" DOUBLE PRECISION NOT NULL,
    "stopLoss" DOUBLE PRECISION NOT NULL,
    "tp1" DOUBLE PRECISION NOT NULL,
    "tp2" DOUBLE PRECISION NOT NULL,
    "tp3" DOUBLE PRECISION,
    "quality" INTEGER NOT NULL DEFAULT 0,
    "agreeing" INTEGER NOT NULL DEFAULT 0,
    "voters" INTEGER NOT NULL DEFAULT 0,
    "votesJson" TEXT NOT NULL DEFAULT '[]',
    "strategiesFor" INTEGER NOT NULL DEFAULT 0,
    "strategiesAgainst" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'AUTO',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "tp1HitAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closePrice" DOUBLE PRECISION,
    "dataTimestamp" INTEGER NOT NULL,
    "checkedUntil" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiSignal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiSignal_createdAt_idx" ON "AiSignal"("createdAt");
CREATE INDEX "AiSignal_timeframe_createdAt_idx" ON "AiSignal"("timeframe", "createdAt");
CREATE INDEX "AiSignal_closedAt_idx" ON "AiSignal"("closedAt");
