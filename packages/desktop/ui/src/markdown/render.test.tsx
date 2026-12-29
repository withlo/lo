// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import syntax from '@lo/design/syntax.json' with { type: 'json' };
import {
  CODE_TOKENS,
  githubTree,
  markdownTree,
  type Block,
  type Code,
  type Image,
  type Inline,
  type Plain,
  type Tree,
} from '@lo/markdown';

import { act } from 'react';

import { buildCss, hasRule } from '../../scripts/stylesheet.ts';
import { cleanUp, click, disallowed, ids, press, render, rerender } from '../../test/dom.ts';
import { CopyRoute } from '../CopyButton.tsx';
import { Icon } from '../Icon.tsx';
import type { IconName } from '../icons.ts';
import {
  Anchors,
  drawBlock,
  isMarkdownAttribute,
  Markdown,
  MarkdownBlocks,
  MARKDOWN_ELEMENTS,
  MarkdownProvider,
  MAX_IMAGES,
  type Followed,
  type MarkdownExtension,
  type Rendering,
} from './index.ts';
import { MOST_PIECES } from './shares.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(cleanUp);

// The base is named first: under jsdom, Vite rewrites `new URL('…', import.meta.url)` into an
// address on its dev server.
const here = import.meta.url;
const HOSTILE = new URL('../../../../../testing/fixtures/markdown/hostile/', here);
const GITHUB = new URL('../../../../../testing/fixtures/markdown/github/', here);
const OPTIONS = {
  page: 'https://github.com/octo/repo/pull/1',
  repo: { owner: 'octo', name: 'repo' },
};

function tree(blocks: Block[], notes: Tree['notes'] = []): Tree {
  return { blocks, notes, diagnostics: [] };
}

/** Where a video attached to a comment is. */
const RECORDING = 'https://github.com/user-attachments/assets/10f5a79c-9ad3-477f-8012-74f2521d8193';

const text = (value: string): Inline => ({ kind: 'text', value });
const paragraph = (...children: Inline[]): Block => ({ kind: 'paragraph', children });

/** One of each block, so a kind `@lo/markdown` adds fails to compile here until it has a sample. */
const BLOCKS: { [K in Block['kind']]: Extract<Block, { kind: K }> } = {
  paragraph: { kind: 'paragraph', children: [text('A paragraph.')] },
  heading: { kind: 'heading', level: 3, anchor: 'a-heading', children: [text('A heading')] },
  quote: { kind: 'quote', children: [paragraph(text('Quoted.'))] },
  alert: { kind: 'alert', type: 'warning', children: [paragraph(text('Careful.'))] },
  list: {
    kind: 'list',
    ordered: true,
    start: 3,
    tight: true,
    items: [
      { children: [paragraph(text('Third'))] },
      { checked: true, children: [paragraph(text('Done'))] },
      { checked: false, children: [paragraph(text('Not done'))] },
    ],
  },
  code: {
    kind: 'code',
    language: 'ts',
    text: 'const a = 1;\nconst b = 2;',
    tokens: [0, 5, CODE_TOKENS.indexOf('keyword')],
  },
  table: {
    kind: 'table',
    align: ['left', 'right'],
    head: [[text('Name')], [text('Count')]],
    rows: [[[text('apples')], [text('3')]]],
  },
  rule: { kind: 'rule' },
  details: {
    kind: 'details',
    open: false,
    summary: [text('More')],
    children: [paragraph(text('Behind the title.'))],
  },
  suggestion: { kind: 'suggestion', text: 'return 1;' },
  footnotes: {
    kind: 'footnotes',
    items: [{ name: 'note', number: 1, children: [paragraph(text('The note.'))] }],
  },
};

/** One of each inline node. */
const INLINES: { [K in Inline['kind']]: Extract<Inline, { kind: K }> } = {
  text: { kind: 'text', value: 'plain' },
  strong: { kind: 'strong', children: [text('strong')] },
  emphasis: { kind: 'emphasis', children: [text('emphasis')] },
  strike: { kind: 'strike', children: [text('struck')] },
  inlineCode: { kind: 'inlineCode', value: 'code()' },
  link: {
    kind: 'link',
    target: { kind: 'web', url: 'https://example.com/' },
    children: [text('a link')],
  },
  image: { kind: 'image', url: 'https://camo.githubusercontent.com/a', alt: 'a picture' },
  video: { kind: 'video', url: RECORDING, name: 'demo.mp4' },
  break: { kind: 'break' },
  sub: { kind: 'sub', children: [text('sub')] },
  sup: { kind: 'sup', children: [text('sup')] },
  kbd: { kind: 'kbd', children: [text('Ctrl')] },
  mention: { kind: 'mention', name: 'octocat', url: 'https://github.com/octocat' },
  footnoteReference: { kind: 'footnoteReference', name: 'note', number: 1 },
};

function everyKind(): Tree {
  return tree([...Object.values(BLOCKS), paragraph(...Object.values(INLINES))]);
}

