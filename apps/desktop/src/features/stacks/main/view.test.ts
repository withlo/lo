// A tab's stack, from recorded answers: rozed-dev/e2e's tree (#2 a → main, #3 b → a, #4 c → b,
// #5 e → b and #6 d → main holding c), its GitHub stack #9 (#7, #8), and #11 y on #10, which was
// squash-merged; and github/gh-stack, whose pull requests each sit on `main` by themselves. What
// GitHub can't be made to show on demand is changed from what it said.

import { RepoRef } from '@lo/github';
import {
  findStacks,
  NO_TRUNKS,
  recordedLinks,
  stackPullRequests,
  stacksOf,
  type NativeStackEntry,
  type PullRequest,
  type StackRecord,
} from '@lo/stacks';
import { describe, expect, it } from 'vitest';

import { stack as stackSchema, type Row, type StackView } from '../contract.ts';
import {
  changeLayer,
  changePull,
  convertedAppStack,
  E2E,
  forestOf,
  idsOf,
  leaving,
  recorded,
  recordOf,
  type Recorded,
} from './test/support.ts';
import { checksOf, githubNotes, oneGithubStack, reviewOf, viewOf, type ViewInput } from './view.ts';

/** The tree and the GitHub stack, in the order `]s` walks them, and #11, with their state. */
const LAYERS = [2, 3, 4, 6, 5, 7, 8, 11, 19];

/** The tab of pull request `number`, from `found`, with nothing shown before. */
function input(found: Recorded, number: number, more: Partial<ViewInput> = {}): ViewInput {
  return {
    number,
    repository: 'e2e',
    forest: forestOf(found),
    list: found.list,
    layers: found.layers,
    overviews: undefined,
    state: 'open',
    shown: undefined,
    ...more,
  };
}

/** A stack's rows, checked as the window would take them. */
function rowsOf(view: StackView): Row[] {
  stackSchema.parse({ id: 't1', stack: view, offer: null });
  if (view.kind !== 'stack') throw new Error(`no stack: ${view.kind}`);
  return view.rows;
}

