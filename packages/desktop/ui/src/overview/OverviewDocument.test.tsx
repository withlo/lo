// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';

import { act, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  definitionBlocks,
  parseArtifact,
  type Definition,
  type Excerpt,
  type Glossary as GlossaryBlock,
  type OverviewBlock,
  type OverviewTree,
} from '@lo/artifact';

import { buildCss, hasRule } from '../../scripts/stylesheet.ts';
import {
  commandsOf,
  defineCommands,
  holdRegistry,
  Registry,
  type Target,
} from '../commands/index.ts';
import { cleanUp, click, disallowed, focus, ids, press, render, rerender } from '../../test/dom.ts';
import { FakeResizeObserver, resize } from '../../test/figures.ts';
import { isMarkdownAttribute, MARKDOWN_ELEMENTS, sameGeneration } from '../markdown/index.ts';
import { askToOpen } from '../reveal.ts';
import {
  alphabetical,
  blockHints,
  closeCards,
  focusTargetOf,
  glossaryIn,
  HOVER_CLOSE_MS,
  HOVER_OPEN_MS,
  IgnoredGroup,
  isStop,
  linksIn,
  OverviewDocument,
  type OverviewTarget,
  type OverviewTerms,
  termNames,
  type TermMark,
  type TermMenu,
  type TermName,
  type TermShown,
} from './index.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  cleanUp();
  vi.useRealTimers();
});

// The base is named first: under jsdom, Vite rewrites `new URL('…', import.meta.url)` into an
// address on its dev server.
const here = import.meta.url;
const ARTIFACTS = new URL('../../../../../testing/fixtures/artifacts/', here);
const HOSTILE_MARKDOWN = new URL('../../../../../testing/fixtures/markdown/hostile/', here);

/** The tree of a fixture's `artifact.md`, as the parse makes it. */
function fixture(path: string): OverviewTree {
  return parseArtifact(readFileSync(new URL(`${path}/artifact.md`, ARTIFACTS))).tree;
}

const HEADER = '---\nformat: 1\npr: 1\ncommit: a08fba8e2a6dd7a5b35a34d1c1efd71a59252e87\n---\n\n';

/** A tab's Markdown, called `name`. */
const tabOf = (name: string, holds: string) => `:::tab ${name}\n${holds}\n:::\n`;

function overview(markdown: string): OverviewTree {
  const parsed = parseArtifact(`${HEADER}## tl;dr\n\nWhat it does.\n\n${markdown}`);
  expect(parsed.findings.filter((finding) => finding.code !== 'term-unused')).toEqual([]);
  return parsed.tree;
}

describe('OverviewDocument', () => {
  it('draws every kind of block an overview holds', () => {
    const page = render(<OverviewDocument tree={fixture('valid/example')} />);
    // The plain kinds draw as `@lo/markdown`'s do, each in the renderer's own tests.
    const kinds: Record<string, string> = {
      heading: 'h2',
      paragraph: 'p',
      details: 'details.lo-fold',
      excerpt: '.lo-block .lo-codeblock__head',
      figure: '.lo-block figure.lo-figure figcaption',
      walkthrough: '.lo-block .lo-walk .lo-walk__step',
      tabs: '.lo-block .lo-tabs [role="tablist"]',
      glossary: '.lo-glossary [data-lo-term-row] .lo-term-row__term',
    };
    expect(
      Object.entries(kinds).flatMap(([kind, selector]) =>
        page.querySelector(selector) ? [] : [kind],
      ),
    ).toEqual([]);
    expect(page.querySelector('.lo-codeblock__path')?.textContent).toBe('src/limiter.ts');
    expect(page.querySelector('.lo-codeblock__path b')?.textContent).toBe('limiter.ts');
    expect(page.querySelector('.lo-codeblock__lines')?.textContent).toBe(':46–61');
    expect(page.querySelector('.lo-walk__title')?.textContent).toBe('One request, start to finish');
    expect(page.querySelectorAll('.lo-walk__step')).toHaveLength(3);
    expect(page.querySelector('.lo-fold__kind')?.textContent).toBe('More detail');
  });

  it('lists the sections in the writer’s order, the first current, and moves to one chosen', () => {
    const page = render(<OverviewDocument tree={fixture('valid/example')} />);
    const items = [...page.querySelectorAll<HTMLButtonElement>('.lo-ov__toc .lo-toc__item')];
    expect(items.map((item) => item.textContent)).toEqual([
      'tl;dr',
      'How it works',
      'Where to look',
      'How it was checked',
      'Glossary',
    ]);
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
    click(items[2]!);
    expect(document.activeElement?.textContent).toBe('Where to look');
    expect(items[2]?.getAttribute('aria-current')).toBe('true');
  });

  it('leaves the outline out when asked, and sets the tl;dr as the lead', () => {
    const page = render(<OverviewDocument tree={fixture('valid/example')} outline={false} />);
    expect(page.querySelector('.lo-ov__toc')).toBeNull();
    expect(page.querySelector('.lo-ov')?.classList.contains('grid-cols-1')).toBe(true);
    expect(page.querySelector('.lo-lead')?.textContent).toBe(
      'Requests over a quota now wait for a token instead of failing.',
    );
    expect(page.querySelectorAll('.lo-lead')).toHaveLength(1);
  });

  it('puts the byline and a banner at the top of the article, before the sections', () => {
    const page = render(
      <OverviewDocument
        tree={fixture('valid/smallest')}
        byline={<div className="lo-ov-byline">byline</div>}
        banner={<div className="lo-ov-stale">banner</div>}
      />,
    );
    const article = page.querySelector('article.lo-ov__article.lo-prose')!;
    expect([...article.children].slice(0, 3).map((child) => child.textContent)).toEqual([
      'byline',
      'banner',
      'tl;dr',
    ]);
  });

  it('lays out the outline and the article unseen while its blocks draw, in a box that takes focus', () => {
    const tree = fixture('valid/example');
    const page = render(<OverviewDocument tree={tree} drawing />);
    const box = page.querySelector('.lo-ov')!;
    expect(box.classList.contains('is-drawing')).toBe(true);
    expect(box.querySelector('article.lo-ov__article')).not.toBeNull();
    rerender(page, <OverviewDocument tree={tree} />);
    expect(box.classList.contains('is-drawing')).toBe(false);
  });

  it('holds its place on the page once it’s seen: a banner that goes while its blocks draw unseen leaves no room above it', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    // The box's top on the page, under a banner 30 pixels tall.
    let top = 130;
    const layout = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        return this.classList.contains('lo-ov') ? new DOMRect(0, top, 600, 400) : new DOMRect();
      });
    onTestFinished(() => {
      layout.mockRestore();
      vi.unstubAllGlobals();
    });
    const tree = fixture('valid/example');
    const page = render(<OverviewDocument tree={tree} drawing />);
    const box = page.querySelector<HTMLElement>('.lo-ov')!;
    // The banner goes while the blocks draw, and the box moves up.
    top = 100;
    resize(box);
    rerender(page, <OverviewDocument tree={tree} />);
    resize(box);
    expect(box.style.paddingTop).toBe('');
    // Seen, it stays where it is as the next banner goes.
    top = 130;
    resize(box);
    top = 100;
    resize(box);
    expect(box.style.paddingTop).toBe('30px');
  });

  it('draws the blocks given views for, in place of what they point at', () => {
    const page = render(
      <OverviewDocument
        tree={fixture('valid/example')}
        views={{
          excerpt: (node) => <div className="excerpt">{node.target.path}</div>,
          figure: (node) => <div className="figure">{node.path}</div>,
          walkthrough: (node) => <div className="walkthrough">{node.steps.length}</div>,
        }}
      />,
    );
    expect(page.querySelector('.excerpt')?.textContent).toBe('src/limiter.ts');
    expect(page.querySelector('.figure')?.textContent).toBe('figures/flow.svg');
    expect(page.querySelector('.walkthrough')?.textContent).toBe('3');
    expect(page.querySelector('.lo-codeblock, .lo-figure, .lo-walk')).toBeNull();
  });

  it('hands code links, and pages, to whoever shows it', () => {
    const onFollow = vi.fn<(target: OverviewTarget, from: Element) => void>();
    const page = render(
      <OverviewDocument
        tree={overview(
          'See [the store](code:src/store.ts#L4-L9), [the docs](https://example.com/docs) and [the app](http://localhost:3000/).\n',
        )}
        onFollow={onFollow}
      />,
    );
    const links = [...page.querySelectorAll('a')];
    expect(links.map((link) => link.textContent)).toEqual(['the store', 'the docs', 'the app']);
    press(links[0]!, 'Enter');
    click(links[1]!);
    click(links[2]!);
    expect(onFollow.mock.calls).toEqual([
      [{ kind: 'code', path: 'src/store.ts', lines: { start: 4, end: 9 } }, links[0]],
      [{ kind: 'web', url: 'https://example.com/docs' }, links[1]],
      [{ kind: 'web', url: 'http://localhost:3000' }, links[2]],
    ]);
  });

  it('moves to a section a link names, in its own document only', () => {
    const first = render(<OverviewDocument tree={fixture('valid/example')} />);
    const onFollow = vi.fn<(target: OverviewTarget, from: Element) => void>();
    const second = render(<OverviewDocument tree={fixture('valid/example')} onFollow={onFollow} />);
    const all = [...ids(first), ...ids(second)];
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(id).toMatch(/^lo-md\w+-/);

    const link = [...second.querySelectorAll('a')].find((each) => each.textContent === 'the rest')!;
    click(link);
    const heading = [...second.querySelectorAll('h2')].find(
      (each) => each.textContent === 'How it works',
    );
    expect(document.activeElement).toBe(heading);
    expect(onFollow).toHaveBeenCalledWith({ kind: 'anchor', name: 'how-it-works' }, link);
    const current = second.querySelector('.lo-toc__item[aria-current="true"]');
    expect(current?.textContent).toBe('How it works');
  });
});

