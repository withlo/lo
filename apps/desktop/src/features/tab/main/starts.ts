// Where each pull request's diff started as an account last had it on screen, in the database: a
// pull request opened again starts there until GitHub and its stack say otherwise. An account's rows
// go with it, and only the newest are kept. Nothing here calls Electron.

import type { PullRef } from '@lo/github';

import type { Database } from '../../../main/database.ts';

/** How many pull requests' starts are kept. */
export const KEPT_STARTS = 1_000;

/** Where a head's diff started: on the base GitHub had it on, or at a stack's layer's own start. */
export interface Start {
  readonly head: string;
  readonly base: { readonly branch: string; readonly sha: string };
  /** The commit a stack's layer was compared with, or nothing for its base branch. */
  readonly from: string | undefined;
  /** With that commit, the head branch of the layer below, whose changes it left out. */
  readonly below?: string | undefined;
}

export class Starts {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  /** Where `pull`'s diff started as `login` last had it on screen, if it ever did. */
  get(login: string, pull: PullRef): Start | undefined {
    const row = this.#database
      .prepare(
        'SELECT head, branch, base, start, below FROM tab_starts WHERE login = ? AND pull = ?',
      )
      .get(login, pull.key);
    if (row === undefined) return undefined;
    return {
      head: String(row.head),
      base: { branch: String(row.branch), sha: String(row.base) },
      from: row.start === null ? undefined : String(row.start),
      below: row.below === null ? undefined : String(row.below),
    };
  }

  /** Keeps where `pull`'s diff starts as `login` has it on screen at `at`, in place of the last. */
  keep(login: string, pull: PullRef, { head, base, from, below }: Start, at: number): void {
    this.#database.transaction(() => {
      this.#database
        .prepare(
          `INSERT INTO tab_starts (login, pull, head, branch, base, start, below, kept_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (login, pull) DO UPDATE SET
             head = excluded.head, branch = excluded.branch, base = excluded.base,
             start = excluded.start, below = excluded.below, kept_at = excluded.kept_at`,
        )
        .run(
          login,
          pull.key,
          head,
          base.branch,
          base.sha,
          from ?? null,
          below ?? null,
          Math.round(at),
        );
      this.#database
        .prepare(
          `DELETE FROM tab_starts WHERE rowid NOT IN (
             SELECT rowid FROM tab_starts ORDER BY kept_at DESC, rowid DESC LIMIT ?
           )`,
        )
        .run(KEPT_STARTS);
    });
  }

  /** Forgets where `login`'s diffs started, as its account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM tab_starts WHERE login = ?').run(login);
  }
}
