// @vitest-environment jsdom
// Cancelling a press that merges, as the window has it joined to main, with GitHub taking a while over
// each write: for as long as main has something of the press still to send, the submit dialog and the
// merge panel say Cancel, which stops that, and from the moment it has left, Close. What the window and
// main say takes a moment to come, so a Cancel pressed as the merge leaves can come too late, which it
// says then. An approval that goes first can be cancelled while Lo has yet to read the pull request, and
// while it looks for one whose answer was lost. Once the header has said how a press ends, only a refusal
// takes that back. A request for changes submitted while a press waits stops what hasn't left of it too.

import {
  GithubError,
  type GithubClient,
  MERGE_FACTS,
  type MergeChecks,
  type MergeFacts,
  MergeJobs,
  noBranchRules,
  PENDING_REVIEW,
  type PollEvent,
  PullRef,
  REVIEW_THREADS,
  type ReviewWrite,
  type SinceMark,
} from '@lo/github';
import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vitest';

import { openDatabase, type Database } from '../main/database.ts';
import { migrate } from '../main/migrations.ts';
import { TestWindow } from '../main/test/window.ts';
import { notices, withdraw } from '../window/commands/notices.tsx';
import { createRegistry } from '../window/commands/registry.ts';
import { installBridge } from '../window/test/bridge.ts';
import { DraftStore } from './comments/main/drafts.ts';
import { summaries } from './comments/main/summary.ts';
import type { Asked, JobView, MergeState, Offer } from './merge/contract.ts';
import { Merging, type Choice, type MergingPoller } from './merge/main/merging.ts';
import { Placing } from './merge/main/placing.ts';
import { PressedStore as PressedMerges } from './merge/main/pressed.ts';
import { factsOf, HEAD } from './merge/main/test/facts.ts';
import { forestOf, LISTED_AT } from './merge/main/test/forest.ts';
import { MergeTurns } from './merge/main/turns.ts';
import { openPanel } from './merge/window/actions.ts';
import mergeFeature from './merge/window/index.ts';
import type { Lit } from './merge/window/lit.ts';
import { MergeHeader } from './merge/window/MergeHeader.tsx';
import { heardJob, pressLit } from './merge/window/merging.ts';
import { merging as sentMerges, panels, statuses } from './merge/window/store.ts';
import { jobOf, owedOf, stateOf, waitingOf } from './merge/window/test/states.ts';
import { PressedStore as PressedReviews } from './review/main/pressed.ts';
import { TakenStore } from './review/main/taken.ts';
import { type ReviewNode, Submitter, type SubmitPoller } from './review/main/submitter.ts';
import { heard, openDialog } from './review/window/actions.ts';
import reviewFeature from './review/window/index.ts';
import { reviewStore, sents, submitting } from './review/window/store.ts';
import { SubmitDialog } from './review/window/SubmitDialog.tsx';
import { writtenIn, type PullTabInfo } from './tab/service.ts';
import type * as TabShared from './tab/window/shared.ts';
import type { PullTab } from './tab/window/shared.ts';

const migrations = import.meta.glob<string>('./*/migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const LOGIN = 'rozed-bot';
const PULL = new PullRef('rozed-dev', 'e2e', 138);

const TAB = vi.hoisted((): PullTab => {
  const where = { owner: 'rozed-dev', repo: 'e2e', number: 138 };
  return { id: 't1', kind: 'pull', ...where, title: 'Rate limit by cost', state: 'open' };
});

/** The one tab open, on screen, as the window has it. */
const shown = vi.hoisted(() => ({
  acting: { kind: 'account', login: 'rozed-bot' },
  connection: { kind: 'live' },
  header: {
    title: 'Rate limit by cost',
    state: 'open',
    author: 'mira-chen',
    base: { branch: 'main' },
  },
  shown: 'a'.repeat(40),
  newer: null,
}));
vi.mock('./tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => TAB,
  namedIn: () => TAB,
  tabHolding: () => TAB,
  pullOf: () => shown,
  usePull: () => shown,
  runOf: () => undefined,
}));

/** That tab as main has it. */
const VIEW: PullTabInfo = {
  id: TAB.id,
  repository: { owner: TAB.owner, name: TAB.repo },
  number: TAB.number,
  acting: { kind: 'account', login: LOGIN },
  head: { fork: null, forked: false },
  state: 'open',
  shown: HEAD,
  latest: HEAD,
  provisional: false,
  local: { kind: 'waiting' },
  compareFrom: undefined,
  drawn: true,
  run: undefined,
};