/** An overview with headings in a closed fold and a tab not shown, and links to them. */
const hidden = () =>
  overview(
    [
      ':::fold Why',
      '### Deep down',
      '',
      'Inside the fold.',
      ':::',
      '',
      ':::tabs',
      ':::tab One',
      'First.',
      ':::',
      ':::tab Two',
      '### Second tab',
      '',
      'In the second tab.',
      ':::',
      ':::',
      '',
      'See [deep](#deep-down) and [second](#second-tab).',
      '',
    ].join('\n'),
  );

describe('moving to what a link names', () => {
  it('opens a closed fold to reach a heading in it', () => {
    const page = render(<OverviewDocument tree={hidden()} />);
    const fold = page.querySelector('details')!;
    expect(fold.open).toBe(false);
    click(linkSaying(page, 'deep'));
    expect(fold.open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Deep down');
    // The fold knows it's open: its title closes it again.
    click(fold.querySelector('summary')!);
    expect(fold.open).toBe(false);
  });

  it('shows the tab a heading is in to reach it', () => {
    const page = render(<OverviewDocument tree={hidden()} />);
    press(linkSaying(page, 'second'), 'Enter');
    const tabs = [...page.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(document.activeElement?.textContent).toBe('Second tab');
    expect(document.activeElement?.closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(
      false,
    );
  });
});

/** An overview with `count` tabs, then a fold. */
const withTabs = (count: number) =>
  overview(
    [
      ':::tabs',
      ...Array.from({ length: count }, (_, index) => [
        `:::tab T${index + 1}`,
        `Tab ${index + 1}.`,
        ':::',
      ]).flat(),
      ':::',
      '',
      ':::fold Why',
      'Because.',
      ':::',
      '',
    ].join('\n'),
  );
/** Each tab's `aria-selected`. */
const selected = (page: HTMLElement) =>
  [...page.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute('aria-selected'));

it('shows the tab a search goes to something in', () => {
  const page = render(<OverviewDocument tree={withTabs(3)} />);
  const panel = page.querySelectorAll('[role="tabpanel"]')[2]!;
  expect(panel.hasAttribute('hidden')).toBe(true);
  act(() => askToOpen(panel));
  expect(selected(page)).toEqual(['false', 'false', 'true']);
  expect(panel.hasAttribute('hidden')).toBe(false);
});

describe('drawing again', () => {
  it('keeps what the reader opened while the tree is the same, and starts a new tree fresh', () => {
    const tree = withTabs(3);
    const page = render(<OverviewDocument tree={tree} />);
    click(page.querySelectorAll('[role="tab"]')[2]!);
    click(page.querySelector('summary')!);
    expect(selected(page)).toEqual(['false', 'false', 'true']);
    expect(page.querySelector('details')?.open).toBe(true);

    rerender(page, <OverviewDocument tree={tree} focused={0} />);
    expect(selected(page)).toEqual(['false', 'false', 'true']);
    expect(page.querySelector('details')?.open).toBe(true);

    // A new overview, with fewer tabs in the same place: its own first tab, its fold closed.
    rerender(page, <OverviewDocument tree={withTabs(2)} />);
    expect(selected(page)).toEqual(['true', 'false']);
    expect(page.querySelector('[role="tabpanel"]:not([hidden])')?.textContent).toBe('Tab 1.');
    expect(page.querySelector('details')?.open).toBe(false);
  });

  it('draws a block again only when what it shows changes, not for the outline, focus or terms', () => {
    const tree = example();
    const excerpt = vi.fn<(node: Excerpt) => ReactNode>((node: Excerpt) => (
      <div className="excerpt">{node.target.path}</div>
    ));
    const views = { excerpt };
    const page = render(<OverviewDocument tree={tree} views={views} onFollow={() => undefined} />);
    expect(excerpt).toHaveBeenCalledTimes(1);

    click(page.querySelectorAll('.lo-toc__item')[2]!);
    focus(term(page));
    press(term(page), 'Enter');
    const at = (kind: OverviewBlock['kind']) =>
      tree.blocks.findIndex((block) => block.kind === kind);
    rerender(
      page,
      <OverviewDocument
        tree={tree}
        views={views}
        focused={at('tabs')}
        onFollow={() => undefined}
      />,
    );
    expect(excerpt).toHaveBeenCalledTimes(1);

    // The block that takes focus draws again, with its ring.
    rerender(page, <OverviewDocument tree={tree} views={views} focused={at('excerpt')} />);
    expect(excerpt).toHaveBeenCalledTimes(2);
  });
});

/** A block key, as the overview declares one. */
function blockKey(label: string, key: string) {
  return {
    label,
    group: 'View' as const,
    keys: [key],
    targets: ['block' as const, 'none' as const],
  };
}

/** What each block's chip offers, run on the block, by its number. */
function onBlock(block: OverviewBlock, number: number) {
  return blockHints(block).map((hint) => ({
    ...hint,
    target: { kind: 'block' as const, block: String(number) },
  }));
}

/** The block keys the focused block's chip offers. */
const BLOCK_KEYS = defineCommands('overview', {
  follow: blockKey('Go to code', 'enter'),
  nextStep: blockKey('Next step', 'right'),
  nextLink: blockKey('Next link', 'tab'),
});

describe('blocks', () => {
  it('numbers the blocks the block keys stop at, and leaves plain prose and headings out', () => {
    const tree = fixture('valid/example');
    const page = render(<OverviewDocument tree={tree} />);
    const stops = tree.blocks.flatMap((block, index) => (isStop(block) ? [index] : []));
    expect(
      [...page.querySelectorAll('[data-lo-block]')].map((each) =>
        Number(each.getAttribute('data-lo-block')),
      ),
    ).toEqual(stops);
    expect(stops.map((index) => tree.blocks[index]?.kind)).toEqual([
      'paragraph',
      'excerpt',
      'figure',
      'walkthrough',
      'tabs',
      'details',
      'paragraph',
      'glossary',
    ]);
    // The tl;dr links to nothing; the paragraph that links to a term is a stop.
    expect(isStop(tree.blocks[1]!)).toBe(false);
  });

  it('heads its outline with the label it’s given, and draws the blocks it’s given in their place, each a stop', () => {
    const tree = overview('## How it works\n\nPlain words.\n');
    const [, , heading, words] = tree.blocks;
    if (!heading || !words) throw new Error('No blocks.');
    const page = render(
      <OverviewDocument
        tree={tree}
        label="Stack overview"
        own={new Map([[words, <ul key="list">Drawn here</ul>]])}
      />,
    );
    expect(page.querySelector('.lo-toc__label')?.textContent).toBe('Stack overview');
    const drawn = page.querySelector('[data-lo-block="3"]');
    expect(drawn?.textContent).toBe('Drawn here');
    expect(drawn?.className).toBe('lo-block lo-block--prose');
    expect(drawn?.getAttribute('tabindex')).toBe('-1');
    expect(page.textContent).not.toContain('Plain words.');
    // Focused, it has its ring, and the chip its hints say.
    rerender(
      page,
      <OverviewDocument
        tree={tree}
        own={new Map([[words, <ul key="list">Drawn here</ul>]])}
        focused={3}
        hints={() => []}
      />,
    );
    expect(page.querySelector('[data-lo-block="3"]')?.classList.contains('is-focused')).toBe(true);
    expect(page.querySelector('.lo-toc__label')?.textContent).toBe('Overview');
  });

  it('stops at the glossary, whose rows’ terms Tab goes between', () => {
    const plain = overview(
      'Uses [a cache](term:cache).\n\n## Glossary\n\n- **Cache**: kept in memory.\n',
    );
    expect(isStop(glossaryOf(plain))).toBe(true);
    const page = render(
      <OverviewDocument tree={plain} focused={plain.blocks.indexOf(glossaryOf(plain))} />,
    );
    const block = page.querySelector<HTMLElement>('.is-focused')!;
    expect(block.className).toBe('lo-block lo-block--prose is-focused');
    expect(block.firstElementChild?.className).toBe('lo-glossary');
    expect(linksIn(block).map((each) => each.textContent)).toEqual(['Cache']);
  });

  it('stops at prose whose only links go to web pages, http ones too, which can be followed', () => {
    const [, web, plain, http, section] = paragraphsOf(
      [
        'The [design notes](https://example.com/design) say why.',
        'Nothing here links anywhere.',
        'The [app](http://localhost:3000/) runs here.',
        'As [the tl;dr](#tldr) says.',
      ].join('\n\n'),
    );
    expect([web, plain, http, section].map((block) => block && isStop(block))).toEqual([
      true,
      false,
      true,
      true,
    ]);
  });

  it('shows its images and videos from main, wherever they are, and as links without it', () => {
    const video = 'https://github.com/user-attachments/assets/10f5a79c-9ad3-477f-8012-74f2521d8193';
    const image = 'https://camo.githubusercontent.com/a.png';
    const tree = overview(
      [
        video,
        `As ![shot](${image}) shows.`,
        `| Before |\n| - |\n| ${video} |`,
        `:::tabs\n${tabOf('One', video)}${tabOf('Two', `![shot](${image})`)}:::`,
      ].join('\n\n'),
    );
    const page = render(
      <OverviewDocument
        tree={tree}
        images={(url) => `lo-image://post/tab/${encodeURIComponent(url)}`}
        videos={(url) => `lo-media://post/tab/${encodeURIComponent(url)}`}
      />,
    );
    expect(page.querySelectorAll('article video')).toHaveLength(3);
    expect(page.querySelectorAll('article img')).toHaveLength(2);
    expect(page.querySelector('article a')).toBeNull();
    // The block keys stop at what plays, and not at a picture. A video that's all of a block takes
    // its focus, and `Tab` goes to the others.
    const [, , alone, words, table, tabs] = tree.blocks;
    expect([alone, words, table, tabs].map((block) => block && isStop(block))).toEqual([
      true,
      false,
      true,
      true,
    ]);
    expect(blockHints(table!).map(({ command }) => command)).toEqual(['overview.nextLink']);
    const stop = (at: number) => page.querySelector<HTMLElement>(`[data-lo-block="${at}"]`)!;
    expect(focusTargetOf(stop(2)).className).toBe('video-screen');
    expect(focusTargetOf(stop(4))).toBe(stop(4));
    expect(linksIn(stop(4)).map((each) => each.getAttribute('aria-label'))).toEqual([
      'Video',
      'Turn sound on',
      'Open on GitHub',
    ]);
    const without = render(<OverviewDocument tree={tree} />);
    expect(without.querySelector('article :is(video, img)')).toBeNull();
    expect(without.querySelectorAll('article a').length).toBeGreaterThan(3);
  });

  it('draws the focused block’s ring and its keys, named by what each does there, and keeps prose’s spacing around prose', () => {
    const tree = fixture('valid/example');
    const at = (kind: OverviewBlock['kind']) =>
      tree.blocks.findIndex((block) => block.kind === kind);
    const focusedOn = (index: number) => {
      cleanUp();
      return render(<OverviewDocument tree={tree} focused={index} hints={onBlock} />);
    };

    // The block keys, as the overview declares them, which the chip's buttons take their keys and
    // runs from, and their words, as each names itself on the block: `⏎` opens a link anywhere
    // but in code, and `→` goes to the next of a set of tabs.
    const kindOf = (target: Target) =>
      target.kind === 'block' ? tree.blocks[Number(target.block)]?.kind : undefined;
    const names: Record<string, (target: Target) => string | undefined> = {
      'overview.follow': (target) => (kindOf(target) === 'excerpt' ? undefined : 'Open link'),
      'overview.nextStep': (target) => (kindOf(target) === 'tabs' ? 'Next tab' : undefined),
    };
    const ran: string[] = [];
    onTestFinished(
      holdRegistry(
        new Registry({
          system: 'mac',
          commands: commandsOf(BLOCK_KEYS).map((each) => {
            const run = () => void ran.push(each.id);
            const named = names[each.id];
            return { ...each, handler: named ? { run, named } : { run } };
          }),
        }),
      ),
    );

    let page = focusedOn(at('excerpt'));
    let block = page.querySelector('.is-focused')!;
    expect(block.className).toBe('lo-block is-focused');
    expect(page.querySelectorAll('.is-focused')).toHaveLength(1);
    expect(hints(block)).toEqual(['Go to code⏎']);
    // A click on one runs its command, and nothing else the block does.
    click(block.querySelectorAll('.lo-block__hints button')[0]!);
    expect(ran).toEqual(['overview.follow']);

    page = focusedOn(at('tabs'));
    expect(hints(page.querySelector('.is-focused')!)).toEqual(['Next tab→']);

    page = focusedOn(at('details'));
    block = page.querySelector('.is-focused')!;
    expect(block.localName).toBe('details');
    expect(block.className).toBe('lo-fold lo-block lo-block--fold is-focused');
    expect(block.querySelector(':scope > summary > .lo-block__hints')).not.toBeNull();
    expect(hints(block)).toEqual(['Expand⏎']);

    page = focusedOn(at('paragraph') + 2);
    block = page.querySelector('.is-focused')!;
    expect(block.className).toBe('lo-block lo-block--prose is-focused');
    expect(block.firstElementChild?.localName).toBe('p');
    expect(hints(block)).toEqual(['Next link⇥', 'Open link⏎']);

    // Unfocused, no chip is drawn at all.
    page = focusedOn(-1);
    expect(page.querySelector('.lo-block__hints, .is-focused')).toBeNull();
  });

  it('names the chip’s keys anew as focus moves in the block and what has it opens or closes', async () => {
    onTestFinished(
      holdRegistry(
        new Registry({
          system: 'mac',
          commands: commandsOf(BLOCK_KEYS).map((each) => ({
            ...each,
            handler:
              each.id === 'overview.follow' ? { run() {}, named: namedByFocus } : { run() {} },
          })),
        }),
      ),
    );
    const tree = defining('weight', 'limit');
    const at = tree.blocks.findIndex((block) => block.kind === 'glossary');
    const page = render(
      <OverviewDocument
        tree={tree}
        focused={at}
        hints={onBlock}
        terms={shownTerms({
          weight: ownTerm('weight', true),
          limit: ownTerm('limit', false),
        })}
      />,
    );
    const block = page.querySelector<HTMLElement>('.is-focused')!;
    expect(block.querySelector('[data-lo-glossary]')).not.toBeNull();
    expect(hints(block)).toEqual(['Next link⇥', 'Open link⏎']);
    // The Ignored group's row takes focus: `⏎` expands it.
    const fold = block.querySelector<HTMLElement>('[data-lo-ignored-fold]')!;
    act(() => fold.focus());
    expect(hints(block)).toEqual(['Next link⇥', 'Expand⏎']);
    click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    // It hears the change as its observer does, a microtask on.
    await act(async () => {});
    expect(hints(block)).toEqual(['Next link⇥', 'Collapse⏎']);
    // Back on a term's row, it's what that does.
    act(() => rowOf(page, 'limit').querySelector<HTMLElement>('.lo-term-row__term')!.focus());
    expect(hints(block)).toEqual(['Next link⇥', 'Open link⏎']);
  });
});

/** `⏎` named by what has focus, as the overview's handler names it. */
function namedByFocus(): string {
  const expanded = document.activeElement?.getAttribute('aria-expanded');
  if (expanded === null || expanded === undefined) return 'Open link';
  return expanded === 'true' ? 'Collapse' : 'Expand';
}

const example = () => fixture('valid/example');
const term = (page: HTMLElement) => page.querySelector<HTMLElement>('.lo-term')!;
const card = () => document.querySelector('.lo-hovercard');

describe('terms', () => {
  it('shows the definition while the term has focus, and closes it on Esc and on blur', () => {
    const page = render(<OverviewDocument tree={example()} />);
    const use = term(page);
    expect(use.textContent).toBe('bucket');
    expect(use.getAttribute('role')).toBe('link');
    expect(use.tabIndex).toBe(0);
    expect(card()).toBeNull();

    focus(use);
    expect(use.classList.contains('is-active')).toBe(true);
    expect(card()?.textContent).toBe(
      'Bucketthe tokens a tenant has to spend. Each request takes one.',
    );
    expect(card()?.className).toContain('lo-popover lo-hovercard');
    expect(card()?.querySelector('.lo-hovercard__term')?.textContent).toBe('Bucket');
    expect(card()?.querySelector('.lo-hovercard__body')?.textContent).toBe(
      'the tokens a tenant has to spend. Each request takes one.',
    );
    // The card is a copy: screen readers hear the glossary, which describes the term.
    expect(card()?.getAttribute('aria-hidden')).toBe('true');
    const described = document.getElementById(use.getAttribute('aria-describedby')!);
    expect(described?.closest('.lo-term-row__definition')).not.toBeNull();
    expect(described?.textContent).toBe(
      'the tokens a tenant has to spend. Each request takes one.',
    );

    press(use, 'Escape');
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(use);
    act(() => use.blur());
    focus(use);
    expect(card()).not.toBeNull();
    act(() => use.blur());
    expect(card()).toBeNull();
  });

  it('keeps a card closed by Esc closed while the window is away, until focus leaves the term', () => {
    vi.useFakeTimers();
    const page = render(<OverviewDocument tree={example()} />);
    const use = term(page);
    /** The window losing focus, then getting it back: the term stays the focused element. */
    const away = () => {
      act(() => {
        use.dispatchEvent(new FocusEvent('blur'));
        use.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      });
      expect(document.activeElement).toBe(use);
      act(() => {
        use.dispatchEvent(new FocusEvent('focus'));
        use.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      });
    };

    focus(use);
    // Without `Esc`, the card comes back with the window, as focus does.
    away();
    expect(card()).not.toBeNull();

    press(use, 'Escape');
    away();
    expect(card()).toBeNull();
    // Focus leaving the term ends it.
    act(() => use.blur());
    focus(use);
    expect(card()).not.toBeNull();

    // So does the pointer opening the card again.
    press(use, 'Escape');
    move(document.body, use);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS);
    });
    expect(card()).not.toBeNull();
    move(use, document.body);
    away();
    expect(card()).not.toBeNull();
  });

  it('closes on the window’s own Esc as on the term’s: focus stays, and the card stays closed', () => {
    vi.useFakeTimers();
    const page = render(<OverviewDocument tree={example()} />);
    const use = term(page);
    expect(closeCards()).toBe(false);
    focus(use);
    expect(card()).not.toBeNull();
    act(() => {
      expect(closeCards()).toBe(true);
    });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(use);
    expect(closeCards()).toBe(false);
    // The window going and coming back leaves it closed, as the term's own `Esc` does.
    act(() => {
      use.dispatchEvent(new FocusEvent('blur'));
      use.dispatchEvent(new FocusEvent('focus'));
    });
    expect(card()).toBeNull();

    // One the pointer opened closes too.
    act(() => use.blur());
    move(document.body, use);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS);
    });
    expect(card()).not.toBeNull();
    act(() => {
      expect(closeCards()).toBe(true);
    });
    expect(use.classList.contains('is-active')).toBe(false);
  });

  it('opens on a pointer that rests on the term, and stays while it’s on the card', () => {
    vi.useFakeTimers();
    const page = render(<OverviewDocument tree={example()} />);
    const use = term(page);
    const open = () => use.classList.contains('is-active');
    move(document.body, use);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS - 1);
    });
    expect(card()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(card()).not.toBeNull();

    // On to the card: it stays.
    move(use, card()!);
    act(() => {
      vi.advanceTimersByTime(HOVER_CLOSE_MS * 2);
    });
    expect(open()).toBe(true);
    // Off it: it closes, after a moment.
    move(card()!, document.body);
    act(() => {
      vi.advanceTimersByTime(HOVER_CLOSE_MS - 1);
    });
    expect(open()).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(open()).toBe(false);
    // Base UI takes the card away a frame on.
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(card()).toBeNull();

    // With focus, the pointer leaving doesn't close it.
    focus(use);
    move(document.body, use);
    move(use, document.body);
    act(() => {
      vi.advanceTimersByTime(HOVER_CLOSE_MS * 2);
    });
    expect(open()).toBe(true);
    act(() => use.blur());
    expect(open()).toBe(false);

    // Passing over a term opens nothing.
    move(document.body, use);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS / 2);
    });
    move(use, document.body);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS * 2);
    });
    expect(open()).toBe(false);
  });

  it('goes to its glossary entry on ⏎, and marks it until the reader moves on', () => {
    const onFollow = vi.fn<(target: OverviewTarget, from: Element) => void>();
    const page = render(<OverviewDocument tree={example()} onFollow={onFollow} />);
    const use = term(page);
    focus(use);
    press(use, 'Enter');
    const entry = page.querySelector<HTMLElement>('.is-target .lo-term-row__term');
    expect(entry?.textContent).toBe('Bucket');
    expect(page.querySelector('.is-target .lo-term-row__definition')?.textContent).toContain(
      'the tokens a tenant',
    );
    expect(document.activeElement).toBe(entry);
    expect(card()).toBeNull();
    expect(onFollow).toHaveBeenCalledWith({ kind: 'term', key: 'bucket' }, use);

    focus(use);
    expect(page.querySelector('.is-target')).toBeNull();
    click(use);
    expect(document.activeElement).toBe(page.querySelector('.is-target .lo-term-row__term'));
  });

  it('shows the definition’s own links in the card, which take a click and no focus', () => {
    const onFollow = vi.fn<(target: OverviewTarget, from: Element) => void>();
    const page = render(
      <OverviewDocument
        tree={overview(
          'Uses [a cache](term:cache).\n\n## Glossary\n\n- **Cache**: kept in [the store](code:src/store.ts#L1), see [it](https://example.com/) and [a cache](term:cache).\n',
        )}
        onFollow={onFollow}
      />,
    );
    const use = term(page);
    focus(use);
    expect(card()?.textContent).toContain('kept in the store, see it and a cache.');
    const links = [...card()!.querySelectorAll<HTMLElement>('a')];
    expect(links.map((link) => [link.textContent, link.tabIndex])).toEqual([
      ['the store', -1],
      ['it', -1],
      ['a cache', -1],
    ]);
    // A term in a definition is only a link, with no card of its own.
    expect(card()?.querySelector('.lo-term')).toBeNull();
    // The glossary's copy has them as links too, which take focus, and the term as a term.
    expect(
      [...page.querySelectorAll<HTMLElement>('.lo-term-row__definition a')].map((link) => [
        link.textContent,
        link.tabIndex,
      ]),
    ).toEqual([
      ['the store', 0],
      ['it', 0],
    ]);
    expect(page.querySelector('.lo-term-row__definition .lo-term')?.textContent).toBe('a cache');

    // A click on one goes where it points, from the term, and closes the card.
    click(links[0]!);
    expect(onFollow).toHaveBeenCalledWith(
      { kind: 'code', path: 'src/store.ts', lines: { start: 1, end: 1 } },
      use,
    );
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(use);
  });

  it('keeps the card open for a link whose address is copied, which says so there', async () => {
    const page = render(
      <OverviewDocument
        tree={overview(
          'Uses [a cache](term:cache).\n\n## Glossary\n\n- **Cache**: see [the app](http://localhost:3000/).\n',
        )}
        onFollow={() => Promise.resolve('copied')}
      />,
    );
    focus(term(page));
    await act(async () => {
      click(card()!.querySelector('a')!);
      await Promise.resolve();
    });
    expect(card()?.textContent).toContain('see the app.');
    expect(document.querySelector('.tooltip')?.textContent).toBe('Copied link');
  });

  it('copies only a definition’s opening words: no id, nothing that takes focus, no code view', () => {
    const tree = overview(
      'Uses [a cache](term:cache).\n\n## Glossary\n\n- **Cache**: kept in memory.\n',
    );
    const definition = glossaryOf(tree).terms[0]!;
    // A definition that goes on past its first paragraph.
    definition.children.push(
      {
        kind: 'heading',
        level: 3,
        anchor: 'inside',
        children: [{ kind: 'text', value: 'Inside' }],
      },
      { kind: 'excerpt', target: { kind: 'code', path: 'src/a.ts', lines: { start: 1, end: 2 } } },
      {
        kind: 'details',
        open: true,
        summary: [{ kind: 'text', value: 'Why' }],
        children: [{ kind: 'paragraph', children: [{ kind: 'text', value: 'Because.' }] }],
      },
    );
    const excerpt = vi.fn<(node: Excerpt) => ReactNode>((node: Excerpt) => (
      <div className="excerpt">{node.target.path}</div>
    ));
    const views = { excerpt };
    const page = render(<OverviewDocument tree={tree} views={views} />);
    // The glossary draws the definition whole.
    expect(excerpt).toHaveBeenCalledTimes(1);
    expect(page.querySelector('.lo-term-row__definition h3')?.textContent).toBe('Inside');

    focus(term(page));
    expect(card()?.textContent).toBe('Cachekept in memory. More in the glossary.');
    expect(
      card()?.querySelector('[id], [tabindex], a, summary, details, h1, h2, h3, h4, h5, h6'),
    ).toBeNull();
    expect(excerpt).toHaveBeenCalledTimes(1);
  });

  it('points to the glossary when a definition doesn’t open with a paragraph', () => {
    const tree = overview(
      'Uses [a cache](term:cache).\n\n## Glossary\n\n- **Cache**: kept in memory.\n',
    );
    const definition = glossaryOf(tree).terms[0]!;
    definition.children = [{ kind: 'rule' }];
    const page = render(<OverviewDocument tree={tree} />);
    focus(term(page));
    expect(card()?.querySelector('.lo-hovercard__body')?.textContent).toBe('In the glossary.');
  });

  it('adds nothing that takes focus, so Tab goes from a term to what follows it', () => {
    const page = render(<OverviewDocument tree={example()} />);
    const before = tabbable();
    const use = term(page);
    focus(use);
    expect(card()).not.toBeNull();
    expect(tabbable()).toEqual(before);
    // What follows the term on the page is still its text, not a stop of the card's.
    expect(use.nextElementSibling).toBeNull();
  });
});

