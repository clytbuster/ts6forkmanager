import { flowSecretUsage, MASKED_VALUE } from '@ts6/common';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../middleware/error-handler.js';
import { decrypt } from './crypto.js';

/** A secret a run is about to send: its value (null when it cannot be decrypted) and where it may go. */
export interface LoadedSecret { value: string | null; allowedHosts: string[] }

export function parseAllowedHosts(stored: string): string[] {
  return stored.split(',').map((h) => h.trim()).filter(Boolean);
}

/** The named secrets of one virtual server; a name that does not exist is missing from the map. */
export async function loadSecrets(
  prisma: PrismaClient, serverConfigId: number, virtualServerId: number, names: readonly string[],
): Promise<Map<string, LoadedSecret>> {
  const rows = await prisma.botSecret.findMany({ where: { serverConfigId, virtualServerId, name: { in: [...names] } } });
  return new Map(rows.map((r) => {
    let value: string | null = null;
    try { value = decrypt(r.value); } catch { /* another ENCRYPTION_KEY (a restored database): set it again */ }
    return [r.name, { value, allowedHosts: parseAllowedHosts(r.allowedHosts) }];
  }));
}

/** A secret shorter than this is not looked for in texts to mask: a value like "1" would blank half a log line. */
const MASK_MIN_LENGTH = 4;

/** The text with every one of these values replaced by ***, longest first so a value inside another is not left half. */
export function maskValues(text: string, values: Iterable<string>): string {
  const sorted = [...new Set(values)].filter((v) => v.length >= MASK_MIN_LENGTH).sort((a, b) => b.length - a.length);
  return sorted.reduce((t, v) => t.split(v).join(MASKED_VALUE), text);
}

/** A 400 when a flow names a secret where it may not; the places are listed in `details`. */
export function assertSecretFields(flowData: unknown): void {
  const { forbidden } = flowSecretUsage(flowData);
  if (forbidden.length) {
    throw new AppError(400, 'A secret ({{secret.name}}) may only stand in the address, headers or body of an HTTP Request or Webhook node',
      forbidden.map((f) => `${f.node}: ${f.field}`).join(', '), 'SECRET_FIELD_NOT_ALLOWED');
  }
}

/** The secrets a flow names that do not exist on its virtual server. */
export async function missingSecrets(prisma: PrismaClient, serverConfigId: number, virtualServerId: number, flowData: unknown): Promise<string[]> {
  const { names } = flowSecretUsage(flowData);
  if (!names.length) return [];
  const rows = await prisma.botSecret.findMany({ where: { serverConfigId, virtualServerId, name: { in: names } }, select: { name: true } });
  const have = new Set(rows.map((r) => r.name));
  return names.filter((n) => !have.has(n));
}

/** A 400 when a flow that is (or is about to be) switched on names a secret its virtual server does not have. */
export async function assertSecretsExist(prisma: PrismaClient, serverConfigId: number, virtualServerId: number, flowData: unknown): Promise<void> {
  const missing = await missingSecrets(prisma, serverConfigId, virtualServerId, flowData);
  if (missing.length) {
    throw new AppError(400, `The flow uses secrets this virtual server does not have: ${missing.join(', ')}. Create them on the Secrets card or change the flow first.`,
      missing.join(', '), 'SECRET_MISSING');
  }
}
