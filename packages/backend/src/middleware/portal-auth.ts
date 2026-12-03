import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { PORTAL_FEATURES, type PortalFeatureDefinition, type PortalFeatureId, type PortalSettings } from '@ts6/common';
import type { PortalUser, PrismaClient } from '../generated/prisma/client.js';
import type { ConnectionPool } from '../ts-client/connection-pool.js';
import { verifyPortalAccess } from '../utils/portal-auth.js';
import { getPortalSettings, portalClient, portalFeatureAllowed, readPortalGroups } from '../utils/portal.js';

declare global {
  namespace Express {
    interface Request {
      portalUser?: PortalUser;
      /** The portal settings of the signed-in identity's virtual server, as portalAuth read them. */
      portalSettings?: PortalSettings;
      /** The identity's server groups, as requirePortalFeature read them from TeamSpeak. */
      portalGroups?: { sgid: number; name: string }[];
    }
  }
}

/**
 * The portal's own sign-in check, the counterpart of authMiddleware: only portal access tokens pass (an
 * admin token fails on the key), the linked identity must still exist (an admin may have unlinked it),
 * and the portal must still be on for its virtual server - off answers 404 like an unknown route.
 */
export async function portalAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) { res.status(401).json({ error: 'No token provided' }); return; }
  let payload;
  try { payload = verifyPortalAccess(header.substring(7)); }
  catch { res.status(401).json({ error: 'Invalid or expired token' }); return; }
  try {
    const prisma = req.app.locals.prisma as PrismaClient;
    const user = await prisma.portalUser.findUnique({ where: { id: payload.pid } });
    if (!user || user.serverConfigId !== payload.configId || user.sid !== payload.sid) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }
    const settings = await getPortalSettings(prisma, user.serverConfigId, user.sid);
    if (!settings.enabled) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    req.portalUser = user;
    req.portalSettings = settings;
    next();
  } catch (err) { next(err); }
}

/**
 * The rights check of one portal function (stage 2), mounted right after portalAuth in front of the
 * function's routes: a function that is switched off answers 404 like an unknown route, one the identity's
 * server groups do not open answers 403. The groups are read live from TeamSpeak on every request (his
 * decision 1), so taking someone out of a group closes the function at once. `features` is for tests.
 */
export function requirePortalFeature(id: PortalFeatureId | string, features: readonly PortalFeatureDefinition[] = PORTAL_FEATURES): RequestHandler {
  const feature = features.find((f) => f.id === id);
  if (!feature) throw new Error(`Unknown portal function "${id}"`);
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.portalUser;
      const settings = req.portalSettings;
      // Mounted without portalAuth in front: refuse rather than guess.
      if (!user || !settings) { res.status(401).json({ error: 'No token provided' }); return; }
      if (!feature.alwaysOn && !settings.features[feature.id]?.enabled) { res.status(404).json({ error: 'Not found' }); return; }
      const client = portalClient(req.app.locals.connectionPool as ConnectionPool, user.serverConfigId);
      const groups = await readPortalGroups(client, user.sid, user.cldbid);
      if (!portalFeatureAllowed(settings, feature, groups.map((g) => g.sgid))) {
        res.status(403).json({ error: 'This function is not available to you' });
        return;
      }
      req.portalGroups = groups;
      next();
    } catch (err) { next(err); }
  };
}
