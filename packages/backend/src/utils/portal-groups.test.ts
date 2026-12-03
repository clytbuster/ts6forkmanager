import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PORTAL_GROUPS_MAX_SELECTED,
  normalizePortalSettings,
  portalDefaults,
  portalGroupChangeProblem,
  portalGroupSelection,
  portalSettingsProblem,
  type PortalSettings,
} from '@ts6/common';
import { ChangeLimiter, grantedRights, groupBlocked, oneAtATime, type ServerGroupFacts } from './portal-groups.js';

test('one change per identity at a time: the next starts after the previous ended, also after a failure', async () => {
  const order: string[] = [];
  const step = (name: string, ms: number, fail = false) => async () => {
    order.push(`${name}+`);
    await new Promise((r) => setTimeout(r, ms));
    order.push(`${name}-`);
    if (fail) throw new Error(name);
    return name;
  };
  const a = oneAtATime(1, step('a', 30, true));
  const b = oneAtATime(1, step('b', 5));
  const other = oneAtATime(2, step('x', 1));
  await assert.rejects(a, /a/);
  assert.equal(await b, 'b');
  await other;
  assert.ok(order.indexOf('b+') > order.indexOf('a-'), order.join(' '));
  assert.ok(order.indexOf('x+') < order.indexOf('a-'), 'another identity does not wait');
});

// The rules of the portal function "Groups" (roadmap #30) without TeamSpeak.

const on = (groups: Record<string, unknown> = {}): PortalSettings =>
  ({ ...portalDefaults(), enabled: true, features: { groups: { enabled: true, groups: [], ...groups } as any } });

test('rules, free on/off: only selectable groups, any number of them', () => {
  const sel = { selectable: [10, 11, 12], maxSelected: 0 };
  assert.equal(portalGroupChangeProblem(sel, [56], 10, true), null, 'positive control');
  assert.equal(portalGroupChangeProblem(sel, [10, 11], 12, true), null, 'no limit');
  assert.equal(portalGroupChangeProblem(sel, [10], 10, false), null);
  assert.equal(portalGroupChangeProblem(sel, [56], 99, true), 'notSelectable');
  assert.equal(portalGroupChangeProblem(sel, [99], 99, false), 'notSelectable', 'a group held but not selectable cannot be dropped here');
});

test('rules, at most N: counts only selectable groups, removing and re-adding a held one stay allowed', () => {
  const sel = { selectable: [10, 11, 12], maxSelected: 2 };
  assert.equal(portalGroupChangeProblem(sel, [56, 10, 77], 11, true), null, 'other groups do not count');
  assert.equal(portalGroupChangeProblem(sel, [10, 11], 12, true), 'limit');
  assert.equal(portalGroupChangeProblem(sel, [10, 11], 11, true), null, 'already held: TeamSpeak answers "already in"');
  assert.equal(portalGroupChangeProblem(sel, [10, 11], 10, false), null, 'dropping is never limited');
  assert.equal(portalGroupChangeProblem({ selectable: [10], maxSelected: 1 }, [], 10, true), null);
});

test('settings of the function: saved strictly, read per entry with defaults', () => {
  assert.equal(portalSettingsProblem(on({ selectable: [10, 11], maxSelected: 2 })), null, 'positive control');
  assert.equal(portalSettingsProblem(on()), null, 'own settings may be missing');
  assert.match(portalSettingsProblem(on({ selectable: [0] }))!, /selectable/);
  assert.match(portalSettingsProblem(on({ selectable: 'x' }))!, /selectable/);
  for (const bad of [-1, 1.5, PORTAL_GROUPS_MAX_SELECTED + 1, '2']) assert.match(portalSettingsProblem(on({ maxSelected: bad }))!, /maxSelected/, String(bad));

  const read = normalizePortalSettings(on({ selectable: [10, 10, 11], maxSelected: 1, extra: 'dropped' }));
  assert.deepEqual(read.features.groups, { enabled: true, groups: [], selectable: [10, 11], maxSelected: 1 });
  assert.deepEqual(portalGroupSelection(normalizePortalSettings(on())), { selectable: [], maxSelected: 0 }, 'defaults');
  // A broken entry drops only this function, never the portal.
  const broken = normalizePortalSettings(on({ maxSelected: -3 }));
  assert.equal(broken.enabled, true);
  assert.deepEqual(broken.features, {});
  assert.deepEqual(portalGroupSelection(portalDefaults()), { selectable: [], maxSelected: 0 });
});

const facts: ServerGroupFacts = { regular: new Map([[10, 'Games'], [56, 'Guest'], [30, 'Staff']]), defaultGroup: 56, protectedIds: new Set([30]) };

test('never selectable: the default group, protected groups, and anything that is not a regular group', () => {
  assert.equal(groupBlocked(facts, 10), null, 'positive control');
  assert.equal(groupBlocked(facts, 56), 'default');
  assert.equal(groupBlocked(facts, 30), 'protected');
  assert.equal(groupBlocked(facts, 2), 'missing', 'a query or template group is not in the regular list');
  assert.equal(groupBlocked(facts, 999), 'missing', 'deleted');
});

test('rights warning: look and own protection are fine, real rights are listed', () => {
  // A fresh group on beta14, measured.
  const fresh = [
    { permsid: 'b_group_is_permanent', permvalue: '1' },
    { permsid: 'i_group_needed_modify_power', permvalue: '100' },
    { permsid: 'i_group_needed_member_add_power', permvalue: '100' },
    { permsid: 'i_group_needed_member_remove_power', permvalue: '100' },
    { permsid: 'i_icon_id', permvalue: '123' },
    { permsid: 'i_group_sort_id', permvalue: '5' },
  ];
  assert.deepEqual(grantedRights(fresh), []);
  const strong = [...fresh, { permsid: 'i_client_kick_from_server_power', permvalue: '50' }, { permsid: 'b_client_ban_create', permvalue: '1' }, { permsid: 'i_client_talk_power', permvalue: '0' }];
  assert.deepEqual(grantedRights(strong), ['i_client_kick_from_server_power', 'b_client_ban_create']);
  assert.deepEqual(grantedRights([{ permsid: 'i_client_needed_kick_from_server_power', permvalue: '75' }]), [], 'a "needed" value protects the member');
});

test('change limit per identity: N in the window, then refused, free again after it; others unaffected', () => {
  const lim = new ChangeLimiter(3, 60_000);
  for (let i = 0; i < 3; i++) assert.equal(lim.take(1, 1000 + i), true);
  assert.equal(lim.take(1, 2000), false);
  assert.equal(lim.take(2, 2000), true, 'another identity');
  assert.equal(lim.take(1, 61_001), true, 'the first one left the window');
});
