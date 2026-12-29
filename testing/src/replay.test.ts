import { beforeAll, describe, expect, test } from 'vitest';

import { isObject, queryHash, type Interaction, type Json } from './cassette.ts';
import { replayFetch, type ReplayFetch } from './fetch.ts';
import { nearestKey, Replay } from './replay.ts';

function interaction(method: string, url: string, status: number, body: string): Interaction {
  return {
    request: { method, url },
    response: { status, headers: { etag: `"${status}"` }, body_text: body },
  };
}

async function get(
  fetch: typeof globalThis.fetch,
  url: string,
  headers: Record<string, string> = {},
): Promise<[status: number, body: string, etag: string | null]> {
  const response = await fetch(url, { headers });
  return [response.status, await response.text(), response.headers.get('etag')];
}

test('serves responses in order then repeats the last', async () => {
  const url = 'https://api.github.com/repos/o/r/pulls/1';
  const fetch = replayFetch(
    new Replay('t', [interaction('GET', url, 200, 'first'), interaction('GET', url, 304, '')]),
  );
  expect(await get(fetch, url)).toEqual([200, 'first', '"200"']);
  expect((await get(fetch, url))[0]).toBe(304);
  expect((await get(fetch, url))[0]).toBe(304);
  expect(fetch.seen).toHaveLength(3);
});

const GRAPHQL = 'https://api.github.com/graphql';

function answered(operation: string, variables: Json, data: Json): Interaction {
  return {
    request: { method: 'POST', url: GRAPHQL, operation, variables },
    response: { status: 200, headers: {}, body: { data } },
  };
}

/** Asks `replay` a GraphQL operation, and reads its answer. */
function askerOf(replay: Replay): (operationName: string, variables: Json) => Promise<unknown> {
  return async (operationName, variables) => {
    const query = `query ${operationName} { x }`;
    const body = JSON.stringify({ query, operationName, variables });
    return (await replay.respond(new Request(GRAPHQL, { method: 'POST', body }))).json();
  };
}

/** What GitHub gives of the layers `ids`, each titled `title`. */
function layers(ids: string[], title: string): Json {
  return { rateLimit: null, nodes: ids.map((id) => ({ __typename: 'PullRequest', id, title })) };
}

test('some of a stack’s layers are answered out of what was recorded of them all, as last written', async () => {
  const ids = ['a', 'b', 'c'];
  const replay = new Replay('t', [
    answered('StackLayers', { ids }, layers(ids, 'before')),
    answered('Close', {}, { closePullRequest: null }),
    answered('StackLayers', { ids }, layers(ids, 'after')),
  ]);
  const ask = askerOf(replay);
  const some = ['c', 'a'];
  expect(await ask('StackLayers', { ids: some })).toEqual({ data: layers(some, 'before') });
  await ask('Close', {});
  expect(await ask('StackLayers', { ids: some })).toEqual({ data: layers(some, 'after') });
  await expect(ask('StackLayers', { ids: ['a', 'd'] })).rejects.toThrow('has no response for');
});

test('a timeline nothing was recorded of is an empty one, and what doesn’t match a recorded one fails', async () => {
  const recorded = { number: 1, last: 100 };
  const replay = new Replay('t', [answered('Timeline', recorded, { repository: null })]);
  const ask = askerOf(replay);
  expect(await ask('Timeline', recorded)).toEqual({ data: { repository: null } });
  expect(await ask('Timeline', { number: 2, last: 100 })).toMatchObject({
    data: { repository: { pullRequest: { body: '', timelineItems: { edges: [] } } } },
  });
  expect(await ask('PullRequestSidebar', { number: 1 })).toMatchObject({
    data: { repository: { pullRequest: { labels: { nodes: [] } } } },
  });
  await expect(ask('Timeline', { number: 1, last: 20 })).rejects.toThrow('has no response for');
});

test('keeps what each request sent', async () => {
  const url = 'https://api.github.com/user';
  const fetch = replayFetch(new Replay('t', [interaction('GET', url, 200, '{}')]));
  await fetch(url, { headers: { Authorization: 'token fake' } });
  const [seen] = fetch.seen;
  expect(seen?.method).toBe('GET');
  expect(seen?.url).toBe(url);
  expect(seen?.headers.get('authorization')).toBe('token fake');
});

test('an unexpected request fails the test', async () => {
  const replay = new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]);
  await expect(replay.respond(new Request('https://api.github.com/other'))).rejects.toThrow(
    'has no response for\n  GET https://api.github.com/other\n' +
      'The nearest recorded request is\n  GET https://api.github.com/user',
  );
});

