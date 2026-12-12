import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { VERSION_SIGNS } from './client.js';

// TeamSpeak's public Ed25519 key for client version signs; a sign covers platform + version.
const TS_VERSION_KEY = crypto.createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from('UrN1jX0dBE1vulTNLCoYwrVpfITyo+NBuq/twbf9hLw=', 'base64')]),
  format: 'der',
  type: 'spki',
});

test('every version sign is a valid TeamSpeak signature for its platform', () => {
  for (const [platform, { version, sign }] of Object.entries(VERSION_SIGNS)) {
    const ok = crypto.verify(null, Buffer.from(platform + version), TS_VERSION_KEY, Buffer.from(sign, 'base64'));
    assert.ok(ok, `${platform} ${version}`);
  }
});

test('a sign does not validate for the other platform', () => {
  const { version, sign } = VERSION_SIGNS.Linux;
  assert.equal(crypto.verify(null, Buffer.from('Windows' + version), TS_VERSION_KEY, Buffer.from(sign, 'base64')), false);
});
