// The cache's size, clearing it, removing what nobody used for a while, its cap, language servers'
// homes, and repacking.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { git, gitBytes, gitProgram, packedObjects, type RepoServer } from '@lo/testing/git';
import { expect, onTestFinished, test, vi } from 'vitest';

import { type Cache, STAMP_EVERY } from '../src/cache.ts';
import {
  CHECKOUTS_UNUSED_FOR,
  GEOMETRIC_LIMIT,
  geometricSplit,
  IMAGES_FOLDER,
  type MaintenanceTimes,
  PACK_LIMIT,
  POSTS_FOLDER,
  repackArguments,
  repacksGeometrically,
  UNUSED_FOR,
} from '../src/cleanup.ts';
import { Git } from '../src/git.ts';
import { type Oid, parseOid } from '../src/oid.ts';
import { gitAt } from '../src/find.ts';
import type { Activity } from '../src/progress.ts';
import type { Repo } from '../src/repo.ts';
import { STOP_GRACE } from '../src/spawn.ts';
import {
  cacheFor,
  compared,
  eventually,
  foundGit,
  repoServer,
  script,
  tempFolder,
  wrappedGit,
} from './support.ts';

const DAY = 24 * 60 * 60 * 1000;

/** A server with repositories `owner/old` and `owner/new`, or `names`, each with pull request #1. */
function server(names = ['old', 'new']): RepoServer {
  const made = repoServer();
  for (const name of names) {
    const remote = made.repo('owner', name);
    remote.write('README.md', `# ${name}\n`).commit('base');
    remote.publish('refs/heads/trunk');
    remote.switch('feature').write('feature.txt', 'feature\n').commit('feature');
    remote.publish('refs/pull/1/head');
  }
  return made;
}

async function fetch(repo: Repo): Promise<Oid> {
  return (await repo.fetchPull({ number: 1, baseBranch: 'trunk' })).head;
}

/** Opens `owner/name`, fetches pull request #1 and checks it out. */
async function openAndCheckOut(cache: Cache, name: string): Promise<Repo> {
  const repo = await cache.open('owner', name);
  await repo.checkout(1, await fetch(repo));
  return repo;
}

/** {@link openAndCheckOut}, then closes it again. Returns the clone's folder. */
async function useRepo(cache: Cache, name: string): Promise<string> {
  const repo = await openAndCheckOut(cache, name);
  repo.close();
  return repo.folder;
}

/** Writes a last-used stamp `days` old into `folder`. */
function stampDaysAgo(folder: string, days: number): void {
  writeFileSync(join(folder, 'lo-last-used'), `${Math.floor((Date.now() - days * DAY) / 1000)}\n`);
}

/** Makes `path`, a file or a folder, look last written `days` ago. */
function writtenDaysAgo(path: string, days: number): void {
  const then = new Date(Date.now() - days * DAY);
  utimesSync(path, then, then);
}

/**
 * A folder outside the cache, holding files cleanup must never touch, laid out like what it
 * removes: `old.git`, an unused clone; `ghost`, an orphaned checkout; `old/pull-1`, a checkout.
 */
function outsideFolder(): string {
  const outside = tempFolder();
  for (const folder of ['old.git', 'ghost', 'old/pull-1']) {
    mkdirSync(join(outside, folder), { recursive: true });
    writeFileSync(join(outside, folder, 'keep.txt'), 'important\n');
  }
  stampDaysAgo(join(outside, 'old.git'), 365);
  return outside;
}

/** Whether every file in {@link outsideFolder} is still there. */
function untouched(outside: string): boolean {
  return ['old.git', 'ghost', 'old/pull-1'].every((folder) =>
    existsSync(join(outside, folder, 'keep.txt')),
  );
}

/** Makes the checkout in `folder` look last used `days` ago, through its git folder's stamp. */
function checkoutUsedDaysAgo(folder: string, days: number): void {
  checkoutUsedIn(folder, Math.floor((Date.now() - days * DAY) / 1000));
}

/** Makes the checkout in `folder` look last used in `second`, as its stamp holds it. */
function checkoutUsedIn(folder: string, second: number): void {
  const gitDir = readFileSync(join(folder, '.git'), 'utf8').slice('gitdir:'.length).trim();
  writeFileSync(join(gitDir, 'lo-last-used'), `${second}\n`);
}

test('size counts clones and checkouts', async () => {
  const cache = await cacheFor(server());
  const empty = await cache.size();

  await useRepo(cache, 'old');

  const used = await cache.size();
  expect(used).toBeGreaterThan(empty);
  // At least the checkout's files and the clone's packs.
  expect(used).toBeGreaterThan(8 * 1024);
});

test('size and the cap leave out the toolchains, images and comments, so they evict no clone', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  const used = await cache.size();
  // Each far larger than the clone, in a folder the cap leaves out.
  const toolchain = join(cache.toolchainsFolder, 'go', '1.0.0', 'go');
  const image = join(cache.root, IMAGES_FOLDER, 'avatars', 'an-image');
  const post = join(cache.root, POSTS_FOLDER, 'account', 'a-post');
  for (const file of [toolchain, image, post]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(4 * 1024 * 1024, 1));
  }

  expect(await cache.size()).toBe(used);
  expect(await cache.setCap(used)).toEqual([]);
  expect(existsSync(old)).toBe(true);
  expect(existsSync(checkoutOf(cache, 'old'))).toBe(true);
  // Clearing the cache leaves them too: the app clears the images and comments itself.
  await cache.clear();
  expect([toolchain, image, post].map((file) => existsSync(file))).toEqual([true, true, true]);
});

test('clear removes every clone and checkout', async () => {
  const cache = await cacheFor(server());
  await useRepo(cache, 'old');
  await useRepo(cache, 'new');

  expect(await cache.clear()).toEqual([]);

  expect(readdirSync(join(cache.root, 'repos/github.com'))).toEqual([]);
  expect(readdirSync(join(cache.root, 'checkouts/github.com'))).toEqual([]);
  expect(await cache.size()).toBeLessThan(64 * 1024);
  // And the cache still works.
  expect(existsSync(await useRepo(cache, 'old'))).toBe(true);
});

test('clear leaves a clone another lo is making alone', async () => {
  const cache = await cacheFor(server());
  await useRepo(cache, 'old');
  // A clone being made, in a temporary folder of its own; and one still open, which stays.
  const making = join(cache.root, 'tmp/99999-0.git');
  mkdirSync(making, { recursive: true });
  writeFileSync(join(making, 'HEAD'), 'ref: refs/heads/main\n');
  const open = await openAndCheckOut(cache, 'new');

  expect(await cache.clear()).toEqual(['owner/new']);

  expect(existsSync(join(making, 'HEAD'))).toBe(true);
  expect(readdirSync(join(cache.root, 'repos/github.com/owner'))).toEqual(['new.git']);
  expect(existsSync(open.folder)).toBe(true);
  expect(readdirSync(join(cache.root, 'tmp'))).toEqual(['99999-0.git']);
});

test('removes only clones unused for a month and their checkouts', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  const fresh = await useRepo(cache, 'new');
  stampDaysAgo(old, 31);
  stampDaysAgo(fresh, 29);
  // A checkout whose clone is gone.
  const orphan = join(cache.root, 'checkouts/github.com/someone/ghost/pull-3');
  mkdirSync(orphan, { recursive: true });
  writeFileSync(join(orphan, 'file.txt'), 'orphaned\n');

  expect(await cache.removeUnused()).toEqual(['owner/old']);

  const checkouts = join(cache.root, 'checkouts/github.com');
  expect(existsSync(old)).toBe(false);
  expect(existsSync(join(checkouts, 'owner/old'))).toBe(false);
  const head = git(fresh, 'rev-parse', 'refs/lo/pull/1/head');
  expect(existsSync(join(checkouts, `owner/new/pull-1/${head}/README.md`))).toBe(true);
  expect(existsSync(join(checkouts, 'someone'))).toBe(false);
  // Each was moved aside, then deleted, leaving nothing behind.
  expect(readdirSync(join(cache.root, 'tmp'))).toEqual([]);

  // Nothing else is stale now.
  expect(await cache.removeUnused()).toEqual([]);
});

test('a clone being written to is kept', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 31);
  // A fetch holds the clone's lock.
  const release = await cache.cloneLock('owner', 'old').acquire('fetching pull request #1');

  expect(await cache.removeUnused()).toEqual([]);
  expect(existsSync(old)).toBe(true);

  // Once it lets go, the clone goes.
  release();
  expect(await cache.removeUnused()).toEqual(['owner/old']);
});

test('opening a clone keeps it', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 31);

  (await cache.open('owner', 'old')).close();

  expect(await cache.removeUnused()).toEqual([]);
});

test('cleanup never follows a symlinked owner folder', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 31);
  const outside = outsideFolder();
  // Owner folders that are links to a folder outside the cache: one with what looks like an
  // unused clone, one with what looks like an orphaned checkout.
  symlinkSync(outside, join(cache.root, 'repos/github.com/someone'));
  symlinkSync(outside, join(cache.root, 'checkouts/github.com/someone'));

  expect(await cache.removeUnused()).toEqual(['owner/old']);

  expect(untouched(outside)).toBe(true);
  // The real unused clone still goes.
  expect(existsSync(old)).toBe(false);
});