/** Each row, briefly: its number, then what marks it. */
function brief(view: StackView): string[] {
  return rowsOf(view).map((row) =>
    [
      `#${row.number}`,
      row.current ? 'current' : '',
      row.branch ? 'branch' : '',
      row.on === null ? '' : `on #${row.on}`,
      row.needsRebase ? 'needs rebase' : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
}

/** A merged pull request's state, its head in its base branch. */
const MERGED: PullRequest['state'] = { kind: 'merged', headInBase: true };

/** Open pull request `number` from `head` into `base`, as `@lo/stacks` takes it. */
function pull(number: number, base: string, head: string, stack?: NativeStackEntry): PullRequest {
  return {
    number,
    state: { kind: 'open' },
    baseRef: base,
    baseTip: undefined,
    headRef: head,
    headInBaseRepo: true,
    headOid: `${head}-head`,
    commits: [`${head}-head`],
    createdAt: number,
    nativeStack: stack,
  };
}

/** The states of a layer's threads, as GitHub gives them: `resolved` resolved, then the rest. */
function states(resolved: number, unresolved: number) {
  return [
    ...Array.from({ length: resolved }, () => ({ isResolved: true })),
    ...Array.from({ length: unresolved }, () => ({ isResolved: false })),
  ];
}

describe("a tab's stack", () => {
  it('is its tree, in the order ]s walks it, saying how each layer sits', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const { view, ids } = viewOf(input(found, 4));
    if (view.kind !== 'stack') throw new Error(view.kind);
    expect(view.root).toBe('main');
    // c and e on b in the order they were opened, d on c: e is a branch, on b, not the row above.
    expect(brief(view)).toEqual(['#2', '#3', '#4 current', '#6', '#5 branch on #3']);
    expect(view.notes).toEqual([]);
    expect(view.rows[0]).toEqual({
      number: 2,
      title: 'E2: layer a',
      author: 'rozed-bot',
      authorType: 'User',
      head: 'e2/a',
      state: 'open',
      endedAt: null,
      current: false,
      branch: false,
      on: null,
      path: [2],
      from: 2,
      review: null,
      checks: null,
      queue: null,
      needsRebase: false,
      overview: null,
      viewed: { source: 'layers', viewed: 0, files: 1, complete: true },
      threads: { unresolved: 0, threads: 0, complete: true },
    });
    // The layer on screen counts from its tab's files; d changes a's, b's and c's files, and its own.
    expect(view.rows.map((row) => row.viewed)).toEqual([
      { source: 'layers', viewed: 0, files: 1, complete: true },
      { source: 'layers', viewed: 0, files: 1, complete: true },
      { source: 'tab' },
      { source: 'layers', viewed: 0, files: 4, complete: true },
      { source: 'layers', viewed: 0, files: 1, complete: true },
    ]);
    // Layers shown as one diff are none of them the tab's own files.
    expect(rowsOf(viewOf({ ...input(found, 4), run: true }).view)[2]?.viewed).toEqual({
      source: 'layers',
      viewed: 0,
      files: 1,
      complete: true,
    });
    // The layers' state is read for each row, bottom first.
    expect(ids).toEqual(idsOf(found.list, [2, 3, 4, 6, 5]));
    // Each layer's path up from the bottom, which a run of layers that ends at it follows: e is
    // on b, a branch apart from c and d.
    expect(view.rows.map((row) => row.path)).toEqual([
      [2],
      [2, 3],
      [2, 3, 4],
      [2, 3, 4, 6],
      [2, 3, 5],
    ]);
  });

  it('says a GitHub stack is one', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const { view } = viewOf(input(found, 8));
    expect(brief(view)).toEqual(['#7', '#8 current']);
    expect(view).toMatchObject({ githubStack: true, root: 'main', notes: [] });
  });

  it("starts where its bottom layer's changes do, once the pull requests are known", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const prs = stackPullRequests(found.list, []);
    const tip = prs.find((pr) => pr.number === 2)?.baseTip;
    expect(tip).toMatch(/^[0-9a-f]{40}$/);
    // a, the bottom layer, starts at main's tip, from #4's tab and from #5's alike.
    expect(viewOf(input(found, 4, { prs })).view).toMatchObject({ start: tip });
    expect(viewOf(input(found, 5, { prs })).view).toMatchObject({ start: tip });
    expect(viewOf(input(found, 4)).view).toMatchObject({ start: null });
    // #11 sits on the branch of squash-merged #10, so it starts at the last commit of #10 it lists.
    const commit = forestOf(found).layers[11]?.needsRebase?.compareAgainst;
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(viewOf(input(found, 11, { prs })).view).toMatchObject({ start: commit });
  });

  it('shows a layer alone that needs a rebase', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    // #11 sits alone on the branch of #10, which was squash-merged.
    const { view, ids } = viewOf(input(found, 11));
    expect(brief(view)).toEqual(['#11 current needs rebase']);
    expect(view).toMatchObject({ notes: [] });
    expect(ids).toEqual(idsOf(found.list, [11]));
  });

  it('shows none for a pull request on its own, which reads no layers', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    // #19 sits alone on its base branch.
    expect(viewOf(input(found, 19))).toEqual({
      view: { kind: 'none', lone: null },
      shown: undefined,
      ids: [],
      left: [],
      pushed: [],
    });
    const gh = await recorded('stacks_gh_stack', new RepoRef('github', 'gh-stack'));
    const [first] = gh.list.pullRequests;
    if (!first) throw new Error('no pull requests');
    expect(viewOf({ ...input(gh, first.number), repository: 'gh-stack' })).toEqual({
      view: { kind: 'none', lone: null },
      shown: undefined,
      ids: [],
      left: [],
      pushed: [],
    });
  });

  it('is never said not to be there while Lo doesn’t know who else holds its commits', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const with19 = (change: Partial<typeof found.list>, more: Partial<ViewInput> = {}) => {
      const list = { ...found.list, ...change };
      return viewOf(input(found, 19, { forest: stacksOf(list, found.rules), list, ...more })).view;
    };
    const commits = { reading: [19], unread: [] };
    expect(with19({ commits })).toEqual({ kind: 'unknown', layers: null });
    // GitHub didn't say, or Lo had no more points to ask it with.
    const busy = [{ kind: 'busy', text: 'Some pull requests in this stack may not be shown' }];
    const unsure = { leftOut: [19], commits: { reading: [], unread: [19] } };
    const row = { number: 19, current: true };
    const lone = { root: 'e8/base', layers: null, row, notes: busy };
    expect(with19(unsure)).toMatchObject({ kind: 'none', lone });
    // Nor once what GitHub keeps of it was read, which has no other layer either.
    const record = { limited: null, failed: null, fresh: true };
    expect(with19(unsure, { record })).toMatchObject({ kind: 'none', lone });
    expect(with19({}, { record })).toMatchObject({ lone: { notes: [{ kind: 'lost' }] } });
    // Another's is no news of it.
    expect(with19({ leftOut: [7] })).toEqual({ kind: 'none', lone: null });
  });

  it("is unknown until the repository's stacks are, and reads nothing meanwhile", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    expect(viewOf(input(found, 4, { forest: undefined }))).toEqual({
      view: { kind: 'unknown', layers: null },
      shown: undefined,
      ids: [],
      left: [],
      pushed: [],
    });
  });

  it("gives each layer's review, checks, place in the queue and draft as GitHub says", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const layers = found.layers;
    if (!layers) throw new Error('no layers');
    let changed = changeLayer(layers, 2, (layer) => ({
      ...layer,
      reviewDecision: 'CHANGES_REQUESTED',
      statusCheckRollup: { state: 'PENDING' },
    }));
    changed = changeLayer(changed, 3, (layer) => ({
      ...layer,
      reviewDecision: 'APPROVED',
      statusCheckRollup: { state: 'FAILURE' },
      isInMergeQueue: true,
      mergeQueueEntry: { position: 2, state: 'QUEUED' },
    }));
    changed = changeLayer(changed, 5, (layer) => ({
      ...layer,
      reviewDecision: 'REVIEW_REQUIRED',
      statusCheckRollup: { state: 'SUCCESS' },
      files: {
        totalCount: 214,
        nodes: Array.from({ length: 100 }, () => ({ viewerViewedState: 'VIEWED' as const })),
      },
    }));
    const list = changePull(found.list, 6, (pr) => ({ ...pr, isDraft: true }));
    const { view } = viewOf(input({ ...found, list }, 4, { layers: changed }));
    expect(
      rowsOf(view).map(({ number, state, review, checks, queue }) => [
        number,
        state,
        review,
        checks,
        queue,
      ]),
    ).toEqual([
      [2, 'open', 'changesRequested', 'running', null],
      [3, 'open', 'approved', 'failing', 2],
      [4, 'open', null, null, null],
      [6, 'draft', null, null, null],
      [5, 'open', 'reviewRequired', 'passing', null],
    ]);
    // Only the first 100 files' marks are read, so the count says it's past them.
    expect(rowsOf(view).at(-1)?.viewed).toEqual({
      source: 'layers',
      viewed: 100,
      files: 214,
      complete: false,
    });
  });

  it('shows no review, checks or count until the layers are read', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const { view } = viewOf(input(found, 4, { layers: undefined }));
    expect(rowsOf(view).map(({ review, checks, viewed }) => [review, checks, viewed])).toEqual([
      [null, null, null],
      [null, null, null],
      [null, null, { source: 'tab' }],
      [null, null, null],
      [null, null, null],
    ]);
    expect(rowsOf(view).map(({ threads }) => threads)).toEqual([null, null, null, null, null]);
  });

  it("counts each layer's unresolved threads among the first 100 GitHub gives", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const layers = found.layers;
    if (!layers) throw new Error('no layers');
    let changed = changeLayer(layers, 2, (layer) => ({
      ...layer,
      reviewThreads: { totalCount: 3, nodes: states(1, 2) },
    }));
    changed = changeLayer(changed, 4, (layer) => ({
      ...layer,
      reviewThreads: { totalCount: 1, nodes: states(0, 1) },
    }));
    changed = changeLayer(changed, 5, (layer) => ({
      ...layer,
      reviewThreads: { totalCount: 150, nodes: states(97, 3) },
    }));
    const { view } = viewOf(input(found, 4, { layers: changed }));
    expect(rowsOf(view).map(({ number, threads }) => [number, threads])).toEqual([
      [2, { unresolved: 2, threads: 3, complete: true }],
      [3, { unresolved: 0, threads: 0, complete: true }],
      // The layer on screen's too: the window counts it from its threads once it has them.
      [4, { unresolved: 1, threads: 1, complete: true }],
      [6, { unresolved: 0, threads: 0, complete: true }],
      [5, { unresolved: 3, threads: 150, complete: false }],
    ]);
  });
});

