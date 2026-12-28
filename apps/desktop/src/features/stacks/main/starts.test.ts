// Where the layer on screen's diff starts, from what the app's cassette recorded of rozed-dev/e2e:
// #84 on #83 by the commits they share, #87 on #86, which was squash-merged, and #89 on #88 in a
// GitHub stack.

import { openPullRequest, type OpenPullRequestList } from '@lo/github';
import { stackPullRequests, stacksOf } from '@lo/stacks';
import { describe, expect, it } from 'vitest';

import { offer as offerSchema } from '../contract.ts';
import { planStart, type StartForest, type StartView } from './starts.ts';
import { changePull, E2E, recorded } from './test/support.ts';

/** #86's head: #87's base branch, stack/m, sits there. */
const M = 'a5f519461fbac8b315f978b48deb5cf66ca22a22';

/** The forest of `list`, confirmed at `listedAt`, as the finder keeps it. */
function forestOf(
  list: OpenPullRequestList,
  rules: Parameters<typeof stacksOf>[1],
  listedAt = 0,
): StartForest {
  return { stacks: stacksOf(list, rules), prs: stackPullRequests(list), list, listedAt };
}

/** The head `list` gives pull request `number`. */
function headOf(list: OpenPullRequestList, number: number): string {
  const head = openPullRequest(list, number)?.headRefOid;
  if (head === undefined) throw new Error(`#${number} isn't open`);
  return head;
}

/** Pull request `number`'s layer on screen at the head `list` gives it, drawn or not. */
function view(list: OpenPullRequestList, number: number, more: Partial<StartView> = {}) {
  return {
    number,
    head: headOf(list, number),
    compareFrom: undefined,
    drawn: false,
    missing: false,
    ...more,
  };
}

/** `list` once stack/m, #87's base branch, moved past #86's head, which #87 lists. */
function pastTheMerged(list: OpenPullRequestList): OpenPullRequestList {
  return changePull(list, 87, (pr) => ({
    ...pr,
    baseRef: pr.baseRef && {
      ...pr.baseRef,
      target: { __typename: 'Commit', oid: 'f'.repeat(40) },
    },
    commits: { ...pr.commits, nodes: [{ commit: { oid: M } }, ...(pr.commits.nodes ?? [])] },
  }));
}