describe('glossary', () => {
  it('lists the terms in alphabetical order, whatever order they were written in', () => {
    const page = render(
      <OverviewDocument
        tree={overview(
          [
            'Uses [w](term:weight), [c](term:Cost), [b](term:bucket), [p](<term:page size>), [10](<term:item 10>), [2](<term:item 2>).',
            '',
            '## Glossary',
            '',
            '- **weight**: what a field adds.',
            '- **Cost**: what a query is charged.',
            '- **page size**: a list field’s first.',
            '- **item 10**: the tenth.',
            '- **bucket**: what a caller holds.',
            '- **item 2**: the second.',
            '',
          ].join('\n'),
        )}
      />,
    );
    expect(
      [...page.querySelectorAll('.lo-glossary .lo-term-row__term')].map((name) => name.textContent),
    ).toEqual(['bucket', 'Cost', 'item 2', 'item 10', 'page size', 'weight']);
    // Each definition follows its term.
    expect(page.querySelector('.lo-glossary .lo-term-row__definition')?.textContent).toBe(
      'what a caller holds.',
    );
    // With nothing tagged, the terms are one list, with no hairline in it.
    expect(page.querySelector('.lo-glossary__rest')).toBeNull();
  });

  it('keeps the written order for terms that sort alike', () => {
    const terms = ['b', 'a', 'A'].map((name, index): Definition => ({
      name,
      key: `${name}${index}`,
      children: [],
    }));
    expect(alphabetical(terms).map((each) => each.key)).toEqual(['a1', 'A2', 'b0']);
  });
});

