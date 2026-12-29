// What git said of a clone's commits, kept in the clone for the next start: read in git's place,
// never when it isn't as Lo wrote it, never another git's, and never without end.

import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { git } from '@lo/testing/git';
import { expect, test } from 'vitest';

import type { Comparison } from '../src/compare.ts';
import { GitError } from '../src/errors.ts';
import { KeptAnswers } from '../src/kept.ts';
import { type Oid, parseOid } from '../src/oid.ts';
import type { Repo } from '../src/repo.ts';
import { cacheFor, repoServer, tempFolder, tracedGit } from './support.ts';

/** Where a clone keeps them. */
const folderOf = (repo: Repo): string => join(repo.folder, 'lo-answers');

/** What a diff asks of the clone as it shows what `head` changes from `base`. */
async function ask(repo: Repo, base: Oid, head: Oid) {
  const compared = await repo.compareRevisions({ base, head: base }, { base, head });
  if ('refused' in compared) throw new Error('refused');
  const paths = compared.files.map((file) => file.path);
  const generated = await repo.attribute(head, 'linguist-generated', paths, { download: true });
  return { compared, generated };
}

/**
 * A pull request that renames a file, deletes one and changes a generated one, whose diff a clone
 * has told, and `open`, which opens that clone as the next start does.
 */
async function told() {
  const server = repoServer();
  const remote = server.repo('owner', 'repo');
  const lines = Array.from({ length: 40 }, (_, index) => `line ${index}\n`).join('');
  remote
    .write('.gitattributes', '*.gen.txt linguist-generated\n')
    .write('src/old.txt', lines)
    .write('src/a.gen.txt', 'a\n')
    .write('gone.txt', 'gone\n')
    .commit('base');
  remote.publish('refs/heads/trunk');
  remote.switch('feature');
  remote.remove('src/old.txt').remove('gone.txt');
  const head = parseOid(
    remote.write('src/new.txt', `${lines}more\n`).write('src/a.gen.txt', 'b\n').commit('head'),
  );
  remote.publish('refs/pull/1/head');
  const base = parseOid(git(remote.work, 'rev-parse', `${head}^`));
  const traced = await tracedGit();
  const root = join(tempFolder(), 'cache');
  const start = async () => {
    const cache = await cacheFor(server, { git: traced.git, root });
    const repo = await cache.open('owner', 'repo');
    await repo.fetchPull({ number: 1, head, baseBranch: 'trunk' });
    return { cache, repo };
  };
  const { cache, repo } = await start();
  const said = await ask(repo, base, head);
  repo.close();
  // Quitting waits for what it kept to be written.
  await cache.close();
  const folder = folderOf(repo);
  expect(readdirSync(folder)).toHaveLength(3);
  const open = async () => (await start()).repo;
  /** Which of the gits that work it out ran for `asked`. */
  const worked = async <T>(asked: () => Promise<T>): Promise<{ answer: T; gits: number }> => {
    const before = traced.count('diff') + traced.count('check-attr');
    const answer = await asked();
    return { answer, gits: traced.count('diff') + traced.count('check-attr') - before };
  };
  return { server, git: traced.git, base, head, said, open, worked, folder };
}

/** The paths of what `compared` lists, each side's. */
const listed = ({ files }: Comparison) =>
  files.map(({ change }) => [change?.old?.path.toString(), change?.new?.path.toString()]);

test('what a pull request changes is there at the next start with no git asked', async () => {
  const { base, head, said, open, worked } = await told();
  expect(listed(said.compared)).toEqual([
    ['gone.txt', undefined],
    ['src/a.gen.txt', 'src/a.gen.txt'],
    ['src/old.txt', 'src/new.txt'],
  ]);
  expect(said.generated).toEqual(['unspecified', 'set', 'unspecified']);
  const repo = await open();
  expect(await worked(() => ask(repo, base, head))).toEqual({ answer: said, gits: 0 });
});

