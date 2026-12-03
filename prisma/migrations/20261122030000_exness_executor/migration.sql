-- Auto trade through the Exness API: each order keeps the plan and progress of its positions, and a link points at its trading account.
ALTER TABLE "AutoTradeOrder" ADD COLUMN "brokerJson" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "ExnessTradeLink" ADD COLUMN "tradingAccountId" TEXT;
CREATE UNIQUE INDEX "ExnessTradeLink_tradingAccountId_key" ON "ExnessTradeLink"("tradingAccountId");