describe('where a layer’s diff starts', () => {
  it('is set before its diff is drawn, at the layer below’s head', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const forest = forestOf(list, rules);
    expect(planStart(view(list, 84), forest, undefined)).toMatchObject({
      start: { kind: 'sharedCommits', below: 83 },
      set: headOf(list, 83),
      offer: undefined,
    });
    // #87 needs a rebase on #86, but its base branch still sits at #86's head, where GitHub's diff
    // already starts: nothing changes, drawn or not.
    for (const drawn of [false, true]) {
      expect(planStart(view(list, 87, { drawn }), forest, undefined)).toMatchObject({
        start: { kind: 'baseBranch', branch: 'stack/m', tip: M },
        set: undefined,
        offer: undefined,
      });
    }
    // A GitHub stack's layer starts at its base branch, as GitHub's diff does: nothing changes.
    expect(planStart(view(list, 89), forest, undefined)).toMatchObject({
      start: { kind: 'baseBranch', branch: 'stack/g1' },
      set: undefined,
      offer: undefined,
    });
    // Nor for a layer already compared where it starts.
    const set = view(list, 84, { compareFrom: headOf(list, 83) });
    expect(planStart(set, forest, undefined)).toMatchObject({ set: undefined, offer: undefined });
  });

  it('is offered once its diff is drawn, never set', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const forest = forestOf(list, rules);
    const shared = planStart(view(list, 84, { drawn: true }), forest, undefined);
    expect(shared.set).toBeUndefined();
    expect(offerSchema.parse(shared.offer)).toEqual({
      title: 'This diff includes #83’s changes',
      action: 'Hide #83’s changes',
      commit: headOf(list, 83),
    });
  });

  it('is offered at the merged layer’s last commit for a layer whose base branch moved on', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const moved = pastTheMerged(list);
    const forest = forestOf(moved, rules);
    expect(planStart(view(moved, 87), forest, undefined)).toMatchObject({
      start: { kind: 'needsRebase', merged: 86 },
      set: M,
    });
    expect(planStart(view(moved, 87, { drawn: true }), forest, undefined).offer).toEqual({
      title: 'This diff includes #86’s merged changes',
      action: 'Hide #86’s changes',
      commit: M,
    });
  });

  it('offers the base branch once the layer no longer sits on the one it’s compared with', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const below = headOf(list, 83);
    // #84 was rebased onto stack/root, with none of #82's or #83's commits.
    const own = 'c'.repeat(40);
    const rebased = changePull(list, 84, (pr) => ({
      ...pr,
      headRefOid: own,
      commits: { ...pr.commits, nodes: [{ commit: { oid: own } }] },
    }));
    const forest = forestOf(rebased, rules);
    const layer = view(rebased, 84, { compareFrom: below, drawn: true });
    expect(planStart(layer, forest, undefined)).toMatchObject({
      set: undefined,
      offer: {
        title: '#84 is no longer based on #83',
        action: 'Compare with stack/root',
        commit: null,
      },
    });
    // Not drawn yet, it's taken back at once.
    expect(planStart({ ...layer, drawn: false }, forest, undefined)).toMatchObject({
      set: null,
      offer: undefined,
    });
  });

  it('is left as it is for a layer compared with its base branch’s tip, retargeted onto it', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const below = headOf(list, 83);
    // #84's base branch is now stack/b, #83's head branch, at #83's head: GitHub's diff of #84
    // starts where #84's diff on screen already does, and it lists none of #83's commits any more.
    const retargeted = changePull(list, 84, (pr) => ({
      ...pr,
      baseRefName: 'stack/b',
      baseRef: pr.baseRef && { ...pr.baseRef, target: { __typename: 'Commit', oid: below } },
      commits: { ...pr.commits, nodes: pr.commits.nodes?.slice(-1) ?? null },
    }));
    const forest = forestOf(retargeted, rules);
    for (const drawn of [false, true]) {
      const layer = view(retargeted, 84, { compareFrom: below, drawn });
      expect(planStart(layer, forest, undefined)).toMatchObject({
        start: { kind: 'baseBranch', branch: 'stack/b', tip: below },
        set: undefined,
        offer: undefined,
      });
    }
  });

  it('is the head of the layer below for one on its branch pushed before it', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const below = headOf(list, 83);
    // GitHub still compares #84 with what stack/b held before #83's push, so it lists that push.
    const first = changePull(list, 84, (pr) => ({
      ...pr,
      baseRefName: 'stack/b',
      baseRef: pr.baseRef && { ...pr.baseRef, target: { __typename: 'Commit', oid: below } },
      commits: { ...pr.commits, nodes: pr.commits.nodes?.slice(-2) ?? null },
    }));
    const forest = forestOf(first, rules);
    expect(planStart(view(first, 84), forest, undefined)).toMatchObject({ set: below });
    expect(planStart(view(first, 84, { drawn: true }), forest, undefined).offer).toEqual({
      title: 'This diff includes #83’s changes',
      action: 'Hide #83’s changes',
      commit: below,
    });
  });

  it('stays where it is, drawn or not, until its stack is known at the head on screen', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const below = headOf(list, 83);
    // The list is from before a push to #84, so where #84's head on screen starts isn't known.
    const forest = forestOf(list, rules);
    const pushed = view(list, 84, { head: 'd'.repeat(40), compareFrom: below });
    for (const drawn of [false, true]) {
      for (const known of [undefined, forest]) {
        const plan = planStart({ ...pushed, drawn }, known, undefined);
        expect(plan).toMatchObject({ start: undefined, set: undefined, offer: undefined });
      }
    }
    // A list read since the push has it off #83: only then does it start at its base branch.
    const own = { commit: { oid: 'd'.repeat(40) } };
    const since = changePull(list, 84, (pr) => ({
      ...pr,
      headRefOid: own.commit.oid,
      commits: { ...pr.commits, nodes: [own] },
    }));
    expect(planStart(pushed, forestOf(since, rules), undefined)).toMatchObject({ set: null });
  });

  it('says why when the local copy couldn’t get the commit', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const forest = forestOf(list, rules);
    const layer = view(list, 84, { compareFrom: headOf(list, 83), missing: true });
    expect(planStart(layer, forest, undefined).note).toEqual({
      kind: 'start',
      text: 'This diff includes #83’s changes.',
    });
  });
});

/** As GitHub says, at 10, that its head is on `base`. */
const again = (base: string) => ({ kind: 'again', base, at: 10 }) as const;

