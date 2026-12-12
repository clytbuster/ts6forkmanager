-- CreateTable
CREATE TABLE "AudioLoudness" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "lufs" REAL NOT NULL,
    "truePeakDb" REAL NOT NULL,
    "fileMtimeMs" REAL,
    "measuredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MusicBot" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "serverConfigId" INTEGER NOT NULL,
    "nickname" TEXT NOT NULL DEFAULT 'MusicBot',
    "serverPassword" TEXT,
    "defaultChannel" TEXT,
    "channelPassword" TEXT,
    "voicePort" INTEGER NOT NULL DEFAULT 9987,
    "volume" INTEGER NOT NULL DEFAULT 50,
    "identityData" TEXT,
    "autoStart" BOOLEAN NOT NULL DEFAULT false,
    "streamPreset" TEXT NOT NULL DEFAULT '720p',
    "sidecarPort" INTEGER NOT NULL DEFAULT 9800,
    "descriptionTemplate" TEXT,
    "avatarData" BLOB,
    "avatarMimeType" TEXT,
    "autoplayMode" TEXT NOT NULL DEFAULT 'none',
    "autoplaySongId" INTEGER,
    "autoplayRadioStationId" INTEGER,
    "idlePauseMinutes" INTEGER NOT NULL DEFAULT 0,
    "voteSkipEnabled" BOOLEAN NOT NULL DEFAULT true,
    "voteSkipPercent" INTEGER NOT NULL DEFAULT 50,
    "voteSkipMinVotes" INTEGER NOT NULL DEFAULT 1,
    "voteSkipHint" BOOLEAN NOT NULL DEFAULT false,
    "fairQueue" BOOLEAN NOT NULL DEFAULT false,
    "normalizeLoudness" BOOLEAN NOT NULL DEFAULT false,
    "loudnessTargetLufs" REAL NOT NULL DEFAULT -16,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MusicBot_serverConfigId_fkey" FOREIGN KEY ("serverConfigId") REFERENCES "TsServerConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MusicBot_autoplaySongId_fkey" FOREIGN KEY ("autoplaySongId") REFERENCES "Song" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MusicBot_autoplayRadioStationId_fkey" FOREIGN KEY ("autoplayRadioStationId") REFERENCES "RadioStation" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MusicBot" ("autoStart", "autoplayMode", "autoplayRadioStationId", "autoplaySongId", "avatarData", "avatarMimeType", "channelPassword", "createdAt", "defaultChannel", "descriptionTemplate", "fairQueue", "id", "identityData", "idlePauseMinutes", "name", "nickname", "serverConfigId", "serverPassword", "sidecarPort", "streamPreset", "updatedAt", "voicePort", "volume", "voteSkipEnabled", "voteSkipHint", "voteSkipMinVotes", "voteSkipPercent") SELECT "autoStart", "autoplayMode", "autoplayRadioStationId", "autoplaySongId", "avatarData", "avatarMimeType", "channelPassword", "createdAt", "defaultChannel", "descriptionTemplate", "fairQueue", "id", "identityData", "idlePauseMinutes", "name", "nickname", "serverConfigId", "serverPassword", "sidecarPort", "streamPreset", "updatedAt", "voicePort", "volume", "voteSkipEnabled", "voteSkipHint", "voteSkipMinVotes", "voteSkipPercent" FROM "MusicBot";
DROP TABLE "MusicBot";
ALTER TABLE "new_MusicBot" RENAME TO "MusicBot";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
