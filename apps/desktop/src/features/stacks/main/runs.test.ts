// Runs of layers one diff shows, from what the app's cassette recorded of rozed-dev/e2e: #82 on
// `stack/root`, #83 on #82 by its base branch, #84 on #83 by the commits they share, and #85, a
// second layer on #82.

import type { RecordedPull } from '@lo/github';
import { stackPullRequests, stacksOf } from '@lo/stacks';
import { STACK_PULLS } from '@lo/testing/git';
import { describe, expect, it } from 'vitest';

import { apart, heldBy, heldFrom, runOf, type Held } from './runs.ts';
import { changePull, E2E, recorded, recordOf } from './test/support.ts';

describe('a run of layers', () => {
  it('goes from where its bottom layer’s own changes start, either way it was chosen', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const stacks = stacksOf(list, rules);
    const prs = stackPullRequests(list);
    // #83 starts at its base branch, `stack/a`, at #82's head.
    expect(runOf({ forest: { stacks, prs }, pulls: [], paths: [] }, 83, 84)).toEqual({
      layers: [83, 84],
      start: STACK_PULLS.a.head,
    });
    // The stack's bottom layer starts at the tip of the branch it sits on.
    expect(runOf({ forest: { stacks, prs }, pulls: [], paths: [] }, 84, 82)).toEqual({
      layers: [82, 83, 84],
      start: STACK_PULLS.root,
    });
    expect(runOf({ forest: { stacks, prs }, pulls: [], paths: [] }, 82, 85)).toEqual({
      layers: [82, 85],
      start: STACK_PULLS.root,
    });
  });

  it('is a chain of two layers or more, and says why it isn’t', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const stacks = stacksOf(list, rules);
    const prs = stackPullRequests(list);
    // #85 is on #82, apart from #83 and #84.
    expect(runOf({ forest: { stacks, prs }, pulls: [], paths: [] }, 84, 85)).toEqual({
      why: '#85 isn’t above or below #84',
    });
    expect(runOf({ forest: { stacks, prs }, pulls: [], paths: [] }, 83, 83)).toEqual({
      why: 'Select 2 layers or more',
    });
    expect(runOf({ forest: { stacks, prs }, pulls: [], paths: [] }, 83, 9999)).toMatchObject({
      why: expect.stringContaining('#9999'),
    });
    // A base branch that's gone has no tip to start from.
    const gone = changePull(list, 82, (pr) => ({ ...pr, baseRef: null }));
    expect(
      runOf(
        {
          forest: { stacks: stacksOf(gone, rules), prs: stackPullRequests(gone) },
          pulls: [],
          paths: [],
        },
        82,
        83,
      ),
    ).toEqual({
      why: '#82’s base branch no longer exists',
    });
  });
});

