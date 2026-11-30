/**
 * Stacks that landed, read from recorded answers of rozed-dev/e2e, as `scenarios/landed.ts` asked
 * for them, and with some of those answers refused.
 */

import { GithubClient, RepoRef, Token } from '@lo/github';
import {
  cassette,
  isObject,
  Replay,
  replayFetch,
  type Interaction,
  type Json,
  type ReplayFetch,
} from '@lo/testing';
import { expect, test } from 'vitest';

import {
  holds,
  readStackRecord,
  recordedLinks,
  SETTLES_AFTER,
  STACK_RECORD,
  trunksWith,
  updatesAlong,
  wholeStack,
  type StackRecord,
} from '../src/landed.ts';
import { NO_TRUNKS } from '../src/trunks.ts';

const E2E = new RepoRef('rozed-dev', 'e2e');

function client(fetch: ReplayFetch): GithubClient {
  return new GithubClient({ fetch, token: new Token('gho_FAKE') });
}

/** What's read of #`number`'s stack from `fetch`. */
function read(fetch: ReplayFetch, number: number): Promise<StackRecord> {
  return readStackRecord(client(fetch), E2E, number, NO_TRUNKS);
}

/** The operations asked of `fetch` so far, once each. */
function asked(fetch: ReplayFetch): string[] {
  const names = fetch.seen.flatMap(({ body }) => {
    const sent: Json = JSON.parse(new TextDecoder().decode(body));
    return isObject(sent) && typeof sent['operationName'] === 'string' ? sent['operationName'] : [];
  });
  return [...new Set(names)];
}

/** The stack #`number` is in, as its record has it: each layer, what it sits on, and its state. */
function drawn(record: StackRecord, number = record.number): string[] {
  const trunks = {
    ...NO_TRUNKS,
    defaultBranch: record.defaultBranch ?? undefined,
  };
  const { layers, root } = wholeStack(number, {
    forest: undefined,
    createdAt: () => undefined,
    pulls: record.pulls,
    links: recordedLinks(record.pulls, trunks),
    kept: [],
  });
  return [
    root ?? '',
    ...layers.map((layer) => {
      const state = record.pulls.find((pull) => pull.number === layer.number)?.state ?? '';
      const on = layer.parent === undefined ? '' : ` on #${layer.parent}`;
      return `#${layer.number}${on} ${state}`;
    }),
  ];
}

/** `name`'s answers, with each one to `operation` `status` instead, from its `from`th on. */
function refused(name: string, operation: string, status: number, from = 0): ReplayFetch {
  let index = 0;
  const answers = cassette(name).interactions.map(({ interaction }): Interaction => {
    if (interaction.request.operation !== operation) return interaction;
    index += 1;
    if (index <= from) return interaction;
    return { ...interaction, response: { status, headers: {}, body_text: 'Refused' } };
  });
  return replayFetch(new Replay(name, answers));
}

test('a GitHub stack is whole in one request, merged whole, in part, or closed', async () => {
  const fetch = replayFetch('landed_github_stacks');
  const whole = await read(fetch, 288);
  expect(drawn(whole)).toEqual(['merge/11/base', '#287 merged', '#288 on #287 merged']);
  expect(asked(fetch)).toEqual(['StackRecord']);
  expect(whole).toMatchObject({ defaultBranch: 'main', limited: null, failed: null });
  // The same from its other layer.
  expect(drawn(whole, 287)).toEqual(drawn(whole));
  const part = await read(fetch, 326);
  expect(drawn(part)).toEqual([
    'landed/2/base',
    '#324 merged',
    '#325 on #324 merged',
    '#326 on #325 open',
    '#327 on #326 open',
  ]);
  const closed = await read(fetch, 75);
  expect(drawn(closed)).toEqual(['e4/queued', '#74 closed', '#75 on #74 closed']);
  expect(closed.pulls.find(({ number }) => number === 74)).toMatchObject({
    author: 'rozed-bot',
    head: 'e9f/1',
    nativeStack: { stack: 77, position: 1 },
  });
});

