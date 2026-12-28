// @vitest-environment jsdom
// The stack's overview in the window: which stack's overview a layer's view shows, the one its own
// overview names, if it's the repository's own, else the lowest layer's that names one; what's read
// of the layers' overviews and descriptions, in requests of at most 100 layers, again on a timer and
// as anything changes when none could be read; its tree, with Lo's Layers after the tl;dr under an
// anchor of its own; what a layer's overview's tl;dr says on one line; what each layer's row in
// Layers says under its title; and what Layers says with no layer to list.

import { parseArtifact, type OverviewTree } from '@lo/artifact';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type { Row, StackView } from '../../stacks/contract.ts';
import type { PullView } from '../../tab/contract.ts';
import type { LayerOverview, OverviewCommit, OverviewSource, OverviewState } from '../contract.ts';
import type { CheckedOverview } from './checking.ts';
import type * as Main from './main.ts';
import { standingOf, type Standing } from './facts.ts';
import {
  checkingStack,
  followStackOf,
  layersBlockOf,
  layersSaid,
  namedBy,
  readLayers,
  readLayersAgain,
  readLines,
  rowsOf,
  stackless,
  stackOf,
  stackStates,
  startOf,
  tldrOf,
  withLayers,
  type LayerSaid,
} from './stack.ts';
import { setStackParts } from './stacked.ts';
import { noticeText, summaryOf, unlistedIn } from './StackParts.tsx';
import { checked as checkedOverviews, states } from './store.ts';

// Layers' overviews are parsed here, not in the background process.
vi.mock('./main.ts', async (original) => ({
  ...(await original<typeof Main>()),
  overviewJobs: () => ({
    parse: async ({ artifact }: { artifact: Uint8Array }) => {
      if (answers.parseFails) throw new Error('The background process stopped.');
      return { parsed: parseArtifact(new TextDecoder().decode(artifact)) };
    },
  }),
}));

/** Who the tabs act as, as the stand-in tab feature says. */
const acting = vi.hoisted(() => ({ login: undefined as string | undefined }));

vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  pullOf: (id): PullView | undefined =>
    acting.login === undefined
      ? undefined
      : {
          id,
          loading: false,
          acting: { kind: 'account', login: acting.login },
          header: null,
          connection: { kind: 'live' },
          problem: null,
          shown: null,
          newer: null,
        },
}));

/** What main answers for each layer's overview, and for each description's first line. */
const answers = vi.hoisted(() => ({
  parseFails: false,
  overviews: (_layers: readonly number[]): LayerOverview[] => [],
  lines: (layers: readonly number[]): (string | null)[] => layers.map(() => null),
}));
/** The layers a request asks for. */
function layersIn(input: unknown): number[] {
  if (typeof input !== 'object' || input === null || !('layers' in input)) return [];
  const { layers } = input;
  return Array.isArray(layers) ? layers.filter((each) => typeof each === 'number') : [];
}

const bridge = installBridge({
  'overview.layerOverviews': (input) => answers.overviews(layersIn(input)),
  'overview.layerLines': (input) => answers.lines(layersIn(input)),
  'overview.followStack': () => undefined,
  'overview.currentStack': () => undefined,
});

/** How many layers each request on `channel` asked for, in order. */
const asked = (channel: string) =>
  bridge.calls
    .filter(([name]) => name === `overview.${channel}`)
    .map(([, input]) => layersIn(input).length);

/** Lets the window hear main's answers, and parse what they hold. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const COMMIT = 'c'.repeat(40);

/** A tree of an overview of pull request `pr`, naming stack `stack` if given, with `body`. */
function treeOf(body: string, pr = 83, stack?: number): OverviewTree {
  const named = stack === undefined ? '' : `stack: ${stack}\n`;
  return parseArtifact(
    `---\nformat: 1\npr: ${pr}\n${named}commit: ${'c'.repeat(40)}\n---\n\n${body}`,
  ).tree;
}

