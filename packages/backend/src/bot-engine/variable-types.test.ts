import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVariableValue, typedVariableValue, type FlowDefinition, type FlowNode } from '@ts6/common';
import { ExecutionContext, VariableTypeError } from './context.js';
import { FlowTestTrace } from './flow-test-trace.js';
import { FlowRunner } from './flow-runner.js';

/** In-memory BotVariable + GlobalVariable tables (rows keep their type column). */
function fakeDb() {
  const flowVars: any[] = [];
  const globals: any[] = [];
  const match = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const prisma: any = {
    botVariable: {
      findFirst: async ({ where }: any) => flowVars.find((r) => match(r, where)) ?? null,
      findMany: async ({ where }: any) => flowVars.filter((r) => match(r, where)),
      update: async ({ where, data }: any) => { Object.assign(flowVars.find((r) => r.id === where.id), data); },
      create: async ({ data }: any) => { flowVars.push({ id: flowVars.length + 1, type: 'text', ...data }); },
    },
    globalVariable: {
      findFirst: async ({ where }: any) => globals.find((r) => match(r, where)) ?? null,
      findMany: async ({ where }: any) => globals.filter((r) => match(r, where)),
      upsert: async ({ where, create, update }: any) => {
        const row = globals.find((r) => match(r, where.serverConfigId_virtualServerId_name));
        if (row) Object.assign(row, update); else globals.push({ id: globals.length + 1, type: 'text', ...create });
      },
    },
  };
  return { prisma, flowVars, globals };
}
const ctx = (prisma: any, trace?: FlowTestTrace) => new ExecutionContext(prisma, 1, 1, 7, 1, 'event', {}, undefined, trace);
const rejectsType = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: any) => e instanceof VariableTypeError && re.test(e.message));

test('normalize: valid values are stored in one form, invalid ones say why', () => {
  const ok = (v: string, t: any) => { const r = normalizeVariableValue(v, t); assert.ok(r.ok, `${v} as ${t}`); return r.value; };
  const bad = (v: string, t: any) => assert.equal(normalizeVariableValue(v, t).ok, false, `${v} as ${t} should fail`);
  assert.equal(ok('anything {x}', 'text'), 'anything {x}');
  assert.equal(ok(' 42 ', 'number'), '42');
  assert.equal(ok('1e3', 'number'), '1000');
  assert.equal(ok('-0.5', 'number'), '-0.5');
  for (const v of ['abc', '', ' ', 'Infinity', '1,5']) bad(v, 'number');
  for (const v of ['true', 'Ja', 'yes', '1', 'on']) assert.equal(ok(v, 'boolean'), 'true');
  for (const v of ['false', 'NEIN', 'no', '0', 'off']) assert.equal(ok(v, 'boolean'), 'false');
  bad('vielleicht', 'boolean');
  assert.equal(ok('[ "a", 1 ]', 'list'), '["a",1]');
  for (const v of ['{"a":1}', 'a,b', '']) bad(v, 'list');
  assert.equal(ok('{ "a": [1] }', 'json'), '{"a":[1]}');
  bad('{a:1}', 'json');
  // How conditions see them; text keeps the old rule (empty is 0).
  assert.equal(typedVariableValue('true', 'boolean'), true);
  assert.deepEqual(typedVariableValue('["a"]', 'list'), ['a']);
  assert.equal(typedVariableValue('7', 'text'), 7);
  assert.equal(typedVariableValue('', 'text'), 0);
});

test('a typed flow variable: a fitting write is stored, a wrong one throws and changes nothing', async () => {
  const { prisma, flowVars } = fakeDb();
  const c = ctx(prisma);
  await c.setVariable('count', '5', 'flow', 'number');
  assert.deepEqual([flowVars[0].value, flowVars[0].type], ['5', 'number']);
  await rejectsType(c.setVariable('count', 'abc', 'flow', 'number'), /'count' \(number\): expected a number, got "abc"/);
  assert.equal(flowVars[0].value, '5', 'unchanged after the failed write');
  await c.incrementVariable('count', '2', 'flow', 'number');
  assert.equal(flowVars[0].value, '7');
  await rejectsType(c.incrementVariable('count', 'x', 'flow', 'number'), /expected a number to add/);
  await c.setVariable('on', 'Ja', 'flow', 'boolean');
  assert.equal(await c.getVariable('on'), 'true');
  await c.setVariable('items', '[]', 'flow', 'list');
  await c.appendVariable('items', 'a', 'flow', 'list');
  await c.appendVariable('items', 'b', 'flow', 'list');
  assert.equal(await c.getVariable('items'), '["a","b"]');
  await rejectsType(c.incrementVariable('items', '1', 'flow', 'list'), /only a number can be increased/);
  await rejectsType(c.appendVariable('cfg', 'x', 'flow', 'json'), /only text and lists can be appended to/);
  // Conditions see the types.
  assert.equal(await c.evaluateCondition('var.count == 7 and var.on == true and length(var.items) == 2'), true);
});

