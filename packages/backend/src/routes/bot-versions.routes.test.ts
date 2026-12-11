import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../generated/prisma/client.js';
import { flowDiff } from '@ts6/common';
import { botRoutes } from './bots.routes.js';
import { errorHandler } from '../middleware/error-handler.js';
import { encrypt } from '../utils/crypto.js';
import { migrationNames } from '../db-migrate.js';
import { pruneAllFlowVersions } from '../utils/flow-versions.js';

// Flow version history (#48): a version per save that changes flowData, the diff, restore with the
// save's checks, the retention limit, and the migration's start version.

const node = (id: string, config: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'action_httpRequest', label: id, config, x: 0, y: 0, ...extra });
const flow = (url: string) => ({ nodes: [node('h1', { url, method: 'GET' })], edges: [] });

// --- Diff ----------------------------------------------------------------------------------

// The editor compares two versions with the template update's flowDiff (secrets masked, positions ignored).
test('comparing two versions names added, removed and changed nodes and connections; a moved node is no change', () => {
  const before = {
    nodes: [node('a', { url: 'https://a.example', method: 'GET' }), node('b', { url: 'https://b.example' }), node('gone', {})],
    edges: [{ id: 'e1', source: 'a', sourcePort: 'out', target: 'b' }, { id: 'e2', source: 'b', target: 'gone' }],
  };
  const after = {
    nodes: [node('a', { url: 'https://a.example', method: 'POST' }), node('b', { url: 'https://b.example' }, { x: 50 }), node('new', {})],
    edges: [{ id: 'other-id', source: 'a', sourcePort: 'out', target: 'b' }, { id: 'e3', source: 'b', target: 'new' }],
  };
  const d = flowDiff(before, after);
  assert.deepEqual(d.added.map((n) => n.id), ['new']);
  assert.deepEqual(d.removed.map((n) => n.id), ['gone']);
  assert.deepEqual(d.changed.map((n) => [n.id, n.fields]), [['a', [{ field: 'method', before: 'GET', after: 'POST' }]]]);
  assert.deepEqual([d.edgesAdded, d.edgesRemoved], [1, 1]);
});

// --- Routes against a real database ----------------------------------------------------------

/** `before`: apply only the migrations before the first one whose name matches it. */
function freshDatabase(file: string, before?: RegExp): DatabaseSync {
  const db = new DatabaseSync(file);
  const dir = path.resolve('prisma/migrations');
  db.exec('CREATE TABLE _prisma_migrations (migration_name TEXT, finished_at TEXT, rolled_back_at TEXT)');
  const names = migrationNames();
  const stop = before ? names.findIndex((n) => before.test(n)) : -1;
  for (const m of stop >= 0 ? names.slice(0, stop) : names) {
    db.exec(fs.readFileSync(path.join(dir, m, 'migration.sql'), 'utf8'));
    db.prepare("INSERT INTO _prisma_migrations VALUES (?, '2026-01-01', NULL)").run(m);
  }
  db.prepare("INSERT INTO TsServerConfig (id, name, host, webqueryPort, apiKey, updatedAt) VALUES (1, 'Test', '127.0.0.1', 10080, ?, '2026-01-01')").run(encrypt('k'));
  db.prepare("INSERT INTO User (id, username, displayName, role, updatedAt) VALUES (2, 'testbotop', 'Bot Op', 'bot-operator', '2026-01-01')").run();
  db.prepare('INSERT INTO UserServerAccess (userId, serverConfigId, allVirtualServers) VALUES (2, 1, 1)').run();
  return db;
}

test('the migration gives every existing flow a start version with its current flowData', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts6-versions-mig-'));
  const db = freshDatabase(path.join(dir, 'ts6webui.db'), /_flow_versions$/);
  try {
    const names = migrationNames();
    const under = names.find((n) => /_flow_versions$/.test(n))!;
    db.prepare("INSERT INTO BotFlow (id, name, flowData, serverConfigId, updatedAt) VALUES (7, 'Old', ?, 1, '2026-11-01T10:00:00.000+00:00')").run(JSON.stringify(flow('https://old.example')));
    db.exec(fs.readFileSync(path.resolve('prisma/migrations', under, 'migration.sql'), 'utf8'));
    const rows = db.prepare('SELECT flowId, flowData, source, createdBy, createdAt FROM BotFlowVersion').all() as any[];
    assert.equal(rows.length, 1);
    assert.deepEqual({ ...rows[0] }, { flowId: 7, flowData: JSON.stringify(flow('https://old.example')), source: 'initial', createdBy: null, createdAt: '2026-11-01T10:00:00.000+00:00' });
  } finally { db.close(); }
});