function row(number: number, overview: boolean | null): Row {
  return {
    number,
    title: `Layer ${number}`,
    author: 'rozed-bot',
    authorType: 'User',
    head: `stack/${number}`,
    state: 'open',
    endedAt: null,
    current: number === 83,
    branch: false,
    on: null,
    path: [number],
    from: number,
    review: null,
    checks: null,
    queue: null,
    needsRebase: false,
    overview,
    viewed: null,
    threads: null,
  };
}

const STACK: StackView = {
  kind: 'stack',
  root: 'main',
  start: null,
  githubStack: false,
  rows: [row(82, true), row(83, true), row(84, false)],
  notes: [],
  offered: false,
  callout: null,
};

const said = (stack?: number): LayerSaid => ({ stack, tldr: undefined, line: undefined });

describe('which stack overview a layer shows', () => {
  it("is the one its own overview names, else the lowest layer's that names one", () => {
    const others = new Map([
      [82, said()],
      [84, said(9)],
    ]);
    expect(stackOf(STACK, 7, others)).toBe(7);
    expect(stackOf(STACK, null, others)).toBe(9);
    const both = new Map([
      [82, said(5)],
      [84, said(9)],
    ]);
    expect(stackOf(STACK, null, both)).toBe(5);
    expect(stackOf(STACK, null, new Map())).toBe(null);
  });

  it("waits for the layer's own overview, and is none outside a stack", () => {
    expect(stackOf(STACK, undefined, new Map([[82, said(5)]]))).toBe(undefined);
    expect(stackOf({ kind: 'none', lone: null }, null, new Map([[82, said(5)]]))).toBe(null);
    // Read again, the one it shows stays until it's known, as one whose layers can't be found does.
    expect(stackOf(undefined, undefined, new Map())).toBe(undefined);
    expect(stackOf(lone(), undefined, new Map())).toBe(undefined);
    // The one its own overview names is read before its other layers are known, or when they can't be.
    expect(stackOf({ kind: 'none', lone: null }, 7, new Map())).toBe(7);
    expect(stackOf({ kind: 'unknown', layers: 3 }, 7, new Map())).toBe(7);
    // A layer's own overview names one once it's shown; one Lo can't show names none.
    expect(namedBy({ kind: 'reading', coming: false })).toBe(undefined);
    expect(namedBy({ kind: 'none', notCommit: false })).toBe(null);
  });
});

describe("a stack overview's tree", () => {
  it('has Layers after its tl;dr, the same each time, under an anchor of its own', () => {
    const tree = treeOf(
      '## tl;dr\n\nThe stack.\n\nMore of it.\n\n## Layers\n\nThe writer’s.\n\n## After\n\nEnd.\n',
      83,
      9,
    );
    const drawn = withLayers(tree);
    expect(withLayers(tree)).toBe(drawn);
    const headings = drawn.blocks.flatMap((block) =>
      block.kind === 'heading' ? [block.anchor] : [],
    );
    expect(headings).toEqual(['tldr', 'layers-1', 'layers', 'after']);
    const list = layersBlockOf(drawn);
    expect(list).toBeDefined();
    expect(drawn.blocks.indexOf(list!)).toBe(
      drawn.blocks.findIndex((block) => block.kind === 'heading' && block.anchor === 'layers-1') +
        1,
    );
    expect(layersBlockOf(tree)).toBeUndefined();
  });

  it('ends with Layers when the tl;dr is all it has', () => {
    const drawn = withLayers(treeOf('## tl;dr\n\nThe stack.\n'));
    expect(drawn.blocks.at(-1)).toBe(layersBlockOf(drawn));
  });
});

describe("a layer's tl;dr", () => {
  it('is its text on one line, up to the next section', () => {
    expect(
      tldrOf(
        treeOf(
          '## tl;dr\n\nIt **reads** `code`.\n\n- And lists.\n\n### Deeper\n\nStill.\n\n## Next\n\nNot this.\n',
        ).blocks,
      ),
    ).toBe('It reads code. And lists. Deeper Still.');
    expect(tldrOf(treeOf('## How\n\nNo tl;dr first.\n').blocks)).toBe(undefined);
  });
});

