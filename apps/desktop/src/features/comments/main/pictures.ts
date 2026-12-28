// Avatars and posts' attachments, kept as files from run to run: each shows at once the next time
// Lo starts, and while GitHub is silent. They're in Lo's cache folder, beside its local copies, and
// apart from the database, which holds what people write.
//
// - **Where:** what an account fetched is in a folder of that account's, what was fetched as nobody
//   in one of its own, and avatars, which are the same for everyone, in a third. Every name is Lo's
//   own or a hash, never what a page or GitHub said.
// - **Written whole:** to a new file, for its owner alone to read, then renamed to its own name once
//   it's on the disk, so one that a power cut left short never has that name. What's read back is
//   whatever the disk holds, so it's checked as if it had just come (`images.ts`).
// - **What goes:** an account's folder as the account is removed, renamed out of reach before what's
//   in it is deleted, or deleted where it is when it can't be; if Lo quits before that, it goes as Lo
//   next starts (`sweep`). All of it, as the cache is cleared. And past a cap, what was used least
//   recently.
// - **Only what Lo made:** nothing is written, renamed or deleted through a link, and a file or a
//   folder with a name Lo gives none is left alone.

import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { join } from 'node:path';

/** The most room the pictures take on disk, in bytes. */
export const PICTURES_CAP = 128 * 1024 * 1024;

/** The largest picture kept, in bytes: a larger one is fetched in each run. */
export const MAX_PICTURE = 4 * 1024 * 1024;

/** What a file's room on disk is counted in, in bytes. */
const BLOCK = 4096;

/** Where a picture is kept: its folder, and its name there. */
export interface Place {
  readonly folder: string;
  readonly name: string;
}

const AVATARS = 'avatars';
const NOBODY = 'nobody';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** The folder of what account `login` fetched. */
const accountFolder = (login: string) => `account-${hash(login.toLowerCase())}`;

/** Where the attachment at `address` is kept, as account `as` fetched it, or as nobody did. */
export function attachmentPlace(address: string, as: string | undefined): Place {
  return { folder: as === undefined ? NOBODY : accountFolder(as), name: hash(address) };
}

/** How the names of an avatar's pictures start: an account's, or a bot's, by its app's slug. */
const avatarName = (kind: 'avatar' | 'bot', login: string) =>
  hash(`${kind} ${login.toLowerCase()}`);

/** Where an avatar is kept, `size` pixels a side. */
export function avatarPlace(kind: 'avatar' | 'bot', login: string, size: number): Place {
  return { folder: AVATARS, name: `${avatarName(kind, login)}-${size}` };
}

/** A folder Lo made: `removed-` for one on its way out. */
const FOLDER = /^(?:avatars|nobody|account-[0-9a-f]{64}|removed-[0-9a-f-]{36})$/;
/** A picture, and one that was being written. */
const PICTURE = /^[0-9a-f]{64}(?:-\d{1,3})?$/;
const PART = /^[0-9a-f-]{36}\.part$/;

/** Where pictures are kept from run to run. */
export interface KeptPictures {
  /** The picture at `place`, if there's one, as one that's used now. */
  read(place: Place): Promise<Uint8Array<ArrayBuffer> | undefined>;
  keep(place: Place, bytes: Uint8Array): void;
  /** Keeps the picture at `place` no more. */
  forget(place: Place): void;
  /** Keeps bot `slug`'s picture no more, at any size. */
  forgetBot(slug: string): void;
  /** Keeps nothing that account `login` fetched. */
  forgetAccount(login: string): void;
  /** Keeps none. Rejects when some couldn't be deleted. */
  clear(): Promise<void>;
}

export interface PicturesOptions {
  /** The folder they're in, which is made for the first one kept. */
  readonly folder: string;
  /** The most room they take, in bytes: {@link PICTURES_CAP} unless said otherwise. */
  readonly cap?: number | undefined;
  readonly log: (line: string) => void;
}

