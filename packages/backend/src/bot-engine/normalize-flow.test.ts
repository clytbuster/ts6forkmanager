import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFlowData } from './normalize-flow.js';

const rankNode = (config: Record<string, unknown>) => normalizeFlowData({ nodes: [{ id: 'r', type: 'action_rankBonus', label: 'Give', config, x: 0, y: 0 }], edges: [] }).nodes[0].data as any;

test('Give Rank Time: an empty or missing client field means the client of the event', () => {
  assert.equal(rankNode({ hours: '1' }).clientDbId, '{{event.client_database_id}}');
  assert.equal(rankNode({ clientDbId: '', hours: '1' }).clientDbId, '{{event.client_database_id}}');
  assert.equal(rankNode({ clientDbId: '  ', hours: '1' }).clientDbId, '{{event.client_database_id}}');
  assert.equal(rankNode({ clientDbId: '42', hours: '1' }).clientDbId, '42');
  assert.deepEqual(rankNode({ clientDbId: '42', hours: '0,5', reason: 'x' }), { actionType: 'rankBonus', label: 'Give', clientDbId: '42', hours: '0,5', reason: 'x' });
});
