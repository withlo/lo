import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { buildCss, hasRule } from '../scripts/stylesheet.ts';
import {
  dragOffset,
  dragPlace,
  foldTabs,
  labelOf,
  slideOf,
  TabBar,
  tabsThatFit,
  visitorOf,
  type Tab,
} from './TabBar.tsx';

const tabs: Tab[] = [
  {
    kind: 'pull',
    id: 'a',
    repo: 'atlas-api',
    number: 4821,
    title: 'Rate limit GraphQL queries by cost',
    state: 'open',
    stack: 4,
  },
  {
    kind: 'pull',
    id: 'b',
    repo: 'atlas-web',
    number: 2290,
    title: 'Move billing settings to the new layout',
    state: 'draft',
  },
  {
    kind: 'pull',
    id: 'c',
    repo: 'atlas-web',
    number: 2291,
    title: 'Fix the footer',
    state: 'merged',
  },
  {
    kind: 'pull',
    id: 'd',
    repo: 'atlas-web',
    number: 2292,
    title: 'Drop the old API',
    state: 'closed',
  },
  { kind: 'settings', id: 'e' },
];

/** The markup of each tab, in order. */
function tabsIn(markup: string): string[] {
  return markup.split('role="tab"').slice(1);
}

describe('TabBar', () => {
  it('draws an empty strip with only the button that opens a pull request', () => {
    const markup = renderToStaticMarkup(<TabBar tabs={[]} />);
    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('aria-label="Tabs"');
    expect(markup).not.toContain('role="tab"');
    expect(markup).toContain('aria-label="Open pull request…"');
    // Inert until there's a way to open one.
    expect(markup).toContain('aria-disabled="true"');
  });

  it('draws a tab per pull request, with the selected one marked', () => {
    const markup = renderToStaticMarkup(<TabBar tabs={tabs} selected="a" onNew={() => {}} />);
    expect(markup.match(/role="tab"/g)).toHaveLength(5);
    expect(markup.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(markup).toContain('#4821');
    // Its marks are named, to a screen reader as in their tooltips.
    expect(markup).toContain('role="img" aria-label="Stack · 4 layers"');
    expect(markup).toContain('role="img" aria-label="Open"');
    expect(markup).not.toContain('aria-disabled="');
    // Each carries its id, for a right-click on it.
    expect(tabsIn(markup).map((each) => /data-tab="([^"]*)"/.exec(each)?.[1])).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
    // And its place among them, for a screen reader.
    expect(tabsIn(markup).map((each) => /aria-posinset="(\d+)"/.exec(each)?.[1])).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
    expect(markup.match(/aria-setsize="5"/g)).toHaveLength(5);
  });

  it('shows a pull request by its repository and number until its title and state arrive', () => {
    const markup = renderToStaticMarkup(
      <TabBar tabs={[{ kind: 'pull', id: 'a', repo: 'fd', number: 2212 }]} selected="a" />,
    );
    expect(markup).toMatch(/>fd <\/span><span[^>]*>#2212<\/span>/);
    expect(markup).not.toContain('role="img"');
    expect(markup).toContain('aria-label="Close tab"');
    // Not opening: nothing says it's busy.
    expect(markup).not.toContain('aria-busy="');
    expect(markup).not.toContain('spinner');
  });

  it('shows a spinner and a placeholder on a tab still opening, until its title arrives', () => {
    const opening = renderToStaticMarkup(
      <TabBar tabs={[{ kind: 'pull', id: 'a', repo: 'fd', number: 2212, loading: true }]} />,
    );
    expect(opening).toContain('aria-busy="true"');
    expect(opening).toContain('spinner');
    expect(opening).toContain('skeleton');
    expect(opening).toMatch(/>fd <\/span><span[^>]*>#2212<\/span>/);
    const arrived = renderToStaticMarkup(
      <TabBar
        tabs={[{ kind: 'pull', id: 'a', repo: 'fd', number: 2212, loading: true, title: 'Done' }]}
      />,
    );
    expect(arrived).not.toContain('aria-busy="');
    expect(arrived).not.toContain('skeleton');
    expect(arrived).toContain('Done</span>');
  });

  it('shows a spinner in place of the state or the icon on a tab being read again', () => {
    const markup = renderToStaticMarkup(
      <TabBar
        tabs={[
          { kind: 'pull', id: 'a', repo: 'fd', number: 2212, title: 'Done', state: 'open' },
          { kind: 'queue', id: 'b', repo: 'fd', branch: 'main' },
        ]}
      />,
    );
    expect(markup).not.toContain('aria-busy="');
    expect(markup).not.toContain('spinner');
    const refreshing = renderToStaticMarkup(
      <TabBar
        tabs={[
          {
            kind: 'pull',
            id: 'a',
            repo: 'fd',
            number: 2212,
            title: 'Done',
            state: 'open',
            refreshing: true,
          },
          { kind: 'queue', id: 'b', repo: 'fd', branch: 'main', refreshing: true },
        ]}
      />,
    );
    const [pull = '', queue = ''] = tabsIn(refreshing);
    for (const each of [pull, queue]) {
      expect(each).toContain('aria-busy="true"');
      expect(each).toContain('spinner');
    }
    // Its title stays, with no placeholder: only the state's ball gives way.
    expect(pull).toContain('Done</span>');
    expect(pull).not.toContain('skeleton');
    expect(pull).not.toContain('aria-label="Open"');
    expect(queue).not.toContain('text-queue');
  });

  it("keeps a narrow tab's repository, cut short, and gives a long one half the tab at most", () => {
    const markup = renderToStaticMarkup(
      <TabBar
        tabs={[{ kind: 'pull', id: 'a', repo: 'r'.repeat(100), number: 123456, title: 'T' }]}
      />,
    );
    const repository = /class="([^"]*)">r{100} <\/span>/.exec(markup)?.[1] ?? '';
    expect(repository.split(' ')).toEqual(
      expect.arrayContaining(['min-w-cut', 'max-w-1/2', 'truncate', 'shrink']),
    );
    expect(markup).toMatch(/class="[^"]*flex-none[^"]*">#123456<\/span>/);
  });

  it("lays its close button over the tab's end, fading the title under it, and shows another tab's only under the pointer", () => {
    const [selected, other] = tabsIn(renderToStaticMarkup(<TabBar tabs={tabs} selected="a" />));
    // The button takes no room from the title, so a tab reads the same on screen or not.
    expect(selected).toMatch(/class="absolute [^"]* flex"><button[^>]*aria-label="Close tab"/);
    expect(other).toMatch(
      /class="absolute [^"]* hidden group-hover:flex"><button[^>]*aria-label="Close tab"/,
    );
    // Only the title fades, and it keeps room for a few words at the tab's end, so nothing before
    // it ever sits under the button.
    expect(selected).not.toMatch(/tab-fade[^"]*" data-tab-label/);
    expect(selected).toMatch(
      /class="flex-1 tab-fade min-w-64 truncate font-medium"[^>]*>Rate limit GraphQL/,
    );
    expect(other).toMatch(
      /class="flex-1 group-hover:tab-fade min-w-64 truncate "[^>]*>Move billing/,
    );
  });

  it('has its mark first, then what it gives up for its title’s sake as it narrows', () => {
    const [stated] = tabsIn(renderToStaticMarkup(<TabBar tabs={tabs} selected="a" />));
    const [opening] = tabsIn(
      renderToStaticMarkup(
        <TabBar tabs={[{ kind: 'pull', id: 'a', repo: 'fd', number: 2212, loading: true }]} />,
      ),
    );
    // The row measures what fits and names what it gave up, which its stylesheet hides.
    expect(stated).toMatch(/class="give-up [^"]*" data-tab-label/);
    const parts = /aria-label="Open"|data-gives="\w+"|Rate limit/g;
    expect(stated?.match(parts)).toEqual([
      'aria-label="Open"',
      'data-gives="repo"',
      'data-gives="number"',
      'data-gives="stack"',
      'Rate limit',
    ]);
    // With no title to name it by, it keeps its number.
    expect(opening?.match(/\bspinner\b|data-gives="\w+"|\bskeleton\b/g)).toEqual([
      'spinner',
      'data-gives="repo"',
      'skeleton',
    ]);
  });

  it('joins the page below it only on screen', () => {
    const [selected, other] = tabsIn(renderToStaticMarkup(<TabBar tabs={tabs} selected="a" />));
    // Hovered, a tab not on screen takes the hover tint, not the current tab's ground.
    expect(selected).toContain('tab-flares bg-bg-chrome');
    expect(other).toContain('tab-hover');
    expect(other).not.toContain('bg-bg-chrome');
  });

  it('names Recent pull requests and Settings, and gives Recent no close button', () => {
    const markup = renderToStaticMarkup(
      <TabBar
        tabs={[
          { kind: 'recent', id: 'recent' },
          { kind: 'settings', id: 's' },
        ]}
        selected="recent"
      />,
    );
    const [recent, settings] = tabsIn(markup);
    expect(recent).toContain('Recent pull requests');
    expect(recent).not.toContain('Close tab');
    expect(settings).toContain('Settings');
    expect(settings).toContain('aria-label="Close tab"');
  });

  it('names a merge queue by its repository and branch, the branch without bidi controls', () => {
    const markup = renderToStaticMarkup(
      <TabBar
        tabs={[{ kind: 'queue', id: 'q', repo: 'atlas-api', branch: 'main\u202E' }]}
        selected="q"
      />,
    );
    const [queue] = tabsIn(markup);
    expect(queue).toContain('atlas-api');
    expect(queue).toContain('Merge queue · main<');
    expect(queue).toContain('aria-label="Close tab"');
  });

  it('types ahead to a merge queue in the menu of tabs that don’t fit by its words, without bidi controls', () => {
    expect(labelOf({ kind: 'queue', id: 'q', repo: 'atlas-api', branch: 'rel\u202Eease' })).toBe(
      'atlas-api Merge queue · release',
    );
  });
});

/** The ids of `list`, in order. */
function ids(list: readonly { id: string }[]): string[] {
  return list.map(({ id }) => id);
}

/** Ten tabs, `t1` to `t10`. */
function tenTabs(): { id: string }[] {
  return Array.from({ length: 10 }, (_, index) => ({ id: `t${index + 1}` }));
}

describe('tabs that don’t fit', () => {
  const ten = tenTabs();

  it('fold after the first that fit, in order', () => {
    const { shown, folded } = foldTabs(ten, 4);
    expect(ids(shown)).toEqual(['t1', 't2', 't3', 't4']);
    expect(ids(folded)).toEqual(['t5', 't6', 't7', 't8', 't9', 't10']);
    // With room for none, one shows.
    expect(ids(foldTabs(ten, 0).shown)).toEqual(['t1']);
  });

  it('has one from further along in the last place that fits, the others in order', () => {
    const { shown, folded } = foldTabs(ten, 4, 't9');
    expect(ids(shown)).toEqual(['t1', 't2', 't3', 't9']);
    expect(ids(folded)).toEqual(['t4', 't5', 't6', 't7', 't8', 't10']);
    // With room for one, it's the one.
    expect(ids(foldTabs(ten, 1, 't7').shown)).toEqual(['t7']);
    expect(ids(foldTabs(ten, 0, 't7').shown)).toEqual(['t7']);
    // One that fits by its place is shown there, and one that closed takes nobody's.
    expect(ids(foldTabs(ten, 4, 't4').shown)).toEqual(['t1', 't2', 't3', 't4']);
    expect(ids(foldTabs(ten, 4, 'gone').shown)).toEqual(['t1', 't2', 't3', 't4']);
  });

  it('never hold the one on screen, and change only as it would be one of them', () => {
    let visiting: string | undefined;
    const choose = (id: string) => {
      visiting = visitorOf(ten, 4, id, visiting);
      return ids(foldTabs(ten, 4, visiting).shown);
    };
    expect(choose('t2')).toEqual(['t1', 't2', 't3', 't4']);
    expect(choose('t9')).toEqual(['t1', 't2', 't3', 't9']);
    // Another of those shown leaves it there.
    expect(choose('t1')).toEqual(['t1', 't2', 't3', 't9']);
    expect(choose('t7')).toEqual(['t1', 't2', 't3', 't7']);
    // The one whose place that is takes it back.
    expect(choose('t4')).toEqual(['t1', 't2', 't3', 't4']);
  });

  it('don’t exist while every tab fits, or while the room isn’t known', () => {
    for (const room of [10, undefined]) {
      expect(ids(foldTabs(ten, room, 't9').shown)).toEqual(ids(ten));
      expect(foldTabs(ten, room, 't9').folded).toEqual([]);
    }
  });

  it('are counted against the strip’s room: all beside +, or as many as fit beside "N more" too', () => {
    const room = { width: 1010, tab: 120, gap: 2, plus: 28, more: 80 };
    // Eight at 122 px and + fit in 1,010 px.
    expect(tabsThatFit(room, 8)).toBe(8);
    // Nine don't, so seven fit beside both buttons.
    expect(tabsThatFit(room, 9)).toBe(7);
    expect(tabsThatFit(room, 40)).toBe(7);
    // However narrow the strip, the tab on screen shows.
    expect(tabsThatFit({ ...room, width: 100 }, 3)).toBe(1);
  });
});

describe('dragging a tab', () => {
  // Five tabs 100 px wide, 2 px apart.
  const slots = [0, 102, 204, 306, 408].map((left) => ({ left, width: 100 }));

  it('follows the pointer, but not past the first or the last tab shown', () => {
    expect(dragOffset(slots, 1, 30)).toBe(30);
    expect(dragOffset(slots, 1, -30)).toBe(-30);
    expect(dragOffset(slots, 1, -500)).toBe(-102);
    expect(dragOffset(slots, 1, 500)).toBe(306);
    expect(dragOffset(slots, 4, 1)).toBe(0);
  });

  it('lands after the tabs whose middle its own has passed', () => {
    expect(dragPlace(slots, 1, 0)).toBe(1);
    // Its middle, at 152, reaches the next tab's, at 254, once it's moved 102 px.
    expect(dragPlace(slots, 1, 101)).toBe(1);
    expect(dragPlace(slots, 1, 102)).toBe(2);
    expect(dragPlace(slots, 3, -205)).toBe(1);
    // As far as it goes either way, it passes them all.
    expect(dragPlace(slots, 1, 306)).toBe(4);
    expect(dragPlace(slots, 1, -102)).toBe(0);
    expect(dragPlace(slots, 3, -306)).toBe(0);
  });

  it('slides the tabs it passes aside, toward where it came from, by the room it leaves', () => {
    // Tab 1 dragged to land after three others: tabs 2 and 3 move back a place.
    expect([0, 2, 3, 4].map((index) => slideOf(index, 1, 3, 102))).toEqual([0, -102, -102, 0]);
    // Tab 3 dragged to land first: tabs 0 to 2 move on a place.
    expect([0, 1, 2, 4].map((index) => slideOf(index, 3, 0, 102))).toEqual([102, 102, 102, 0]);
    // Back where it was, nothing moves.
    expect([0, 1, 3, 4].map((index) => slideOf(index, 2, 2, 102))).toEqual([0, 0, 0, 0]);
  });
});

describe('TabBar styles', () => {
  it("only uses utilities that Lo's stylesheet has, so no spacing is silently dropped", async () => {
    const markup = renderToStaticMarkup(
      <TabBar tabs={[...tabs, { kind: 'recent', id: 'r' }]} selected="a" onNew={() => {}} />,
    );
    // And those a tab takes only while one is dragged.
    const dragging = ['tab-dragged', 'tab-slide', 'bg-bg-raised', 'text-fg'];
    const classes = [
      ...new Set([
        ...[...markup.matchAll(/class="([^"]*)"/g)].flatMap(([, value]) =>
          (value ?? '').split(/\s+/),
        ),
        ...dragging,
      ]),
    ]
      // The design system's own classes (lo-i, lo-num) and `group`, which marks a parent.
      .filter((name) => name !== '' && name !== 'group' && !name.startsWith('lo-'));
    expect(classes.length).toBeGreaterThan(30);
    const css = await buildCss(classes);
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
    // A tab under the pointer takes a third of the ghost hover, under the tab on screen's ground.
    expect(css).toMatch(
      /\.tab-hover:hover::before \{[^}]*color-mix\(in srgb, var\(--lo-hover\) 33%, transparent\)/,
    );
  });
});