// The code under test may catch a failed request as it would a network error; the test fails
// anyway, once it ends.
test.fails('an unexpected request fails the test even when the code catches it', async () => {
  const fetch = replayFetch(
    new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]),
  );
  await fetch('https://api.github.com/other').catch(() => undefined);
  expect(fetch.seen).toHaveLength(1);
});

// Made at the top of a module, outside any test.
const atTop = replayFetch(
  new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]),
);

test.fails(
  'an unexpected request fails the test running it, from a fetch made at the top',
  async () => {
    await atTop('https://api.github.com/other').catch(() => undefined);
    expect(atTop.replay.failures).toHaveLength(1);
  },
);

describe('from a fetch made in a beforeAll', () => {
  let shared: ReplayFetch;
  beforeAll(() => {
    shared = replayFetch(
      new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]),
    );
  });

  test.fails('an unexpected request fails the test running it', async () => {
    await shared('https://api.github.com/other').catch(() => undefined);
    expect(shared.replay.failures).toHaveLength(1);
  });

  test('and not the next test', async () => {
    expect((await shared('https://api.github.com/user')).status).toBe(200);
  });
});

test.fails('a request still being answered when its test ends fails the test', () => {
  const fetch = replayFetch(
    new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]),
  );
  void fetch('https://api.github.com/other').catch(() => undefined);
  expect(fetch.replay.failures).toHaveLength(0);
});

// Under test.concurrent, each test passes its own context, so a failure is its test's alone.
describe('under test.concurrent', () => {
  test.concurrent.fails('an unexpected request fails the test that made it', async (context) => {
    const fetch = replayFetch(
      new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]),
      context,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    await fetch('https://api.github.com/other').catch(() => undefined);
    expect(fetch.replay.failures).toHaveLength(1);
  });

  test.concurrent('and not the test beside it', async (context) => {
    const fetch = replayFetch(
      new Replay('t', [interaction('GET', 'https://api.github.com/user', 200, '')]),
      context,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await fetch('https://api.github.com/user')).status).toBe(200);
  });
});

test('a missed write prints the body it sent', async () => {
  const replay = new Replay('t', [
    {
      request: {
        method: 'PUT',
        url: 'https://api.github.com/repos/o/r/pulls/1/merge',
        body_sha256: 'ab',
      },
      response: { status: 200, headers: {} },
    },
  ]);
  const request = new Request('https://api.github.com/repos/o/r/pulls/1/merge', {
    method: 'PUT',
    body: '{"merge_method":"squash"}',
  });
  await expect(replay.respond(request)).rejects.toThrow(
    'The nearest recorded request is\n  PUT https://api.github.com/repos/o/r/pulls/1/merge body=ab\n' +
      'The request sent the body\n  {"merge_method":"squash"}',
  );
});

test('the nearest recorded request is one for the same operation, then the same path', () => {
  const graphql = 'POST https://api.github.com/graphql';
  const recorded = [
    `${graphql} PullRequest variables={"number":1}`,
    `${graphql} PullRequestCheck variables={"number":2}`,
    'GET https://api.github.com/repos/o/r/pulls/1',
    'GET https://api.github.com/repos/o/r/pulls/2?per_page=100',
  ];
  expect(nearestKey(`${graphql} PullRequestCheck variables={"number":1}`, recorded)).toBe(
    recorded[1],
  );
  expect(nearestKey('GET https://api.github.com/repos/o/r/pulls/2', recorded)).toBe(recorded[3]);
  expect(nearestKey('GET https://api.github.com/user', [])).toBeUndefined();
});

function conditional(etag: string): Interaction {
  const recorded = interaction('GET', 'https://api.github.com/repos/o/r', 304, '');
  recorded.request.if_none_match = etag;
  return recorded;
}

test('a conditional request gets the 304 recorded for its etag', async () => {
  const fetch = replayFetch(
    new Replay('t', [
      interaction('GET', 'https://api.github.com/repos/o/r', 200, '{}'),
      conditional('W/"abc"'),
    ]),
  );
  expect((await get(fetch, 'https://api.github.com/repos/o/r'))[0]).toBe(200);
  expect(
    (await get(fetch, 'https://api.github.com/repos/o/r', { 'If-None-Match': 'W/"abc"' }))[0],
  ).toBe(304);
});

