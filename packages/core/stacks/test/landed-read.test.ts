/**
 * How far a read of a stack looks for layers, and by what name, against a GitHub that answers as it
 * can't be made to: without end, with more than a page, and for a repository that was renamed.
 */

import { GithubClient, RepoRef, Token } from '@lo/github';
import { isObject, type Json } from '@lo/testing';
import { expect, test } from 'vitest';

import { MAX_REQUESTS, readStackRecord, type StackRecord } from '../src/landed.ts';
import { NO_TRUNKS } from '../src/trunks.ts';

type Variables = Record<string, Json>;

/** A pull request as GitHub answers it: #`number` from `head` into `base`, merged at its minute. */
function answered(number: number, base: string, head: string, more: Variables = {}): Variables {
  const at = new Date(Date.UTC(2026, 10, 1, 0, number)).toISOString();
  return {
    __typename: 'PullRequest',
    id: `PR_${number}`,
    number,
    state: 'MERGED',
    isDraft: false,
    title: `#${number}`,
    author: { __typename: 'User', login: 'rozed-bot' },
    createdAt: '2026-11-01T00:00:00Z',
    mergedAt: at,
    closedAt: at,
    baseRefName: base,
    baseRefOid: `${base}-tip`,
    baseRef: null,
    headRefName: head,
    headRefOid: `${head}-head`,
    isCrossRepository: false,
    mergeCommit: null,
    commits: {
      nodes: [{ commit: { oid: `${head}-head`, parents: { nodes: [{ oid: `${base}-tip` }] } } }],
    },
    moves: { nodes: [] },
    stackEntry: null,
    broughtBy: { nodes: [] },
    repository: { nameWithOwner: 'vercel/next.js' },
    ...more,
  };
}

const NONE = { totalCount: 0, nodes: [] };
const END = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };

/** What a GitHub answers each operation, given what it's asked with. */
interface Answers {
  own?: (variables: Variables) => Json;
  below?: (variables: Variables) => Record<string, Json>;
  above?: (variables: Variables) => Record<string, Json>;
}

/** What's read of #2's stack, from a GitHub that answers as `answers` say, and what it was asked. */
async function read(answers: Answers): Promise<{
  record: StackRecord;
  asked: { operation: string; variables: Variables }[];
  asides: number[];
}> {
  const asked: { operation: string; variables: Variables }[] = [];
  const fetch: typeof globalThis.fetch = (_input, init) => {
    const sent: Json = JSON.parse(typeof init?.body === 'string' ? init.body : '');
    if (!isObject(sent) || !isObject(sent['variables'])) throw new Error('not a query');
    const operation = sent['operationName'];
    const variables = sent['variables'];
    if (typeof operation !== 'string') throw new Error('no operation');
    asked.push({ operation, variables });
    const own = answers.own?.(variables) ?? answered(2, 'a', 'b');
    const repository = { nameWithOwner: 'vercel/next.js' };
    const data = {
      rateLimit: {
        cost: 1,
        limit: 5000,
        remaining: 4000,
        used: 1000,
        resetAt: '2026-11-30T00:00:00Z',
      },
      ...(operation === 'StackRecord'
        ? { repository: { ...repository, defaultBranchRef: { name: 'canary' }, pullRequest: own } }
        : operation === 'StackRecordBelow'
          ? {
              repository: {
                ...repository,
                b0: NONE,
                b1: NONE,
                b2: NONE,
                b3: NONE,
                b4: NONE,
                ...answers.below?.(variables),
              },
              nodes: [],
            }
          : {
              repository: { ...repository, pullRequests: NONE },
              search: END,
              ...answers.above?.(variables),
            }),
    };
    return Promise.resolve(
      new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } }),
    );
  };
  const client = new GithubClient({ fetch, token: new Token('gho_FAKE') });
  /** What was asked as it went aside. */
  const asides: number[] = [];
  const repo = new RepoRef('zeit', 'next.js');
  const record = await readStackRecord(client, repo, 2, NO_TRUNKS, () => asides.push(asked.length));
  return { record, asked, asides };
}

test('it searches by the name GitHub has for the repository now, a short page at a time', async () => {
  const { asked } = await read({});
  const searched = asked.find(({ operation }) => operation === 'StackRecordAbove')?.variables;
  expect(searched?.['search']).toMatch(/^repo:vercel\/next\.js /);
  expect(searched?.['first']).toBe(25);
});

test('a search without end, or that goes on with nothing, stops, and says some may be missing', async () => {
  const empty = await read({
    above: () => ({ search: { pageInfo: { hasNextPage: true, endCursor: 'next' }, nodes: [] } }),
  });
  expect(empty.asked.length).toBeLessThan(5);
  expect(empty.record).toMatchObject({ limited: 'layers', failed: null });
  // One pull request a page, none of them a layer.
  const thin = await read({
    above: () => ({
      search: {
        pageInfo: { hasNextPage: true, endCursor: 'next' },
        nodes: [answered(900, 'canary', 'other')],
      },
    }),
  });
  expect(thin.asked).toHaveLength(MAX_REQUESTS);
  expect(thin.record).toMatchObject({ limited: 'layers', failed: null });
  // Full pages reach how many pull requests are searched first, which is what it says.
  const full = await read({
    above: () => ({
      search: {
        pageInfo: { hasNextPage: true, endCursor: 'next' },
        nodes: Array.from({ length: 25 }, () => answered(900, 'canary', 'other')),
      },
    }),
  });
  expect(full.asked.filter(({ operation }) => operation === 'StackRecordAbove')).toHaveLength(12);
  expect(full.record.limited).toBe('searched');
});

