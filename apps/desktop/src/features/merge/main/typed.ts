// `merge_typed`: the squash commit's text the reader typed for each pull request, by account, until it
// merges. A view has what its account typed.

import type { Database } from '../../../main/database.ts';
import type { JobView, MergeStatusView, TypedText } from '../contract.ts';

/** Whose text, and for which pull request. */
export type TypedFor = Pick<JobView, 'login' | 'owner' | 'repo' | 'number'>;

export class TypedStore {
  readonly #database: Database;
  readonly #pull: (id: string) => TypedFor | undefined;

  /** `pull` is the pull request of a view, as the account it acts as, if it acts as one. */
  constructor(database: Database, pull: (id: string) => TypedFor | undefined) {
    this.#database = database;
    this.#pull = pull;
  }

  /** What was typed for view `id`'s pull request, if anything. */
  get(id: string): TypedText | undefined {
    const pull = this.#pull(id);
    if (!pull) return undefined;
    const row = this.#database
      .prepare(
        'SELECT title, message FROM merge_typed WHERE login = ? AND owner = ? AND repo = ? AND number = ?',
      )
      .get(pull.login, pull.owner, pull.repo, pull.number);
    if (!row) return undefined;
    const { title, message } = row;
    return typeof title === 'string' && typeof message === 'string'
      ? { title, message }
      : undefined;
  }

  /** Keeps what's typed for view `id`'s pull request now: nothing, once both are empty. */
  set(id: string, { title, message }: TypedText): void {
    const pull = this.#pull(id);
    if (!pull) return;
    if (title === '' && message === '') {
      this.#drop(pull);
      return;
    }
    this.#database
      .prepare(
        `INSERT INTO merge_typed (login, owner, repo, number, title, message)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, owner, repo, number) DO UPDATE SET
           title = excluded.title, message = excluded.message`,
      )
      .run(pull.login, pull.owner, pull.repo, pull.number, title, message);
  }

  /** Hears how a merge Lo sent stands: merged, the text went with it. */
  heardJob(job: JobView): void {
    if (job.state.kind === 'merged') this.#drop(job);
  }

  /** Hears a view's merge status: merged, by whoever did it, there's nothing left to type for. */
  heardStatus({ id, view }: MergeStatusView): void {
    if (view.kind !== 'known' || view.state.verdict !== 'merged') return;
    const pull = this.#pull(id);
    if (pull) this.#drop(pull);
  }

  /** Forgets what `login` typed, as the account is removed. */
  forget(login: string): void {
    this.#database.prepare('DELETE FROM merge_typed WHERE login = ?').run(login);
  }

  #drop({ login, owner, repo, number }: TypedFor): void {
    this.#database
      .prepare('DELETE FROM merge_typed WHERE login = ? AND owner = ? AND repo = ? AND number = ?')
      .run(login, owner, repo, number);
  }
}