describe("a layer's row in Layers", () => {
  it('says its tl;dr, else its description, else that it has none, and waits for either', () => {
    expect(summaryOf(undefined)).toEqual({ kind: 'reading', of: 'overview' });
    expect(summaryOf({ stack: 9, tldr: 'It reads.', line: undefined })).toEqual({
      kind: 'tldr',
      text: 'It reads.',
    });
    expect(summaryOf({ stack: undefined, tldr: undefined, line: undefined })).toEqual({
      kind: 'reading',
      of: 'description',
    });
    expect(summaryOf({ stack: undefined, tldr: undefined, line: 'Counts nodes.' })).toEqual({
      kind: 'description',
      text: 'Counts nodes.',
    });
    expect(summaryOf({ stack: undefined, tldr: undefined, line: null })).toEqual({ kind: 'none' });
  });
});

/** A stack of `rows`. */
const stackOfRows = (rows: Row[]): StackView => ({ ...STACK, rows });

/**
 * Layer `number`'s overview, read, naming stack `stack` if given, its tl;dr `tldr`: the `push`th
 * pushed to its ref.
 */
function overviewOf(
  number: number,
  stack: number | undefined,
  tldr: string,
  push = 1,
): LayerOverview {
  const named = stack === undefined ? '' : `stack: ${stack}\n`;
  return {
    kind: 'read',
    commit: `${push}`.padStart(20, '0') + String(number).padStart(20, '0'),
    artifact: new TextEncoder().encode(
      `---\nformat: 1\npr: ${number}\n${named}commit: ${COMMIT}\n---\n\n## tl;dr\n\n${tldr}\n`,
    ),
  };
}

