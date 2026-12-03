import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';
import { normalizePortalSettings, portalDefaults, type PortalSettings } from '@ts6/common';
import { TSApiError, errorHandler } from '../middleware/error-handler.js';
import { requirePortalFeature } from '../middleware/portal-auth.js';
import { signPortalAccess } from '../utils/portal-auth.js';
import { portalErrors, portalRoutes } from './portal.routes.js';

// The signed-in part of the portal API against a TeamSpeak stand-in: the profile with its functions and
// links, TeamSpeak errors that must not reach the visitor in detail, and the rights check a portal
// function's routes sit behind (stage 2).

const FEATURES = [{ id: 'profile', alwaysOn: true }, { id: 'extra', alwaysOn: false }] as const;

let stored: PortalSettings = { ...portalDefaults(), enabled: true, privacyUrl: 'https://example.org/privacy' };
let groups: Record<string, string>[] = [{ cldbid: '5', name: 'Guest', sgid: '8' }];
let failWith: Error | null = null;
const commands: string[] = [];
const client = {
  execute: async (_sid: number, command: string) => {
    commands.push(command);
    if (failWith) throw failWith;
    if (command === 'clientlist') return [{ clid: '3', cid: '1', client_database_id: '5', client_nickname: 'Anna', client_type: '0', client_unique_identifier: 'U=', client_servergroups: '8' }];
    if (command === 'servergroupsbyclientid') return groups;
    if (command === 'serverinfo') return [{ virtualserver_name: 'Test VS' }];
    return [];
  },
};
const user = { id: 1, serverConfigId: 1, sid: 1, uid: 'U=', cldbid: 5, nickname: 'Anna', createdAt: new Date(0), lastLoginAt: new Date(0) };

const app = express();
app.use(express.json());
let connectionEnabled = true;
let poolClient: typeof client | null = client;
app.locals.prisma = {
  portalUser: { findUnique: async ({ where }: any) => (where.id === 1 ? user : null), update: async () => user },
  portalSettings: {
    findUnique: async () => ({ settings: JSON.stringify(stored) }),
    // The connection's name in the manager is an admin's label; it must never reach the public list.
    findMany: async () => [{ serverConfigId: 1, sid: 1, serverConfig: { enabled: connectionEnabled, name: 'internal-label' } }],
  },
};
app.locals.connectionPool = { tryGetClient: () => poolClient };

// A portal function the way a later task mounts one, with a test list of functions. portalAuth is
// stood in for, so the settings can name the test function (the real list does not have it).
const signedIn = (withSettings = true) => (req: Request, _res: Response, next: NextFunction) => {
  req.portalUser = user as any;
  if (withSettings) req.portalSettings = normalizePortalSettings(stored, FEATURES);
  next();
};
const reached = (req: Request, res: Response) => res.json({ groups: req.portalGroups });
app.use('/test/extra', signedIn(), requirePortalFeature('extra', FEATURES), reached, portalErrors);
app.use('/test/profile', signedIn(), requirePortalFeature('profile', FEATURES), reached, portalErrors);
app.use('/test/unguarded', signedIn(false), requirePortalFeature('extra', FEATURES), reached, portalErrors);
app.use('/api/portal', portalRoutes, portalErrors);
app.use(errorHandler);

const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

const token = signPortalAccess({ id: 1, serverConfigId: 1, sid: 1 });
async function get(path: string): Promise<{ status: number; body: any; text: string }> {
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body, text };
}
const reset = (s: Partial<PortalSettings> = {}) => {
  stored = { ...portalDefaults(), enabled: true, privacyUrl: 'https://example.org/privacy', ...s };
  groups = [{ cldbid: '5', name: 'Guest', sgid: '8' }];
  failWith = null;
  connectionEnabled = true;
  poolClient = client;
};

