// Where a merge queue's tab reads from: GitHub, as the tab's account, through that account's poller,
// which also reads the repository's rulesets while a pull request's tab of it that acts as the
// account is open. Nothing here calls Electron.

import {
  PullRef,
  queueAround,
  queueRemoval,
  queueView,
  queueWaiting,
  RepoRef,
  type Poller,
} from '@lo/github';

import type { QueueTab } from '../../tab/contract.ts';
import type { PullTabInfo, TabService } from '../../tab/service.ts';
import type { TabSource } from './queues.ts';

/** An account's poller, as a merge queue's tab reads with it. */
type SourcePoller = Pick<Poller, 'readOnce' | 'trunkRules' | 'onEvent'>;

/** What merge queues' tabs read with. */
export interface SourceParts {
  readonly access: { poller(login: string): Promise<SourcePoller> };
  readonly tabs: Pick<TabService, 'list'> & {
    pull(id: string): Pick<PullTabInfo, 'repository' | 'acting'> | undefined;
  };
}

/** Where `tab` reads from: GitHub, as its account, in that account's poller's queue. */
export function sourceFor(parts: SourceParts, tab: QueueTab): TabSource {
  const { access, tabs } = parts;
  const repo = new RepoRef(tab.owner, tab.repo);
  let known: SourcePoller | undefined;
  let listener: (() => void) | undefined;
  let unfollow: (() => void) | undefined;
  const drop = () => {
    unfollow?.();
    unfollow = undefined;
    known = undefined;
  };
  const poller = async () => {
    const found = await access.poller(tab.login);
    if (found !== known) {
      drop();
      known = found;
      if (listener) {
        unfollow = found.onEvent((event) => {
          if (event.kind === 'trunkRules' && event.repo.equals(repo)) listener?.();
        });
      }
    }
    return found;
  };
  /** Whether a pull request's tab of the repository is open that acts as the account, or may yet. */
  const coming = () =>
    tabs.list().tabs.some((each) => {
      if (each.kind !== 'pull') return false;
      const pull = tabs.pull(each.id);
      const { owner, name } = pull?.repository ?? { owner: each.owner, name: each.repo };
      if (!new RepoRef(owner, name).equals(repo)) return false;
      const acting = pull?.acting;
      if (acting === undefined) return true;
      return acting.kind === 'account' && acting.login.toLowerCase() === tab.login.toLowerCase();
    });
  return {
    view: async (branch, signal) =>
      (await poller()).readOnce((client) => queueView(client, repo, branch), signal),
    waiting: async (branch, signal) =>
      (await poller()).readOnce((client) => queueWaiting(client, repo, branch), signal),
    around: async (branch, signal) =>
      (await poller()).readOnce((client) => queueAround(client, repo, branch), signal),
    removal: async (number, signal) =>
      (await poller()).readOnce(
        (client) => queueRemoval(client, new PullRef(tab.owner, tab.repo, number)),
        signal,
      ),
    repository: () => ({
      rules: known?.trunkRules(repo)?.value,
      coming: coming(),
    }),
    follow(changed) {
      listener = changed;
      // What the poller has already is there from the start. Where there's no poller, as for an
      // account that's signed out, each read says so.
      poller().then(changed, () => {});
      return () => {
        listener = undefined;
        unfollow?.();
        unfollow = undefined;
      };
    },
    forget: drop,
  };
}
