-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BotFlow" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "flowData" TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[]}',
    "serverConfigId" INTEGER NOT NULL,
    "virtualServerId" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "kind" TEXT NOT NULL DEFAULT 'flow',
    "version" INTEGER NOT NULL DEFAULT 1,
    "approvedAt" DATETIME,
    "approvedBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "querySecretCalls" INTEGER NOT NULL DEFAULT 0,
    "querySecretLastAt" DATETIME,
    CONSTRAINT "BotFlow_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_BotFlow" ("approvedAt", "approvedBy", "createdAt", "description", "enabled", "flowData", "id", "name", "querySecretCalls", "querySecretLastAt", "serverConfigId", "updatedAt", "virtualServerId") SELECT "approvedAt", "approvedBy", "createdAt", "description", "enabled", "flowData", "id", "name", "querySecretCalls", "querySecretLastAt", "serverConfigId", "updatedAt", "virtualServerId" FROM "BotFlow";
DROP TABLE "BotFlow";
ALTER TABLE "new_BotFlow" RENAME TO "BotFlow";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
