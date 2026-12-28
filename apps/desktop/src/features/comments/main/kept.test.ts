import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  attachmentPlace,
  avatarPlace,
  KeptFiles,
  PICTURES,
  postPlace,
  RENDERINGS,
  type Place,
} from './kept.ts';

const made: string[] = [];

afterEach(async () => {
  for (const folder of made.splice(0)) await rm(folder, { recursive: true, force: true });
});

/** Pictures kept in a folder of their own, as Lo's cache folder starts: without it. */
async function kept(cap?: number) {
  const outside = await mkdtemp(join(tmpdir(), 'lo-pictures-'));
  made.push(outside);
  const cacheFolder = join(outside, 'cache');
  const folder = join(cacheFolder, 'images');
  const said: string[] = [];
  const open = () => new KeptFiles(PICTURES, { cacheFolder, cap, log: (line) => said.push(line) });
  const pictures = open();
  return {
    outside,
    cacheFolder,
    folder,
    said,
    pictures,
    /** Another run's, over the same files. */
    again: open,
    /** Every file and folder in it, by its path there. */
    all: async () => (await readdir(folder, { recursive: true })).toSorted(),
    at: ({ folder: within, name }: Place) => join(folder, within, name),
  };
}

const ADDRESS = 'https://github.com/user-attachments/assets/08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
const OCTOCAT = attachmentPlace(ADDRESS, 'octocat');
const HUBOT = attachmentPlace(ADDRESS, 'hubot');
const NOBODY = attachmentPlace(ADDRESS, undefined);
const AVATAR = avatarPlace('avatar', 'octocat', 56);

/** `length` bytes, each `value`. */
const bytes = (length: number, value = 0) => new Uint8Array(length).fill(value);

/** Where the attachment `name` is kept, fetched as nobody. */
const named = (name: string) => attachmentPlace(name, undefined);

/** Who may read, write and open what's at `path`. */
const mode = async (path: string) => (await lstat(path)).mode & 0o777;