describe('Markdown', () => {
  it('draws every kind of block and inline node as its own element', () => {
    const page = render(<Markdown tree={everyKind()} />);
    const expected: Record<Block['kind'], string> = {
      paragraph: 'p',
      heading: 'h3',
      quote: 'blockquote',
      alert: 'div[role="note"]',
      list: 'ol[start="3"]',
      code: 'pre > code',
      table: 'table th.text-right',
      rule: 'hr',
      details: 'details.lo-fold > summary',
      suggestion: 'div > p + pre > code > ins',
      footnotes: 'section[aria-label="Footnotes"] li',
    };
    expect(missing(page, expected)).toEqual([]);
    const inline: Record<Inline['kind'], string> = {
      text: 'p',
      strong: 'strong',
      emphasis: 'em',
      strike: 'del',
      inlineCode: 'p > code',
      link: 'a[role="link"]',
      image: 'a[role="link"]',
      video: 'a[role="link"]',
      break: 'br',
      sub: 'sub',
      sup: 'sup',
      kbd: 'kbd',
      mention: 'a[role="link"]',
      footnoteReference: 'sup > a[aria-label="Footnote 1"]',
    };
    expect(missing(page, inline)).toEqual([]);
    const words = page.textContent;
    for (const word of ['A paragraph.', 'Quoted.', 'Warning', 'Careful.', 'Third', 'apples']) {
      expect(words).toContain(word);
    }
    expect(words).toContain('a picture');
    expect(words).toContain('demo.mp4');
    expect(words).toContain('@octocat');
    expect(page.querySelector('pre')?.textContent).toBe('const a = 1;\nconst b = 2;');
    expect(page.querySelector('p + pre ins > span:last-child')?.textContent).toBe('return 1;');
    // A task's mark says whether it's done, in words.
    expect(
      [...page.querySelectorAll('li [role="img"]')].map((mark) => mark.getAttribute('aria-label')),
    ).toEqual(['Done', 'Not done']);
  });

  it('draws real Markdown, as GitHub writes it, in Lo’s own elements only', () => {
    const made = markdownTree(readFileSync(new URL('constructs.md', GITHUB), 'utf8'), OPTIONS);
    const page = render(<Markdown tree={made} />);
    expect(page.querySelectorAll('*').length).toBeGreaterThan(50);
    expect(disallowed(page.firstElementChild!, allowed)).toEqual([]);
  });

  it('starts each of GitHub’s alerts with its icon, then its word, from GitHub’s HTML and from Markdown', () => {
    const markdown = readFileSync(new URL('constructs.md', GITHUB), 'utf8');
    const html = readFileSync(new URL('constructs.html', GITHUB), 'utf8');
    // Lucide's nearest to GitHub's octicons: info, light-bulb, report, alert and stop.
    const expected: [word: string, icon: IconName, tone: string][] = [
      ['Note', 'info', 'text-info'],
      ['Tip', 'lightbulb', 'text-success'],
      ['Important', 'message-square-exclamation-point', 'text-important'],
      ['Warning', 'triangle-exclamation-point', 'text-warning'],
      ['Caution', 'octagon-exclamation-point', 'text-danger'],
    ];
    for (const made of [markdownTree(markdown, OPTIONS), githubTree({ html, markdown }, OPTIONS)]) {
      const page = render(<Markdown tree={made} />);
      const titles = [...page.querySelectorAll('div[role="note"] > p:first-child')];
      // The icon is hidden from screen readers, which hear the word beside it.
      expect(
        titles.map((title) => [
          title.textContent,
          title.firstElementChild?.outerHTML,
          // The icon and the word are in the alert's tone, which never shows without them, and
          // so is its box: Important is GitHub's purple, apart from Note's blue.
          [...title.classList].find((name) =>
            /^text-(info|success|important|warning|danger)$/.test(name),
          ),
          [...(title.parentElement?.classList ?? [])].filter((name) => /^(bg|border)-/.test(name)),
        ]),
      ).toEqual(
        expected.map(([word, icon, tone]) => {
          const status = tone.replace('text-', '');
          return [
            word,
            renderToStaticMarkup(<Icon name={icon} size={16} />),
            tone,
            [`border-${status}-border`, `bg-${status}-bg`],
          ];
        }),
      );
      expect(disallowed(page.firstElementChild!, allowed)).toEqual([]);
    }
  });

  it('draws a code block across the post’s width, as code in a comment is set', () => {
    const page = render(
      <Markdown tree={tree([{ kind: 'code', text: 'const a = 1;', language: 'ts' }])} />,
    );
    const block = page.querySelector('pre');
    // Only prose keeps to the read measure.
    expect(block?.className).not.toContain('max-w-');
    expect(block?.querySelector('code')?.className).toContain('code-small');
  });

  it('colors code as its tree says, saying all it says, and only that', () => {
    const [keyword, string] = ['keyword', 'string'].map((name) =>
      CODE_TOKENS.findIndex((each) => each === name),
    );
    const code: Code = {
      kind: 'code',
      text: 'if x == "a" ',
      tokens: [0, 2, keyword!, 8, 11, string!],
    };
    const page = render(<Markdown tree={tree([code])} />);
    expect(page.querySelector('code')?.textContent).toBe(code.text);
    expect(
      [...page.querySelectorAll('code > span')].map((each) => [each.textContent, each.className]),
    ).toEqual([
      ['if', 'lo-syn-keyword'],
      ['"a"', 'lo-syn-string'],
    ]);
  });

  it('has a class in the design for each thing a stretch of code can be', () => {
    expect(CODE_TOKENS.filter((token) => !syntax.includes(token))).toEqual([]);
  });

  it('draws code with much to color plain first, and colors it in place', () => {
    const words = 500;
    const tokens = Array.from({ length: words }, (_, at) => [3 * at, 3 * at + 2, 0]).flat();
    const many: Code = { kind: 'code', text: 'if '.repeat(words), tokens };
    const first = (code: Code) => renderToStaticMarkup(<Markdown tree={tree([code])} />);
    expect(first(many)).not.toContain('lo-syn-');
    expect(first({ ...many, tokens: tokens.slice(0, 300) })).toContain('lo-syn-');
    const page = render(<Markdown tree={tree([many])} />);
    expect(page.querySelectorAll('code > span')).toHaveLength(words);
    expect(page.querySelector('code')?.textContent).toBe(many.text);
    // Read again, saying the same, it's never plain between.
    const word = page.querySelector('code > span');
    rerender(page, <Markdown tree={tree([{ ...many }])} />);
    expect(page.querySelector('code > span')).toBe(word);
    // What comes at once is counted over the post, and a block that's few can still be part of it.
    const few = { ...many, tokens: tokens.slice(0, 900) };
    const post = renderToStaticMarkup(<Markdown tree={tree([few, { ...few }, BLOCKS.code])} />);
    expect(post.match(/lo-syn-\w+/g)).toHaveLength(301);
  });

  it('draws the first lines of a post’s diffs as lines, and the rest of them as text', () => {
    const half = MOST_PIECES / 2;
    const diff: Code = { kind: 'code', language: 'diff', text: '+a\n'.repeat(half) };
    const page = render(<Markdown tree={tree([diff, { ...diff }, { ...diff }])} />);
    const blocks = [...page.querySelectorAll('pre > code')];
    expect(blocks.map((each) => each.querySelectorAll('ins > span').length)).toEqual([
      half,
      half,
      0,
    ]);
    expect(blocks[2]?.textContent).toBe(diff.text.trimEnd());
  });

  it('shows what nobody sees in code, a mark for each, and copies it as it’s written', async () => {
    const written = 'a\u202Eb';
    const copied: string[] = [];
    const page = render(
      <CopyRoute copy={async (words) => void copied.push(words)}>
        <Markdown
          tree={tree([
            { kind: 'code', text: written, tokens: [0, 2, 0] },
            { kind: 'code', language: 'diff', text: `+${written}` },
            { kind: 'suggestion', text: written },
          ])}
        />
      </CopyRoute>,
    );
    for (const block of page.querySelectorAll('pre')) {
      const mark = block.querySelector('[role="img"]');
      expect(mark?.getAttribute('aria-label')).toBe('U+202E right-to-left override');
      expect(block.textContent).toMatch(/aU\+202Eb$/);
    }
    await act(async () => {
      page.querySelector<HTMLElement>('button')!.click();
    });
    expect(copied).toEqual([written]);
    expect(disallowed(page.firstElementChild!, allowed)).toEqual([]);
    // More than may be drawn are text, so no comment can fill the page with them.
    const many = render(<Markdown tree={tree([{ kind: 'code', text: '\u200B'.repeat(9_000) }])} />);
    expect(many.querySelectorAll('[role="img"]')).toHaveLength(MOST_PIECES);
    expect(many.textContent).toContain('‹U+200B›‹U+200B›');
  });

  it('draws code a permalink is to under a link to it, with its lines’ numbers', () => {
    const code: Code = {
      kind: 'code',
      text: 'if (x) {\n\n  y()',
      from: { url: 'https://github.com/o/r/blob/0123abc/a.ts#L7-L9', file: 'r/a.ts', line: 7 },
    };
    const follow = vi.fn<(target: Followed) => void>();
    const page = render(<Markdown tree={tree([code])} onFollow={follow} />);
    const link = page.querySelector<HTMLElement>('[role="link"]')!;
    expect(link.textContent).toBe('r/a.ts');
    // Where there's no room for all of it, its folders are cut.
    expect([...link.children].map((each) => each.textContent)).toEqual(['r/', 'a.ts']);
    act(() => link.click());
    expect(follow.mock.calls[0]?.[0]).toEqual({ kind: 'web', url: code.from!.url });
    expect(page.textContent).toContain('lines 7–9');
    // The numbers are no part of the code, to a screen reader or a drag.
    const numbers = page.querySelector('pre > [aria-hidden="true"]')!;
    expect(numbers.textContent).toBe('7\n8\n9');
    expect(numbers.classList).toContain('select-none');
    expect(page.querySelector('code')?.textContent).toBe(code.text);
    // Whoever shows the document can put its own name there, in place of the link or around it.
    const named = render(<Markdown tree={tree([code])} extension={NAMED} />);
    expect(named.querySelector('b [role="link"]')?.textContent).toBe('r/a.ts');
    const one: Code = { ...code, text: 'x', from: { ...code.from!, commit: '0123abc' } };
    expect(render(<Markdown tree={tree([one])} />).textContent).toContain('line 7 · 0123abc');
    // Of a page Lo wouldn't open, it's the name alone.
    const nowhere = render(<Markdown tree={tree([{ ...code, from: { file: 'r/a.ts' } }])} />);
    expect(nowhere.querySelector('[role="link"], pre > [aria-hidden]')).toBeNull();
    expect(nowhere.textContent).toContain('r/a.ts');
  });

  it('draws a diff as the diff draws a change, the lines that changed together as one', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@\n kept\n\n--- gone\n+new\n+newer\n';
    const page = render(<Markdown tree={tree([{ kind: 'code', language: 'diff', text: diff }])} />);
    const runs = [...page.querySelectorAll('code > *')];
    const looks = ['text-fg-muted', 'bg-diff-add-bg', 'bg-diff-del-bg'];
    expect(
      runs.map((run) => [
        run.localName,
        run.textContent,
        looks.find((look) => run.classList.contains(look)),
      ]),
    ).toEqual([
      ['span', '--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@', 'text-fg-muted'],
      ['span', ' kept\n', undefined],
      ['del', '--- gone', 'bg-diff-del-bg'],
      ['ins', '+new\n+newer', 'bg-diff-add-bg'],
    ]);
    // An empty line has a line's height.
    expect(runs[1]?.querySelector('br')).not.toBeNull();
    // A screen reader hears `del` and `ins` in place of the signs.
    expect(runs[3]?.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  });

  it('copies a code block as it’s written, and offers it only where a press can', async () => {
    const copied: string[] = [];
    const copy = async (words: string) => void copied.push(words);
    const code: Code = { kind: 'code', language: 'ts', text: 'const a = 1;', tokens: [0, 5, 0] };
    const page = render(
      <CopyRoute copy={copy}>
        <Markdown tree={tree([code])} />
      </CopyRoute>,
    );
    await act(async () => {
      page.querySelector<HTMLElement>('button')!.click();
    });
    expect(copied).toEqual(['const a = 1;']);
    expect(page.querySelector('[role="status"]')?.textContent).toBe('Copied');
    // In a copy of text, as a term's hover card has, and on a surface that takes no focus.
    const quiet = (change: Partial<Rendering>) => {
      const rendering: Rendering = {
        anchors: new Anchors('q-', [code]),
        follow: () => undefined,
        extension: {},
        interactive: true,
        ...change,
      };
      return render(
        <MarkdownProvider rendering={rendering}>{drawBlock(code, rendering)}</MarkdownProvider>,
      );
    };
    expect(quiet({}).querySelectorAll('button')).toHaveLength(1);
    expect(quiet({ interactive: false }).querySelector('button')).toBeNull();
    expect(quiet({ focusable: false }).querySelector('button')).toBeNull();
  });

  it('draws a suggested change as the diff does: the lines it replaces over the lines it suggests', () => {
    const page = render(
      <Markdown
        tree={tree([{ kind: 'suggestion', text: 'return 2;\nreturn 3;', removed: 'return 1;' }])}
      />,
    );
    expect(page.querySelector('p')?.textContent).toBe('Suggested change');
    // One block, the pair with the code view's room over and under.
    expect(page.querySelectorAll('pre')).toHaveLength(1);
    expect(page.querySelector('pre')?.className).toContain('py-8');
    expect(page.querySelector('pre > code')?.className).toContain('suggestion-lines');
    expect(lines(page.querySelector('del'))).toEqual([['−', 'return 1;']]);
    expect(lines(page.querySelector('ins'))).toEqual([
      ['+', 'return 2;'],
      ['+', 'return 3;'],
    ]);
    const [sign, line] = [...page.querySelector('del')!.children];
    expect(line?.className).toContain('bg-diff-del-bg');
    expect(page.querySelector('ins > span:last-child')?.className).toContain('bg-diff-add-bg');
    // The signs are the diff's, which a screen reader doesn't hear: `del` and `ins` say it.
    expect(sign?.getAttribute('aria-hidden')).toBe('true');
    expect(sign?.className).toContain('text-diff-del-fg');
    expect(disallowed(page.firstElementChild!, allowed)).toEqual([]);
  });

  it('draws the lines a suggested change replaces from where the comment is, for a tree without them', () => {
    const suggestion = tree([{ kind: 'suggestion', text: 'return 2;' }]);
    const page = render(<Markdown tree={suggestion} replaced="return 1;" />);
    expect(lines(page.querySelector('del'))).toEqual([['−', 'return 1;']]);
    expect(lines(page.querySelector('ins'))).toEqual([['+', 'return 2;']]);
    // GitHub's own drawing says what it replaces, and that's what shows.
    const drawnByGithub = tree([{ kind: 'suggestion', text: 'return 2;', removed: 'return 0;' }]);
    const github = render(<Markdown tree={drawnByGithub} replaced="return 1;" />);
    expect(lines(github.querySelector('del'))).toEqual([['−', 'return 0;']]);
    // With nothing to say what it replaces, it's the lines it suggests alone.
    const alone = render(<Markdown tree={suggestion} />);
    expect(alone.querySelector('del')).toBeNull();
    expect(lines(alone.querySelector('ins'))).toEqual([['+', 'return 2;']]);
  });

  it('keeps the newlines of text that stands in for what Lo doesn’t show as line breaks', () => {
    const page = render(<Markdown tree={tree([paragraph(text('one\ntwo\nthree'))])} />);
    expect(page.querySelector('p')?.innerHTML).toBe('one<br>two<br>three');
  });

  it('sets text only as text', () => {
    const page = render(
      <Markdown
        tree={tree([
          paragraph(text('<img src=x onerror=alert(1)>'), { kind: 'inlineCode', value: '<b>' }),
        ])}
      />,
    );
    expect(page.querySelector('img, b')).toBeNull();
    expect(page.querySelector('p')?.textContent).toBe('<img src=x onerror=alert(1)><b>');
  });

  it('says how the text is shown when it was cut or flattened', () => {
    const page = render(
      <Markdown tree={tree([paragraph(text('A.'))], ['cut', 'deep', 'nodes'])} />,
    );
    expect([...page.querySelectorAll('[role="note"]')].map((note) => note.textContent)).toEqual([
      'Only the start shown',
      'Deepest parts shown as plain text',
      'Rest shown as plain text',
    ]);
  });

  it('refuses a kind of node it doesn’t know, rather than drawing it', () => {
    const rendering: Rendering = {
      anchors: new Anchors('lo-mdtest', []),
      follow: () => undefined,
      extension: {},
      interactive: true,
    };
    // Nodes no tree holds, as a tree that came across from another process might.
    const node: Block = JSON.parse('{"kind":"script","children":[]}');
    expect(() => drawBlock(node, rendering)).toThrow(/"script"/);
    const inline = paragraph(JSON.parse('{"kind":"iframe"}'));
    expect(() => renderToStaticMarkup(<Markdown tree={tree([inline])} />)).toThrow(/"iframe"/);
  });
});

