-- Auto trade is granted per member by the super admin: NONE, DEMO, or LIVE (demo and real), with a lot cap and a daily loss limit.
ALTER TABLE "User" ADD COLUMN "autoTradeAccess" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "User" ADD COLUMN "autoTradeMaxLot" DOUBLE PRECISION NOT NULL DEFAULT 0.05;
ALTER TABLE "User" ADD COLUMN "autoTradeDailyLossPct" DOUBLE PRECISION NOT NULL DEFAULT 3;
-- Admins could already auto trade a demo account with lots up to 5: keep exactly that for them. Everyone else starts at NONE.
UPDATE "User" SET "autoTradeAccess" = 'DEMO', "autoTradeMaxLot" = 5 WHERE "role" IN ('SUPER_ADMIN', 'ADMIN');
ALTER TABLE "AutoTradeSetting" ADD COLUMN "riskAcceptedAt" TIMESTAMP(3);
ALTER TABLE "AutoTradeSetting" ADD COLUMN "dayKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AutoTradeSetting" ADD COLUMN "dayStartEquity" DOUBLE PRECISION;