/** The base branch asks for one approval. */
const ONE_APPROVAL: Partial<MergeFacts> = {
  rules: {
    ...noBranchRules('main'),
    rules: [
      {
        kind: 'pullRequest',
        rule: {
          requiredApprovals: 1,
          codeOwnerReview: false,
          conversationResolution: false,
          dismissStaleReviews: true,
          lastPushApproval: false,
          allowedMethods: undefined,
          requiredReviewers: false,
          extraApprovalForCopilot: false,
        },
      },
    ],
  },
};

const APPROVED = [
  { author: LOGIN, state: 'APPROVED', commit: HEAD, authorCanPush: true, onBehalfOf: [] },
];

/** mira-chen's #138, which waits for an approval, with whatever `pull` changes. */
function waiting(pull: Partial<MergeFacts['pullRequest']> = {}): MergeFacts {
  const theirs = { author: 'mira-chen', viewerDidAuthor: false };
  const owed = { mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' } as const;
  return factsOf({ ...theirs, ...owed, ...pull }, ONE_APPROVAL);
}

/** A press: what of the panel's it is, of what pull request, and what's said of it. */
interface Case {
  readonly asked: Asked;
  readonly facts: MergeFacts;
  readonly state: (change: Partial<MergeState>) => MergeState;
  /** What GitHub is sent last. */
  readonly last: 'merge' | 'auto-merge';
  /** What the dialog says while that's on its way, or waits to be. */
  readonly says: string;
  /** All the header says, in order. */
  readonly headers: readonly string[];
  /** What it's titled cancelled in time, and too late. */
  readonly stopped: string;
  readonly late: string;
}

const MERGE = {
  last: 'merge',
  headers: ['Approving…', 'Merging…', 'Merged'],
  stopped: 'Cancelled the merge of #138',
  late: 'Couldn’t cancel the merge of #138',
} as const;

const RUNNING = { name: 'ci', status: 'IN_PROGRESS', conclusion: undefined, url: undefined };

const CASES = {
  merge: {
    ...MERGE,
    asked: 'ship',
    facts: waiting(),
    state: owedOf,
    says: 'Approved. Merging…',
  },
  queue: {
    asked: 'ship',
    facts: waiting({ queueRequired: true }),
    state: owedOf,
    last: 'merge',
    says: 'Approved. Adding to the merge queue…',
    headers: ['Approving…', 'Queued'],
    stopped: 'Cancelled adding #138 to the merge queue',
    late: 'Couldn’t cancel adding #138 to the merge queue',
  },
  'auto-merge': {
    asked: 'ship',
    facts: waiting({ checksPending: true, checks: [{ kind: 'checkRun', ...RUNNING }] }),
    state: owedOf,
    last: 'auto-merge',
    says: 'Approved. Turning on auto-merge…',
    headers: ['Approving…', 'Auto-merge is on'],
    stopped: 'Didn’t turn on auto-merge for #138',
    late: 'Couldn’t cancel turning on auto-merge for #138',
  },
  'plain merge': {
    ...MERGE,
    asked: 'merge',
    facts: factsOf(),
    state: stateOf,
    says: 'Merging…',
    headers: ['Merging…', 'Merged'],
  },
} satisfies Record<string, Case>;

/** What the header says of a press as it will be, while it waits in line, and refused. */
const QUEUED = {
  done: 'Queued',
  doing: 'Adding to merge queue…',
  refused: 'Couldn’t add to merge queue',
};
const AUTO_MERGE = {
  done: 'Auto-merge is on',
  doing: 'Turning on auto-merge…',
  refused: 'Couldn’t turn on auto-merge',
};

/** The presses said as they will be, by whether an approval goes first. */
const SAID = {
  queue: {
    ...QUEUED,
    before: [],
    last: 'merge',
    asked: 'merge',
    facts: factsOf({ queueRequired: true }),
    state: stateOf,
  },
  'auto-merge': {
    ...AUTO_MERGE,
    before: [],
    last: 'auto-merge',
    asked: 'autoMerge',
    facts: factsOf({
      mergeState: 'BLOCKED',
      checksPending: true,
      checks: [{ kind: 'checkRun', ...RUNNING }],
    }),
    state: waitingOf,
  },
  'approval, then queue': { ...QUEUED, before: ['Approving…'], ...CASES.queue },
  'approval, then auto-merge': {
    ...AUTO_MERGE,
    before: ['Approving…'],
    ...CASES['auto-merge'],
  },
} as const;

/** How long GitHub takes to count an approval it took, which a merge after it waits for. */
const COUNTS_AFTER = 1_200;

/** GitHub as a press meets it: each read and write takes a while, there and back. */
class Github {
  /** What it was sent, in order, and when. */
  readonly writes: { readonly what: string; readonly at: number }[] = [];
  /** The answer to the approval is lost, though GitHub took it. */
  loses = false;
  /** It refuses what's sent last. */
  refuses = false;
  /** Until when another write of the account's is ahead of the rest. */
  busyUntil = 0;
  /** What's read of the merge is from before it was sent anything, as what Lo saved, or one that lags. */
  lags = false;
  readonly #takes: () => Promise<void>;
  readonly #before: MergeFacts;
  #facts: MergeFacts;
  /** When GitHub took the approval. */
  #took: number | undefined;

  constructor(facts: MergeFacts, takes: () => Promise<void>) {
    this.#before = facts;
    this.#facts = facts;
    this.#takes = takes;
  }

  /** What decides the merge, as a read of it shows now. */
  get facts(): MergeFacts {
    if (this.lags) return this.#before;
    if (this.#took !== undefined && Date.now() >= this.#took + COUNTS_AFTER) {
      const { pullRequest, ...rest } = this.#facts;
      const counted = {
        reviews: APPROVED,
        reviewDecision: 'APPROVED',
        mergeState: 'CLEAN',
      } as const;
      this.#facts = { ...rest, pullRequest: { ...pullRequest, ...counted } };
    }
    return this.#facts;
  }

  /** From now on a read shows `facts`, as once GitHub has caught up with what another computer did. */
  shows(facts: MergeFacts): void {
    this.#facts = facts;
  }

  /** The reviews GitHub has of rozed-bot's. */
  get reviews(): ReviewNode[] {
    if (this.#took === undefined) return [];
    const submittedAt = new Date(this.#took).toISOString();
    return [{ id: 'PRR_1', state: 'APPROVED', body: '', submittedAt, commit: HEAD }];
  }

  /** When it was sent `what`, if it was. */
  sentAt(what: string): number | undefined {
    return this.writes.find((write) => write.what === what)?.at;
  }

  /** A write in its own turn, as the poller has it: `what` goes unless it's given up on by then. */
  async #goes(what: string, { signal, going, counted }: MergeChecks, answer: unknown) {
    do {
      await this.#takes();
    } while (this.#isBusy());
    const goes = () => counted === undefined || counted.counts(this.facts);
    while (!goes()) await this.#takes();
    if (signal?.aborted) throw signal.reason;
    going?.();
    this.writes.push({ what, at: Date.now() });
    await this.#takes();
    return this.refuses ? { refusal: 'other', message: 'Not now' } : answer;
  }

  #isBusy(): boolean {
    return Date.now() < this.busyUntil;
  }

  /** Submits a review, which `going` hears of right before. */
  async review(write: ReviewWrite, going?: () => void) {
    await this.#takes();
    going?.();
    const asks = write.kind === 'review' && write.variables.event === 'REQUEST_CHANGES';
    this.writes.push({ what: asks ? 'request for changes' : 'approval', at: Date.now() });
    if (!asks) this.#took = Date.now();
    await this.#takes();
    if (!this.loses) return { review: 'PRR_1' };
    throw new GithubError({
      kind: 'network',
      failure: 'lost',
      message: 'The connection was reset.',
    });
  }

  get poller(): MergingPoller & SubmitPoller {
    const stacks = new GithubError({ kind: 'notFound', message: 'Not Found' });
    const none = Object.fromEntries(
      Array.from({ length: 10 }, (_, at) => [`b${at}`, { nodes: [] }]),
    );
    const client = {
      githubAhead: () => 0,
      get: () => Promise.reject(stacks),
      graphqlWithErrors: () => Promise.resolve({ data: { repository: none }, errors: [] }),
    };
    const kept: Record<string, () => unknown> = {
      [MERGE_FACTS.name]: () => this.facts,
      [REVIEW_THREADS.name]: () => ({ nodes: [], missing: 0 }),
      [PENDING_REVIEW.name]: () => ({ kind: 'read', review: undefined }),
    };
    const uuid = '11111111-2222-3333-4444-555555555555';
    const accepted = { status: 'pending', details: { message: '', uuid } };
    const autoMerge = { method: 'SQUASH', enabledBy: LOGIN };
    const made: Partial<Record<keyof (MergingPoller & SubmitPoller), unknown>> = {
      login: LOGIN,
      cachedRead: (_pull: PullRef, { name }: { name: string }) => {
        const read = kept[name];
        return read && { value: read(), fetchedAt: Date.now() };
      },
      pullRequest: () => ({
        details: { id: 'PR_138', headRefOid: HEAD, author: { login: 'mira-chen' } },
      }),
      readOnce: (request: (asks: GithubClient) => Promise<unknown>) =>
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the reads here use.
        request(client as unknown as GithubClient),
      mergeFactsOnce: () => this.#takes().then(() => this.facts),
      readAfresh: () => undefined,
      readSince: (): SinceMark<never> => ({ kind: 'stale' }),
      readMergeFactsAgain: () => undefined,
      pendingReview: () => Promise.resolve(undefined),
      openPullRequests: () => undefined,
      listAgain: () => undefined,
      waitOn: () => () => undefined,
      waitedOn: () => false,
      writesAhead: () => this.#isBusy(),
      writesHeldUntil: () => undefined,
      status: () => ({ rateLimit: { kind: 'normal' }, offline: undefined, signedOut: false }),
      onEvent: (_hears: (event: PollEvent) => void) => () => undefined,
      changed: () => Promise.resolve(),
      took: () => undefined,
      mergeAsync: (_pull: PullRef, _request: unknown, checks: MergeChecks) =>
        this.#goes('merge', checks, { kind: 'accepted', uuid, answer: accepted }),
      mergeAsyncResult: () =>
        this.#takes().then(() => ({
          status: this.#facts.pullRequest.queueRequired ? 'enqueued' : 'merged',
          details: { message: '' },
        })),
      enableAutoMerge: (_pull: PullRef, _id: string, _request: unknown, checks: MergeChecks) =>
        this.#goes('auto-merge', checks, { number: 138, head: HEAD, autoMerge, inQueue: false }),
    };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are asked for.
    return made as unknown as MergingPoller & SubmitPoller;
  }
}

