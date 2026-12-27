import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { RequestQueue } from './queue.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** What ran, and when it started and finished, in milliseconds from the start. */
type Log = [string, number, number][];

/** A request that takes `takes` milliseconds and logs itself. */
function request(name: string, takes: number, log: Log, start: number): () => Promise<void> {
  return async () => {
    const began = performance.now() - start;
    await new Promise((resolve) => setTimeout(resolve, takes));
    log.push([name, began, performance.now() - start]);
  };
}

/** Runs what's ready without moving the clock. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** Moves the clock to `millis` after `start`, 100 ms at a time. */
async function advanceTo(start: number, millis: number): Promise<void> {
  while (performance.now() - start < millis) await vi.advanceTimersByTimeAsync(100);
}

test('requests run one at a time', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  for (const name of ['a', 'b', 'c']) {
    void queue.read(request(name, 300, log, start));
    await settle();
  }
  await advanceTo(start, 1000);
  expect(log).toEqual([
    ['a', 0, 300],
    ['b', 300, 600],
    ['c', 600, 900],
  ]);
});

test('writes start a second after the previous write', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const send = async (name: string, write: boolean, takes: number) => {
    const made = request(name, takes, log, start);
    void (write ? queue.write(made) : queue.read(made));
    await settle();
  };
  await send('write a', true, 500);
  await send('read', false, 200);
  await advanceTo(start, 700);
  await send('write b', true, 100);
  await send('write c', true, 100);
  await advanceTo(start, 4000);
  expect(log).toEqual([
    ['write a', 0, 500],
    // A read doesn't wait for the spacing.
    ['read', 500, 700],
    // A second after "write a" finished.
    ['write b', 1500, 1600],
    ['write c', 2600, 2700],
  ]);
});

test('reads go on while a write waits out the spacing, and it goes next once that ends', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  void queue.write(request('write a', 100, log, start));
  void queue.write(request('write b', 100, log, start));
  void queue.read(request('poll c', 400, log, start));
  void queue.read(request('poll d', 400, log, start));
  void queue.read(request('poll e', 400, log, start));
  await advanceTo(start, 3000);
  expect(log).toEqual([
    ['write a', 0, 100],
    ['poll c', 100, 500],
    ['poll d', 500, 900],
    // Under way as the spacing ends at 1,100, it finishes first.
    ['poll e', 900, 1300],
    ['write b', 1300, 1400],
  ]);

  // With no read about, it goes as the spacing ends, and a read that comes before then goes at once.
  void queue.write(request('write f', 100, log, start));
  await advanceTo(start, 3200);
  void queue.write(request('write g', 100, log, start));
  await advanceTo(start, 3500);
  void queue.read(request('poll h', 100, log, start));
  await advanceTo(start, 5000);
  expect(log.slice(5)).toEqual([
    ['write f', 3000, 3100],
    ['poll h', 3500, 3600],
    ['write g', 4100, 4200],
  ]);
});

test('a write given up on through the spacing is never made, and the next one still waits it out', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  void queue.write(request('write a', 100, log, start));
  const giveUp = new AbortController();
  const refused = queue.write(request('write b', 100, log, start), giveUp.signal).then(
    () => 'made',
    () => 'refused',
  );
  await advanceTo(start, 500);
  giveUp.abort();
  expect(await refused).toBe('refused');
  expect(vi.getTimerCount()).toBe(0);
  void queue.write(request('write c', 100, log, start));
  await advanceTo(start, 2000);
  expect(log).toEqual([
    ['write a', 0, 100],
    ['write c', 1100, 1200],
  ]);
});

test('a request is made only once it holds the queue', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const made: string[] = [];
  for (const [name, write] of [
    ['write', true],
    ['read', false],
  ] as const) {
    const sent = request(name, 500, log, start);
    const make = () => {
      made.push(name);
      return sent();
    };
    void (write ? queue.write(make) : queue.read(make));
    await settle();
  }
  // The read waits for the write without having been made: a promise would already be running.
  expect(made).toEqual(['write']);
  await advanceTo(start, 1000);
  expect(made).toEqual(['write', 'read']);
  expect(log).toEqual([
    ['write', 0, 500],
    ['read', 500, 1000],
  ]);
});

test('waiting requests run in order writes first', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  for (const [name, write] of [
    ['read a', false],
    ['read b', false],
    ['read c', false],
    ['write d', true],
    ['read e', false],
    ['write f', true],
  ] as const) {
    const made = request(name, 100, log, start);
    void (write ? queue.write(made) : queue.read(made));
    await settle();
  }
  await advanceTo(start, 1000);
  expect(log.map(([name]) => name)).toEqual([
    'read a',
    'write d',
    'write f',
    'read b',
    'read c',
    'read e',
  ]);
});

test('foreground reads go ahead of waiting background reads, behind writes', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  for (const [name, kind] of [
    ['poll a', 'background'],
    ['poll b', 'background'],
    ['open c', 'foreground'],
    ['write d', 'write'],
    ['poll e', 'background'],
    ['open f', 'foreground'],
  ] as const) {
    const made = request(name, 100, log, start);
    void (kind === 'write' ? queue.write(made) : queue.read(made, undefined, kind));
    await settle();
  }
  await advanceTo(start, 1000);
  // The poll under way finishes first: nothing cuts a request short.
  expect(log.map(([name]) => name)).toEqual([
    'poll a',
    'write d',
    'open c',
    'open f',
    'poll b',
    'poll e',
  ]);
});

