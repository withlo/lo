// @vitest-environment jsdom
// Moving through a drawn overview by its blocks, and what following one does, without a layout:
// from the block that has focus, which is all the keys go by when one has.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { parseArtifact, type OverviewTree } from '@lo/artifact';
import { defineCommands, handlers, holdRegistry, Registry } from '@lo/ui/commands';
import { generationOf } from '@lo/ui/markdown';
import {
  OverviewDocument,
  blockNumber,
  blockStops,
  sectionsOf,
  type OverviewFolds,
  type OverviewTerms,
  type TermShown,
} from '@lo/ui/overview';

import { createRegistry } from '../../../window/commands/registry.ts';
import { blockId } from './blocks.ts';
import {
  blockAt,
  followName,
  followOf,
  focusedBlock,
  looseControl,
  nextBlock,
  nextLink,
  reveals,
  scroll,
  stepName,
  takeReveal,
  targetOf,
  type DrawnOverview,
  type Scroll,
} from './follow.ts';
import { termKeyTarget } from './termMenu.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** An overview with a block of each kind the keys stop at. */
const EXAMPLE = [
  `---\nformat: 1\npr: 4797\ncommit: ${'a'.repeat(40)}\n---\n`,
  '## tl;dr\n',
  'Requests over a quota now wait for a token instead of failing.\n',
  '## How it works\n',
  "The limiter takes a token from the tenant's [bucket](term:bucket) before it forwards a request:\n",
  ':::code src/limiter.ts#L46-L61',
  ':::\n',
  ':::walkthrough One request, start to finish',
  ':::step src/limiter.ts#L16-L24',
  "The limiter finds the tenant's bucket.",
  ':::',
  ':::step src/limiter.ts#L47-L60',
  'With no token free, the request waits.',
  ':::',
  ':::\n',
  '## Where to look\n',
  ':::tabs',
  ':::tab Before',
  'A burst over the quota failed at once.',
  ':::',
  ':::tab After',
  'A burst over the quota waits.',
  ':::',
  ':::\n',
  ':::fold Why not a queue per request',
  'A queue per request would keep a timer for each one.',
  ':::\n',
  'The new test in [limiter.test.ts](code:src/limiter.test.ts) passes, as does [the rest](#how-it-works).\n',
  '## Glossary\n',
  '- **Bucket**: the tokens a tenant has to spend.',
  '',
].join('\n');

let root: Root | undefined;
let host: HTMLElement | undefined;
let release: (() => void) | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  release?.();
  root = undefined;
  host = undefined;
  release = undefined;
});

/** The command a section's chevron runs, which draws the chevron. */
const folding = defineCommands('overview', {
  foldSection: {
    label: 'Collapse section',
    group: 'View',
    keys: ['z a'],
    targets: ['block', 'none'],
  },
});

/** Folds for the example overview, with the sections whose headings are `names` collapsed. */
function foldsOf(...names: string[]): (tree: OverviewTree) => OverviewFolds {
  release = holdRegistry(
    new Registry({ system: 'mac', commands: handlers(folding, { foldSection: { run() {} } }) }),
  );
  return (tree) => ({
    collapsed: new Set(
      sectionsOf(tree.blocks)
        .filter((section) => names.includes(section.name))
        .map((section) => section.heading),
    ),
    fold: (heading) => ({
      command: 'overview.foldSection',
      target: { kind: 'block', block: blockId(generationOf(tree), heading) },
    }),
    expand: () => undefined,
    opened: new Map(),
  });
}

/**
 * The example overview, drawn, as the keys find it, with its sections folding as `folds` says, and
 * its terms shown as `terms` says.
 */
function drawn(
  folds?: (tree: OverviewTree) => OverviewFolds,
  terms?: OverviewTerms,
): {
  overview: DrawnOverview;
  stops: HTMLElement[];
  tree: OverviewTree;
} {
  const { tree } = parseArtifact(EXAMPLE);
  const page = document.createElement('div');
  page.className = 'lo-app';
  document.body.append(page);
  host = page;
  const made = createRoot(page);
  root = made;
  act(() => made.render(<OverviewDocument tree={tree} folds={folds?.(tree)} terms={terms} />));
  const scroller = page.querySelector<HTMLElement>('.lo-ov')!;
  const overview: DrawnOverview = {
    tab: 'tab',
    tree,
    generation: generationOf(tree),
    root: page,
    scroller: () => scroller,
  };
  const stops = blockStops(page.querySelector('.lo-ov__article')!);
  return { overview, stops, tree };
}

