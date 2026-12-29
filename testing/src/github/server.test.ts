import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';

import { git } from '../git/index.ts';
import { type MadePull, madePull, serveGitHub } from './index.ts';

let remote: string;
let pull: MadePull;

beforeAll(() => {
  remote = mkdtempSync(join(tmpdir(), 'lo-made-'));
  const folder = join(remote, 'acme', 'app.git');
  mkdirSync(folder, { recursive: true });
  git(folder, 'init', '--quiet', '--initial-branch=main');
  const commit = (message: string) => {
    git(folder, 'add', '--all');
    git(
      folder,
      '-c',
      'user.name=ada',
      '-c',
      'user.email=ada@example.com',
      'commit',
      '-qm',
      message,
    );
    return git(folder, 'rev-parse', 'HEAD').trim();
  };
  writeFileSync(join(folder, 'kept.txt'), 'one\ntwo\n');
  writeFileSync(join(folder, 'old.txt'), 'a\nb\nc\nd\ne\nf\n');
  const base = commit('Start');
  writeFileSync(join(folder, 'kept.txt'), 'one\n2\nthree\n');
  git(folder, 'mv', 'old.txt', 'new.txt');
  writeFileSync(join(folder, 'art.bin'), Buffer.from([0, 1, 2, 0]));
  const head = commit('Change');
  pull = madePull(folder, base, head, {
    owner: 'acme',
    repo: 'app',
    number: 7,
    title: 'Change',
    body: 'Why.',
    author: 'ada',
    baseBranch: 'main',
    headBranch: 'change',
    comments: Array.from({ length: 3 }, (_, index) => ({
      id: `comment-${index}`,
      author: 'ada',
      body: `Comment ${index}`,
      createdAt: `2026-12-01T0${index}:00:00Z`,
    })),
  });
});
afterAll(() => rmSync(remote, { recursive: true, force: true }));

async function serve(latency = 0) {
  const server = await serveGitHub({ viewer: 'ada', pulls: [pull], remote }, () => latency);
  onTestFinished(() => server.close());
  const ask = async (query: string, variables: object = {}) => {
    const response = await fetch(`${server.origin}/api/graphql`, {
      method: 'POST',
      body: JSON.stringify({ query, variables }),
    });
    return response.json();
  };
  const rest = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${server.origin}/api${path}`, { headers });
  return { server, ask, rest };
}

test('lists a pull request’s files as git has them', () => {
  expect(
    pull.files.map(({ path, previousPath, status, additions, deletions, patch }) => ({
      path,
      previousPath,
      status,
      additions,
      deletions,
      patch,
    })),
  ).toEqual([
    { path: 'art.bin', status: 'added', additions: 0, deletions: 0 },
    {
      path: 'kept.txt',
      status: 'modified',
      additions: 2,
      deletions: 1,
      patch: '@@ -1,2 +1,3 @@\n one\n-two\n+2\n+three',
    },
    { path: 'new.txt', previousPath: 'old.txt', status: 'renamed', additions: 0, deletions: 0 },
  ]);
});

test('answers a query from what the pull request holds, and with nothing for the rest', async () => {
  const { ask } = await serve();

  expect(
    await ask(
      `query Some($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          pullRequest(number: 7) {
            title
            locked
            milestone { title }
            comments(first: 2) { totalCount nodes { body } pageInfo { hasNextPage endCursor } }
            assignees(first: 5) { nodes { login } }
          }
        }
      }`,
      { owner: 'acme', name: 'app' },
    ),
  ).toEqual({
    data: {
      repository: {
        pullRequest: {
          title: 'Change',
          locked: false,
          milestone: null,
          comments: {
            totalCount: 3,
            nodes: [{ body: 'Comment 0' }, { body: 'Comment 1' }],
            pageInfo: { hasNextPage: true, endCursor: '1' },
          },
          assignees: { nodes: null },
        },
      },
    },
  });
});

test('lists the pull requests onto a branch or from it, and gives one by its ID', async () => {
  const { ask } = await serve();
  const answer = await ask(
    `query Around($ids: [ID!]!) {
      repository(owner: "acme", name: "app") {
        onto: pullRequests(first: 5, states: [OPEN], baseRefName: "main", headRefName: null) {
          nodes { number }
        }
        from: pullRequests(first: 5, states: [OPEN], headRefName: "change") { nodes { number } }
        others: pullRequests(first: 5, states: [OPEN], baseRefName: "change") { nodes { number } }
      }
      nodes(ids: $ids) { __typename id ... on PullRequest { number } }
    }`,
    { ids: ['PR_acme_app_7', 'comment-1', 'gone'] },
  );
  expect(answer).toEqual({
    data: {
      repository: {
        onto: { nodes: [{ number: 7 }] },
        from: { nodes: [{ number: 7 }] },
        others: { nodes: [] },
      },
      nodes: [
        { __typename: 'PullRequest', id: 'PR_acme_app_7', number: 7 },
        { __typename: 'IssueComment', id: 'comment-1' },
        null,
      ],
    },
  });
});

test('lists a pull request’s files with links that name its head', async () => {
  const { rest } = await serve();
  const answer = await rest('/repos/acme/app/pulls/7/files?per_page=100');
  const contents = 'https://api.github.com/repos/acme/app/contents';

  expect(await answer.json()).toMatchObject([
    { filename: 'art.bin', contents_url: `${contents}/art.bin?ref=${pull.head.oid}` },
    { filename: 'kept.txt', contents_url: `${contents}/kept.txt?ref=${pull.head.oid}` },
    { filename: 'new.txt', contents_url: `${contents}/new.txt?ref=${pull.head.oid}` },
  ]);
});

test('answers a read of what hasn’t changed with a 304', async () => {
  const { rest, server } = await serve();
  const first = await rest('/repos/acme/app/pulls/7');
  const etag = first.headers.get('etag') ?? '';

  expect(await first.json()).toMatchObject({ head: { sha: pull.head.oid } });
  expect((await rest('/repos/acme/app/pulls/7', { 'if-none-match': etag })).status).toBe(304);
  expect((await rest('/repos/acme/app/pulls/8')).status).toBe(404);
  expect(server.requests.map(({ path, status }) => [path, status])).toEqual([
    ['/repos/acme/app/pulls/7', 200],
    ['/repos/acme/app/pulls/7', 304],
    ['/repos/acme/app/pulls/8', 404],
  ]);
});

test('takes as long over each answer as it’s told', async () => {
  const { rest, server } = await serve(60);

  await Promise.all([rest('/user'), rest('/user')]);

  // Both at once: neither waits for the other.
  for (const { started, ended } of server.requests) {
    expect(ended! - started).toBeGreaterThanOrEqual(59);
  }
  expect(server.requests[1]!.started).toBeLessThan(server.requests[0]!.ended!);
});