describe('KeptFiles', () => {
  it('keeps each picture for the next run, the last one kept at its place', async () => {
    const { pictures, again } = await kept();
    pictures.keep(OCTOCAT, bytes(3, 1));
    pictures.keep(OCTOCAT, bytes(2, 2));
    await pictures.settled();
    expect(await again().read(OCTOCAT)).toEqual(bytes(2, 2));
    // What one account fetched is never another's, whatever case its login is written in.
    expect(await pictures.read(attachmentPlace(ADDRESS, 'Octocat'))).toEqual(bytes(2, 2));
    for (const other of [HUBOT, NOBODY, AVATAR]) expect(await pictures.read(other)).toBeUndefined();
  });

  it('names nothing after what it was given, and lets only its owner read it', async () => {
    const { outside, pictures, all, at } = await kept();
    const odd = attachmentPlace('../../../x', '../..');
    const post = postPlace('../..', '../../../x');
    for (const place of [odd, post, OCTOCAT, AVATAR]) pictures.keep(place, bytes(1));
    await pictures.settled();
    const hash = '[0-9a-f]{64}';
    const one = new RegExp(`^(?:avatars/${hash}-56|account-${hash}/${hash})$`);
    const files = (await all()).filter((path) => path.includes('/'));
    expect(files).toHaveLength(4);
    for (const path of files) expect(path).toMatch(one);
    expect(await readdir(outside)).toEqual(['cache']);
    expect(await mode(at(AVATAR))).toBe(0o600);
    expect(await mode(join(at(AVATAR), '..'))).toBe(0o700);
    expect(await mode(join(at(AVATAR), '..', '..'))).toBe(0o700);
  });

  it('lets go of those used least recently past its cap, and keeps none too large', async () => {
    const { pictures, at } = await kept(8 * 4096);
    for (const [name, blocks, used] of [
      ['a', 3, 1],
      ['b', 3, 2],
    ] as const) {
      pictures.keep(named(name), bytes(blocks * 4096));
      await pictures.settled();
      await utimes(at(named(name)), used, used);
    }
    // Used now, so `b` goes first.
    await pictures.read(named('a'));
    pictures.keep(named('c'), bytes(4 * 4096));
    await pictures.settled();
    expect(await pictures.read(named('b'))).toBeUndefined();
    for (const name of ['a', 'c']) expect(await pictures.read(named(name))).toBeDefined();
    expect(await pictures.room()).toBe(7 * 4096);
    expect([PICTURES.cap, RENDERINGS.cap]).toEqual([128 * 1024 * 1024, 32 * 1024 * 1024]);

    const { cacheFolder } = await kept();
    expect([PICTURES.most, RENDERINGS.most]).toEqual([4 * 1024 * 1024, 1024 * 1024]);
    for (const kind of [PICTURES, RENDERINGS]) {
      const roomy = new KeptFiles(kind, { cacheFolder, log: () => {} });
      roomy.keep(named('most'), bytes(kind.most));
      roomy.keep(named('more'), bytes(kind.most + 1));
      await roomy.settled();
      expect(await roomy.read(named('most'))).toHaveLength(kind.most);
      expect(await roomy.read(named('more'))).toBeUndefined();
    }
  });

  it('counts posts and pictures apart, and neither pushes out the other', async () => {
    const { cacheFolder } = await kept();
    const opened = (kind: typeof PICTURES) =>
      new KeptFiles(kind, { cacheFolder, cap: 4 * 4096, log: () => {} });
    const [posts, pictures] = [opened(RENDERINGS), opened(PICTURES)];
    pictures.keep(OCTOCAT, bytes(4 * 4096));
    await pictures.settled();
    for (const post of ['a', 'b', 'c', 'd', 'e']) {
      posts.keep(postPlace('octocat', post), bytes(4096));
      await posts.settled();
    }
    // Past the cap, down to seven eighths of it: three of five.
    expect(await posts.room()).toBe(3 * 4096);
    expect(await pictures.room()).toBe(4 * 4096);
    expect(await pictures.read(OCTOCAT)).toBeDefined();
  });

  it('writes nothing anew that’s there already, which is used now all the same', async () => {
    const { pictures, at } = await kept();
    pictures.keep(OCTOCAT, bytes(3, 1));
    await pictures.settled();
    await utimes(at(OCTOCAT), 1, 1);
    const before = await lstat(at(OCTOCAT));
    pictures.keep(OCTOCAT, bytes(3, 1));
    await pictures.settled();
    const after = await lstat(at(OCTOCAT));
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBeGreaterThan(before.mtimeMs);
    // Nor are the same bytes counted twice.
    expect(await pictures.room()).toBe(4096);
    pictures.keep(OCTOCAT, bytes(3, 2));
    await pictures.settled();
    expect(await pictures.read(OCTOCAT)).toEqual(bytes(3, 2));
  });

  it('lets go as Lo starts of what wasn’t used for a month', async () => {
    const { pictures, again, at } = await kept();
    const day = 24 * 60 * 60;
    for (const [place, ago] of [
      [OCTOCAT, 31],
      [HUBOT, 29],
    ] as const) {
      pictures.keep(place, bytes(1));
      await pictures.settled();
      const used = Date.now() / 1000 - ago * day;
      await utimes(at(place), used, used);
    }
    const next = again();
    next.sweep(['octocat', 'hubot']);
    await next.settled();
    expect(await next.read(OCTOCAT)).toBeUndefined();
    expect(await next.read(HUBOT)).toBeDefined();
  });

  it('lets go of one picture, or of a bot’s at every size, and of no other', async () => {
    const { pictures } = await kept();
    const small = avatarPlace('bot', 'cursor', 40);
    const large = avatarPlace('bot', 'cursor', 400);
    // A person may have the bot's slug as their login.
    const person = avatarPlace('avatar', 'cursor', 40);
    for (const place of [small, large, person, OCTOCAT]) pictures.keep(place, bytes(1));
    const left = async () => {
      const read = [small, large, person, OCTOCAT].map((place) => pictures.read(place));
      return (await Promise.all(read)).map((each) => each !== undefined);
    };
    pictures.forget(small);
    await pictures.settled();
    expect(await left()).toEqual([false, true, true, true]);
    pictures.forgetBot('Cursor');
    await pictures.settled();
    expect(await left()).toEqual([false, false, true, true]);
  });

  it('deletes an account’s folder as it’s removed, what was still being kept too, and no one else’s', async () => {
    const { pictures, all, at } = await kept();
    pictures.keep(HUBOT, bytes(1));
    pictures.keep(OCTOCAT, bytes(1));
    await pictures.settled();
    pictures.keep(attachmentPlace('another', 'octocat'), bytes(PICTURES.most));
    pictures.forgetAccount('Octocat');
    await pictures.settled();
    expect(await pictures.read(HUBOT)).toEqual(bytes(1));
    expect(await all()).toEqual([HUBOT.folder, `${HUBOT.folder}/${HUBOT.name}`]);
    expect(await readFile(at(HUBOT))).toHaveLength(1);
  });

  it('renames an account’s folder out of reach first, and the next run deletes what’s left', async () => {
    const { folder, pictures, again, all, said } = await kept();
    pictures.keep(OCTOCAT, bytes(1));
    await pictures.settled();
    // Nothing in it can be deleted, as if Lo had quit before it was.
    await chmod(join(folder, OCTOCAT.folder), 0o500);
    pictures.forgetAccount('octocat');
    await pictures.settled();
    const [aside = '', ...rest] = await all();
    expect(aside).toMatch(/^removed-[0-9a-f-]{36}$/);
    expect(rest).toEqual([`${aside}/${OCTOCAT.name}`]);
    expect(said).toHaveLength(1);
    await chmod(join(folder, aside), 0o700);
    // Signed in again since, it has none of them back.
    const next = again();
    next.sweep(['octocat']);
    await next.settled();
    expect(await all()).toEqual([]);
  });

  it('deletes an account’s pictures where they are when their folder can’t be renamed', async () => {
    const { folder, pictures, all } = await kept();
    for (const place of [OCTOCAT, HUBOT]) pictures.keep(place, bytes(1));
    await pictures.settled();
    await chmod(folder, 0o500);
    pictures.forgetAccount('octocat');
    await pictures.settled();
    expect(await all()).toEqual(
      [OCTOCAT.folder, HUBOT.folder, `${HUBOT.folder}/${HUBOT.name}`].toSorted(),
    );
    await chmod(folder, 0o700);
  });

  it('deletes what an earlier run left of accounts that are gone, and of what it was writing', async () => {
    const { folder, pictures, again, all } = await kept();
    for (const place of [OCTOCAT, HUBOT, NOBODY, AVATAR]) pictures.keep(place, bytes(1));
    await pictures.settled();
    const part = join(folder, HUBOT.folder, `${crypto.randomUUID()}.part`);
    await writeFile(part, 'half');
    const next = again();
    next.sweep(['Hubot']);
    await next.settled();
    const left = [HUBOT, NOBODY, AVATAR].flatMap((place) => [
      place.folder,
      `${place.folder}/${place.name}`,
    ]);
    expect(await all()).toEqual(left.toSorted());
  });

  it('trims what earlier runs kept past the cap as it starts', async () => {
    const { pictures, cacheFolder, all } = await kept();
    for (const place of [OCTOCAT, HUBOT, NOBODY]) pictures.keep(place, bytes(4096));
    await pictures.settled();
    const smaller = new KeptFiles(PICTURES, { cacheFolder, cap: 4096, log: () => {} });
    smaller.sweep(['octocat', 'hubot']);
    await smaller.settled();
    expect((await all()).filter((path) => path.includes('/')).length).toBeLessThan(2);
  });

  it('clears them all, and says when some couldn’t be deleted, after deleting the rest', async () => {
    const { folder, pictures, all } = await kept();
    const fill = async () => {
      for (const place of [OCTOCAT, HUBOT, NOBODY, AVATAR]) pictures.keep(place, bytes(1));
      await pictures.settled();
    };
    // With nothing kept yet, there's nothing to clear.
    await pictures.clear();
    await fill();
    await pictures.clear();
    expect(await all()).toEqual([]);
    await fill();
    await chmod(join(folder, HUBOT.folder), 0o500);
    await expect(pictures.clear()).rejects.toThrow('EACCES');
    const [aside = '', ...rest] = await all();
    expect(rest).toEqual([`${aside}/${HUBOT.name}`]);
    await chmod(join(folder, aside), 0o700);
  });

  it('leaves alone what it didn’t make', async () => {
    const { folder, pictures, all } = await kept();
    pictures.keep(OCTOCAT, bytes(1));
    await pictures.settled();
    await mkdir(join(folder, 'notes'));
    // One beside its folders, and one in a folder of its own, as Finder leaves there.
    await writeFile(join(folder, 'notes', 'a'), 'a');
    await writeFile(join(folder, OCTOCAT.folder, '.DS_Store'), 'a');
    pictures.sweep(['octocat']);
    await pictures.clear();
    const left = (await all()).map((path) => path.replace(/^removed-[0-9a-f-]{36}/, 'removed'));
    expect(left.toSorted()).toEqual(['notes', 'notes/a', 'removed', 'removed/.DS_Store']);
  });

  it('writes, reads and deletes nothing through a link', async () => {
    const { outside, folder, pictures, at, said } = await kept();
    const mine = join(outside, 'mine');
    const theirs = join(mine, OCTOCAT.name);
    await mkdir(mine);
    await mkdir(folder, { recursive: true });
    await writeFile(theirs, 'mine');
    await symlink(mine, join(folder, OCTOCAT.folder));
    pictures.keep(attachmentPlace('another', 'octocat'), bytes(1));
    pictures.keep(OCTOCAT, bytes(1));
    expect(await pictures.read(OCTOCAT)).toBeUndefined();
    pictures.forgetAccount('octocat');
    pictures.sweep([]);
    await pictures.clear();
    // A file's own link goes, and what it leads to stays.
    await mkdir(join(folder, HUBOT.folder), { recursive: true });
    await symlink(theirs, at(HUBOT));
    expect(await pictures.read(HUBOT)).toBeUndefined();
    await pictures.clear();
    // Nor is anything done in the folder they're all in, when that's a link.
    await rm(folder, { recursive: true });
    await symlink(mine, folder);
    pictures.keep(NOBODY, bytes(1));
    await expect(pictures.clear()).rejects.toThrow('is not a folder');
    expect(await readdir(mine)).toEqual([OCTOCAT.name]);
    expect(await readFile(theirs, 'utf8')).toBe('mine');
    expect(said).not.toEqual([]);
  });

  it('keeps nothing of a picture that couldn’t be written whole, and says so', async () => {
    const { pictures, all, at, said } = await kept();
    // It's written, and then can't have its name, which a folder has.
    await mkdir(at(AVATAR), { recursive: true });
    pictures.keep(AVATAR, bytes(1));
    await pictures.settled();
    expect(await all()).toEqual([AVATAR.folder, `${AVATAR.folder}/${AVATAR.name}`]);
    expect(await pictures.read(AVATAR)).toBeUndefined();
    expect(said).toHaveLength(1);
  });

  it('goes on when its folder is deleted while Lo runs, as macOS may do with a cache', async () => {
    const { folder, pictures, all, said } = await kept();
    pictures.keep(AVATAR, bytes(1));
    await pictures.settled();
    await rm(join(folder, '..'), { recursive: true });
    expect(await pictures.read(AVATAR)).toBeUndefined();
    pictures.forgetAccount('octocat');
    pictures.sweep([]);
    await pictures.clear();
    pictures.keep(AVATAR, bytes(2));
    await pictures.settled();
    expect(await pictures.read(AVATAR)).toEqual(bytes(2));
    expect(await all()).toHaveLength(2);
    expect(said).toEqual([]);
  });

  it('goes on without a picture the disk can’t give or take, and says so', async () => {
    const { folder, pictures, all, at, said } = await kept();
    pictures.keep(AVATAR, bytes(1));
    await pictures.settled();
    await chmod(at(AVATAR), 0);
    await chmod(join(folder, AVATAR.folder), 0o500);
    expect(await pictures.read(AVATAR)).toBeUndefined();
    pictures.keep(avatarPlace('avatar', 'hubot', 56), bytes(1));
    await pictures.settled();
    expect(said).toHaveLength(2);
    await chmod(join(folder, AVATAR.folder), 0o700);
    expect(await all()).toEqual([AVATAR.folder, `${AVATAR.folder}/${AVATAR.name}`]);
  });
});