/** Puts a name of its own over code shown in place of a link to it, around the link. */
const NAMED: MarkdownExtension<Plain> = {
  source: (from, link) => (
    <b>
      {from.line} {link}
    </b>
  ),
};

/** A suggested change's lines, in `group`, its `del` or `ins`, each as its sign and its text. */
function lines(group: Element | null | undefined): string[][] {
  const [signs = [], code = []] = [...(group?.children ?? [])].map((each) =>
    each.textContent.split('\n'),
  );
  return signs.map((sign, at) => [sign, code[at] ?? '']);
}

/** `blocks` drawn as markup, under a rendering with `rendering`'s settings. */
function drawn(blocks: Block[], rendering: Partial<Rendering>): string {
  return renderToStaticMarkup(
    <MarkdownProvider
      rendering={{
        anchors: new Anchors('lo-mdtest', blocks),
        follow: () => undefined,
        extension: {},
        interactive: true,
        ...rendering,
      }}
    >
      <MarkdownBlocks blocks={blocks} />
    </MarkdownProvider>,
  );
}

describe('reading direction', () => {
  const blocks = [BLOCKS.paragraph, BLOCKS.heading, BLOCKS.quote, BLOCKS.list];

  it('leaves each paragraph to read as its place does, unless asked', () => {
    expect(drawn(blocks, {})).not.toContain('dir=');
  });

  it('lets each paragraph and heading take its direction from its own text, when asked', () => {
    const markup = drawn(blocks, { dir: 'auto' });
    // A paragraph of its own and one in a quote, the heading, and each item of a tight list, which
    // holds its paragraph's text itself: all of them and nothing else.
    expect(markup.match(/<p dir="auto"/g)).toHaveLength(2);
    expect(markup.match(/<h3 [^>]*dir="auto"/g)).toHaveLength(1);
    expect(markup.match(/<li dir="auto"/g)).toHaveLength(3);
    expect(markup.match(/dir="auto"/g)).toHaveLength(6);
    // As a post's text does.
    expect(render(<Markdown tree={tree(blocks)} />).querySelectorAll('[dir="auto"]')).toHaveLength(
      6,
    );
  });

  it('allows the attribute on a paragraph, a heading and a list item, and no other', () => {
    expect(isMarkdownAttribute('p', 'dir')).toBe(true);
    expect(isMarkdownAttribute('h1', 'dir')).toBe(true);
    expect(isMarkdownAttribute('li', 'dir')).toBe(true);
    expect(isMarkdownAttribute('td', 'dir')).toBe(false);
  });
});

