-- Auto trade (MT5 demo)
CREATE TABLE "AutoTradeSetting" (
    "accountId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'OFF',
    "timeframe" TEXT NOT NULL DEFAULT 'M15',
    "sizingMode" TEXT NOT NULL DEFAULT 'FIXED',
    "fixedLot" DOUBLE PRECISION NOT NULL DEFAULT 0.01,
    "riskPct" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "maxSpread" DOUBLE PRECISION NOT NULL DEFAULT 0.6,
    "closeAllRequested" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3),
    "lastStatusJson" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AutoTradeSetting_pkey" PRIMARY KEY ("accountId")
);
CREATE TABLE "AutoTradeOrder" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "signalId" TEXT NOT NULL,
    "timeframe" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "slDistance" DOUBLE PRECISION NOT NULL,
    "tp1Distance" DOUBLE PRECISION NOT NULL,
    "tp2Distance" DOUBLE PRECISION NOT NULL,
    "lotsA" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lotsB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "note" TEXT NOT NULL DEFAULT '',
    "fillPrice" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AutoTradeOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AutoTradeOrder_accountId_signalId_key" ON "AutoTradeOrder"("accountId", "signalId");
CREATE INDEX "AutoTradeOrder_accountId_status_idx" ON "AutoTradeOrder"("accountId", "status");