/** An earlier definition of a term, `key`, with nothing in it but who it's by. */
const earlierOne = (key: string) => ({
  key,
  blocks: [],
  byline: { by: { login: 'octocat' }, written: 'agent' as const, when: '1 d ago' },
});

const kindOf = (tree: OverviewTree, block: HTMLElement | string) =>
  typeof block === 'string' ? block : tree.blocks[blockNumber(block)!]?.kind;

/** The last of the example's prose, which links to code and to a section, before its glossary. */
const lastProse = (tree: OverviewTree, stops: readonly HTMLElement[]) =>
  stops.findLast((stop) => kindOf(tree, stop) === 'paragraph')!;

describe('the block keys', () => {
  it('go from the block with focus to the next and previous, and say so at the ends', () => {
    const { overview, stops, tree } = drawn();
    stops[0]!.focus();
    expect(focusedBlock(overview)).toBe(stops[0]);
    expect(kindOf(tree, nextBlock(overview, 1))).toBe('excerpt');
    expect(nextBlock(overview, -1)).toBe('First block');
    // The glossary is the last: its terms' rows are stops for Tab.
    stops.at(-1)!.focus();
    expect(kindOf(tree, stops.at(-1)!)).toBe('glossary');
    expect(nextBlock(overview, 1)).toBe('Last block');
    expect(kindOf(tree, nextBlock(overview, -1))).toBe('paragraph');
  });

  it('do nothing and say nothing while the overview draws unseen, under its placeholder', () => {
    const { overview } = drawn();
    overview.root.querySelector<HTMLElement>('.lo-ov__article')!.style.visibility = 'hidden';
    expect(nextBlock(overview, 1)).toBe('');
  });

  it('name a block by the tree it’s in, so one from another tree finds none', () => {
    const { overview, stops } = drawn();
    const target = targetOf(overview, stops[2]!);
    expect(target).toEqual({
      kind: 'block',
      block: blockId(overview.generation, blockNumber(stops[2]!)!),
    });
    expect(blockAt(overview, target!)).toBe(stops[2]);
    const older = { ...overview, generation: overview.generation + 1 };
    expect(blockAt(older, target!)).toBeUndefined();
  });
});

describe('a control outside the blocks', () => {
  it('is one with focus, such as a section in the outline, and none in a block', () => {
    const { overview, stops, tree } = drawn();
    const section = overview.root.querySelector<HTMLElement>('.lo-toc__item')!;
    section.focus();
    expect(looseControl(overview)).toBe(section);
    lastProse(tree, stops).querySelector<HTMLElement>('[role="link"]')!.focus();
    expect(looseControl(overview)).toBeUndefined();
    stops[0]!.focus();
    expect(looseControl(overview)).toBeUndefined();
  });

  it('is the view’s own with no overview drawn, such as its Retry now', () => {
    const view = document.createElement('div');
    view.dataset.loScope = 'overview';
    const retry = document.createElement('button');
    retry.textContent = 'Retry now';
    view.append(retry);
    const elsewhere = document.createElement('button');
    document.body.append(view, elsewhere);
    try {
      retry.focus();
      expect(looseControl(undefined)).toBe(retry);
      elsewhere.focus();
      expect(looseControl(undefined)).toBeUndefined();
    } finally {
      view.remove();
      elsewhere.remove();
    }
  });
});