describe('the overviews', () => {
  it("mark each layer that has one, and none from a fork, whose overview Lo can't see", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const list = changePull(found.list, 5, (pr) => ({ ...pr, isCrossRepository: true }));
    const forest = stacksOf(list, found.rules);
    const marks = (overviews: readonly number[] | undefined) =>
      rowsOf(viewOf(input(found, 4, { forest, list, overviews })).view).map((row) => [
        row.number,
        row.overview,
      ]);
    expect(marks([3, 4])).toEqual([
      [2, false],
      [3, true],
      [4, true],
      [6, false],
      [5, null],
    ]);
    // Until the repository's overviews are read, no layer says.
    expect(marks(undefined).map(([, overview]) => overview)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('the offer to convert the chain to a GitHub stack', () => {
  it('says how a branch stack merges, while Lo could plan it', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    // a, b, c, and d, which sits on c by its commits.
    const out = viewOf(input(found, 4));
    expect(out.view).toMatchObject({ callout: 'This branch stack merges one layer at a time.' });
    expect(out.callout).toBe('convert');
  });

  it("isn't made until the layers' state says none is in a merge queue, nor while one is", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const unread = viewOf(input(found, 4, { layers: undefined }));
    expect(unread.view).toMatchObject({ callout: null });
    // Which offer it will be is known, for the merge panel's, which is dismissed as that one.
    expect(unread.callout).toBe('convert');
    const layers =
      found.layers && changeLayer(found.layers, 3, (layer) => ({ ...layer, isInMergeQueue: true }));
    expect(viewOf(input(found, 4, { layers })).view).toMatchObject({ callout: null });
  });

  it('knows, before the layers are read, that it will offer to add the chain to the GitHub stack below', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    // #2 and #3 GitHub stack #9, and #7 and #8 on a branch of their own.
    const stack = { number: 9, size: 2, baseRefName: 'main' };
    let list = changePull(found.list, 2, (pr) => ({ ...pr, stackEntry: { position: 1, stack } }));
    list = changePull(list, 3, (pr) => ({ ...pr, stackEntry: { position: 2, stack } }));
    for (const number of [7, 8]) {
      list = changePull(list, number, (pr) => ({ ...pr, stackEntry: null, baseRefName: 'z' }));
    }
    const forest = stacksOf(list, found.rules);
    const unread = viewOf(input(found, 6, { forest, list, layers: undefined }));
    expect(unread.view).toMatchObject({ callout: null });
    expect(unread.callout).toBe('add');
    const read = viewOf(input(found, 6, { forest, list }));
    expect(read.view).toMatchObject({
      callout: '#4 and #6 aren’t in the GitHub stack below them.',
    });
    expect(read.callout).toBe('add');
  });

  it("isn't made for what's a GitHub stack already", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    expect(viewOf(input(found, 8)).view).toMatchObject({ githubStack: true, callout: null });
  });

  it("isn't made on a GitHub stack's path, nor on a branch off its bottom, which it can't take", async () => {
    const found = await recorded('app_stack', E2E, [82, 83, 84, 85]);
    const list = convertedAppStack(found.list);
    const forest = stacksOf(list, found.rules);
    for (const number of [82, 83, 84, 85]) {
      expect(viewOf(input(found, number, { forest, list })).view).toMatchObject({ callout: null });
    }
  });
});