describe("what's read of the layers", () => {
  beforeEach(() => {
    bridge.calls.length = 0;
    acting.login = undefined;
  });

  it("is read again on the timer, and a layer that can't be read now keeps what it said", async () => {
    const view = stackOfRows([row(82, true), row(83, true)]);
    answers.overviews = (layers) =>
      layers.map((number) => overviewOf(number, 9, `Layer ${number}.`));
    readLayers('timer', view);
    await settled();
    expect(layersSaid.get('timer').get(82)).toMatchObject({ stack: 9, tldr: 'Layer 82.' });
    // The same stack isn't read again as something else changes.
    readLayers('timer', view);
    await settled();
    expect(asked('layerOverviews')).toEqual([2]);
    // On the timer it is: #83's pushed again, and #82's can't be read now.
    answers.overviews = (layers) =>
      layers.map((number) =>
        number === 82 ? { kind: 'unread' } : overviewOf(number, 5, 'Pushed again.', 2),
      );
    readLayersAgain('timer', view);
    await settled();
    expect(asked('layerOverviews')).toEqual([2, 2]);
    expect(layersSaid.get('timer').get(82)).toMatchObject({ stack: 9, tldr: 'Layer 82.' });
    expect(layersSaid.get('timer').get(83)).toMatchObject({ stack: 5, tldr: 'Pushed again.' });
  });

  it('says nothing of a layer whose overview the tree hasn’t found yet, until it’s read', async () => {
    const before = stackOfRows([row(82, null), row(83, true), row(84, false), row(85, null)]);
    answers.overviews = (layers) =>
      layers.map((number) =>
        // #85's is a fork's, which is never found.
        number === 85 ? { kind: 'none' } : overviewOf(number, 9, `Layer ${number}.`, 5),
      );
    answers.lines = (layers) => layers.map((number) => `Summary of ${number}`);
    names('unfound', 9);
    followStackOf('unfound', before);
    // Only the layer known to have none falls back to its description, which is asked for at once.
    expect([...layersSaid.get('unfound').keys()]).toEqual([84]);
    readLines('unfound', before);
    await settled();
    expect(asked('layerLines')).toEqual([1]);
    expect(layersSaid.get('unfound').get(82)).toMatchObject({ tldr: 'Layer 82.', line: undefined });
    expect(layersSaid.get('unfound').get(84)).toMatchObject({ line: 'Summary of 84' });
    expect(layersSaid.get('unfound').get(85)).toMatchObject({ tldr: undefined });
    // Found, it isn't read again: it was already.
    followStackOf(
      'unfound',
      stackOfRows([row(82, true), row(83, true), row(84, false), row(85, null)]),
    );
    await settled();
    expect(asked('layerOverviews')).toEqual([3]);
    expect(layersSaid.get('unfound').get(82)).toMatchObject({ tldr: 'Layer 82.' });
  });

  it('asks for none the tree hasn’t found in a view that follows no stack’s overview', async () => {
    answers.overviews = (layers) =>
      layers.map((number) => overviewOf(number, 9, `Layer ${number}.`, 6));
    // One that merged in no stack, and a stack whose layers' overviews aren't found yet.
    names('alone', undefined);
    followStackOf('alone', lone({ row: row(83, null) }));
    followStackOf('alone', stackOfRows([row(82, null), row(83, null)]));
    await settled();
    expect(asked('layerOverviews')).toEqual([]);
    // Found, one names the stack, and the rest are read.
    followStackOf('alone', stackOfRows([row(82, true), row(83, null)]));
    await settled();
    followStackOf('alone', stackOfRows([row(82, true), row(83, null)]));
    await settled();
    expect(asked('layerOverviews')).toEqual([1, 1]);
    expect(layersSaid.get('alone').get(83)).toMatchObject({ tldr: 'Layer 83.' });
  });

  it('is read again as the tree finds one that wasn’t read, and only that one', async () => {
    const before = stackOfRows([row(82, null), row(83, null), row(84, null)]);
    const found = stackOfRows([row(82, true), row(83, true), row(84, true)]);
    answers.overviews = (layers) =>
      layers.map((number) => {
        if (number === 82) return overviewOf(82, 9, 'Layer 82.', 7);
        return { kind: number === 83 ? 'unread' : 'none' };
      });
    names('late', 9);
    followStackOf('late', before);
    await settled();
    // Pushed since, or read at last.
    answers.overviews = (layers) =>
      layers.map((number) => overviewOf(number, 9, `Layer ${number}.`, 7));
    followStackOf('late', found);
    await settled();
    expect(asked('layerOverviews')).toEqual([3, 2]);
    expect(bridge.calls.at(-1)?.[1]).toMatchObject({ layers: [83, 84], found: [83, 84] });
    const tldrs = [82, 83, 84].map((number) => layersSaid.get('late').get(number)?.tldr);
    expect(tldrs).toEqual(['Layer 82.', 'Layer 83.', 'Layer 84.']);
    followStackOf('late', found);
    await settled();
    expect(asked('layerOverviews')).toEqual([3, 2]);
  });

  it('is read again once the answer comes for one the tree finds while it’s read', async () => {
    let first = true;
    answers.overviews = (layers) =>
      layers.map((number) => {
        if (first && number === 83) return { kind: 'none' };
        return overviewOf(number, 9, `Layer ${number}.`, 8);
      });
    names('meanwhile', 9);
    followStackOf('meanwhile', stackOfRows([row(82, null), row(83, null)]));
    followStackOf('meanwhile', stackOfRows([row(82, true), row(83, true)]));
    expect(asked('layerOverviews')).toEqual([2]);
    await Promise.resolve();
    first = false;
    await settled();
    expect(asked('layerOverviews')).toEqual([2, 1]);
    expect(layersSaid.get('meanwhile').get(83)).toMatchObject({ tldr: 'Layer 83.' });
  });

  it('takes what’s being read as the tree finds that another layer has none', async () => {
    answers.overviews = (layers) =>
      layers.map((number) => overviewOf(number, 9, `Layer ${number}.`, 9));
    names('settling', 9);
    followStackOf('settling', stackOfRows([row(82, null), row(83, null), row(84, null)]));
    followStackOf('settling', stackOfRows([row(82, true), row(83, null), row(84, false)]));
    followStackOf('settling', stackOfRows([row(82, true), row(83, true), row(84, false)]));
    await settled();
    expect(asked('layerOverviews')).toEqual([3]);
    const tldrs = [82, 83, 84].map((number) => layersSaid.get('settling').get(number)?.tldr);
    expect(tldrs).toEqual(['Layer 82.', 'Layer 83.', undefined]);
  });

  it('is read again as the tab acts as another account, with what the one before read gone', async () => {
    const rows = stackOfRows([row(82, true), row(83, false)]);
    answers.overviews = (layers) =>
      layers.map((number) => overviewOf(number, 9, `Layer ${number}.`, 10));
    answers.lines = (layers) => layers.map((number) => `Summary of ${number}`);
    names('switched', 9);
    followStackOf('switched', rows);
    // Who it acts as becomes known, as main knew.
    acting.login = 'rozed-bot';
    followStackOf('switched', stackOfRows([row(82, true), row(83, false), row(84, false)]));
    readLines('switched', rows);
    await settled();
    expect(asked('layerOverviews')).toEqual([1]);
    expect(layersSaid.get('switched').get(82)).toMatchObject({ tldr: 'Layer 82.' });
    expect(layersSaid.get('switched').get(83)).toMatchObject({ line: 'Summary of 83' });
    // What the account before is still reading isn't taken either.
    readLayers('switched', rows, true);
    acting.login = 'elle-kzn';
    answers.overviews = (layers) => layers.map(() => ({ kind: 'none' }));
    followStackOf('switched', rows);
    expect(layersSaid.get('switched').get(82)).toBeUndefined();
    expect(layersSaid.get('switched').get(83)).toMatchObject({ line: undefined });
    await settled();
    expect(asked('layerOverviews')).toEqual([1, 1, 1]);
    expect(layersSaid.get('switched').get(82)).toMatchObject({ tldr: undefined });
    readLines('switched', rows);
    await settled();
    expect(layersSaid.get('switched').get(83)).toMatchObject({ line: 'Summary of 83' });
    // Not known for a moment, it's still the same one.
    acting.login = undefined;
    followStackOf('switched', rows);
    acting.login = 'elle-kzn';
    followStackOf('switched', rows);
    await settled();
    expect(asked('layerOverviews')).toEqual([1, 1, 1]);
  });

  it('takes no description that the account before was reading', async () => {
    const rows = stackOfRows([row(83, false)]);
    acting.login = 'rozed-bot';
    answers.lines = () => ['What rozed-bot reads'];
    names('reading', 9);
    followStackOf('reading', rows);
    readLines('reading', rows);
    acting.login = 'elle-kzn';
    followStackOf('reading', rows);
    await settled();
    expect(layersSaid.get('reading').get(83)).toMatchObject({ line: undefined });
    answers.lines = () => ['What elle-kzn reads'];
    readLines('reading', rows);
    await settled();
    expect(layersSaid.get('reading').get(83)).toMatchObject({ line: 'What elle-kzn reads' });
  });

  it('is read again as anything changes while none of them could be read, and no more once one is', async () => {
    const view = stackOfRows([row(82, true), row(83, true)]);
    answers.overviews = (layers) => layers.map(() => ({ kind: 'unread' }));
    readLayers('unread', view);
    await settled();
    expect(layersSaid.get('unread').get(82)).toMatchObject({ stack: undefined, tldr: undefined });
    // Nothing more is asked of itself: what it said didn't change.
    expect(asked('layerOverviews')).toEqual([2]);
    readLayers('unread', view);
    await settled();
    expect(asked('layerOverviews')).toEqual([2, 2]);
    answers.overviews = (layers) => layers.map((number) => overviewOf(number, 9, 'Read.'));
    readLayers('unread', view);
    await settled();
    expect(layersSaid.get('unread').get(83)).toMatchObject({ stack: 9 });
    readLayers('unread', view);
    await settled();
    expect(asked('layerOverviews')).toEqual([2, 2, 2]);
  });

  it('keeps what a layer said while its overview pushed since can’t be parsed, until it can', async () => {
    const view = stackOfRows([row(82, true)]);
    // Pushed after what the other tests read: parsed once for each commit, whichever view asks.
    answers.overviews = (layers) => layers.map((number) => overviewOf(number, 9, 'First.', 3));
    readLayers('parse', view);
    await settled();
    answers.overviews = (layers) => layers.map((number) => overviewOf(number, 9, 'Second.', 4));
    answers.parseFails = true;
    readLayersAgain('parse', view);
    await settled();
    expect(layersSaid.get('parse').get(82)).toMatchObject({ stack: 9, tldr: 'First.' });
    // Parsed on the next read.
    answers.parseFails = false;
    readLayersAgain('parse', view);
    await settled();
    expect(layersSaid.get('parse').get(82)).toMatchObject({ stack: 9, tldr: 'Second.' });
  });

  it('asks for at most 100 layers at once, overviews and descriptions', async () => {
    const view = stackOfRows(Array.from({ length: 150 }, (_, at) => row(at + 1, true)));
    answers.overviews = (layers) => layers.map(() => ({ kind: 'none' }));
    answers.lines = (layers) => layers.map((number) => `Layer ${number}.`);
    readLayers('many', view);
    await settled();
    expect(asked('layerOverviews')).toEqual([100, 50]);
    expect(layersSaid.get('many').size).toBe(150);
    readLines('many', view);
    await settled();
    expect(asked('layerLines')).toEqual([100, 50]);
    expect(layersSaid.get('many').get(150)).toMatchObject({ line: 'Layer 150.' });
  });
});