describe('a run of layers that landed', () => {
  const paths = [[287], [287, 288]];

  it('goes from the commit its bottom layer is compared with to its top layer’s head', async () => {
    const { pulls } = await recordOf('landed_github_stacks', 288);
    const start = pulls.find(({ number }) => number === 287)?.baseOid;
    for (const [a, b] of [
      [287, 288],
      [288, 287],
    ] as const) {
      expect(runOf({ forest: undefined, pulls, paths }, a, b)).toEqual({
        layers: [287, 288],
        start,
      });
    }
    expect(runOf({ forest: undefined, pulls, paths }, 287, 9999)).toEqual({
      why: '#9999 isn’t above or below #287',
    });
    expect(runOf({ forest: undefined, pulls: [], paths }, 287, 288)).toEqual({
      why: '#287’s commits aren’t known yet',
    });
  });

  it('says why when a layer was rebased off the one below as that landed', async () => {
    // GitHub rebased #326 onto the commit #325 was squashed into.
    const { pulls } = await recordOf('landed_github_stacks', 326);
    const along = [[324, 325, 326, 327]];
    expect(runOf({ forest: undefined, pulls, paths: along }, 324, 327)).toEqual({
      why: '#326 no longer holds #325’s commits, so one diff can’t show both',
    });
    expect(runOf({ forest: undefined, pulls, paths: [[324, 325]] }, 324, 325)).toMatchObject({
      layers: [324, 325],
    });
    // One diff up to it starts at the lowest layer it still holds.
    const held = heldBy(undefined, undefined, pulls);
    expect([[324], [324, 325], [324, 325, 326], [324, 325, 326, 327]].map(heldFrom(held))).toEqual([
      324, 324, 326, 326,
    ]);
  });

  it('shows a layer over one that merged with a merge commit, with that one', async () => {
    const { pulls } = await recordOf('landed_chains', 331);
    const chain = [[330, 331, 332]];
    expect(runOf({ forest: undefined, pulls, paths: chain }, 330, 332)).toEqual({
      layers: [330, 331, 332],
      start: pulls.find(({ number }) => number === 330)?.baseOid,
    });
    expect(chain.map(heldFrom(heldBy(undefined, undefined, pulls)))).toEqual([330]);
  });

  it('says why when a layer was brought up to date, and starts over the one it was not from', async () => {
    const { pulls } = await recordOf('landed_chains', 331);
    const later = pulls.map((pull) =>
      pull.number === 332 ? { ...pull, roots: [...(pull.roots ?? []), 'f'.repeat(40)] } : pull,
    );
    expect(runOf({ forest: undefined, pulls: later, paths: [[330, 331, 332]] }, 330, 332)).toEqual({
      why: '#332 has newer commits than #330 started from, so one diff can’t show both',
    });
    expect([[330, 331, 332]].map(heldFrom(heldBy(undefined, undefined, later)))).toEqual([332]);
  });

  it('starts as low as a run of them can, whatever landed, was rebased or brought up to date', async () => {
    const [first] = (await recordOf('landed_chains', 331)).pulls;
    if (!first) throw new Error('not recorded');
    // The same ones each time.
    let seed = 7;
    const upTo = (most: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % most;
    };
    for (let round = 0; round < 400; round++) {
      const open = new Set<number>();
      const pulls = new Map<number, RecordedPull>();
      const chains: number[][] = [];
      for (let number = 1; number <= 7; number++) {
        const below = chains[upTo(5) === 0 ? upTo(number) : number - 2] ?? [];
        const under = below.at(-1) ?? 0;
        chains.push([...below, number]);
        if (upTo(6) === 0) open.add(number);
        if (upTo(9) === 0) continue;
        pulls.set(number, {
          ...first,
          number,
          headOid: `head-${number}`,
          commits: [...(upTo(5) > 0 ? [`head-${under}`] : []), `head-${number}`],
          baseOid: 'base',
          headInBase: false,
          roots:
            upTo(9) === 0 ? undefined : ['main-0', ...(upTo(4) === 0 ? [`main-${upTo(3)}`] : [])],
        });
      }
      const held: Held = {
        open: (number) => open.has(number),
        pull: (number) => pulls.get(number),
      };
      const runs = (path: readonly number[]) =>
        path.find((_, place) => apart(path.slice(place), held) === undefined);
      expect(chains.map(heldFrom(held))).toEqual(chains.map(runs));
    }
  });

  it('looks at each layer of a stack a few times at most to say where they start', async () => {
    const [first] = (await recordOf('landed_chains', 331)).pulls;
    if (!first) throw new Error('not recorded');
    const layers = Array.from({ length: 100 }, (_, index) => index + 1);
    let looked = 0;
    const held: Held = {
      open: () => false,
      pull: (number) => {
        looked += 1;
        return {
          ...first,
          number,
          headOid: `head-${number}`,
          commits: [`head-${number - 1}`, `head-${number}`],
          roots: number === 50 ? ['main-0', 'main-1'] : ['main-0'],
        };
      },
    };
    const chains = layers.map((number) => layers.slice(0, number));
    const starts = chains.map(heldFrom(held));
    expect([starts[48], starts[49], starts[99]]).toEqual([1, 50, 50]);
    expect(looked).toBeLessThanOrEqual(300);
  });

  it('goes by an open layer’s commits only as they were at the head it has now', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const stacks = stacksOf(list, rules);
    const prs = stackPullRequests(list);
    const { pulls } = await recordOf('landed_chains', 331);
    const [first] = pulls;
    if (!first) throw new Error('not recorded');
    const read = (headOid: string) =>
      heldBy(stacks, prs, [{ ...first, number: 83, headOid }]).pull(83);
    expect(read(STACK_PULLS.b.head)).toBeDefined();
    expect(read('f'.repeat(40))).toBeUndefined();
  });

  it('starts at the branch tip of an open bottom layer, under one that landed', async () => {
    const { list, rules } = await recorded('app_stack', E2E);
    const forest = { stacks: stacksOf(list, rules), prs: stackPullRequests(list) };
    expect(runOf({ forest, pulls: [], paths: [[82, 83, 900]] }, 82, 900)).toEqual({
      layers: [82, 83, 900],
      start: STACK_PULLS.root,
    });
  });
});