describe("the app's stacks", () => {
  it("are #C's, branching at #A", async () => {
    const found = await recorded('app_stack', E2E, [82, 83, 84, 85]);
    const { view, ids } = viewOf(input(found, 84));
    // #D, opened after #B, is a second layer on #A.
    expect(brief(view)).toEqual(['#82', '#83', '#84 current', '#85 branch on #82']);
    expect(view).toMatchObject({ root: 'stack/root', githubStack: false, notes: [] });
    expect(rowsOf(view).map(({ title }) => title)).toEqual([
      'Stack A: load per-plan limits',
      'Stack B: rate limit GraphQL queries by cost',
      "Stack C: count a query's nodes",
      "Stack D: log when a plan's limit is reached",
    ]);
    expect(ids).toEqual(idsOf(found.list, [82, 83, 84, 85]));
  });

  it('show #E alone, on #M, which was squash-merged, needing a rebase', async () => {
    const found = await recorded('app_stack', E2E);
    expect(forestOf(found).layers[87]?.needsRebase).toMatchObject({ merged: 86 });
    const { view, ids } = viewOf(input(found, 87));
    expect(brief(view)).toEqual(['#87 current needs rebase']);
    expect(view).toMatchObject({ root: 'stack/mroot', notes: [] });
    expect(ids).toEqual(idsOf(found.list, [87]));
  });

  it('say which layers are a GitHub stack once #A, #B and #C are one, with #D on #A', async () => {
    const found = await recorded('app_stack', E2E, [82, 83, 84, 85]);
    const list = convertedAppStack(found.list);
    const forest = stacksOf(list, found.rules);
    const { view, ids } = viewOf(input(found, 84, { forest, list }));
    // A GitHub stack can't branch: #D still sits on #A, by its base branch.
    expect(brief(view)).toEqual(['#82', '#83', '#84 current', '#85 branch on #82']);
    expect(view).toMatchObject({
      root: 'stack/root',
      githubStack: false,
      notes: [{ kind: 'github', text: '#82, #83 and #84 are a GitHub stack.' }],
    });
    expect(ids).toEqual(idsOf(list, [82, 83, 84, 85]));
    // The walk is the same from each layer.
    expect(rowsOf(viewOf(input(found, 85, { forest, list })).view).map((row) => row.path)).toEqual([
      [82],
      [82, 83],
      [82, 83, 84],
      [82, 85],
    ]);
  });

  it('say #G1 and #G2 are a GitHub stack', async () => {
    const found = await recorded('app_stack', E2E, [88, 89]);
    const { view } = viewOf(input(found, 89));
    expect(brief(view)).toEqual(['#88', '#89 current']);
    expect(view).toMatchObject({ root: 'stack/root', githubStack: true });
  });

  it('say a layer linked through a merged layer of a GitHub stack is in it, and no more', async () => {
    // #1 on main, in no GitHub stack. #2, the bottom of GitHub stack #100, merged into #1's branch,
    // and #3, its next layer, still open: #3 sits on #1, linked by the GitHub stack alone.
    const forest = findStacks(
      [
        pull(1, 'main', 'one'),
        { ...pull(2, 'one', 'two', { stack: 100, position: 1 }), state: MERGED },
        pull(3, 'two', 'three', { stack: 100, position: 2 }),
      ],
      ['main'],
    );
    const found = await recorded('stacks_e2e', E2E);
    const { view } = viewOf(input(found, 3, { forest, layers: undefined }));
    expect(brief(view)).toEqual(['#1', '#3 current']);
    expect(view).toMatchObject({
      githubStack: false,
      notes: [{ kind: 'github', text: '#3 is in a GitHub stack.' }],
    });
  });
});