export class PictureFiles implements KeptPictures {
  readonly #root: string;
  readonly #cap: number;
  readonly #log: (line: string) => void;
  /** The room the files take: as counted last, and what's been written since. */
  #room = 0;
  /** Whatever changes the files, one thing at a time, in the order it was asked for. */
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: PicturesOptions) {
    this.#root = options.folder;
    this.#cap = options.cap ?? PICTURES_CAP;
    this.#log = options.log;
  }

  async read({ folder, name }: Place): Promise<Uint8Array<ArrayBuffer> | undefined> {
    let file: FileHandle | undefined;
    try {
      if (!(await this.#has(folder))) return undefined;
      // Never through a link, nor waiting on something that isn't a file.
      const how = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
      file = await open(join(this.#root, folder, name), how);
      const found = await file.stat();
      if (!found.isFile() || found.size > MAX_PICTURE) return undefined;
      const bytes = new Uint8Array(await file.readFile());
      // When it was used last says which go first.
      const now = new Date();
      await file.utimes(now, now);
      return bytes;
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') this.#log(`a picture could not be read: ${describe(error)}`);
      return undefined;
    } finally {
      await file?.close().catch(() => undefined);
    }
  }

  keep({ folder, name }: Place, bytes: Uint8Array): void {
    if (bytes.length > MAX_PICTURE) return;
    this.#quietly('a picture could not be kept', async () => {
      await mkdir(this.#root, { recursive: true, mode: 0o700 });
      const into = join(this.#root, folder);
      if (!(await this.#has(folder))) await mkdir(into, { mode: 0o700 });
      const part = join(into, `${randomUUID()}.part`);
      try {
        await writeFile(part, bytes, { flag: 'wx', mode: 0o600, flush: true });
        await rename(part, join(into, name));
      } catch (error) {
        await gone(part);
        throw error;
      }
      this.#room += roomOf(bytes.length);
      if (this.#room > this.#cap) await this.#trim();
    });
  }

  forget(place: Place): void {
    this.#quietly('a picture could not be deleted', () =>
      this.#delete(place.folder, (name) => name === place.name),
    );
  }

  forgetBot(slug: string): void {
    const start = `${avatarName('bot', slug)}-`;
    this.#quietly('the pictures of a bot could not be deleted', () =>
      this.#delete(AVATARS, (name) => name.startsWith(start)),
    );
  }

  forgetAccount(login: string): void {
    this.#quietly('the pictures of an account could not be deleted', () =>
      this.#remove(accountFolder(login)),
    );
  }

  clear(): Promise<void> {
    return this.#inTurn(async () => {
      this.#room = 0;
      await forEach(await this.#folders(), (folder) => this.#remove(folder));
    });
  }

  /**
   * Deletes what earlier runs left: pictures of accounts that aren't among `logins`, folders on their
   * way out, files never written whole, and past the cap, what was used least recently.
   */
  sweep(logins: readonly string[]): void {
    const wanted = new Set([AVATARS, NOBODY, ...logins.map(accountFolder)]);
    this.#quietly('what an earlier run left could not be deleted', async () => {
      const left = (await this.#folders()).filter((folder) => !wanted.has(folder));
      try {
        await forEach(left, (folder) => this.#remove(folder));
      } finally {
        await this.#trim();
      }
    });
  }

  /** How much room the pictures take on disk, in bytes. */
  async room(): Promise<number> {
    this.#quietly('the pictures could not be counted', () => this.#trim());
    await this.settled();
    return this.#room;
  }

  /** Resolves once everything asked for so far is done, or couldn't be. */
  async settled(): Promise<void> {
    await this.#turn;
  }

  #inTurn(run: () => Promise<void>): Promise<void> {
    const done = this.#turn.then(run);
    this.#turn = done.catch(() => undefined);
    return done;
  }

  /** Runs `run` in its turn, and says `failed` in the log when it couldn't. */
  #quietly(failed: string, run: () => Promise<void>): void {
    this.#inTurn(run).catch((error: unknown) => this.#log(`${failed}: ${describe(error)}`));
  }

  /** Whether `folder` is there. Throws for something else by its name, such as a link. */
  async #has(folder: string): Promise<boolean> {
    return (await isFolder(this.#root)) && (await isFolder(join(this.#root, folder)));
  }

  /** The folders Lo made that are there. */
  async #folders(): Promise<string[]> {
    if (!(await isFolder(this.#root))) return [];
    const entries = await readdir(this.#root, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && FOLDER.test(entry.name))
      .map((entry) => entry.name);
  }

  /** The files Lo made that are in `folder`. */
  async #files(folder: string): Promise<{ name: string; path: string }[]> {
    if (!(await this.#has(folder))) return [];
    const within = join(this.#root, folder);
    const entries = await readdir(within, { withFileTypes: true });
    return entries
      .filter(({ name }) => PICTURE.test(name) || PART.test(name))
      .filter((entry) => !entry.isDirectory())
      .map(({ name }) => ({ name, path: join(within, name) }));
  }

  /**
   * Renames `folder` out of reach, then deletes what Lo made in it, and it: where it is when it can't
   * be renamed, since a file can go where a name can't change, as on a full disk.
   */
  async #remove(folder: string): Promise<void> {
    if (!(await this.#has(folder))) return;
    const aside = `removed-${randomUUID()}`;
    const left = await rename(join(this.#root, folder), join(this.#root, aside)).then(
      () => aside,
      () => folder,
    );
    await this.#delete(left, () => true);
    await rmdir(join(this.#root, left)).catch((error: unknown) => {
      // What someone else put there stays, and the folder with it, such as Finder's `.DS_Store`.
      if (codeOf(error) !== 'ENOTEMPTY') throw error;
    });
  }

  /** Deletes the files Lo made in `folder` whose names `picks` takes. */
  async #delete(folder: string, picks: (name: string) => boolean): Promise<void> {
    const picked = (await this.#files(folder)).filter(({ name }) => picks(name));
    await forEach(picked, ({ path }) => gone(path));
  }

  /**
   * Counts the room the pictures take, and past the cap deletes those used least recently, down to a
   * little under it, so that isn't done again for each one kept. Nothing is being written meanwhile,
   * so a file that isn't whole never will be.
   */
  async #trim(): Promise<void> {
    const pictures: { path: string; room: number; used: number }[] = [];
    for (const folder of await this.#folders()) {
      for (const { name, path } of await this.#files(folder)) {
        const found = PART.test(name) ? undefined : await lstat(path).catch(() => undefined);
        if (found) pictures.push({ path, room: roomOf(found.size), used: found.mtimeMs });
        else await gone(path);
      }
    }
    this.#room = pictures.reduce((sum, { room }) => sum + room, 0);
    if (this.#room <= this.#cap) return;
    pictures.sort((one, other) => one.used - other.used);
    for (const { path, room } of pictures) {
      if (this.#room <= (this.#cap * 7) / 8) return;
      await gone(path);
      this.#room -= room;
    }
  }
}

/** Does `each` to every one of `items`, one at a time, then throws what the first to fail threw. */
async function forEach<T>(items: readonly T[], each: (item: T) => Promise<void>): Promise<void> {
  const failed: unknown[] = [];
  for (const item of items) await each(item).catch((error: unknown) => failed.push(error));
  if (failed.length > 0) throw failed[0];
}

/** How much room a file of `size` bytes takes on disk. */
const roomOf = (size: number) => Math.max(1, Math.ceil(size / BLOCK)) * BLOCK;

/** Deletes the file at `path`, or the link itself, if it's there. */
async function gone(path: string): Promise<void> {
  await unlink(path).catch((error: unknown) => {
    if (codeOf(error) !== 'ENOENT') throw error;
  });
}

/** Whether there's a folder at `path`. Throws for anything else there, a link to one included. */
async function isFolder(path: string): Promise<boolean> {
  try {
    if ((await lstat(path)).isDirectory()) return true;
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return false;
    throw error;
  }
  throw new Error(`${path} is not a folder`);
}

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
