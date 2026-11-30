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
  async sending<T>(id: string, login: string, send: () => T | Promise<T>): Promise<T> {
    const over = this.begin(id, login);
    try {
      return await send();
    } finally {
      over();
    }
  }
}

function changed(): IpcError {
  return new IpcError('account', ACCOUNT_CHANGED);
}
