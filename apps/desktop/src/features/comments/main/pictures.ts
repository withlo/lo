// Avatars and posts' attachments, kept in the database from run to run: each shows at once the next
// time Lo starts, and while GitHub is silent. What an account fetched is kept by its login
// (`keyOf`), shown to that account alone, and goes as the account is removed. Past a cap on their
// sizes, those used least recently go. Clearing the cache clears them all.

import type { Database } from '../../../main/database.ts';

/** The most bytes of pictures kept. */
export const PICTURES_CAP = 128 * 1024 * 1024;

/** The largest picture kept, in bytes: a larger one is fetched in each run. */
export const MAX_PICTURE = 4 * 1024 * 1024;

/** Where pictures are kept from run to run, each by a name (`keyOf`). */
export interface KeptPictures {
  /** The picture called `name`, if it's kept, as one that's used now. */
  read(name: string): Uint8Array<ArrayBuffer> | undefined;
  keep(name: string, bytes: Uint8Array): void;
  /** Keeps none whose name starts with `start` any more. */
  forget(start: string): void;
}

export interface PicturesOptions {
  /** The most bytes kept: {@link PICTURES_CAP} unless said otherwise. */
  readonly cap?: number | undefined;
  /** The time now, in milliseconds since the Unix epoch. */
  readonly now?: (() => number) | undefined;
  readonly log?: ((line: string) => void) | undefined;
}

export class PictureTable implements KeptPictures {
  readonly #database: Database;
  readonly #cap: number;
  readonly #now: () => number;
  readonly #log: (line: string) => void;

  constructor(database: Database, options: PicturesOptions = {}) {
    this.#database = database;
    this.#cap = options.cap ?? PICTURES_CAP;
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
  }

  read(name: string): Uint8Array<ArrayBuffer> | undefined {
    return this.#tried('read', () => {
      const row = this.#database
        .prepare('SELECT bytes FROM comments_pictures WHERE name = ?')
        .get(name);
      if (!(row?.bytes instanceof Uint8Array)) return undefined;
      this.#database
        .prepare('UPDATE comments_pictures SET used_at = ? WHERE name = ?')
        .run(this.#now(), name);
      return new Uint8Array(row.bytes);
    });
  }

  keep(name: string, bytes: Uint8Array): void {
    if (bytes.length > Math.min(MAX_PICTURE, this.#cap)) return;
    this.#tried('kept', () =>
      this.#database.transaction(() => {
        this.#database
          .prepare(
            `INSERT INTO comments_pictures (name, bytes, size, used_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (name) DO UPDATE SET
               bytes = excluded.bytes, size = excluded.size, used_at = excluded.used_at`,
          )
          .run(name, bytes, bytes.length, this.#now());
        this.#trim();
      }),
    );
  }

  forget(start: string): void {
    this.#tried('let go of', () => this.#drop(start));
  }

  /** Keeps none, as clearing the cache does. */
  clear(): void {
    this.#drop('');
  }

  /**
   * Lets go of each whose name starts with `start`, one at a time. A picture is written over as it's
   * deleted, and for all at once that would take as much room again, which a full disk hasn't got.
   */
  #drop(start: string): void {
    const names = this.#database
      .prepare('SELECT name FROM comments_pictures WHERE substr(name, 1, length(?1)) = ?1')
      .all(start);
    const drop = this.#database.prepare('DELETE FROM comments_pictures WHERE name = ?');
    for (const { name = null } of names) drop.run(name);
  }

  /** Lets go of those used least recently until the rest fit under the cap. */
  #trim(): void {
    this.#database
      .prepare(
        `DELETE FROM comments_pictures WHERE name IN (
           SELECT name FROM (
             SELECT name, sum(size) OVER (ORDER BY used_at DESC, name) AS total
             FROM comments_pictures
           ) WHERE total > ?
         )`,
      )
      .run(this.#cap);
  }

  /** Runs `act`. A picture the database can't give or take is fetched, as if it weren't kept. */
  #tried<T>(what: string, act: () => T): T | undefined {
    try {
      return act();
    } catch (error) {
      this.#log(`a picture couldn't be ${what}: ${String(error)}`);
      return undefined;
    }
  }
}
