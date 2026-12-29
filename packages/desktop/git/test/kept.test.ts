// What git said of a clone's commits, kept in the clone for the next start: read in git's place,
// never when it isn't as Lo wrote it, never another git's, and never without end.

import { randomUUID } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { git } from '@lo/testing/git';
import { expect, test } from 'vitest';

import type { Comparison } from '../src/compare.ts';
import { GitError } from '../src/errors.ts';
import { gitAt } from '../src/find.ts';
import type { Git } from '../src/git.ts';
import { KeptAnswers } from '../src/kept.ts';
import { type Oid, parseOid } from '../src/oid.ts';
import type { Repo } from '../src/repo.ts';
import { cacheFor, repoServer, tempFolder, tracedGit, wrappedGit } from './support.ts';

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
 * has told, and `open`, which closes that clone and opens it as the next start does.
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
  const start = async (more: { git?: Git; config?: string[] } = {}) => {
    const cache = await cacheFor(server, { git: traced.git, root, ...more });
    const repo = await cache.open('owner', 'repo');
    await repo.fetchPull({ number: 1, head, baseBranch: 'trunk' });
    return { cache, repo };
  };
  let last = await start();
  const said = await ask(last.repo, base, head);
  const folder = folderOf(last.repo);
  /** Closes the clone as quitting does, which waits for what it kept to be written. */
  const close = async () => {
    last.repo.close();
    await last.cache.close();
  };
  await close();
  expect(readdirSync(folder)).toHaveLength(3);
  const open = async (...how: Parameters<typeof start>) => {
    await close();
    last = await start(...how);
    return last.repo;
  };
  /** Which of the gits that work it out ran for `asked`. */
  const worked = async <T>(asked: () => Promise<T>): Promise<{ answer: T; gits: number }> => {
    const before = traced.count('diff') + traced.count('check-attr');
    const answer = await asked();
    return { answer, gits: traced.count('diff') + traced.count('check-attr') - before };
  };
  return { server, traced, base, head, said, open, close, worked, folder };
}

/** The paths of what `compared` lists, each side's. */
const listed = ({ files }: Comparison) =>
  files.map(({ change }) => [change?.old?.path.toString(), change?.new?.path.toString()]);

/** The files on `sides` of what `compared` lists, by their IDs. */
const filesOf = ({ files }: Comparison, sides: readonly ('old' | 'new')[]): Oid[] =>
  files.flatMap(({ change }) => sides.flatMap((side) => change?.[side]?.oid ?? []));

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

