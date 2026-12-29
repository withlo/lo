import { expect, test } from 'vitest';

import { askRuns, runsIn, type RunsSeen } from './check-runs.ts';
import { GithubClient } from './client.ts';
import { RepoRef } from './refs.ts';

const COMMIT = 'a'.repeat(40);
const AT = `/repos/rozed-dev/e2e/commits/${COMMIT}/check-runs?status=completed&per_page=1`;

test('a check run is going until it has a conclusion', () => {
  expect(
    runsIn([
      { state: 'QUEUED', count: 1 },
      { state: 'WAITING', count: 1 },
      { state: 'IN_PROGRESS', count: 2 },
      { state: 'PENDING', count: 1 },
      { state: 'SUCCESS', count: 4 },
      { state: 'SKIPPED', count: 3 },
      { state: 'FAILURE', count: 0 },
    ]),
  ).toEqual({ finished: 7, going: 5 });
  expect(runsIn(null)).toEqual({ finished: 0, going: 0 });
});

/** Asks a GitHub that `answers`: each address and ETag it was asked by, and what it came to. */
async function ask(answers: Response[], last?: RunsSeen) {
  const sent: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const { url, headers } = new Request(input, init);
    const etag = headers.get('if-none-match');
    sent.push(url.replace('https://api.github.com', '') + (etag === null ? '' : ` ${etag}`));
    return Promise.resolve(answers.shift() ?? new Response(null, { status: 500 }));
  };
  const client = new GithubClient({ fetch });
  return { sent, seen: await askRuns(client, new RepoRef('rozed-dev', 'e2e'), COMMIT, last) };
}

const counted = (finished: number, headers: Record<string, string>) =>
  new Response(JSON.stringify({ total_count: finished, check_runs: [] }), { headers });

test('how many have finished is asked by the ETag GitHub gave last, where it gave one', async () => {
  const first = await ask([counted(3, { etag: '"a"' })]);
  expect(first).toEqual({ sent: [AT], seen: { commit: COMMIT, finished: 3, etag: '"a"' } });
  const same = await ask([new Response(null, { status: 304 })], first.seen);
  expect(same).toEqual({ sent: [`${AT} "a"`], seen: first.seen });
  const more = await ask([counted(4, { etag: '"b"' })], first.seen);
  expect(more.seen).toEqual({ commit: COMMIT, finished: 4, etag: '"b"' });
  expect((await ask([counted(3, {})])).seen).toBeUndefined();
});

test('once its repository is renamed, it’s asked where GitHub sent Lo', async () => {
  const at = `/repositories/7/commits/${COMMIT}/check-runs?status=completed&per_page=1`;
  const location = `https://api.github.com${at}`;
  const moved = () => new Response(null, { status: 301, headers: { location } });
  const { sent, seen } = await ask([moved(), counted(3, { etag: '"a"' })]);
  expect(sent).toEqual([AT, at]);
  expect((await ask([new Response(null, { status: 304 })], seen)).sent).toEqual([`${at} "a"`]);
  const later = await ask([counted(4, { etag: '"b"' })], seen);
  expect(later.seen).toEqual({ commit: COMMIT, finished: 4, etag: '"b"', at: seen?.at });
});
