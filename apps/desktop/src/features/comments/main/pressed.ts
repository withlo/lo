// `comments_pressed`: each resolve, unresolve or delete pressed whose end no window has heard, for a
// Lo started again.

import { PullRef } from '@lo/github';

import type { Database } from '../../../main/database.ts';
import { actKey, actRow, type ActRow } from '../contract.ts';

/** A change pressed, as Lo keeps it: whose it is, on which pull request, and how it stands. */
export interface PressedAct {
  readonly login: string;
  readonly pull: PullRef;
  readonly act: ActRow;
  /** When it was sent, in milliseconds since the Unix epoch, for one on its way since. */
  readonly sentAt: number | null;
}

export class PressedStore {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  /** Every change kept, the first pressed first. */
  list(): PressedAct[] {
    return this.#database
      .prepare(
        'SELECT login, owner, repo, number, act, sent_at FROM comments_pressed ORDER BY rowid',
      )
      .all()
      .flatMap((row): PressedAct[] => {
        const { login, owner, repo, number, sent_at: sentAt } = row;
        const act = read(row['act']);
        // One kept by a later Lo that this one can't read stays for it.
        if (
          typeof login !== 'string' ||
          typeof owner !== 'string' ||
          typeof repo !== 'string' ||
          typeof number !== 'number' ||
          !act
        ) {
          return [];
        }
        const pull = new PullRef(owner, repo, number);
        return [{ login, pull, act, sentAt: typeof sentAt === 'number' ? sentAt : null }];
      });
  }

  /** Keeps `act`, pressed by `login` on `pull`, in place of what was kept of its thread before. */
  keep({ login, pull, act, sentAt }: PressedAct): void {
    this.#database
      .prepare(
        `INSERT INTO comments_pressed (login, owner, repo, number, node, act, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, owner, repo, number, node) DO UPDATE SET
           act = excluded.act, sent_at = excluded.sent_at`,
      )
      .run(
        login,
        pull.repo.owner,
        pull.repo.name,
        pull.number,
        actKey(act),
        JSON.stringify(act),
        sentAt,
      );
  }

  /** What came of the change `login` asked of `node` on `pull` is said, or needs no saying. */
  drop(login: string, pull: PullRef, node: string): void {
    this.#database
      .prepare(
        'DELETE FROM comments_pressed WHERE login = ? AND owner = ? AND repo = ? AND number = ? AND node = ?',
      )
      .run(login, pull.repo.owner, pull.repo.name, pull.number, node);
  }

  /** Forgets what `login` pressed, as the account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM comments_pressed WHERE login = ?').run(login);
  }
}

/** What `text`, a column kept as JSON, holds: nothing for one that can't be read. */
function read(text: unknown): ActRow | undefined {
  if (typeof text !== 'string') return undefined;
  try {
    return actRow.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}