test('a wrong etag fails the test', async () => {
  const replay = new Replay('t', [conditional('W/"abc"')]);
  const request = new Request('https://api.github.com/repos/o/r', {
    headers: { 'If-None-Match': 'W/"wrong"' },
  });
  await expect(replay.respond(request)).rejects.toThrow(
    'has no response for\n  GET https://api.github.com/repos/o/r if-none-match=W/"wrong"',
  );
});

function modifiedSince(date: string): Interaction {
  const recorded = interaction('GET', 'https://api.github.com/repos/o/r', 304, '');
  recorded.request.if_modified_since = date;
  return recorded;
}

test('a request modified since gets the 304 recorded for its date', async () => {
  const date = 'Fri, 06 Nov 2026 08:15:07 GMT';
  const fetch = replayFetch(
    new Replay('t', [
      interaction('GET', 'https://api.github.com/repos/o/r', 200, '{}'),
      modifiedSince(date),
    ]),
  );
  expect((await get(fetch, 'https://api.github.com/repos/o/r'))[0]).toBe(200);
  expect(
    (await get(fetch, 'https://api.github.com/repos/o/r', { 'If-Modified-Since': date }))[0],
  ).toBe(304);
});

test('a wrong date fails the test', async () => {
  const replay = new Replay('t', [modifiedSince('Fri, 06 Nov 2026 08:15:07 GMT')]);
  const request = new Request('https://api.github.com/repos/o/r', {
    headers: { 'If-Modified-Since': 'Thu, 05 Nov 2026 00:00:00 GMT' },
  });
  await expect(replay.respond(request)).rejects.toThrow(
    'has no response for\n  GET https://api.github.com/repos/o/r if-modified-since=Thu, 05 Nov 2026 00:00:00 GMT',
  );
});

const RESOURCE = 'https://api.github.com/repos/o/r/pulls/1';
const FIRST = 'Fri, 06 Nov 2026 08:15:07 GMT';
const LATER = 'Sat, 07 Nov 2026 01:04:21 GMT';

/** A state of the resource: its response, with validators, headers a `304` leaves out, and a body. */
const state = (etag: string, modified: string, body: string): Interaction['response'] => ({
  status: 200,
  headers: {
    'content-type': 'application/json',
    etag,
    'last-modified': modified,
    link: '<https://api.github.com/repos/o/r/pulls?page=2>; rel="next"',
    location: 'https://api.github.com/elsewhere',
    'x-github-api-version-selected': '2022-11-28',
    'x-ratelimit-remaining': '4990',
    'x-served-by': 'a server',
  },
  body_text: body,
});

/**
 * A resource's recording: read, asked again with the first state's validator and told it hasn't
 * changed, then asked again the same way and told it has, with new validators. Asked with a time
 * (`poll`), with an ETag, or never.
 */
function changed(poll: 'time' | 'etag' | 'never'): Replay {
  const request: Interaction['request'] = { method: 'GET', url: RESOURCE };
  const asked: Interaction['request'] =
    poll === 'time'
      ? { ...request, if_modified_since: FIRST }
      : poll === 'etag'
        ? { ...request, if_none_match: '"a"' }
        : request;
  return new Replay('t', [
    { request, response: state('"a"', FIRST, 'first') },
    { request: asked, response: { status: 304, headers: { etag: '"a"' } } },
    { request: asked, response: state('"b"', LATER, 'later') },
  ]);
}

/** What `replay` answers a request for the resource sent with `headers`. */
const sends = (replay: Replay, headers: Record<string, string>) =>
  replay.respond(new Request(RESOURCE, { headers }));

test('a poll the recording ended before gets a 304 for the state it left, by its time', async () => {
  const fetch = replayFetch(changed('time'));
  expect(await get(fetch, RESOURCE)).toEqual([200, 'first', '"a"']);
  expect((await get(fetch, RESOURCE, { 'If-Modified-Since': FIRST }))[0]).toBe(304);
  expect(await get(fetch, RESOURCE, { 'If-Modified-Since': FIRST })).toEqual([200, 'later', '"b"']);
  // Never sent while recording: a poll after the answer that gave the new time.
  for (let poll = 0; poll < 2; poll++) {
    const response = await fetch(RESOURCE, { headers: { 'If-Modified-Since': LATER } });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe('');
  }
});

test('a poll the recording ended before gets a 304 for the state it left, by its etag', async () => {
  const fetch = replayFetch(changed('etag'));
  // Weak or strong, and among others.
  for (const sent of ['"b"', 'W/"b"', '"a", W/"b"']) {
    expect((await get(fetch, RESOURCE, { 'If-None-Match': sent }))[0]).toBe(304);
  }
});