/** A paragraph of `value`, as a definition's blocks. */
const paragraph = (value: string): OverviewBlock[] => [
  { kind: 'paragraph', children: [{ kind: 'text', value }] },
];

/** What an overview shows for its terms, as `shown` has them by key, under a note of `note`. */
function shownTerms(shown: Record<string, TermShown>, note?: ReactNode): OverviewTerms {
  return { of: (key) => (Object.hasOwn(shown, key) ? shown[key] : undefined), note };
}

/** An overview that uses and defines each of `names`, each defined as "own {name}." */
function defining(...names: string[]): OverviewTree {
  return overview(
    [
      `Uses ${names.map((name) => `[${name}](term:${name})`).join(', ')}.`,
      '',
      '## Glossary',
      '',
      ...names.map((name) => `- **${name}**: own ${name}.`),
      '',
    ].join('\n'),
  );
}

/** What an overview shows for its own term `name`, which the reader may ignore. */
const ownTerm = (name: string, ignored: boolean, mark?: TermMark): TermShown => ({
  source: 'overview',
  name,
  blocks: paragraph(`own ${name}.`),
  marks: { mark },
  ignored,
});

/** The glossary's row for the term `name`. */
const rowOf = (page: HTMLElement, name: string) =>
  [...page.querySelectorAll<HTMLElement>('[data-lo-term-row]')].find(
    (row) => row.querySelector('.lo-term-row__term')?.textContent === name,
  )!;

/** The terms of the rows in `rows`, in order. */
const names = (rows: Element | null | undefined) =>
  [...(rows?.querySelectorAll('.lo-term-row__term') ?? [])].map((name) => name.textContent);

