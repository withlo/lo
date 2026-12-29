import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { RequestQueue, type ReadPriorityNow } from './queue.ts';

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

/** Moves the clock to `millis` after `start`, 100 ms at a time. */
async function advanceTo(start: number, millis: number): Promise<void> {
  while (performance.now() - start < millis) await vi.advanceTimersByTimeAsync(100);
}

/** Reads through `queue`'s gate as `priority`, one request that `made` answers. */
async function read(
  queue: RequestQueue,
  made: () => Promise<void>,
  priority: ReadPriorityNow = 'foreground',
  { signal, graphql = false }: { signal?: AbortSignal; graphql?: boolean } = {},
): Promise<void> {
  const done = await queue.gate(priority, signal)(graphql);
  try {
    await made();
  } finally {
    done();
  }
}

/** What started, and when, by name, in the order they started. */
function starts(log: Log): Record<string, number> {
  return Object.fromEntries(
    log.toSorted((a, b) => a[1] - b[1]).map(([name, began]) => [name, began]),
  );
}

/** `count` names, `name` and a number from 1, each with when it started. */
function numbered(name: string, count: number, at: number): Record<string, number> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`${name} ${i + 1}`, at]));
}

test('what the screen waits on goes at once, 15 reads and a write together', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  for (let made = 1; made <= 16; made++) {
    void read(queue, request(`read ${made}`, 300, log, start));
  }
  void queue.write(request('write', 300, log, start));
  await advanceTo(start, 1000);
  expect(starts(log)).toEqual({ ...numbered('read', 15, 0), write: 0, 'read 16': 300 });
});

test('GraphQL is asked seven things at once at most, and holds nothing else up', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  // A write has GraphQL's time too, but isn't one of the seven.
  void queue.write(request('write', 300, log, start));
  for (let made = 1; made <= 8; made++) {
    void read(queue, request(`query ${made}`, 300, log, start), 'foreground', { graphql: true });
  }
  for (let page = 1; page <= 5; page++) {
    void read(queue, request(`page ${page}`, 300, log, start));
  }
  await advanceTo(start, 1000);
  expect(starts(log)).toEqual({
    ...numbered('query', 7, 0),
    ...numbered('page', 5, 0),
    write: 0,
    'query 8': 300,
  });
});

test('writes go one at a time, a second after the one before, and wait for no read', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  void read(queue, request('read a', 5000, log, start));
  void queue.write(request('write a', 500, log, start));
  void queue.write(request('write b', 100, log, start));
  await advanceTo(start, 700);
  void queue.write(request('write c', 100, log, start));
  void read(queue, request('read b', 100, log, start));
  await advanceTo(start, 6000);
  expect(starts(log)).toEqual({
    'read a': 0,
    'write a': 0,
    'read b': 700,
    'write b': 1500,
    'write c': 2600,
  });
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

test('what nobody waits on yet leaves places for what the screen waits on', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  for (let made = 1; made <= 6; made++) {
    void read(queue, request(`next ${made}`, 1000, log, start), 'next');
  }
  void read(queue, request('behind a', 1000, log, start), 'background');
  void read(queue, request('behind b', 1000, log, start), 'background');
  await advanceTo(start, 500);
  void read(queue, request('front a', 1000, log, start));
  void read(queue, request('front b', 1000, log, start));
  void read(queue, request('front c', 1000, log, start));
  await advanceTo(start, 5000);
  expect(starts(log)).toEqual({
    'next 1': 0,
    'next 2': 0,
    'next 3': 0,
    'next 4': 0,
    // The other places are free all along, and go to what the screen waits on.
    'front a': 500,
    'front b': 500,
    'front c': 500,
    'next 5': 1000,
    'next 6': 1500,
    // Nothing else waits, and one at a time.
    'behind a': 1500,
    'behind b': 2500,
  });
});

test('a read of many pages waits for its place at each, so what comes meanwhile goes between them', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const list = async () => {
    for (let page = 1; page <= 3; page++) {
      await read(queue, request(`page ${page}`, 1000, log, start), 'background');
    }
  };
  void list();
  await advanceTo(start, 500);
  void read(queue, request('other', 1000, log, start), 'background');
  await advanceTo(start, 5000);
  expect(starts(log)).toEqual({ 'page 1': 0, other: 1000, 'page 2': 2000, 'page 3': 3000 });
});

