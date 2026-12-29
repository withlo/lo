// Who a tab sends as: what the window asks to send names the account it showed, and goes only while
// the tab still acts as that account, which can't be switched until it's over. Nothing here calls
// Electron.

import { sameLogin, type RepoRef, type Sends } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';

/** Who a tab, or a view of one, acts as, and in which repository. */
export interface TabSubject {
  readonly login: string | undefined;
  readonly repo: RepoRef;
}

export interface TabSendsOptions {
  readonly sends: Pick<Sends, 'begin'>;
  /** What tab `id`, or view `id`, is of now. */
  readonly subject: (id: string) => TabSubject | undefined;
}

export class TabSends {
  readonly #options: TabSendsOptions;
  /** What's being sent that may wait first, by its repository, as {@link TabService.sending} was told. */
  readonly #waiting = new Set<{
    readonly repo: RepoRef;
    readonly waits: () => number | undefined;
  }>();

  constructor(options: TabSendsOptions) {
    this.#options = options;
  }

  /** {@link TabService.begin}. */
  begin(id: string, login: string): () => void {
    const { sends, subject } = this.#options;
    const about = subject(id);
    if (!about) throw new IpcError('missing', 'There’s no tab with that id.');
    if (about.login === undefined || !sameLogin(about.login, login)) throw changed();
    try {
      return sends.begin(about.login, about.repo);
    } catch {
      // Its repository's account is being switched.
      throw changed();
    }
  }

  /** {@link TabService.sending}. */
  async sending<T>(
    id: string,
    login: string,
    send: () => T | Promise<T>,
    waits?: () => number | undefined,
  ): Promise<T> {
    const over = this.begin(id, login);
    const repo = this.#options.subject(id)?.repo;
    const own = waits && repo && { repo, waits };
    if (own) this.#waiting.add(own);
    try {
      return await send();
    } finally {
      if (own) this.#waiting.delete(own);
      over();
    }
  }

  /** The pull request in one of `repos` whose review waits for a comment before it goes, if any does. */
  waiting(repos: readonly RepoRef[]): number | undefined {
    for (const { repo, waits } of this.#waiting) {
      const review = repos.some((each) => each.equals(repo)) ? waits() : undefined;
      if (review !== undefined) return review;
    }
    return undefined;
  }
}

function changed(): IpcError {
  return new IpcError('account', ACCOUNT_CHANGED);
}