test('cleanup never follows a symlinked repository or checkouts folder', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 31);
  const outside = outsideFolder();
  // The unused clone's checkouts, and an orphaned repository's, are links out of the cache.
  const checkouts = join(cache.root, 'checkouts/github.com/owner');
  rmSync(join(checkouts, 'old'), { recursive: true });
  symlinkSync(join(outside, 'old'), join(checkouts, 'old'));
  symlinkSync(join(outside, 'ghost'), join(checkouts, 'ghost'));
  symlinkSync(join(outside, 'old.git'), join(cache.root, 'repos/github.com/owner/stale.git'));

  expect(await cache.removeUnused()).toEqual(['owner/old']);

  expect(untouched(outside)).toBe(true);
  expect(existsSync(old)).toBe(false);
});

test('cleanup never follows a symlink above a clones checkouts', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 31);
  const outside = outsideFolder();
  // The owner folder above the unused clone's checkouts is a link out of the cache.
  const checkouts = join(cache.root, 'checkouts/github.com/owner');
  rmSync(checkouts, { recursive: true });
  symlinkSync(outside, checkouts);

  expect(await cache.removeUnused()).toEqual(['owner/old']);

  expect(untouched(outside)).toBe(true);
  expect(existsSync(old)).toBe(false);
});

test('a clone still open is kept', async () => {
  const cache = await cacheFor(server());
  const open = await openAndCheckOut(cache, 'old');
  stampDaysAgo(open.folder, 31);

  // A launch, while a pull request from the clone is still shown.
  expect(await cache.removeUnused()).toEqual([]);
  expect(existsSync(open.folder)).toBe(true);

  open.close();
  expect(await cache.removeUnused()).toEqual(['owner/old']);
  expect(existsSync(open.folder)).toBe(false);
});

test('fetching or checking out keeps a clone', async () => {
  const cache = await cacheFor(server());
  for (const name of ['old', 'new']) {
    // Opened a month ago, and used since.
    const repo = await cache.open('owner', name);
    stampDaysAgo(repo.folder, 31);
    const head = await fetch(repo);
    if (name === 'new') {
      stampDaysAgo(repo.folder, 31);
      await repo.checkout(1, head);
    }
    repo.close();
  }

  expect(await cache.removeUnused()).toEqual([]);
});

test('removes partial packs left a day ago', async () => {
  const cache = await cacheFor(server());
  const folder = await useRepo(cache, 'new');
  const packs = join(folder, 'objects/pack');
  // What a fetch stopped, or one that crashed, leaves: a pack it hadn't finished.
  const [old, recent] = [join(packs, 'tmp_pack_aB3dEf'), join(packs, 'tmp_pack_gH5iJk')];
  writeFileSync(old, '');
  writeFileSync(recent, '');
  writtenDaysAgo(old, 2);
  const finished = readdirSync(packs).filter((name) => !name.startsWith('tmp_'));
  expect(finished).not.toEqual([]);

  expect(await cache.removeUnused()).toEqual([]);

  expect(existsSync(old)).toBe(false);
  // Something may still be writing a recent one.
  expect(existsSync(recent)).toBe(true);
  expect(finished.filter((name) => !existsSync(join(packs, name)))).toEqual([]);
});

test('cleanup never follows a symlinked pack folder', async () => {
  const cache = await cacheFor(server());
  const folder = await useRepo(cache, 'new');
  // Someone put a link to a folder outside the cache where the clone's packs go.
  const outside = tempFolder();
  const theirs = join(outside, 'tmp_pack_aB3dEf');
  writeFileSync(theirs, '');
  writtenDaysAgo(theirs, 2);
  const packs = join(folder, 'objects/pack');
  renameSync(packs, join(folder, 'objects/pack-moved'));
  symlinkSync(outside, packs);

  await cache.removeUnused();

  expect(existsSync(theirs)).toBe(true);
});

test('removes what fetches and crashes left a day ago past what it cant', async () => {
  const cache = await cacheFor(server());
  const tmp = join(cache.root, 'tmp');
  // A trace a fetch left when Lo quit, a temporary clone a crash left, and recent ones of each.
  const [oldTrace, recentTrace] = [join(tmp, '1-0.trace'), join(tmp, '1-1.trace')];
  const [oldClone, recentClone] = [join(tmp, '1-2.git'), join(tmp, '1-3.git')];
  for (const trace of [oldTrace, recentTrace]) writeFileSync(trace, '{"event":"version"}\n');
  for (const clone of [oldClone, recentClone]) {
    mkdirSync(clone);
    writeFileSync(join(clone, 'HEAD'), 'ref: refs/heads/main\n');
  }
  // And one nothing can remove: a folder in it can't be written to.
  const stuck = join(tmp, '1-4.trash');
  mkdirSync(join(stuck, 'locked'), { recursive: true });
  writeFileSync(join(stuck, 'locked/file'), 'stuck\n');
  chmodSync(join(stuck, 'locked'), 0o555);
  for (const old of [oldTrace, oldClone, stuck]) writtenDaysAgo(old, 2);

  const removed = await cache.removeUnused().finally(() => chmodSync(join(stuck, 'locked'), 0o755));

  expect(removed).toEqual([]);
  expect(existsSync(oldTrace)).toBe(false);
  expect(existsSync(oldClone)).toBe(false);
  expect(existsSync(join(stuck, 'locked/file'))).toBe(true);
  // Something may still be writing a recent one.
  expect(existsSync(recentTrace)).toBe(true);
  expect(existsSync(join(recentClone, 'HEAD'))).toBe(true);
});

test('removes checkouts unused for two weeks', async () => {
  const cache = await cacheFor(server());
  const repo = await cache.open('owner', 'old');
  const head = await fetch(repo);
  const base = parseOid(git(repo.folder, 'rev-parse', 'refs/lo/pull/1/base'));
  const stale = await repo.checkout(1, head);
  const fresh = await repo.checkout(2, base);
  checkoutUsedDaysAgo(stale, 15);
  checkoutUsedDaysAgo(fresh, 13);
  repo.close();

  // No clone goes, but the stale checkout does, as the clone isn't open.
  expect(await cache.removeUnused()).toEqual([]);

  expect(existsSync(stale)).toBe(false);
  // Nor its empty `pull-1` folder.
  expect(existsSync(join(stale, '..'))).toBe(false);
  expect(existsSync(join(fresh, 'README.md'))).toBe(true);
  const worktrees = git(repo.folder, 'worktree', 'list', '--porcelain');
  expect(worktrees).not.toContain(stale);
  expect(worktrees.split('worktree ').length - 1).toBe(2);
});

test('a checkout of a clone still open is kept', async () => {
  const cache = await cacheFor(server());
  const repo = await cache.open('owner', 'old');
  const checkout = await repo.checkout(1, await fetch(repo));
  checkoutUsedDaysAgo(checkout, 15);

  await cache.removeUnused();

  expect(existsSync(join(checkout, 'README.md'))).toBe(true);
  repo.close();
});

test('checking a head out again keeps its checkout', async () => {
  const cache = await cacheFor(server());
  const repo = await cache.open('owner', 'old');
  const head = await fetch(repo);
  const checkout = await repo.checkout(1, head);
  checkoutUsedDaysAgo(checkout, 15);
  await repo.checkout(1, head);
  repo.close();

  await cache.removeUnused();

  expect(existsSync(join(checkout, 'README.md'))).toBe(true);
});

test('the limits are a month for clones and two weeks for checkouts', () => {
  expect([UNUSED_FOR, CHECKOUTS_UNUSED_FOR]).toEqual([30 * DAY, 14 * DAY]);
});

/** The one checkout of `owner/name`'s pull request #1. */
function checkoutOf(cache: Cache, name: string): string {
  const folder = join(cache.checkoutsFolder('owner', name), 'pull-1');
  const [head, ...more] = readdirSync(folder);
  if (head === undefined || more.length > 0) throw new Error(`${folder} doesn't hold one checkout`);
  return join(folder, head);
}

test('past its cap the least recently used checkouts go first, only until the cache is under', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  checkoutUsedDaysAgo(oldCheckout, 10);
  checkoutUsedDaysAgo(newCheckout, 1);

  // A byte under: a checkout is enough, so no clone goes.
  expect(await cache.setCap((await cache.size()) - 1)).toEqual([]);

  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect([existsSync(oldCheckout), existsSync(newCheckout)]).toEqual([false, true]);
  expect([existsSync(old), existsSync(fresh)]).toEqual([true, true]);
  // The clone forgot it.
  expect(git(old, 'worktree', 'list')).not.toContain(oldCheckout);
});

