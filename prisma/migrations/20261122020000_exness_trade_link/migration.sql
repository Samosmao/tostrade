-- A member's own Exness account linked by API key (secret stored AES-256-GCM encrypted). One per member.
CREATE TABLE "ExnessTradeLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "apiKey" TEXT NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "exnessAccountId" TEXT NOT NULL,
    "gatewayHost" TEXT NOT NULL DEFAULT 'https://api.exness.com',
    "accountName" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT '',
    "goldInstrument" TEXT NOT NULL DEFAULT '',
    "btcInstrument" TEXT NOT NULL DEFAULT '',
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExnessTradeLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExnessTradeLink_userId_key" ON "ExnessTradeLink"("userId");
CREATE INDEX "ExnessTradeLink_exnessAccountId_idx" ON "ExnessTradeLink"("exnessAccountId");
ALTER TABLE "ExnessTradeLink" ADD CONSTRAINT "ExnessTradeLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
