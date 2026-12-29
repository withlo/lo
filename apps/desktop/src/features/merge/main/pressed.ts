// `merge_pressed`: each merge confirmed whose end Lo doesn't know, or hasn't said, yet, for a Lo
// started again.

import { z } from 'zod';

import type { Database } from '../../../main/database.ts';
import { plan, progress, refusal, writeKind, type Progress, type Refusal } from '../contract.ts';

/** A merge write's plan: as confirmed, or one made for auto-merge turned off, which has none. */
export const sentPlan = plan.extend({ kind: writeKind });
export type SentPlan = z.output<typeof sentPlan>;

/** A plan as it's kept: `approved`, when it was pressed, once GitHub took the approval that goes first. */
const keptPlan = sentPlan.extend({ approved: z.number().optional() });

/** A merge confirmed, as Lo keeps it. */
export interface PressedMerge {
  readonly plan: SentPlan;
  /** When it was pressed, for a plan whose approval goes first, once GitHub took that. */
  readonly approved: number | undefined;
  /** Whether Lo knows it never went. Where it doesn't, it may be on GitHub. */
  readonly unsent: boolean;
  /** What GitHub calls it, once it took it. */
  readonly uuid: string | undefined;
  /** Why it didn't go, where nobody was told. */
  readonly refusal: Refusal | undefined;
  /** How the layers that go with it stood when Lo last heard: a stack's, or a chain's moves. */
  readonly together: Progress | undefined;
}

export class PressedStore {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  list(): PressedMerge[] {
    return this.#database
      .prepare('SELECT plan, unsent, uuid, refusal, together FROM merge_pressed')
      .all()
      .flatMap((row): PressedMerge[] => {
        // One kept by a later Lo that this one can't read stays for it.
        const kept = keptPlan.safeParse(read(row['plan']));
        if (!kept.success) return [];
        const { approved, ...confirmed } = kept.data;
        const { unsent, uuid } = row;
        return [
          {
            plan: confirmed,
            approved,
            unsent: unsent === 1,
            uuid: typeof uuid === 'string' ? uuid : undefined,
            refusal: refusal.safeParse(read(row['refusal'])).data,
            together: progress.safeParse(read(row['together'])).data,
          },
        ];
      });
  }

  /**
   * Keeps what `confirmed` asks for, right before it's sent, in place of its pull request's last, and,
   * where GitHub took the approval that goes first, when it was pressed (`approved`).
   */
  keep(confirmed: SentPlan, approved?: number): void {
    const { owner, repo, number, login, key } = confirmed;
    this.#database
      .prepare(
        `INSERT INTO merge_pressed (owner, repo, number, login, key, plan) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner, repo, number) DO UPDATE SET
           login = excluded.login, key = excluded.key, plan = excluded.plan, unsent = 0,
           uuid = NULL, refusal = NULL, together = NULL`,
      )
      .run(owner, repo, number, login, key, asKept(confirmed, approved));
  }

  /**
   * What's left of a press is what `confirmed` asks for, where GitHub took the approval that goes first,
   * from when it was pressed (`approved`).
   */
  goesOn(confirmed: SentPlan, approved?: number): void {
    this.#database
      .prepare('UPDATE merge_pressed SET plan = ? WHERE key = ?')
      .run(asKept(confirmed, approved), confirmed.key);
  }

  /** The merge named `key` never went, and won't. */
  unsent(key: string): void {
    this.#database.prepare('UPDATE merge_pressed SET unsent = 1 WHERE key = ?').run(key);
  }

  /** GitHub took the merge named `key`, and calls it `uuid`. */
  taken(key: string, uuid: string): void {
    this.#database.prepare('UPDATE merge_pressed SET uuid = ? WHERE key = ?').run(uuid, key);
  }

  /** Keeps why the merge named `key` didn't go, for a Lo started again to say. */
  refused(key: string, why: Refusal): void {
    this.#database
      .prepare('UPDATE merge_pressed SET refusal = ? WHERE key = ?')
      .run(JSON.stringify(why), key);
  }

  /** The layers that go with the merge named `key` stand as `now` says. */
  progress(key: string, now: Progress): void {
    this.#database
      .prepare('UPDATE merge_pressed SET together = ? WHERE key = ?')
      .run(JSON.stringify(now), key);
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

/** `confirmed` as the column holds it. */
function asKept(confirmed: SentPlan, approved: number | undefined): string {
  return JSON.stringify({ ...confirmed, approved });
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
