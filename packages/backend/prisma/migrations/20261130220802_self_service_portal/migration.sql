-- CreateTable
CREATE TABLE "PortalSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "sid" INTEGER NOT NULL,
    "settings" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PortalSettings_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PortalUser" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverConfigId" INTEGER NOT NULL,
    "sid" INTEGER NOT NULL,
    "uid" TEXT NOT NULL,
    "cldbid" INTEGER NOT NULL,
    "nickname" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PortalUser_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PortalRefreshToken" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tokenHash" TEXT NOT NULL,
    "portalUserId" INTEGER NOT NULL,
    "family" TEXT NOT NULL,
    "replacedBy" TEXT,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PortalRefreshToken_portalUserId_fkey" FOREIGN KEY ("portalUserId") REFERENCES "PortalUser" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalSettings_serverConfigId_sid_key" ON "PortalSettings"("serverConfigId", "sid");

-- CreateIndex
CREATE UNIQUE INDEX "PortalUser_serverConfigId_sid_uid_key" ON "PortalUser"("serverConfigId", "sid", "uid");

-- CreateIndex
CREATE UNIQUE INDEX "PortalRefreshToken_tokenHash_key" ON "PortalRefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PortalRefreshToken_portalUserId_idx" ON "PortalRefreshToken"("portalUserId");