test('then the least recently used clones go, only until the cache is under', async () => {
  const cache = await cacheFor(server(['old', 'new', 'third']));
  const folders: string[] = [];
  for (const [name, days] of [
    ['old', 10],
    ['new', 5],
    ['third', 1],
  ] as const) {
    const repo = await cache.open('owner', name);
    await fetch(repo);
    repo.close();
    stampDaysAgo(repo.folder, days);
    folders.push(repo.folder);
  }

  // A byte under: the least recently used clone is enough.
  expect(await cache.setCap((await cache.size()) - 1)).toEqual(['owner/old']);

  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect(folders.map((folder) => existsSync(folder))).toEqual([false, true, true]);
});

test('past its cap a clone open or being written to keeps everything, and the newest stays', async () => {
  const cache = await cacheFor(server(['old', 'new', 'third', 'fourth']));
  const names = ['old', 'new', 'third', 'fourth'] as const;
  const folders: string[] = [];
  for (const name of names) folders.push(await useRepo(cache, name));
  const checkouts = names.map((name) => checkoutOf(cache, name));
  // A fetch holds the least recently used clone, and the third is open.
  const release = await cache.cloneLock('owner', 'old').acquire('fetching pull request #1');
  const open = await cache.open('owner', 'third');
  for (const [index, days] of [10, 5, 3, 1].entries()) stampDaysAgo(folders[index] ?? '', days);
  const kept = () => folders.map((folder) => existsSync(folder));
  const checkedOut = () => checkouts.map((checkout) => existsSync(checkout));

  // Nothing fits, but only what's free goes, and never the clone used last.
  expect(await cache.setCap(0)).toEqual(['owner/new']);
  expect(kept()).toEqual([true, false, true, true]);
  expect(checkedOut()).toEqual([true, false, true, false]);

  release();
  expect(await cache.setCap(0)).toEqual(['owner/old']);
  open.close();
  expect(await cache.setCap(0)).toEqual(['owner/third']);
  expect(kept()).toEqual([false, false, false, true]);

  // The cache is never emptied, however often it's kept under.
  expect(await cache.cleanUp()).toMatchObject({ overCap: [] });
  expect(kept()).toEqual([false, false, false, true]);
});

test('a clone over the cap alone loses its checkouts, least recently used first, and stays', async () => {
  const made = repoServer();
  const remote = made.repo('owner', 'solo');
  remote.write('README.md', '# solo\n').commit('base');
  remote.publish('refs/heads/trunk');
  remote.switch('feature').write('a.txt', 'first\n').commit('r1');
  remote.publish('refs/pull/1/head');
  const cache = await cacheFor(made);
  const repo = await cache.open('owner', 'solo');
  const first = await repo.checkout(1, await fetch(repo));
  remote.write('a.txt', 'second\n').commit('r2');
  remote.publish('refs/pull/1/head');
  const second = await repo.checkout(1, await fetch(repo));
  repo.close();
  checkoutUsedDaysAgo(first, 3);
  checkoutUsedDaysAgo(second, 1);

  expect(await cache.setCap((await cache.size()) - 1)).toEqual([]);
  expect([existsSync(first), existsSync(second)]).toEqual([false, true]);

  // However often: at every launch, it stays.
  for (let launch = 0; launch < 2; launch++) {
    expect(await cache.setCap(1)).toEqual([]);
    expect([existsSync(second), existsSync(repo.folder)]).toEqual([false, true]);
  }
});

test('what’s being deleted doesn’t count against the cap', async () => {
  const cache = await cacheFor(server());
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 2);
  const recent = await useRepo(cache, 'new');
  stampDaysAgo(recent, 1);
  const cap = await cache.size();
  // Something moved aside to delete, as a quit in the middle of it leaves, and as big as the rest.
  const trash = join(cache.root, 'tmp', '1-0.trash');
  mkdirSync(trash);
  writeFileSync(join(trash, 'pack'), randomBytes(cap));

  expect(await cache.setCap(cap)).toEqual([]);

  expect([existsSync(old), existsSync(recent), existsSync(trash)]).toEqual([true, true, true]);
});

test('a fetch that makes a clone keeps the cache under its cap', async () => {
  const cache = await cacheFor(server(), { cap: 1 });
  const old = await useRepo(cache, 'old');
  stampDaysAgo(old, 1);

  // Making `new` grows the cache past its cap, so the clone least recently used goes, but never
  // the one just made, which is open.
  const repo = await cache.open('owner', 'new');
  await fetch(repo);

  expect(existsSync(old)).toBe(false);
  expect(existsSync(repo.folder)).toBe(true);
});

const MB = 1024 * 1024;

/**
 * Makes the home of `owner/name`'s language server `adapter`, holding `bytes` of what it caches,
 * and has it look last used `days` ago.
 */
function homeOf(
  cache: Cache,
  name: string,
  adapter: string,
  { owner = 'owner', bytes = 4096, days = 0 } = {},
): string {
  const folder = cache.homeFolder(owner, name, adapter);
  mkdirSync(join(folder, 'index'), { recursive: true });
  writeFileSync(join(folder, 'index', 'data'), randomBytes(bytes));
  writtenDaysAgo(folder, days);
  return folder;
}

/** Whether each of `paths` is there. */
function there(...paths: string[]): boolean[] {
  return paths.map((path) => existsSync(path));
}

/** Lets go of `owner/name`'s server's hold, `release`, and waits until it has. */
async function stopServer(cache: Cache, name: string, release: () => void, owner = 'owner') {
  release();
  await eventually(() => cache.cloneLock(owner, name).servers === 0);
}

test('past its cap checkouts and servers’ homes go together, least recently used first, before any clone', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  checkoutUsedDaysAgo(oldCheckout, 10);
  checkoutUsedDaysAgo(newCheckout, 3);
  // A large home, used after one checkout and before the other.
  const home = homeOf(cache, 'new', 'ts', { bytes: 4 * MB, days: 5 });

  // Half the home under: the checkout used longest ago goes, then the home, and the cache is
  // under, so the other checkout and both clones stay.
  expect(await cache.setCap((await cache.size()) - 2 * MB)).toEqual([]);

  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect(there(oldCheckout, home, newCheckout)).toEqual([false, false, true]);
  expect(there(old, fresh)).toEqual([true, true]);
  expect(existsSync(join(cache.root, 'code/homes/owner'))).toBe(false);
});

test('past its cap nothing of a repository a server runs on goes, nor is anything removed for it', async () => {
  // Kept under its cap again soon after, and with no other maintenance to hold a clone meanwhile.
  const cache = await cacheFor(server(), { maintenance: { idleFor: 10, attempts: 0 } });
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  checkoutUsedDaysAgo(oldCheckout, 10);
  checkoutUsedDaysAgo(newCheckout, 3);
  const home = homeOf(cache, 'new', 'ts', { bytes: 4 * MB });
  const release = await cache.useForServer('owner', 'new', 'ts');

  // The home is what puts the cache over, but it stays while the server runs, with the checkout it
  // runs on, and removing the rest couldn't get the cache under: nothing goes, no clone and not the
  // other clone's checkout either.
  expect(await cache.setCap((await cache.size()) - 2 * MB)).toEqual([]);
  expect(there(home, newCheckout, oldCheckout)).toEqual([true, true, true]);
  expect(there(old, fresh)).toEqual([true, true]);

  // Once the server has stopped, the cache is kept under its cap again by itself. The home was
  // used last, as the server stopped, so both checkouts go before it, and the clones stay.
  await stopServer(cache, 'new', release);
  await eventually(() => !existsSync(home));
  expect(there(oldCheckout, newCheckout, old, fresh)).toEqual([false, false, true, true]);
});

test('a server stopping as the cache is kept under its cap has all of its repository kept, not part', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  checkoutUsedDaysAgo(oldCheckout, 10);
  checkoutUsedDaysAgo(newCheckout, 5);
  const home = homeOf(cache, 'new', 'ts', { bytes: 4 * MB, days: 3 });
  const stop = cache.cloneLock('owner', 'new').serve();
  // The server stops just after the cache first looks at whether anything uses its repository.
  const lockOf = cache.cloneLock.bind(cache);
  vi.spyOn(cache, 'cloneLock').mockImplementation((owner, name) => {
    if (name === 'new') queueMicrotask(stop);
    return lockOf(owner, name);
  });

  // Half the home under. The server ran as the cache was looked at, so its checkout and home both
  // count as kept, and removing the rest wouldn't get the cache under: nothing goes, never its
  // checkout kept while its home goes.
  expect(await cache.setCap((await cache.size()) - 2 * MB)).toEqual([]);
  expect(there(oldCheckout, newCheckout, home, old, fresh)).toEqual([true, true, true, true, true]);
});

test('past its cap what was used in the same second goes in the order its clones were used', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  checkoutUsedDaysAgo(oldCheckout, 1);
  // `new`'s checkout and `old`'s home were used in the same second, the home later in it, which
  // the checkout's stamp, in whole seconds, can't tell.
  const second = Math.floor((Date.now() - 3 * DAY) / 1000);
  checkoutUsedIn(newCheckout, second);
  const home = homeOf(cache, 'old', 'ts');
  const then = new Date(second * 1000 + 900);
  utimesSync(home, then, then);

  // A byte under: one of the two is enough, and `old`'s home goes, its clone used longest ago.
  expect(await cache.setCap((await cache.size()) - 1)).toEqual([]);

  expect(there(home, newCheckout, oldCheckout)).toEqual([false, true, true]);
});