/** Layer #83's own overview, naming stack `stack`, as read from `source`. */
function ownNaming(
  stack: number | undefined,
  source: OverviewSource,
): { state: OverviewState; checked: CheckedOverview; standing: Standing } {
  const commit: OverviewCommit = {
    id: 'd'.repeat(40),
    source,
    repository: { owner: 'rozed-dev', name: 'e2e' },
    byline: null,
    entries: [],
    truncated: false,
    read: true,
  };
  const state: OverviewState = {
    id: 'own',
    ref: 'refs/lo/pr/83',
    watching: true,
    found: 'commit',
    overview: commit,
    newer: null,
    saved: false,
    problem: null,
    code: 'ready',
  };
  const header = { format: 1, pr: 83, stack, commit: COMMIT };
  const checked: CheckedOverview = {
    kind: 'checked',
    key: commit.id,
    commit,
    parsed: parseArtifact(
      `---\nformat: 1\npr: 83\n${stack === undefined ? '' : `stack: ${stack}\n`}commit: ${COMMIT}\n---\n\n## tl;dr\n\nIt.\n`,
    ),
    checked: { outcome: { kind: 'shown', header, code: [], figures: [] }, findings: [] },
    figures: new Map(),
    coming: [],
    code: { kind: 'none' },
  };
  return { state, checked, standing: standingOf(state, checked) };
}