describe('where a layer’s diff drawn from what Lo saved starts', () => {
  const saved = { kind: 'saved' } as const;

  it('stays where it was until GitHub answers, but for a start known before it’s drawn', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const forest = forestOf(list, rules);
    const left = { set: undefined, offer: undefined };
    expect(
      planStart(view(list, 84, { start: saved, drawn: true }), forest, undefined),
    ).toMatchObject(left);
    expect(planStart(view(list, 84, { start: saved }), forest, undefined)).toMatchObject({
      set: headOf(list, 83),
    });
    // One it was saved with isn't taken back, nor changed for one the list says.
    const kept = view(list, 84, { start: saved, compareFrom: 'e'.repeat(40) });
    expect(planStart(kept, forest, undefined)).toMatchObject(left);
    expect(planStart({ ...kept, head: 'd'.repeat(40) }, forest, undefined)).toMatchObject(left);
    expect(planStart(kept, undefined, undefined)).toMatchObject(left);
  });

  it('is set again with GitHub’s base, drawn or not, on a layer below that’s open or was squash-merged', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const merged = pastTheMerged(list);
    for (const drawn of [false, true]) {
      const open = view(list, 84, { start: again('stack/root'), drawn });
      expect(planStart(open, forestOf(list, rules), undefined)).toMatchObject({
        start: { kind: 'sharedCommits', below: 83 },
        set: headOf(list, 83),
        offer: undefined,
      });
      const landed = view(merged, 87, { start: again('stack/m'), drawn });
      expect(planStart(landed, forestOf(merged, rules), undefined)).toMatchObject({
        start: { kind: 'needsRebase', merged: 86 },
        set: M,
        offer: undefined,
      });
      // One that starts at its base branch goes there, from wherever it was.
      const onItsBase = view(list, 89, {
        start: again('stack/g1'),
        compareFrom: 'e'.repeat(40),
        drawn,
      });
      expect(planStart(onItsBase, forestOf(list, rules), undefined)).toMatchObject({ set: null });
    }
  });

  it('waits while its stack isn’t known with it there, and asks for a list older than GitHub’s answer', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const layer = view(list, 84, { start: again('stack/b'), drawn: true });
    const waits = { set: undefined, offer: undefined };
    expect(planStart(layer, undefined, undefined)).toMatchObject(waits);
    // The list has it on another base branch, or at another head.
    for (const other of [layer, { ...layer, start: again('stack/root'), head: 'd'.repeat(40) }]) {
      const older = planStart(other, forestOf(list, rules, 9), undefined);
      expect(older).toMatchObject({ ...waits, stale: true });
      const newer = planStart(other, forestOf(list, rules, 10), undefined);
      expect(newer).toMatchObject(waits);
      expect(newer.stale).toBeUndefined();
    }
  });

  it('waits for what came of the layer below, once the list no longer has it', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const landed = list.merged.find(({ number }) => number === 86);
    const below = landed?.headRefName;
    // GitHub moved #87 onto the branch #86 was squash-merged into, as it does once #86's is deleted.
    const base = landed?.baseRefName ?? '';
    const listed = changePull(pastTheMerged(list), 87, (pr) => ({ ...pr, baseRefName: base }));
    // #86 merged long enough ago that it isn't one of the last few merged, which the list has.
    const later = { ...listed, merged: listed.merged.filter(({ number }) => number !== 86) };
    const start = again(base);
    // Saved at its own start, or on the branch below, drawn or not: it doesn't grow by #86's changes.
    for (const compareFrom of [M, undefined]) {
      for (const drawn of [false, true]) {
        const layer = view(list, 87, { start, compareFrom, below, drawn });
        const waits = planStart(layer, forestOf(later, rules), undefined);
        expect(waits).toMatchObject({ set: undefined, offer: undefined, look: true });
        // Looked up, it's as if the list had it.
        const found = planStart({ ...layer, looked: true }, forestOf(listed, rules), undefined);
        expect(found).toMatchObject({ start: { kind: 'needsRebase', merged: 86 }, set: M });
        expect(found.look).toBeUndefined();
        // Nothing merged from there: it starts at its base branch.
        const gone = planStart({ ...layer, looked: true }, forestOf(later, rules), undefined);
        expect(gone).toMatchObject({ set: null });
      }
    }
    // Nor does a list read while the tab is open offer it the base branch before that.
    const open = view(list, 87, { compareFrom: M, below, drawn: true });
    expect(planStart(open, forestOf(later, rules), undefined)).toMatchObject({
      set: undefined,
      offer: undefined,
      look: true,
    });
  });

  it('is left as it was, on GitHub’s base, for one no list has', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const from = headOf(list, 83);
    const layer = view(list, 84, { start: again('stack/root'), compareFrom: from, drawn: true });
    const without = {
      ...list,
      pullRequests: list.pullRequests.filter(({ number }) => number !== 84),
    };
    expect(planStart(layer, forestOf(without, rules, 9), undefined)).toMatchObject({
      set: undefined,
      stale: true,
    });
    expect(planStart(layer, forestOf(without, rules, 10), undefined)).toMatchObject({ set: from });
    // One that merged or closed waits for no list.
    for (const state of ['merged', 'closed'] as const) {
      expect(planStart({ ...layer, state }, undefined, undefined)).toMatchObject({ set: from });
    }
  });
});