/** What the window asks main, by the channel, and what each press ends as it's over. */
const asks: Record<string, (input: unknown) => unknown> = {};
const ends: (() => void)[] = [];
/** Where main keeps what's pressed, from one start to the next. */
let database: Database;

const log = () => undefined;

/** Lets `ms` go by. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/**
 * The window on #138 joined to its main, with `press` made in the merge panel. What either says takes up
 * to 5 ms to come: what the window asks comes in order, and so do main's answers, and what main says by
 * itself, but not one in order with another. GitHub takes 60 to 400 ms, there and back. All of it is the
 * same each time. `reads` is how long Lo takes to read the pull request before it can approve it, and
 * `busy` how long another write is ahead of what follows the approval.
 */
async function joined(
  { asked, facts, state }: Pick<Case, 'asked' | 'facts' | 'state'>,
  { loses = false, refuses = false, reads = 0, busy = 0 } = {},
) {
  database = emptyDatabase();
  const wait = waits();
  const github = new Github(facts, () => wait(60, 400));
  github.loses = loses;
  github.refuses = refuses;
  github.busyUntil = Date.now() + busy;
  // What the panel offers, and that pressed in it.
  const offers = await connected(github, wait, reads)();
  const offering = offers[asked];
  if (offering.kind !== 'goes') throw new Error(`Not offered: ${JSON.stringify(offering)}`);
  const { key, ...said }: Offer = offering.offer;
  act(() =>
    statuses.setState({ views: new Map([[TAB.id, { kind: 'known', state: state({ offers }) }]]) }),
  );
  const lit: Lit = {
    does: asked,
    label: '',
    now: { kind: 'ready' },
    press: { asked, key, shown: said, typed: undefined },
  };
  const pressedAt = Date.now();
  const headers = heads();
  act(() => pressLit(TAB, lit));
  /** What the panel offers once Lo has quit, and started again. */
  const offersAgain = () => {
    starts();
    return connected(github, wait)();
  };
  return { github, pressedAt, headers, offersAgain };
}