describe('the notes', () => {
  it('say when some of the stack isn’t shown, and not when it’s another’s', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const notes = (change: Partial<typeof found.list>) => {
      const list = { ...found.list, ...change };
      const { view } = viewOf(input(found, 4, { forest: stacksOf(list, found.rules), list }));
      return view.kind === 'stack' ? view.notes : undefined;
    };
    const busy = [{ kind: 'busy', text: 'Some pull requests in this stack may not be shown' }];
    expect(notes({ truncated: true })).toEqual(busy);
    expect(notes({ leftOut: [3] })).toEqual(busy);
    expect(notes({ leftOut: [7] })).toEqual([]);
  });

  it("say while merged pull requests aren't looked up, and when looking them up failed", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const list = { ...found.list, mergedTruncated: true };
    const fromList = viewOf(input(found, 4, { forest: stacksOf(list, found.rules), list }));
    expect(fromList.view).toMatchObject({
      notes: [{ kind: 'merged', text: 'Checking merged pull requests…' }],
    });
    const layers = found.layers && { ...found.layers, lookupsFailed: 'a lookup failed' };
    expect(viewOf(input(found, 4, { layers })).view).toMatchObject({
      notes: [{ kind: 'mergedFailed', text: 'Couldn’t check merged pull requests' }],
    });
  });

  it("say nothing of the repository's rulesets, which only the offer needs", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const rules = { ...found.rules, unavailable: 'GitHub answered 502' };
    const { view } = viewOf(input(found, 4, { forest: stacksOf(found.list, rules) }));
    expect(view).toMatchObject({ notes: [] });
  });

  it('say which pull requests are based on each other', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    // a targets b's branch, and b a's.
    const list = changePull(found.list, 2, (pr) => ({ ...pr, baseRefName: 'e2/b' }));
    const { view } = viewOf(input(found, 4, { forest: stacksOf(list, found.rules), list }));
    expect(view).toMatchObject({
      root: 'e2/b',
      notes: [{ kind: 'cycle', text: '#2 and #3 are each based on the other.' }],
    });
    // d goes into `main`, a trunk, so it no longer sits on a stack on another root.
    expect(brief(view)).toEqual(['#2', '#3', '#4 current', '#5 branch on #3']);
  });

  it('leave a layer that needs a rebase to its row', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    // e goes on y, which still carries x's commits.
    const list = changePull(found.list, 5, (pr) => ({ ...pr, baseRefName: 'e3/y' }));
    const { view } = viewOf(input(found, 5, { forest: stacksOf(list, found.rules), list }));
    expect(brief(view)).toEqual(['#11 needs rebase', '#5 current']);
    expect(view).toMatchObject({ notes: [] });
  });
});

describe('the layer on screen leaving', () => {
  it('keeps its row where it was, merged, among the layers as the forest now has them', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const before = viewOf(input(found, 3));
    expect(brief(before.view)).toEqual(['#2', '#3 current', '#4', '#6', '#5 branch on #3']);
    // b merges: c and e now sit on a, through it.
    const list = leaving(found.list, 3, 'merged');
    const after = viewOf(
      input(found, 3, {
        forest: stacksOf(list, found.rules),
        list,
        state: 'merged',
        shown: before.shown,
      }),
    );
    expect(brief(after.view)).toEqual(['#2', '#3 current', '#4', '#6', '#5 branch on #3']);
    expect(rowsOf(after.view)[1]).toMatchObject({
      number: 3,
      title: 'E2: layer b',
      state: 'merged',
      review: null,
      checks: null,
      needsRebase: false,
      threads: null,
    });
    // The layers that sat on it go up through it still.
    expect(rowsOf(after.view).map((row) => row.path)).toEqual([
      [2],
      [2, 3],
      [2, 3, 4],
      [2, 3, 4, 6],
      [2, 3, 5],
    ]);
    expect(after.view).toMatchObject({ callout: null });
    expect(after.left).toEqual([3]);
    // Its state is still read with the others'.
    expect(after.ids).toEqual(idsOf(found.list, [2, 3, 4, 6, 5]));
    // And stays as it is the next time.
    const again = viewOf(
      input(found, 3, {
        forest: stacksOf(list, found.rules),
        list,
        state: 'merged',
        shown: after.shown,
      }),
    );
    expect(again.view).toEqual(after.view);
  });

  it("knows it merged from the layers' state before its tab does", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const before = viewOf(input(found, 3));
    const list = leaving(found.list, 3, 'merged');
    const layers =
      found.layers && changeLayer(found.layers, 3, (layer) => ({ ...layer, state: 'MERGED' }));
    const after = viewOf(
      input(found, 3, { forest: stacksOf(list, found.rules), list, layers, shown: before.shown }),
    );
    expect(rowsOf(after.view)[1]).toMatchObject({ number: 3, state: 'merged' });
  });

  it('keeps the layers that sat on it together once it closes', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const before = viewOf(input(found, 3));
    // b closes: c and e sit on its branch, apart from a.
    const list = leaving(found.list, 3, 'closed');
    const after = viewOf(
      input(found, 3, {
        forest: stacksOf(list, found.rules),
        list,
        state: 'closed',
        shown: before.shown,
      }),
    );
    // d, whose base is main, shares commits with one that's on another root now.
    expect(brief(after.view)).toEqual(['#2', '#3 current', '#4', '#5 branch on #3']);
    expect(rowsOf(after.view)[1]).toMatchObject({ number: 3, state: 'closed' });
  });
});