describe('Tab', () => {
  it('goes round the links in the block with focus and back to the block, never leaving it', () => {
    const { overview, stops, tree } = drawn();
    const last = lastProse(tree, stops);
    last.focus();
    const first = nextLink(overview, 1);
    if (typeof first === 'string') throw new Error(first);
    expect(first.textContent).toBe('limiter.test.ts');
    first.focus();
    const second = nextLink(overview, 1);
    if (typeof second === 'string') throw new Error(second);
    expect(second.textContent).toBe('the rest');
    second.focus();
    expect(nextLink(overview, 1)).toBe(last);
    expect(nextLink(overview, -1)).toBe(first);
    last.focus();
    expect(nextLink(overview, -1)).toBe(second);
  });

  it('goes from a glossary to its terms’ rows, and back', () => {
    const { overview, stops } = drawn();
    const glossary = stops.at(-1)!;
    glossary.focus();
    const term = nextLink(overview, 1);
    if (typeof term === 'string') throw new Error(term);
    expect(term.textContent).toBe('Bucket');
    expect(term.classList.contains('lo-term-row__term')).toBe(true);
    term.focus();
    // It opens nothing.
    expect(followOf(overview, glossary)).toBe('Nothing to open on a term');
    expect(followName(overview, glossary)).toBeUndefined();
    expect(nextLink(overview, 1)).toBe(glossary);
  });

  it('presses a row’s term that expands, named by what it does there now', () => {
    let open = false;
    const expanding = defineCommands('terms', {
      expand: { label: 'Expand term', group: 'Review', keys: ['enter'], targets: ['term'] },
    });
    release = holdRegistry(
      createRegistry(
        handlers(expanding, {
          expand: {
            run: () => {
              open = !open;
            },
            labelled: () => (open ? 'Collapse term' : undefined),
          },
        }),
        'mac',
      ),
    );
    const bucket: TermShown = {
      source: 'store',
      name: 'Bucket',
      blocks: [],
      marks: {},
      details: { aliases: [], suggestions: [], earlier: [], capped: false },
    };
    const { overview, stops } = drawn(undefined, {
      of: (key) => (key === 'bucket' ? bucket : undefined),
      expanded: () => open,
      commands: { expand: 'terms.expand', history: 'terms.history' },
    });
    const glossary = stops.at(-1)!;
    const term = glossary.querySelector<HTMLElement>('.lo-term-row__term')!;
    term.focus();
    expect(followName(overview, glossary)).toBe('Expand term');
    const found = followOf(overview, glossary);
    expect(found).toEqual({ kind: 'activate', element: term });
    act(() => term.click());
    expect(open).toBe(true);
    expect(followName(overview, glossary)).toBe('Collapse term');
  });

  it('is a row’s anywhere in it, but on the row for its keys only from its term', () => {
    const bucket: TermShown = {
      source: 'store',
      name: 'Bucket',
      blocks: [],
      marks: {},
      details: {
        aliases: [],
        suggestions: [],
        earlier: ['6', '5', '4', '3', '2', '1'].map(earlierOne),
        capped: false,
      },
    };
    const { overview, stops } = drawn(undefined, {
      of: (key) => (key === 'bucket' ? bucket : undefined),
      expanded: () => true,
      commands: { expand: 'terms.expand', history: 'terms.history' },
    });
    const glossary = stops.at(-1)!;
    const term = glossary.querySelector<HTMLElement>('.lo-term-row__term')!;
    const more = [...glossary.querySelectorAll('button')].find((button) =>
      button.textContent.startsWith('Show 1 more'),
    )!;
    const onTerm = termKeyTarget(overview, term)!;
    expect(onTerm).toMatchObject({ term: 'bucket', row: true, onTerm: true });
    // In what the row holds, `⏎` presses the control, as following the block does (`isOn`), while
    // the menu key and the palette offer the row's commands, as a right-click there does.
    const inRow = termKeyTarget(overview, more)!;
    expect(inRow).toMatchObject({ kind: 'term', term: 'bucket', row: true });
    expect(inRow).not.toHaveProperty('onTerm');
  });

  it('says so in a block with nothing in it to go to', () => {
    const { overview, stops, tree } = drawn();
    const code = stops.find((stop) => kindOf(tree, stop) === 'excerpt')!;
    code.focus();
    expect(nextLink(overview, 1)).toBe('No links in this block');
  });

  it('goes from the overview itself through the outline to the first block, and back', () => {
    const { overview, stops } = drawn();
    const sections = [...overview.root.querySelectorAll<HTMLElement>('.lo-toc__item')];
    expect(sections.length).toBeGreaterThan(1);
    overview.scroller()!.tabIndex = -1;
    overview.scroller()!.focus();
    expect(nextLink(overview, 1)).toBe(sections[0]);
    expect(nextLink(overview, -1)).toBe(sections.at(-1));
    sections.at(-1)!.focus();
    expect(nextLink(overview, 1)).toBe(stops[0]);
    sections[1]!.focus();
    expect(nextLink(overview, -1)).toBe(sections[0]);
    sections[0]!.focus();
    expect(nextLink(overview, -1)).toBe('First link');
  });
});