/** A database with every table in it, as a Lo installed just now has it, until the test ends. */
function emptyDatabase(): Database {
  const made = openDatabase(':memory:');
  onTestFinished(() => made.close());
  migrate(
    made,
    Object.fromEntries(
      Object.entries(migrations).map(([path, sql]) => [path.replace(/^\./, '/src/features'), sql]),
    ),
  );
  return made;
}

/** Takes from `least` to `most` milliseconds. */
type Wait = (least: number, most: number) => Promise<void>;

/** Waits that look random, the same each time. */
function waits(): Wait {
  const random = numbersFrom(567);
  return (least, most) =>
    new Promise((resolve) => setTimeout(resolve, least + random() * (most - least)));
}

/**
 * The window joined to a main that starts, as {@link joined} has them, on what the last one kept. Gives
 * what the merge panel offers, as Lo reads it by then.
 */
function connected(github: Github, wait: Wait, reads = 0) {
  const lane = () => {
    let last: Promise<unknown> = Promise.resolve();
    return () => (last = Promise.all([last, wait(0, 5)]));
  };
  const [there, back, says] = [lane(), lane(), lane()];
  const asking = async (does: () => unknown) => {
    await there();
    const answer = await does();
    await back();
    return answer;
  };
  const { poller } = github;
  const drafts = new DraftStore(database);
  const submitter = new Submitter({
    view: () => VIEW,
    written: (_id, login) => writtenIn(VIEW, login),
    poller: () => (reads === 0 ? Promise.resolve(poller) : wait(reads, reads).then(() => poller)),
    reviews: {
      current: () => ({ threads: undefined, review: undefined }),
      uploading: () => false,
      inTurn: async (_id, write, until) => {
        await until;
        return write({
          login: LOGIN,
          pull: PULL,
          review: { kind: 'read', review: undefined },
          made: new Map(),
          send: (review, going) => github.review(review, going),
        });
      },
      goesWith: () => {
        const not = {
          unsent: [],
          unsaved: [],
          undeleted: [],
          unconfirmed: [],
          deleted: [],
          changed: [],
        };
        return { now: { left: 0, checking: [], not, changes: new Map() }, stop: () => undefined };
      },
    },
    drafts: summaries(() => drafts),
    pressed: new PressedReviews(database),
    taken: new TakenStore(database),
    readReviews: () => wait(60, 400).then(() => ({ reviews: github.reviews, ahead: 0 })),
    readVerdicts: () => wait(60, 400).then(() => github.reviews),
    publish: (submission) => void says().then(() => act(() => heard(submission))),
    summaryChanged: log,
    approvalChanged: log,
    refused: log,
    front: () => TAB.id,
    log,
  });
  submitter.follow(TAB.id);
  const forest = forestOf('main');
  const placing = new Placing({ forest: () => forest, changed: log, log, listWait: 1 });
  const jobs = new MergeJobs();
  const merges = new Merging({
    poller: () => Promise.resolve(poller),
    view: () => VIEW,
    headOnScreen: () => HEAD,
    headContainsBase: () => undefined,
    method: () => undefined,
    remember: log,
    forest: () => forest,
    placing,
    offered: log,
    converting: () => undefined,
    turns: new MergeTurns(),
    approvals: {
      summary: (id) => submitter.summaryOf(id),
      uploading: (id) => submitter.uploading(id),
      verdict: (...read) => submitter.verdict(...read),
      requested: (...since) => submitter.requested(...since),
      stands: (...asking) => submitter.stands(...asking),
      onItsWay: (...goes) => submitter.onItsWay(...goes),
      unsure: (...unsure) => submitter.unsure(...unsure),
      approve: (...approve) => submitter.approve(...approve),
      settled: (...settled) => submitter.settled(...settled),
      look: (...look) => submitter.look(...look),
    },
    keep: () => log,
    jobs,
    pressed: new PressedMerges(database),
    publish: (job: JobView) => void says().then(() => act(() => heardJob(job))),
    log,
  });
  const page = new TestWindow().page();
  merges.list(page);
  ends.push(() => {
    merges.stop();
    jobs.stop();
    submitter.stop();
    placing.stop();
  });
  asks['review.dialog'] = () => asking(() => submitter.dialog(TAB.id));
  asks['merge.confirm'] = (input) =>
    asking(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as the contract has it.
      const { key, ...choice } = input as { key: string } & Choice;
      return merges.confirm(key, choice);
    });
  asks['merge.letGo'] = (input) =>
    asking(() => {
      const key = String(Reflect.get(Object(input), 'key'));
      const went = merges.letGo(key);
      return { went, moved: merges.movesFirst(key) };
    });

  asks['review.submit'] = () =>
    asking(() => {
      const press = { page, at: Date.now(), shown: { count: 0, ids: [] }, known: true };
      return submitter.submit(TAB.id, HEAD, 'REQUEST_CHANGES', 'Hold on.', press);
    });

  merges.resume();
  return async () => {
    const { facts } = github;
    await placing.of(poller, PULL, facts);
    return merges.offers(VIEW, poller, facts, placing.known(poller, PULL, facts));
  };
}