test('positive control: text (the default) stays as forgiving as before', async () => {
  const { prisma } = fakeDb();
  const c = ctx(prisma);
  await c.setVariable('t', 'abc');
  await c.incrementVariable('t', 'x'); // not a number: counts as 0, as before types
  assert.equal(await c.getVariable('t'), '0');
  await c.appendVariable('t', 'z');
  assert.equal(await c.getVariable('t'), '0z');
});

test('a global variable keeps its stored type; the node type only applies when the write creates it', async () => {
  const { prisma, globals } = fakeDb();
  const c = ctx(prisma);
  await c.setVariable('limit', '3', 'global', 'number'); // created as number
  assert.equal(globals[0].type, 'number');
  await rejectsType(c.setVariable('limit', 'abc', 'global', 'text'), /'limit' \(number\)/);
  await rejectsType(c.setVariable('limit', 'abc', 'global'), /'limit' \(number\)/);
  assert.equal(globals[0].value, '3');
  await c.setVariable('limit', '4', 'global', 'list'); // the node's other type does not change it
  assert.deepEqual([globals[0].value, globals[0].type], ['4', 'number']);
});

test('a flow test checks types too and reports them', async () => {
  const { prisma, flowVars } = fakeDb();
  const trace = new FlowTestTrace();
  const c = ctx(prisma, trace);
  await c.setVariable('n', '2', 'flow', 'number');
  await rejectsType(c.setVariable('n', 'x', 'flow', 'number'), /expected a number/);
  assert.equal(flowVars.length, 0, 'nothing stored');
  const report = trace.fill({ variables: [], temp: [] } as any, new Map());
  assert.deepEqual(report.variables, [{ name: 'n', before: '', after: '2', type: 'number' }]);
});

// --- In a run: the Variable node's error output ---

const node = (id: string, type: string, data: object): FlowNode => ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data } } as any);
function flow(withErrorEdge: boolean): FlowDefinition {
  return {
    nodes: [
      node('t', 'trigger', { triggerType: 'webhook', webhookPath: 'x', method: 'POST' }),
      node('v', 'variable', { nodeType: 'variable', operation: 'set', variableName: 'count', varType: 'number', value: '{{event.amount}}' }),
      node('ok', 'action', { actionType: 'poke', message: 'stored' }),
      node('err', 'action', { actionType: 'poke', message: 'bad: {{temp.lastError}}' }),
    ],
    edges: [{ id: 'a', source: 't', target: 'v' }, { id: 'b', source: 'v', target: 'ok' },
      ...(withErrorEdge ? [{ id: 'c', source: 'v', target: 'err', sourceHandle: 'error' }] : [])],
  };
}
function rig(flowData: FlowDefinition) {
  const pokes: string[] = [];
  const send = async (_sid: number, command: string, params?: any) => {
    if (command === 'clientpoke') pokes.push(params.msg);
    return command === 'whoami' ? [{ client_id: '1', client_channel_id: '1' }] : [];
  };
  const status: string[] = [];
  const row = async ({ data }: any = {}) => { if (data?.status) status.push(data.status); return { id: 1, startedAt: new Date(), ...data }; };
  const { prisma: vars, flowVars } = fakeDb();
  const prisma = { ...vars, botExecution: { create: row, update: row, updateMany: row }, botExecutionLog: { create: row } };
  const info = { id: 1, name: 'types', serverConfigId: 7, virtualServerId: 1, flowData };
  const runner = new FlowRunner(prisma as any, { getBotClient: () => ({ execute: send, executePost: send }) } as any, { clients: new Set() } as any, () => info);
  return { runner, info, pokes, status, flowVars };
}

test('wrong type with the error output wired: the run goes on there with temp.lastError', async () => {
  const r = rig(flow(true));
  await r.runner.execute(r.info, 't', 'webhook', { amount: 'lots', clid: '3' });
  assert.equal(r.pokes.length, 1);
  assert.match(r.pokes[0], /^bad: Variable 'count' \(number\): expected a number/);
  assert.equal(r.flowVars.length, 0);
  assert.equal(r.status.at(-1), 'completed');
});

test('wrong type without an error output: the run fails; a fitting value goes on normally (positive control)', async () => {
  const bad = rig(flow(false));
  await bad.runner.execute(bad.info, 't', 'webhook', { amount: 'lots', clid: '3' });
  assert.equal(bad.pokes.length, 0);
  assert.equal(bad.status.at(-1), 'failed');
  const good = rig(flow(true));
  await good.runner.execute(good.info, 't', 'webhook', { amount: '12', clid: '3' });
  assert.deepEqual(good.pokes, ['stored']);
  assert.equal(good.flowVars[0].value, '12');
});
