import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUserSetting } from '@ts6/common';

test('channelTreeIdleMinutes takes whole minutes from 1 to 1440 only', () => {
  assert.equal(parseUserSetting('channelTreeIdleMinutes', 5), 5);
  assert.equal(parseUserSetting('channelTreeIdleMinutes', 1), 1);
  assert.equal(parseUserSetting('channelTreeIdleMinutes', 1440), 1440);
  for (const bad of [0, -1, 1441, 2.5, '5', null, undefined, {}]) {
    assert.equal(parseUserSetting('channelTreeIdleMinutes', bad), null, String(bad));
  }
});