/** Numbers from 0 to 1 that look random, the same each time from one `seed`. */
function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** What's open over the pull request, the submit dialog or the merge panel. */
const over = () =>
  document.querySelector<HTMLElement>(
    '[data-testid="submit-review"]:not([inert]), [data-testid="merge-panel"]:not([inert])',
  );

const leaves = () => over()?.querySelector<HTMLButtonElement>('[data-lo-leave]') ?? null;

/** What the header says of the merge, before why. */
const verdict = () => document.querySelector('[data-gives="title"]')?.textContent;

/** All the header says from now until the press is over with, in order, each with when it began to. */
function heads(): { readonly says: string; readonly at: number }[] {
  const all: { says: string; at: number }[] = [];
  const watch = new MutationObserver(() => {
    const says = verdict();
    if (says && says !== all.at(-1)?.says) all.push({ says, at: Date.now() });
  });
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  ends.push(() => watch.disconnect());
  return all;
}

/** What `headers` go on to say once they've said how the press ends, but that again and a refusal. */
function takesBack(headers: readonly { readonly says: string }[]): string[] {
  const all = headers.map(({ says }) => says);
  const at = all.findIndex((says) => says === QUEUED.done || says === AUTO_MERGE.done);
  const allowed = new Set([all[at], QUEUED.refused, AUTO_MERGE.refused]);
  return at === -1 ? [] : all.slice(at).filter((says) => !allowed.has(says));
}