test('the public server list: TeamSpeak\'s name and the operator links, never the manager\'s own label', async () => {
  reset({ imprintUrl: 'https://example.org/imprint' });
  const ok = await get('/api/portal/servers');
  assert.deepEqual(ok.body, [{ configId: 1, sid: 1, name: 'Test VS', privacyUrl: 'https://example.org/privacy', imprintUrl: 'https://example.org/imprint' }]);
  // TeamSpeak not answering or no WebQuery client: a neutral name.
  failWith = new TSApiError(-1, 'connect ECONNREFUSED 10.9.8.7:10080');
  const down = await get('/api/portal/servers');
  assert.equal(down.body[0].name, 'TeamSpeak #1');
  failWith = null;
  poolClient = null;
  const noClient = await get('/api/portal/servers');
  assert.equal(noClient.body[0].name, 'TeamSpeak #1');
  for (const r of [ok, down, noClient]) assert.ok(!r.text.includes('internal-label') && !r.text.includes('10.9.8.7'), r.text);
  // Portal off or connection disabled: not listed.
  reset({ enabled: false });
  assert.deepEqual((await get('/api/portal/servers')).body, []);
  reset();
  connectionEnabled = false;
  assert.deepEqual((await get('/api/portal/servers')).body, []);
});

test('the profile carries the functions the identity may open and the operator links', async () => {
  reset();
  const r = await get('/api/portal/me');
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.features, ['profile']);
  assert.equal(r.body.privacyUrl, 'https://example.org/privacy');
  assert.equal(r.body.imprintUrl, '');
  assert.equal(r.body.serverName, 'Test VS');
  assert.deepEqual(r.body.groups, [{ sgid: 8, name: 'Guest' }]);
  assert.equal(r.body.online, true);
});

test('a TeamSpeak error reaches the visitor as a plain 503, without TeamSpeak\'s text or the server address', async () => {
  for (const err of [
    new TSApiError(-1, 'connect ECONNREFUSED 10.9.8.7:10080', undefined, 'ECONNREFUSED'),
    new TSApiError(2568, 'insufficient client permissions', 'b_virtualserver_servergroup_client_list'),
  ]) {
    reset();
    failWith = err;
    const r = await get('/api/portal/me');
    assert.equal(r.status, 503, r.text);
    for (const secret of ['10.9.8.7', 'ECONNREFUSED', 'insufficient', 'b_virtualserver', '2568']) assert.ok(!r.text.includes(secret), `${secret} in ${r.text}`);
    const guarded = await get('/test/profile');
    assert.equal(guarded.status, 503, 'also in front of a function');
    assert.ok(!guarded.text.includes('10.9.8.7'));
  }
  reset();
  assert.equal((await get('/api/portal/me')).status, 200, 'positive control');
});

test('a function that is switched off answers 404, whatever the groups', async () => {
  reset();
  assert.equal((await get('/test/extra')).status, 404);
  reset({ features: { extra: { enabled: false, groups: [] } } });
  assert.equal((await get('/test/extra')).status, 404);
});

test('a function switched on: open for the named groups (or everyone the portal lets in), 403 for others', async () => {
  reset({ features: { extra: { enabled: true, groups: [] } } });
  const open = await get('/test/extra');
  assert.equal(open.status, 200, 'no groups named = everyone the portal lets in');
  assert.deepEqual(open.body.groups, [{ sgid: 8, name: 'Guest' }], 'the groups read for the check reach the route');

  reset({ features: { extra: { enabled: true, groups: [9] } } });
  assert.equal((await get('/test/extra')).status, 403);
  groups = [{ cldbid: '5', name: 'Guest', sgid: '8' }, { cldbid: '5', name: 'Member', sgid: '9' }];
  assert.equal((await get('/test/extra')).status, 200, 'member of a named group');

  // The portal's own groups apply on top.
  stored = { ...stored, allowedGroups: [7] };
  assert.equal((await get('/test/extra')).status, 403);
});

test('the groups are read live on every request, so a removed group closes the function at once', async () => {
  reset({ features: { extra: { enabled: true, groups: [9] } } });
  groups = [{ cldbid: '5', name: 'Member', sgid: '9' }];
  commands.length = 0;
  assert.equal((await get('/test/extra')).status, 200);
  groups = [{ cldbid: '5', name: 'Guest', sgid: '8' }];
  assert.equal((await get('/test/extra')).status, 403);
  assert.equal(commands.filter((c) => c === 'servergroupsbyclientid').length, 2);
});

test('the profile needs no switch; a check without the sign-in in front refuses; unknown functions do not mount', async () => {
  reset();
  assert.equal((await get('/test/profile')).status, 200);
  reset({ features: { extra: { enabled: true, groups: [] } } });
  assert.equal((await get('/test/unguarded')).status, 401);
  assert.throws(() => requirePortalFeature('nope', FEATURES), /nope/);
  assert.throws(() => requirePortalFeature('extra'), /extra/, 'the real list has no "extra" yet');
});