describe('following a block', () => {
  it('goes to a code block’s code, or the first code prose links to', () => {
    const { overview, stops, tree } = drawn();
    const code = stops.find((stop) => kindOf(tree, stop) === 'excerpt')!;
    expect(followOf(overview, code)).toEqual({
      kind: 'code',
      block: code,
      code: { path: 'src/limiter.ts', lines: { start: 46, end: 61 } },
    });
    const last = lastProse(tree, stops);
    expect(followOf(overview, last)).toMatchObject({
      kind: 'code',
      code: { path: 'src/limiter.test.ts' },
    });
  });

  it('follows the link in it that has focus, and opens or closes a fold', () => {
    const { overview, stops, tree } = drawn();
    const last = lastProse(tree, stops);
    const link = nextLink(overview, 1);
    last.focus();
    const rest = [...last.querySelectorAll<HTMLElement>('[role="link"]')].at(-1)!;
    rest.focus();
    expect(link).not.toBe(rest);
    expect(followOf(overview, last)).toEqual({ kind: 'activate', element: rest });
    const fold = stops.find((stop) => kindOf(tree, stop) === 'details')!;
    expect(followOf(overview, fold)).toEqual({
      kind: 'activate',
      element: fold.querySelector('summary'),
    });
  });

  it('is named by what it does: Go to code, which is its label, Open link, or a fold’s own', () => {
    const { overview, stops, tree } = drawn();
    const code = stops.find((stop) => kindOf(tree, stop) === 'excerpt')!;
    expect(followName(overview, code)).toBeUndefined();
    // Prose whose first link is to code goes there; one with focus on a link opens it.
    const last = lastProse(tree, stops);
    expect(followName(overview, last)).toBeUndefined();
    last.focus();
    [...last.querySelectorAll<HTMLElement>('[role="link"]')].at(-1)!.focus();
    expect(followName(overview, last)).toBe('Open link');
    // Prose that links only to a term opens it.
    const term = stops.find((stop) => kindOf(tree, stop) === 'paragraph')!;
    expect(followName(overview, term)).toBe('Open link');
    const fold = stops.find((stop) => kindOf(tree, stop) === 'details');
    if (!(fold instanceof HTMLDetailsElement)) throw new Error('No fold');
    expect(followName(overview, fold)).toBe('Expand');
    fold.open = true;
    expect(followName(overview, fold)).toBe('Collapse');
    // Nothing to follow: no name, and its label says it can't.
    const tabs = stops.find((stop) => kindOf(tree, stop) === 'tabs')!;
    expect(followName(overview, tabs)).toBeUndefined();
  });

  it('names a control that opens and closes what it’s beside by what it would do: the Ignored group', () => {
    const ignored: OverviewTerms = {
      of: (key) =>
        key === 'bucket'
          ? { source: 'overview', name: 'Bucket', blocks: [], marks: {}, ignored: true }
          : undefined,
    };
    const { overview, stops } = drawn(undefined, ignored);
    const glossary = stops.at(-1)!;
    const fold = glossary.querySelector<HTMLElement>('[data-lo-ignored-fold]')!;
    glossary.focus();
    fold.focus();
    expect(followOf(overview, glossary)).toEqual({ kind: 'activate', element: fold });
    expect(followName(overview, glossary)).toBe('Expand');
    act(() => fold.click());
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(followName(overview, glossary)).toBe('Collapse');
  });

  it('names → by what it steps: Next tab on tabs, and a walkthrough’s own label', () => {
    const { stops, tree } = drawn();
    expect(stepName(stops.find((stop) => kindOf(tree, stop) === 'tabs')!)).toBe('Next tab');
    expect(stepName(stops.find((stop) => kindOf(tree, stop) === 'walkthrough')!)).toBeUndefined();
    expect(stepName(stops.find((stop) => kindOf(tree, stop) === 'excerpt')!)).toBeUndefined();
  });

  it('says so for tabs, which point at no code and have nothing to follow', () => {
    const { overview, stops, tree } = drawn();
    const tabs = stops.find((stop) => kindOf(tree, stop) === 'tabs')!;
    expect(followOf(overview, tabs)).toBe('No code or link in this block');
  });
});

/** The heading of the example's section called `name`, as drawn. */
function headOf(overview: DrawnOverview, name: string): HTMLElement {
  const section = sectionsOf(overview.tree.blocks).find((each) => each.name === name)!;
  return overview.root.querySelector<HTMLElement>(`[data-lo-section="${section.heading}"]`)!;
}