/** What a read of a stack gives the view: its pull requests, and what each sits on. */
function landedOf(record: StackRecord, failed: string | null = null): Partial<ViewInput> {
  return {
    landed: {
      pulls: record.pulls,
      links: recordedLinks(record.pulls, { ...NO_TRUNKS, defaultBranch: 'main' }),
    },
    record: { limited: record.limited, failed, fresh: true },
  };
}

/** Each row, by its number and state. */
function stood(view: StackView): string[] {
  return rowsOf(view).map((row) => `#${row.number} ${row.state}${row.current ? ' current' : ''}`);
}

describe('a stack that landed', () => {
  it('is whole from a tab opened on a layer that merged, in its order, with nothing to do', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const record = await recordOf('landed_github_stacks', 288);
    for (const number of [287, 288]) {
      const out = viewOf(
        input(found, number, { state: 'merged', overviews: [288], ...landedOf(record) }),
      );
      expect(out.view).toMatchObject({
        root: 'merge/11/base',
        githubStack: true,
        notes: [],
        callout: null,
      });
      expect(rowsOf(out.view).map((row) => row.path)).toEqual([[287], [287, 288]]);
      expect(rowsOf(out.view)[1]).toMatchObject({
        number: 288,
        title: 'Fixture M11: stack, second layer',
        author: 'rozed-bot',
        state: 'merged',
        current: number === 288,
        review: null,
        checks: null,
        queue: null,
        needsRebase: false,
        overview: true,
        threads: null,
      });
      expect(rowsOf(out.view).every((row) => row.endedAt !== null)).toBe(true);
      // The layer on screen counts from its tab's files, which layers shown as one diff aren't.
      const counted = { source: 'tab' };
      const own = rowsOf(out.view).map((row) => row.viewed);
      expect(own).toEqual(number === 287 ? [counted, null] : [null, counted]);
      const run = viewOf(input(found, number, { state: 'merged', run: true, ...landedOf(record) }));
      expect(rowsOf(run.view).map((row) => row.viewed)).toEqual([null, null]);
      // Nothing of it changes any more, so no layer's state is read.
      expect(out).toMatchObject({ ids: [], left: [] });
      // Where its changes start: the commit its bottom layer is compared with.
      expect(out.view).toMatchObject({
        start: record.pulls.find((pr) => pr.number === 287)?.baseOid,
      });
    }
  });

  it('is whole before the open pull requests are known, as a GitHub stack', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const github = await recordOf('landed_github_stacks', 75);
    const early = { forest: undefined, list: undefined, layers: undefined };
    const { view } = viewOf(input(found, 75, { ...early, state: 'closed', ...landedOf(github) }));
    expect(stood(view)).toEqual(['#74 closed', '#75 closed current']);
    // From what was read for the layer shown before it too, an open layer's, whose own tab knows
    // nothing yet.
    const part = await recordOf('landed_github_stacks', 326);
    const next = viewOf(input(found, 327, { ...early, state: undefined, ...landedOf(part) }));
    expect(stood(next.view)).toEqual([
      '#324 merged',
      '#325 merged',
      '#326 open',
      '#327 open current',
    ]);
    // Once it couldn't be read, it says so, whether or not the open ones ever are.
    for (const record of ['failed', { limited: null, failed: 'Refused', fresh: true }] as const) {
      const failed = viewOf(input(found, 900, { ...early, state: 'merged', stackSize: 4, record }));
      expect(failed.view).toMatchObject({
        kind: 'none',
        lone: { layers: 4, notes: [{ kind: 'mergedFailed' }] },
      });
    }
    // A chain is told from its trunks, which the rulesets decide too.
    const chain = await recordOf('landed_chains', 331);
    const waits = viewOf(input(found, 331, { ...early, state: 'merged', ...landedOf(chain) }));
    expect(waits.view).toEqual({ kind: 'unknown', layers: null });
    const { view: known } = viewOf(input(found, 331, { state: 'merged', ...landedOf(chain) }));
    expect(stood(known)).toEqual(['#330 merged', '#331 merged current', '#332 merged']);
    expect(known).toMatchObject({ githubStack: false });
  });

  it('keeps the layers that landed beside the open ones, whichever is on screen', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const record = await recordOf('landed_github_stacks', 326);
    const forest = findStacks(
      [
        pull(326, 'landed/2/base', 'landed/2/c', { stack: 328, position: 3 }),
        pull(327, 'landed/2/c', 'landed/2/d', { stack: 328, position: 4 }),
      ],
      ['main'],
    );
    const list = changePull(
      changePull(found.list, 7, (pr) => ({ ...pr, number: 326, id: 'PR_326' })),
      8,
      (pr) => ({ ...pr, number: 327, id: 'PR_327' }),
    );
    const { view, ids } = viewOf(
      input(found, 326, { forest, list, layers: undefined, ...landedOf(record) }),
    );
    expect(stood(view)).toEqual(['#324 merged', '#325 merged', '#326 open current', '#327 open']);
    expect(view).toMatchObject({ root: 'landed/2/base', githubStack: true });
    // GitHub rebased #326 as #325 merged, so one diff up to it goes no lower, and the stack's starts
    // there.
    expect(rowsOf(view).map((row) => row.from)).toEqual([324, 324, 326, 326]);
    expect(view).toMatchObject({
      start: record.pulls.find((each) => each.number === 326)?.baseOid,
    });
    // Only the open layers' state is read.
    expect(ids).toEqual(['PR_326', 'PR_327']);
    const merged = viewOf(
      input(found, 324, { forest, layers: undefined, state: 'merged', ...landedOf(record) }),
    );
    expect(stood(merged.view)).toEqual([
      '#324 merged current',
      '#325 merged',
      '#326 open',
      '#327 open',
    ]);
  });

  it('is its open layers while what landed is read, or can’t be', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    for (const record of ['reading', 'waiting', 'failed'] as const) {
      expect(brief(viewOf(input(found, 4, { record })).view)).toEqual([
        '#2',
        '#3',
        '#4 current',
        '#6',
        '#5 branch on #3',
      ]);
    }
    // GitHub said it has more than are open: it holds their place, unless GitHub can't be asked.
    expect(viewOf(input(found, 7, { stackSize: 4, record: 'reading' })).view).toEqual({
      kind: 'unknown',
      layers: 4,
    });
    const waiting = viewOf(input(found, 7, { stackSize: 4, record: 'waiting' }));
    expect(brief(waiting.view)).toEqual(['#7 current', '#8']);
    // One with no open layer but its own may be in a stack yet.
    for (const record of ['reading', 'waiting'] as const) {
      expect(viewOf(input(found, 19, { record })).view).toEqual({ kind: 'unknown', layers: null });
    }
  });

  it('reads a layer that closed again once it was seen open since, and goes by the new read', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const record = await recordOf('landed_github_stacks', 75);
    const links = new Map([[75, 74]]);
    const early = { forest: undefined, list: undefined, layers: undefined };
    const first = viewOf(input(found, 75, { ...early, ...landedOf(record) }));
    const rows = first.shown?.rows.map((each) =>
      each.row.number === 74
        ? { ...each, listedAt: 100, row: { ...each.row, state: 'open' as const, endedAt: null } }
        : each,
    );
    const readAt = (time: number) =>
      viewOf(
        input(found, 75, {
          state: 'closed',
          shown: { root: 'e4/queued', rows: rows ?? [] },
          landed: { pulls: record.pulls, links, readAt: new Map([[74, time]]) },
          record: { limited: null, failed: null, fresh: false },
        }),
      );
    // Read before it was listed as open, what it says of it is old.
    expect(readAt(50).left).toEqual([74]);
    expect(readAt(150).left).toEqual([]);
    expect(stood(readAt(150).view)[0]).toBe('#74 closed');
  });

  it('says which of its open layers were pushed to since it was read', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const record = await recordOf('landed_github_stacks', 326);
    const read = record.pulls.find((each) => each.number === 326);
    if (!read) throw new Error('#326 wasn’t recorded');
    const list = changePull(found.list, 8, (pr) => ({ ...pr, headRefOid: 'e'.repeat(40) }));
    const landed = { pulls: [{ ...read, number: 8 }], links: new Map() };
    const of = (fresh: boolean) =>
      viewOf(input(found, 7, { list, landed, record: { limited: null, failed: null, fresh } }));
    expect(of(false).pushed).toEqual([`8:${'e'.repeat(40)}`]);
    // The list is the older of the two.
    expect(of(true).pushed).toEqual([]);
  });

  it('holds the place of one GitHub named while it’s read, and says when it couldn’t be', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const merged = { state: 'merged', stackSize: 4 } as const;
    expect(viewOf(input(found, 900, { ...merged, record: 'reading' })).view).toEqual({
      kind: 'unknown',
      layers: 4,
    });
    expect(viewOf(input(found, 900, { ...merged, record: 'failed' })).view).toEqual({
      kind: 'none',
      lone: {
        root: null,
        start: null,
        layers: 4,
        row: null,
        notes: [{ kind: 'mergedFailed', text: 'Couldn’t check merged pull requests' }],
      },
    });
    // However many GitHub says, it's drawn no taller than the most Lo keeps.
    expect(
      viewOf(input(found, 900, { state: 'merged', stackSize: 5000, record: 'reading' })).view,
    ).toEqual({ kind: 'unknown', layers: 100 });
  });

  it('is the one layer there is when no other can be found, and says why', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const record = await recordOf('landed_chains', 329);
    const alone = { state: 'merged', ...landedOf(record) } as const;
    const { view } = viewOf(input(found, 329, alone));
    expect(view).toMatchObject({
      kind: 'none',
      lone: {
        root: 'landed/3/base',
        row: { number: 329, state: 'merged', current: true },
        layers: null,
        notes: [{ kind: 'lost', merged: true }],
      },
    });
    // One that's open, or closed, says nothing of a merge.
    for (const state of ['open', 'closed'] as const) {
      expect(viewOf(input(found, 329, { ...alone, state })).view).toMatchObject({
        lone: { notes: [{ kind: 'lost', merged: false }] },
      });
    }
    const limited = {
      ...alone,
      record: { limited: 'searched' as const, failed: null, fresh: true },
    };
    expect(viewOf(input(found, 329, limited)).view).toMatchObject({
      lone: { notes: [{ kind: 'limited', searched: 300 }] },
    });
    // Not read: it's in no stack, as far as anything says.
    expect(viewOf(input(found, 329, { state: 'open' })).view).toEqual({ kind: 'none', lone: null });
  });

  it('says what the search for its layers left out', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const record = await recordOf('landed_chains', 331);
    const of = (read: Partial<StackRecord>) =>
      viewOf(
        input(found, 331, {
          state: 'merged',
          ...landedOf(record),
          record: { limited: null, failed: null, fresh: true, ...read },
        }),
      ).view;
    expect(of({ limited: 'searched' })).toMatchObject({
      notes: [{ kind: 'limited', searched: 300 }],
    });
    // Short of any other of its limits, it wasn't after so many pull requests.
    expect(of({ limited: 'layers' })).toMatchObject({
      notes: [{ kind: 'limited', searched: null }],
    });
    expect(of({ failed: 'GitHub answered 502' })).toMatchObject({
      notes: [{ kind: 'mergedFailed', text: 'Couldn’t check merged pull requests' }],
    });
  });
});