test('the etag of the state given last gets a 304 however it was recorded, until the next is given', async () => {
  const replay = changed('time');
  const glance = async (etag: string) => {
    const response = await sends(replay, { 'If-None-Match': etag });
    return [response.status, response.headers.get('etag')];
  };
  await sends(replay, {});
  expect(await glance('"a"')).toEqual([304, '"a"']);
  await sends(replay, { 'If-Modified-Since': FIRST });
  expect(await glance('"a"')).toEqual([304, '"a"']);
  await sends(replay, { 'If-Modified-Since': FIRST });
  expect(await glance('"b"')).toEqual([304, '"b"']);
  await expect(glance('"a"')).rejects.toThrow('has no response for');
});

test('no check run finishes that the last check given doesn’t count, where nothing else was recorded', async () => {
  const head = 'a'.repeat(40);
  const check = (finished: number) => {
    const states = { SUCCESS: finished, FAILURE: 1, IN_PROGRESS: 2, QUEUED: 1 };
    const checkRunCountsByState = Object.entries(states).map(([name, count]) => ({
      state: name,
      count,
    }));
    const checkCounts = { contexts: { checkRunCountsByState } };
    return { repository: { pullRequest: { headRefOid: head, checkCounts } } };
  };
  const replay = new Replay('t', [
    answered('PullRequestCheck', { number: 1 }, check(2)),
    answered('PullRequestCheck', { number: 1 }, check(3)),
  ]);
  const fetch = replayFetch(replay);
  const url = `https://api.github.com/repos/o/r/commits/${head}/check-runs?status=completed&per_page=1`;
  await expect(new Replay('t', []).respond(new Request(url))).rejects.toThrow(
    'has no response for',
  );
  await askerOf(replay)('PullRequestCheck', { number: 1 });
  const [status, body, etag] = await get(fetch, url);
  expect([status, JSON.parse(body)]).toEqual([200, { total_count: 3, check_runs: [] }]);
  expect((await get(fetch, url, { 'If-None-Match': etag! }))[0]).toBe(304);
  await askerOf(replay)('PullRequestCheck', { number: 1 });
  const [again, more] = await get(fetch, url, { 'If-None-Match': etag! });
  expect([again, JSON.parse(more)]).toEqual([200, { total_count: 4, check_runs: [] }]);
});

test('an overview’s text asked for by its path is the one recorded by the ID its tree gives', async () => {
  const repo = 'https://api.github.com/repos/o/r';
  const [commit, sha] = ['a'.repeat(40), 'b'.repeat(40)];
  const replay = new Replay('t', [
    {
      request: { method: 'GET', url: `${repo}/git/trees/${commit}?recursive=1` },
      response: { status: 200, headers: {}, body: { tree: [{ path: 'artifact.md', sha }] } },
    },
    interaction('GET', `${repo}/git/blobs/${sha}`, 200, '## tl;dr'),
  ]);
  const ask = (file: string) => replay.respond(new Request(`${repo}/contents/${file}`));
  const answer = await ask(`artifact.md?ref=${commit}`);
  const content = Buffer.from('## tl;dr').toString('base64');
  expect(answer.status).toBe(200);
  expect(await answer.json()).toMatchObject({ sha, size: 8, encoding: 'base64', content });
  // Another commit's isn't known, nor is any other file.
  for (const file of [`artifact.md?ref=${'c'.repeat(40)}`, `figures/a.svg?ref=${commit}`]) {
    await expect(ask(file)).rejects.toThrow('has no response for');
  }
});

