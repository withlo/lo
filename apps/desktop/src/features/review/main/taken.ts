// `review_taken`: the last approval, or request for changes, GitHub took on each pull request, for a Lo
// started again: what it reads then may still be from before it.

import { PullRef } from '@lo/github';
import { z } from 'zod';

import type { Database } from '../../../main/database.ts';

/** The last review GitHub took that approves or asks for changes. */
export interface Taken {
  /** GraphQL's `PullRequestReviewState` of it, as it was submitted. */
  readonly state: string;
  /** The head it's of. */
  readonly head: string;
  /** When it was sent, and when GitHub had taken it, by this computer's clock. */
  readonly sentAt: number;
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
  state: z.string(),
  head: z.string(),
  sent_at: z.number(),
  taken_at: z.number(),
  was: json.pipe(z.array(z.string())),
});

/** How long one is kept, in milliseconds: by then any read of GitHub has it. */
export const KEPT_FOR = 24 * 60 * 60 * 1_000;

export class TakenStore {
  readonly #database: Database;
  readonly #now: () => number;

  constructor(database: Database, now: () => number = Date.now) {
    this.#database = database;
    this.#now = now;
  }

  /** Those of the last day, but any Lo can't read: older ones go. */
  list(): { login: string; pull: PullRef; taken: Taken }[] {
    this.#database
      .prepare('DELETE FROM review_taken WHERE taken_at < ?')
      .run(Math.round(this.#now() - KEPT_FOR));
    return this.#database
      .prepare(
        'SELECT login, owner, repo, number, state, head, sent_at, taken_at, was FROM review_taken',
      )
      .all()
      .flatMap((row) => {
        const { data } = takenRow.safeParse(row);
        if (!data) return [];
        const { login, owner, repo, number, state, head, sent_at, taken_at, was } = data;
        const taken = { state, head, sentAt: sent_at, at: taken_at, was: new Set(was) };
        return [{ login, pull: new PullRef(owner, repo, number), taken }];
      });
  }

  /** Keeps `taken`, `login`'s on `pull`, in place of the last there. */
  keep(login: string, pull: PullRef, { state, head, sentAt, at, was }: Taken): void {
    this.#database
      .prepare(
        `INSERT INTO review_taken (login, owner, repo, number, state, head, sent_at, taken_at, was)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, owner, repo, number) DO UPDATE SET
           state = excluded.state, head = excluded.head, sent_at = excluded.sent_at,
           taken_at = excluded.taken_at, was = excluded.was`,
      )
      .run(
        login,
        pull.repo.owner,
        pull.repo.name,
        pull.number,
        state,
        head,
        Math.round(sentAt),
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
