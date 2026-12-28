// `queue_pressed`: each change to a merge queue pressed whose end no window has heard, for a Lo started
// again, with what there's to say of it so far.

import type { Database } from '../../../main/database.ts';
import { unsaid, type Unsaid } from '../contract.ts';

/** A change pressed, as Lo keeps it. */
export interface PressedChange {
  readonly key: string;
  readonly unsaid: Unsaid;
}

export class PressedStore {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  list(): PressedChange[] {
    return this.#database
      .prepare('SELECT key, unsaid FROM queue_pressed ORDER BY rowid')
      .all()
      .flatMap((row): PressedChange[] => {
        const { key } = row;
        const kept = read(row['unsaid']);
        // One kept by a later Lo that this one can't read stays for it.
        return typeof key === 'string' && kept ? [{ key, unsaid: kept }] : [];
      });
  }

  /** Keeps `said`, all there is to say so far of the change named `key`, pressed as `login`. */
  keep(key: string, login: string, said: Unsaid): void {
    this.#database
      .prepare(
        `INSERT INTO queue_pressed (key, login, unsaid) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET unsaid = excluded.unsaid`,
      )
      .run(key, login, JSON.stringify(said));
  }

  /** How the change named `key` went is said, or needs no saying. */
  drop(key: string): void {
    this.#database.prepare('DELETE FROM queue_pressed WHERE key = ?').run(key);
  }

  /** Forgets what `login` pressed, as the account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM queue_pressed WHERE login = ?').run(login);
  }
}

/** What `text`, a column kept as JSON, holds: nothing for one that can't be read. */
function read(text: unknown): Unsaid | undefined {
  if (typeof text !== 'string') return undefined;
  try {
    return unsaid.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}