/** What `dialog` says of a press on its way, and on its two buttons, whether or not it's still there. */
const saidOn = (dialog: HTMLElement | null) =>
  ['[role="status"]', '[data-lo-leave]', '[data-lo-main]'].map(
    (part) => dialog?.querySelector(part)?.textContent,
  );

/** What the button that leaves it says, as a screen reader hears it: nothing with none open. */
function word(): string | undefined {
  const heardOf = leaves()?.cloneNode(true);
  if (!(heardOf instanceof HTMLElement)) return undefined;
  for (const hidden of heardOf.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return heardOf.textContent.trim();
}

/** Opens the submit dialog on the press, or, `plain`, with no approval in it, the merge panel. */
function opens(plain: boolean): void {
  act(() => {
    if (plain) openPanel(TAB.id, TAB.number);
    else openDialog(TAB, 'COMMENT');
  });
}

/** Leaves what's open by that button, or with `Esc` where focus is, as in the summary. */
function leave(by: 'button' | 'Esc'): void {
  act(() => {
    if (by === 'button') {
      leaves()?.click();
      return;
    }
    const { activeElement } = document;
    const at = over()?.contains(activeElement) ? activeElement : over();
    const esc = { key: 'Escape', bubbles: true, cancelable: true };
    at?.dispatchEvent(new KeyboardEvent('keydown', esc));
  });
}

/** What the toasts and the status bar say, each with why, and nothing from then on. */
function saying(): string[][] {
  const all = notices().map(({ title, body }) => [title, body]);
  act(() => {
    for (const { title, body } of notices()) withdraw(title, body);
  });
  return all;
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  holdRegistry(createRegistry([...mergeFeature.commands, ...reviewFeature.commands], 'mac'));
});

/** The window as Lo starts, with #138 on screen. */
function starts(): void {
  act(() => {
    reviewStore.setState({ dialog: undefined });
    statuses.setState({ views: new Map() });
    sentMerges.setState({ jobs: new Map(), seen: new Set() });
    panels.update(TAB.id, (now) => ({ ...now, open: false, sending: undefined }));
    sents.set(TAB.id, undefined);
    submitting.set(TAB.id, null);
  });
  saying();
  for (const end of ends.splice(0)) end();
}

beforeEach(() => {
  vi.useFakeTimers({ now: LISTED_AT });
  Object.assign(asks, {
    'app.info': () => ({ nonce: '' }),
    'comments.attachable': () => ({ kind: 'yes' }),
    'merge.queue': () => null,
    'merge.state': () => ({ kind: 'loading' }),
    'review.names': () => undefined,
    'review.draft': () => undefined,
    'merge.dismiss': () => undefined,
    'merge.panel': () => ({ title: '', message: '', head: HEAD }),
    'merge.typed': () => undefined,
    'merge.keepTyped': () => undefined,
  });
  installBridge(asks);
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <>
        <MergeHeader tab={TAB} />
        <SubmitDialog />
      </>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
});

afterEach(() => {
  starts();
  vi.useRealTimers();
});

/** How long after a press it can come to a reader's next, in milliseconds. */
const SOON = 20;

