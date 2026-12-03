-- Khmer translations of news titles, kept so each title is translated once.
CREATE TABLE "NewsTranslation" (
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "km" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NewsTranslation_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "NewsTranslation_createdAt_idx" ON "NewsTranslation"("createdAt");