test('what a test says changed since the recording is given once, and hasn’t changed after', async () => {
  const pull = { updated_at: '2026-11-06T08:15:07Z', title: 'A title', comments: 1 };
  const url = 'https://api.github.com/graphql';
  const query = { query: 'query Pull { title }', operationName: 'Pull', variables: {} };
  const replay = new Replay('t', [
    {
      request: { method: 'GET', url: RESOURCE },
      response: { status: 200, headers: { etag: '"a"', 'last-modified': FIRST }, body: pull },
    },
    {
      request: { method: 'POST', url, operation: 'Pull', variables: {} },
      response: { status: 200, headers: {}, body: { title: 'A title' } },
    },
  ]);
  /** Has the resource, or a GraphQL operation's answer, have `fields` from now on. */
  const now = (what: string, fields: { [key: string]: Json }) =>
    replay.now(what, (body) => {
      if (isObject(body)) Object.assign(body, fields);
    });
  const read = async (headers: Record<string, string>) => {
    const response = await sends(replay, headers);
    const body: unknown = response.status === 200 ? await response.json() : undefined;
    return { status: response.status, body, etag: response.headers.get('etag') ?? '' };
  };
  expect(await read({})).toEqual({ status: 200, body: pull, etag: '"a"' });
  now(RESOURCE, { comments: 2 });
  // By its time it hasn't changed, as nothing says it was updated.
  expect((await read({ 'If-Modified-Since': FIRST })).status).toBe(304);
  const second = await read({ 'If-None-Match': '"a"' });
  expect(second).toMatchObject({ status: 200, body: { ...pull, comments: 2 } });
  expect((await read({ 'If-None-Match': second.etag })).status).toBe(304);
  const updated = { updated_at: '2026-11-07T01:04:21Z' };
  now(RESOURCE, updated);
  const third = await read({ 'If-Modified-Since': FIRST });
  expect(third.body).toEqual({ ...pull, comments: 2, ...updated });
  expect((await read({ 'If-Modified-Since': LATER })).status).toBe(304);
  expect((await read({ 'If-None-Match': second.etag })).status).toBe(200);

  now('Pull', { title: 'Another' });
  const asked = new Request(url, { method: 'POST', body: JSON.stringify(query) });
  expect(await (await replay.respond(asked)).json()).toEqual({ title: 'Another' });
  const other = 'https://api.github.com/repos/o/r';
  now(other, {});
  await expect(replay.respond(new Request(other))).rejects.toThrow(`has no GET ${other} to change`);
});

test('that 304 has the headers of one from GitHub', async () => {
  const response = await replayFetch(changed('time'))(RESOURCE, {
    headers: { 'If-Modified-Since': LATER },
  });
  expect(Object.fromEntries(response.headers)).toEqual({
    etag: '"b"',
    'last-modified': LATER,
    'x-github-api-version-selected': '2022-11-28',
    'x-ratelimit-remaining': '4990',
  });
});

test('a poll the recording never sent that way still fails the test', async () => {
  // An ETag where it only polled by time, a time where it only polled by ETag, and any poll of a
  // resource it only read.
  await expect(sends(changed('time'), { 'If-None-Match': '"b"' })).rejects.toThrow(
    'has no response for',
  );
  await expect(sends(changed('etag'), { 'If-Modified-Since': LATER })).rejects.toThrow(
    'has no response for',
  );
  await expect(sends(changed('never'), { 'If-None-Match': '"b"' })).rejects.toThrow(
    'has no response for',
  );
  await expect(sends(changed('never'), { 'If-Modified-Since': LATER })).rejects.toThrow(
    'has no response for',
  );
  await expect(sends(changed('etag'), { 'If-None-Match': '*' })).rejects.toThrow(
    'has no response for',
  );
});

test('a validator of any other state still fails the test', async () => {
  // The first state's, as the recording never sent it, a made-up one, and an old time.
  await expect(sends(changed('etag'), { 'If-None-Match': 'W/"a"' })).rejects.toThrow(
    'has no response for',
  );
  await expect(sends(changed('etag'), { 'If-None-Match': '"c"' })).rejects.toThrow(
    'has no response for',
  );
  await expect(
    sends(changed('time'), { 'If-Modified-Since': 'Thu, 05 Nov 2026 00:00:00 GMT' }),
  ).rejects.toThrow('has no response for');
});

test('a changed query asks for a new recording', async () => {
  const recorded = interaction('POST', 'https://api.github.com/graphql', 200, '{}');
  recorded.request.operation = 'A';
  recorded.request.variables = {};
  recorded.request.query_sha256 = queryHash('query A { old }');
  const replay = new Replay('t', [recorded]);
  const request = new Request('https://api.github.com/graphql', {
    method: 'POST',
    body: '{"query":"query A { new }","operationName":"A","variables":{}}',
  });
  await expect(replay.respond(request)).rejects.toThrow(
    're-record cassette t: the A query changed',
  );
});

test('a recorded cassette replays from its folder', async () => {
  const fetch = replayFetch('rest_pull_conditional');
  const url = 'https://api.github.com/repos/rozed-dev/playground/pulls/1';
  const [status, body, etag] = await get(fetch, url);
  expect(status).toBe(200);
  expect(JSON.parse(body)).toMatchObject({ number: 1 });
  expect(etag).not.toBeNull();
  expect((await get(fetch, url, { 'If-None-Match': etag! }))[0]).toBe(304);
});
