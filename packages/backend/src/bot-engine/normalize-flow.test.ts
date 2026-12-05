import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SWITCH_MAX_CASES } from '@ts6/common';
import { normalizeFlowData } from './normalize-flow.js';

const rankNode = (config: Record<string, unknown>) => normalizeFlowData({ nodes: [{ id: 'r', type: 'action_rankBonus', label: 'Give', config, x: 0, y: 0 }], edges: [] }).nodes[0].data as any;

test('Give Rank Time: an empty or missing client field means the client of the event', () => {
  assert.equal(rankNode({ hours: '1' }).clientDbId, '{{event.client_database_id}}');
  assert.equal(rankNode({ clientDbId: '', hours: '1' }).clientDbId, '{{event.client_database_id}}');
  assert.equal(rankNode({ clientDbId: '  ', hours: '1' }).clientDbId, '{{event.client_database_id}}');
  assert.equal(rankNode({ clientDbId: '42', hours: '1' }).clientDbId, '42');
  assert.deepEqual(rankNode({ clientDbId: '42', hours: '0,5', reason: 'x' }), { actionType: 'rankBonus', label: 'Give', clientDbId: '42', hours: '0,5', reason: 'x' });
});

test('Switch: cases kept in order as text, at most SWITCH_MAX_CASES; case edges keep their handle', () => {
  const flow = normalizeFlowData({
    nodes: [{ id: 's', type: 'switch', label: 'S', config: { cases: ['a == 1', 2, null, ...Array(20).fill('x')] }, x: 0, y: 0 }],
    edges: [{ id: 'e', source: 's', sourcePort: 'case_2', target: 't' }, { id: 'f', source: 's', sourcePort: 'else', target: 'u' }],
  });
  const data = flow.nodes[0].data as any;
  assert.equal(flow.nodes[0].type, 'switch');
  assert.equal(data.cases.length, SWITCH_MAX_CASES);
  assert.deepEqual(data.cases.slice(0, 4), ['a == 1', '2', '', 'x']);
  assert.deepEqual(flow.edges.map((e) => e.sourceHandle), ['case_2', 'else']);
  assert.deepEqual((normalizeFlowData({ nodes: [{ id: 's', type: 'switch', config: {} }], edges: [] }).nodes[0].data as any).cases, []);
});
