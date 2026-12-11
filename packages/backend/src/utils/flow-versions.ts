// Version history of bot flows (#48): every write that changes a flow's flowData keeps the new
// state as a BotFlowVersion; only the newest `flowVersionsKept` per flow stay (bot-log card setting).
import type { FlowVersionSource } from '@ts6/common';
import { getBotLogSettings } from './bot-log-settings.js';

/** A Prisma client or the transaction client inside $transaction - both have botFlowVersion. */
type Db = { botFlowVersion: any; appSetting?: any };

/** Deletes all but the newest `keep` versions of one flow. */
async function pruneFlow(db: Db, flowId: number, keep: number): Promise<void> {
  const cut = await db.botFlowVersion.findFirst({ where: { flowId }, orderBy: { id: 'desc' }, skip: keep - 1, select: { id: true } });
  if (cut) await db.botFlowVersion.deleteMany({ where: { flowId, id: { lt: cut.id } } });
}

/**
 * Keeps `flowData` (the stored JSON text) as the flow's newest version, unless it equals the newest one
 * already there (a save that changed only the name, or nothing). Returns the new version's id, or null.
 */
export async function recordFlowVersion(
  db: Db, keep: number, flowId: number, flowData: string,
  meta: { createdBy: string | null; source: FlowVersionSource; restoredFrom?: number },
): Promise<number | null> {
  const latest = await db.botFlowVersion.findFirst({ where: { flowId }, orderBy: { id: 'desc' }, select: { flowData: true } });
  if (latest?.flowData === flowData) return null;
  const row = await db.botFlowVersion.create({
    data: { flowId, flowData, createdBy: meta.createdBy, source: meta.source, restoredFrom: meta.restoredFrom ?? null },
  });
  await pruneFlow(db, flowId, keep);
  return row.id;
}

/** How many versions per flow to keep, from the setting. */
export async function flowVersionsKept(prisma: any): Promise<number> {
  return (await getBotLogSettings(prisma)).flowVersionsKept;
}

/** After the setting was lowered: every flow down to `keep` versions at once. */
export async function pruneAllFlowVersions(prisma: any, keep: number): Promise<void> {
  const over = await prisma.botFlowVersion.groupBy({ by: ['flowId'], _count: { _all: true } });
  for (const g of over) if (g._count._all > keep) await pruneFlow(prisma, g.flowId, keep);
}