describe('where nothing can be followed', () => {
  const blocks = [
    BLOCKS.heading,
    BLOCKS.footnotes,
    paragraph(INLINES.link, INLINES.footnoteReference),
  ];

  it('gives no heading or footnote a tabindex, since nothing moves focus to one, and a click can’t', () => {
    expect(drawn(blocks, { interactive: false })).not.toContain('tabindex');
    // Where links can be followed, they're what focus moves to.
    const markup = drawn(blocks, { interactive: true });
    expect(markup).toContain('<h3 id="lo-mdtest-a0" tabindex="-1">');
    expect(markup).toContain('tabindex="-1" class="space-y-6"');
  });
});

function followed() {
  const onFollow = vi.fn<(target: Followed, from: Element) => void>();
  const link = (url: string, words: string): Inline => ({
    kind: 'link',
    target: { kind: 'web', url },
    children: [text(words)],
  });
  const page = render(
    <Markdown
      tree={tree([
        paragraph(
          link('https://example.com/a', 'secure'),
          text(' '),
          link('http://example.com/b', 'plain'),
          link('http://localhost:3000/', 'local'),
        ),
        paragraph({
          kind: 'image',
          url: 'https://user-images.githubusercontent.com/1/a.png',
          alt: '',
        }),
      ])}
      onFollow={onFollow}
    />,
  );
  return { page, onFollow };
}

