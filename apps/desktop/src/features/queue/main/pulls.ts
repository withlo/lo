// The merge queue a pull request is in, as its own tab asks to take it out: read as that's asked,
// as the change is checked, and as "Check again" looks, as the account the tab acts as. A merge
// queue's own tab reads its queue while it's on screen (`./watch.ts`); nothing is read here but what
// a change acts on.
// Nothing here calls Electron.

import type { QueueView } from '@lo/github';

import type { PullTabInfo } from '../../tab/service.ts';
import type { Looked } from '../contract.ts';
import type { ActOn, ActTab, ActWatch } from './acts.ts';
import { readOf } from './read.ts';

export interface PullQueuesOptions {
  /** What main has of a pull request's tab, or nothing for no such tab. */
  readonly pull: (id: string) => Pick<PullTabInfo, 'repository' | 'acting'> | undefined;
  /** Reads `branch`'s merge queue in `on`'s repository, as its account. Throws when it can't. */
  readonly view: (on: ActOn, branch: string) => Promise<QueueView>;
  /** The time, in milliseconds since the Unix epoch. */
  readonly now?: () => number;
}

/** `branch`'s merge queue in `on`'s repository, read as a change asks for it. */
class PullWatch implements ActWatch {
  readonly branch: string;
  readonly on: ActOn;
  readonly away = undefined;
  readonly #view: PullQueuesOptions['view'];
  readonly #now: () => number;
  #last: { readonly view: QueueView; readonly from: number } | undefined;

  constructor(on: ActOn, branch: string, view: PullQueuesOptions['view'], now: () => number) {
    this.on = on;
    this.branch = branch;
    this.#view = view;
    this.#now = now;
  }

  async fresh(within: number, since?: number): Promise<QueueView | string> {
    const from = this.#now();
    const last = this.#last;
    if (last && from - last.from <= within && (since === undefined || last.from > since)) {
      return last.view;
    }
    try {
      const view = await this.#view(this.on, this.branch);
      this.#last = { view, from };
      return view;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Those waiting to join it aren't read: nothing a pull request's tab asks is about them. */
  freshWaiting(): Promise<string> {
    return Promise.resolve('Those waiting to join aren’t read.');
  }

  /** The stacks of its entries aren't read with it. */
  layers(): undefined {
    return undefined;
  }
}

/** The merge queues pull requests' tabs were asked about. */
export class PullQueues {
  readonly #options: PullQueuesOptions;
  readonly #now: () => number;
  readonly #asked = new Map<string, PullWatch>();

  constructor(options: PullQueuesOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Pull request's tab `id` is asked about `branch`'s merge queue, as the account it acts as. */
  ask(id: string, branch: string): void {
    const on = this.#on(id);
    if (!on) {
      this.#asked.delete(id);
      return;
    }
    const asked = this.#asked.get(id);
    if (asked?.branch === branch && asked.on.login === on.login) return;
    this.#asked.set(id, new PullWatch(on, branch, this.#options.view, this.#now));
  }

  /** The queue pull request's tab `id` was asked about, with the tab as it is now. */
  found(id: string): { readonly tab: ActTab; readonly watch: ActWatch } | undefined {
    const watch = this.#asked.get(id);
    const on = watch && this.#on(id);
    return on && { tab: { id, ...on }, watch };
  }

  /** Reads the queue tab `id` was asked about again, for what a change with a lost answer did. */
  async look(id: string): Promise<Looked> {
    const found = this.found(id);
    if (!found) return { read: undefined, failed: undefined };
    const view = await found.watch.fresh(0, this.#now() - 1);
    return typeof view === 'string'
      ? { read: undefined, failed: view }
      : { read: readOf(view, undefined, false, found.tab.login), failed: undefined };
  }

  /** Tab `id` closed. Says whether it was asked about a queue. */
  forget(id: string): boolean {
    return this.#asked.delete(id);
  }

  /** The repository and account of pull request's tab `id`, while it's open and acts as one. */
  #on(id: string): ActOn | undefined {
    const pull = this.#options.pull(id);
    if (pull?.acting?.kind !== 'account') return undefined;
    const { owner, name } = pull.repository;
    return { owner, repo: name, login: pull.acting.login };
  }
}