test('a read goes as its priority stands when a place is free, and counts as it stands too', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  let shown = 'a';
  const tab = (id: string) => () =>
    shown === id ? ('foreground' as const) : ('background' as const);
  void read(queue, request('first', 1000, log, start), 'background');
  void read(queue, request('b 1', 1000, log, start), tab('b'));
  void read(queue, request('b 2', 1000, log, start), tab('b'));
  await advanceTo(start, 500);
  expect(starts(log)).toEqual({});
  // Its tab comes on screen, and the next request there's a place for finds that.
  shown = 'b';
  void read(queue, request('b 3', 1000, log, start), tab('b'));
  await advanceTo(start, 3000);
  expect(starts(log)).toEqual({ first: 0, 'b 1': 500, 'b 2': 500, 'b 3': 500 });
});

test('a request given up on while it waits leaves the queue, and what waited behind it goes', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  for (let made = 1; made <= 5; made++) void read(queue, request(`a ${made}`, 1000, log, start));
  const giveUp = new AbortController();
  const { signal } = giveUp;
  const waiting = read(queue, request('next', 1000, log, start), 'next', { signal });
  const refused = waiting.then(
    () => 'made',
    (error: unknown) => error,
  );
  await advanceTo(start, 500);
  giveUp.abort(new Error('its tab closed'));
  expect(await refused).toEqual(new Error('its tab closed'));
  await advanceTo(start, 3000);
  expect(Object.keys(starts(log))).not.toContain('next');
  expect(vi.getTimerCount()).toBe(0);
  // One given up on before it's asked for is never made either.
  await expect(read(queue, request('late', 1, log, start), 'next', { signal })).rejects.toThrow(
    'its tab closed',
  );
});

test('reads nobody waits on hold off once GraphQL took much of the last minute', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const graphql = { graphql: true };
  // Four at once for 10 s: 40 s of it.
  for (let made = 1; made <= 4; made++) {
    void read(queue, request(`slow ${made}`, 10_000, log, start), 'foreground', graphql);
  }
  await advanceTo(start, 45_000);
  void read(queue, request('behind', 100, log, start), 'background', graphql);
  void read(queue, request('next', 100, log, start), 'next', graphql);
  void read(queue, request('front', 25_000, log, start));
  await advanceTo(start, 75_000);
  const at = starts(log);
  expect(at['front']).toBe(45_000);
  // Once the first four have begun to leave the last minute.
  expect(at['next']).toBeGreaterThan(60_000);
  expect(at['next']).toBeLessThanOrEqual(61_000);
  // And once no more than 20 s is left.
  expect(at['behind']).toBeGreaterThan(65_000);
  expect(at['behind']).toBeLessThanOrEqual(66_000);
});

test('a write, which may be several requests, counts whole', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const graphql = { graphql: true };
  void queue.write(request('write', 60_000, log, start));
  await advanceTo(start, 60_000);
  void read(queue, request('a', 1000, log, start), 'foreground', graphql);
  void read(queue, request('b', 1000, log, start), 'foreground', graphql);
  await advanceTo(start, 65_000);
  expect(starts(log)).toMatchObject({ a: 60_000, b: 61_000 });
});

test('a request GitHub never answers counts no more of GraphQL’s time than one can take', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const graphql = { graphql: true };
  // Five given up on after 15 s each: 50 s of GraphQL's time at most, not 75.
  for (let made = 1; made <= 5; made++) {
    void read(queue, request(`lost ${made}`, 15_000, log, start), 'foreground', graphql);
  }
  await advanceTo(start, 20_000);
  void read(queue, request('a', 1000, log, start), 'foreground', graphql);
  void read(queue, request('b', 1000, log, start), 'foreground', graphql);
  await advanceTo(start, 25_000);
  expect(starts(log)).toMatchObject({ a: 20_000, b: 20_000 });
});

/** Keeps `queue` full of reads the screen waits on, each taking 3 s, until `millis` after `start`. */
function busy(queue: RequestQueue, start: number, millis: number): void {
  const keep = async () => {
    while (performance.now() - start < millis) await read(queue, request('front', 3000, [], start));
  };
  for (let made = 1; made <= 12; made++) void keep();
}

test('a read nobody waits on goes within a minute, however busy the screen is', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  for (let made = 1; made <= 8; made++) {
    void read(queue, request(`behind ${made}`, 3000, log, start), 'background', { graphql: true });
  }
  busy(queue, start, 70_000);
  await advanceTo(start, 70_000);
  const { 'behind 1': first, ...rest } = starts(log);
  // The first came before anything else did.
  expect(first).toBe(0);
  const after = Object.values(rest);
  expect(after).toHaveLength(7);
  expect(Math.min(...after)).toBeGreaterThanOrEqual(30_000);
  expect(Math.max(...after)).toBeLessThan(60_000);
});

