-- CreateTable
CREATE TABLE "GlobalVariable" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "virtualServerId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "description" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "GlobalVariable_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "GlobalVariable_serverConfigId_virtualServerId_name_key" ON "GlobalVariable"("serverConfigId", "virtualServerId", "name");
