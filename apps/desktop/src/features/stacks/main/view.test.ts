// A tab's stack, from recorded answers: rozed-dev/e2e's tree (#2 a → main, #3 b → a, #4 c → b,
// #5 e → b and #6 d → main holding c), its GitHub stack #9 (#7, #8), and #11 y on #10, which was
// squash-merged; and github/gh-stack, whose pull requests each sit on `main` by themselves. What
// GitHub can't be made to show on demand is changed from what it said.

import { RepoRef } from '@lo/github';
import {
  findStacks,
  stackPullRequests,
  stacksOf,
  type NativeStackEntry,
  type PullRequest,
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
      current: false,
      branch: false,
      on: null,
      path: [2],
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
    expect(viewOf(input(found, 19))).toEqual({ view: { kind: 'none' }, shown: undefined, ids: [] });
    const gh = await recorded('stacks_gh_stack', new RepoRef('github', 'gh-stack'));
    const [first] = gh.list.pullRequests;
    if (!first) throw new Error('no pull requests');
    expect(viewOf({ ...input(gh, first.number), repository: 'gh-stack' })).toEqual({
      view: { kind: 'none' },
      shown: undefined,
      ids: [],
    });
  });

  it("is unknown until the repository's stacks are, and reads nothing meanwhile", async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    expect(viewOf(input(found, 4, { forest: undefined }))).toEqual({
      view: { kind: 'unknown' },
      shown: undefined,
      ids: [],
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
  it('say when the repository has more open pull requests than Lo reads', async () => {
    const found = await recorded('stacks_e2e', E2E, LAYERS);
    const list = { ...found.list, truncated: true, totalCount: 1342 };
    const { view } = viewOf(input(found, 4, { forest: stacksOf(list, found.rules), list }));
    expect(view).toMatchObject({
      notes: [
        {
          kind: 'busy',
          text: 'Stacks are found among the 1,000 newest of 1,342 open pull requests.',
        },
      ],
    });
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
    expect(brief(after.view)).toEqual([
      '#2',
      '#3 current',
      '#4 branch on #2',
      '#6',
      '#5 branch on #2',
    ]);
    expect(rowsOf(after.view)[1]).toMatchObject({
      number: 3,
      title: 'E2: layer b',
      state: 'merged',
      viewed: { source: 'tab' },
      path: [],
    });
    // No run holds it: the layers that sat on it go up through a now.
    expect(rowsOf(after.view).map((row) => row.path)).toEqual([[2], [], [2, 4], [2, 4, 6], [2, 5]]);
    expect(after.view).toMatchObject({ callout: null });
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

  it('shows none once the other layers are no longer one stack', async () => {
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
    expect(after.view).toEqual({ kind: 'none' });
    expect(after.ids).toEqual([]);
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