test.each<[string, (path: string, others: readonly string[]) => void]>([
  ['cut short', (path) => writeFileSync(path, readFileSync(path).subarray(0, -9))],
  ['empty', (path) => writeFileSync(path, '')],
  [
    'altered',
    (path) => {
      const bytes = readFileSync(path);
      bytes[bytes.length - 2]! ^= 1;
      writeFileSync(path, bytes);
    },
  ],
  [
    'without its sum, as another layout is',
    (path) => writeFileSync(path, readFileSync(path).subarray(32)),
  ],
  ['another answer’s', (path, [other]) => cpSync(other!, path)],
])('an answer that’s %s is dropped, and git asked again', async (_, spoil) => {
  const { base, head, said, open, worked, folder } = await told();
  const files = readdirSync(folder).map((name) => join(folder, name));
  const whole = files.map((path) => readFileSync(path));
  // Each in turn from what was there, so one put in another's place is a whole one.
  const spare = tempFolder();
  cpSync(folder, spare, { recursive: true });
  for (const [index, path] of files.entries()) {
    const other = files[(index + 1) % files.length]!;
    spoil(path, [other.replace(folder, spare)]);
  }
  const repo = await open();
  expect(await worked(() => ask(repo, base, head))).toEqual({ answer: said, gits: 3 });
  // They're as they were again.
  await expect.poll(() => files.map((path) => readFileSync(path))).toEqual(whole);
});

test('a clone that lacks a file kept answers name says so, as git does', async () => {
  const { server, git: same, base, head, folder } = await told();
  const cache = await cacheFor(server, { git: same });
  const other = await cache.open('owner', 'repo');
  await other.fetchPull({ number: 1, head, baseBranch: 'trunk' });
  cpSync(folder, folderOf(other), { recursive: true });
  const failed = await other.changedFiles(base, head).catch((error: unknown) => error);
  expect(failed instanceof GitError && failed.detail.kind).toBe('notDownloaded');
});

/** The answers kept in a new folder by a git, with what each says going in and coming out. */
function keeping(clone = tempFolder(), by = ['git 2.50.1 at /usr/bin/git', '-c', 'gc.auto=0']) {
  const log: string[] = [];
  const answers = new KeptAnswers(clone, by, (line) => log.push(line));
  const read = async (...args: string[]) => (await answers.read(args))?.toString();
  return { clone, log, answers, read };
}

test('an answer is the one git’s that gave it, to what it was asked', async () => {
  const { clone, answers, read } = keeping();
  void answers.keep(['diff', 'a', 'b'], Buffer.from('said'));
  const written = answers.keep(['check-attr'], Buffer.from('of x'), Buffer.from('x'));
  // As soon as it's given, and once it's written.
  expect(await read('diff', 'a', 'b')).toBe('said');
  await written;
  expect(await read('diff', 'a', 'b')).toBe('said');
  expect(await read('diff', 'a b')).toBeUndefined();
  expect(await read('check-attr')).toBeUndefined();
  expect((await answers.read(['check-attr'], Buffer.from('x')))?.toString()).toBe('of x');
  // Nor another version's, or the same one's from before Lo gave it another setting.
  for (const other of [
    ['git 2.51.0 at /usr/bin/git', '-c', 'gc.auto=0'],
    ['git 2.50.1 at /usr/bin/git', '-c', 'gc.auto=1'],
  ]) {
    expect(await keeping(clone, other).read('diff', 'a', 'b')).toBeUndefined();
  }
  expect(await keeping(clone).read('diff', 'a', 'b')).toBe('said');
});

test('the longest unread go once there are too many, and one too large is never kept', async () => {
  const { clone, answers, read } = keeping();
  const all = Array.from({ length: 300 }, (_, index) => String(index));
  await Promise.all(all.map((name) => answers.keep([name], Buffer.from(name))));
  const folder = join(clone, 'lo-answers');
  // All as old as each other, but for a write that a quit cut short long ago.
  const [any] = readdirSync(folder);
  renameSync(join(folder, any!), join(folder, `${any}.left`));
  for (const name of readdirSync(folder)) utimesSync(join(folder, name), 1, 1);
  const kept = await Promise.all(all.map((name) => read(name)));
  expect(kept.filter((said) => said !== undefined)).toHaveLength(299);
  for (const name of readdirSync(folder)) utimesSync(join(folder, name), 1, 1);
  await read('7');
  await Promise.all([
    answers.keep(['large'], Buffer.alloc(1024 * 1024 + 1)),
    answers.keep(['one'], Buffer.from('one')),
    answers.keep(['two'], Buffer.from('two')),
  ]);
  expect(readdirSync(folder)).toHaveLength(300);
  expect(await read('large')).toBeUndefined();
  expect([await read('7'), await read('one'), await read('two')]).toEqual(['7', 'one', 'two']);
});

test('nothing is written where a deleted clone was', async () => {
  const clone = join(tempFolder(), 'gone');
  const { answers, log } = keeping(clone);
  await answers.keep(['diff'], Buffer.from('said'));
  expect(existsSync(clone)).toBe(false);
  expect(log).toEqual([]);
});
