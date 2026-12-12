import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlayQueue } from './queue.js';

const track = (id: string) => ({ id, title: id, filePath: `${id}.mp3`, source: 'local' as const });

function queueOf(...ids: string[]): PlayQueue {
  const q = new PlayQueue();
  q.addMany(ids.map(track));
  return q;
}
const order = (q: PlayQueue) => q.getAll().map((i) => i.id);

test('next() drops the finished track from the queue', () => {
  const q = queueOf('a', 'b', 'c');
  assert.equal(q.next()?.id, 'a');
  assert.deepEqual(order(q), ['a', 'b', 'c']);
  assert.equal(q.index, 0);
  assert.equal(q.next()?.id, 'b');
  assert.deepEqual(order(q), ['b', 'c']);
  q.next();
  assert.equal(q.next(), null); // c finished, nothing left
  assert.deepEqual(order(q), []);
  assert.equal(q.index, -1);
});

test('a song added after the queue ran out plays alone, not after old tracks', () => {
  const q = queueOf('a', 'b');
  q.next(); q.next(); q.next();
  q.insertNext(track('new'));
  assert.deepEqual(order(q), ['new']);
  assert.equal(q.next(), null);
});

test('previous() brings finished tracks back from the hidden history', () => {
  const q = queueOf('a', 'b', 'c');
  q.next(); q.next(); // playing b, a is history
  assert.equal(q.previous()?.id, 'a');
  assert.deepEqual(order(q), ['a', 'b', 'c']);
  assert.equal(q.previous()?.id, 'a'); // no more history: restart current
  assert.deepEqual(order(q), ['a', 'b', 'c']);
});

test('previous() after the queue ran out replays the last track', () => {
  const q = queueOf('a');
  q.next(); q.next();
  assert.equal(q.previous()?.id, 'a');
  assert.equal(q.index, 0);
});

test('playNow pulls a later track to the front, the skipped-over ones stay queued', () => {
  const q = queueOf('a', 'b', 'c', 'd');
  q.next(); // playing a
  assert.equal(q.playNow(3)?.id, 'd');
  assert.deepEqual(order(q), ['d', 'b', 'c']); // a counts as played
  assert.equal(q.next()?.id, 'b');
  assert.equal(q.previous()?.id, 'd');
  assert.equal(q.previous()?.id, 'a');
});

test('playNow with nothing current starts that track', () => {
  const q = queueOf('a', 'b', 'c');
  assert.equal(q.playNow(2)?.id, 'c');
  assert.deepEqual(order(q), ['c', 'a', 'b']);
  assert.equal(q.index, 0);
});

test('playNow on the current track just replays it', () => {
  const q = queueOf('a', 'b');
  q.next();
  assert.equal(q.playNow(0)?.id, 'a');
  assert.deepEqual(order(q), ['a', 'b']);
});

test('playNow and removeAt reject an out-of-range index', () => {
  assert.equal(queueOf('a').playNow(1), null);
  assert.equal(queueOf('a').playNow(-1), null);
  assert.equal(queueOf('a').removeAt(1), null);
});

test('insertNext retires the current track and keeps the rest queued', () => {
  const q = queueOf('a', 'b');
  q.next();
  q.insertNext(track('x'));
  assert.deepEqual(order(q), ['x', 'b']);
  assert.equal(q.previous()?.id, 'a');
});

test('removing the current track does not count the next one as played', () => {
  const q = queueOf('a', 'b', 'c');
  q.next();
  assert.equal(q.removeAt(0)?.id, 'a');
  assert.equal(q.index, -1);
  assert.equal(q.next()?.id, 'b');
});

test('move only reorders upcoming tracks, never past the current one', () => {
  const q = queueOf('a', 'b', 'c');
  q.next();
  assert.equal(q.move(1, 0), false);
  assert.equal(q.move(0, 2), false);
  assert.equal(q.move(2, 1), true);
  assert.deepEqual(order(q), ['a', 'c', 'b']);
});

