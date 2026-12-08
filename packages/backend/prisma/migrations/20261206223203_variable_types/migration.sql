-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BotVariable" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "flowId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "scope" TEXT NOT NULL DEFAULT 'flow',
    "type" TEXT NOT NULL DEFAULT 'text',
    CONSTRAINT "BotVariable_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "BotFlow" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_BotVariable" ("flowId", "id", "name", "scope", "value") SELECT "flowId", "id", "name", "scope", "value" FROM "BotVariable";
DROP TABLE "BotVariable";
ALTER TABLE "new_BotVariable" RENAME TO "BotVariable";
CREATE UNIQUE INDEX "BotVariable_flowId_name_scope_key" ON "BotVariable"("flowId", "name", "scope");
CREATE TABLE "new_GlobalVariable" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "virtualServerId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT 'text',
    "description" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "GlobalVariable_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_GlobalVariable" ("description", "id", "name", "serverConfigId", "updatedAt", "value", "virtualServerId") SELECT "description", "id", "name", "serverConfigId", "updatedAt", "value", "virtualServerId" FROM "GlobalVariable";
DROP TABLE "GlobalVariable";
ALTER TABLE "new_GlobalVariable" RENAME TO "GlobalVariable";
CREATE UNIQUE INDEX "GlobalVariable_serverConfigId_virtualServerId_name_key" ON "GlobalVariable"("serverConfigId", "virtualServerId", "name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
