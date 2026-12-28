// The merge queue feature in main: it opens a repository's merge queues in a tab of their own, as
// the account a pull request's tab acts as, and reads the queue of the branch each such tab shows
// while that tab is on screen, and why each entry it saw leave left, telling the window what it
// read. And it changes the queue as the reader confirms (`./acts.ts`), each change in its pull
// requests' turns among merge writes, which the merge feature hands out; a queued pull request's
// own tab can take it out too (`./pulls.ts`). One pressed right before Lo quits is waited for, and
// one that no window heard the end of is kept for the next that loads.

import { queueView, queueWaiting, RepoRef } from '@lo/github';
import { app, BrowserWindow } from 'electron';

import { IpcError } from '../../../ipc/contract.ts';
import { pollEvery } from '../../../main/environment.ts';
import { defineFeature } from '../../../main/features.ts';
import { quitLeft } from '../../../main/quitting.ts';
import { github } from '../../accounts/service.ts';
import { writes } from '../../merge/service.ts';
import { forest } from '../../stacks/service.ts';
import { tabs } from '../../tab/service.ts';
import { contract } from '../contract.ts';
import { QueueActs, type ActOn } from './acts.ts';
import { PressedStore } from './pressed.ts';
import { PullQueues } from './pulls.ts';
import { Queues } from './queues.ts';
import { sourceFor } from './source.ts';

let queues: Queues | undefined;
let pulls: PullQueues | undefined;
let acts: QueueActs | undefined;
const stops: (() => void)[] = [];

/** The merge queues, once the feature has started. */
function started(): Queues {
  if (!queues) throw new IpcError('unavailable', 'Lo is still starting.');
  return queues;
}

/** Changing the queues, once the feature has started. */
function acting(): QueueActs {
  if (!acts) throw new IpcError('stopped', 'Lo is quitting.');
  return acts;
}

export default defineFeature(contract, {
  uses: [github, tabs, forest, writes],
  handlers: {
    show: ({ id, branch }) => started().show(id, branch),
    state: ({ id }) => queues?.state(id),
    open: ({ id, number }) => started().open(id, number),
    plan({ id, as, number, kind, branch }) {
      if (branch !== undefined) pulls?.ask(id, branch);
      return acting().plan(id, as, number, kind);
    },
    confirm: ({ key }) => acting().confirm(key),
    cancel({ key }) {
      acts?.cancel(key);
    },
    autoMergeOff: ({ id, as, number }) => acting().autoMergeOff(id, as, number),
    look: ({ id }) => (pulls?.found(id) ? pulls.look(id) : started().look(id)),
    unsaid: () => acts?.unsaid() ?? [],
  },
  start(context) {
    const access = context.use(github);
    const stacks = context.use(forest);
    const shown = new Queues({
      tabs: context.use(tabs),
      github: access,
      sourceFor: (tab) => sourceFor({ access, tabs: context.use(tabs) }, tab),
      publish: (state) => context.publish('queue', state),
      heard(id, read) {
        if (read.kind === 'queue') acts?.heard(id, read.view);
      },
      moved: (id) => acts?.drop(id),
      every: pollEvery({ packaged: app.isPackaged, env: process.env }),
    });
    queues = shown;
    const viewOf = async (on: ActOn, branch: string) =>
      (await access.poller(on.login)).readOnce((client) =>
        queueView(client, new RepoRef(on.owner, on.repo), branch),
      );
    const asked = new PullQueues({ pull: (id) => context.use(tabs).pull(id), view: viewOf });
    pulls = asked;
    const pressed = new PressedStore(context.database);
    stops.push(
      // The reader's refresh of a merge queue's tab reads it as "Check again" does, which says why a
      // read failed on the tab itself.
      context.use(tabs).onRefresh((id) => (shown.found(id) ? shown.look(id) : undefined)),
      access.onEvent((event) => {
        if (event.kind === 'removed') pressed.forget(event.login);
      }),
      context.use(tabs).onPull((id) => {
        if (context.use(tabs).pull(id) === undefined && asked.forget(id)) acts?.drop(id);
      }),
    );
    acts = new QueueActs({
      tab: (id) => shown.found(id) ?? asked.found(id),
      shown: (id) => shown.found(id)?.watch,
      poller: (login) => access.poller(login),
      writes: context.use(writes),
      begin: (login, repo) => access.sends.begin(login, repo),
      converting: (repo) => stacks.converting(repo),
      readBranch: async (on, branch, kind) => {
        if (kind === 'queue') {
          await viewOf(on, branch);
          return;
        }
        const poller = await access.poller(on.login);
        await poller.readOnce((client) =>
          queueWaiting(client, new RepoRef(on.owner, on.repo), branch),
        );
      },
      pressed,
      listening: () => BrowserWindow.getAllWindows().length > 0,
      log: (line) => console.error(`queue: ${line}`),
      sent: (key) => context.publish('sent', { key }),
    });
    shown.start();
  },
  async stop({ use }) {
    // What was pressed goes, before anything it needs stops, and no poll holds it up.
    use(github).finishing();
    await acts?.finish(quitLeft());
    for (const stop of stops.splice(0)) stop();
    acts?.stop();
    acts = undefined;
    queues?.stop();
    queues = undefined;
    pulls = undefined;
  },
});