/** View `id`'s own overview, which names `stack`, is read and checked. */
function names(id: string, stack: number | undefined): void {
  const own = ownNaming(stack, 'base');
  states.set(id, own.state);
  checkedOverviews.set(id, own.checked);
}

describe('the stack a layer’s own overview names', () => {
  it('is the one the repository’s own names; a fork’s names none, whatever it says', () => {
    expect(namedBy(ownNaming(9, 'base').standing)).toBe(9);
    expect(namedBy(ownNaming(9, 'fork').standing)).toBe(null);
    expect(namedBy(ownNaming(9, 'kept').standing)).toBe(null);
  });
});

const lone = (more: object = {}): StackView => ({
  kind: 'none',
  lone: {
    root: 'main',
    start: 'a'.repeat(40),
    layers: null,
    row: row(83, true),
    notes: [{ kind: 'lost', merged: true }],
    ...more,
  },
});

describe('Layers with no layer to list', () => {
  it('asks to sign in, waits for the stack, or says why', () => {
    expect(unlistedIn(STACK, false)).toBeUndefined();
    expect(unlistedIn(lone(), false)).toBeUndefined();
    // A tab that acts as nobody reads no stack, whatever it's told meanwhile.
    expect(unlistedIn({ kind: 'unknown', layers: null }, true)).toEqual({ kind: 'signIn' });
    expect(unlistedIn(STACK, true)).toBeUndefined();
    // As many rows as GitHub said there are layers, else as few as a stack has.
    expect(unlistedIn({ kind: 'unknown', layers: 3 }, false)).toEqual({
      kind: 'reading',
      layers: 3,
    });
    expect(unlistedIn(undefined, false)).toEqual({ kind: 'reading', layers: 2 });
    expect(unlistedIn({ kind: 'none', lone: null }, false)).toEqual({ kind: 'reading', layers: 2 });
    const failed = { kind: 'mergedFailed' as const, text: 'Couldn’t check merged pull requests' };
    expect(unlistedIn(lone({ row: null, notes: [failed] }), false)).toEqual({
      kind: 'failed',
      title: failed.text,
    });
    expect(unlistedIn(lone({ row: null }), false)).toEqual({ kind: 'lost', merged: true });
    const limited = { kind: 'limited' as const, searched: 300 };
    expect(unlistedIn(lone({ row: null, notes: [limited] }), false)).toEqual({
      kind: 'lost',
      merged: false,
    });
  });
});

