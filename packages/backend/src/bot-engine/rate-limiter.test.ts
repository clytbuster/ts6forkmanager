import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlowRunner } from './flow-runner.js';
import { normalizeFlowData } from './normalize-flow.js';
import { RateLimiter, RATE_LIMIT_MAX_KEYS } from './rate-limiter.js';

test('RateLimiter: N per window, per key; blocked tries are not counted; the window slides', () => {
  const rl = new RateLimiter();
  const at = (key: string, t: number) => rl.check(key, 2, 10_000, t).allowed;
  assert.deepEqual([at('a', 0), at('a', 1000), at('a', 2000)], [true, true, false]);
  assert.equal(at('b', 2000), true, 'another key has its own count');
  // Blocked at 2000 and 5000 (not counted); at 10 001 the hit from 0 has left the window.
  assert.equal(at('a', 5000), false);
  assert.equal(at('a', 10_001), true);
  assert.equal(at('a', 10_500), false, 'hits at 1000 and 10 001 are still inside');
  assert.equal(at('a', 11_001), true);
  // record = false (a test run): same answer, nothing counted.
  const t = new RateLimiter();
  assert.deepEqual([1, 2, 3].map(() => t.check('k', 1, 10_000, 0, false).allowed), [true, true, true]);
  assert.equal(t.size, 0);
});

test('RateLimiter: keeps at most RATE_LIMIT_MAX_KEYS counters, dropping the one hit longest ago', () => {
  const rl = new RateLimiter();
  for (let i = 0; i <= RATE_LIMIT_MAX_KEYS; i++) rl.check(`k${i}`, 1, 60_000, i);
  assert.equal(rl.size, RATE_LIMIT_MAX_KEYS);
  assert.equal(rl.check('k0', 1, 60_000, 20_000).allowed, true, 'k0 was dropped, so it starts afresh');
  assert.equal(rl.check(`k${RATE_LIMIT_MAX_KEYS}`, 1, 60_000, 20_000).allowed, false, 'the newest is still counted');
});

// The node in the engine: real runs count, a test run reads the counts but adds nothing.
function rig() {
  const write = async ({ data }: any = {}) => ({ id: 1, startedAt: new Date(), ...data });
  const prisma = {
    botExecution: { create: write, update: write, updateMany: write },
    botExecutionLog: { create: write },
    botVariable: { findFirst: async () => null, findMany: async () => [], create: write, update: write },
  };
  const sent: string[] = [];
  const client = { execute: async () => [], executePost: async (_s: number, _c: string, p: any) => { sent.push(p.msg); return []; } };
  return { runner: new FlowRunner(prisma as any, { getBotClient: () => client } as any, { clients: new Set() } as any, () => undefined), sent };
}
const flow = normalizeFlowData({
  nodes: [
    { id: 't', type: 'trigger_webhook', config: { path: 'x' } },
    { id: 'rl', type: 'rateLimit', config: { key: '{{event.who}}', limit: '2', windowSeconds: '60' } },
    { id: 'ok', type: 'action_message', config: { targetMode: 'server', message: 'ok {{event.who}}' } },
    { id: 'no', type: 'action_message', config: { targetMode: 'server', message: 'limited {{event.who}}' } },
  ],
  edges: [
    { id: 'a', source: 't', sourcePort: 'out', target: 'rl' },
    { id: 'b', source: 'rl', sourcePort: 'true', target: 'ok' },
    { id: 'c', source: 'rl', sourcePort: 'false', target: 'no' },
  ],
});
const info = { id: 7, name: 'rl', serverConfigId: 1, virtualServerId: 1, flowData: flow } as any;

test('Rate Limit node: true while within the limit, false beyond it, counted per key; a test run counts nothing', async () => {
  const r = rig();
  for (const who of ['A', 'A', 'B', 'A']) await r.runner.execute(info, 't', 'webhook', { who });
  assert.deepEqual(r.sent, ['ok A', 'ok A', 'ok B', 'limited A']);

  // A test run sees A over the limit, B within it, and adds nothing: B is still within afterwards.
  const branch = async (who: string) => (await r.runner.test(info, 't', 'webhook', { who })).steps.find((s) => s.nodeId === 'rl')!.branch;
  assert.equal(await branch('A'), 'false');
  assert.equal(await branch('B'), 'true');
  assert.equal(await branch('B'), 'true');
  await r.runner.execute(info, 't', 'webhook', { who: 'B' });
  assert.deepEqual(r.sent.slice(4), ['ok B'], 'the tests did not use up B\'s second run');
  // A test can force the other branch.
  const forced = await r.runner.test(info, 't', 'webhook', { who: 'C' }, undefined, new Map([['rl', false]]));
  const step = forced.steps.find((s) => s.nodeId === 'rl')!;
  assert.deepEqual([step.branch, step.forced], ['false', true]);
  // Another flow's node with the same id counts on its own.
  const other = rig();
  await other.runner.execute({ ...info, id: 8 }, 't', 'webhook', { who: 'A' });
  assert.deepEqual(other.sent, ['ok A']);
});

test('Rate Limit node: defaults and caps from the editor format', () => {
  const data = (config: object) => normalizeFlowData({ nodes: [{ id: 'r', type: 'rateLimit', config }], edges: [] }).nodes[0].data as any;
  assert.deepEqual(data({}), { nodeType: 'rateLimit', label: 'rateLimit', key: '', limit: 1, windowSeconds: 60 });
  assert.equal(data({ limit: '5', windowSeconds: '10' }).limit, 5);
});
