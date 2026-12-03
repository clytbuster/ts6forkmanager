import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { portalDefaults, type PortalSettings } from '@ts6/common';
import { TSApiError, errorHandler } from '../middleware/error-handler.js';
import { signPortalAccess } from '../utils/portal-auth.js';
import { flushChangeLog } from '../utils/change-log.js';
import { portalErrors, portalRoutes } from './portal.routes.js';
import { portalGroupLimiter } from './portal-groups.routes.js';

// The portal function "Groups" (roadmap #30) through the real portal sign-in and rights check, against a
// TeamSpeak stand-in: who can reach it, which groups can be given, the rules, TeamSpeak's answers, the log.

const GAMES = 10, LANG = 11, NEWS = 12, STAFF = 30, GUEST = 56, HIDDEN = 13;
let stored: PortalSettings;
let memberOf: number[];
let failWith: TSApiError | null;
let temporary: number[];
const writes: Array<{ via: string; command: string; params: any }> = [];
const logRows: any[] = [];

const groupRows = () => memberOf.map((sgid) => ({ cldbid: '5', name: `g${sgid}`, sgid: String(sgid) }));
const tsClient = (via: string) => ({
  execute: async (_sid: number, command: string, params: any = {}) => {
    if (command === 'servergrouplist') {
      return [
        { sgid: '2', name: 'Admin Server Query', type: '2' }, { sgid: '5', name: 'Guest', type: '0' },
        { sgid: String(GAMES), name: 'Games', type: '1' }, { sgid: String(LANG), name: 'Deutsch', type: '1' },
        { sgid: String(NEWS), name: 'News', type: '1' }, { sgid: String(STAFF), name: 'Staff', type: '1' },
        { sgid: String(GUEST), name: 'Guest', type: '1' }, { sgid: String(HIDDEN), name: 'Hidden', type: '1' },
      ];
    }
    if (command === 'serverinfo') return [{ virtualserver_name: 'Test VS', virtualserver_default_server_group: String(GUEST) }];
    if (command === 'servergroupsbyclientid') return groupRows();
    if (command === 'servergroupaddclient' || command === 'servergroupdelclient') {
      writes.push({ via, command, params });
      if (failWith) throw failWith;
      const sgid = Number(params.sgid);
      memberOf = command === 'servergroupaddclient' ? [...memberOf, sgid] : memberOf.filter((g) => g !== sgid);
      return [];
    }
    return [];
  },
});
const main = tsClient('main');
const bot = tsClient('bot');

// Identity 1 on virtual server 1 (portal on), identity 2 on virtual server 2 (portal off).
const users: Record<number, any> = {
  1: { id: 1, serverConfigId: 1, sid: 1, uid: 'U=', cldbid: 5, nickname: 'Anna', createdAt: new Date(0), lastLoginAt: new Date(0) },
  2: { id: 2, serverConfigId: 1, sid: 2, uid: 'V=', cldbid: 6, nickname: 'Ben', createdAt: new Date(0), lastLoginAt: new Date(0) },
};
const app = express();
app.use(express.json());
app.locals.prisma = {
  portalUser: { findUnique: async ({ where }: any) => users[where.id] ?? null },
  portalSettings: { findUnique: async ({ where }: any) => ({ settings: JSON.stringify(where.serverConfigId_sid.sid === 1 ? stored : { ...stored, enabled: false }) }) },
  protectedServerGroup: { findMany: async () => [{ sgid: STAFF }] },
  temporaryServerGroup: { findMany: async ({ where }: any) => (where.cldbid === 5 ? temporary.map((sgid) => ({ sgid })) : []) },
  appSetting: { findMany: async () => [] },
  uiChangeLog: { createMany: async ({ data }: any) => { logRows.push(...data); } },
};
app.locals.connectionPool = { tryGetClient: () => main, getClient: () => main, getBotClient: () => bot };
app.use('/api/portal', portalRoutes, portalErrors);
app.use(errorHandler);

const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

