import test from 'node:test';
import assert from 'node:assert/strict';
import { ExecutionContext } from './context.js';
import { FlowTestTrace } from './flow-test-trace.js';
import { globalVariableUses } from '../utils/global-variable-uses.js';

/** In-memory BotVariable + GlobalVariable tables whose every call yields, like the real database, so runs can interleave. */
function fakeDb() {
  const flowVars: any[] = [];
  const globals: any[] = [];
  const tick = () => new Promise((r) => setImmediate(r));
  const match = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const prisma: any = {
    botVariable: {
      findFirst: async ({ where }: any) => { await tick(); return flowVars.find((r) => match(r, where)) ?? null; },
      findMany: async ({ where }: any) => { await tick(); return flowVars.filter((r) => match(r, where)); },
      update: async ({ where, data }: any) => { await tick(); Object.assign(flowVars.find((r) => r.id === where.id), data); },
      create: async ({ data }: any) => { await tick(); flowVars.push({ id: flowVars.length + 1, ...data }); },
    },
    globalVariable: {
      findFirst: async ({ where }: any) => { await tick(); return globals.find((r) => match(r, where)) ?? null; },
      findMany: async ({ where }: any) => { await tick(); return globals.filter((r) => match(r, where)); },
      upsert: async ({ where, create, update }: any) => {
        await tick();
        const row = globals.find((r) => match(r, where.serverConfigId_virtualServerId_name));
        if (row) Object.assign(row, update); else globals.push({ id: globals.length + 1, ...create });
      },
    },
  };
  return { prisma, flowVars, globals };
}

const ctx = (prisma: any, flowId: number, sid = 1, trace?: FlowTestTrace) =>
  new ExecutionContext(prisma, flowId, 1, 7, sid, 'event', {}, undefined, trace);

test('two flows of one virtual server share a global variable; another virtual server and flow variables do not', async () => {
  const { prisma } = fakeDb();
  await ctx(prisma, 1).setVariable('joins', '5', 'global');
  assert.equal(await ctx(prisma, 2).resolveTemplate('Joins: {{global.joins}}'), 'Joins: 5');
  assert.equal(await ctx(prisma, 2).getVariable('joins', 'global'), '5');
  assert.equal(await ctx(prisma, 2, 2).resolveTemplate('{{global.joins}}'), '', 'virtual server 2 has its own');
  assert.equal(await ctx(prisma, 1).resolveTemplate('{{var.joins}}'), '', 'a flow variable of the same name is another one');
  assert.equal(await ctx(prisma, 2).evaluateCondition('global.joins > 4'), true);
  assert.equal(await ctx(prisma, 2).evaluateCondition('global.joins > 5'), false);
});

test('counting up at the same time loses nothing, for global and flow variables', async () => {
  const { prisma, globals, flowVars } = fakeDb();
  const runs = 40;
  await Promise.all(Array.from({ length: runs }, (_, i) => ctx(prisma, 1 + (i % 2)).incrementVariable('joins', '1', 'global')));
  assert.equal(globals.find((g) => g.name === 'joins').value, String(runs));
  await Promise.all(Array.from({ length: runs }, () => ctx(prisma, 3).incrementVariable('count', '1')));
  assert.equal(flowVars.find((v) => v.name === 'count').value, String(runs));
  // List Membership goes the same way: every added entry is kept.
  await Promise.all(Array.from({ length: 10 }, (_, i) => ctx(prisma, 1).updateVariable('list', (raw) => JSON.stringify([...JSON.parse(raw || '[]'), i]), 'global')));
  assert.equal(JSON.parse(globals.find((g) => g.name === 'list').value).length, 10);
});

test('positive control: the same parallel counting without the lock does lose counts on this fake database', async () => {
  const { prisma, globals } = fakeDb();
  const c = ctx(prisma, 1);
  await c.setVariable('joins', '0', 'global');
  await Promise.all(Array.from({ length: 40 }, async () => {
    const current = Number(await c.getVariable('joins', 'global'));
    await prisma.globalVariable.upsert({ where: { serverConfigId_virtualServerId_name: { serverConfigId: 7, virtualServerId: 1, name: 'joins' } }, create: {}, update: { value: String(current + 1) } });
  }));
  assert.ok(Number(globals[0].value) < 40, `expected lost updates, got ${globals[0].value}`);
});

test('a flow test writes a global variable only into its report', async () => {
  const { prisma, globals } = fakeDb();
  await ctx(prisma, 1).setVariable('joins', '2', 'global');
  const trace = new FlowTestTrace();
  const t = ctx(prisma, 1, 1, trace);
  await t.incrementVariable('joins', '1', 'global');
  assert.equal(await t.resolveTemplate('{{global.joins}}'), '3', 'the test sees its own write');
  assert.equal(await t.evaluateCondition('global.joins == 3'), true);
  assert.equal(globals[0].value, '2', 'the database is untouched');
  assert.deepEqual([...trace.vars], [['global.joins', '3']]);
});

test('"used by": placeholders, expressions and nodes set to global; run-time names are reported', () => {
  const flow = (nodes: any[]) => JSON.stringify({ nodes, edges: [] });
  const uses = globalVariableUses(flow([
    { id: 'a', type: 'action_sendMessage', x: 0, y: 0, config: { message: 'Joins today: {{global.joins_today}}' } },
    { id: 'b', type: 'condition', x: 0, y: 0, config: { expression: 'global.limit > 3' } },
    { id: 'c', type: 'variable', x: 0, y: 0, config: { operation: 'increment', name: 'joins_total', scope: 'global', value: '1' } },
    { id: 'd', type: 'variable', x: 0, y: 0, config: { operation: 'set', name: 'flow_only', value: '1' } },
    { id: 'e', type: 'action_listMembership', x: 0, y: 0, config: { listName: 'ignored', scope: 'global', operation: 'add', value: 'x' } },
  ]));
  assert.deepEqual([...uses.names].sort(), ['ignored', 'joins_today', 'joins_total', 'limit']);
  assert.equal(uses.dynamic, false);
  const dyn = globalVariableUses(flow([{ id: 'c', type: 'variable', x: 0, y: 0, config: { operation: 'set', name: 'seen_{{event.clid}}', scope: 'global', value: '1' } }]));
  assert.equal(dyn.dynamic, true);
  assert.equal(dyn.names.size, 0);
  assert.equal(globalVariableUses('not json').names.size, 0);
});