describe('with the repo’s definitions', () => {
  it('lists the terms that wait and those it suggests first, by name, then a hairline and the rest', () => {
    const page = render(
      <OverviewDocument
        tree={defining('weight', 'limit', 'bucket', 'cost', 'lease')}
        terms={shownTerms({
          limit: {
            source: 'store',
            name: 'limit',
            blocks: paragraph('own limit.'),
            marks: { mark: 'suggestion', suggestions: 0 },
            stored: paragraph('the repo’s limit.'),
          },
          bucket: {
            source: 'waiting',
            name: 'bucket',
            blocks: paragraph('a bucket that waits.'),
            marks: { mark: 'waiting', suggestions: 0 },
          },
          lease: {
            source: 'store',
            name: 'lease',
            blocks: paragraph('the repo’s lease.'),
            marks: { suggestions: 2 },
          },
        })}
      />,
    );
    const glossary = page.querySelector('.lo-glossary')!;
    expect(names(glossary)).toEqual(['bucket', 'limit', 'cost', 'lease', 'weight']);
    expect([...glossary.querySelectorAll('.lo-glossary__rest')].flatMap(names)).toEqual(['cost']);
    expect(page.querySelectorAll('[data-lo-marked]')).toHaveLength(2);

    // Each row has its tags under its term, and shows the definition the overview shows.
    const tags = (name: string) =>
      [...rowOf(page, name).querySelectorAll('.lo-term-row__head .rounded-xs.text-micro')].map(
        (tag) => tag.textContent,
      );
    expect(tags('bucket')).toEqual(['Joins at merge']);
    expect(tags('limit')).toEqual(['Suggestion']);
    expect(tags('lease')).toEqual(['2 suggestions']);
    expect(tags('cost')).toEqual([]);
    const definition = (name: string) =>
      rowOf(page, name).querySelector('.lo-term-row__definition')?.textContent;
    expect(definition('bucket')).toBe('a bucket that waits.');
    expect(definition('limit')).toBe('own limit.In the glossary the repo’s limit.');
    expect(definition('lease')).toBe('the repo’s lease.');
    expect(definition('cost')).toBe('own cost.');
    expect(rowOf(page, 'limit').querySelector('[data-lo-stored] p')).toBeNull();
  });

  it('shows a suggestion whole in a card, with its tag, the repo’s definition and who that’s by', () => {
    const onOpen = vi.fn<() => void>();
    const page = render(
      <OverviewDocument
        tree={defining('limit')}
        terms={shownTerms({
          limit: {
            source: 'store',
            name: 'limit',
            blocks: paragraph('own limit.'),
            marks: { mark: 'suggestion', suggestions: 2 },
            stored: paragraph('the repo’s limit.'),
            byline: {
              by: { login: 'ravi-k' },
              written: 'agent',
              pull: { number: 264, onOpen },
              when: '3 d ago',
            },
          },
        })}
      />,
    );
    const use = term(page);
    focus(use);
    const shown = card()!;
    expect(shown.querySelector('.lo-hovercard__term')?.textContent).toBe('limit');
    // Its suggestions are a link of their own, not a tag in the card's head.
    expect(
      [...shown.querySelectorAll('.rounded-xs.text-micro')].map((tag) => tag.textContent),
    ).toEqual(['Suggestion', 'In the glossary']);
    expect(shown.querySelector('.lo-hovercard__body')?.textContent).toBe('own limit.');
    expect(shown.querySelector('[data-lo-stored]')?.textContent).toBe(
      'In the glossary the repo’s limit.',
    );
    expect(shown.textContent).toContain('ravi-k · agent-written · #264 · 3 d ago');
    expect(shown.querySelector('.lo-hovercard__more')).toBeNull();

    // Its pull request's link opens it, and leaves focus on the term.
    const pull = [...shown.querySelectorAll<HTMLElement>('button')].find(
      (button) => button.textContent === '#264',
    )!;
    expect(pull.tabIndex).toBe(-1);
    click(pull);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(use);
  });

  it('shows the overview’s own definition in a card as it does without them, untagged and with no byline where nothing tags it', () => {
    const tree = defining('cost');
    glossaryOf(tree).terms[0]!.children.push(...paragraph('More of it.'));
    const page = render(<OverviewDocument tree={tree} terms={shownTerms({})} />);
    focus(term(page));
    expect(card()?.textContent).toBe('costown cost. More in the glossary.');
    expect(card()?.querySelector('.rounded-xs.text-micro')).toBeNull();
  });

  it('holds the byline’s place in a card while the repo’s definitions are read', () => {
    const page = render(
      <OverviewDocument
        tree={defining('cost')}
        terms={shownTerms({
          cost: {
            source: 'overview',
            name: 'cost',
            blocks: paragraph('own cost.'),
            marks: {},
            byline: { reading: true },
          },
        })}
      />,
    );
    focus(term(page));
    expect(card()?.querySelector('.term-byline-wait')).not.toBeNull();
  });

  it('keeps a row as its term starts to wait, and hands focus to the row beside one that goes', async () => {
    const tree = defining('weight', 'limit', 'cost');
    const page = render(<OverviewDocument tree={tree} terms={shownTerms({})} />);
    const limit = rowOf(page, 'limit');
    const name = limit.querySelector<HTMLElement>('.lo-term-row__term')!;
    act(() => name.focus());
    rerender(
      page,
      <OverviewDocument
        tree={tree}
        terms={shownTerms({ limit: ownTerm('limit', false, 'waiting') })}
      />,
    );
    expect(names(page.querySelector('.lo-glossary'))).toEqual(['limit', 'cost', 'weight']);
    expect(rowOf(page, 'limit')).toBe(limit);
    expect(document.activeElement).toBe(name);

    const fewer = defining('weight', 'cost');
    sameGeneration(fewer, tree);
    rerender(page, <OverviewDocument tree={fewer} terms={shownTerms({})} />);
    await act(async () => {});
    expect(document.activeElement?.textContent).toBe('cost');
  });

  it('says why they can’t be used under the Glossary heading, before the terms', () => {
    const page = render(
      <OverviewDocument
        tree={defining('cost')}
        terms={shownTerms({}, <p className="why">Can’t read them.</p>)}
      />,
    );
    const glossary = page.querySelector('.lo-glossary')!;
    const note = glossary.querySelector('.lo-glossary__note');
    expect(glossary.firstElementChild?.contains(note)).toBe(true);
    expect(note?.textContent).toBe('Can’t read them.');
    // There as the overview is drawn, it doesn't move.
    expect(glossary.firstElementChild?.hasAttribute('data-appear')).toBe(false);
    expect(names(glossary)).toEqual(['cost']);
  });

  it('opens the note with the Open move once they turn out not to be usable, on screen', () => {
    const tree = defining('cost');
    const page = render(<OverviewDocument tree={tree} terms={shownTerms({})} />);
    const glossary = page.querySelector('.lo-glossary')!;
    expect(glossary.querySelector('.lo-glossary__note')).toBeNull();
    rerender(
      page,
      <OverviewDocument tree={tree} terms={shownTerms({}, <p>Can’t read them.</p>)} />,
    );
    const box = glossary.firstElementChild!;
    expect(box.className).toBe('move-open');
    expect(box.hasAttribute('data-appear')).toBe(true);
    expect(box.textContent).toBe('Can’t read them.');
  });

  it('draws a term only they hold as words whose card opens under the pointer: no link, no stop for Tab, and its words in another card', () => {
    vi.useFakeTimers();
    const page = render(
      <OverviewDocument
        tree={defining('cost')}
        terms={shownTerms({
          cost: {
            source: 'store',
            name: 'cost',
            blocks: definitionBlocks('what a [lease](term:lease) charges.') ?? [],
            marks: {},
          },
          lease: {
            source: 'store',
            name: 'Lease',
            blocks: paragraph('how long a bucket is held.'),
            marks: {},
          },
        })}
      />,
    );
    const lease = page.querySelector<HTMLElement>('.lo-term-row__definition .lo-term')!;
    expect(lease.textContent).toBe('lease');
    expect(lease.hasAttribute('tabindex')).toBe(false);
    expect(lease.hasAttribute('role')).toBe(false);
    expect(lease.hasAttribute('aria-describedby')).toBe(false);
    move(document.body, lease);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS);
    });
    expect(card()?.textContent).toBe('Leasehow long a bucket is held.');
    move(lease, document.body);
    act(() => {
      vi.advanceTimersByTime(HOVER_CLOSE_MS);
    });
    expect(card()).toBeNull();

    // In the card of a term whose definition names it, it's its words, with nowhere to go.
    focus(term(page));
    expect(card()?.textContent).toBe('costwhat a lease charges.');
    expect(card()?.querySelector('a, .lo-term')).toBeNull();
  });

  it('finds the Glossary section, its heading and the first row that waits or is suggested', () => {
    const page = render(
      <OverviewDocument
        tree={defining('weight', 'limit')}
        terms={shownTerms({
          weight: {
            source: 'overview',
            name: 'weight',
            blocks: paragraph('own weight.'),
            marks: { mark: 'suggestion' },
          },
        })}
      />,
    );
    const parts = glossaryIn(page.querySelector('.lo-ov')!)!;
    expect(parts.heading?.textContent).toBe('Glossary');
    expect(parts.box.className).toBe('lo-glossary');
    expect(parts.term?.textContent).toBe('weight');
    expect(parts.first?.contains(parts.term!)).toBe(true);
    expect(glossaryIn(render(<OverviewDocument tree={overview('No terms.')} />))).toBeUndefined();
  });

  it('draws a term the reader ignores as its words, and its row in the Ignored group, closed', () => {
    const stopIgnoring = vi.fn<(key: string) => void>();
    const page = render(
      <OverviewDocument
        tree={defining('weight', 'limit', 'cost')}
        terms={{
          ...shownTerms({
            weight: ownTerm('weight', true, 'suggestion'),
            limit: ownTerm('limit', false, 'suggestion'),
            cost: ownTerm('cost', true),
          }),
          stopIgnoring,
        }}
      />,
    );
    // In the text, it's its words: no link, no stop for `Tab`, no card.
    const uses = [...page.querySelectorAll<HTMLElement>('.lo-term')];
    const weight = uses.find((use) => use.textContent === 'weight')!;
    expect(weight.className).toBe('lo-term is-plain move-tint');
    expect(weight.getAttribute('role')).toBeNull();
    expect(weight.tabIndex).toBe(-1);
    expect(weight.hasAttribute('data-lo-term')).toBe(false);
    vi.useFakeTimers();
    move(document.body, weight);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS);
    });
    expect(card()).toBeNull();

    // Its row has left the list, and the marked one left keeps no hairline under it.
    const glossary = page.querySelector('.lo-glossary')!;
    const listed = [...glossary.querySelectorAll('[data-lo-term-row]')].filter(
      (row) => row.closest('[data-lo-ignored], [data-closed]') === null,
    );
    expect(listed.map((row) => row.getAttribute('data-lo-term'))).toEqual(['limit']);
    expect(glossary.querySelector('.lo-glossary__rest')).toBeNull();
    expect(glossaryIn(page.querySelector('.lo-ov')!)?.term?.textContent).toBe('limit');

    // The group is closed, with how many it holds; opened, its rows, marked first, with
    // "Stop ignoring".
    const fold = glossary.querySelector<HTMLElement>('[data-lo-ignored-fold]')!;
    expect(fold.textContent).toBe('Ignored2');
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(names(glossary.querySelector('[data-lo-ignored]'))).toEqual([]);
    click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    const group = glossary.querySelector('[data-lo-ignored]');
    expect(names(group)).toEqual(['weight', 'cost']);
    // The text's terms go to the list's rows, not these.
    expect(group?.querySelector('[data-lo-marked], .lo-term-row__term[id]')).toBeNull();
    const stop = [...(group?.querySelectorAll<HTMLElement>('button') ?? [])].find(
      (button) => button.textContent === 'Stop ignoring',
    )!;
    click(stop);
    expect(stopIgnoring).toHaveBeenCalledWith('weight');
  });

  it('draws its foot after the terms, before the Ignored group', () => {
    const page = render(
      <OverviewDocument
        tree={defining('weight', 'limit')}
        terms={{
          ...shownTerms({ weight: ownTerm('weight', true), limit: ownTerm('limit', false) }),
          foot: <span>214 terms in rozed-dev/e2e</span>,
        }}
      />,
    );
    const glossary = page.querySelector('[data-lo-glossary]')!;
    const foot = glossary.querySelector('.lo-glossary__foot')!;
    expect(foot.textContent).toBe('214 terms in rozed-dev/e2e');
    const rows = [...glossary.querySelectorAll('[data-lo-term-row]')];
    expect(rows.at(0)?.compareDocumentPosition(foot)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const group = glossary.querySelector('[data-lo-ignored]')!;
    expect(foot.compareDocumentPosition(group)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('keeps the Ignored group open or closed as its caller says, and says as its row turns it', () => {
    const turned = vi.fn<(open: boolean) => void>();
    const page = render(
      <IgnoredGroup count={1} open onOpenChange={turned}>
        <span>weight</span>
      </IgnoredGroup>,
    );
    const fold = page.querySelector<HTMLElement>('[data-lo-ignored-fold]')!;
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    click(fold);
    expect(turned).toHaveBeenCalledWith(false);
    // Until its caller says otherwise.
    expect(fold.getAttribute('aria-expanded')).toBe('true');
  });

  it('goes to the Ignored group’s row for the glossary when the reader ignores every term', () => {
    const page = render(
      <OverviewDocument
        tree={defining('cost')}
        terms={shownTerms({
          cost: { source: 'overview', name: 'cost', blocks: [], marks: {}, ignored: true },
        })}
      />,
    );
    const parts = glossaryIn(page.querySelector('.lo-ov')!)!;
    expect(parts.term?.hasAttribute('data-lo-ignored-fold')).toBe(true);
    expect(parts.first).toBe(parts.term);
  });

  it('keeps a term’s card open while its menu is, which a right-click on the card opens', () => {
    let opened: { key: string; from: Element | null } | undefined;
    const listeners = new Set<() => void>();
    const menu: TermMenu = {
      open: (key, from) => {
        opened = { key, from };
        for (const listener of listeners) listener();
        return true;
      },
      isOpen: (key, element) => opened?.key === key && opened.from === element,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const page = render(
      <OverviewDocument tree={defining('cost')} terms={{ ...shownTerms({}), menu }} />,
    );
    const use = term(page);
    expect(use.getAttribute('data-lo-term')).toBe('cost');
    focus(use);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      card()!.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(opened).toEqual({ key: 'cost', from: use });
    expect(card()?.querySelector('[aria-label="More actions for cost"]')).not.toBeNull();

    // Focus gone, the card stays while the menu's open, and its term looks it.
    act(() => use.blur());
    expect(card()).not.toBeNull();
    expect(use.className).toBe('lo-term is-active move-tint');
    act(() => {
      opened = undefined;
      for (const listener of listeners) listener();
    });
    expect(use.className).toBe('lo-term move-tint');
  });

  it('closes a term’s card at once as the term’s own menu opens, and keeps it closed meanwhile', () => {
    let opened: { key: string; from: Element | null } | undefined;
    const listeners = new Set<() => void>();
    const tell = (next: typeof opened) => {
      opened = next;
      for (const listener of listeners) listener();
    };
    const menu: TermMenu = {
      open: () => false,
      isOpen: (key, element) => opened?.key === key && opened.from === element,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const page = render(
      <OverviewDocument tree={defining('cost')} terms={{ ...shownTerms({}), menu }} />,
    );
    const use = term(page);
    vi.useFakeTimers();
    move(document.body, use);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS);
    });
    expect(card()).not.toBeNull();

    // A right-click on the term, or the menu key on it, opens its menu from the window: the card
    // goes, and the term stays tinted.
    act(() => tell({ key: 'cost', from: use }));
    expect(card()).toBeNull();
    expect(use.className).toBe('lo-term is-active move-tint');
    // The pointer resting on it doesn't bring the card back while the menu is open.
    move(use, document.body);
    move(document.body, use);
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_MS);
    });
    expect(card()).toBeNull();

    // Closed, giving focus back to the term, the card follows the term again.
    move(use, document.body);
    act(() => tell(undefined));
    expect(card()).toBeNull();
    focus(use);
    expect(card()).not.toBeNull();
  });
});