test('saves keep versions, restore puts an old one back with the save checks, retention keeps the newest', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts6-versions-'));
  const dbFile = path.join(dir, 'ts6webui.db');
  freshDatabase(dbFile).close();
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbFile}` }) });
  let server: http.Server | undefined;
  try {
    const app = express();
    app.use(express.json());
    app.locals.prisma = prisma;
    // x-role picks who calls: the admin, or a bot operator with access to server 1.
    app.use((req, _res, next) => {
      (req as any).user = req.headers['x-role'] === 'op' ? { id: 2, username: 'testbotop', role: 'bot-operator' } : { id: 1, username: 'testadmin', role: 'admin' };
      next();
    });
    app.use('/api/bots', botRoutes);
    app.use(errorHandler);
    server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/bots`;
    const send = async (method: string, url: string, body?: unknown, op = false) => {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(op && { 'x-role': 'op' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (res.status === 204 ? null : await res.json()) as any };
    };
    const versions = async (id: number) => (await send('GET', `/${id}/versions`)).body as any[];

    // Create = version 1; a save that changes flowData = a new one, by whom; a name-only or unchanged save = none.
    const created = await send('POST', '/', { name: 'F', serverConfigId: 1, virtualServerId: 1, flowData: flow('https://one.example') });
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.deepEqual((await versions(id)).map((v) => [v.source, v.createdBy]), [['create', 'testadmin']]);
    const saved = await send('PUT', `/${id}`, { flowData: flow('https://two.example') }, true);
    assert.equal(saved.status, 200);
    assert.equal(typeof saved.body.versionId, 'number');
    assert.equal((await send('PUT', `/${id}`, { name: 'Renamed' })).body.versionId, null);
    assert.equal((await send('PUT', `/${id}`, { flowData: flow('https://two.example') })).body.versionId, null);
    let list = await versions(id);
    assert.deepEqual(list.map((v) => [v.source, v.createdBy]), [['save', 'testbotop'], ['create', 'testadmin']], 'newest first');

    // One version with its flowData; a note afterwards; another flow's version is not found.
    const first = list[1];
    const one = await send('GET', `/${id}/versions/${first.id}`);
    assert.equal(one.body.flowData.nodes[0].config.url, 'https://one.example');
    assert.equal((await send('PATCH', `/${id}/versions/${first.id}`, { note: '  before the change ' })).body.note, 'before the change');
    assert.equal((await send('PATCH', `/${id}/versions/${first.id}`, { note: 'x'.repeat(201) })).status, 400);
    const other = (await send('POST', '/', { name: 'G', serverConfigId: 1, flowData: flow('https://g.example') })).body.id;
    assert.equal((await send('GET', `/${other}/versions/${first.id}`)).status, 404);

    // Restore = a new version with the old flowData; the newer ones stay.
    const restored = await send('POST', `/${id}/versions/${first.id}/restore`, {});
    assert.equal(restored.status, 200);
    list = await versions(id);
    assert.deepEqual(list.map((v) => [v.source, v.restoredFrom]), [['restore', first.id], ['save', null], ['create', null]]);
    const stored = await prisma.botFlow.findUniqueOrThrow({ where: { id } });
    assert.equal(JSON.parse(stored.flowData).nodes[0].config.url, 'https://one.example');

    // An approved imported flow: an admin's restore keeps the approval, a bot operator's that changes what it does revokes it.
    const imported = await prisma.botFlow.create({ data: { name: 'Imp', serverConfigId: 1, flowData: JSON.stringify({ ...flow('https://imp.example'), imported: { id: 'x', version: '1.0.0' } }), approvedAt: new Date(), approvedBy: 'testadmin' } });
    await send('PUT', `/${imported.id}`, { flowData: flow('https://seed.example') }); // admin: the stored import mark stays, approval too
    await send('PUT', `/${imported.id}`, { flowData: flow('https://imp2.example') });
    const [, seed] = await versions(imported.id);
    const byAdmin = await send('POST', `/${imported.id}/versions/${seed.id}/restore`, {});
    assert.equal(byAdmin.body.approvalRevoked, undefined);
    assert.ok((await prisma.botFlow.findUniqueOrThrow({ where: { id: imported.id } })).approvedAt);
    const [, newer] = await versions(imported.id);
    const byOp = await send('POST', `/${imported.id}/versions/${newer.id}/restore`, {}, true);
    assert.equal(byOp.body.approvalRevoked, true);
    const after = await prisma.botFlow.findUniqueOrThrow({ where: { id: imported.id } });
    assert.equal(after.approvedAt, null);
    assert.ok(JSON.parse(after.flowData).imported, 'the import mark survives a restore');

    // A restore runs the save's checks: a subflow call into a cycle is refused like a save.
    const empty = { nodes: [], edges: [] };
    const calls = (subflowId: number) => ({ nodes: [{ id: 'c', type: 'subflow_call', label: 'c', config: { subflowId }, x: 0, y: 0 }], edges: [] });
    const sub = (await send('POST', '/', { name: 'S', kind: 'subflow', serverConfigId: 1, flowData: empty })).body.id;
    const sub2 = (await send('POST', '/', { name: 'S2', kind: 'subflow', serverConfigId: 1, flowData: empty })).body.id;
    assert.equal((await send('PUT', `/${sub}`, { flowData: calls(sub2) })).status, 200);
    await send('PUT', `/${sub}`, { flowData: empty });
    assert.equal((await send('PUT', `/${sub2}`, { flowData: calls(sub) })).status, 200);
    const [, callingVersion] = await versions(sub);
    const cycle = await send('POST', `/${sub}/versions/${callingVersion.id}/restore`, {});
    assert.equal(cycle.status, 400);
    assert.equal(cycle.body.code, 'SUBFLOW_CYCLE');

    // Retention: the setting's newest N stay; lowering it prunes every flow at once.
    await prisma.appSetting.create({ data: { key: 'bot_flow_versions_kept', value: '5' } });
    for (let i = 0; i < 7; i++) await send('PUT', `/${id}`, { flowData: flow(`https://r${i}.example`) });
    list = await versions(id);
    assert.equal(list.length, 5);
    assert.equal((await send('GET', `/${id}/versions/${list[0].id}`)).body.flowData.nodes[0].config.url, 'https://r6.example');
    await pruneAllFlowVersions(prisma, 2);
    assert.equal((await versions(id)).length, 2);
    assert.ok((await versions(other)).length <= 2);

    // Deleting the flow deletes its versions.
    assert.equal((await send('DELETE', `/${other}`)).status, 204);
    assert.equal(await prisma.botFlowVersion.count({ where: { flowId: other } }), 0);
  } finally {
    if (server) await new Promise((r) => server!.close(r));
    await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
