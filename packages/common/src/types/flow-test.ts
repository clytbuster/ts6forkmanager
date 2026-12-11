// The answer of a flow test (POST /api/bots/:botId/test): what the flow would do
// with a sample event, without changing anything. Data only - the editor turns
// it into sentences in the user's language.

/** One {{...}} placeholder as it was resolved. `empty`: it resolved to nothing. */
export interface FlowTestPlaceholder {
  expression: string;
  value: string;
  empty: boolean;
}

export type FlowTestEffect =
  /** A ServerQuery command that would change something; not sent. `names` maps a clid in `params` to the nickname a read in this test saw. */
  | { kind: 'write'; command: string; params: Record<string, unknown>; names?: Record<string, string> }
  /** A read-only ServerQuery command the test really ran. */
  | { kind: 'read'; command: string; params: Record<string, unknown>; rows: number }
  /** An HTTP request (HTTP Request or Webhook action); never sent. `blocked`: the URL check refuses it. `mock`: the node's test response that stood in for the answer. */
  | { kind: 'http'; method: string; url: string; headers: Record<string, string>; body?: string; blocked?: string; mock?: FlowTestResponse }
  /** A music/voice bot action; not carried out. */
  | { kind: 'voice'; action: string; params: Record<string, string> }
  | { kind: 'variable'; name: string; from: string; to: string }
  /** Rank-system time a Give Rank Time node would give (negative: take away); not written. */
  | { kind: 'rankTime'; cldbid: string; hours: number; reason: string }
  /** A Delay; the test does not wait. */
  | { kind: 'delay'; ms: number }
  /** Something the test left out or capped. */
  | { kind: 'note'; code: FlowTestNote };

/**
 * The answer an HTTP Request or Webhook node gets in test mode instead of an unknown one (#51). Stored on
 * the node (beside its config, so a template export leaves it out) and never used by a real run.
 * success: status 200-299 and the body that goes into storeAs; httpError: status 400-599, fails like a real
 * error answer; timeout / networkError: fail like a request that got no answer.
 */
export interface FlowTestResponse {
  kind: 'success' | 'httpError' | 'timeout' | 'networkError';
  status?: number;
  body?: string;
}

export const FLOW_TEST_RESPONSE_BODY_MAX = 65536;

/** The node's test response if it is a usable one, else null (a hand-edited or broken value is ignored). */
export function readFlowTestResponse(value: unknown): FlowTestResponse | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.kind !== 'success' && v.kind !== 'httpError' && v.kind !== 'timeout' && v.kind !== 'networkError') return null;
  const [min, max, fallback] = v.kind === 'httpError' ? [400, 599, 500] : [200, 299, 200];
  const status = Number.isInteger(v.status) && (v.status as number) >= min && (v.status as number) <= max ? (v.status as number) : fallback;
  const body = typeof v.body === 'string' ? v.body.slice(0, FLOW_TEST_RESPONSE_BODY_MAX) : '';
  // A real error answer's body never reaches the flow (the node fails), so only a success carries one.
  if (v.kind === 'success') return { kind: v.kind, status, body };
  return v.kind === 'httpError' ? { kind: v.kind, status } : { kind: v.kind };
}

export type FlowTestNote =
  | 'animationManagedByEngine' // Animated Channel runs on its own timer, not in a flow run
  | 'rankCheckCapped' // the test asked for at most FLOW_TEST_RANK_CHECK_MAX clients' clientinfo
  | 'responseUnknown' // an HTTP answer a later node may need was not fetched
  | 'debounceNotWaited' // a test does not wait for quiet at a Debounce node; it goes on with temp.debounceCount = 1
  | 'retryNotRun' // the action failed with an error a real run would try again (Retry setting); a test does not
  | 'approvalSimulated'; // a test asks nobody at an Approval node; it goes on at 'approved' // the action failed with an error a real run would try again (Retry setting); a test does not

export interface FlowTestStep {
  nodeId: string;
  nodeType: string;
  label: string;
  /** Handle this node continued on: 'true'/'false' (condition), 'case_N'/'else' (switch), 'error' (failed action with an error branch). */
  branch?: string;
  /** Call Subflow: the name of the exit the subflow ended at (`branch` holds the exit node's id). */
  exit?: string;
  /** Loop iteration (0-based) of the innermost loop this step ran in. */
  iteration?: number;
  /** Set for a node of a called subflow: its name, and how deep the call is (1 = called by the tested flow). */
  subflow?: string;
  depth?: number;
  placeholders: FlowTestPlaceholder[];
  effects: FlowTestEffect[];
  logs: { level: string; message: string }[];
  /** The condition expression could not be evaluated (it then counts as false). */
  conditionError?: string;
  /** The condition's branch was set by the request (`forceBranches`), not by its expression. */
  forced?: boolean;
  /** The action failed. */
  error?: string;
}

/** The channel names an Animated Channel node would cycle through, in order, as of the test. '' = a blank frame, skipped (the name stays). */
export interface FlowTestAnimation {
  nodeId: string;
  label: string;
  channelId: string;
  intervalSeconds: number;
  frames: string[];
}

export interface FlowTestReport {
  /** 'notTriggered': the sample event would not start this trigger (see `mismatch`), nothing ran. */
  status: 'completed' | 'failed' | 'notTriggered';
  error?: string;
  /** 'readLimit': more than FLOW_TEST_MAX_READS reads; 'nodeVisits': the flow hit the node-visit limit. */
  errorCode?: 'readLimit' | 'nodeVisits';
  triggerNodeId: string;
  triggerType: string;
  /** Why the trigger would not fire: a filter key with expected/actual, or 'listener'/'command' for chat commands. */
  mismatch?: { key: string; expected: string; actual: string | null } | 'listener' | 'command';
  /** An event trigger's filters, each checked against the sample. */
  filters?: { key: string; expected: string; actual: string | null; ok: boolean }[];
  /** The event data the flow saw, after the trigger's own enrichment (command args, webhook fields). */
  eventData: Record<string, string>;
  steps: FlowTestStep[];
  /** Flow variables the run would change, with their stored value before. */
  variables: { name: string; before: string; after: string; type?: string }[];
  /** temp.* values at the end; `simulated`: set from a write or request the test did not carry out. */
  temp: { name: string; value: string; simulated: boolean }[];
  reads: number;
  /** Every Animated Channel node of the flow, whether this trigger reaches it or not (they run on their own timer). */
  animations?: FlowTestAnimation[];
}

export const FLOW_TEST_MAX_READS = 50;
/** Most frames an animation preview lists. */
export const FLOW_TEST_MAX_FRAMES = 60;
/** Most conditions a test request may force. */
export const FLOW_TEST_MAX_FORCED = 200;
export const FLOW_TEST_RANK_CHECK_MAX = 20;
/** Largest unsaved flow a test request may carry, in bytes of JSON. */
export const FLOW_TEST_MAX_FLOW_BYTES = 512 * 1024;
/** What a channel created in a test is called in later nodes. */
export const FLOW_TEST_SIMULATED_ID = '(simulated)';
