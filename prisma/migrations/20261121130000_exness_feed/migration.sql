-- Exness Trader API as a price feed (read-only key, secret stored AES-256-GCM encrypted).
CREATE TABLE "ExnessFeedConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "apiKey" TEXT NOT NULL DEFAULT '',
    "encryptedSecret" TEXT NOT NULL DEFAULT '',
    "accountId" TEXT NOT NULL DEFAULT '',
    "gatewayHost" TEXT NOT NULL DEFAULT 'https://api.exness.com',
    "goldInstrument" TEXT NOT NULL DEFAULT '',
    "btcInstrument" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "lastTestStatus" TEXT NOT NULL DEFAULT 'UNTESTED',
    "lastTestDetail" TEXT NOT NULL DEFAULT '',
    "lastTestedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExnessFeedConfig_pkey" PRIMARY KEY ("id")
);

-- Which feed priced a signal. Existing signals were all priced on the Binance contract.
ALTER TABLE "AiSignal" ADD COLUMN "feed" TEXT NOT NULL DEFAULT 'binance';