const token = signPortalAccess({ id: 1, serverConfigId: 1, sid: 1 });
async function call(method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) {
  const t = opts.token === undefined ? token : opts.token;
  const res = await fetch(base + path, {
    method,
    headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body, text };
}
function reset(groups: Record<string, unknown> = {}, enabled = true) {
  stored = { ...portalDefaults(), enabled: true, features: { groups: { enabled, groups: [], selectable: [GAMES, LANG, NEWS, STAFF, GUEST], maxSelected: 0, ...groups } as any } };
  memberOf = [GUEST];
  failWith = null;
  temporary = [];
  writes.length = 0;
  logRows.length = 0;
  (portalGroupLimiter as any).hits.clear();
}
const names = (r: { body: any }) => r.body.groups.map((g: any) => `${g.name}${g.member ? '*' : ''}${g.temporary ? '(t)' : ''}`);

test('switched off: every route of the function answers 404', async () => {
  reset({}, false);
  for (const [m, p] of [['GET', '/api/portal/groups'], ['PUT', `/api/portal/groups/${GAMES}`], ['DELETE', `/api/portal/groups/${GAMES}`]]) {
    assert.equal((await call(m, p)).status, 404, `${m} ${p}`);
  }
  assert.equal(writes.length, 0);
});

test('without a portal sign-in, with a broken one, or for an identity on another virtual server: refused', async () => {
  reset();
  assert.equal((await call('GET', '/api/portal/groups', { token: null })).status, 401);
  assert.equal((await call('PUT', `/api/portal/groups/${GAMES}`, { token: 'x.y.z' })).status, 401);
  // The token names another virtual server than the identity's.
  assert.equal((await call('PUT', `/api/portal/groups/${GAMES}`, { token: signPortalAccess({ id: 1, serverConfigId: 1, sid: 2 }) })).status, 401);
  // Identity 2 on virtual server 2, whose portal is off.
  assert.equal((await call('PUT', `/api/portal/groups/${GAMES}`, { token: signPortalAccess({ id: 2, serverConfigId: 1, sid: 2 }) })).status, 404);
  assert.equal(writes.length, 0);
});

test('groups named for the function: others get 403', async () => {
  reset({ groups: [77] });
  assert.equal((await call('GET', '/api/portal/groups')).status, 403);
  assert.equal((await call('PUT', `/api/portal/groups/${GAMES}`)).status, 403);
  memberOf = [GUEST, 77];
  assert.equal((await call('GET', '/api/portal/groups')).status, 200, 'positive control');
});

test('the list: ticked groups only, never the default or a protected group, with membership and temporary marks', async () => {
  reset();
  memberOf = [GUEST, LANG];
  temporary = [LANG];
  const r = await call('GET', '/api/portal/groups');
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(names(r), ['Deutsch*(t)', 'Games', 'News']);
  assert.equal(r.body.maxSelected, 0);
});

test('giving and taking a group: only the own database entry, through the Bot Identity, recorded in the change log', async () => {
  reset();
  const add = await call('PUT', `/api/portal/groups/${GAMES}`, { body: { cldbid: 99, sgid: STAFF } });
  assert.equal(add.status, 200, add.text);
  assert.equal(add.body.result, 'changed');
  assert.deepEqual(names(add), ['Deutsch', 'Games*', 'News']);
  assert.deepEqual(writes, [{ via: 'bot', command: 'servergroupaddclient', params: { sgid: GAMES, cldbid: 5 } }], 'the body is ignored');
  const del = await call('DELETE', `/api/portal/groups/${GAMES}`);
  assert.equal(del.status, 200, del.text);
  assert.deepEqual(names(del), ['Deutsch', 'Games', 'News']);
  assert.equal(writes[1].command, 'servergroupdelclient');
  await new Promise((r) => setTimeout(r, 50));
  await flushChangeLog(app.locals.prisma);
  assert.equal(logRows.length, 2);
  assert.deepEqual(
    { username: logRows[0].username, role: logRows[0].role, area: logRows[0].area, method: logRows[0].method, targetId: logRows[0].targetId, userId: logRows[0].userId, status: logRows[0].status, body: logRows[0].body },
    { username: 'Portal: Anna (U=)', role: 'portal', area: 'portal', method: 'PUT', targetId: String(GAMES), userId: null, status: 'ok', body: '{"group":"Games"}' },
  );
  assert.equal(logRows[1].method, 'DELETE');
});

test('not selectable, the default group, a protected group, unknown ids: refused before TeamSpeak is asked', async () => {
  reset();
  for (const sgid of [HIDDEN, GUEST, STAFF, 2, 999]) {
    const r = await call('PUT', `/api/portal/groups/${sgid}`);
    assert.equal(r.status, 403, `${sgid}: ${r.text}`);
    assert.equal(r.body.code, 'NOT_SELECTABLE');
  }
  assert.equal((await call('DELETE', `/api/portal/groups/${GUEST}`)).status, 403, 'not even the default group a client holds');
  for (const bad of ['abc', '0', '-1', '1e3', '12345678901']) assert.equal((await call('PUT', `/api/portal/groups/${bad}`)).status, 400, bad);
  assert.equal(writes.length, 0);
});

test('at most N: one more is refused, dropping and re-taking held ones is fine', async () => {
  reset({ maxSelected: 1 });
  memberOf = [GUEST, GAMES];
  const r = await call('PUT', `/api/portal/groups/${LANG}`);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'LIMIT');
  assert.equal(writes.length, 0);
  assert.equal((await call('DELETE', `/api/portal/groups/${GAMES}`)).status, 200);
  assert.equal((await call('PUT', `/api/portal/groups/${LANG}`)).status, 200, 'positive control');
});

