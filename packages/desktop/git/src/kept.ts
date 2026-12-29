/**
 * What git said of commits and trees, kept in a clone's own folder, so it's there at once the next
 * time Lo starts: which files a large pull request changes, and which were renamed, take git a tenth
 * of a second and more to work out, and the same commits always give the same answer.
 *
 * Only for a git asked about commits and trees by their IDs, whose answer nothing in the clone
 * decides: Lo's git takes no attributes from its `HEAD`, and Lo opens no clone with settings or
 * attributes of its own (`trust.ts`). What it was asked names the file, with which git it was and
 * what Lo gives every git, so another git's answer is never read, nor one from before Lo changed
 * that. A sum goes before each answer: one cut short, altered or put in another's place is no
 * answer, and git is asked again. They go with the clone, and the longest unread go first.
 *
 * Only plain files with a name of Lo's own are ever deleted, and nothing is read, written or
 * deleted through a link, which would be someone else's.
 */

import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The folder in the clone. */
const FOLDER = 'lo-answers';

/** How the files are laid out. Raise it with any change to that, and older ones are never read. */
const LAYOUT = 1;

/** An answer's name, with what tells one still being written from it. */
const NAMED = /^[0-9a-f]{64}(\.[0-9a-f-]{36})?$/;

/** How many bytes the sum before an answer takes. */
const SUM = 32;

/** The largest answer kept, in bytes: about 5,000 changed files, more than GitHub lists of any. */
const MOST_OF_ONE = 1024 * 1024;

/** The most a clone keeps, in bytes and in answers: each comparison takes two or three. */
const MOST_BYTES = 16 * 1024 * 1024;
const MOST_ANSWERS = 300;

/** How old a file still being written may be, in milliseconds, before it's one a quit cut short. */
const LEFT_BEHIND = 60 * 60 * 1000;

/** The answers kept in one clone. Nothing here fails: at worst, git is asked again. */
export class KeptAnswers {
  readonly #folder: string;
  readonly #git: readonly string[];
  readonly #log: (line: string) => void;
  /** What's still to be written, by its file's name. */
  readonly #unwritten = new Map<string, Uint8Array>();
  /** The last write, which the next waits for. */
  #writing: Promise<void> = Promise.resolve();

  /**
   * The answers that `git`, a program and its version and then what Lo gives it, gave in the clone
   * at `clone`.
   */
  constructor(clone: string, git: readonly string[], log: (line: string) => void) {
    this.#folder = join(clone, FOLDER);
    this.#git = git;
    this.#log = log;
  }

  /** What git said to `args`, given `input`, if that's kept as it was. */
  async read(args: readonly string[], input?: Uint8Array): Promise<Uint8Array | undefined> {
    const name = this.#nameOf(args, input);
    const unwritten = this.#unwritten.get(name);
    if (unwritten) return unwritten;
    const path = join(this.#folder, name);
    let kept: Buffer;
    try {
      if (!(await this.#isOwn(path))) return undefined;
      kept = await readFile(path);
    } catch (error) {
      if (!isMissing(error)) this.#log(`reading ${FOLDER}/${name}: ${describe(error)}`);
      return undefined;
    }
    const said = kept.subarray(SUM);
    if (!kept.subarray(0, SUM).equals(sumOf(name, said))) {
      this.#log(`${FOLDER}/${name} isn’t as Lo wrote it, so asking git again`);
      await rm(path, { force: true }).catch(() => undefined);
      return undefined;
    }
    const now = new Date();
    await utimes(path, now, now).catch(() => undefined);
    return said;
  }

  /**
   * Keeps what git `said` to `args`, given `input`: at once for whoever reads it here, and on disk
   * once it resolves, with all that was given before it, or once they couldn't be. Never rejects.
   */
  keep(args: readonly string[], said: Uint8Array, input?: Uint8Array): Promise<void> {
    if (said.byteLength > MOST_OF_ONE) return this.#writing;
    const name = this.#nameOf(args, input);
    this.#unwritten.set(name, said);
    this.#writing = this.#writing
      .then(() => this.#write(name, said))
      .catch((error: unknown) => {
        // The clone went meanwhile.
        if (!isMissing(error)) this.#log(`keeping ${FOLDER}/${name}: ${describe(error)}`);
      })
      .finally(() => {
        this.#unwritten.delete(name);
      });
    return this.#writing;
  }

  /** Writes an answer beside its place, then moves it there whole. */
  async #write(name: string, said: Uint8Array): Promise<void> {
    // Never with the folders above it, which would make a folder where a deleted clone was.
    await mkdir(this.#folder).catch((error: unknown) => {
      if (codeOf(error) !== 'EEXIST') throw error;
    });
    if (!(await lstat(this.#folder)).isDirectory()) throw new Error(`${FOLDER} isn’t a folder`);
    const aside = join(this.#folder, `${name}.${randomUUID()}`);
    try {
      await writeFile(aside, Buffer.concat([sumOf(name, said), said]));
      await rename(aside, join(this.#folder, name));
    } catch (error) {
      await rm(aside, { force: true });
      throw error;
    }
    // Once, after the last of those given at once.
    if (this.#unwritten.size === 1) await this.#makeRoom();
  }

  /** Whether the file at `path` is a plain one, in the clone's own folder. */
  async #isOwn(path: string): Promise<boolean> {
    return (await lstat(this.#folder)).isDirectory() && (await lstat(path)).isFile();
  }

  /** Deletes the answers unread for the longest until the rest fit, and what a quit cut short. */
  async #makeRoom(): Promise<void> {
    const files = await Promise.all(
      (await readdir(this.#folder)).map(async (name) => {
        const path = join(this.#folder, name);
        const found = NAMED.test(name) ? await lstat(path).catch(() => undefined) : undefined;
        if (!found?.isFile()) return [];
        return [{ path, whole: !name.includes('.'), size: found.size, at: found.mtimeMs }];
      }),
    );
    let bytes = 0;
    let answers = 0;
    for (const { path, whole, size, at } of files.flat().toSorted((a, b) => b.at - a.at)) {
      if (whole) {
        bytes += size;
        answers += 1;
      }
      const goes = whole
        ? bytes > MOST_BYTES || answers > MOST_ANSWERS
        : at < Date.now() - LEFT_BEHIND;
      if (goes) await rm(path, { force: true });
    }
  }

  #nameOf(args: readonly string[], input: Uint8Array = new Uint8Array()): string {
    const asked = JSON.stringify([LAYOUT, this.#git, args]);
    return createHash('sha256').update(`${asked}\n`).update(input).digest('hex');
  }
}

/** The sum of what the file `name` holds after it. */
function sumOf(name: string, said: Uint8Array): Buffer {
  return createHash('sha256').update(name).update(said).digest();
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

const isMissing = (error: unknown): boolean => codeOf(error) === 'ENOENT';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