describe.each(['merge', 'queue', 'auto-merge', 'plain merge'] as const)('%s', (name) => {
  const plain = name === 'plain merge';
  const { last, says, headers, stopped, late } = CASES[name];
  const all = plain ? [last] : ['approval', last];

  /** What GitHub has, and what's said, by how leaving it ended. */
  const ENDS = {
    closed: [all, []],
    tooLate: [all, [[late, 'It had already gone.']]],
    stopped: [all.slice(0, -1), [[stopped, plain ? '' : 'Your approval had already gone.']]],
    stoppedWhole: [[], [['Cancelled your approval', '']]],
  };

  /** Presses it and lets it go, with what it's pressed from open on it: when the last of it left. */
  async function left(): Promise<number> {
    const { github, pressedAt } = await joined(CASES[name]);
    await pass(SOON);
    opens(plain);
    await pass(10_000);
    const at = github.sentAt(last);
    if (at === undefined) throw new Error('It never went.');
    starts();
    return at - pressedAt;
  }

  test('says Cancel until the last of it leaves, and Close from then until it’s over, whatever GitHub says meanwhile', async () => {
    const { github, pressedAt, headers: titles } = await joined(CASES[name]);
    await pass(SOON);
    opens(plain);
    const dialog = over();
    let lastly = saidOn(dialog);
    const words: (string | undefined)[] = [];
    const lines = new Set<string>();
    const wrong: [at: number, says: string | undefined][] = [];
    let closed: number | undefined;
    for (let at = SOON; at < 10_000 && closed === undefined; at += 5) {
      const gone = github.sentAt(last);
      // What main said as it left has come by 5 ms after.
      const now = word();
      const known = gone !== undefined && now !== undefined && Date.now() >= gone + 5;
      const should = gone === undefined ? 'Cancel' : known ? 'Close' : now;
      if (now !== should) wrong.push([at, now]);
      if (now !== words.at(-1)) words.push(now);
      if (now === undefined) closed = at;
      else lastly = saidOn(dialog);
      const line = over()?.querySelector('[role="status"]')?.textContent;
      if (line && !plain) lines.add(line);
      await pass(5);
    }
    expect(wrong).toEqual([]);
    expect(words).toEqual(['Cancel', 'Close', undefined]);
    expect(closed).toBeGreaterThan((github.sentAt(last) ?? 0) - pressedAt);
    expect([...lines]).toEqual(plain ? [] : ['Approving…', says]);
    expect(titles.map((each) => each.says)).toEqual(headers);
    expect(takesBack(titles)).toEqual([]);
    // As it goes, it shows what it last did.
    expect(saidOn(dialog)).toEqual(lastly);
    expect(saying()).toEqual([]);
  });

  test('stops at Cancel, whenever it’s pressed, or says it had left, and what it says is what GitHub has', async () => {
    const leavesAt = await left();
    const around = Array.from({ length: 14 }, (_, at) => leavesAt - 7 + at);
    const early = [SOON, leavesAt / 4, leavesAt / 2, leavesAt - 60].filter((at) => at >= SOON);
    const met = new Set<keyof typeof ENDS>();
    for (const [nth, at] of [...early, ...around].entries()) {
      const { github } = await joined(CASES[name]);
      await pass(SOON);
      opens(plain);
      await pass(at - SOON);
      const said = word();
      const approved = github.sentAt('approval') !== undefined;
      leave(nth % 2 === 0 ? 'button' : 'Esc');
      expect(over()).toBeNull();
      await pass(SOON);
      const toasts = saying();
      await pass(5_000);
      const sent = github.writes.map(({ what }) => what);
      const inTime = approved || plain ? 'stopped' : 'stoppedWhole';
      const ended = said === 'Close' ? 'closed' : sent.includes(last) ? 'tooLate' : inTime;
      expect([sent, toasts]).toEqual(ENDS[ended]);
      met.add(ended);
      saying();
      starts();
    }
    expect(met).toEqual(
      new Set(['stopped', 'tooLate', 'closed', ...(plain ? [] : ['stoppedWhole'])]),
    );
  });
});

test.each([
  ['merge', ['approval'], 'Not merged'],
  ['queue', ['approval'], 'Not added to merge queue'],
  ['auto-merge', ['approval'], 'Auto-merge not turned on'],
  ['plain merge', [], 'Not merged'],
] as const)('%s: a request for changes stops what waits in line', async (name, gone, said) => {
  const { github, headers } = await joined(CASES[name], { busy: 4_000 });
  await pass(3_000);
  expect(github.writes.map(({ what }) => what)).toEqual(gone);
  void asks['review.submit']?.(undefined);
  await pass(10_000);
  expect(github.writes.map(({ what }) => what)).toEqual([...gone, 'request for changes']);
  expect(headers.at(-1)?.says).toBe(said);
  expect(document.body.textContent).toContain('You requested changes');
});

test('an approval GitHub shows only once it has your request for changes merges nothing', async () => {
  database = emptyDatabase();
  const wait = waits();
  const github = new Github(factsOf(), () => wait(60, 400));
  const offers = connected(github, wait);
  const { merge } = await offers();
  if (merge.kind !== 'goes') throw new Error('Not offered');
  void asks['review.submit']?.(undefined);
  await pass(1_000);
  // Given on github.com before that, and read by Lo only now.
  github.shows(factsOf({ reviews: APPROVED, reviewDecision: 'APPROVED' }));
  expect((await offers()).merge.kind).not.toBe('goes');
  // Nor does a press of what was offered before go.
  const { key } = merge.offer;
  void asks['merge.confirm']?.({ key, method: null, title: '', message: '' });
  await pass(10_000);
  expect(github.writes.map(({ what }) => what)).toEqual(['request for changes']);
});