/** The commands a term's row and card run, which a test's registry records the runs of. */
const TERM_KEYS = defineCommands('terms', {
  expand: { label: 'Expand term', group: 'Review', keys: ['enter'], targets: ['term'] },
  history: { label: 'Show history', group: 'Review', keys: [], targets: ['term'] },
  accept: { label: 'Accept suggestion', group: 'Review', keys: [], targets: ['term'] },
  dismiss: { label: 'Dismiss suggestion', group: 'Review', keys: [], targets: ['term'] },
});

/** What the overview's terms run, by their ids. */
const TERM_COMMANDS = { expand: 'terms.expand', history: 'terms.history' } as const;

/** Holds a registry of `TERM_KEYS` for the test, which can't run on `refused`; lists each run. */
function heldTerms(refused: readonly string[] = []): Target[] {
  const ran: Target[] = [];
  onTestFinished(
    holdRegistry(
      new Registry({
        system: 'mac',
        commands: commandsOf(TERM_KEYS).map((each) => ({
          ...each,
          handler: {
            run: (target: Target) => void ran.push(target),
            enabled: (target: Target) =>
              target.kind === 'term' && refused.includes(target.term)
                ? 'Not in the glossary'
                : true,
          },
        })),
      }),
    ),
  );
  return ran;
}

/** Who a definition is by, as a term's byline says it. */
const by = (login: string, number: number, when: string) => ({
  by: { login },
  written: 'agent' as const,
  pull: { number },
  when,
});

/** A change to "lease" its row shows: Accept or Dismiss at work on its suggestion, or what failed. */
interface LeaseChange {
  readonly busy?: 'accept' | 'dismiss';
  readonly problem?: ReactNode;
}

/**
 * "lease", which the repo's definitions hold, and "cost", the overview's own. With `change`,
 * its suggestion has its own Accept and Dismiss.
 */
function leaseAndCost(open: boolean, change?: LeaseChange): OverviewTerms {
  return {
    ...shownTerms({
      lease: {
        source: 'store',
        name: 'lease',
        blocks: paragraph('the repo’s lease.'),
        marks: { suggestions: 1 },
        byline: by('ravi-k', 264, '3 d ago'),
        details: {
          aliases: ['leases', 'lease time'],
          suggestions: [
            {
              key: 's',
              blocks: paragraph('a lease that ends.'),
              byline: by('mona', 270, '1 h ago'),
              name: { from: 270, at: '2026-11-20T09:00:00Z' },
              busy: change?.busy,
            },
          ],
          earlier: Array.from({ length: 7 }, (_, at) => ({
            key: String(at),
            blocks: paragraph(`lease ${at}.`),
            byline: by('octocat', 200 + at, `${at + 4} d ago`),
          })),
          capped: false,
        },
      },
      cost: ownTerm('cost', false),
    }),
    expanded: (key) => open && key === 'lease',
    commands: change
      ? { ...TERM_COMMANDS, accept: 'terms.accept', dismiss: 'terms.dismiss' }
      : TERM_COMMANDS,
    problem: (key) => (key === 'lease' ? change?.problem : undefined),
    hints: (key) => [
      { command: 'terms.history', target: { kind: 'term', term: key }, label: 'History' },
    ],
  };
}

/** The uses of terms in `page`, as drawn in its text. */
const uses = (page: HTMLElement) => [...page.querySelectorAll<HTMLElement>('.lo-term')];