test('at most N holds for requests sent at the same time', async () => {
  reset({ maxSelected: 1 });
  const r = await Promise.all([GAMES, LANG, NEWS].map((g) => call('PUT', `/api/portal/groups/${g}`)));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409, 409], r.map((x) => x.text).join('\n'));
  assert.equal(memberOf.filter((g) => [GAMES, LANG, NEWS].includes(g)).length, 1);
});

test('the change is made but reading the groups afterwards fails: still a success, built from what was known', async () => {
  reset();
  let reads = 0;
  const original = main.execute;
  main.execute = async (sid: number, command: string, params?: any) => {
    // The second read of the client's groups is the one after the change (the first is the check).
    if (command === 'servergroupsbyclientid' && ++reads === 3) throw new TSApiError(-1, 'connect ECONNRESET');
    return original(sid, command, params);
  };
  try {
    const r = await call('PUT', `/api/portal/groups/${GAMES}`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(names(r), ['Deutsch', 'Games*', 'News']);
  } finally { main.execute = original; }
});

test('TeamSpeak said "already in" / "already out": a success with result "already"', async () => {
  reset();
  failWith = new TSApiError(2561, 'duplicate entry');
  const add = await call('PUT', `/api/portal/groups/${GAMES}`);
  assert.equal(add.status, 200, add.text);
  assert.equal(add.body.result, 'already');
  failWith = new TSApiError(2563, 'empty result set');
  const del = await call('DELETE', `/api/portal/groups/${GAMES}`);
  assert.equal(del.status, 200, del.text);
  assert.equal(del.body.result, 'already');
});

test('the giving connection lacks the power (2568): a readable 409 without TeamSpeak\'s text', async () => {
  reset();
  failWith = new TSApiError(2568, 'insufficient client permissions', 'i_group_member_add_power');
  for (const m of ['PUT', 'DELETE']) {
    const r = await call(m, `/api/portal/groups/${GAMES}`);
    assert.equal(r.status, 409, r.text);
    assert.equal(r.body.code, 'GROUP_POWER');
    assert.ok(!r.text.includes('insufficient') && !r.text.includes('i_group'), r.text);
  }
  // Any other TeamSpeak error: the portal's plain 503.
  failWith = new TSApiError(-1, 'connect ECONNREFUSED 10.9.8.7:10080');
  const down = await call('PUT', `/api/portal/groups/${GAMES}`);
  assert.equal(down.status, 503);
  assert.ok(!down.text.includes('10.9.8.7'));
});

test('a running temporary membership is shown but not taken away here', async () => {
  reset();
  memberOf = [GUEST, NEWS];
  temporary = [NEWS];
  const r = await call('DELETE', `/api/portal/groups/${NEWS}`);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'TEMPORARY');
  assert.equal(writes.length, 0);
});

test('too many changes in a minute: 429 until the window has passed', async () => {
  reset();
  for (let i = 0; i < 10; i++) assert.equal((await call(i % 2 ? 'DELETE' : 'PUT', `/api/portal/groups/${GAMES}`)).status, 200, `change ${i + 1}`);
  const r = await call('PUT', `/api/portal/groups/${GAMES}`);
  assert.equal(r.status, 429);
  assert.equal(r.body.code, 'TOO_FAST');
  assert.equal(writes.length, 10);
  assert.equal((await call('GET', '/api/portal/groups')).status, 200, 'reading is not limited');
});