describe('a layer whose others can’t be found', () => {
  it('is all Layers lists, and where the stack’s changes start', () => {
    expect(rowsOf(lone()).map((each) => each.number)).toEqual([83]);
    expect(startOf(lone())).toBe('a'.repeat(40));
    expect(rowsOf({ kind: 'none', lone: null })).toEqual([]);
    expect(startOf({ kind: 'unknown', layers: 2 })).toBeUndefined();
  });

  it('is part of a stack, of no count', () => {
    expect(noticeText(lone())).toBe('Part of a stack');
    expect(noticeText(STACK)).toBe('Part of a 3-layer stack');
    expect(noticeText({ kind: 'none', lone: null })).toBeUndefined();
    expect(noticeText({ kind: 'unknown', layers: 4 })).toBeUndefined();
  });

  it('has its stack looked for once its overview names one it isn’t found in', () => {
    const looked: string[] = [];
    const stop = setStackParts({
      viewOf: () => undefined,
      onViews: () => () => undefined,
      ask: () => undefined,
      look: (id, again) => looked.push(again ? `${id} again` : id),
      showLayer: () => undefined,
      showAt: () => undefined,
    });
    const own = ownNaming(9, 'base');
    followStackOf('own', { kind: 'none', lone: null });
    expect(looked).toEqual([]);
    states.set('own', own.state);
    checkedOverviews.set('own', own.checked);
    followStackOf('own', { kind: 'unknown', layers: null });
    followStackOf('own', STACK);
    followStackOf('own', lone());
    expect(looked).toEqual([]);
    followStackOf('own', { kind: 'none', lone: null });
    expect(looked).toEqual(['own']);
    // That Lo couldn't read all around it says nothing of what GitHub keeps of it.
    followStackOf('own', lone({ notes: [{ kind: 'busy', text: 'Some may not be shown' }] }));
    expect(looked).toEqual(['own', 'own']);
    stop();
  });

  it('is checked for a stack overview until the stack is known, and what it has', () => {
    expect(checkingStack('new', undefined)).toBe(true);
    expect(checkingStack('new', { kind: 'unknown', layers: null })).toBe(true);
    expect(checkingStack('new', { kind: 'none', lone: null })).toBe(false);
    // The stack its overview names is being read.
    const own = ownNaming(9, 'base');
    states.set('reads', own.state);
    checkedOverviews.set('reads', own.checked);
    followStackOf('reads', STACK);
    expect(checkingStack('reads', STACK)).toBe(true);
    // Until GitHub has said what its ref holds, or couldn't be asked.
    const unread = { ...own.state, found: 'unknown' as const, overview: null };
    stackStates.set('reads', unread);
    expect(checkingStack('reads', STACK)).toBe(true);
    const problem = { kind: 'failed' as const, message: 'No answer', retryAt: 1 };
    stackStates.set('reads', { ...unread, problem });
    expect(checkingStack('reads', STACK)).toBe(false);
    stackStates.set('reads', { ...unread, found: 'none' });
    expect(checkingStack('reads', STACK)).toBe(false);
    // One whose layers' overviews name no stack has none.
    expect(stackless.get('reads')).toBe(false);
    states.set('none', { ...own.state, found: 'none', overview: null });
    followStackOf('none', { kind: 'unknown', layers: null });
    expect(stackless.get('none')).toBe(false);
    followStackOf('none', { kind: 'none', lone: null });
    expect(stackless.get('none')).toBe(true);
  });
});