describe('the terms Lo finds in the text', () => {
  const NAMES: TermName[] = [
    ['lease', 'lease'],
    ['leases', 'lease'],
    ['cost', 'cost'],
  ];
  /** The repo's lease, which no overview here lists, and cost, with the names Lo finds them by. */
  const finding = (over: Partial<OverviewTerms> = {}): OverviewTerms => ({
    ...shownTerms({
      lease: {
        source: 'store',
        name: 'lease',
        blocks: paragraph('how long a bucket is held.'),
        marks: {},
      },
      cost: ownTerm('cost', false),
    }),
    names: termNames(NAMES),
    ...over,
  });
  const TO_GLOSSARY = { ...TERM_COMMANDS, inGlossary: 'terms.inGlossary' };
  const BODY = [
    'What a [cost](term:cost) is, for a lease.',
    '',
    'No more of leases.',
    '',
    'Nothing here.',
    '',
    '## Two',
    '',
    '- A **lease** again.',
    '',
    '## Glossary',
    '',
    '- **cost**: own cost, of a lease.',
    '',
  ].join('\n');

  it('are drawn as the writer’s links are, the first in each section, each a stop for Tab in the order read', () => {
    const page = render(
      <OverviewDocument tree={overview(BODY)} terms={finding({ commands: TO_GLOSSARY })} />,
    );
    const found = uses(page);
    expect(found.map((use) => use.textContent)).toEqual(['cost', 'lease', 'lease']);
    expect(new Set(found.map((use) => use.className)).size).toBe(1);
    expect(found.map((use) => [use.getAttribute('role'), use.tabIndex])).toEqual([
      ['link', 0],
      ['link', 0],
      ['link', 0],
    ]);
    // The words around them stay as written.
    expect(found[0]?.closest('p')?.textContent).toBe('What a cost is, for a lease.');
  });

  it('are stops for the block keys, as the writer’s are', () => {
    const page = render(<OverviewDocument tree={overview(BODY)} terms={finding()} />);
    const stops = [...page.querySelectorAll('[data-lo-block]')].map((block) =>
      block.getAttribute('data-lo-block'),
    );
    // The first paragraph, the list and the glossary; not the one whose section has its mention.
    expect(stops).toEqual(['2', '6', '8']);
  });

  it('with no row in the overview, go to the repo’s glossary, and say what they are', () => {
    const ran: Target[] = [];
    onTestFinished(
      holdRegistry(
        new Registry({
          system: 'mac',
          commands: commandsOf(
            defineCommands('terms', {
              inGlossary: {
                label: 'Show in glossary',
                group: 'Review',
                keys: [],
                targets: ['term'],
              },
            }),
          ).map((each) => ({ ...each, handler: { run: (target) => void ran.push(target) } })),
        }),
      ),
    );
    const follow = vi.fn<() => void>();
    const page = render(
      <OverviewDocument
        tree={overview(BODY)}
        terms={finding({ commands: TO_GLOSSARY })}
        onFollow={follow}
      />,
    );
    const [cost, lease] = uses(page);
    expect(lease?.getAttribute('aria-description')).toBe('how long a bucket is held.');
    expect(cost?.hasAttribute('aria-description')).toBe(false);
    focus(lease!);
    expect(card()?.textContent).toContain('how long a bucket is held.');
    press(lease!, 'Enter');
    click(lease!);
    expect(ran).toEqual([
      { kind: 'term', term: 'lease' },
      { kind: 'term', term: 'lease' },
    ]);
    expect(follow).not.toHaveBeenCalled();
    click(cost!);
    expect(ran).toHaveLength(2);
    expect(follow).toHaveBeenCalledOnce();
  });

  it('come once the glossary is read with the words drawn already left as they are', () => {
    const tree = overview(BODY);
    const page = render(<OverviewDocument tree={tree} terms={finding({ names: undefined })} />);
    const before = [...page.querySelectorAll('p, li')];
    expect(uses(page).map((use) => use.textContent)).toEqual(['cost']);
    const link = uses(page)[0];
    rerender(page, <OverviewDocument tree={tree} terms={finding()} />);
    expect(uses(page).map((use) => use.textContent)).toEqual(['cost', 'lease', 'lease']);
    expect(uses(page)[0]).toBe(link);
    expect([...page.querySelectorAll('p, li')]).toEqual(before);
  });

  it('are plain where the reader ignores them, with nothing for the block keys to stop at', () => {
    const terms = finding();
    const lease = { ...terms.of('lease')!, ignored: true };
    const page = render(
      <OverviewDocument
        tree={overview(BODY)}
        terms={{ ...terms, of: (key) => (key === 'lease' ? lease : terms.of(key)) }}
      />,
    );
    const plain = uses(page).filter((use) => use.textContent === 'lease');
    expect(plain.map((use) => use.className)).toEqual([
      'lo-term is-plain move-tint',
      'lo-term is-plain move-tint',
    ]);
    const stops = [...page.querySelectorAll('[data-lo-block]')];
    expect(stops.map((block) => block.getAttribute('data-lo-block'))).toEqual(['2', '8']);
  });
});

describe('a term’s row and card, with what they run', () => {
  it('expands the row of a term the repo’s definitions hold, by its chevron or its term: who it’s by, its other names, its suggestions and its earlier definitions', () => {
    const ran = heldTerms();
    const page = render(
      <OverviewDocument tree={defining('lease', 'cost')} terms={leaseAndCost(false)} />,
    );
    const chevron = (name: string) =>
      rowOf(page, name).querySelector<HTMLButtonElement>('.lo-term-row__end [aria-expanded]');
    expect(chevron('cost')).toBeNull();
    expect(rowOf(page, 'cost').querySelector('.lo-term-row__term')?.hasAttribute('role')).toBe(
      false,
    );
    click(chevron('lease')!);
    click(rowOf(page, 'lease').querySelector('.lo-term-row__term')!);
    expect(ran).toEqual([
      { kind: 'term', term: 'lease', row: true },
      { kind: 'term', term: 'lease', row: true },
    ]);

    rerender(
      page,
      <OverviewDocument tree={defining('lease', 'cost')} terms={leaseAndCost(true)} />,
    );
    const definition = rowOf(page, 'lease').querySelector('.lo-term-row__definition')!;
    expect(chevron('lease')?.getAttribute('aria-expanded')).toBe('true');
    expect(definition.textContent).toContain('ravi-k · agent-written · #264 · 3 d ago');
    expect(definition.textContent).toContain('Also written as leases, lease time');
    const [suggestions, history] = [...definition.querySelectorAll('[role="group"]')];
    expect(suggestions?.textContent).toContain('Suggestionsa lease that ends.');
    expect(suggestions?.textContent).toContain('mona · agent-written · #270 · 1 h ago');
    // Five of its earlier definitions, newest first, then the rest on asking.
    expect(history?.textContent).toContain('lease 4.');
    expect(history?.textContent).toContain('octocat · agent-written · #204 · 8 d ago');
    expect(history?.textContent).not.toContain('lease 5.');
    expect(history?.textContent).toContain('Show 2 more');
  });

  it('gives a suggestion its own Accept and Dismiss, on it by its pull request and when, busy while at work, and says in the row what failed', () => {
    const ran = heldTerms();
    const page = render(
      <OverviewDocument tree={defining('lease', 'cost')} terms={leaseAndCost(true, {})} />,
    );
    const row = () => rowOf(page, 'lease');
    // After its byline's pull request, each holding room for what it says while at work.
    const buttons = () =>
      [
        ...row().querySelector('[role="group"]')!.querySelectorAll<HTMLButtonElement>('button'),
      ].slice(1);
    expect(buttons().map((button) => button.textContent)).toEqual([
      'AcceptAccepting…',
      'DismissDismissing…',
    ]);
    click(buttons()[0]!);
    click(buttons()[1]!);
    const suggestion = { from: 270, at: '2026-11-20T09:00:00Z' };
    const offered = { kind: 'term', term: 'lease', row: true, suggestion };
    expect(ran).toEqual([offered, offered]);
    expect(row().querySelector('.lo-term-row__said')).toBeNull();

    rerender(
      page,
      <OverviewDocument
        tree={defining('lease', 'cost')}
        terms={leaseAndCost(true, { busy: 'dismiss', problem: 'Couldn’t dismiss the suggestion' })}
      />,
    );
    expect(buttons().map((button) => button.getAttribute('aria-busy'))).toEqual([null, 'true']);
    expect(row().querySelector('.lo-term-row__said')?.textContent).toBe(
      'Couldn’t dismiss the suggestion',
    );
  });

  it('gives a term’s card its foot and its suggestions’ link, which run Show history on the term', () => {
    const ran = heldTerms(['cost']);
    const page = render(
      <OverviewDocument tree={defining('lease', 'cost')} terms={leaseAndCost(false)} />,
    );
    const [lease, cost] = page.querySelectorAll<HTMLElement>('.lo-term');
    focus(lease!);
    const shown = card()!;
    const buttons = () => [...card()!.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons().map((button) => button.textContent)).toEqual([
      '#264',
      '1 suggestion',
      'History',
    ]);
    click(buttons()[1]!);
    click(buttons()[2]!);
    expect(ran).toEqual([
      { kind: 'term', term: 'lease' },
      { kind: 'term', term: 'lease' },
    ]);
    // Neither takes focus from the term.
    expect(document.activeElement).toBe(lease);
    expect(shown.querySelector('.lo-hovercard__foot')).not.toBeNull();

    // Where Show history can't run, its hint is left out, and a term with no suggestions has no
    // link.
    focus(cost!);
    expect(buttons().map((button) => button.textContent)).toEqual([]);
  });
});