test('shuffle keeps the current track first, turning it off restores the added order', () => {
  const q = queueOf('a', 'b', 'c', 'd', 'e', 'f');
  q.next();
  q.setShuffle(true);
  assert.equal(order(q)[0], 'a');
  q.add(track('g'));
  assert.equal(order(q)[0], 'a');
  q.setShuffle(false);
  assert.deepEqual(order(q), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
});

test('history is capped', () => {
  const q = queueOf(...Array.from({ length: 60 }, (_, i) => `t${i}`));
  for (let i = 0; i < 60; i++) q.next(); // t59 current, t0..t58 played
  for (let i = 0; i < 60; i++) q.previous();
  assert.equal(order(q).length, 51); // current + the 50 kept in history
  assert.equal(order(q)[0], 't9');
});

test('clear empties queue and history', () => {
  const q = queueOf('a', 'b');
  q.next(); q.next();
  q.clear();
  assert.deepEqual(order(q), []);
  assert.equal(q.previous(), null);
});

test('lengthChange fires when a finished track leaves the queue', () => {
  const q = queueOf('a', 'b');
  const seen: number[] = [];
  q.on('lengthChange', (n) => seen.push(n));
  q.next(); // a becomes current, no length change
  q.next(); // a leaves
  assert.deepEqual(seen, [1]);
});

// --- Fair queue ---
const by = (who: string) => (id: string) => ({ ...track(id), requestedBy: { key: `ts:${who}`, name: who } });
const A = by('A'), B = by('B'), C = by('C');

function fairQueue(): PlayQueue {
  const q = new PlayQueue();
  q.setFair(true);
  return q;
}

test('fair: three requesters with uneven counts take turns', () => {
  const q = fairQueue();
  q.add(A('a1')); q.next(); // a1 playing
  q.add(A('a2')); q.add(A('a3')); q.add(A('a4'));
  q.add(B('b1')); q.add(B('b2'));
  q.add(C('c1'));
  assert.deepEqual(order(q), ['a1', 'b1', 'c1', 'a2', 'b2', 'a3', 'a4']);
});

test('fair: a newcomer plays right after the current round', () => {
  const q = fairQueue();
  q.add(A('a1')); q.next();
  q.add(A('a2')); q.add(B('b1')); q.add(B('b2'));
  assert.deepEqual(order(q), ['a1', 'b1', 'a2', 'b2']);
  q.add(C('c1'));
  assert.deepEqual(order(q), ['a1', 'b1', 'c1', 'a2', 'b2']);
});

test('fair: tracks without requester share one "bot" turn', () => {
  const q = fairQueue();
  q.addMany(['p1', 'p2', 'p3'].map(track)); // e.g. a playlist from a flow
  q.next(); // p1 playing
  q.add(A('a1')); q.add(B('b1'));
  assert.deepEqual(order(q), ['p1', 'a1', 'b1', 'p2', 'p3']);
});

test('fair off keeps the added order (positive control)', () => {
  const q = new PlayQueue();
  q.add(A('a1')); q.next();
  q.add(A('a2')); q.add(A('a3')); q.add(B('b1')); q.add(C('c1'));
  assert.deepEqual(order(q), ['a1', 'a2', 'a3', 'b1', 'c1']);
});

test('fair can be switched on and off on a filled queue', () => {
  const q = new PlayQueue();
  q.add(A('a1')); q.next();
  q.add(A('a2')); q.add(A('a3')); q.add(B('b1')); q.add(C('c1'));
  q.setFair(true);
  assert.deepEqual(order(q), ['a1', 'b1', 'c1', 'a2', 'a3']);
  q.setFair(false);
  assert.deepEqual(order(q), ['a1', 'a2', 'a3', 'b1', 'c1']);
});

test('fair: "play now" still jumps the line', () => {
  const q = fairQueue();
  q.add(A('a1')); q.next();
  q.add(A('a2')); q.add(B('b1'));
  q.insertNext(A('now'));
  assert.equal(q.current?.id, 'now');
  assert.deepEqual(order(q), ['now', 'b1', 'a2']);
});

test('fair + shuffle: each requester only shuffles among their own, rounds stay fair', () => {
  for (let run = 0; run < 50; run++) {
    const q = fairQueue();
    q.add(A('a0')); q.next();
    q.setShuffle(true);
    for (const id of ['a1', 'a2', 'a3']) q.add(A(id));
    for (const id of ['b1', 'b2']) q.add(B(id));
    q.add(C('c1'));
    const who = q.getAll().slice(1).map((i) => i.requestedBy!.name).join('');
    assert.equal(who, 'BCABAA'); // a0 already had A's first turn
    assert.deepEqual(q.getAll().map((i) => i.id).sort(), ['a0', 'a1', 'a2', 'a3', 'b1', 'b2', 'c1']);
  }
});

// --- Music schedule ---
const sched = (id: string) => ({ ...track(id), scheduled: true });

test('schedule switch: the previous entry\'s tracks leave, requests and the current track stay', () => {
  const q = new PlayQueue();
  q.addMany([sched('p1'), sched('p2')]);
  q.next(); // p1 playing
  q.add(A('wish'));
  q.add(sched('p3'));
  q.removeScheduled();
  assert.deepEqual(order(q), ['p1', 'wish']); // p1 plays to its end
  q.addMany([sched('n1'), sched('n2')]);
  assert.deepEqual(order(q), ['p1', 'wish', 'n1', 'n2']);
});

test('schedule switch with nothing scheduled leaves the queue as it is', () => {
  const q = queueOf('a', 'b');
  let changes = 0;
  q.on('lengthChange', () => changes++);
  q.removeScheduled();
  assert.deepEqual(order(q), ['a', 'b']);
  assert.equal(changes, 0);
});

test('schedule tracks in a fair queue take the bot\'s turn among the requests', () => {
  const q = fairQueue();
  q.add(A('a1')); q.next();
  q.add(A('a2'));
  q.addMany([sched('s1'), sched('s2')]);
  assert.deepEqual(order(q), ['a1', 's1', 'a2', 's2']);
});
