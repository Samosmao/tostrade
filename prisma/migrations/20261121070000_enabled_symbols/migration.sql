-- Markets the super admin has switched on (comma list). Both are on by default, as before.
ALTER TABLE "SystemSetting" ADD COLUMN "enabledSymbols" TEXT NOT NULL DEFAULT 'XAU/USD,BTC/USD';