/** A link to `url`, its text the address. */
const web = (url: string): Inline => ({
  kind: 'link',
  target: { kind: 'web', url },
  children: [text(url)],
});

describe('links', () => {
  it('hands a page to whoever shows the text, by a click or ⏎, and has no address', () => {
    const { page, onFollow } = followed();
    const links = [...page.querySelectorAll('a')];
    expect(links.map((link) => link.textContent)).toEqual(['secure', 'plain', 'local', 'Image']);
    click(links[0]!);
    press(links[0]!, 'Enter');
    // A plain http:// one is handed over as what it opens, or as the address to copy.
    click(links[1]!);
    click(links[2]!);
    expect(onFollow.mock.calls.map(([target]) => target)).toEqual([
      { kind: 'web', url: 'https://example.com/a' },
      { kind: 'web', url: 'https://example.com/a' },
      { kind: 'web', url: 'https://example.com/b' },
      { kind: 'web', url: 'http://localhost:3000' },
    ]);
    expect(onFollow.mock.calls[0]?.[1]).toBe(links[0]);
    // An image shows as a link to itself, and loads nothing.
    click(links[3]!);
    expect(onFollow).toHaveBeenLastCalledWith(
      { kind: 'web', url: 'https://user-images.githubusercontent.com/1/a.png' },
      links[3],
    );
    expect(page.querySelector('[href], [src], img')).toBeNull();
    // Links take focus, and say they're links.
    expect(links.every((link) => link.tabIndex === 0 && link.getAttribute('role') === 'link')).toBe(
      true,
    );
  });

  it('never makes a link of an address that isn’t a web page’s, even one put in a tree', () => {
    const onFollow = vi.fn<(target: Followed, from: Element) => void>();
    const addresses = [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'blob:https://example.com/x',
      'https://user:secret@example.com/',
      '//example.com/',
    ];
    const page = render(
      <Markdown
        tree={tree([
          paragraph(...addresses.map(web)),
          paragraph(
            ...addresses.map((url): Inline => ({ kind: 'image', url, alt: 'pic' })),
            ...addresses.map((url): Inline => ({ kind: 'mention', name: 'who', url })),
          ),
        ])}
        onFollow={onFollow}
      />,
    );
    expect(page.querySelector('a')).toBeNull();
    for (const element of page.querySelectorAll('*')) {
      for (const { value } of element.attributes) expect(value).not.toMatch(/:|\/\//);
    }
    for (const element of page.querySelectorAll('p')) click(element);
    expect(onFollow).not.toHaveBeenCalled();
    // Each shows as its words, which are only text.
    expect(page.querySelector('p')?.textContent).toBe(addresses.join(''));
  });

  it('leaves out ⏎ with a modifier, which is a key of Lo’s own', () => {
    const { page, onFollow } = followed();
    press(page.querySelector('a')!, 'Enter', { metaKey: true });
    expect(onFollow).not.toHaveBeenCalled();
  });
});

/** Where main serves an image: its address, on the image scheme. */
const served = (url: string) => `lo-image://post/tab/${encodeURIComponent(url)}`;
const imageNode = (url: string, alt = 'a picture'): Image => ({ kind: 'image', url, alt });
const picture = (url: string, alt = 'a picture'): Inline => imageNode(url, alt);

describe('images', () => {
  it('loads an image only from main, lazily, with its alt text', () => {
    const url = 'https://camo.githubusercontent.com/a';
    const page = render(<Markdown tree={tree([paragraph(picture(url))])} images={served} />);
    const image = page.querySelector('img');
    expect(image?.getAttribute('src')).toBe(served(url));
    expect(image?.getAttribute('alt')).toBe('a picture');
    expect(image?.getAttribute('loading')).toBe('lazy');
    expect(image?.getAttribute('decoding')).toBe('async');
    expect(page.querySelector('a')).toBeNull();
  });

  it('shows an image as a link without an address from main, or with one not on its scheme', () => {
    const url = 'https://camo.githubusercontent.com/a';
    const none = render(
      <Markdown tree={tree([paragraph(picture(url))])} images={() => undefined} />,
    );
    const elsewhere = render(
      <Markdown tree={tree([paragraph(picture(url))])} images={(address) => address} />,
    );
    for (const page of [none, elsewhere]) {
      expect(page.querySelector('img')).toBeNull();
      expect(page.querySelector('a')?.textContent).toBe('a picture');
    }
  });

  it('draws it at the size the text gives, never wider than the text', () => {
    const url = 'https://camo.githubusercontent.com/a';
    const sized = (extra: Partial<Image>) =>
      render(
        <Markdown tree={tree([paragraph({ ...imageNode(url), ...extra })])} images={served} />,
      ).querySelector('img')!;
    const both = sized({ width: '115', height: '28' });
    expect([both.getAttribute('width'), both.getAttribute('height')]).toEqual(['115', '28']);
    // Its height follows its width, as GitHub's does once the text is narrower than it.
    expect(both.className.split(' ')).toEqual(
      expect.arrayContaining(['max-w-full', 'h-auto', 'inline-block']),
    );
    expect(sized({ width: '50%' }).getAttribute('width')).toBe('50%');
    // A height alone is kept, and the width follows it.
    const tall = sized({ height: '20' });
    expect(tall.getAttribute('height')).toBe('20');
    expect(tall.classList.contains('h-auto')).toBe(false);
    // Anything else a tree could hold there isn't written.
    const forged = sized({ width: '1px;position:fixed', height: 'auto' });
    expect([forged.hasAttribute('width'), forged.hasAttribute('height')]).toEqual([false, false]);
  });

  it("draws a picture for each theme where the text gives one, each from main, in Lo's theme", () => {
    const url = 'https://camo.githubusercontent.com/dark';
    const light = 'https://camo.githubusercontent.com/light';
    const page = render(
      <Markdown
        tree={tree([paragraph({ ...imageNode(url), dark: url, light })])}
        images={served}
      />,
    );
    const sources = [...page.querySelectorAll('picture > source')].map((each) => [
      each.getAttribute('media'),
      each.getAttribute('srcset'),
    ]);
    expect(sources).toEqual([
      ['(prefers-color-scheme: dark)', served(url)],
      ['(prefers-color-scheme: light)', served(light)],
    ]);
    expect(page.querySelector('picture > img')?.getAttribute('src')).toBe(served(url));
    // A theme's image main won't serve is left out, and the image shows in that theme.
    const one = render(
      <Markdown
        tree={tree([paragraph({ ...imageNode(url), dark: url, light })])}
        images={(address) => (address === light ? address : served(address))}
      />,
    );
    expect([...one.querySelectorAll('source')].map((each) => each.getAttribute('media'))).toEqual([
      '(prefers-color-scheme: dark)',
    ]);
    // Without one for either, it's the image alone.
    const plain = render(<Markdown tree={tree([paragraph(imageNode(url))])} images={served} />);
    expect(plain.querySelector('picture')).toBeNull();
  });

  it('shows its link in its place once it fails', () => {
    const onFollow = vi.fn<(target: Followed, from: Element) => void>();
    const url = 'https://camo.githubusercontent.com/a';
    const page = render(
      <Markdown tree={tree([paragraph(picture(url, ''))])} images={served} onFollow={onFollow} />,
    );
    act(() => {
      page.querySelector('img')?.dispatchEvent(new Event('error'));
    });
    expect(page.querySelector('img')).toBeNull();
    const link = page.querySelector('a');
    expect(link?.textContent).toBe('Image');
    click(link!);
    expect(onFollow).toHaveBeenCalledWith({ kind: 'web', url }, link);
  });

  it('is part of the link it’s in once it fails, by its words or a mark', () => {
    const onFollow = vi.fn<(target: Followed, from: Element) => void>();
    const url = 'https://camo.githubusercontent.com/a';
    const badge = (alt: string) =>
      paragraph({
        kind: 'link',
        target: { kind: 'web', url: 'https://example.com/' },
        children: [picture(url, alt)],
      });
    const page = render(
      <Markdown tree={tree([badge(''), badge('build')])} images={served} onFollow={onFollow} />,
    );
    for (const image of page.querySelectorAll('img')) {
      act(() => void image.dispatchEvent(new Event('error')));
    }
    const links = [...page.querySelectorAll('a')];
    expect(links.map((link) => link.textContent)).toEqual(['Image', 'build']);
    expect(links.map((link) => link.querySelector('svg') !== null)).toEqual([true, false]);
    click(links[0]!);
    expect(onFollow).toHaveBeenCalledExactlyOnceWith(
      { kind: 'web', url: 'https://example.com/' },
      links[0],
    );
  });

  it('tries one that failed again once the network is back', () => {
    const page = render(
      <Markdown
        tree={tree([paragraph(picture('https://camo.githubusercontent.com/a'))])}
        images={served}
      />,
    );
    act(() => {
      page.querySelector('img')?.dispatchEvent(new Event('error'));
    });
    expect(page.querySelector('img')).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(page.querySelector('img')).not.toBeNull();
  });

  it(`loads the first ${MAX_IMAGES} images in the text, wherever they are, and links the rest`, () => {
    const urls = Array.from(
      { length: MAX_IMAGES + 5 },
      (_, index) => `https://camo.githubusercontent.com/${index}`,
    );
    const page = render(
      <Markdown
        tree={tree([
          paragraph(...urls.slice(0, 10).map((url) => picture(url))),
          {
            kind: 'details',
            open: false,
            summary: [picture(urls[10]!)],
            children: [paragraph(...urls.slice(11, 20).map((url) => picture(url)))],
          },
          {
            kind: 'list',
            ordered: false,
            start: 1,
            tight: true,
            items: [
              {
                children: [
                  paragraph({
                    kind: 'strong',
                    children: urls.slice(20).map((url) => picture(url)),
                  }),
                ],
              },
            ],
          },
        ])}
        images={served}
      />,
    );
    expect([...page.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual(
      urls.slice(0, MAX_IMAGES).map(served),
    );
    expect(page.querySelectorAll('a')).toHaveLength(5);
  });

  it('writes nothing else that loads, from hostile files, and only addresses from main', () => {
    let shown = 0;
    for (const name of readdirSync(HOSTILE).filter((file) => file.endsWith('.html'))) {
      const source = readFileSync(new URL(name, HOSTILE), 'utf8');
      const page = render(
        <Markdown
          tree={githubTree({ html: source, markdown: 'fallback' }, OPTIONS)}
          images={served}
        />,
      );
      shown += page.querySelectorAll('img').length;
      for (const image of page.querySelectorAll('img')) {
        const attributes = [...image.attributes].map(({ name: attribute }) => attribute);
        expect(attributes.filter((one) => one !== 'width' && one !== 'height').toSorted()).toEqual([
          'alt',
          'class',
          'decoding',
          'loading',
          'src',
        ]);
        expect(image.getAttribute('src')).toMatch(/^lo-image:\/\/post\/tab\/https%3A%2F%2F/);
      }
      for (const each of page.querySelectorAll('source')) {
        expect(each.getAttribute('srcset')).toMatch(/^lo-image:\/\/post\/tab\/https%3A%2F%2F/);
      }
      const others = disallowed(page, allowed).filter((found) => !found.startsWith('img'));
      expect(others).toEqual([]);
    }
    expect(shown).toBeGreaterThan(0);
  });

  it('uses only utilities Lo’s stylesheet has', async () => {
    const markup = renderToStaticMarkup(
      <Markdown
        tree={tree([paragraph(picture('https://camo.githubusercontent.com/a'))])}
        images={served}
      />,
    );
    const classes = [...markup.matchAll(/class="([^"]*)"/g)].flatMap(([, value]) =>
      (value ?? '').split(/\s+/),
    );
    const css = await buildCss(classes);
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
  });
});

/** Where main serves a video: its address, on the media scheme. */
const playing = (url: string) => `lo-media://post/tab/${encodeURIComponent(url)}`;
const recording = (name?: string): Inline =>
  name === undefined ? { kind: 'video', url: RECORDING } : { kind: 'video', url: RECORDING, name };

describe('videos', () => {
  it('plays a video only from main, in Lo’s own player', () => {
    const page = render(
      <Markdown tree={tree([paragraph(recording('demo.mp4'))])} videos={playing} />,
    );
    const videos = [...page.querySelectorAll('.video-box video')];
    expect(videos.map((video) => video.getAttribute('src'))).toEqual([playing(RECORDING)]);
    expect(page.querySelector('a')).toBeNull();
  });

  it('shows one as a link by its name, or its address, where main serves none or nothing takes focus', () => {
    const onFollow = vi.fn<(target: Followed, from: Element) => void>();
    const block = paragraph(recording('de\u202Emo.mp4'), text(' '), recording());
    const pages = [
      render(<Markdown tree={tree([block])} onFollow={onFollow} />),
      render(<Markdown tree={tree([block])} videos={() => undefined} />),
      render(<Markdown tree={tree([block])} videos={(url) => url} />),
      render(<Markdown tree={tree([block])} videos={served} />),
      ...[{ interactive: false }, { interactive: true, focusable: false }].map((how) =>
        render(
          <MarkdownProvider
            rendering={{
              anchors: new Anchors('lo-md', [block]),
              follow: () => undefined,
              extension: {},
              video: ({ url }) => playing(url),
              ...how,
            }}
          >
            <MarkdownBlocks blocks={[block]} />
          </MarkdownProvider>,
        ),
      ),
    ];
    for (const page of pages) {
      expect(page.querySelector('video, .video-box')).toBeNull();
      expect(page.textContent).toBe(`demo.mp4 ${RECORDING}`);
    }
    click(pages[0]!.querySelector('a')!);
    expect(onFollow.mock.calls[0]?.[0]).toEqual({ kind: 'web', url: RECORDING });
  });

  it('counts videos among the images a text shows', () => {
    const images = Array.from({ length: MAX_IMAGES - 1 }, (_, at) =>
      picture(`https://camo.githubusercontent.com/${at}`),
    );
    const page = render(
      <Markdown
        tree={tree([paragraph(...images), paragraph(recording('a.mp4'), recording('b.mp4'))])}
        images={served}
        videos={playing}
      />,
    );
    expect(page.querySelectorAll('video')).toHaveLength(1);
    expect(page.querySelector('a')?.textContent).toBe('b.mp4');
  });

  it('keeps one that plays in its place as its text changes around it, and as it learns its name', () => {
    const page = render(
      <Markdown tree={tree([paragraph(text('One')), paragraph(recording())])} videos={playing} />,
    );
    const video = page.querySelector('video');
    rerender(
      page,
      <Markdown
        tree={tree([
          paragraph(text('New')),
          paragraph(text('One')),
          paragraph(recording('demo.mp4')),
        ])}
        videos={playing}
      />,
    );
    expect(page.querySelector('video')).toBe(video);
    expect(page.querySelector('.video-screen')?.getAttribute('aria-label')).toBe('Video, demo.mp4');
  });

  it('writes nothing else that loads, from hostile files, and only addresses from main', () => {
    let shown = 0;
    for (const name of readdirSync(HOSTILE).filter((file) => /\.(?:html|md)$/.test(file))) {
      const source = readFileSync(new URL(name, HOSTILE), 'utf8');
      const made = name.endsWith('.html')
        ? githubTree({ html: source, markdown: 'fallback' }, OPTIONS)
        : markdownTree(source, OPTIONS);
      // One a text may hold, among whatever it does.
      made.blocks.push(paragraph(recording('"><script src=x>')));
      const page = render(<Markdown tree={made} videos={playing} />);
      for (const box of page.querySelectorAll('.video-box')) {
        shown += 1;
        const [video, ...others] = box.querySelectorAll('video, img, source, iframe, script');
        expect(others).toEqual([]);
        expect(video?.getAttribute('src')).toMatch(
          /^lo-media:\/\/post\/tab\/https%3A%2F%2F(?:github\.com|user-images\.githubusercontent\.com)%2F/,
        );
        expect(box.querySelector('[poster], [autoplay], [href], [srcset]')).toBeNull();
        box.remove();
      }
      expect(disallowed(page, allowed)).toEqual([]);
    }
    expect(shown).toBeGreaterThan(0);
  });

  it('uses only utilities Lo’s stylesheet has', async () => {
    const markup = renderToStaticMarkup(
      <Markdown tree={tree([paragraph(recording('demo.mp4'))])} videos={playing} />,
    );
    const classes = [...markup.matchAll(/class="([^"]*)"/g)]
      .flatMap(([, value]) => (value ?? '').split(/\s+/))
      .filter((name) => name !== '');
    const css = await buildCss(classes);
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
  });
});

const heading = (anchor: string, words: string): Block => ({
  kind: 'heading',
  level: 2,
  anchor,
  children: [text(words)],
});
const toAnchor = (name: string, words: string): Inline => ({
  kind: 'link',
  target: { kind: 'anchor', name },
  children: [text(words)],
});
const scoped = (): Tree =>
  tree([
    heading('root', 'Root'),
    heading('lo-app', 'Lo app'),
    paragraph(toAnchor('lo-app', 'up'), text(' '), {
      kind: 'footnoteReference',
      name: 'root-1',
      number: 1,
    }),
    {
      kind: 'footnotes',
      items: [{ name: 'root-1', number: 1, children: [paragraph(text('Note.'))] }],
    },
  ]);

describe('anchors', () => {
  it('gives every anchor an id of the document’s own, never its name', () => {
    const page = render(<Markdown tree={scoped()} />);
    const found = ids(page);
    expect(found).toHaveLength(3);
    for (const id of found) {
      expect(id).toMatch(/^lo-md[\w-]+-a\d+$/);
      expect(['root', 'lo-app', 'root-1']).not.toContain(id);
    }
    expect(page.ownerDocument.getElementById('root')).toBeNull();
  });

  it('keeps two documents’ anchors apart, and follows each to its own', () => {
    const first = render(<Markdown tree={scoped()} />);
    const onFollow = vi.fn<(target: Followed, from: Element) => void>();
    const second = render(<Markdown tree={scoped()} onFollow={onFollow} />);
    const all = [...ids(first), ...ids(second)];
    expect(new Set(all).size).toBe(all.length);

    press(second.querySelector('a')!, 'Enter');
    expect(document.activeElement).toBe(second.querySelectorAll('h2')[1]);
    expect(onFollow).toHaveBeenCalledWith({ kind: 'anchor', name: 'lo-app' }, expect.anything());
    click(second.querySelector('sup a')!);
    expect(document.activeElement).toBe(second.querySelector('section li'));
    expect(first.contains(document.activeElement)).toBe(false);
  });

  it('shows a link to an anchor the document lacks as its text', () => {
    const page = render(<Markdown tree={tree([paragraph(toAnchor('nowhere', 'gone'))])} />);
    expect(page.querySelector('a')).toBeNull();
    expect(page.textContent).toBe('gone');
  });
});

describe('folds', () => {
  it('opens and closes by its title, with a click or ⏎, starting as the text says', () => {
    const page = render(
      <Markdown tree={tree([BLOCKS.details, { ...BLOCKS.details, open: true }])} />,
    );
    const [closed, open] = [...page.querySelectorAll('details')];
    expect([closed?.open, open?.open]).toEqual([false, true]);
    const summary = closed!.querySelector('summary')!;
    press(summary, 'Enter');
    expect(closed?.open).toBe(true);
    press(summary, 'Enter');
    expect(closed?.open).toBe(false);
    click(summary);
    expect(closed?.open).toBe(true);
    expect(closed?.textContent).toContain('Behind the title.');
  });

  it('follows a link in its title, by a click or ⏎, and stays as it was', () => {
    const onFollow = vi.fn<(target: Followed, from: Element) => void>();
    const page = render(
      <Markdown
        tree={tree([
          {
            ...BLOCKS.details,
            summary: [
              text('See '),
              {
                kind: 'link',
                target: { kind: 'web', url: 'https://example.com/' },
                children: [text('this')],
              },
            ],
          },
        ])}
        onFollow={onFollow}
      />,
    );
    const fold = page.querySelector('details')!;
    const link = fold.querySelector('summary a')!;
    click(link);
    press(link, 'Enter');
    expect(onFollow).toHaveBeenCalledTimes(2);
    expect(fold.open).toBe(false);
    click(fold.querySelector('summary span')!);
    expect(fold.open).toBe(true);
  });
});

describe('a tree that changes', () => {
  it('is drawn into the same elements around what changed: open folds, images and focus stay', () => {
    const url = 'https://camo.githubusercontent.com/a';
    const link: Inline = {
      kind: 'link',
      target: { kind: 'web', url: 'https://example.com/' },
      children: [text('the link')],
    };
    const made = (...first: Block[]) => (
      <Markdown
        tree={tree([
          ...first,
          { ...BLOCKS.details, children: [paragraph(text('Behind the title.'))] },
          paragraph(picture(url), text(' and '), link),
        ])}
        images={served}
      />
    );
    const page = render(made(paragraph(text('Before.'))));
    const fold = page.querySelector('details')!;
    const image = page.querySelector('img');
    const words = page.querySelectorAll('p')[1];
    click(fold.querySelector('summary')!);
    page.querySelector<HTMLElement>('a')?.focus();
    const focused = document.activeElement;
    expect(focused?.textContent).toBe('the link');

    rerender(
      page,
      made(paragraph(text('Changed.')), BLOCKS.list, { ...BLOCKS.details, summary: [text('New')] }),
    );
    expect(page.textContent).toContain('Changed.');
    const folds = [...page.querySelectorAll('details')];
    expect(folds.map((each) => each.open)).toEqual([false, true]);
    expect(folds[1]).toBe(fold);
    expect(page.querySelector('img')).toBe(image);
    expect([...page.querySelectorAll('p')]).toContain(words);
    expect(document.activeElement).toBe(focused);
    // And again, from there back to where it was.
    rerender(page, made(paragraph(text('Before.'))));
    expect(page.querySelector('details')).toBe(fold);
    expect(fold.open).toBe(true);
    expect(page.querySelector('img')).toBe(image);
  });
});

describe('hostile files', () => {
  const files = readdirSync(HOSTILE).filter(
    (name) => name.endsWith('.md') || name.endsWith('.html'),
  );

  it('there are some', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it.each(files)('%s draws only what the allowlist has, and loads and runs nothing', (name) => {
    const source = readFileSync(new URL(name, HOSTILE), 'utf8');
    const made = name.endsWith('.html')
      ? githubTree({ html: source, markdown: 'fallback' }, OPTIONS)
      : markdownTree(source, OPTIONS);
    const head = document.head.innerHTML;
    const page = render(<Markdown tree={made} />);
    expect(disallowed(page, allowed)).toEqual([]);
    expect(page.querySelectorAll('[id]').length).toBe(
      page.querySelectorAll('[id^="lo-md"]').length,
    );
    // Nothing reached the document's head, such as a style sheet React hoists.
    expect(document.head.innerHTML).toBe(head);
  });
});

describe('styles', () => {
  it('uses only utilities Lo’s stylesheet has', async () => {
    const markup = renderToStaticMarkup(<Markdown tree={everyKind()} />);
    const classes = [
      ...new Set(
        [...markup.matchAll(/class="([^"]*)"/g)].flatMap(([, value]) => (value ?? '').split(/\s+/)),
      ),
    ].filter((name) => name !== '' && !name.startsWith('lo-'));
    const css = await buildCss(classes);
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
  });

  it('sets no style on any element', () => {
    const markup = renderToStaticMarkup(<Markdown tree={everyKind()} />);
    expect(markup).not.toMatch(/\sstyle=|<style/);
  });
});

/** The names of `selectors` that match nothing under `page`. */
function missing(page: Element, selectors: Record<string, string>): string[] {
  return Object.entries(selectors).flatMap(([name, selector]) =>
    page.querySelector(selector) ? [] : [name],
  );
}

/** The renderer's allowlist, with the element that holds a document. */
function allowed(element: string, attribute?: string): boolean {
  if (attribute === undefined) return Object.hasOwn(MARKDOWN_ELEMENTS, element);
  return isMarkdownAttribute(element, attribute);
}
