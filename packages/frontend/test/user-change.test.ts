import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from 'zustand/vanilla';
import { QueryClient } from '@tanstack/react-query';
import { onUserChange } from '../src/lib/user-change.ts';

type State = { accessToken: string | null; user: { id: number; role: string } | null };
const alice = { id: 1, role: 'viewer' };
const bob = { id: 2, role: 'viewer' };

function setup(user: State['user']) {
  const store = createStore<State>()(() => ({ accessToken: user ? 'token' : null, user }));
  let calls = 0;
  const stop = onUserChange(store.subscribe, () => calls++);
  return { store, stop, calls: () => calls };
}

test('logout and a login as someone else count as a change', () => {
  const s = setup(alice);
  s.store.setState({ accessToken: null, user: null });
  assert.equal(s.calls(), 1);

  const t = setup(alice);
  t.store.setState({ accessToken: 'other', user: bob });
  assert.equal(t.calls(), 1);
});

test('a first login, new tokens and a changed role of the same user do not', () => {
  const s = setup(null);
  s.store.setState({ accessToken: 'token', user: alice });
  s.store.setState({ accessToken: 'refreshed' });
  s.store.setState({ user: { ...alice, role: 'admin' } });
  // a logout followed by a logout (e.g. the API client after a refused refresh) is one change
  s.store.setState({ accessToken: null, user: null });
  s.store.setState({ accessToken: null, user: null });
  assert.equal(s.calls(), 1);
});

test('stops listening once unsubscribed', () => {
  const s = setup(alice);
  s.stop();
  s.store.setState({ user: null });
  assert.equal(s.calls(), 0);
});

test('the previous user\'s cache is gone and a request still under way does not refill it', async () => {
  const store = createStore<State>()(() => ({ accessToken: 'token', user: alice }));
  const client = new QueryClient();
  onUserChange(store.subscribe, () => client.clear());

  client.setQueryData(['servers'], ['alice-only']);
  let answer!: (v: string[]) => void;
  const slow = client.fetchQuery({ queryKey: ['servers', 'slow'], queryFn: () => new Promise<string[]>((r) => (answer = r)) });

  store.setState({ accessToken: 'other', user: bob });
  assert.equal(client.getQueryData(['servers']), undefined);

  answer(['alice-late']);
  await slow.catch(() => {}); // cancelled with the cleared query
  assert.equal(client.getQueryData(['servers', 'slow']), undefined);
  assert.equal(client.getQueryCache().getAll().length, 0);
});
