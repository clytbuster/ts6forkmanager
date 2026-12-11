-- CreateTable
CREATE TABLE "FlowApproval" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "flowId" INTEGER NOT NULL,
    "executionId" INTEGER NOT NULL,
    "nodeId" TEXT NOT NULL,
    "flowName" TEXT NOT NULL,
    "triggeredBy" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "approverRoles" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "decidedAt" DATETIME,
    "decidedBy" TEXT,
    CONSTRAINT "FlowApproval_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "BotFlow" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FlowApproval_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "BotExecution" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "FlowApproval_executionId_key" ON "FlowApproval"("executionId");

-- CreateIndex
CREATE INDEX "FlowApproval_status_expiresAt_idx" ON "FlowApproval"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "FlowApproval_flowId_idx" ON "FlowApproval"("flowId");
