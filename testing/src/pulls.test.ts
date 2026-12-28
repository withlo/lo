import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, onTestFinished, test } from 'vitest';

import { isObject, parseJson, readCassette, type Json } from './cassette.ts';
import { startRecordingProxy } from './proxy.ts';
import { onlyPulls } from './pulls.ts';

const LIST = 'https://api.github.com/repos/rozed-dev/e2e/pulls?state=open&per_page=2';
const QUERY = 'query OpenPullRequests($after: String, $merged: Int!) { x }';

const json = (body: Json, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', ...headers },
  });

const read = async (answer: Request | Response) => parseJson(await answer.text());

/**
 * GitHub with open pull requests 9 to 5, two to a page, whose list hasn't changed since one with
 * the ETag `now`; and what it was asked, in order.
 */
function github() {
  const asked: { url: string; variables?: Json; authorization: string | null }[] = [];
  const pages = [[9, 8], [7, 6], [5]];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const authorization = request.headers.get('authorization');
    if (url.pathname === '/graphql') {
      const body = await read(request);
      const variables = (isObject(body) && body['variables']) || null;
      asked.push({ url: url.href, variables, authorization });
      const at = Number((isObject(variables) && variables['after']) || 0);
      const nodes = (pages[at] ?? []).map((number) => ({ number }));
      const pageInfo = { hasNextPage: at < 2, endCursor: String(at + 1) };
      const mergedPullRequests = { nodes: at === 0 ? [{ number: 4 }, { number: 3 }] : [] };
      const repository = {
        pullRequests: { totalCount: 5, pageInfo, nodes },
        mergedPullRequests,
      };
      return json({ data: { rateLimit: { cost: 1 }, repository } });
    }
    asked.push({ url: url.href, authorization });
    if (request.headers.get('if-none-match') === '"now"')
      return new Response(null, { status: 304 });
    if (url.searchParams.has('head')) return json([{ number: 8 }]);
    const at = Number(url.searchParams.get('page') ?? 1);
    const link =
      at < 3
        ? { link: `<${LIST}&page=${at + 1}>; rel="next", <${LIST}&page=3>; rel="last"` }
        : undefined;
    return json(
      (pages[at - 1] ?? []).map((number) => ({ number })),
      { etag: '"now"', ...link },
    );
  };
  return { fetch, asked };
}

const numbersIn = (list: Json | undefined) =>
  Array.isArray(list) ? list.map((each) => isObject(each) && each['number']) : list;

test('answers a list of open pull requests with only those named, from every page, in one', async () => {
  const { fetch, asked } = github();
  const headers = { authorization: 'token t' };
  const response = await onlyPulls(fetch, [5, 8])(LIST, { headers });
  expect(numbersIn(await read(response))).toEqual([8, 5]);
  expect(response.headers.get('link')).toBeNull();
  expect(response.headers.get('etag')).toBe('"now"');
  expect(asked.map(({ url }) => url)).toEqual([LIST, `${LIST}&page=2`, `${LIST}&page=3`]);
  expect(asked.every(({ authorization }) => authorization === 'token t')).toBe(true);
});

test('answers the query for them the same way, and the merged ones it gives with them', async () => {
  const { fetch, asked } = github();
  const response = await onlyPulls(fetch, [3, 5])('https://api.github.com/graphql', {
    method: 'POST',
    body: JSON.stringify({
      query: QUERY,
      operationName: 'OpenPullRequests',
      variables: { after: null, merged: 20 },
    }),
  });
  expect(await response.json()).toEqual({
    data: {
      rateLimit: { cost: 1 },
      repository: {
        pullRequests: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [{ number: 5 }],
        },
        mergedPullRequests: { nodes: [{ number: 3 }] },
      },
    },
  });
  expect(asked.map(({ variables }) => variables)).toEqual([
    { after: null, merged: 20 },
    { after: '1', merged: 0 },
    { after: '2', merged: 0 },
  ]);
});

test('leaves every other answer, and a list that hasn’t changed, as GitHub gave it', async () => {
  const { fetch, asked } = github();
  const cut = onlyPulls(fetch, [5]);
  const ofBranch = `${LIST}&head=rozed-dev%3Amain`;
  expect(numbersIn(await read(await cut(ofBranch)))).toEqual([8]);
  const unchanged = await cut(LIST, { headers: { 'if-none-match': '"now"' } });
  expect(unchanged.status).toBe(304);
  expect(asked).toHaveLength(2);
  expect(onlyPulls(fetch, undefined)).toBe(fetch);
});

test('records what the app then sees, and which pull requests it was cut down to', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'lo-pulls-')), 'cassette');
  onTestFinished(() => rmSync(join(dir, '..'), { recursive: true, force: true }));
  const { fetch: reach } = github();
  const token = 'gho_FAKEBOTTOKENFAKEBOTTOKENFAKEBOTTOKEN';
  const proxy = await startRecordingProxy({ dir, token, fetch: reach, pulls: [8] });
  const response = await fetch(`${proxy.urls.api}/repos/rozed-dev/e2e/pulls?state=open`);
  expect(numbersIn(await read(response))).toEqual([8]);
  await proxy.finish({ description: 'A test.', repo: 'rozed-dev/e2e' });

  const { info, interactions } = readCassette(dir);
  expect(info.pulls).toEqual([8]);
  expect(interactions.map(({ interaction }) => interaction.request.url)).toEqual([
    'https://api.github.com/repos/rozed-dev/e2e/pulls?state=open',
  ]);
  const recorded = interactions[0]?.interaction.response;
  expect(numbersIn(recorded?.body)).toEqual([8]);
  expect(recorded?.headers).not.toHaveProperty('link');
});
