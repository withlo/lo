/**
 * What's being sent to GitHub: as which account, and to which repository. Each write and upload is
 * counted from when it's asked for until GitHub's answer is in, and so is a run of several, such as
 * approve and ship, from its confirmation to its end. While anything is under way in a repository
 * its account can't be switched, and while a switch is being written nothing new can be sent there.
 * A write that isn't part of a run goes only as an account one of its repository's tabs acts as,
 * where it has any open.
 */

import { GithubError } from './errors.ts';
import type { WriteGuard } from './poll/poller.ts';
import type { RepoRef } from './refs.ts';

/** How many sends are under way, by repository, then by lowercased login. */
class Counts {
  readonly #counts = new Map<string, Map<string, { login: string; count: number }>>();

  /** Counts one more for each of `repos`, until the function returned is called. */
  add(login: string, repos: readonly RepoRef[]): () => void {
    const lower = login.toLowerCase();
    for (const { key } of repos) {
      const own = this.#counts.get(key) ?? new Map<string, { login: string; count: number }>();
      this.#counts.set(key, own);
      const counted = own.get(lower);
      if (counted) counted.count += 1;
      else own.set(lower, { login, count: 1 });
    }
    let over = false;
    return () => {
      if (over) return;
      over = true;
      for (const { key } of repos) {
        const own = this.#counts.get(key);
        const counted = own?.get(lower);
        if (!own || !counted) continue;
        counted.count -= 1;
        if (counted.count === 0) own.delete(lower);
        if (own.size === 0) this.#counts.delete(key);
      }
    };
  }

  has(login: string, repo: RepoRef): boolean {
    return this.#counts.get(repo.key)?.has(login.toLowerCase()) === true;
  }

  /** An account something's counted for in `repo`, if any. */
  first(repo: RepoRef): string | undefined {
    for (const { login } of this.#counts.get(repo.key)?.values() ?? []) return login;
    return undefined;
  }
}

/** What's being sent, as every account's poller asks of each of its writes. */
export class Sends implements WriteGuard {
  /** Why a write that would have gone as an account other than the one on screen wasn't sent. */
  readonly #why: string;
  /** Runs a feature began ({@link begin}). */
  readonly #runs = new Counts();
  /** Those of them that undo what an account did, whoever is on screen. */
  readonly #undoing = new Counts();
  /** The pollers' own writes and uploads. */
  readonly #writes = new Counts();
  /** How many switches are being written, by repository. */
  readonly #paused = new Map<string, number>();
  readonly #listeners = new Set<() => void>();
  #acting: ((repo: RepoRef) => readonly string[]) | undefined;

  /** `why` is what a write says that wasn't sent, as its repository's tabs act as another account. */
  constructor(why: string) {
    this.#why = why;
  }

  /**
   * Begins a send, or a run of several, to `repo` as `login`: it's under way until the function
   * returned is called, and each of its writes goes as `login`. Throws a `GithubError` (`notSent`)
   * where the tabs open on the repository act as others, unless it's `offScreen`, and while its
   * account is being switched. Only what undoes what `login` did for the reader is `offScreen`.
   */
  begin(login: string, repo: RepoRef, options: { readonly offScreen?: boolean } = {}): () => void {
    this.#refusePaused([repo]);
    if (options.offScreen === true) return this.#counted(this.#undoing.add(login, [repo]));
    this.#checkShown(login, [repo]);
    return this.#counted(this.#runs.add(login, [repo]));
  }

  began(login: string, repos: readonly RepoRef[]): () => void {
    this.#refusePaused(repos);
    this.check(login, repos);
    return this.#counted(this.#writes.add(login, repos));
  }

  check(login: string, repos: readonly RepoRef[]): void {
    this.#checkShown(
      login,
      repos.filter((repo) => !this.#undoing.has(login, repo)),
    );
  }

  /** Throws unless `login` is who a tab open on each of `repos` acts as, where one is, or who a run there goes as. */
  #checkShown(login: string, repos: readonly RepoRef[]): void {
    for (const repo of repos) {
      // A run goes on as the account it was confirmed for, which nothing can switch meanwhile.
      if (this.#runs.has(login, repo)) continue;
      const acting = this.#acting?.(repo) ?? [];
      const lower = login.toLowerCase();
      if (acting.length > 0 && !acting.some((each) => each.toLowerCase() === lower)) {
        throw this.#notSent();
      }
    }
  }

  /** An account something is on its way as to one of `repos`, or nothing. */
  underWay(repos: readonly RepoRef[]): string | undefined {
    for (const repo of repos) {
      const login = this.#runs.first(repo) ?? this.#undoing.first(repo) ?? this.#writes.first(repo);
      if (login !== undefined) return login;
    }
    return undefined;
  }

  /** Lets nothing begin in `repos` until the function returned is called. */
  pause(repos: readonly RepoRef[]): () => void {
    const keys = [...new Set(repos.map(({ key }) => key))];
    for (const key of keys) this.#paused.set(key, (this.#paused.get(key) ?? 0) + 1);
    let over = false;
    return () => {
      if (over) return;
      over = true;
      for (const key of keys) {
        const left = (this.#paused.get(key) ?? 1) - 1;
        if (left > 0) this.#paused.set(key, left);
        else this.#paused.delete(key);
      }
    };
  }

  /**
   * Asks `acting`, as each write goes, which accounts the tabs open on a repository act as: one that
   * isn't part of a run ({@link begin}) goes only as one of them, where there are any. Returns a
   * function that stops it.
   */
  follow(acting: (repo: RepoRef) => readonly string[]): () => void {
    this.#acting = acting;
    return () => {
      if (this.#acting === acting) this.#acting = undefined;
    };
  }

  /** Calls `listener` as anything begins or ends, until the returned function is called. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Says something began, and, once the function returned is called, that it's over. */
  #counted(end: () => void): () => void {
    this.#changed();
    return () => {
      end();
      this.#changed();
    };
  }

  #refusePaused(repos: readonly RepoRef[]): void {
    if (repos.some(({ key }) => this.#paused.has(key))) throw this.#notSent();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  #notSent(): GithubError {
    return new GithubError({ kind: 'notSent', message: this.#why });
  }
}