test('a chain is found up and down from any layer, merged and closed', async () => {
  const fetch = replayFetch('landed_chains');
  const merged = await read(fetch, 331);
  expect(drawn(merged)).toEqual([
    'landed/4/base',
    '#330 merged',
    '#331 on #330 merged',
    '#332 on #331 merged',
  ]);
  expect(asked(fetch)).toEqual(['StackRecord', 'StackRecordBelow', 'StackRecordAbove']);
  const part = await read(fetch, 320);
  expect(drawn(part)).toEqual([
    'landed/1/base',
    '#320 merged',
    '#321 on #320 closed',
    '#322 on #321 closed',
    '#323 on #322 open',
  ]);
});

test('a pull request in no stack is alone, and no search is made for one still open', async () => {
  const fetch = replayFetch('landed_chains');
  const merged = await read(fetch, 329);
  expect(merged.pulls.map(({ number }) => number)).toEqual([329]);
  const open = await read(fetch, 19);
  expect(open.pulls.map(({ number }) => number)).toEqual([19]);
});

test('what was found is kept when the rest can’t be read', async () => {
  const record = await read(refused('landed_chains', 'StackRecordAbove', 502, 1), 331);
  expect(record.failed).not.toBeNull();
  expect(record.pulls.map(({ number }) => number)).toEqual(expect.arrayContaining([330, 331]));
  expect(STACK_RECORD.complete?.(record)).toBe(false);
  // The first request says whether there's a stack to look for, so it fails as any read does, and
  // so does one that stops every read.
  await expect(read(refused('landed_chains', 'StackRecord', 502), 331)).rejects.toMatchObject({
    detail: { kind: 'api' },
  });
  await expect(read(refused('landed_chains', 'StackRecordBelow', 401), 331)).rejects.toMatchObject({
    detail: { kind: 'unauthorized' },
  });
});

test('a layer over one that merged with a merge commit still holds it, as GitHub recorded it', async () => {
  const { pulls } = await read(replayFetch('landed_chains'), 331);
  const [first, second, third] = [330, 331, 332].map((number) =>
    pulls.find((pull) => pull.number === number),
  );
  if (!first || !second || !third) throw new Error('not recorded');
  // GitHub lists none of the layer below's commits once its head is in the base branch.
  expect(second.commits).toEqual([second.headOid]);
  expect(second.roots).toEqual([first.headOid]);
  expect(holds(second, first)).toBe(true);
  expect(holds(third, second)).toBe(true);
  expect([first, second, third].map(updatesAlong())).toEqual([false, false, false]);
});

test('a read settles once every layer has been merged or closed for an hour', async () => {
  const fetch = replayFetch('landed_github_stacks');
  const whole = await read(fetch, 288);
  const ended = Math.max(...whole.pulls.map((pull) => pull.endedAt ?? Infinity));
  expect(STACK_RECORD.settled?.(whole, ended + SETTLES_AFTER - 1)).toBe(false);
  expect(STACK_RECORD.settled?.(whole, ended + SETTLES_AFTER)).toBe(true);
  const part = await read(fetch, 326);
  expect(STACK_RECORD.settled?.(part, Infinity)).toBe(false);
  const closed = await read(fetch, 75);
  expect(closed.pulls.map(({ state }) => state)).toContain('closed');
  const left = Math.max(...closed.pulls.map((pull) => pull.endedAt ?? Infinity));
  expect(STACK_RECORD.settled?.(closed, left + SETTLES_AFTER - 1)).toBe(false);
  expect(STACK_RECORD.settled?.(closed, left + SETTLES_AFTER)).toBe(true);
});

test('a protection rule on a branch a layer was on makes it a trunk', () => {
  expect(trunksWith({ ...NO_TRUNKS, protected: ['release'] }, []).protected).toEqual(['release']);
});