test('a clone still goes while a server’s home stays, once the rest alone is over the cap', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  const home = homeOf(cache, 'new', 'ts', { bytes: 4 * MB });
  const release = await cache.useForServer('owner', 'new', 'ts');

  expect(await cache.setCap(1)).toEqual(['owner/old']);

  expect(there(old, fresh, home, checkoutOf(cache, 'new'))).toEqual([false, true, true, true]);
  release();
});

test('once nothing has a clone open, the cache is kept under its cap again by itself', async () => {
  const cache = await cacheFor(server(), { maintenance: { idleFor: 10, attempts: 0 } });
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  checkoutUsedDaysAgo(oldCheckout, 10);
  checkoutUsedDaysAgo(newCheckout, 3);
  // A large home of `old`'s, used after its checkout and before the other.
  const home = homeOf(cache, 'old', 'ts', { bytes: 4 * MB, days: 5 });
  const repo = await cache.open('owner', 'old');

  // Half the home under: what's open can't go, and the rest wouldn't get the cache under.
  expect(await cache.setCap((await cache.size()) - 2 * MB)).toEqual([]);
  expect(there(oldCheckout, home, newCheckout)).toEqual([true, true, true]);

  // The tab closes: the checkout used longest ago goes, then the home, and the cache is under, so
  // the other checkout and both clones stay.
  repo.close();
  await eventually(() => !existsSync(home));
  expect(there(oldCheckout, newCheckout, old, fresh)).toEqual([false, true, true, true]);
});

test('once the cache closes, keeping it under its cap removes nothing more', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  const checkouts = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];

  const capping = cache.setCap(1);
  await cache.close();

  expect(await capping).toEqual([]);
  expect(there(...checkouts, old, fresh)).toEqual([true, true, true, true]);
});

test('past its cap a home past a link stays, and frees nothing', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  const [oldCheckout, newCheckout] = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];
  checkoutUsedDaysAgo(oldCheckout, 10);
  checkoutUsedDaysAgo(newCheckout, 3);
  // The cache's folder of homes is reached through a link to a folder outside it, which holds a
  // large home used longest ago.
  const outside = tempFolder();
  const linked = join(outside, 'homes/owner/new/ts');
  mkdirSync(linked, { recursive: true });
  writeFileSync(join(linked, 'data'), randomBytes(4 * MB));
  writtenDaysAgo(linked, 20);
  symlinkSync(outside, join(cache.root, 'code'));

  // A byte under: the home can't be moved aside, so the checkout used longest ago goes instead.
  expect(await cache.setCap((await cache.size()) - 1)).toEqual([]);

  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect(there(join(linked, 'data'), oldCheckout, newCheckout)).toEqual([true, false, true]);
});

test('past its cap a checkout past a link stays, and frees nothing', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  // The owner's folder of checkouts is reached through a link to a folder outside the cache, which
  // holds both checkouts.
  const owner = join(cache.root, 'checkouts/github.com/owner');
  const outside = join(tempFolder(), 'owner');
  renameSync(owner, outside);
  symlinkSync(outside, owner);
  const checkouts = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];

  // A byte under: neither checkout can be moved aside, so the clone used longest ago goes instead.
  expect(await cache.setCap((await cache.size()) - 1)).toEqual(['owner/old']);

  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect(there(...checkouts, old, fresh)).toEqual([true, true, false, true]);
});

test('past its cap a checkout kept past a link counts for nothing, so the clone used longest ago still goes', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 10);
  stampDaysAgo(fresh, 1);
  // A server runs on `new`, and the owner's folder of checkouts, which holds both, is reached
  // through a link to a folder outside the cache, which the cache's size doesn't count.
  const stop = cache.cloneLock('owner', 'new').serve();
  const owner = join(cache.root, 'checkouts/github.com/owner');
  const outside = join(tempFolder(), 'owner');
  renameSync(owner, outside);
  symlinkSync(outside, owner);
  const checkouts = [checkoutOf(cache, 'old'), checkoutOf(cache, 'new')];

  // A byte under: `new`'s checkout is kept, but holds back nothing the cache doesn't count, so with
  // `old`'s checkout unable to go, `old` goes.
  expect(await cache.setCap((await cache.size()) - 1)).toEqual(['owner/old']);

  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect(there(...checkouts, old, fresh)).toEqual([true, true, false, true]);
  stop();
});

test('past its cap a repository that comes into use as the run reaches it stays, and the next goes', async () => {
  const cache = await cacheFor(server(['old', 'mid', 'new']));
  const clones: string[] = [];
  for (const name of ['old', 'mid', 'new']) clones.push(await useRepo(cache, name));
  const checkouts = ['old', 'mid', 'new'].map((name) => checkoutOf(cache, name));
  for (const [index, days] of [10, 5, 1].entries()) stampDaysAgo(clones[index] ?? '', days);
  for (const [index, days] of [10, 5, 3].entries()) {
    checkoutUsedDaysAgo(checkouts[index] ?? '', days);
  }
  // `old` is free as the run looks at what's in use, and opened just as the run comes to remove
  // something of it: opening counts at once, so removing it is refused.
  const lock = cache.cloneLock('owner', 'old');
  const tryRemove = lock.tryRemove.bind(lock);
  const removing = vi.spyOn(lock, 'tryRemove');
  let close: (() => void) | undefined;
  const openAsRemoved = () =>
    removing.mockImplementationOnce((...args) => {
      close = lock.use();
      return tryRemove(...args);
    });

  // A byte under: `old`'s checkout stays and frees nothing, so `mid`'s goes in its place, and then
  // the cache is under.
  openAsRemoved();
  expect(await cache.setCap((await cache.size()) - 1)).toEqual([]);
  expect(await cache.size()).toBeLessThanOrEqual(cache.cap);
  expect(there(...checkouts)).toEqual([true, false, true]);

  // Nothing fits: `old` comes into use again, so of the clones `mid` goes in its place, and `new`,
  // used last, stays.
  close?.();
  openAsRemoved();
  expect(await cache.setCap(1)).toEqual(['owner/mid']);
  expect(there(...clones, ...checkouts)).toEqual([true, false, true, true, false, false]);
  close?.();
});

test('keeping the cache under its cap never runs beside removing what’s unused or clearing it', async () => {
  const logged: string[] = [];
  const cache = await cacheFor(server(), { log: (line) => logged.push(line) });
  const now = Date.now();
  // `old`, a clone alone, was last used 40 days ago, so removing what's unused takes it.
  const repo = await cache.open('owner', 'old');
  await fetch(repo);
  repo.close();
  const old = repo.folder;
  writeFileSync(join(old, 'lo-last-used'), `${Math.floor((now - 40 * DAY) / 1000)}\n`);
  const fresh = await useRepo(cache, 'new');
  const newCheckout = checkoutOf(cache, 'new');
  // A byte under: once `old` has gone, the cache is under.
  const cap = (await cache.size()) - 1;
  // Removing what's unused holds on as it comes to remove `old`, until let go.
  const reached = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const trash = cache.trash.bind(cache);
  vi.spyOn(cache, 'trash').mockImplementation(async (path) => {
    if (path === cache.checkoutsFolder('owner', 'old')) {
      reached.resolve();
      await held.promise;
    }
    return trash(path);
  });

  const unused = cache.removeUnused(now);
  await reached.promise;
  // Asked meanwhile, keeping the cache under its cap waits its turn: it hasn't even looked at
  // whether the cache is closing, which a run started at once would have by now.
  const closing = vi.spyOn(cache, 'closing', 'get');
  const capped = cache.setCap(cap);
  const cleared = cache.clear();
  await Promise.resolve();
  const looked = closing.mock.calls.length;
  held.resolve();
  expect(looked).toBe(0);

  expect(await unused).toEqual(['owner/old']);
  // It counted the cache once `old` had gone, so it was under, and removed nothing.
  expect(await capped).toEqual([]);
  expect(logged.filter((line) => line.includes("past the cache's cap"))).toEqual([]);
  // Clearing went last, and found nothing in use to leave.
  expect(await cleared).toEqual([]);
  expect(there(old, fresh, newCheckout)).toEqual([false, false, false]);
});

