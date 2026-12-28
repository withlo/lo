// `merge_pressed`: each merge confirmed whose end Lo doesn't know yet, for a Lo started again.

import type { z } from 'zod';

import type { Database } from '../../../main/database.ts';
import { plan, refusal, writeKind, type Refusal } from '../contract.ts';

/** A merge write's plan: as confirmed, or one made for auto-merge turned off, which has none. */
export const sentPlan = plan.extend({ kind: writeKind });
export type SentPlan = z.output<typeof sentPlan>;

/** A merge confirmed, as Lo keeps it. */
export interface PressedMerge {
  readonly plan: SentPlan;
  /** Whether the write itself went, or was about to: from then on it may be on GitHub. */
  readonly sent: boolean;
  /** What GitHub calls it, once it took it. */
  readonly uuid: string | undefined;
  /** Why it didn't go, where nobody was told. */
  readonly refusal: Refusal | undefined;
}

export class PressedStore {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  list(): PressedMerge[] {
    return this.#database
      .prepare('SELECT plan, sent, uuid, refusal FROM merge_pressed')
      .all()
      .flatMap((row): PressedMerge[] => {
        // One kept by a later Lo that this one can't read stays for it.
        const kept = sentPlan.safeParse(read(row['plan']));
        if (!kept.success) return [];
        const { sent, uuid } = row;
        return [
          {
            plan: kept.data,
            sent: sent === 1,
            uuid: typeof uuid === 'string' ? uuid : undefined,
            refusal: refusal.safeParse(read(row['refusal'])).data,
          },
        ];
      });
  }

  /** Keeps what `confirmed` asks for, not sent yet, in place of its pull request's last. */
  keep(confirmed: SentPlan): void {
    const { owner, repo, number, login, key } = confirmed;
    this.#database
      .prepare(
        `INSERT INTO merge_pressed (owner, repo, number, login, key, plan) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner, repo, number) DO UPDATE SET
           login = excluded.login, key = excluded.key, plan = excluded.plan, sent = 0,
           uuid = NULL, refusal = NULL`,
      )
      .run(owner, repo, number, login, key, JSON.stringify(confirmed));
  }

  /** The write of the merge named `key` goes now. */
  going(key: string): void {
    this.#database.prepare('UPDATE merge_pressed SET sent = 1 WHERE key = ?').run(key);
  }

  /** GitHub took the merge named `key`, and calls it `uuid`. */
  taken(key: string, uuid: string): void {
    this.#database.prepare('UPDATE merge_pressed SET uuid = ? WHERE key = ?').run(uuid, key);
  }

  /**
   * Keeps why the merge named `key` didn't go, for a Lo started again to say. The plan it may offer
   * in its place is gone by then.
   */
  refused(key: string, why: Refusal): void {
    this.#database
      .prepare('UPDATE merge_pressed SET refusal = ? WHERE key = ?')
      .run(JSON.stringify({ ...why, offer: undefined }), key);
  }

  /** How the merge named `key` ended is known, and said. */
  drop(key: string): void {
    this.#database.prepare('DELETE FROM merge_pressed WHERE key = ?').run(key);
  }

  /** Forgets what `login` confirmed, as the account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM merge_pressed WHERE login = ?').run(login);
  }
}

/** What `text`, a column kept as JSON, holds: nothing for one that can't be read. */
function read(text: unknown): unknown {
  if (typeof text !== 'string') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
