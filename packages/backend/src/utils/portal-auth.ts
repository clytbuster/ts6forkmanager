import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { nanoid } from 'nanoid';
import type { PortalTokens } from '@ts6/common';
import type { PrismaClient } from '../generated/prisma/client.js';
import { config } from '../config.js';

// Portal sign-ins are kept apart from the admin interface's (his decision A): access tokens are signed
// with a key derived from JWT_SECRET for this purpose only and carry their own audience. authMiddleware
// and the WebSocket check with JWT_SECRET itself, so a portal token fails there on the signature - and an
// admin token fails here the same way. Refresh tokens rotate with reuse detection like the admin ones.

export const PORTAL_AUDIENCE = 'ts6-portal';
/** How long a portal sign-in lasts without being used (his decision 1: 7 days). */
export const PORTAL_SESSION_MS = 7 * 24 * 3600_000;

const portalKey = () => crypto.createHmac('sha256', config.jwtSecret).update('ts6-portal-access-token').digest();
const sha = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export interface PortalTokenPayload {
  pid: number;
  configId: number;
  sid: number;
}

export function signPortalAccess(user: { id: number; serverConfigId: number; sid: number }): string {
  const payload: PortalTokenPayload = { pid: user.id, configId: user.serverConfigId, sid: user.sid };
  return jwt.sign(payload, portalKey(), { algorithm: 'HS256', audience: PORTAL_AUDIENCE, expiresIn: config.jwtAccessExpiry } as jwt.SignOptions);
}

/** Throws on anything that is not a valid portal access token. */
export function verifyPortalAccess(token: string): PortalTokenPayload {
  const p = jwt.verify(token, portalKey(), { algorithms: ['HS256'], audience: PORTAL_AUDIENCE }) as Partial<PortalTokenPayload>;
  if (!Number.isInteger(p.pid) || !Number.isInteger(p.configId) || !Number.isInteger(p.sid)) throw new Error('malformed portal token');
  return p as PortalTokenPayload;
}

async function newRefresh(prisma: PrismaClient, portalUserId: number, family: string): Promise<string> {
  const token = crypto.randomBytes(48).toString('base64url');
  await prisma.portalRefreshToken.create({ data: { tokenHash: sha(token), portalUserId, family, expiresAt: new Date(Date.now() + PORTAL_SESSION_MS) } });
  return token;
}

export async function issuePortalTokens(prisma: PrismaClient, user: { id: number; serverConfigId: number; sid: number }): Promise<PortalTokens> {
  return { accessToken: signPortalAccess(user), refreshToken: await newRefresh(prisma, user.id, nanoid()) };
}

/** A new token pair for a current refresh token; null when it is unknown, expired or used (then the whole sign-in ends). */
export async function refreshPortalTokens(prisma: PrismaClient, refreshToken: string): Promise<PortalTokens | null> {
  const stored = await prisma.portalRefreshToken.findUnique({ where: { tokenHash: sha(refreshToken) }, include: { portalUser: true } });
  if (!stored) return null;
  const end = async () => { await prisma.portalRefreshToken.deleteMany({ where: { family: stored.family } }); return null; };
  if (stored.replacedBy !== null) {
    console.warn(`[SECURITY] Portal refresh token reuse detected for portal user ${stored.portalUserId}. Ending that sign-in.`);
    return end();
  }
  if (stored.expiresAt < new Date()) return end();
  const next = crypto.randomBytes(48).toString('base64url');
  // Only one of two requests holding the same token wins; the other presented a used one by now.
  const claimed = await prisma.portalRefreshToken.updateMany({ where: { id: stored.id, replacedBy: null }, data: { replacedBy: sha(next) } });
  if (claimed.count === 0) return end();
  await prisma.portalRefreshToken.create({ data: { tokenHash: sha(next), portalUserId: stored.portalUserId, family: stored.family, expiresAt: new Date(Date.now() + PORTAL_SESSION_MS) } });
  await prisma.portalRefreshToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return { accessToken: signPortalAccess(stored.portalUser), refreshToken: next };
}

export async function endPortalSignIn(prisma: PrismaClient, refreshToken: string): Promise<void> {
  const stored = await prisma.portalRefreshToken.findUnique({ where: { tokenHash: sha(refreshToken) } });
  if (stored) await prisma.portalRefreshToken.deleteMany({ where: { family: stored.family } });
}
