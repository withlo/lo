// The merge feature in main: each view's merge status, read for the view on screen through its
// account's poller and sent to the window as it changes (`./reads.ts`), mapped with the method
// remembered for the repository (`./methods.ts`) and where the pull request sits (`./placing.ts`);
// what the merge panel reads as it opens, the squash commit's text GitHub would start with; the
// pages its reasons link, opened in the system's browser; merging (`./merging.ts`), through the
// app's one `MergeJobs`, in each pull request's turn among merge writes (`./turns.ts`), which other
// features take through `merge.writes`: a pull request alone, a GitHub stack's layer with the
// layers below it, or a chain's bottom layer, whose layers above Lo then moves onto the root
// (`./chains.ts`); for a pull request in a merge queue, its place there and why it left
// (`./queued.ts`); approve and ship (`./ship.ts`), which approves through the review feature and
// merges through the same jobs; and the watch over auto-merge it turned on after your approval
// (`./watch.ts`), kept in `merge_shipped` for a Lo started again. A merge whose end the window hasn't
// heard is kept too, in `merge_pressed` (`./pressed.ts`): quitting waits a while for it, and a Lo
// started again says how it ended, and what it left. The squash commit's text the reader typed is kept
// until the pull request merges, in `merge_typed` (`./typed.ts`).

import { MergeJobs, PullRef, squashText, type Poller } from '@lo/github';
import { app, BrowserWindow } from 'electron';

import { IpcError } from '../../../ipc/contract.ts';
import { openPage } from '../../../main/browser.ts';
import { pollEvery } from '../../../main/environment.ts';
import { defineFeature } from '../../../main/features.ts';
import { quitLeft } from '../../../main/quitting.ts';
import { provides } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { submissions } from '../../review/service.ts';
import { comparisons } from '../../revisions/service.ts';
import { forest } from '../../stacks/service.ts';
import { tabs } from '../../tab/service.ts';
import { contract } from '../contract.ts';
import { writes } from '../service.ts';
import { explained } from './causes.ts';
import { holdsIn } from './holds.ts';
import { Merging } from './merging.ts';
import { MethodStore } from './methods.ts';
import { Placing } from './placing.ts';
import { PressedStore } from './pressed.ts';
import { QueueReads } from './queued.ts';
import { MergeReads } from './reads.ts';
import { Shipping } from './ship.ts';
import { NO_OFFERS } from './status.ts';
import { MergeTurns } from './turns.ts';
import { TypedStore } from './typed.ts';
import { ShippedStore, ShipWatch } from './watch.ts';

const log = (line: string) => console.error(`merge: ${line}`);

let reads: MergeReads<Poller> | undefined;
let queues: QueueReads | undefined;
let merging: Merging | undefined;
let placing: Placing | undefined;
let jobs: MergeJobs | undefined;
let shipping: Shipping | undefined;
let watch: ShipWatch | undefined;
let texts: TypedStore | undefined;
/** The turns of merge writes to pull requests, which other features take too. */
const turns = new MergeTurns();
const stops: (() => void)[] = [];

/**
 * What `start` made, for a handler: the window asks nothing before main has started, and never
 * reads why once it stops, as it's closing.
 */
function started(): MergeReads<Poller> {
  if (reads === undefined) throw new IpcError('stopped', '');
  return reads;
}

/** The merge queues' reads, once `start` made them. */
function inQueues(): QueueReads {
  if (queues === undefined) throw new IpcError('stopped', '');
  return queues;
}

/** Merging, once `start` made it. */
function merges(): Merging {
  if (merging === undefined) throw new IpcError('stopped', '');
  return merging;
}

/** Approve and ship, once `start` made it. */
function ships(): Shipping {
  if (shipping === undefined) throw new IpcError('stopped', '');
  return shipping;
}