test('a server waits for cleanup removing anything of its repository, but not for replays, until its signal aborts', async () => {
  const cache = await cacheFor(server());
  await useRepo(cache, 'new');
  const lock = cache.cloneLock('owner', 'new');
  let held = false;
  const removing = lock.tryRemove('keeping the cache small');
  const waiting = cache.useForServer('owner', 'new', 'ts').then((release) => {
    held = true;
    return release;
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  // Counted at once, so no other removal starts, but held only once the removal is done.
  expect([held, lock.servers]).toEqual([false, 1]);
  removing?.();
  await stopServer(cache, 'new', await waiting);

  // Collecting replayed trees takes nothing a server reads, so it's not waited for.
  const collecting = lock.tryRemove('removing replayed trees', undefined, 'objects');
  expect(collecting).toBeDefined();
  await stopServer(cache, 'new', await cache.useForServer('owner', 'new', 'ts'));
  collecting?.();

  // Its signal stops it waiting, and it counts for nothing then.
  const again = lock.tryRemove('keeping the cache small');
  const controller = new AbortController();
  const reason = new Error('the tab was closed');
  const aborted = cache.useForServer('owner', 'new', 'ts', { signal: controller.signal });
  controller.abort(reason);
  await expect(aborted).rejects.toBe(reason);
  expect(lock.servers).toBe(0);
  again?.();
});

test('a server’s home is stamped while it runs, and as it stops before its repository is let go', async () => {
  const cache = await cacheFor(server());
  await useRepo(cache, 'new');
  const home = homeOf(cache, 'new', 'ts');
  const lock = cache.cloneLock('owner', 'new');
  const recent = () => Date.now() - statSync(home).mtimeMs < 60_000;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const release = await cache.useForServer('owner', 'new', 'ts');

  // As if it started long ago: every few minutes it's stamped again.
  writtenDaysAgo(home, 10);
  vi.advanceTimersByTime(STAMP_EVERY);
  await eventually(recent);

  // Its stop is stamped before cleanup could take the repository.
  writtenDaysAgo(home, 10);
  release();
  expect(lock.servers).toBe(1);
  await eventually(() => lock.servers === 0);
  expect(recent()).toBe(true);
});

test('a clone’s homes go with it, but never while a server runs on it', async () => {
  const cache = await cacheFor(server());
  const [old, fresh] = [await useRepo(cache, 'old'), await useRepo(cache, 'new')];
  stampDaysAgo(old, 31);
  const homes = [homeOf(cache, 'old', 'ts'), homeOf(cache, 'old', 'go')];
  const kept = homeOf(cache, 'new', 'ts');
  const release = await cache.useForServer('owner', 'old', 'ts');

  // Unused for a month, but a server runs on it: it stays, with its checkout and homes.
  expect(await cache.removeUnused()).toEqual([]);
  expect(there(old, checkoutOf(cache, 'old'), ...homes)).toEqual([true, true, true, true]);
  // Nor does clearing the cache take any of it.
  expect(await cache.clear()).toEqual(['owner/old']);
  expect(there(old, ...homes)).toEqual([true, true, true]);
  expect(existsSync(kept)).toBe(false);

  // Once it has stopped, they all go together, moved aside then deleted.
  await stopServer(cache, 'old', release);
  expect(await cache.removeUnused()).toEqual(['owner/old']);
  expect(there(old, ...homes)).toEqual([false, false, false]);
  expect(readdirSync(join(cache.root, 'code/homes'))).toEqual([]);
  expect(readdirSync(join(cache.root, 'tmp'))).toEqual([]);
  expect(existsSync(fresh)).toBe(false);
});

test('cleanup removes the homes of clones that are gone, but none past a link or a server runs with', async () => {
  const cache = await cacheFor(server());
  await useRepo(cache, 'new');
  const kept = homeOf(cache, 'new', 'ts');
  // Homes left from before homes went with their clones.
  const left = [homeOf(cache, 'old', 'ts'), homeOf(cache, 'ghost', 'ts', { owner: 'someone' })];
  const running = homeOf(cache, 'busy', 'ts', { owner: 'someone' });
  const release = await cache.useForServer('someone', 'busy', 'ts');
  // A link in place of a repository's homes, to a folder outside the cache.
  const outside = outsideFolder();
  symlinkSync(outside, join(cache.root, 'code/homes/someone/linked'));

  expect(await cache.removeUnused()).toEqual([]);

  expect(there(...left)).toEqual([false, false]);
  expect(existsSync(join(cache.root, 'code/homes/owner/old'))).toBe(false);
  expect(there(kept, running)).toEqual([true, true]);
  expect(untouched(outside)).toBe(true);

  // The server's goes once it has stopped.
  await stopServer(cache, 'busy', release, 'someone');
  await cache.removeUnused();
  expect(existsSync(running)).toBe(false);
  expect(untouched(outside)).toBe(true);
});

/** Twenty numbered lines, with `edits` in place of some. */
function lines(edits: Record<number, string>): string {
  return Array.from(
    { length: 20 },
    (_, index) => `${edits[index + 1] ?? `line ${index + 1}`}\n`,
  ).join('');
}

/** Whether the clone at `gitDir` has `oid`, which must not be downloaded. */
function hasObject(gitDir: string, oid: string): boolean {
  try {
    git(gitDir, '-c', 'remote.origin.url=file:///nowhere', 'cat-file', '-e', oid);
    return true;
  } catch {
    return false;
  }
}

test('cleanup collects the trees comparisons replayed', async () => {
  // Pull request #1 changes line 3 of a.txt, trunk then line 18, and r2 is r1 rebased with line 10
  // changed too: replaying r1 merges a.txt into a file that exists only in the clone.
  const made = repoServer();
  const remote = made.repo('owner', 'repo');
  const m1 = parseOid(remote.write('a.txt', lines({})).commit('m1'));
  remote.publish('refs/heads/trunk');
  remote
    .switch('feature')
    .write('a.txt', lines({ 3: "the PR's" }))
    .commit('r1');
  remote.publish('refs/pull/1/head');
  const cache = await cacheFor(made);
  const repo = await cache.open('owner', 'repo');
  const r1 = await fetch(repo);
  const m2 = parseOid(
    remote
      .switch('trunk')
      .write('a.txt', lines({ 18: "trunk's" }))
      .commit('m2'),
  );
  remote.publish('refs/heads/trunk');
  remote
    .switch('feature-2')
    .write('a.txt', lines({ 3: "the PR's", 10: 'rebased', 18: "trunk's" }))
    .commit('r2');
  remote.publish('refs/pull/1/head');
  const r2 = await fetch(repo);
  const comparison = await compared(repo, { base: m1, head: r1 }, { base: m2, head: r2 });
  const merged = git(repo.folder, 'rev-parse', `${comparison.old}:a.txt`);
  expect(remote.has(merged)).toBe(false);

  // While the clone is open, a comparison from it may be shown.
  await cache.removeUnused();
  expect(hasObject(repo.folder, merged)).toBe(true);
  expect(hasObject(repo.folder, comparison.old)).toBe(true);

  repo.close();
  await cache.removeUnused();

  expect(hasObject(repo.folder, merged)).toBe(false);
  expect(hasObject(repo.folder, comparison.old)).toBe(false);
  expect(git(repo.folder, 'for-each-ref', 'refs/lo/replays/')).toBe('');
  // What was fetched stays.
  expect(hasObject(repo.folder, r2)).toBe(true);
});

test('repacks with gits own geometric repack only where it takes promisor packs', () => {
  // 2.53's release notes: "git repack --geometric" did not work with promisor packs.
  expect(
    [54, 53, 52, 45].map((minor) => repacksGeometrically({ major: 2, minor, patch: 0 })),
  ).toEqual([true, true, false, false]);
  expect(repackArguments({ kind: 'geometric', roll: [], keep: [] })).toContain('--geometric=2');
  // A whole repack loosens what nothing reaches rather than dropping it.
  const whole = repackArguments({ kind: 'full' });
  expect(whole).toEqual(expect.arrayContaining(['-A', '-d']));
  expect(whole).not.toContain('-a');
});

test('splits packs as gits geometric repack does', () => {
  // Already a progression: each at least twice everything smaller.
  expect(geometricSplit([1, 2, 4, 8])).toBe(0);
  expect(geometricSplit([])).toBe(0);
  // The small ones roll, and so does a pack less than twice what they come to.
  expect(geometricSplit([1, 1, 10, 100])).toBe(2);
  expect(geometricSplit([1, 1, 1, 100])).toBe(3);
  expect(geometricSplit([1, 1, 1, 1, 1, 1, 1, 1, 4])).toBe(9);
  expect(geometricSplit([1, 1, 1, 1, 1, 1, 1, 1, 60])).toBe(8);
});

/** Files pull request #1 adds. All but the last are downloaded, one download each. */
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'unread'].map((name) => `${name}.txt`);

/** Every pack of the clone at `gitDir`, and whether each has its `.promisor` marker. */
function packFiles(gitDir: string): { name: string; promisor: boolean }[] {
  const pack = join(gitDir, 'objects', 'pack');
  return readdirSync(pack)
    .filter((name) => name.endsWith('.pack'))
    .map((name) => ({
      name,
      promisor: existsSync(join(pack, name.replace(/\.pack$/u, '.promisor'))),
    }));
}

/** The loose refs under `refs/lo` of the clone at `gitDir`. */
function looseRefs(gitDir: string): string[] {
  const folder = join(gitDir, 'refs', 'lo');
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * A cache using `options.git`, noting to `options.log`, with `owner/repo`: a pack for its fetch and
 * one for each file downloaded on its own. With `history`, trunk has that many commits more, which
 * make the fetch's pack far bigger than the others.
 */
async function manyPacks(
  options: {
    git?: Git;
    log?: (line: string) => void;
    maintenance?: Partial<MaintenanceTimes>;
    history?: number;
    files?: readonly string[];
  } = {},
) {
  const files = options.files ?? FILES;
  const made = repoServer();
  const remote = made.repo('owner', 'repo');
  remote.write('README.md', '# repo\n').commit('base');
  for (let commit = 0; commit < (options.history ?? 0); commit++) {
    remote.write('README.md', `# repo, ${commit}\n`).commit(`commit ${commit}`);
  }
  remote.publish('refs/heads/trunk');
  remote.switch('feature');
  for (const file of files) remote.write(file, `${file}\n`);
  remote.commit('files');
  remote.publish('refs/pull/1/head');
  const cache = await cacheFor(made, {
    git: options.git ?? (await foundGit()),
    log: options.log,
    maintenance: options.maintenance,
  });
  const repo = await cache.open('owner', 'repo');
  const head = await fetch(repo);
  for (const file of files.slice(0, -1)) await repo.downloadFiles(head, [Buffer.from(file)]);
  repo.close();
  return { cache, remote, head, gitDir: repo.folder };
}

test('repacks a clone with too many packs', async () => {
  const found = await foundGit();
  // The git found, and one that says it's too old to repack geometrically.
  for (const program of [
    found,
    new Git(found.program, { major: 2, minor: 41, patch: 0 }, found.inherited),
  ]) {
    const { cache, remote, head, gitDir } = await manyPacks({ git: program });
    const before = packFiles(gitDir).length;
    expect(before).toBeGreaterThanOrEqual(FILES.length);
    expect(looseRefs(gitDir)).not.toEqual([]);

    // Without the server, so repacking needs no network.
    const moved = `${remote.gitDir}.moved`;
    renameSync(remote.gitDir, moved);
    expect(await cache.repack(FILES.length / 2)).toEqual(['owner/repo']);

    const after = packFiles(gitDir);
    expect(after.length).toBeLessThanOrEqual(2);
    // Every pack is still a promisor pack, so what isn't downloaded stays downloadable.
    expect(after.every((pack) => pack.promisor)).toBe(true);
    // The refs are packed.
    expect(looseRefs(gitDir)).toEqual([]);
    // What was downloaded reads without the server.
    const repo = await cache.open('owner', 'repo');
    for (const file of FILES.slice(0, -1)) {
      expect((await repo.readFile(head, Buffer.from(file)))?.toString()).toBe(`${file}\n`);
    }
    expect(await repo.pullRevisions(1)).toContain(head);
    // And what wasn't still downloads once the server is back.
    renameSync(moved, remote.gitDir);
    await repo.downloadFiles(head, [Buffer.from('unread.txt')]);
    expect((await repo.readFile(head, Buffer.from('unread.txt')))?.toString()).toBe('unread.txt\n');
    repo.close();
  }
});

test('a geometric repack rolls the small packs into one and leaves the big one be', async () => {
  const found = await foundGit();
  // The git found, and one that says it's too old to repack a partial clone geometrically, which
  // Lo rolls up itself: the oldest-git job runs both with git 2.45.
  for (const program of [
    found,
    new Git(found.program, { major: 2, minor: 41, patch: 0 }, found.inherited),
  ]) {
    // The fetch's pack holds trunk's sixty commits and trees; each download's, one file.
    const { cache, remote, head, gitDir } = await manyPacks({ git: program, history: 30 });
    const [big, ...small] = packFiles(gitDir).toSorted(
      (a, b) =>
        statSync(join(gitDir, 'objects', 'pack', b.name)).size -
        statSync(join(gitDir, 'objects', 'pack', a.name)).size,
    );
    expect(small).toHaveLength(FILES.length - 1);
    const bigPath = join(gitDir, 'objects', 'pack', big?.name ?? '');
    const unrolled = statSync(bigPath);
    const objects = packedObjects(gitDir);

    expect(await cache.repack(1)).toEqual(['owner/repo']);

    const after = packFiles(gitDir);
    expect(after).toHaveLength(2);
    // The big pack is the same file, never rewritten, and no object is in both packs.
    expect(after.map((pack) => pack.name)).toContain(big?.name);
    expect([statSync(bigPath).ino, statSync(bigPath).mtimeMs]).toEqual([
      unrolled.ino,
      unrolled.mtimeMs,
    ]);
    expect(packedObjects(gitDir)).toBe(objects);
    expect(after.every((pack) => pack.promisor)).toBe(true);
    const repo = await cache.open('owner', 'repo');
    renameSync(remote.gitDir, `${remote.gitDir}.moved`);
    for (const file of FILES.slice(0, -1)) {
      expect((await repo.readFile(head, Buffer.from(file)))?.toString()).toBe(`${file}\n`);
    }
    renameSync(`${remote.gitDir}.moved`, remote.gitDir);
    await repo.downloadFiles(head, [Buffer.from('unread.txt')]);
    expect((await repo.readFile(head, Buffer.from('unread.txt')))?.toString()).toBe('unread.txt\n');
    repo.close();
  }
});

test('a geometric repack never rolls a pack with a keep file, and leaves the keep file be', async () => {
  const found = await foundGit();
  // git's own geometric repack, and Lo's roll-up for older gits.
  for (const program of [
    found,
    new Git(found.program, { major: 2, minor: 41, patch: 0 }, found.inherited),
  ]) {
    const { cache, gitDir } = await manyPacks({ git: program, history: 30 });
    const folder = join(gitDir, 'objects', 'pack');
    const [, kept, ...rest] = packFiles(gitDir).toSorted(
      (a, b) => statSync(join(folder, b.name)).size - statSync(join(folder, a.name)).size,
    );
    expect(rest.length).toBeGreaterThanOrEqual(2);
    // As a fetch git was stopped in leaves one, or as anyone may ask git to keep a pack.
    const keep = join(folder, kept?.name.replace(/\.pack$/u, '.keep') ?? '');
    writeFileSync(keep, 'kept\n');
    const objects = packedObjects(gitDir);

    expect(await cache.repack(1)).toEqual(['owner/repo']);

    const after = packFiles(gitDir).map((pack) => pack.name);
    // The big pack, the kept one, and the rest rolled into one.
    expect(after).toHaveLength(3);
    expect(after).toContain(kept?.name);
    expect(readFileSync(keep, 'utf8')).toBe('kept\n');
    expect(packedObjects(gitDir)).toBe(objects);
  }
});

test('a clone whose packs piled up is repacked whole only while nobody has it open', async () => {
  const files = Array.from({ length: PACK_LIMIT + 2 }, (_, index) => `${index}.txt`);
  for (const open of [true, false]) {
    const logged: string[] = [];
    // The fetch's pack holds more than twice what the downloads' do in all.
    const { cache, gitDir } = await manyPacks({
      files,
      history: 70,
      log: (line) => logged.push(line),
    });
    expect(packFiles(gitDir)).toHaveLength(PACK_LIMIT + 2);
    const repo = open ? await cache.open('owner', 'repo') : undefined;

    expect(await cache.repack(1)).toEqual(['owner/repo']);

    repo?.close();
    // Open, it's repacked geometrically, leaving the fetch's big pack be; closed, whole.
    const how = open ? 'geometrically' : 'whole';
    expect(logged.filter((line) => line.startsWith('repacked'))).toEqual([
      expect.stringContaining(`repacked owner/repo ${how} from ${PACK_LIMIT + 2} packs to `),
    ]);
    expect(packFiles(gitDir)).toHaveLength(open ? 2 : 1);
  }
});

test('a tree pinned while a whole repack runs stays, though the repack found nothing reaching it', async () => {
  // A git whose repack, once its pack-objects of everything reachable is done, waits for `go`
  // before telling repack what it wrote: repack removes the old packs only after the test pins.
  const dir = tempFolder();
  const [packed, go] = [join(dir, 'packed'), join(dir, 'go')];
  const exec = execFileSync(gitProgram(), ['--exec-path'], { encoding: 'utf8' }).trim();
  const children = join(dir, 'exec');
  mkdirSync(children);
  script(
    join(children, 'git'),
    [
      `export GIT_EXEC_PATH='${exec}'`,
      'case " $* " in',
      '  *" pack-objects "*" --all "*)',
      `    '${exec}/git' "$@" > '${dir}/written'; status=$?`,
      `    touch '${packed}'`,
      `    i=0; while [ ! -e '${go}' ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done`,
      `    cat '${dir}/written'; exit $status;;`,
      'esac',
      `exec '${exec}/git' "$@"`,
    ].join('\n'),
  );
  const program = wrappedGit(join(dir, 'git'), {
    before: `case " $* " in *" repack "*) export GIT_EXEC_PATH='${children}';; esac`,
  });
  const found = await gitAt(program, { env: process.env, platform: process.platform });
  if (found.status !== 'found') throw new Error(`found ${found.status}`);
  // Pull request #1 changes line 3 of a.txt, trunk then line 18 and adds enough files that
  // downloading them one by one piles up packs, and r2 is r1 rebased with line 10 changed too.
  const made = repoServer();
  const remote = made.repo('owner', 'repo');
  const m1 = parseOid(remote.write('a.txt', lines({})).commit('m1'));
  remote.publish('refs/heads/trunk');
  remote
    .switch('feature')
    .write('a.txt', lines({ 3: "the PR's" }))
    .commit('r1');
  remote.publish('refs/pull/1/head');
  const cache = await cacheFor(made, { git: found.git });
  const repo = await cache.open('owner', 'repo');
  const r1 = await fetch(repo);
  remote.switch('trunk').write('a.txt', lines({ 18: "trunk's" }));
  const files = Array.from({ length: PACK_LIMIT + 1 }, (_, index) => `${index}.txt`);
  for (const file of files) remote.write(file, `${file}\n`);
  const m2 = parseOid(remote.commit('m2'));
  remote.publish('refs/heads/trunk');
  remote
    .switch('feature-2')
    .write('a.txt', lines({ 3: "the PR's", 10: 'rebased', 18: "trunk's" }))
    .commit('r2');
  remote.publish('refs/pull/1/head');
  const r2 = await fetch(repo);
  const [old, now] = [
    { base: m1, head: r1 },
    { base: m2, head: r2 },
  ];
  // 1. The replayed tree is packed, then no longer pinned.
  const tree = (await compared(repo, old, now)).old;
  git(repo.folder, 'repack', '-a', '-d', '-q');
  repo.close();
  (await cache.open('owner', 'repo')).close();
  expect(git(repo.folder, 'for-each-ref', 'refs/lo/replays/')).toBe('');
  expect(hasObject(repo.folder, tree)).toBe(true);
  const downloading = await cache.open('owner', 'repo');
  for (const file of files) await downloading.downloadFiles(r2, [Buffer.from(file)]);
  downloading.close();
  expect(packFiles(repo.folder).length).toBeGreaterThan(PACK_LIMIT);

  // 2. A whole repack, with nobody having the clone open, finds nothing reaching the tree.
  const repacking = cache.repack(1);
  await eventually(() => existsSync(packed));
  // 3. Compared again, offline, the replay finds the tree already there, and pins it.
  const offline = await cache.openOffline('owner', 'repo');
  if (offline === undefined) throw new Error('the clone is gone');
  expect((await compared(offline, old, now)).old).toBe(tree);
  expect(git(repo.folder, 'for-each-ref', '--format=%(objectname)', 'refs/lo/replays/')).toBe(tree);
  writeFileSync(go, '');
  expect(await repacking).toEqual(['owner/repo']);

  // 4. The pinned tree is still there.
  expect(hasObject(repo.folder, tree)).toBe(true);
  expect((await offline.readFile(tree, Buffer.from('a.txt')))?.toString()).toBe(
    lines({ 3: "the PR's", 18: "trunk's" }),
  );
  offline.close();
});

test('leaves clones under the limit or being written to alone', async () => {
  const { cache, gitDir } = await manyPacks();
  const before = packFiles(gitDir).length;

  expect(await cache.repack(before)).toEqual([]);
  expect(packFiles(gitDir)).toHaveLength(before);

  // A fetch holds the clone's lock.
  const release = await cache.cloneLock('owner', 'repo').acquire('fetching pull request #1');
  expect(await cache.repack(1)).toEqual([]);
  expect(packFiles(gitDir)).toHaveLength(before);
  release();
});

/** How long the tests' maintenance has to finish once someone waits for its clone. */
const GRACE = 300;

/** The command lines of the processes on this machine that mention `text`. */
function processesMentioning(text: string): string[] {
  return execFileSync('ps', ['axww', '-o', 'command='], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.includes(text) && !line.includes('ps axww'));
}

/**
 * The commands a repack runs, as `case` patterns: `git repack`, or for a git too old to repack a
 * partial clone geometrically, the `git pack-objects` Lo rolls packs up with.
 */
const REPACKS = '*" repack "*|*" pack-objects --stdin-packs "*';

/**
 * A git that runs the commands `pattern` matches, `case` patterns such as {@link REPACKS}, only
 * once `go` exists, until then waiting in a shell named `marker`, having made `started`. With
 * `stubborn`, it makes locks in the clone first, on packed refs and on a loose ref, as packing refs
 * takes them, and ignores SIGTERM, as a git that only SIGKILL stops, which can't remove its own
 * lock.
 */
async function slowGit(pattern: string, options: { stubborn?: boolean } = {}) {
  const dir = tempFolder();
  const [started, go] = [join(dir, 'started'), join(dir, 'go')];
  const marker = `lo-slow-${pattern.replaceAll(/\W+/gu, '-')}-${Date.now()}`;
  // A minute at most, so a test that fails leaves nothing running for long.
  const wait = `i=0; while [ ! -e '${go}' ] && [ \\$i -lt 1200 ]; do sleep 0.05; i=\\$((i+1)); done`;
  const program = wrappedGit(join(dir, 'git'), {
    before: [
      'for arg; do case $arg in --git-dir=*) gitdir=${arg#--git-dir=};; esac; done',
      `if [ ! -e '${go}' ]; then`,
      '  case " $* " in',
      `    ${pattern})`,
      ...(options.stubborn
        ? [
            "      trap '' TERM",
            '      touch "$gitdir/packed-refs.lock" "$gitdir/refs/lo/pull/1/head.lock"',
          ]
        : []),
      `      touch '${started}'`,
      `      sh -c "${wait}" ${marker};;`,
      '  esac',
      'fi',
    ].join('\n'),
  });
  const found = await gitAt(program, { env: process.env, platform: process.platform });
  if (found.status !== 'found') throw new Error(`found ${found.status}`);
  return { git: found.git, started, go, marker };
}

test('an open behind a long repack gets the clone at once, and the repack runs again later', async () => {
  const slow = await slowGit(REPACKS);
  const logged: string[] = [];
  const { cache, gitDir } = await manyPacks({
    git: slow.git,
    log: (line) => logged.push(line),
    maintenance: { grace: GRACE },
  });
  const before = packFiles(gitDir).length;
  const repacking = cache.repack(1);
  await eventually(() => existsSync(slow.started));

  const began = Date.now();
  const repo = await cache.open('owner', 'repo');

  // Once the repack's grace and the second a git has to stop are up, not the half hour a repack
  // may take.
  expect(Date.now() - began).toBeGreaterThanOrEqual(GRACE);
  expect(Date.now() - began).toBeLessThan(GRACE + STOP_GRACE + 1000);
  expect(await repacking).toEqual([]);
  expect(packFiles(gitDir)).toHaveLength(before);
  expect(logged).toContain(
    'stopped repacking owner/repo for opening its local copy, to do again later',
  );
  await eventually(() => processesMentioning(slow.marker).length === 0, 2000);
  repo.close();

  writeFileSync(slow.go, '');
  expect(await cache.repack(1)).toEqual(['owner/repo']);
  expect(packFiles(gitDir).length).toBeLessThan(before);
});

test('a pack-refs killed part way leaves no lock behind, so refs pack again', async () => {
  const slow = await slowGit('*" pack-refs "*', { stubborn: true });
  const { cache, gitDir } = await manyPacks({ git: slow.git, maintenance: { grace: GRACE } });
  const locks = ['packed-refs.lock', 'refs/lo/pull/1/head.lock'].map((lock) => join(gitDir, lock));
  const repacking = cache.repack(1);
  await eventually(() => existsSync(slow.started));
  expect(locks.map((lock) => existsSync(lock))).toEqual([true, true]);

  const began = Date.now();
  const repo = await cache.open('owner', 'repo');

  // Killed once its grace and the second it had to stop by itself were up.
  expect(Date.now() - began).toBeLessThan(GRACE + STOP_GRACE + 1000);
  expect(await repacking).toEqual([]);
  expect(locks.map((lock) => existsSync(lock))).toEqual([false, false]);
  repo.close();
  git(gitDir, 'pack-refs', '--all');
  expect(looseRefs(gitDir)).toEqual([]);
});

test('cleanup removes a pack git never finished, once nobody holds the clone', async () => {
  const cache = await cacheFor(server());
  const folder = await useRepo(cache, 'old');
  const packs = join(folder, 'objects', 'pack');
  const finished = readdirSync(packs).toSorted();
  // As a git killed between renaming a pack and its index into place leaves them.
  const unfinished = ['.pack', '.promisor', '.rev'].map((extension) =>
    join(packs, `pack-${'0'.repeat(40)}${extension}`),
  );
  for (const path of unfinished) writeFileSync(path, '');

  // A fetch holds the clone.
  const release = await cache.cloneLock('owner', 'old').acquire('fetching pull request #1');
  await cache.removeUnused();
  expect(unfinished.every((path) => existsSync(path))).toBe(true);
  release();
  await cache.removeUnused();

  expect(unfinished.some((path) => existsSync(path))).toBe(false);
  expect(readdirSync(packs).toSorted()).toEqual(finished);
});

test('a fetch behind a repack stops it, and only then removes the packs it was writing', async () => {
  const slow = await slowGit(REPACKS);
  const { cache, head, gitDir } = await manyPacks({ git: slow.git, maintenance: { grace: GRACE } });
  const repo = await cache.open('owner', 'repo');
  const repacking = cache.repack(1);
  await eventually(() => existsSync(slow.started));
  // As the repack writes its pack.
  const writing = join(gitDir, 'objects', 'pack', `.tmp-${process.pid}-pack-repacking.pack`);
  writeFileSync(writing, '');

  await repo.downloadFiles(head, [Buffer.from('unread.txt')]);

  expect(await repacking).toEqual([]);
  expect(processesMentioning(slow.marker)).toEqual([]);
  expect(existsSync(writing)).toBe(false);
  expect((await repo.readFile(head, Buffer.from('unread.txt')))?.toString()).toBe('unread.txt\n');
  repo.close();
});

test('an open waiting for a fetch stops once its signal aborts', async () => {
  const cache = await cacheFor(server());
  await useRepo(cache, 'old');
  const release = await cache.cloneLock('owner', 'old').acquire('fetching pull request #1');
  const activities: Activity[] = [];
  const controller = new AbortController();
  const reason = new Error('the tab was closed');
  const opening = cache.open('owner', 'old', {
    progress: (activity) => activities.push(activity),
    signal: controller.signal,
  });
  await eventually(() => activities.some((activity) => activity.kind === 'waitingForLock'));

  controller.abort(reason);

  await expect(opening).rejects.toBe(reason);
  // It left the queue: the next open gets the clone once the fetch is done.
  release();
  const repo = await cache.open('owner', 'old');
  expect(cache.cloneLock('owner', 'old').users).toBe(1);
  repo.close();
});

test('reading offline stops cleanup collecting replays, and waits for it', async () => {
  const slow = await slowGit('*" prune --expire=now "*');
  const logged: string[] = [];
  const cache = await cacheFor(server(), {
    git: slow.git,
    log: (line) => logged.push(line),
    maintenance: { grace: GRACE },
  });
  const folder = await useRepo(cache, 'old');
  // A loose object, as a replay writes.
  const loose = gitBytes(folder, ['hash-object', '-w', '--stdin'], 'replayed\n').toString().trim();
  const cleaning = cache.removeUnused();
  await eventually(() => existsSync(slow.started));

  const began = Date.now();
  const repo = await cache.openOffline('owner', 'old');

  expect(repo).toBeDefined();
  expect(Date.now() - began).toBeLessThan(GRACE + STOP_GRACE + 1000);
  await cleaning;
  expect(logged).toContain(
    'stopped removing owner/old’s replayed trees for reading its local copy, to do again later',
  );
  expect(hasObject(folder, loose)).toBe(true);
  // While it's open, cleanup leaves the clone alone.
  writeFileSync(slow.go, '');
  await cache.removeUnused();
  expect(hasObject(folder, loose)).toBe(true);
  repo?.close();
  await cache.removeUnused();
  expect(hasObject(folder, loose)).toBe(false);
});

test('a fetch that makes a clone keeps the cache under its cap without waiting for replayed trees to go', async () => {
  const slow = await slowGit('*" prune --expire=now "*');
  const cache = await cacheFor(server(), { git: slow.git });
  const folder = await useRepo(cache, 'old');
  // A loose object, as a replay writes, so removing what's unused prunes the clone, which holds on.
  const loose = gitBytes(folder, ['hash-object', '-w', '--stdin'], 'replayed\n').toString().trim();
  let cleaned = false;
  const cleaning = cache.removeUnused().then(() => {
    cleaned = true;
  });
  await eventually(() => existsSync(slow.started));

  // Making `new`'s clone keeps the cache under its cap, which waits for removing what's unused but
  // not for the prune, so the fetch is done while the prune still holds on.
  const repo = await cache.open('owner', 'new');
  await fetch(repo);
  repo.close();
  expect(cleaned).toBe(false);

  writeFileSync(slow.go, '');
  await cleaning;
  expect(hasObject(folder, loose)).toBe(false);
});

test('a clone opened over and over still gets repacked, and its opens wait seconds at most', async () => {
  // Each repack takes a second, more than the clone's lock goes unheld between opens.
  const dir = tempFolder();
  const program = wrappedGit(join(dir, 'git'), {
    before: `case " $* " in ${REPACKS}) sleep 1;; esac`,
  });
  const found = await gitAt(program, { env: process.env, platform: process.platform });
  if (found.status !== 'found') throw new Error(`found ${found.status}`);
  const maintenance = { idleFor: 200, grace: 3000, attempts: 3 };
  const logged: string[] = [];
  const { cache, gitDir } = await manyPacks({
    git: found.git,
    log: (line) => logged.push(line),
    maintenance,
  });
  const before = packFiles(gitDir).length;
  expect(before).toBeGreaterThan(GEOMETRIC_LIMIT);

  const waits: number[] = [];
  const began = Date.now();
  while (packFiles(gitDir).length === before && Date.now() - began < 20_000) {
    const asked = Date.now();
    const repo = await cache.open('owner', 'repo');
    waits.push(Date.now() - asked);
    repo.close();
    // Just past the idle time, so the next open comes while the repack runs.
    await new Promise((resolve) => setTimeout(resolve, maintenance.idleFor + 100));
  }

  expect(packFiles(gitDir).length).toBeLessThan(before);
  expect(Math.max(...waits)).toBeLessThan(maintenance.grace + STOP_GRACE);
  // Some open waited for the repack to finish, rather than stop it.
  expect(logged.some((line) => line.startsWith('repacked owner/repo geometrically'))).toBe(true);
  expect(logged.some((line) => line.startsWith('stopped repacking'))).toBe(false);
});

test('a clone is looked at again once its lock is idle, a few times each launch at most', async () => {
  // Every repack fails, so it's tried each time the lock is idle, until the launch's attempts
  // are used up.
  const dir = tempFolder();
  const program = wrappedGit(join(dir, 'git'), {
    before: `case " $* " in ${REPACKS}) exit 1;; esac`,
  });
  const found = await gitAt(program, { env: process.env, platform: process.platform });
  if (found.status !== 'found') throw new Error(`found ${found.status}`);
  const logged: string[] = [];
  const { cache } = await manyPacks({
    git: found.git,
    log: (line) => logged.push(line),
    maintenance: { idleFor: 100, attempts: 2 },
  });
  const tried = () => logged.filter((line) => line.startsWith('can’t repack owner/repo')).length;

  for (let open = 0; open < 4; open++) {
    (await cache.open('owner', 'repo')).close();
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  expect(tried()).toBe(2);
});

test('replayed trees are collected once nobody has the clone open and its lock is idle, a server running or not', async () => {
  const cache = await cacheFor(server(), { maintenance: { idleFor: 100 } });
  const repo = await cache.open('owner', 'old');
  await fetch(repo);
  // A language server still stopping once the tab closes, which reads nothing collecting removes.
  const serving = await cache.useForServer('owner', 'old', 'ts');
  // A loose object, as a replay writes.
  const loose = gitBytes(repo.folder, ['hash-object', '-w', '--stdin'], 'replayed\n')
    .toString()
    .trim();

  // While it's open, a comparison from it may be shown.
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(hasObject(repo.folder, loose)).toBe(true);

  repo.close();

  await eventually(() => !hasObject(repo.folder, loose));
  serving();
});

test('closing the cache stops its maintenance at once, and starts no more', async () => {
  const slow = await slowGit(REPACKS);
  const logged: string[] = [];
  const { cache, gitDir } = await manyPacks({
    git: slow.git,
    log: (line) => logged.push(line),
    maintenance: { grace: 60_000 },
  });
  const before = packFiles(gitDir).length;
  const repacking = cache.repack(1);
  await eventually(() => existsSync(slow.started));

  const began = Date.now();
  await cache.close();

  // Without the grace someone waiting for the clone gives it.
  expect(Date.now() - began).toBeLessThan(STOP_GRACE + 1000);
  expect(await repacking).toEqual([]);
  expect(processesMentioning(slow.marker)).toEqual([]);
  expect(packFiles(gitDir)).toHaveLength(before);
  expect(logged).toContain('stopped repacking owner/repo for closing the cache, to do again later');
  expect(await cache.repack(1)).toEqual([]);
  expect(existsSync(join(cache.root, 'lo-cache.lock'))).toBe(false);
});

test('closing the cache waits for a prune it stopped, so no git outlives the cache’s lock', async () => {
  // A prune that only SIGKILL stops, which takes the grace a git gets to stop by itself.
  const slow = await slowGit('*" prune --expire=now "*', { stubborn: true });
  const logged: string[] = [];
  const cache = await cacheFor(server(), {
    git: slow.git,
    log: (line) => logged.push(line),
    maintenance: { grace: 60_000 },
  });
  const folder = await useRepo(cache, 'old');
  // A loose object, as a replay writes.
  gitBytes(folder, ['hash-object', '-w', '--stdin'], 'replayed\n');
  const cleaning = cache.removeUnused();
  await eventually(() => existsSync(slow.started));

  await cache.close();

  // The prune is gone, and so is what it left, before the cache's lock is.
  expect(processesMentioning(slow.marker)).toEqual([]);
  expect(existsSync(join(folder, 'packed-refs.lock'))).toBe(false);
  expect(existsSync(join(cache.root, 'lo-cache.lock'))).toBe(false);
  await cleaning;
  expect(logged).toContain(
    'stopped removing owner/old’s replayed trees for closing the cache, to do again later',
  );
});
