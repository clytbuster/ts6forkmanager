-- CreateTable
CREATE TABLE "BotFlowVersion" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "flowId" INTEGER NOT NULL,
    "flowData" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "source" TEXT NOT NULL,
    "restoredFrom" INTEGER,
    "note" TEXT,
    CONSTRAINT "BotFlowVersion_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "BotFlow" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BotFlowVersion_flowId_id_idx" ON "BotFlowVersion"("flowId", "id");

-- Every existing flow starts its history with its current state (#48).
INSERT INTO "BotFlowVersion" ("flowId", "flowData", "createdAt", "createdBy", "source")
SELECT "id", "flowData", "updatedAt", NULL, 'initial' FROM "BotFlow";