test('one that waited long goes every other time while requests go one at a time', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  queue.slow(start + 600_000);
  for (let made = 1; made <= 3; made++) {
    void read(queue, request(`behind ${made}`, 3000, log, start), 'background');
  }
  busy(queue, start, 70_000);
  await advanceTo(start, 70_000);
  // One at a time, 3 s each: with one of the screen's between them.
  expect(starts(log)).toEqual({ 'behind 1': 0, 'behind 2': 30_000, 'behind 3': 36_000 });
});

test('what waited long leaves places for what the screen waits on', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  // One at a time, of 20 s each, until the rest have waited long at 30 s.
  for (let made = 1; made <= 9; made++) {
    void read(queue, request(`behind ${made}`, 20_000, log, start), 'background');
  }
  await advanceTo(start, 31_000);
  for (const name of ['a', 'b', 'c']) void read(queue, request(name, 100, log, start));
  await advanceTo(start, 80_000);
  expect(starts(log)).toMatchObject({ 'behind 2': 20_000, a: 31_000, b: 31_000, c: 31_000 });
  const together = Object.entries(starts(log)).filter(([, began]) => began === 30_000);
  expect(together).toHaveLength(3);
});

test('what nobody waits on never takes GraphQL’s minute from what the screen waits on', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const graphql = { graphql: true };
  // Four at once for 10 s: 40 s of it.
  for (let made = 1; made <= 4; made++) {
    void read(queue, request(`slow ${made}`, 10_000, log, start), 'foreground', graphql);
  }
  await advanceTo(start, 10_000);
  void read(queue, request('behind', 100, log, start), 'background', graphql);
  void read(queue, request('next', 100, log, start), 'next', graphql);
  await advanceTo(start, 59_000);
  void read(queue, request('front', 5000, log, start), 'foreground', graphql);
  await advanceTo(start, 70_000);
  const at = starts(log);
  // Both have waited long since 40 s, and wait on until the first four begin to leave the minute.
  expect(at['next']).toBeGreaterThan(60_000);
  expect(at['next']).toBeLessThanOrEqual(61_000);
  // The one under way counts for the 10 s it may take, not for the few it has.
  expect(at['behind']).toBeGreaterThan(62_000);
  expect(at['behind']).toBeLessThanOrEqual(63_500);
});

test('a list of many pages waits long for each, so it leaves the rest of GraphQL’s time alone', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const graphql = { graphql: true };
  for (let made = 1; made <= 3; made++) {
    void read(queue, request(`slow ${made}`, 10_000, log, start), 'foreground', graphql);
  }
  await advanceTo(start, 10_000);
  const gate = queue.gate('background');
  const list = async () => {
    for (let page = 1; page <= 3; page++) {
      const done = await gate(true);
      await request(`page ${page}`, 10_000, log, start)();
      done();
    }
  };
  void list();
  await advanceTo(start, 130_000);
  const at = starts(log);
  // The first once it has waited long, and each after it once GraphQL took less than 20 s of the
  // last minute.
  expect(at['page 1']).toBe(40_000);
  expect(at['page 2']).toBeGreaterThan(60_000);
  expect(at['page 2']).toBeLessThanOrEqual(71_000);
  expect(at['page 3']).toBeGreaterThan(80_000);
});

test('GraphQL’s reads go one at a time once it took all of the last minute, and nothing else waits for them', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  const graphql = { graphql: true };
  for (let made = 1; made <= 6; made++) {
    void read(queue, request(`slow ${made}`, 10_000, log, start), 'foreground', graphql);
  }
  await advanceTo(start, 10_000);
  void read(queue, request('a', 3000, log, start), 'foreground', graphql);
  void read(queue, request('b', 3000, log, start), 'foreground', graphql);
  await advanceTo(start, 11_000);
  void read(queue, request('rest', 100, log, start), 'background');
  void queue.write(request('write', 100, log, start));
  await advanceTo(start, 16_000);
  expect(starts(log)).toMatchObject({ a: 10_000, b: 13_000, rest: 11_000, write: 11_000 });
});

test('everything goes one at a time for as long as asked', async () => {
  const queue = new RequestQueue(1000);
  const log: Log = [];
  const start = performance.now();
  queue.slow(start + 5000);
  for (const name of ['a', 'b', 'c']) void read(queue, request(name, 3000, log, start));
  await advanceTo(start, 1000);
  void queue.write(request('write', 100, log, start));
  await advanceTo(start, 15_000);
  // The last finds that it's over.
  expect(starts(log)).toEqual({ a: 0, write: 3000, b: 3100, c: 6100 });
  log.length = 0;
  for (const name of ['d', 'e']) void read(queue, request(name, 100, log, start));
  await advanceTo(start, 16_000);
  expect(starts(log)).toEqual({ d: 15_000, e: 15_000 });
});
