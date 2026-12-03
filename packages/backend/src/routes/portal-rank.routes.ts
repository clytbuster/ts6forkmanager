import { Router, Request, Response, NextFunction } from 'express';
import { RANK_LEADERBOARD_SIZE, portalRankOptions, rankProgress, type PortalRankView } from '@ts6/common';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { ConnectionPool } from '../ts-client/connection-pool.js';
import { portalClient } from '../utils/portal.js';
import { parseRankSettings } from '../utils/rank-system.js';
import { rankPlace } from './rank-system.routes.js';

// The portal function "Rank" (roadmap #39), mounted behind portalAuth and requirePortalFeature('rank') in
// portal.routes.ts: the signed-in identity's own time and progress, and - only when the admin switched it
// on - the top 10 by nickname, hours and place (never a unique ID or database ID; his decision 8).
export const portalRankRoutes: Router = Router();

const rows = (r: unknown): any[] => (Array.isArray(r) ? r : r ? [r] : []);
const RANK_LEADERBOARD_MIN_SECONDS = 360;

portalRankRoutes.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const prisma = req.app.locals.prisma as PrismaClient;
    const user = req.portalUser!;
    const vs = { serverConfigId: user.serverConfigId, sid: user.sid };
    const system = await prisma.rankSystem.findUnique({ where: { serverConfigId_sid: vs } });
    const tiers = parseRankSettings(system?.settings).tiers;
    const found = await prisma.rankMember.findUnique({ where: { serverConfigId_sid_cldbid: { ...vs, cldbid: user.cldbid } } });
    // A database id that now belongs to another identity is not this user's time.
    const m = found && (!found.uid || found.uid === user.uid) ? found : null;
    const seconds = m?.seconds ?? 0;
    const excluded = m?.excluded ?? false;

    // Tier names are the groups' names, read live; without TeamSpeak they show as their ids.
    const names = new Map<number, string>();
    if (tiers.length) {
      try {
        for (const g of rows(await portalClient(req.app.locals.connectionPool as ConnectionPool, user.serverConfigId).execute(user.sid, 'servergrouplist'))) names.set(Number(g.sgid), String(g.name ?? ''));
      } catch { /* names fall back to ids */ }
    }
    const nameOf = (i: number) => names.get(tiers[i].groupId) || `#${tiers[i].groupId}`;
    const p = rankProgress(seconds, tiers);

    let leaderboard: PortalRankView['leaderboard'] = null;
    if (portalRankOptions(req.portalSettings!).leaderboard) {
      const top = await prisma.rankMember.findMany({
        // From 0.1 h on, so nobody shows up there with "0 h".
        where: { ...vs, excluded: false, seconds: { gte: RANK_LEADERBOARD_MIN_SECONDS } },
        orderBy: [{ seconds: 'desc' }, { cldbid: 'asc' }],
        take: RANK_LEADERBOARD_SIZE,
        select: { cldbid: true, nickname: true, seconds: true },
      });
      leaderboard = top.map((t, i) => ({ place: i + 1, nickname: t.nickname || '?', hours: t.seconds / 3600, me: !!m && t.cldbid === m.cldbid }));
    }

    const view: PortalRankView = {
      running: system?.enabled ?? false,
      excluded,
      hours: seconds / 3600,
      tier: p.tier >= 0 ? { name: nameOf(p.tier), hours: tiers[p.tier].hours } : null,
      next: p.next !== null ? { name: nameOf(p.next), hours: tiers[p.next].hours } : null,
      share: p.share,
      place: m && !excluded && seconds > 0 ? await rankPlace(prisma, vs.serverConfigId, vs.sid, seconds) : null,
      leaderboard,
    };
    res.json(view);
  } catch (err) { next(err); }
});