export default defineFeature(contract, {
  uses: [github, tabs, comparisons, forest, submissions],
  provide: () => [provides(writes, turns)],
  handlers: {
    state: ({ id }) => started().current(id),
    async panel({ id }) {
      const reader = started().reader(id);
      // The merge status reads "Checking…" until it's read.
      if (!reader) throw new IpcError('unavailable', '');
      try {
        const read = await reader.poller.readOnce((client) => squashText(client, reader.pull));
        return { title: read.title, message: read.message, head: reader.head };
      } catch (error) {
        throw new IpcError(
          'unavailable',
          explained(error, { login: reader.login, owner: reader.pull.repo.owner }),
        );
      }
    },
    async open({ id, url }) {
      // Only an `https://` page this view's status links: a check's run, or the pull request.
      const linked = started().links(id, url) || inQueues().links(id, url);
      if (URL.parse(url)?.protocol !== 'https:' || !linked) {
        // Never reaches the reader: only a page the window shows a link to is asked for.
        throw new IpcError('refused', '');
      }
      await openPage(url);
    },
    queue: ({ id }) => inQueues().current(id),
    ahead: ({ id }) => inQueues().ahead(id),
    forgetLeft({ id }) {
      queues?.forgetLeft(id);
    },
    confirm: ({ key, method, title, message, typed }) =>
      merges().confirm(key, { method, title, message }, typed),
    hold: ({ id, shown, title, message }) => merges().hold(id, shown, { title, message }),
    letGo({ key }) {
      merging?.letGo(key);
    },
    typed: ({ id }) => texts?.get(id),
    keepTyped({ id, title, message }) {
      texts?.set(id, { title, message });
    },
    autoMergeOff: ({ id, as }) => merges().autoMergeOff(id, as),
    cancel({ key }) {
      shipping?.cancel(key);
    },
    sent: () => merging?.list() ?? [],
    askAgain: ({ key }) => merges().askAgain(key),
    moveLayers: ({ key, as }) => merges().moveLayers(key, as),
    dismiss({ key }) {
      merging?.dismiss(key);
    },
    dismissWatched({ key }) {
      watch?.dismiss(key);
    },
    ship: ({ id, afresh }) => ships().plan(id, afresh === true),
    shipConfirm: ({ key }) => ships().confirm(key),
  },
  start({ use, publish, database }) {
    const service = use(tabs);
    const methods = new MethodStore(database);
    // The newer side of what a view compares, or the head it shows.
    const headOnScreen = (id: string) => {
      const on = use(comparisons).onScreen(id);
      return on.kind === 'revisions' ? on.comparing.new.head : service.pull(id)?.shown;
    };
    const inQueue = new QueueReads({
      poller: (login) => use(github).poller(login),
      view: (id) => service.pull(id),
      onScreen: () => service.list().active,
      publish: (queued) => publish('queued', queued),
      log,
      every: pollEvery({ packaged: app.isPackaged, env: process.env }),
    });
    queues = inQueue;
    const stacks = use(forest);
    const places = new Placing({
      forest: (repo, login) => stacks.forest(repo, login),
      changed: (pull, login) => reads?.placed(pull, login),
      log,
    });
    placing = places;
    const commits = new TypedStore(database, (id) => {
      const view = service.pull(id);
      if (view?.acting?.kind !== 'account') return undefined;
      const { owner, name: repo } = view.repository;
      return { login: view.acting.login, owner, repo, number: view.number };
    });
    texts = commits;
    const followed = new MergeReads({
      poller: (login) => use(github).poller(login),
      view: (id) => service.pull(id),
      onScreen: () => service.list().active,
      headOnScreen,
      method: (repo) => methods.get(repo),
      async holds(id, tip, head) {
        const clone = service.clone(id);
        return clone === undefined ? undefined : holdsIn(await clone, tip, head);
      },
      placing: places,
      offers: (view, poller, facts, place) =>
        merging?.offers(view, poller, facts, place) ?? NO_OFFERS,
      publish(status) {
        publish('status', status);
        inQueue.heard(status);
        commits.heardStatus(status);
      },
      log,
    });
    reads = followed;
    const following = new MergeJobs({ log });
    jobs = following;
    const pressed = new PressedStore(database);
    const made = new Merging({
      poller: (login) => use(github).poller(login),
      view: (id) => service.pull(id),
      headOnScreen,
      headContainsBase: (id, facts) => followed.headContainsBase(id, facts),
      method: (repo) => methods.get(repo),
      remember: (repo, method) => methods.set(repo, method, Date.now()),
      forest: (repo, login) => stacks.forest(repo, login),
      placing: places,
      offered: (pull, login) => followed.placed(pull, login),
      converting: (repo) => stacks.converting(repo),
      turns,
      begin: (login, repo) => use(github).sends.begin(login, repo),
      // Off again as the account that turned it on, whoever the tabs act as since.
      undo: (login, repo) => use(github).sends.begin(login, repo, { offScreen: true }),
      jobs: following,
      pressed,
      publish(job) {
        commits.heardJob(job);
        publish('jobs', job);
      },
      listening: () => BrowserWindow.getAllWindows().length > 0,
      log,
    });
    merging = made;
    // What was confirmed before Lo last quit, and nobody heard the end of.
    made.resume();
    const watching = new ShipWatch({
      store: new ShippedStore(database),
      poller: (login) => use(github).poller(login),
      turnOff: (pull, login, poller, heard, read) =>
        made.turnOffWatched(pull, login, poller, heard, read),
      publish: (notice) => publish('watched', notice),
      over: ({ repo, number }) =>
        publish('watchedOver', { owner: repo.owner, repo: repo.name, number }),
      log,
    });
    watch = watching;
    const reviewing = use(submissions);
    const shipper = new Shipping({
      poller: (login) => use(github).poller(login),
      view: (id) => service.pull(id),
      headOnScreen,
      headContainsBase: (id, facts) => followed.headContainsBase(id, facts),
      method: (repo) => methods.get(repo),
      converting: (repo) => stacks.converting(repo),
      turns,
      begin: (login, repo) => use(github).sends.begin(login, repo),
      merging: made,
      summary: (id) => reviewing.summary(id),
      approve: (id, head, shown, lost) => reviewing.approve(id, head, shown, lost),
      keep: (shipped) => watching.keep(shipped),
      publish: (ship) => publish('ships', ship),
      log,
    });
    shipping = shipper;
    // Auto-merge turned on after your approval before Lo last quit is watched again.
    watching.start();
    stops.push(
      use(github).onEvent((event) => {
        if (event.kind !== 'removed') return;
        pressed.forget(event.login);
        commits.forget(event.login);
      }),
      // A conversion to a GitHub stack doesn't change the base branches of what Lo is merging.
      stacks.holdConversions((repo, prs) => turns.busy(repo, prs)),
      service.onPull((id) => {
        followed.follow(id);
        inQueue.follow(id);
        shipper.viewChanged(id);
        const view = service.pull(id);
        if (view?.latest) {
          const { owner, name } = view.repository;
          const done = view.state === 'merged' || view.state === 'closed';
          watching.shown(new PullRef(owner, name, view.number), view.latest, done);
        }
      }),
      // The view shown reads its status, the first time it's on screen.
      service.onTabs(({ active }) => {
        if (active !== undefined) followed.shown(active);
        inQueue.shown(active);
      }),
      use(comparisons).onChange((id) => followed.follow(id)),
    );
    for (const tab of service.list().tabs) {
      if (tab.kind === 'pull') followed.follow(tab.id);
    }
  },
  async stop({ use }) {
    shipping?.stop();
    shipping = undefined;
    // What was confirmed goes, before anything it needs stops, and no poll holds it up.
    use(github).finishing();
    await merging?.finish(quitLeft());
    for (const stop of stops.splice(0)) stop();
    watch?.stop();
    watch = undefined;
    merging?.stop();
    merging = undefined;
    jobs?.stop();
    jobs = undefined;
    reads?.stop();
    reads = undefined;
    placing?.stop();
    placing = undefined;
    queues?.stop();
    queues = undefined;
    texts = undefined;
  },
});
