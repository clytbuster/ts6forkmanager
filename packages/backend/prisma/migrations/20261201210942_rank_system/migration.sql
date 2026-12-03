-- CreateTable
CREATE TABLE "RankSystem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "sid" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "settings" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RankSystem_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RankMember" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "sid" INTEGER NOT NULL,
    "cldbid" INTEGER NOT NULL,
    "uid" TEXT,
    "nickname" TEXT NOT NULL DEFAULT '',
    "seconds" REAL NOT NULL DEFAULT 0,
    "activeSeconds" REAL NOT NULL DEFAULT 0,
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" DATETIME,
    "lastActiveAt" DATETIME,
    "decayedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RankMember_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RankAdjustment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "sid" INTEGER NOT NULL,
    "cldbid" INTEGER NOT NULL,
    "deltaSeconds" REAL NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "userId" INTEGER,
    "username" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RankAdjustment_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "RankSystem_serverConfigId_sid_key" ON "RankSystem"("serverConfigId", "sid");

-- CreateIndex
CREATE INDEX "RankMember_serverConfigId_sid_seconds_idx" ON "RankMember"("serverConfigId", "sid", "seconds");

-- CreateIndex
CREATE UNIQUE INDEX "RankMember_serverConfigId_sid_cldbid_key" ON "RankMember"("serverConfigId", "sid", "cldbid");

-- CreateIndex
CREATE INDEX "RankAdjustment_serverConfigId_sid_cldbid_idx" ON "RankAdjustment"("serverConfigId", "sid", "cldbid");
