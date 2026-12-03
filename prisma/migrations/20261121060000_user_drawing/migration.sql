-- Chart drawings saved per member (private: always read and written through the owner's userId).
CREATE TABLE "UserDrawing" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "dataJson" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserDrawing_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserDrawing_userId_clientId_key" ON "UserDrawing"("userId", "clientId");
CREATE INDEX "UserDrawing_userId_symbol_idx" ON "UserDrawing"("userId", "symbol");

ALTER TABLE "UserDrawing" ADD CONSTRAINT "UserDrawing_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
