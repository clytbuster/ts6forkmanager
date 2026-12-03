import { rankTierIndex, type RankChannelMultiplier, type RankMultiplier, type RankSettings, type RankTier } from '@ts6/common';

// The rank system's decisions as pure functions (roadmap #38/#39), kept apart from the timer and the
// database so the tests can feed them client lists. Measured on TeamSpeak 6.0.0-beta14 (2026-12-01):
// client_idle_time is reset by speaking (also an open microphone sending silence), a chat message and any
// status change of the client (mute, away); the WebQuery flags are the strings "0"/"1".

/** One client as the rank system sees it in one tick (several connections of one identity merged). */
export interface RankSeen {
  cldbid: number;
  uid: string;
  nickname: string;
  groups: number[];
  /** At least one of its connections counts as active. */
  active: boolean;
  /** In an excluded group. */
  excluded: boolean;
  /** The channel of an active connection (else of the first one), for the channel factor. */
  cid: number;
}

const flag = (v: unknown) => String(v) === '1';

/** Whether one connection (a clientlist row) counts as active under the settings. */
export function rowActive(row: Record<string, unknown>, s: Pick<RankSettings, 'idleLimitMin' | 'countMuted' | 'countAway'>): boolean {
  if (s.idleLimitMin > 0 && Number(row.client_idle_time) >= s.idleLimitMin * 60_000) return false;
  if (!s.countMuted && (flag(row.client_input_muted) || flag(row.client_output_muted))) return false;
  if (!s.countAway && flag(row.client_away)) return false;
  return true;
}