test('a foreground read given up on while waiting leaves the queue', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  void queue.read(request('poll a', 100, log, start));
  await settle();
  const giveUp = new AbortController();
  const refused = queue.read(request('open b', 100, log, start), giveUp.signal, 'foreground').then(
    () => 'made',
    () => 'refused',
  );
  void queue.read(request('poll c', 100, log, start));
  await settle();
  giveUp.abort();
  await advanceTo(start, 500);
  expect(await refused).toBe('refused');
  expect(log.map(([name]) => name)).toEqual(['poll a', 'poll c']);
});

test('a read is taken as its priority stands when the queue comes free, else in the order it came', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  void queue.read(request('poll a', 100, log, start));
  await settle();
  // Two tabs opening, the first hidden while it waits: the one on screen goes first, and the
  // hidden one waits with the polls, in the order it came.
  let shown = true;
  void queue.read(request('hidden b', 100, log, start), undefined, () =>
    shown ? 'foreground' : 'background',
  );
  void queue.read(request('open c', 100, log, start), undefined, 'foreground');
  void queue.read(request('poll d', 100, log, start));
  shown = false;
  await advanceTo(start, 500);
  expect(log.map(([name]) => name)).toEqual(['poll a', 'open c', 'hidden b', 'poll d']);

  // A tab hidden as its read came, shown again before the queue comes free: it goes ahead of the
  // poll that came before it.
  void queue.read(request('poll e', 100, log, start));
  await settle();
  let again = false;
  void queue.read(request('poll f', 100, log, start));
  void queue.read(request('shown g', 100, log, start), undefined, () =>
    again ? 'foreground' : 'background',
  );
  again = true;
  await advanceTo(start, 900);
  expect(log.map(([name]) => name).slice(4)).toEqual(['poll e', 'shown g', 'poll f']);
});

test('a request given up on while waiting doesnt hold up the rest', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  const first = queue.read(request('first', 100, log, start));
  await settle();
  const giveUp = new AbortController();
  const abandoned = queue.read(request('abandoned', 100, log, start), giveUp.signal);
  const refused = abandoned.then(
    () => 'made',
    () => 'refused',
  );
  await settle();
  const last = queue.read(request('last', 100, log, start));
  await settle();
  giveUp.abort();
  await advanceTo(start, 500);
  await Promise.all([first, last]);
  expect(await refused).toBe('refused');
  expect(log).toEqual([
    ['first', 0, 100],
    ['last', 100, 200],
  ]);
});

test('background reads give way while a foreground read is under way or next, but the poller’s own', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  let ahead = true;
  queue.giveWayWhile(() => ahead);
  // The queue is free between two of the poller's foreground requests: a tab's read waits.
  void queue.read(request('tree a', 100, log, start));
  await settle();
  expect(log).toEqual([]);
  void queue.read(request('page b', 100, log, start), undefined, 'foreground', false);
  void queue.read(request('page c', 100, log, start), undefined, 'foreground', false);
  // A write, and the poller's own poll, go as ever.
  void queue.write(request('write d', 100, log, start));
  void queue.read(request('poll e', 100, log, start), undefined, 'background', false);
  await advanceTo(start, 500);
  expect(log.map(([name]) => name)).toEqual(['page b', 'write d', 'page c', 'poll e']);
  // Once nothing is, the read that gave way goes, before one that came after it.
  ahead = false;
  void queue.read(request('files f', 100, log, start));
  await settle();
  await advanceTo(start, 800);
  expect(log.map(([name]) => name).slice(4)).toEqual(['tree a', 'files f']);
});

test('a next read goes ahead of waiting background reads, polls too, behind foreground ones, and gives way as they do', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  let ahead = false;
  queue.giveWayWhile(() => ahead);
  for (const [name, priority, givesWay] of [
    ['poll a', 'background', false],
    ['poll b', 'background', false],
    ['tree c', 'background', true],
    ['files d', 'next', true],
    ['threads e', 'foreground', true],
  ] as const) {
    void queue.read(request(name, 100, log, start), undefined, priority, givesWay);
    await settle();
  }
  await advanceTo(start, 600);
  expect(log.map(([name]) => name)).toEqual(['poll a', 'threads e', 'files d', 'poll b', 'tree c']);

  // While a foreground read is under way or next, it gives way, as a background read does.
  ahead = true;
  void queue.read(request('files f', 100, log, start), undefined, 'next');
  void queue.read(request('poll g', 100, log, start), undefined, 'background', false);
  await advanceTo(start, 900);
  expect(log.map(([name]) => name).slice(5)).toEqual(['poll g']);
  ahead = false;
  queue.recheck();
  await advanceTo(start, 1100);
  expect(log.map(([name]) => name).slice(5)).toEqual(['poll g', 'files f']);
});

test('a read held behind another waits while it says so, whatever its priority, and goes once it doesnt', async () => {
  const queue = new RequestQueue(0);
  const log: Log = [];
  const start = performance.now();
  let held = true;
  /** A request that takes its turn through `gate`, as a client's do. */
  const gated = (name: string, gate: ReturnType<RequestQueue['gate']>) =>
    void gate().then(async (release) => {
      await request(name, 100, log, start)();
      release();
    });
  gated(
    'older page',
    queue.gate('next', undefined, false, () => held),
  );
  await settle();
  void queue.read(request('poll', 100, log, start), undefined, 'background', false);
  await advanceTo(start, 300);
  // Held, it lets even a poll go ahead of it, and the queue stays free once that's done.
  expect(log.map(([name]) => name)).toEqual(['poll']);
  held = false;
  queue.recheck();
  await advanceTo(start, 500);
  expect(log.map(([name]) => name)).toEqual(['poll', 'older page']);
});
