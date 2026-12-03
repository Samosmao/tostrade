-- Strategies the scanner runs per market, chosen by the super admin. Empty means every strategy, four in agreement (as before).
ALTER TABLE "SystemSetting" ADD COLUMN "symbolStrategiesJson" TEXT NOT NULL DEFAULT '{}';