export function parseGroups(v: unknown): number[] {
  return String(v ?? '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
}

/**
 * The voice clients of a `clientlist -uid -times -voice -groups -away` answer, one per database id: an
 * identity connected twice counts once, active when either connection is.
 */
export function mergeSeen(rows: Array<Record<string, unknown>>, s: RankSettings): RankSeen[] {
  const byDbid = new Map<number, RankSeen>();
  for (const row of rows) {
    if (String(row.client_type) !== '0') continue; // query clients never count
    const cldbid = Number(row.client_database_id);
    if (!Number.isInteger(cldbid) || cldbid <= 0) continue;
    const groups = parseGroups(row.client_servergroups);
    const active = rowActive(row, s);
    const prev = byDbid.get(cldbid);
    if (prev) {
      if (active && !prev.active) prev.cid = Number(row.cid) || 0;
      prev.active ||= active;
      prev.groups = [...new Set([...prev.groups, ...groups])];
    } else {
      byDbid.set(cldbid, { cldbid, uid: String(row.client_unique_identifier ?? ''), nickname: String(row.client_nickname ?? ''), groups, active, excluded: false, cid: Number(row.cid) || 0 });
    }
  }
  const out = [...byDbid.values()];
  for (const c of out) c.excluded = c.groups.some((g) => s.excludeGroupIds.includes(g));
  return out;
}

/** The highest factor among the client's groups that have one; 1 when none has. */
export function factorFor(groups: number[], multipliers: readonly RankMultiplier[]): number {
  const factors = multipliers.filter((m) => groups.includes(m.groupId)).map((m) => m.factor);
  return factors.length ? Math.max(...factors) : 1;
}

/** The factor of the channel a client is in (stage 3), 1 for a channel without one; 0 means the time there does not count. */
export function channelFactor(cid: number, channels: readonly RankChannelMultiplier[]): number {
  return channels.find((c) => c.channelId === cid)?.factor ?? 1;
}

/** Midnight that starts the day `ms` lies in, in the manager's own time zone. */
export function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Bonus hours that may still be given today: `hours` cut to what the daily cap leaves (0 = no cap). Never negative. */
export function bonusAllowed(hours: number, usedSecondsToday: number, capHours: number): number {
  if (hours <= 0) return 0;
  if (capHours <= 0) return hours;
  return Math.max(0, Math.min(hours, capHours - usedSecondsToday / 3600));
}

/**
 * The first active sighting of a client on a new day (stage 3): whether the daily bonus is due, the
 * new run of days in a row, and whether that run earns the streak bonus. Null when today was counted
 * already.
 */
export function dayRollover(
  nowMs: number,
  m: { dailyBonusAt: Date | null; streakDays: number; streakDayAt: Date | null },
  s: Pick<RankSettings, 'dailyBonusHours' | 'streakDays' | 'streakBonusHours'>,
): { daily: boolean; streakDays: number; streak: boolean } | null {
  const today = dayStart(nowMs);
  if (m.streakDayAt && m.streakDayAt.getTime() >= today) return null;
  // Yesterday by the calendar, also across a daylight saving change (a day of 23 or 25 hours).
  const yesterday = dayStart(today - 12 * 3600_000);
  const run = m.streakDayAt && dayStart(m.streakDayAt.getTime()) === yesterday ? m.streakDays + 1 : 1;
  return {
    daily: s.dailyBonusHours > 0 && !(m.dailyBonusAt && m.dailyBonusAt.getTime() >= today),
    streakDays: run,
    streak: s.streakDays > 0 && s.streakBonusHours > 0 && run % s.streakDays === 0,
  };
}

/**
 * Seconds to credit for a client seen now: the time since it was last seen, if that was the previous
 * tick (at most 2 ticks back). A client that just came, or the first tick after the manager or the
 * connection was down, gets nothing - time nobody watched is not counted.
 */
export function creditSeconds(nowMs: number, lastSeenMs: number | null, intervalSec: number): number {
  if (lastSeenMs === null) return 0;
  const elapsed = (nowMs - lastSeenMs) / 1000;
  return elapsed > 0 && elapsed <= intervalSec * 2 ? elapsed : 0;
}

/**
 * The group changes for a client at tier `target` (tiers ascending; -1 = none reached): add the target's
 * group if missing, and with removeLowerTiers take away the groups of LOWER tiers. A higher tier group
 * (given by hand) is never taken here, nor any group in `keep` (a running temporary membership, R13), nor
 * a group TeamSpeak refused before (`skip`).
 */
export function tierChanges(
  groups: number[], tiers: readonly RankTier[], target: number, removeLowerTiers: boolean,
  keep: ReadonlySet<number> = new Set(), skip: ReadonlySet<number> = new Set(),
): { add: number[]; remove: number[] } {
  if (target < 0) return { add: [], remove: [] };
  const want = tiers[target].groupId;
  const add = !groups.includes(want) && !skip.has(want) ? [want] : [];
  const remove = removeLowerTiers
    ? tiers.slice(0, target).map((t) => t.groupId).filter((g) => groups.includes(g) && !keep.has(g) && !skip.has(g))
    : [];
  return { add, remove };
}

/**
 * The group changes after a manual correction: exactly the target tier's group (none below the first
 * tier), every other tier group taken away - higher ones too. `keep` (temporary memberships) and `skip`
 * (groups TeamSpeak refused) are left alone.
 */
export function correctionChanges(
  groups: number[], tiers: readonly RankTier[], target: number,
  keep: ReadonlySet<number> = new Set(), skip: ReadonlySet<number> = new Set(),
): { add: number[]; remove: number[] } {
  const want = target >= 0 ? tiers[target].groupId : null;
  const add = want !== null && !groups.includes(want) && !skip.has(want) ? [want] : [];
  const remove = tiers.map((t) => t.groupId).filter((g) => g !== want && groups.includes(g) && !keep.has(g) && !skip.has(g));
  return { add, remove };
}

/**
 * Dropping one tier by inactivity: the time goes down to the threshold of the tier below (0 below the
 * first). Null when the client holds no tier.
 */
export function decayStep(seconds: number, tiers: readonly RankTier[]): { seconds: number; from: number; to: number } | null {
  const from = rankTierIndex(seconds, tiers);
  if (from < 0) return null;
  const to = from - 1;
  return { seconds: to >= 0 ? tiers[to].hours * 3600 : 0, from, to };
}

/** Whether a member is due to drop a tier: no active time for decayDays since the later of its last activity and its last drop. */
export function decayDue(nowMs: number, decayDays: number, lastActiveAt: Date | null, decayedAt: Date | null, createdAt: Date): boolean {
  if (decayDays <= 0) return false;
  const since = Math.max(lastActiveAt?.getTime() ?? createdAt.getTime(), decayedAt?.getTime() ?? 0);
  return nowMs - since >= decayDays * 86_400_000;
}

const ONLINETIME = /^onlinetime_(\d+)$/;

/**
 * The old rankCheck flows' times (BotVariable onlinetime_<cldbid>, seconds of connected time): the
 * HIGHEST value per client across the flows - two flows counted the same time, so adding them up would
 * count it twice.
 */
export function importMax(vars: Array<{ flowId: number; name: string; value: string }>): Map<number, { seconds: number; flows: number }> {
  const out = new Map<number, { seconds: number; flows: number }>();
  for (const v of vars) {
    const m = ONLINETIME.exec(v.name);
    if (!m) continue;
    const seconds = Number(v.value);
    if (!Number.isFinite(seconds) || seconds <= 0) continue;
    const cldbid = Number(m[1]);
    const prev = out.get(cldbid);
    out.set(cldbid, prev ? { seconds: Math.max(prev.seconds, seconds), flows: prev.flows + 1 } : { seconds, flows: 1 });
  }
  return out;
}

/** The rankCheck nodes of a stored flow (editor format and engine format) and their mode; empty when it has none. */
export function rankCheckModes(flowData: string): Array<'accumulatedTime' | 'firstConnectionAge'> {
  let data: any;
  try { data = JSON.parse(flowData); } catch { return []; }
  const nodes: any[] = Array.isArray(data?.nodes) ? data.nodes : [];
  const modes: Array<'accumulatedTime' | 'firstConnectionAge'> = [];
  for (const n of nodes) {
    const isRank = n?.type === 'action_rankCheck' || n?.data?.actionType === 'rankCheck';
    if (!isRank) continue;
    // editor format: { type, config }; engine format: { data: { actionType, ...config } }
    const cfg = n.type === 'action_rankCheck' ? (n.config ?? {}) : n.data;
    modes.push(cfg.mode === 'firstConnectionAge' ? 'firstConnectionAge' : 'accumulatedTime');
  }
  return modes;
}
