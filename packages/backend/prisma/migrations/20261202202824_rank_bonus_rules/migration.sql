-- Bonus rules of the rank system (roadmap 38/39 stage 3): three new columns on RankMember.
-- Plain ADD COLUMN instead of the table rebuild Prisma suggests for the column order: same result, no copy of the table.
ALTER TABLE "RankMember" ADD COLUMN "dailyBonusAt" DATETIME;
ALTER TABLE "RankMember" ADD COLUMN "streakDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RankMember" ADD COLUMN "streakDayAt" DATETIME;