/** Layer `number`, at `position` in GitHub stack `stack` if it's given one. */
function inStack(number: number, stack?: number, position = 0) {
  return { number, nativeStack: stack === undefined ? undefined : { stack, position } };
}

describe('the wording', () => {
  it('says every layer is in one GitHub stack only when each is in the same one', () => {
    expect(oneGithubStack([inStack(7, 9, 1)])).toBe(true);
    expect(oneGithubStack([inStack(7, 9, 1), inStack(8, 9, 2)])).toBe(true);
    expect(oneGithubStack([inStack(7, 9, 1), inStack(8, 10, 1)])).toBe(false);
    expect(oneGithubStack([inStack(7, 9, 1), inStack(8)])).toBe(false);
    // Linked by a GitHub stack through a merged layer, from a layer that isn't in it.
    expect(oneGithubStack([inStack(1), inStack(3, 100, 2)])).toBe(false);
    expect(oneGithubStack([])).toBe(false);
  });

  it('names the layers of each GitHub stack in a stack that is more than one, bottom first', () => {
    // None when every layer is in one GitHub stack, which the head says, nor when none is.
    expect(githubNotes([inStack(7, 9, 1), inStack(8, 9, 2)])).toEqual([]);
    expect(githubNotes([inStack(1), inStack(2)])).toEqual([]);
    expect(
      githubNotes([inStack(2, 9, 1), inStack(3, 9, 2), inStack(5, 12, 2), inStack(4, 12, 1)]),
    ).toEqual([
      { kind: 'github', text: '#2 and #3 are a GitHub stack.' },
      { kind: 'github', text: '#4 and #5 are a GitHub stack.' },
    ]);
    // One layer isn't a stack: it's in one, whose other layers aren't here.
    expect(githubNotes([inStack(1), inStack(3, 100, 2)])).toEqual([
      { kind: 'github', text: '#3 is in a GitHub stack.' },
    ]);
  });

  it("takes a review or checks state Lo doesn't know as none", () => {
    // As a newer GitHub might send them.
    const decision: Parameters<typeof reviewOf>[0] = JSON.parse('"SOMETHING_NEW"');
    const layer: Parameters<typeof checksOf>[0] = JSON.parse(
      '{ "statusCheckRollup": { "state": "SOMETHING_NEW" } }',
    );
    expect(reviewOf(decision)).toBeNull();
    expect(reviewOf(null)).toBeNull();
    expect(checksOf(layer)).toBeNull();
    expect(checksOf({ statusCheckRollup: { state: 'ERROR' } })).toBe('failing');
    expect(checksOf({ statusCheckRollup: { state: 'EXPECTED' } })).toBe('running');
    expect(checksOf({ statusCheckRollup: null })).toBeNull();
  });
});
