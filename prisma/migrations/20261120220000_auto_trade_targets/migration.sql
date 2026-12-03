-- Auto trade: optional fixed target and stop (price distance)
ALTER TABLE "AutoTradeSetting" ADD COLUMN "targetMode" TEXT NOT NULL DEFAULT 'SIGNAL';
ALTER TABLE "AutoTradeSetting" ADD COLUMN "fixedTp" DOUBLE PRECISION NOT NULL DEFAULT 15;
ALTER TABLE "AutoTradeSetting" ADD COLUMN "fixedSl" DOUBLE PRECISION NOT NULL DEFAULT 15;
