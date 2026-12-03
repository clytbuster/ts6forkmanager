import type { WebQueryClient } from '../ts-client/webquery-client.js';
import { RECORDING_TRIGGER_FIELDS } from '@ts6/common';
import { BOT_LOG_DEFAULTS } from '../utils/bot-log-settings.js';

/**
 * TeamSpeak tells no query client when someone starts or stops recording: only voice
 * clients in the same channel get notifyclientupdated (measured on TS6 beta14 with a real
 * TS6 client, 2026-11-30). `clientlist -voice` carries client_is_recording ("0"/"1"), so
 * the manager reads it on a timer - one command per virtual server and interval, over
 * WebQuery (no SSH), and only for virtual servers an enabled flow listens on.
 */

export type RecordingChangeKind = 'started' | 'stopped';
export interface RecordingChange {
  kind: RecordingChangeKind;
  data: Record<string, string>;
}

/** Recording voice clients by clid + uid (a clid can come back as somebody else). */
export type RecordingState = Map<string, Record<string, string>>;

const clientKey = (row: Record<string, unknown>) => `${row.clid}:${row.client_unique_identifier ?? ''}`;

/** The trigger's event data from one clientlist row, every field a string like any flow event. */
function eventData(row: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(RECORDING_TRIGGER_FIELDS.map((f) => [f, String(row[f] ?? '')]));
}

/**
 * What changed between two looks at the client list. `prev` null = the first look: every
 * client already recording counts as started (his decision: a recording running across a
 * restart must not be missed). A client that leaves while recording gives no 'stopped' -
 * there is nobody left to act on, and the leave trigger covers it. Query clients never count.
 */
export function recordingChanges(prev: RecordingState | null, rows: ReadonlyArray<Record<string, unknown>>): { changes: RecordingChange[]; next: RecordingState } {
  const next: RecordingState = new Map();
  const online = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (String(row.client_type) !== '0') continue;
    online.set(clientKey(row), row);
    if (String(row.client_is_recording) === '1') next.set(clientKey(row), eventData(row));
  }
  const changes: RecordingChange[] = [];
  for (const [key, data] of next) if (!prev?.has(key)) changes.push({ kind: 'started', data });
  for (const [key] of prev ?? []) {
    const row = online.get(key);
    if (row && !next.has(key)) changes.push({ kind: 'stopped', data: eventData(row) });
  }
  return { changes, next };
}

/** Comma lists of ids ("6, 9") as a set of trimmed, non-empty entries. */
const idList = (value: string | undefined) => new Set(String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean));

/**
 * The exclusion of a recording trigger that this client falls under, or null when the flow
 * should start: one of its server groups, or the channel it is in, is on the trigger's list.
 */
export function recordingExclusion(
  trigger: { excludeServerGroups?: string; excludeChannels?: string }, data: Record<string, string>,
): { key: string; expected: string; actual: string | null } | null {
  const groups = idList(trigger.excludeServerGroups);
  const hit = String(data.client_servergroups ?? '').split(',').map((s) => s.trim()).find((g) => groups.has(g));
  if (hit) return { key: 'client_servergroups', expected: `≠ ${trigger.excludeServerGroups}`, actual: data.client_servergroups ?? null };
  if (idList(trigger.excludeChannels).has(String(data.cid ?? ''))) return { key: 'cid', expected: `≠ ${trigger.excludeChannels}`, actual: data.cid ?? null };
  return null;
}

interface Watch {
  configId: number;
  sid: number;
  timer: NodeJS.Timeout;
  state: RecordingState | null;
  busy: boolean;
  failing: boolean;
}

/** Polls `clientlist -voice` per virtual server and reports recording changes. */
export class RecordingWatcher {
  private watches = new Map<string, Watch>();

  constructor(
    private getClient: (configId: number) => Pick<WebQueryClient, 'execute'> | null,
    private onChange: (configId: number, sid: number, change: RecordingChange) => void,
    private intervalMs = BOT_LOG_DEFAULTS.recordingPollSeconds * 1000,
  ) {}

  /** Watches exactly these virtual servers ("configId:sid"); the others stop and forget their state. */
  sync(needed: ReadonlySet<string>): void {
    for (const [key, watch] of this.watches) {
      if (!needed.has(key)) {
        clearInterval(watch.timer);
        this.watches.delete(key);
      }
    }
    for (const key of needed) {
      if (this.watches.has(key)) continue;
      const [configId, sid] = key.split(':').map(Number);
      const watch: Watch = { configId, sid, timer: undefined as unknown as NodeJS.Timeout, state: null, busy: false, failing: false };
      watch.timer = setInterval(() => void this.tick(watch), this.intervalMs);
      this.watches.set(key, watch);
      void this.tick(watch);
    }
  }

  /** A new interval for every watch, keeping what each has seen. */
  setIntervalSeconds(seconds: number): void {
    this.intervalMs = seconds * 1000;
    for (const watch of this.watches.values()) {
      clearInterval(watch.timer);
      watch.timer = setInterval(() => void this.tick(watch), this.intervalMs);
    }
  }

  /** The clients recording at the last look, or null before the first one - for a flow enabled on a running watch. */
  recording(configId: number, sid: number): Record<string, string>[] | null {
    const state = this.watches.get(`${configId}:${sid}`)?.state;
    return state ? [...state.values()] : null;
  }

  watchedKeys(): string[] {
    return [...this.watches.keys()];
  }

  stopAll(): void {
    this.sync(new Set());
  }

  private async tick(watch: Watch): Promise<void> {
    if (watch.busy) return;
    const client = this.getClient(watch.configId);
    if (!client) return;
    watch.busy = true;
    try {
      const rows = await client.execute(watch.sid, 'clientlist', { '-voice': '', '-uid': '', '-groups': '' });
      // The watch may have been stopped while the answer was on its way.
      if (this.watches.get(`${watch.configId}:${watch.sid}`) !== watch) return;
      const { changes, next } = recordingChanges(watch.state, Array.isArray(rows) ? rows : rows ? [rows] : []);
      watch.state = next;
      if (watch.failing) console.log(`[RecordingWatcher] ${watch.configId}:${watch.sid} reads the client list again`);
      watch.failing = false;
      for (const change of changes) this.onChange(watch.configId, watch.sid, change);
    } catch (err: any) {
      // Logged once per outage; the state stays, so nothing fires twice when the server is back.
      if (!watch.failing) console.warn(`[RecordingWatcher] ${watch.configId}:${watch.sid} could not read the client list: ${err?.message ?? err}`);
      watch.failing = true;
    } finally {
      watch.busy = false;
    }
  }
}
