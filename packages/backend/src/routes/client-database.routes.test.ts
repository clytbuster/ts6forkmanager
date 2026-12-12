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
import { errorHandler } from '../middleware/error-handler.js';
import { migrationNames } from '../db-migrate.js';
import { clientDatabaseRoutes } from './client-database.routes.js';

// TeamSpeak version and OS of a profile (#527 stage C): live while connected, otherwise from the
// newest connection-journal session on this server, null when neither knows it.

const profiles: Record<number, Record<string, string>> = {
  5: { client_database_id: '5', client_unique_identifier: 'ONLINE=', client_nickname: 'Anna' },
  6: { client_database_id: '6', client_unique_identifier: 'GONE=', client_nickname: 'Ben' },
  7: { client_database_id: '7', client_unique_identifier: 'NEVER=', client_nickname: 'Cleo' },
};
const calls: Array<{ command: string; params: any }> = [];
const ts = {
  execute: async (_sid: number, command: string, params: any = {}) => {
    calls.push({ command, params });
    if (command === 'clientdbinfo') return profiles[params.cldbid] ? [profiles[params.cldbid]] : [];
    if (command === 'clientlist') {
      const row: Record<string, string> = { clid: '42', cid: '3', client_database_id: '5' };
      // Version and platform only come with -info, as on a real server.
      if ('-info' in params) Object.assign(row, { client_version: '6.0.0-beta3 [Build: 1]', client_platform: 'Linux' });
      return [row];
    }
    if (command === 'clientdblist') {
      if ('-count' in params) return [{ cldbid: '7', count: '3' }];
      return [5, 6, 7].map((id) => ({ cldbid: String(id), client_unique_identifier: profiles[id].client_unique_identifier, client_nickname: profiles[id].client_nickname }));
    }
    return [];
  },
};

function freshDatabase(file: string): void {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE _prisma_migrations (migration_name TEXT, finished_at TEXT, rolled_back_at TEXT)');
  for (const m of migrationNames()) db.exec(fs.readFileSync(path.resolve('prisma/migrations', m, 'migration.sql'), 'utf8'));
  const add = db.prepare(`INSERT INTO ConnectionJournalEntry (source, event, result, ip, serverConfigId, virtualServerId, uid, cldbid, clientVersion, clientPlatform, at, leftAt)
    VALUES ('ts', 'ts-session', 'success', '10.0.0.1', ?, ?, ?, ?, ?, ?, ?, ?)`);
  add.run(1, 1, 'GONE=', 6, '3.6.1', 'Windows', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z');
  add.run(1, 1, 'GONE=', 6, '6.0.0-beta2', 'macOS', '2026-12-05T10:00:00.000Z', '2026-12-05T12:30:00.000Z');
  // Newer, but without a version (not reported), on another virtual server, and a web sign-in: all skipped.
  add.run(1, 1, 'GONE=', 6, null, null, '2026-12-06T10:00:00.000Z', null);
  add.run(1, 2, 'GONE=', 6, '9.9.9', 'Android', '2026-12-07T10:00:00.000Z', null);
  db.close();
}

test('version and OS: live while connected, the newest journal session when offline, null without one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts6-clientdb-info-'));
  const dbFile = path.join(dir, 'ts6webui.db');
  freshDatabase(dbFile);
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbFile}` }) });
  let server: http.Server | undefined;
  try {
    const app = express();
    app.locals.prisma = prisma;
    app.locals.connectionPool = { getClient: () => ts };
    app.use((req, _res, next) => { (req as any).user = { id: 1, username: 'testadmin', role: 'admin' }; next(); });
    app.use('/api/servers/:configId/vs/:sid/clients/database', clientDatabaseRoutes);
    app.use(errorHandler);
    server = await new Promise<http.Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/servers/1/vs/1/clients/database`;
    const get = async (url: string) => { const res = await fetch(base + url); assert.equal(res.status, 200, url); return res.json() as Promise<any>; };

    // Online: the live values, no "last seen".
    assert.deepEqual((await get('/5/details')).profile.client, { version: '6.0.0-beta3 [Build: 1]', platform: 'Linux', seenAt: null });
    // Offline: the newest session of this virtual server that has a version; seen = when it left.
    assert.deepEqual((await get('/6/details')).profile.client,
      { version: '6.0.0-beta2', platform: 'macOS', seenAt: Date.parse('2026-12-05T12:30:00.000Z') / 1000 });
    // Never seen by the journal: null, which the dialog words as "not recorded".
    assert.equal((await get('/7/details')).profile.client, null);

    // The list reads it only on request (the page asks while a version or OS column is shown).
    const plain = await get('/list?offset=0&limit=10');
    assert.ok(plain.entries.every((p: any) => !('client' in p)));
    calls.length = 0;
    const withClient = await get('/list?offset=0&limit=10&client=1');
    assert.deepEqual(withClient.entries.map((p: any) => [p.cldbid, p.client?.version ?? null]), [[7, null], [6, '6.0.0-beta2'], [5, '6.0.0-beta3 [Build: 1]']]);
    assert.equal(calls.filter((c) => c.command === 'clientlist').length, 1, 'one live list per block, not one per profile');

    // The lookup goes through the (serverConfigId, virtualServerId, uid) index, not a table scan.
    const plan = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(
      `EXPLAIN QUERY PLAN SELECT uid, MAX(id) FROM ConnectionJournalEntry
       WHERE source = 'ts' AND serverConfigId = 1 AND virtualServerId = 1 AND uid IN ('GONE=', 'NEVER=') AND clientVersion IS NOT NULL GROUP BY uid`);
    assert.match(plan.map((p) => p.detail).join(' | '), /USING INDEX ConnectionJournalEntry_serverConfigId_virtualServerId_uid_idx/);
  } finally {
    server?.close();
    await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
