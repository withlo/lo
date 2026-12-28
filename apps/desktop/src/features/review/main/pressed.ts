// `review_pressed`: each review pressed that hasn't settled, for a Lo started again.

import { PullRef } from '@lo/github';
import type { ReviewEvent } from '@lo/review';

import type { Database } from '../../../main/database.ts';
import { reviewEvent, submitRefusal, type SubmitRefusal } from '../contract.ts';

/** A review as it was pressed: its verdict, the head it's of, and the pending review it submits. */
export interface PressedReview {
  readonly event: ReviewEvent;
  readonly on: string;
  readonly pending: string | undefined;
}

/** A review pressed, as Lo keeps it, and why it didn't go, where nobody was told. */
export interface PressedRow extends PressedReview {
  readonly login: string;
  readonly pull: PullRef;
  readonly refusal: SubmitRefusal | undefined;
}

export class PressedStore {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  list(): PressedRow[] {
    return this.#database
      .prepare(
        'SELECT login, owner, repo, number, event, head, pending, refusal FROM review_pressed',
      )
      .all()
      .flatMap((row): PressedRow[] => {
        const { login, owner, repo, number, head, pending, refusal } = row;
        const event = reviewEvent.safeParse(row['event']);
        if (
          typeof login !== 'string' ||
          typeof owner !== 'string' ||
          typeof repo !== 'string' ||
          typeof number !== 'number' ||
          typeof head !== 'string' ||
          !event.success
        ) {
          return [];
        }
        return [
          {
            login,
            pull: new PullRef(owner, repo, number),
            event: event.data,
            on: head,
            pending: typeof pending === 'string' ? pending : undefined,
            refusal: typeof refusal === 'string' ? readRefusal(refusal) : undefined,
          },
        ];
      });
  }

  /** Keeps `review`, pressed by `login` on `pull`, in place of the last there. */
  keep(login: string, pull: PullRef, { event, on, pending }: PressedReview): void {
    this.#database
      .prepare(
        `INSERT INTO review_pressed (login, owner, repo, number, event, head, pending)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, owner, repo, number) DO UPDATE SET
           event = excluded.event, head = excluded.head, pending = excluded.pending, refusal = NULL`,
      )
      .run(login, pull.repo.owner, pull.repo.name, pull.number, event, on, pending ?? null);
  }

  /** Keeps why the review `login` pressed on `pull` didn't go, for a Lo started again to say. */
  refused(login: string, pull: PullRef, refusal: SubmitRefusal): void {
    this.#database
      .prepare(
        'UPDATE review_pressed SET refusal = ? WHERE login = ? AND owner = ? AND repo = ? AND number = ?',
      )
      .run(JSON.stringify(refusal), login, pull.repo.owner, pull.repo.name, pull.number);
  }

  /** The review `login` pressed on `pull` has settled. */
  drop(login: string, pull: PullRef): void {
    this.#database
      .prepare(
        'DELETE FROM review_pressed WHERE login = ? AND owner = ? AND repo = ? AND number = ?',
      )
      .run(login, pull.repo.owner, pull.repo.name, pull.number);
  }

  /** Forgets what `login` pressed, as the account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM review_pressed WHERE login = ?').run(login);
  }
}

/** A refusal as it was kept: nothing for one written by a later Lo that this one doesn't know. */
function readRefusal(text: string): SubmitRefusal | undefined {
  try {
    return submitRefusal.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}
