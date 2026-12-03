-- AI panel: several models vote on each signal
CREATE TABLE "AiPanelMember" (
    "slot" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "encryptedKey" TEXT NOT NULL DEFAULT '',
    "lastFour" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastTestStatus" TEXT NOT NULL DEFAULT 'UNTESTED',
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiPanelMember_pkey" PRIMARY KEY ("slot")
);
