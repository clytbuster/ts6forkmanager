import {
  PORTAL_CODE_PLACEHOLDER,
  PORTAL_FEATURES,
  normalizePortalSettings,
  portalDefaults,
  type PortalFeatureDefinition,
  type PortalFeatureId,
  type PortalSettings,
} from '@ts6/common';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { ConnectionPool } from '../ts-client/connection-pool.js';
import type { WebQueryClient } from '../ts-client/webquery-client.js';
import { AppError } from '../middleware/error-handler.js';
import type { ListedClient } from './support-queue.js';

/** The portal settings of a virtual server; no row (or a broken one) = the defaults, which keep it off. */
export async function getPortalSettings(prisma: PrismaClient, serverConfigId: number, sid: number): Promise<PortalSettings> {
  const row = await prisma.portalSettings.findUnique({ where: { serverConfigId_sid: { serverConfigId, sid } } });
  if (!row) return portalDefaults();
  try {
    return normalizePortalSettings(JSON.parse(row.settings));
  } catch {
    return portalDefaults();
  }
}

/**
 * The online connections of the identity the visitor named (his decision B): an exact UID, or else the
 * exact nickname of an online client. Every connection of that UID is returned - a user may be
 * connected several times with one identity, and the code goes to all of them.
 */
export function findPortalIdentity(online: ListedClient[], input: string): ListedClient[] {
  const wanted = input.trim();
  if (!wanted) return [];
  const uid = online.find((c) => c.uid === wanted)?.uid ?? online.find((c) => c.nickname === wanted)?.uid;
  return uid ? online.filter((c) => c.uid === uid) : [];
}

/** His decision 7: an empty list lets every identity in, otherwise one of its server groups must be listed. */
export function portalAllows(s: PortalSettings, groups: number[]): boolean {
  return s.allowedGroups.length === 0 || groups.some((g) => s.allowedGroups.includes(g));
}

/**
 * Whether an identity with these server groups may use a portal function (stage 2, his decision 1): it
 * must be let into the portal at all, and a switchable function must be switched on and, when it names
 * server groups, the identity must be in one of them. The profile is always on.
 */
export function portalFeatureAllowed(s: PortalSettings, feature: PortalFeatureDefinition, groups: number[]): boolean {
  if (!portalAllows(s, groups)) return false;
  if (feature.alwaysOn) return true;
  const rights = s.features[feature.id];
  return !!rights?.enabled && (rights.groups.length === 0 || groups.some((g) => rights.groups.includes(g)));
}

/** The functions an identity with these server groups may open, in navigation order. */
export function portalFeaturesFor(
  s: PortalSettings,
  groups: number[],
  features: readonly PortalFeatureDefinition[] = PORTAL_FEATURES,
): PortalFeatureId[] {
  return features.filter((f) => portalFeatureAllowed(s, f, groups)).map((f) => f.id as PortalFeatureId);
}

export function portalCodeMessage(s: PortalSettings, code: string): string {
  return s.codeMessage.split(PORTAL_CODE_PLACEHOLDER).join(code);
}

// ---- TeamSpeak access for portal routes -----------------------------------------

/** The WebQuery client of a connection, or a 503 the portal user can read. */
export function portalClient(pool: ConnectionPool, configId: number): WebQueryClient {
  const client = pool.tryGetClient(configId);
  if (!client) throw new AppError(503, 'The TeamSpeak server cannot be reached right now');
  return client;
}

/**
 * The server groups of a client database entry, read live from TeamSpeak. A client always holds at least
 * the default group; an empty answer (TeamSpeak's "empty result set") comes back as [] from the client.
 */
export async function readPortalGroups(client: WebQueryClient, sid: number, cldbid: number): Promise<{ sgid: number; name: string }[]> {
  const rows = await client.execute(sid, 'servergroupsbyclientid', { cldbid });
  return (Array.isArray(rows) ? rows : [rows])
    .filter((g: any) => g?.sgid)
    .map((g: any) => ({ sgid: Number(g.sgid), name: String(g.name ?? '') }));
}

const first = (r: any) => (Array.isArray(r) ? r[0] : r) ?? {};
export async function portalServerName(client: WebQueryClient, sid: number, fallback: string): Promise<string> {
  try { return String(first(await client.execute(sid, 'serverinfo')).virtualserver_name || fallback); } catch { return fallback; }
}