describe.each([
  'queue',
  'auto-merge',
  'approval, then queue',
  'approval, then auto-merge',
] as const)('the header of %s', (name) => {
  const { before, last, done, doing, refused, ...press } = SAID[name];

  test.each([
    ['with nothing ahead', {}, [done]],
    ['with nothing ahead, and refused', { refuses: true }, [done, refused]],
    ['with another write ahead', { busy: 2_000 }, [doing, done]],
    [
      'with another write ahead, and refused',
      { busy: 2_000, refuses: true },
      [doing, done, refused],
    ],
  ])(
    '%s, says how it ends from when nothing is, and takes that back only for a refusal',
    async (_, how, then) => {
      const { github, headers } = await joined(press, how);
      await pass(10_000);
      expect(headers.map(({ says }) => says)).toEqual([...before, ...then]);
      expect(takesBack(headers)).toEqual([]);
      // What main says as it leaves takes up to 5 ms to come.
      const left = github.sentAt(last) ?? 0;
      const since = headers.find(({ says }) => says === done)?.at ?? 0;
      expect(since > left - 1 && since <= left + 5).toBe(then.includes(doing));
    },
  );
});

describe('the approval of an approve and merge', () => {
  test('pressed right before the dialog opened, is what that says as the window hears of it, until all of it is over', async () => {
    const { github } = await joined(CASES.merge);
    opens(false);
    expect(over()?.textContent).not.toContain('Approving…');
    await pass(SOON);
    const words: (string | undefined)[] = [];
    for (let at = SOON; at < 10_000 && over() !== null; at += 5) {
      const now = word();
      if (now !== words.at(-1)) words.push(now);
      await pass(5);
    }
    expect(words).toEqual(['Cancel', 'Close']);
    // It's closed for good: the next press of all doesn't open it by itself.
    expect(reviewStore.getState().dialog).toBeUndefined();
    expect(github.writes.map(({ what }) => what)).toEqual(['approval', 'merge']);
  });

  const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
  const checks = [{ kind: 'checkRun' as const, ...RUNNING }];
  test.each<[how: string, press: Case, by: 'Cancel' | 'quitting' | undefined, sent: string[]]>([
    [
      'nothing followed',
      { ...CASES['auto-merge'], facts: waiting({ checksPending: true, checks, autoMerge }) },
      undefined,
      [],
    ],
    ['was cancelled as it was on its way', CASES.merge, 'Cancel', []],
    ['a merge was still to follow', CASES.merge, 'quitting', []],
    ['the merge queue followed', CASES.queue, undefined, ['merge']],
    ['auto-merge followed', CASES['auto-merge'], undefined, ['auto-merge']],
  ])(
    'that %s isn’t offered again by a Lo started again, nor by the next, before a read shows it',
    async (_how, press, by, sent) => {
      const { github, offersAgain } = await joined(press);
      await pass(SOON);
      opens(false);
      while (github.sentAt('approval') === undefined) await pass(5);
      if (by === 'Cancel') leave('button');
      // GitHub has answered all of it by now, but for a merge that waits until it counts the approval.
      await pass(by === 'quitting' ? 400 + SOON : 10_000);
      saying();
      github.lags = true;
      for (const start of ['first', 'second']) {
        expect([start, (await offersAgain()).ship]).toEqual([start, { kind: 'status' }]);
        await pass(10_000);
      }
      expect(github.writes.map(({ what }) => what)).toEqual(['approval', ...sent]);
      expect(saying()).toEqual([]);
    },
  );

  test('that the merge queue has the pull request of already, closes the dialog as it last was', () => {
    asks['review.dialog'] = () => new Promise(() => undefined);
    const goes = jobOf({ kind: 'sending' }, { kind: 'enqueue', approval: 'now' });
    act(() => heardJob(goes));
    opens(false);
    const dialog = over();
    const lastly = saidOn(dialog);
    expect(lastly[0]).toBe('Approving…');
    act(() => heardJob({ ...goes, approval: 'done', state: { kind: 'enqueued' } }));
    expect(over()).toBeNull();
    expect(saidOn(dialog)).toEqual(lastly);
  });

  test.each([
    ['whose answer was lost, while Lo looks for it', { loses: true }, 5_000, 'approval'],
    ['that waits for Lo to read the pull request', { reads: 1_000 }, 500, undefined],
  ])('%s: Cancel still stops what hasn’t left', async (_, how, at, had) => {
    for (const cancels of [false, true]) {
      const { github } = await joined(CASES.merge, how);
      await pass(SOON);
      opens(false);
      await pass(at);
      expect(github.writes.map(({ what }) => what)).toEqual(had === undefined ? [] : [had]);
      expect([word(), over()?.querySelector('[role="status"]')?.textContent]).toEqual([
        'Cancel',
        'Approving…',
      ]);
      if (cancels) leave('Esc');
      await pass(SOON);
      const [stopped, why] = [CASES.merge.stopped, 'Your approval had already gone.'];
      const says = had === undefined ? ['Cancelled your approval', ''] : [stopped, why];
      expect(saying()).toEqual(cancels ? [says] : []);
      await pass(60_000);
      const sent = github.writes.map(({ what }) => what);
      expect(sent).toEqual(
        cancels ? [had].filter((each) => each !== undefined) : ['approval', 'merge'],
      );
      starts();
    }
  });
});
