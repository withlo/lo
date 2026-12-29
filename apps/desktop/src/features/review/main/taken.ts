// `review_taken`: the last approval, or request for changes, GitHub took on each pull request, for a Lo
// started again: what it reads then may still be from before it.

import { PullRef } from '@lo/github';
import { z } from 'zod';

import type { Database } from '../../../main/database.ts';

/** The last review GitHub took that approves or asks for changes. */
export interface Taken {
  /** Its node ID. */
  readonly id: string;
  /** GraphQL's `PullRequestReviewState` of it, as it was submitted. */
  readonly state: string;
  /** The head it's of. */
  readonly head: string;
  /** When GitHub had taken it, by this computer's clock. */
  readonly at: number;
  /** What your reviews of that head said before it, as far as Lo knows: what still says so is from before. */
  readonly was: ReadonlySet<string>;
}

/** What a column kept as JSON holds: nothing for one that can't be read. */
const json = z.string().transform((text): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
});

/** One as it's kept, by whose it is and its pull request. */
const takenRow = z.object({
  login: z.string(),
  owner: z.string(),
  repo: z.string(),
  number: z.number(),
  id: z.string(),
  state: z.string(),
  head: z.string(),
  taken_at: z.number(),
  was: json.pipe(z.array(z.string())),
});

/**
 * How long one is kept, in milliseconds: 90 days. What Lo read of the pull request before it is kept
 * too, and goes on being shown until the next read, however long Lo was closed.
 */
const KEPT_FOR = 90 * 24 * 60 * 60 * 1_000;

export class TakenStore {
  readonly #database: Database;
  readonly #now: () => number;

  constructor(database: Database, now: () => number = Date.now) {
    this.#database = database;
    this.#now = now;
  }

  /**
   * Those of the last 90 days, but any Lo can't read: older ones go. GitHub had taken each by now,
   * whatever the clock was set to then.
   */
  list(): { login: string; pull: PullRef; taken: Taken }[] {
    const now = this.#now();
    this.#database
      .prepare('DELETE FROM review_taken WHERE taken_at < ?')
      .run(Math.round(now - KEPT_FOR));
    return this.#database
      .prepare(
        'SELECT login, owner, repo, number, id, state, head, taken_at, was FROM review_taken',
      )
      .all()
      .flatMap((row) => {
        const { data } = takenRow.safeParse(row);
        if (!data) return [];
        const { login, owner, repo, number, id, state, head, taken_at, was } = data;
        const taken = { id, state, head, at: Math.min(taken_at, now), was: new Set(was) };
        return [{ login, pull: new PullRef(owner, repo, number), taken }];
      });
  }

  /** Keeps `taken`, `login`'s on `pull`, in place of the last there. */
  keep(login: string, pull: PullRef, { id, state, head, at, was }: Taken): void {
    this.#database
      .prepare(
        `INSERT INTO review_taken (login, owner, repo, number, id, state, head, taken_at, was)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, owner, repo, number) DO UPDATE SET
           id = excluded.id, state = excluded.state, head = excluded.head,
           taken_at = excluded.taken_at, was = excluded.was`,
      )
      .run(
        login,
        pull.repo.owner,
        pull.repo.name,
        pull.number,
        id,
        state,
        head,
        Math.round(at),
        JSON.stringify([...was]),
      );
  }

  /** What `login`'s last review on `pull` said counts no more. */
  drop(login: string, pull: PullRef): void {
    this.#database
      .prepare('DELETE FROM review_taken WHERE login = ? AND owner = ? AND repo = ? AND number = ?')
      .run(login, pull.repo.owner, pull.repo.name, pull.number);
  }

  /** Forgets those of `login`, as the account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM review_taken WHERE login = ?').run(login);
  }
}