describe('tabs', () => {
  it('switches with ← and →, Home and End, the tab shown taking focus, its panel alone shown', () => {
    const page = render(
      <OverviewDocument
        tree={overview(
          ':::tabs\n:::tab One\nFirst.\n:::\n:::tab Two\nSecond.\n:::\n:::tab Three\nThird.\n:::\n:::\n',
        )}
      />,
    );
    const tabs = [...page.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const shown = () => ({
      selected: tabs.map((tab) => tab.getAttribute('aria-selected')),
      focusable: tabs.map((tab) => tab.tabIndex),
      panels: [...page.querySelectorAll<HTMLElement>('[role="tabpanel"]')]
        .filter((panel) => !panel.hidden)
        .map((panel) => panel.textContent),
    });
    expect(shown()).toEqual({
      selected: ['true', 'false', 'false'],
      focusable: [0, -1, -1],
      panels: ['First.'],
    });
    focus(tabs[0]!);
    press(tabs[0]!, 'ArrowRight');
    expect(shown().panels).toEqual(['Second.']);
    expect(document.activeElement).toBe(tabs[1]);
    press(tabs[1]!, 'ArrowRight');
    press(tabs[2]!, 'ArrowRight');
    expect(shown().panels).toEqual(['First.']);
    press(tabs[0]!, 'ArrowLeft');
    expect(shown()).toEqual({
      selected: ['false', 'false', 'true'],
      focusable: [-1, -1, 0],
      panels: ['Third.'],
    });
    press(tabs[2]!, 'Home');
    expect(document.activeElement).toBe(tabs[0]);
    press(tabs[0]!, 'End');
    expect(document.activeElement).toBe(tabs[2]);
    // A modified arrow is a key of Lo's own.
    press(tabs[2]!, 'ArrowLeft', { altKey: true });
    expect(shown().panels).toEqual(['Third.']);
    click(tabs[1]!);
    expect(shown().panels).toEqual(['Second.']);

    // Each tab names its panel, and each panel its tab.
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!);
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
    }
  });
});

describe('folds', () => {
  it('opens and closes with ⏎ on its title, closed to start, as “More detail”', () => {
    const page = render(<OverviewDocument tree={overview(':::fold Why not\nBecause.\n:::\n')} />);
    const fold = page.querySelector('details')!;
    const summary = fold.querySelector('summary')!;
    expect(fold.open).toBe(false);
    expect(summary.textContent).toBe('Why notMore detail');
    focus(summary);
    press(summary, 'Enter');
    expect(fold.open).toBe(true);
    expect(fold.querySelector('.lo-fold__body')?.textContent).toBe('Because.');
    press(summary, 'Enter');
    expect(fold.open).toBe(false);
  });

  it('draws a fold inside tabs as a fold too', () => {
    const page = render(
      <OverviewDocument
        tree={overview(
          ':::tabs\n:::tab One\n:::fold Why\nBecause.\n:::\n:::\n:::tab Two\nB.\n:::\n:::\n',
        )}
      />,
    );
    expect(page.querySelector('[role="tabpanel"] details.lo-fold .lo-fold__kind')).not.toBeNull();
  });
});

/** The overview's allowlist: the renderer's, and what the document draws around it. */
const DOCUMENT: Readonly<Record<string, readonly string[]>> = {
  div: [
    'role',
    'id',
    'aria-labelledby',
    'hidden',
    'data-lo-block',
    'tabindex',
    'data-lo-glossary',
    'data-lo-term-row',
    'data-lo-term',
    'data-key-scope',
  ],
  nav: ['aria-label'],
  article: [],
  button: ['type', 'role', 'id', 'aria-selected', 'aria-controls', 'aria-current', 'tabindex'],
  figure: [],
  figcaption: [],
  b: [],
  span: [
    'role',
    'id',
    'tabindex',
    'aria-describedby',
    'aria-hidden',
    'data-lo-term',
    'data-lo-stop',
  ],
  details: ['data-lo-block'],
  kbd: ['aria-hidden'],
  // The shapes of Lo's own icons, as `Icon` draws them, beside the paths the renderer's have.
  circle: ['cx', 'cy', 'r'],
};

function allowed(element: string, attribute?: string): boolean {
  const extra = Object.hasOwn(DOCUMENT, element) ? DOCUMENT[element] : undefined;
  if (attribute === undefined)
    return Object.hasOwn(MARKDOWN_ELEMENTS, element) || extra !== undefined;
  return isMarkdownAttribute(element, attribute) || (extra?.includes(attribute) ?? false);
}

/**
 * What a term's card may hold: text and its inline marks, with classes, links that take no focus,
 * and hidden key caps.
 */
const CARD: Readonly<Record<string, readonly string[]>> = {
  div: [],
  a: ['role', 'tabindex', 'aria-description'],
  span: [],
  strong: [],
  em: [],
  del: [],
  code: [],
  br: [],
  sub: [],
  sup: [],
  kbd: ['aria-hidden'],
};

function cardAllowed(element: string, attribute?: string): boolean {
  if (!Object.hasOwn(CARD, element)) return false;
  return attribute === undefined || attribute === 'class' || CARD[element]!.includes(attribute);
}

/**
 * Opens each term's card in `page` in turn, by focus, and lists what any holds that the card's
 * allowlist lacks.
 */
function cardsHold(page: HTMLElement): string[] {
  const found: string[] = [];
  for (const use of page.querySelectorAll<HTMLElement>('.lo-term')) {
    focus(use);
    const shown = card();
    if (!shown) {
      found.push(`no card for ${use.textContent}`);
      continue;
    }
    found.push(...disallowed(shown, cardAllowed));
    act(() => use.blur());
  }
  return found;
}

describe('hostile overviews', () => {
  const hostile = new URL('hostile/', ARTIFACTS);
  const folders = readdirSync(hostile).filter((name) => {
    try {
      return statSync(new URL(`${name}/artifact.md`, hostile)).isFile();
    } catch {
      return false;
    }
  });

  it('there are some', () => {
    expect(folders.length).toBeGreaterThanOrEqual(8);
  });

  it.each(folders)('%s draws only what the allowlist has, and loads and runs nothing', (name) => {
    const page = render(<OverviewDocument tree={fixture(`hostile/${name}`)} />);
    const article = page.querySelector('.lo-ov')!;
    expect(disallowed(article, allowed)).toEqual([]);
    expect(article.querySelectorAll('[id]').length).toBe(
      article.querySelectorAll('[id^="lo-md"]').length,
    );
    expect(cardsHold(page)).toEqual([]);
  });

  const markdown = readdirSync(HOSTILE_MARKDOWN).filter((name) => name.endsWith('.md'));
  it.each(markdown)('Markdown’s %s, as an overview, does the same', (name) => {
    const source = readFileSync(new URL(name, HOSTILE_MARKDOWN), 'utf8');
    const page = render(
      <OverviewDocument tree={parseArtifact(`${HEADER}## tl;dr\n\nA.\n\n${source}`).tree} />,
    );
    expect(disallowed(page, allowed)).toEqual([]);
    expect(cardsHold(page)).toEqual([]);
  });

  it('opens a card for every term in the hostile terms overview', () => {
    const page = render(<OverviewDocument tree={fixture('hostile/terms')} />);
    expect(page.querySelectorAll('.lo-term').length).toBeGreaterThan(0);
  });

  it('a term whose key is an object’s own name is still only a term', () => {
    const page = render(<OverviewDocument tree={fixture('hostile/terms')} />);
    focus(page.querySelector<HTMLElement>('.lo-term')!);
    expect(document.querySelector('.lo-hovercard')?.textContent).toContain('not an object');
  });
});

describe('styles', () => {
  it('uses only utilities Lo’s stylesheet has, and the design’s own classes', async () => {
    const tree = fixture('valid/example');
    const ignored: TermShown = {
      source: 'overview',
      name: 'bucket',
      blocks: [],
      marks: {},
      ignored: true,
    };
    const markup = [
      renderToStaticMarkup(<OverviewDocument tree={tree} focused={1} />),
      // A term the reader ignores, and the Ignored group.
      renderToStaticMarkup(
        <OverviewDocument tree={tree} terms={shownTerms({ bucket: ignored })} />,
      ),
    ].join('');
    const classes = [
      ...new Set(
        [...markup.matchAll(/class="([^"]*)"/g)].flatMap(([, value]) => (value ?? '').split(/\s+/)),
      ),
    ].filter((name) => name !== '' && !name.startsWith('lo-') && name !== 'is-focused');
    const css = await buildCss(classes);
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
    expect(markup).not.toMatch(/\sstyle=|<style/);
  });

  it('keeps prose’s spacing around a prose block, and a fold’s rules edge to edge, under the utilities', async () => {
    const css = await buildCss([]);
    const components = /@layer components \{\n([^]*?)\n\}\n/.exec(css)?.[1] ?? '';
    expect(components).toMatch(/\.lo-prose > \* \+ \.lo-block--prose\s*\{\s*margin-top: 14px;/);
    expect(components).toMatch(/\.lo-prose > h2 \+ \.lo-block--prose\s*\{\s*margin-top: 12px;/);
    expect(components).toMatch(/\.lo-block--fold\s*\{\s*border-radius: 0;/);
    expect(components).toMatch(
      /\.lo-block--fold\.is-focused > summary > \.lo-block__hints\s*\{\s*display: flex;/,
    );
    expect(components).toMatch(/\.lo-popover\s*\{[^}]*var\(--lo-bg-overlay\)/);
  });
});

/** What `Tab` can reach on the page. */
function tabbable(): Element[] {
  return [...document.querySelectorAll('[tabindex="0"], a[href], button, summary')];
}

/** The glossary block of `tree`. */
function glossaryOf(tree: OverviewTree): GlossaryBlock {
  const found = tree.blocks.find((block): block is GlossaryBlock => block.kind === 'glossary');
  if (!found) throw new Error('The overview has no glossary.');
  return found;
}

/** The paragraphs of an overview whose tl;dr is followed by `markdown`, findings or none. */
function paragraphsOf(markdown: string): OverviewBlock[] {
  return parseArtifact(`${HEADER}## tl;dr\n\nWhat it does.\n\n${markdown}`).tree.blocks.filter(
    (block) => block.kind === 'paragraph',
  );
}

/** The link in `page` whose text is `words`. */
function linkSaying(page: HTMLElement, words: string): HTMLElement {
  const found = [...page.querySelectorAll<HTMLElement>('a')].find(
    (each) => each.textContent === words,
  );
  if (!found) throw new Error(`No link says ${words}.`);
  return found;
}

/** The pointer moving from `from` onto `to`, as the browser tells React. */
function move(from: Element, to: Element): void {
  act(() => {
    from.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: to }));
    to.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: from }));
  });
}

/** A focused block's chip, each hint as its keys and words. */
function hints(block: Element): string[] {
  return [...block.querySelectorAll('.lo-block__hints button')].map(
    (button) => button.textContent ?? '',
  );
}