test('another git, or one Lo gives another setting, is asked again', async () => {
  const { base, head, said, open, worked } = await told();
  const other = await tracedGit();
  const repo = await open({ git: other.git });
  expect(await ask(repo, base, head)).toEqual(said);
  expect(other.count('diff') + other.count('check-attr')).toBe(3);
  // Which finds no rename here.
  const set = await open({ config: ['diff.renameLimit=1'] });
  const { answer, gits } = await worked(() => ask(set, base, head));
  expect(gits).toBe(3);
  expect(listed(answer.compared)).toContainEqual(['src/old.txt', undefined]);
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

test.each<[string, ('old' | 'new')[]]>([
  ['neither side', []],
  ['one side before', ['old']],
  ['one side after', ['new']],
])('a clone that has %s of the files kept answers name says so, as git does', async (_, has) => {
  const { server, traced, base, head, said, folder } = await told();
  const cache = await cacheFor(server, { git: traced.git });
  const other = await cache.open('owner', 'repo');
  await other.fetchPull({ number: 1, head, baseBranch: 'trunk' });
  cpSync(folder, folderOf(other), { recursive: true });
  await other.download(filesOf(said.compared, has));
  const failed = await other.changedFiles(base, head).catch((error: unknown) => error);
  expect(failed instanceof GitError && failed.detail.kind).toBe('notDownloaded');
  // What it kept of their attributes brings no `.gitattributes`.
  const fetches = traced.count('fetch');
  const paths = said.compared.files.map((file) => file.path);
  const download = { download: true };
  expect(await other.attribute(head, 'linguist-generated', paths, download)).toEqual(
    said.generated,
  );
  expect(traced.count('fetch')).toBe(fetches);
});

test('what a git that fails says isn’t kept, nor what one says that couldn’t read all it needed', async () => {
  const { server, base, head, said } = await told();
  const does = tempFolder();
  const program = wrappedGit(join(does, 'git'), {
    before: `for arg; do [ -e "${does}/does-$arg" ] && . "${does}/does-$arg"; done`,
  });
  const failing = await gitAt(program, { env: process.env, platform: process.platform });
  if (failing.status !== 'found') throw new Error(failing.status);
  const cache = await cacheFor(server, { git: failing.git });
  const repo = await cache.open('owner', 'repo');
  await repo.fetchPull({ number: 1, head, baseBranch: 'trunk' });
  await repo.download(filesOf(said.compared, ['old', 'new']));
  const paths = said.compared.files.map((file) => file.path);
  const generated = () => repo.attribute(head, 'linguist-generated', paths, { download: true });
  const none = `cat >/dev/null; printf '%s\\0linguist-generated\\0unspecified\\0' ${paths.join(' ')}`;
  for (const [command, script, asks] of [
    ['diff', 'exit 128', () => repo.changedEntries(base, head)],
    ['diff', 'exit 128', () => repo.changedFiles(base, head)],
    ['check-attr', `${none}; exit 1`, generated],
    ['check-attr', `${none}; echo 'fatal: unable to read' >&2; exit 0`, generated],
  ] as const) {
    writeFileSync(join(does, `does-${command}`), script);
    await expect(asks()).rejects.toThrow(GitError);
    rmSync(join(does, `does-${command}`));
  }
  expect(await repo.changedEntries(base, head)).toHaveLength(4);
  expect(await ask(repo, base, head)).toEqual(said);
});

test('attributes git answered without a file it couldn’t read aren’t there at the next start', async () => {
  const server = repoServer();
  const remote = server.repo('owner', 'repo');
  remote
    .write('.gitattributes', '* linguist-generated\n')
    .write('src/.gitattributes', '* -linguist-generated\n')
    .write('top.js', 'a\n')
    .write('src/a.js', 'a\n')
    .write('src/b.js', 'b\n');
  const head = parseOid(remote.commit('base'));
  remote.publish('refs/heads/trunk');
  remote.publish('refs/pull/1/head');
  const root = join(tempFolder(), 'cache');
  const start = async () => {
    const cache = await cacheFor(server, { root });
    const repo = await cache.open('owner', 'repo');
    await repo.fetchPull({ number: 1, head, baseBranch: 'trunk' });
    const generated = async (path: string) =>
      (
        await repo.attribute(head, 'linguist-generated', [Buffer.from(path)], { download: true })
      )[0];
    return { cache, repo, generated };
  };
  const { cache, repo, generated } = await start();
  expect(await generated('top.js')).toBe('set');
  const packs = join(repo.folder, 'objects/pack');
  const before = new Set(readdirSync(packs));
  // `src/.gitattributes` comes in a pack of its own, which is gone but for who has it open.
  expect(await generated('src/a.js')).toBe('unset');
  const aside = tempFolder();
  const own = readdirSync(packs).filter((name) => !before.has(name));
  expect(own.length).toBeGreaterThan(0);
  for (const name of own) renameSync(join(packs, name), join(aside, name));
  expect(await generated('src/b.js')).toBe('set');
  repo.close();
  await cache.close();
  for (const name of own) renameSync(join(aside, name), join(packs, name));
  const next = await start();
  expect(await next.generated('src/b.js')).toBe('unset');
});

test('what’s said of a whole tree is neither kept nor looked for', async () => {
  const { head, said, open, close, worked, folder } = await told();
  const repo = await open();
  const paths = said.compared.files.map((file) => file.path);
  const asked = (these: readonly Buffer[]) =>
    repo.attribute(head, 'linguist-generated', these, { download: true, keep: false });
  expect(await worked(() => asked(paths))).toEqual({ answer: said.generated, gits: 1 });
  await asked(paths.slice(1));
  await close();
  expect(readdirSync(folder)).toHaveLength(3);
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
  const folder = join(clone, 'lo-answers');
  const all = Array.from({ length: 300 }, (_, index) => String(index));
  await answers.keep([all[0]!], Buffer.from('0'));
  const [first] = readdirSync(folder);
  await Promise.all(all.slice(1).map((name) => answers.keep([name], Buffer.from(name))));
  // The first the oldest, two being written, one of them cut short long ago, and all else as old.
  const [left, writing] = [randomUUID(), randomUUID()].map((id) => `${first}.${id}`);
  for (const name of [left!, writing!]) writeFileSync(join(folder, name), '');
  for (const name of readdirSync(folder)) utimesSync(join(folder, name), 2, 2);
  utimesSync(join(folder, first!), 1, 1);
  utimesSync(join(folder, writing!), new Date(), new Date());
  // But the first has been read since.
  expect(await read('0')).toBe('0');
  await Promise.all([
    answers.keep(['large'], Buffer.alloc(1024 * 1024 + 1)),
    answers.keep(['one'], Buffer.from('one')),
    answers.keep(['two'], Buffer.from('two')),
  ]);
  const names = readdirSync(folder);
  expect(names).toHaveLength(301);
  expect([names.includes(left!), names.includes(writing!)]).toEqual([false, true]);
  expect(await read('large')).toBeUndefined();
  expect([await read('0'), await read('one'), await read('two')]).toEqual(['0', 'one', 'two']);
});

test('they take 16 MB at most, the longest unread going first', async () => {
  const { clone, answers, read } = keeping();
  const all = Array.from({ length: 17 }, (_, index) => String(index));
  for (const name of all) await answers.keep([name], Buffer.alloc(1024 * 1024, name));
  const folder = join(clone, 'lo-answers');
  const bytes = readdirSync(folder).reduce(
    (sum, name) => sum + readFileSync(join(folder, name)).length,
    0,
  );
  // With their sums, 15 fit.
  expect(bytes).toBe(15 * (1024 * 1024 + 32));
  const kept = await Promise.all(all.map(async (name) => (await read(name)) !== undefined));
  expect(kept.indexOf(true)).toBe(2);
});

test('an answer takes its place whole, and one that can’t leaves nothing behind', async () => {
  const { clone, log, answers, read } = keeping();
  const folder = join(clone, 'lo-answers');
  await answers.keep(['diff'], Buffer.from('said before'));
  const [name] = readdirSync(folder);
  const path = join(folder, name!);
  // One who is reading it goes on to read it whole.
  const reading = openSync(path, 'r');
  const before = readFileSync(path);
  await answers.keep(['diff'], Buffer.from('said'));
  expect(readFileSync(reading)).toEqual(before);
  closeSync(reading);
  expect(await read('diff')).toBe('said');
  // Nothing can take the place of a folder with something in it.
  rmSync(path);
  mkdirSync(join(path, 'other'), { recursive: true });
  await answers.keep(['diff'], Buffer.from('said again'));
  expect(readdirSync(folder)).toEqual([name]);
  expect(log).toHaveLength(1);
});

test('only what Lo wrote is ever deleted, and nothing is written or read through a link', async () => {
  const { clone, log, answers, read } = keeping();
  const folder = join(clone, 'lo-answers');
  await answers.keep(['diff'], Buffer.from('said'));
  const others = ['thesis.docx', 'notes', `${'0'.repeat(63)}.docx`];
  for (const name of others) writeFileSync(join(folder, name), name);
  const other = 'f'.repeat(64);
  mkdirSync(join(folder, other));
  for (const name of readdirSync(folder)) utimesSync(join(folder, name), 1, 1);
  await Promise.all(
    Array.from({ length: 301 }, (_, index) => answers.keep([String(index)], Buffer.from('x'))),
  );
  expect(readdirSync(folder)).toEqual(expect.arrayContaining([...others, other]));
  expect(readdirSync(folder)).toHaveLength(300 + others.length + 1);
  expect(log).toEqual([]);

  // Someone else's folder, with files named as Lo names its own.
  const elsewhere = join(tempFolder(), 'elsewhere');
  renameSync(folder, elsewhere);
  symlinkSync(elsewhere, folder);
  for (const name of readdirSync(elsewhere)) utimesSync(join(elsewhere, name), 1, 1);
  const theirs = readdirSync(elsewhere);
  expect(await read('300')).toBeUndefined();
  await answers.keep(['another'], Buffer.from('said'));
  expect(readdirSync(elsewhere)).toEqual(theirs);
  expect(log).toHaveLength(1);
});

test('nothing is written where a deleted clone was', async () => {
  const clone = join(tempFolder(), 'gone');
  const { answers, log } = keeping(clone);
  await answers.keep(['diff'], Buffer.from('said'));
  expect(existsSync(clone)).toBe(false);
  expect(log).toEqual([]);
});