/** `list` from branch `a`, wherever `variables` ask about it, and none from any other. */
function fromA(variables: Variables, list: Variables): Record<string, Json> {
  return Object.fromEntries(
    ['b0', 'b1', 'b2', 'b3', 'b4'].map((key) => [key, variables[key] === 'a' ? list : NONE]),
  );
}

test('a branch with more pull requests from it than were read may hide the layer below', async () => {
  const fork = { isCrossRepository: true, headRefName: 'a' };
  const forks = [11, 12, 13, 14, 15].map((number) => answered(number, 'canary', 'a', fork));
  const hidden = await read({
    below: (variables) => fromA(variables, { totalCount: 6, nodes: forks }),
  });
  expect(hidden.record).toMatchObject({ limited: 'layers', failed: null });
  // All of them read, none is the layer below.
  const alone = await read({
    below: (variables) => fromA(variables, { totalCount: 5, nodes: forks }),
  });
  expect(alone.record.limited).toBeNull();
  // Found among the newest, it isn't missing, however many more there are.
  const found = await read({
    below: (variables) =>
      fromA(variables, { totalCount: 40, nodes: [answered(1, 'canary', 'a'), ...forks] }),
  });
  expect(found.record.pulls.map(({ number }) => number).toSorted((a, b) => a - b)).toEqual([1, 2]);
  expect(found.record.limited).toBeNull();
});

/** #2 in GitHub stack #9, of `pages` pages of 25 layers: the page after cursor `after`. */
function stacked(after: Json | undefined, pages: number): Json {
  const at = typeof after === 'string' ? Number(after) : 0;
  const entries = {
    pageInfo: { hasNextPage: at + 1 < pages, endCursor: String(at + 1) },
    nodes: Array.from({ length: 25 }, (_, index) => ({
      position: at * 25 + index + 1,
      pullRequest: answered(at * 25 + index + 1, 'canary', `layer-${at * 25 + index + 1}`),
    })),
  };
  return answered(2, 'canary', 'layer-2', {
    stackEntry: { position: 2, stack: { number: 9, baseRefName: 'canary', entries } },
  });
}

test('a GitHub stack of more than a page of layers is read whole, as far as the most Lo keeps', async () => {
  const two = await read({ own: ({ after }) => stacked(after, 2) });
  expect(two.asked).toHaveLength(2);
  expect(two.asides).toEqual([1]);
  expect(two.record.pulls).toHaveLength(50);
  expect(two.record.limited).toBeNull();
  const many = await read({ own: ({ after }) => stacked(after, 9) });
  expect(many.asked).toHaveLength(4);
  expect(many.record.pulls).toHaveLength(100);
  expect(many.record.limited).toBe('layers');
});

test('all but its first request is aside', async () => {
  const { asked, asides } = await read({});
  expect(asked.length).toBeGreaterThan(2);
  expect(asides).toEqual(Array.from({ length: asked.length - 1 }, (_, index) => index + 1));
  const one = await read({ own: ({ after }) => stacked(after, 1) });
  expect([one.asked.length, one.asides]).toEqual([1, []]);
});

test('each page of a GitHub stack a layer is in counts as a request', async () => {
  // Each layer found, one up, is in a GitHub stack of its own, of four pages.
  const { record, asked } = await read({
    own: ({ number: own, after }) => {
      if (typeof own !== 'number' || own === 2) return answered(2, 'a', 'b');
      const at = typeof after === 'string' ? Number(after) : 0;
      const entries = {
        pageInfo: { hasNextPage: true, endCursor: String(at + 1) },
        nodes: [{ position: 1, pullRequest: onto(own, entry(own)) }],
      };
      return onto(own, {
        stackEntry: { position: 1, stack: { number: own, baseRefName: 'canary', entries } },
      });
    },
    above: ({ branch }): Record<string, Json> => {
      const [, number] = typeof branch === 'string' ? branch.split('layer-') : [];
      const next = Number(number ?? 2) + 1;
      return {
        repository: {
          nameWithOwner: 'vercel/next.js',
          pullRequests: { totalCount: 1, nodes: [onto(next, entry(next))] },
        },
      };
    },
  });
  expect(asked).toHaveLength(MAX_REQUESTS);
  expect(record).toMatchObject({ limited: 'layers', failed: null });
});

/** #`number` on the layer before it: #3 is on #2. */
function onto(number: number, more: Variables): Variables {
  return answered(number, number === 3 ? 'b' : `layer-${number - 1}`, `layer-${number}`, more);
}

/** It in GitHub stack #`number`. */
function entry(number: number): Variables {
  return { stackEntry: { position: 1, stack: { number } } };
}

test('what a layer’s commits sit on is read for the layers found, whichever way', async () => {
  const onBranch = answered(3, 'b', 'c');
  const { record, asked } = await read({
    above: ({ onBranch: asks, branch }): Record<string, Json> =>
      asks === true && branch === 'b'
        ? {
            repository: {
              nameWithOwner: 'vercel/next.js',
              // As a page of them has it, without what its commits sit on.
              pullRequests: {
                totalCount: 1,
                nodes: [{ ...onBranch, commits: { nodes: [{ commit: { oid: 'c-head' } }] } }],
              },
            },
          }
        : {},
  });
  expect(record.pulls.map(({ number }) => number)).toEqual([2, 3]);
  expect(record.pulls[0]?.roots).toEqual(['a-tip']);
  expect(
    asked.filter(({ variables }) => JSON.stringify(variables['ids']) === '["PR_3"]'),
  ).toHaveLength(1);
});