describe('a section’s heading', () => {
  it('collapsed, is the block the keys stop at for its section, which ⏎ expands', () => {
    const { overview, stops, tree } = drawn(foldsOf('Where to look'));
    const head = headOf(overview, 'Where to look');
    expect(stops).toContain(head);
    const before = stops[stops.indexOf(head) - 1]!;
    before.focus();
    expect(nextBlock(overview, 1)).toBe(head);
    head.querySelector<HTMLElement>('h2')!.focus();
    expect(focusedBlock(overview)).toBe(head);
    // What's under it isn't there: the glossary after it is next.
    expect(kindOf(tree, nextBlock(overview, 1))).toBe('glossary');
    expect(nextBlock(overview, -1)).toBe(before);
    expect(followOf(overview, head)).toEqual({ kind: 'section', block: head });
    expect(followName(overview, head)).toBe('Expand');
  });

  it('open, is where ]b and [b go on from, to the blocks after and before it', () => {
    const { overview, tree } = drawn(foldsOf());
    const head = headOf(overview, 'Where to look');
    expect(head.hasAttribute('data-lo-block')).toBe(false);
    head.querySelector<HTMLElement>('h2')!.focus();
    expect(focusedBlock(overview)).toBeUndefined();
    expect(kindOf(tree, nextBlock(overview, 1))).toBe('tabs');
    expect(kindOf(tree, nextBlock(overview, -1))).toBe('walkthrough');
    // Tab, from its chevron, goes on to the block after it too.
    head.querySelector<HTMLElement>('button')!.focus();
    const next = nextLink(overview, 1);
    expect(next instanceof HTMLElement && kindOf(tree, next)).toBe('tabs');
  });

  it('kept as a block while collapsed, has focus on its words as history comes back to it open', () => {
    const { overview } = drawn(foldsOf());
    const head = headOf(overview, 'Where to look');
    const heading = sectionsOf(overview.tree.blocks).find((each) => each.name === 'Where to look');
    reveals.set(overview.tab, { block: heading!.heading, count: 1 });
    expect(takeReveal(overview)).toBe(true);
    expect(document.activeElement).toBe(head.querySelector('h2'));
    expect(reveals.get(overview.tab)).toBeUndefined();
  });

  it('has a chevron Tab doesn’t stop at on the way from the overview to the first block', () => {
    const { overview, stops } = drawn(foldsOf());
    // How it works's, Where to look's and the Glossary's: none on the tl;dr.
    expect(overview.root.querySelectorAll('.lo-section-head__chevron button').length).toBe(3);
    overview.scroller()!.tabIndex = -1;
    overview.scroller()!.focus();
    const sections = [...overview.root.querySelectorAll<HTMLElement>('.lo-toc__item')];
    expect(nextLink(overview, 1)).toBe(sections[0]);
    sections.at(-1)!.focus();
    expect(nextLink(overview, 1)).toBe(stops[0]);
  });
});

/** An overview whose scroller is `height` px tall over 5,000 px of article, scrolled to `at`. */
function scrolledTo(at: number, height = 600): { overview: DrawnOverview; scroller: HTMLElement } {
  const { overview } = drawn();
  const scroller = document.createElement('div');
  Object.defineProperty(scroller, 'clientHeight', { value: height });
  Object.defineProperty(scroller, 'scrollHeight', { value: 5_000 });
  // jsdom has no layout, so the position is a plain number the keys move.
  let top = at;
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => top,
    set: (value: number) => {
      top = value;
    },
  });
  return { overview: { ...overview, scroller: () => scroller }, scroller };
}

/** Where scrolling `how` from `at` leaves the overview. */
function after(how: Scroll, at: number): number {
  const { overview, scroller } = scrolledTo(at);
  scroll(overview, how);
  return scroller.scrollTop;
}

describe('scrolling', () => {
  it('goes a line at a time with the arrows, j and k', () => {
    expect(after('down', 1_000)).toBe(1_040);
    expect(after('up', 1_000)).toBe(960);
  });

  it('goes a screen, less a line of the last, with the page keys', () => {
    expect(after('pageDown', 1_000)).toBe(1_560);
    expect(after('pageUp', 1_000)).toBe(440);
  });

  it('goes to the top and to the end', () => {
    expect(after('top', 1_000)).toBe(0);
    expect(after('bottom', 1_000)).toBe(5_000);
  });

  it('goes a line, at least, for a page of a window as short as a line', () => {
    const { overview, scroller } = scrolledTo(1_000, 20);
    scroll(overview, 'pageDown');
    expect(scroller.scrollTop).toBe(1_040);
  });

  it('does nothing before the overview has drawn its scroller', () => {
    const { overview } = drawn();
    expect(() => scroll({ ...overview, scroller: () => null }, 'pageUp')).not.toThrow();
  });
});
