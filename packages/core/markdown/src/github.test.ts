import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { collect, textOf } from '../test/support.ts';
import { isRecord, problems, walk } from '../test/walker.ts';
import { githubTree, type Post } from './github.ts';
import { DEFAULT_LIMITS, MAX_CODE_TOKENS, resolveLimits } from './limits.ts';
import { markdownTree } from './markdown.ts';
import { CODE_TOKENS, type Block, type Inline, type Tree } from './tree.ts';

const GITHUB = new URL('../../../../testing/fixtures/markdown/github/', import.meta.url);
const PAGE = 'https://github.com/rozed-dev/e2e/pull/23';
const MAX_RENDERED_HTML = DEFAULT_LIMITS.html;

function tree(post: Post | string, page = PAGE): Tree {
  const made = githubTree(typeof post === 'string' ? { html: post, markdown: '' } : post, { page });
  expect(problems(made)).toEqual([]);
  return made;
}

function text(value: string): Inline {
  return { kind: 'text', value };
}

function web(url: string, ...children: Inline[]): Inline {
  return { kind: 'link', target: { kind: 'web', url }, children };
}

/** Camo's address for `address`: a signature, then the address in hex. */
function camo(signature: string, address: string): string {
  const hex = [...new TextEncoder().encode(address)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `https://camo.githubusercontent.com/${signature}/${hex}`;
}

function fixture(name: string): string {
  return readFileSync(new URL(name, GITHUB), 'utf8');
}

/** The string `name` holds in `item`, which every captured item has. */
function field(item: unknown, name: string): string {
  const held = isRecord(item) ? item[name] : undefined;
  if (typeof held !== 'string') throw new Error(`a captured item has no ${name}`);
  return held;
}

/** The list `key` in the captured fixture `name`. */
function captured(name: string, key: string): unknown[] {
  const json: unknown = JSON.parse(fixture(name));
  const list = isRecord(json) ? json[key] : undefined;
  if (!Array.isArray(list)) throw new Error(`${name} has no ${key}`);
  return list;
}

/** Blocks without what GitHub's highlighter says of their code, which Markdown alone can't. */
function unlit(blocks: readonly Block[]): Block[] {
  return JSON.parse(
    JSON.stringify(blocks, (key, value: unknown) => (key === 'tokens' ? undefined : value)),
  );
}

/** A tree's blocks, footnote names aside: GitHub gives each post's a suffix of its own. */
function unsuffixed(made: Tree): unknown {
  return JSON.parse(JSON.stringify(unlit(made.blocks)).replaceAll(/-[0-9a-f]{32}"/g, '"'));
}

/** Each stretch of `code` GitHub says is something, with what it is. */
function lit(code: Block | undefined): [string, string | undefined][] {
  if (code?.kind !== 'code') throw new Error(`Not code: ${code?.kind}`);
  const { text: written, tokens = [] } = code;
  return Array.from({ length: tokens.length / 3 }, (_, at) => {
    const [from, to, token] = tokens.slice(3 * at, 3 * at + 3);
    return [written.slice(from, to), CODE_TOKENS[token ?? -1]];
  });
}

/** Code as GitHub draws it once it has highlighted it: `inside` is its own HTML. */
function highlight(language: string, inside: string): string {
  return `<div class="highlight highlight-${language}" dir="auto"><pre class="notranslate">${inside}</pre></div>`;
}

/** What GitHub shows in place of a permalink to `rows`, the lines of a file from the 7th. */
function permalink(rows: string[], href = 'https://github.com/rozed-dev/e2e/blob/0123abc/a/b.ts') {
  return `<p dir="auto"></p><div class="Box Box--condensed my-2">
  <div class="Box-header f6">
    <p class="mb-0 text-bold">
      <a href="${href}#L7-L9">e2e/a/b.ts</a>
    </p>
    <p class="mb-0 color-fg-muted">
        Lines 7 to 9
      in
      <a data-pjax="true" class="commit-tease-sha" href="/rozed-dev/e2e/commit/0123abc">0123abc</a>
    </p>
  </div>
  <div itemprop="text" class="Box-body p-0 blob-wrapper blob-wrapper-embedded data">
    <table class="highlight tab-size mb-0 js-file-line-container" data-tab-size="8">

        <tbody>${rows
          .map(
            (row, at) => `<tr class="border-0">
          <td id="L${7 + at}" class="blob-num border-0" data-line-number="${7 + at}"></td>
          <td id="LC${7 + at}" class="blob-code border-0 blob-code-inner js-file-line"> ${row} </td>
        </tr>
`,
          )
          .join('\n')}
    </tbody></table>
  </div>
</div>
<p></p>`;
}

/** The blocks between the heading `title` and the next heading of its level or above. */
function section(made: Tree, title: string): Block[] {
  const start = made.blocks.findIndex(
    (block) => block.kind === 'heading' && textOf(block.children) === title,
  );
  const heading = made.blocks[start];
  if (heading?.kind !== 'heading') throw new Error(`no section ${title}`);
  const end = made.blocks.findIndex(
    (block, index) => index > start && block.kind === 'heading' && block.level <= heading.level,
  );
  return made.blocks
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((block) => block.kind !== 'footnotes');
}

describe('the timeline', () => {
  /**
   * GitHub's rendering of a post says where each image loads from: camo for other hosts' images,
   * a signed address for an attachment, which goes by its lasting one, GitHub's own hosts as they
   * are. Those show; any other is a link, whatever `data-canonical-src` claims, and an `<img>` written in code is text.
   */
  test('images load from where github renders them', () => {
    const signed =
      'https://private-user-images.githubusercontent.com/99793808/687140350-cbe34088-7125-49ac-b6ed-ce17762af48a.png?jwt=REDACTED';
    const lasting =
      'https://github.com/user-attachments/assets/cbe34088-7125-49ac-b6ed-ce17762af48a';
    const old = 'https://user-images.githubusercontent.com/1/2-abc.png';
    const cat = camo('fa622', 'https://e.com/cat.png?a=1&b=2');
    const centered = camo('fa621', 'https://e.com/center.png');
    const dog = camo('fa623', 'https://e.com/dog.png');
    const made = tree(
      `<p><a href="${signed}"><img width="859" alt="image" src="${signed}" style="max-width: 100%;"></a></p>
<p align="center"><a href="x"><img src="${centered}" data-canonical-src="https://e.com/center.png"></a></p>
<p><IMG SRC="${cat}" alt="ext" data-canonical-src="https://e.com/cat.png?a=1&amp;b=2"> <img src="${old}"> <img src="doc/logo.png"> <img src="https://evil.example/x.png" data-canonical-src="https://e.com/evil.png"></p>
<pre><code>&lt;img src="${dog}" data-canonical-src="https://e.com/dog.png"&gt;</code></pre>`,
    );
    expect(collect(made, 'image').map((image) => image.url)).toEqual([lasting, centered, cat, old]);
    // GitHub links each image to itself, which is the image alone; a link elsewhere stays. Its
    // width stays too, as GitHub draws it, and its style doesn't.
    expect(made.blocks[0]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'image', url: lasting, alt: 'image', width: '859' }],
    });
    expect(made.blocks[1]).toEqual({
      kind: 'paragraph',
      children: [
        web('https://github.com/rozed-dev/e2e/pull/x', { kind: 'image', url: centered, alt: '' }),
      ],
    });
    expect(made.blocks[2]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'image', url: cat, alt: 'ext' },
        text(' '),
        { kind: 'image', url: old, alt: '' },
        text(' '),
        web(
          'https://github.com/rozed-dev/e2e/pull/doc/logo.png',
          text('https://github.com/rozed-dev/e2e/pull/doc/logo.png'),
        ),
        text(' '),
        web('https://evil.example/x.png', text('https://evil.example/x.png')),
      ],
    });
    expect(made.blocks[3]).toEqual({
      kind: 'code',
      text: `<img src="${dog}" data-canonical-src="https://e.com/dog.png">`,
    });
  });

  test("an image keeps its size, and a picture where it is in each theme, as GitHub's pictures give", () => {
    const fix = camo('a1', 'https://cursor.com/fix-in-cursor-dark.png');
    const light = camo('a2', 'https://cursor.com/fix-in-cursor-light.png');
    const wide = camo('a3', 'https://e.com/wide.png');
    // Cursor Bugbot's buttons, as GitHub renders them: a picture in a link to Cursor.
    const made = tree(
      `<div dir="auto"><a href="https://cursor.com/open?link=x" rel="nofollow"><themed-picture data-catalyst-inline="true"><picture><source media="(prefers-color-scheme: dark)" srcset="${fix}"><source media="(prefers-color-scheme: light)" srcset="${light}"><img alt="Fix in Cursor" width="115" height="28" src="${fix}"></picture></themed-picture></a></div>
<p><img src="${wide}" width="50%"> <img src="${wide}" height="20px"> <img src="${wide}" width="0" height="wide"> <img src="${wide}" width="200%" height="99999"></p>
<p><picture><source media="(prefers-color-scheme: dark)" srcset="${fix} 2x"><source media="(min-width: 1px)" srcset="${light}"><source media="(prefers-color-scheme: light)" srcset="https://e.com/light.png"><img src="${wide}"><source media="(prefers-color-scheme: dark)" srcset="${fix}"></picture></p>`,
    );
    expect(made.blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        web('https://cursor.com/open?link=x', {
          kind: 'image',
          url: fix,
          alt: 'Fix in Cursor',
          width: '115',
          height: '28',
          dark: fix,
          light,
        }),
      ],
    });
    // A percentage stays one; a size that isn't one, or is past the most, isn't kept.
    expect(made.blocks[1]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'image', url: wide, alt: '', width: '50%' },
        text(' '),
        { kind: 'image', url: wide, alt: '', height: '20' },
        text(' '),
        { kind: 'image', url: wide, alt: '' },
        text(' '),
        { kind: 'image', url: wide, alt: '' },
      ],
    });
    // Only a source with one address for a theme counts, and none after the image; one off
    // GitHub's image hosts isn't kept, and is said so.
    expect(made.blocks[2]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'image', url: wide, alt: '' }],
    });
    expect(made.diagnostics).toEqual([{ code: 'image' }]);
  });

  /** A rendering longer than Lo reads shows from the post's Markdown, where the image is a link. */
  test('a rendering past the limit serves nothing', () => {
    const shot = 'https://e.com/shot.png';
    const tag = `<p><img src="${camo('sig', shot)}" data-canonical-src="${shot}"></p>`;
    const markdown = `![shot](${shot})`;
    const fits = `${tag}${' '.repeat(MAX_RENDERED_HTML - tag.length)}`;
    expect(collect(tree({ html: fits, markdown }), 'image')).toHaveLength(1);
    const past = tree({ html: `${fits} `, markdown });
    expect(collect(past, 'image')).toEqual([]);
    expect(past.blocks).toEqual([{ kind: 'paragraph', children: [web(shot, text('shot'))] }]);
    // Counted in UTF-8, as GitHub sizes it: a three-byte character takes three.
    const wide = `${tag}${'€'.repeat(Math.ceil((MAX_RENDERED_HTML - tag.length) / 3))}`;
    expect(collect(tree({ html: wide, markdown }), 'image')).toEqual([]);
  });
});

/** GitHub's drawing of the video at `src`, as captured. */
const attached = (
  src: string,
  name = 'screen.mp4',
) => `<details open="" class="details-reset border rounded-2">
  <summary class="tmp-px-3 py-2">
    <svg aria-hidden="true" height="16" viewBox="0 0 16 16" class="octicon octicon-device-camera-video"><path d="M16 3.75v8.5Z"></path></svg>
    <span class="m-1">${name}</span>
    <span class="dropdown-caret"></span>
  </summary>

  <video src="${src}" data-canonical-src="${src}" controls="controls" muted="muted" class="d-block rounded-bottom-2 border-top width-fit" style="max-height:640px; min-height: 200px">

  </video>
</details>`;

describe("GitHub's rendering", () => {
  const constructs = tree(fixture('constructs.html'));

  test('every construct maps as GitHub renders it', () => {
    expect(
      collect(constructs, 'heading').map((heading) => [heading.level, heading.anchor]),
    ).toEqual([
      [1, 'every-construct'],
      [2, 'mentions-and-references'],
      [2, 'alerts'],
      [2, 'task-lists'],
      [2, 'code'],
      [2, 'footnotes'],
      [2, 'details'],
      [2, 'images-and-media'],
      [2, 'emoji'],
      [2, 'tables'],
      [2, 'raw-html'],
      [3, 'an-html-heading'],
      [2, 'headings'],
      [3, 'a-heading-with-code-and-emphasis'],
      [3, 'a-heading-with-code-and-emphasis-1'],
      [4, 'ünïcode--punctuation'],
      [5, 'five'],
      [6, 'six'],
    ]);
  });

  test('mentions and references', () => {
    const [mentions, references] = section(constructs, 'Mentions and references');
    expect(mentions).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'mention', name: 'rozed-bot', url: 'https://github.com/rozed-bot' },
        // GitHub links only teams that exist.
        text(', @rozed-dev/maintainers, '),
        { kind: 'mention', name: 'rozed-dev', url: 'https://github.com/rozed-dev' },
        // An email address is a `mailto:` link to GitHub, which Lo shows as text.
        text(', and someone@example.com.'),
      ],
    });
    expect(
      collect({ blocks: [references!], notes: [], diagnostics: [] }, 'link').map((link) => [
        textOf(link.children),
        link.target,
      ]),
    ).toEqual([
      ['#23', { kind: 'web', url: 'https://github.com/rozed-dev/e2e/pull/23' }],
      ['#17', { kind: 'web', url: 'https://github.com/rozed-dev/e2e/pull/17' }],
      ['GH-23', { kind: 'web', url: 'https://github.com/rozed-dev/e2e/pull/23' }],
      ['#23', { kind: 'web', url: 'https://github.com/rozed-dev/e2e/pull/23' }],
      ['#1', { kind: 'web', url: 'https://github.com/rozed-dev/e2e/pull/1' }],
    ]);
  });

  test('alerts', () => {
    const alerts = section(constructs, 'Alerts');
    expect(alerts.map((block) => (block.kind === 'alert' ? block.type : block.kind))).toEqual([
      'note',
      'tip',
      'important',
      'warning',
      'caution',
      // A marker with nothing after it, and a plain quote.
      'quote',
      'quote',
    ]);
    expect(alerts[4]).toEqual({
      kind: 'alert',
      type: 'caution',
      children: [
        {
          kind: 'paragraph',
          children: [text('Caution, over'), { kind: 'break' }, text('two lines.')],
        },
      ],
    });
  });

  test('task lists', () => {
    const [bullets, numbers] = section(constructs, 'Task lists');
    expect(bullets).toEqual({
      kind: 'list',
      ordered: false,
      start: 1,
      tight: true,
      items: [
        { checked: false, children: [{ kind: 'paragraph', children: [text('Open')] }] },
        {
          checked: true,
          children: [
            { kind: 'paragraph', children: [text('Done')] },
            {
              kind: 'list',
              ordered: false,
              start: 1,
              tight: true,
              items: [
                {
                  checked: false,
                  children: [{ kind: 'paragraph', children: [text('Nested open')] }],
                },
              ],
            },
          ],
        },
        { children: [{ kind: 'paragraph', children: [text('Plain item')] }] },
      ],
    });
    expect(numbers?.kind === 'list' && numbers.items.map((item) => item.checked)).toEqual([
      true,
      undefined,
    ]);
    // In a loose list, GitHub puts each checkbox in the item's first paragraph.
    const loose = captured('snippets.json', 'snippets').find((item) =>
      field(item, 'markdown').startsWith('- [ ] Loose'),
    );
    const [list] = tree(field(loose, 'html')).blocks;
    expect(
      list?.kind === 'list' && list.items.map((item) => [item.checked, textOf(item.children)]),
    ).toEqual([
      [false, 'Loose'],
      [true, 'TaskSecond paragraph.'],
    ]);
  });

  test("code with what GitHub's highlighter says its words are", () => {
    const [typescript, diff, plain] = section(constructs, 'Code');
    expect(lit(typescript)).toEqual([
      ['const', 'keyword'],
      ['=', 'operator'],
      ['42', 'constant'],
      [';', 'punctuation'],
    ]);
    // What a diff's lines are, their first character says.
    expect([lit(diff), lit(plain)]).toEqual([[], []]);
    const python = tree(
      highlight(
        'source-python',
        '<span class="pl-c"># Wait</span>\n<span class="pl-en">wait</span><span class="pl-kos">(</span>' +
          '<span class="pl-s">f"<span class="pl-s1"><span class="pl-kos">{</span>n<span class="pl-kos">}</span></span>s"</span><span class="pl-kos">)</span>\n',
      ),
    ).blocks[0];
    expect(python).toMatchObject({ language: 'python', text: '# Wait\nwait(f"{n}s")' });
    // A value put in a string is no part of it.
    expect(lit(python)).toEqual([
      ['# Wait', 'comment'],
      ['wait', 'function'],
      ['(', 'punctuation'],
      ['f"', 'string'],
      ['{', 'punctuation'],
      ['}', 'punctuation'],
      ['s"', 'string'],
      [')', 'punctuation'],
    ]);
  });

  test('a stretch GitHub cuts in two is one, and none holds the newline left off the end', () => {
    const cut = highlight('text-x', '<span class="pl-s">a</span><span class="pl-pds">b\n</span>');
    expect(tree(cut).blocks[0]).toMatchObject({ text: 'ab' });
    expect(lit(tree(cut).blocks[0])).toEqual([['ab', 'string']]);
    const last = highlight('text-x', '<span class="pl-k">if</span> x<span class="pl-c">\n</span>');
    expect(lit(tree(last).blocks[0])).toEqual([['if', 'keyword']]);
  });

  test('the lines a permalink is to, with their file, first number and commit', () => {
    const rows = ['<span class="pl-k">if</span> (x) {', '', '  <span class="pl-en">y</span>()'];
    const { blocks } = tree(permalink(rows));
    expect(unlit(blocks)).toEqual([
      {
        kind: 'code',
        text: 'if (x) {\n\n  y()',
        from: {
          url: 'https://github.com/rozed-dev/e2e/blob/0123abc/a/b.ts#L7-L9',
          file: 'e2e/a/b.ts',
          line: 7,
          commit: '0123abc',
        },
      },
    ]);
    expect(lit(blocks[0])).toEqual([
      ['if', 'keyword'],
      ['y', 'function'],
    ]);
    // A newline after a line is no part of it, and an empty line can hold that alone.
    const ended = tree(permalink(['if (x) {\n', '\n', '  y()\n'])).blocks[0];
    expect(ended).toMatchObject({ text: 'if (x) {\n\n  y()', from: { line: 7 } });
  });

  test('of a permalink’s lines, only what its address says too, and all of a box it doesn’t know', () => {
    const from = (html: string) => {
      const [code] = tree(html).blocks;
      return code?.kind === 'code' ? code.from : undefined;
    };
    const page = permalink(['x', 'y']);
    const file = 'e2e/a/b.ts';
    const url = 'https://github.com/rozed-dev/e2e/blob/0123abc/a/b.ts';
    expect(from(page.replace('#L7', '#L8'))).toEqual({
      url: `${url}#L8-L9`,
      file,
      commit: '0123abc',
    });
    expect(from(page.replace('blob/0123abc', 'blob/main'))).toEqual({
      url: `${url.replace('0123abc', 'main')}#L7-L9`,
      file,
    });
    expect(from(page.replace('data-line-number="8"', 'data-line-number="9"'))).not.toHaveProperty(
      'line',
    );
    // Lo wouldn't open its page, so its words are all there is.
    expect(from(permalink(['x'], 'javascript:x'))).toEqual({ file, line: 7 });
    // With words it doesn't know, or no lines, a box is only what's in it.
    const other = tree(page.replace('Lines 7 to 9', 'Moved from lines 7 to 9')).blocks;
    expect(other.map(({ kind }) => kind)).toEqual(['paragraph', 'paragraph', 'code']);
    expect(other[2]).toEqual({ kind: 'code', text: 'x\ny' });
    expect(tree('<div class="Box Box--condensed"><p>One</p></div>').blocks).toEqual([
      { kind: 'paragraph', children: [text('One')] },
    ]);
  });

  test('code, suggestions, diagrams and math as their text', () => {
    expect(unlit(section(constructs, 'Code'))).toEqual([
      { kind: 'code', language: 'ts', text: 'const answer: number = 42;' },
      { kind: 'code', language: 'diff', text: '- old\n+ new' },
      { kind: 'code', text: 'no language' },
      { kind: 'code', text: 'indented' },
      { kind: 'suggestion', text: 'suggested line' },
      { kind: 'code', language: 'mermaid', text: 'graph TD; A-->B;' },
      { kind: 'code', language: 'math', text: 'x^2 + y^2 = z^2' },
      {
        kind: 'paragraph',
        children: [
          text('Inline math '),
          { kind: 'inlineCode', value: 'x^2' },
          text(' and display math:'),
        ],
      },
      { kind: 'paragraph', children: [{ kind: 'inlineCode', value: '\\sum_{i=1}^n i' }] },
    ]);
  });

  test('footnotes', () => {
    const references = collect(constructs, 'footnoteReference');
    expect(references.map((reference) => reference.number)).toEqual([1, 2, 1]);
    const [footnotes] = collect(constructs, 'footnotes');
    expect(footnotes?.items.map((item) => [item.name, item.number, textOf(item.children)])).toEqual(
      [
        [references[0]?.name, 1, 'The first footnote.'],
        [references[1]?.name, 2, 'A named footnote, with code and a link.And a second paragraph.'],
      ],
    );
    // GitHub names a post's footnotes with a suffix of its own, and its links back are dropped.
    expect(references[0]?.name).toMatch(/^fn-1-[0-9a-f]{32}$/);
  });

  test('details', () => {
    expect(section(constructs, 'Details')).toEqual([
      {
        kind: 'details',
        open: false,
        summary: [text('Folded '), { kind: 'strong', children: [text('summary')] }],
        children: [
          {
            kind: 'paragraph',
            children: [
              text('Markdown '),
              { kind: 'strong', children: [text('inside')] },
              text(' the fold.'),
            ],
          },
        ],
      },
      {
        kind: 'details',
        open: true,
        summary: [text('Open fold')],
        children: [{ kind: 'paragraph', children: [text('Shown.')] }],
      },
    ]);
  });

  test('images, pictures and attachments', () => {
    const logo = camo(
      '7f550ecc9bbd98e58f9a727ebd2ba9275263a906fed01b2ce28797856773967b',
      'https://www.w3.org/assets/logos/w3c/w3c-no-bars.svg',
    );
    expect(section(constructs, 'Images and media')).toEqual([
      { kind: 'paragraph', children: [{ kind: 'image', url: logo, alt: 'remote image' }] },
      // A relative image isn't on GitHub's image hosts.
      {
        kind: 'paragraph',
        children: [
          web('https://github.com/rozed-dev/e2e/pull/docs/logo.png', text('relative image')),
        ],
      },
      {
        kind: 'paragraph',
        children: [{ kind: 'image', url: logo, alt: 'html image', width: '100' }],
      },
      // A picture is its image, with where it is in the theme its source names.
      {
        kind: 'paragraph',
        children: [{ kind: 'image', url: logo, alt: 'picture image', dark: logo }],
      },
      {
        kind: 'paragraph',
        children: [web('https://www.w3.org/', { kind: 'image', url: logo, alt: 'linked image' })],
      },
      // GitHub drops a `<video>` written in a post, and links an attachment that doesn't exist.
      {
        kind: 'paragraph',
        children: [
          web(
            'https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000000',
            text('https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000000'),
          ),
        ],
      },
      {
        kind: 'paragraph',
        children: [
          {
            kind: 'image',
            url: 'https://github.com/user-attachments/assets/82098230-e8eb-49e2-8a8c-399d063cb759',
            alt: 'an attachment',
          },
        ],
      },
    ]);
  });

  test('videos, in the fold GitHub draws each in, wherever it is', () => {
    const uuid = '10f5a79c-9ad3-477f-8012-74f2521d8193';
    const url = `https://github.com/user-attachments/assets/${uuid}`;
    const signed = `https://private-user-images.githubusercontent.com/353226052/761278237-${uuid}.mp4?jwt=x`;
    const video = { kind: 'video', url, name: 'screen.mp4' };
    expect(tree(`<p>Before:</p>${attached(signed)}<p>After</p>`).blocks).toEqual([
      { kind: 'paragraph', children: [text('Before:')] },
      { kind: 'paragraph', children: [video] },
      { kind: 'paragraph', children: [text('After')] },
    ]);
    const table = tree(`<table><tr><th>A</th></tr><tr><td>${attached(url)}</td></tr></table>`);
    expect(table.blocks).toEqual([
      { kind: 'table', align: ['none'], head: [[text('A')]], rows: [[[video]]] },
    ]);
    // In a fold the writer made, it's in that fold; one of theirs with more in it stays theirs.
    expect(
      tree(`<details><summary>Recording</summary>${attached(signed)}</details>`).blocks,
    ).toMatchObject([{ kind: 'details', open: false, children: [{ children: [video] }] }]);
    expect(
      tree(`<details class="details-reset"><summary>Mine</summary><p>Text</p></details>`).blocks,
    ).toMatchObject([{ kind: 'details', summary: [text('Mine')] }]);
    // One elsewhere is a link by its name, and one alone has none.
    const elsewhere = 'https://example.com/a.mp4';
    expect(tree(attached(elsewhere)).blocks).toEqual([
      { kind: 'paragraph', children: [web(elsewhere, text('screen.mp4'))] },
    ]);
    expect(tree(`<p><video src="${url}"></video></p>`).blocks).toEqual([
      { kind: 'paragraph', children: [{ kind: 'video', url }] },
    ]);
    // They count toward the limit on images.
    const many = githubTree(
      { html: attached(url).repeat(3), markdown: '' },
      { page: PAGE, limits: { images: 2 } },
    );
    expect(collect(many, 'video')).toHaveLength(2);
    expect(collect(many, 'link')).toHaveLength(1);
  });

  test('emoji as their text', () => {
    // A custom emoji is an image on a host Lo doesn't load from, so it's its name.
    expect(section(constructs, 'Emoji')).toEqual([
      { kind: 'paragraph', children: [text('👍 🎉 :octocat: and a literal 🎉.')] },
    ]);
  });

  test('tables', () => {
    expect(section(constructs, 'Tables')).toEqual([
      {
        kind: 'table',
        align: ['left', 'center', 'right', 'none'],
        head: [[text('Left')], [text('Center')], [text('Right')], [text('None')]],
        rows: [
          [
            [text('a')],
            [{ kind: 'strong', children: [text('b')] }],
            [{ kind: 'inlineCode', value: 'c' }],
            [web('https://example.com/', text('d'))],
          ],
          [[text('e')], [text('f')], [], [text('h')]],
        ],
      },
    ]);
  });

  test('raw HTML as GitHub lets it through', () => {
    const blocks = section(constructs, 'Raw HTML');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        text('A centered paragraph with '),
        { kind: 'kbd', children: [text('Ctrl')] },
        text('+'),
        { kind: 'kbd', children: [text('C')] },
        text(', H'),
        { kind: 'sub', children: [text('2')] },
        text('O and x'),
        { kind: 'sup', children: [text('2')] },
        text('.'),
      ],
    });
    // GitHub shows a script it refuses as text.
    expect(textOf(blocks)).toContain('<script>alert(1)</script>');
    expect(
      collect({ blocks, notes: [], diagnostics: [] }, 'link').map((link) => link.target),
    ).toEqual([{ kind: 'anchor', name: 'tables' }]);
  });

  test("Lo's own Markdown reads each detail as GitHub renders it", () => {
    const snippets = captured('snippets.json', 'snippets').map((item) => ({
      markdown: field(item, 'markdown'),
      html: field(item, 'html'),
    }));
    const differing = snippets.filter(({ markdown, html }) => {
      const repo = { owner: 'rozed-dev', name: 'e2e' };
      const fromMarkdown = unsuffixed(markdownTree(markdown, { page: PAGE, repo }));
      const fromHtml = unsuffixed(tree({ html, markdown }));
      return JSON.stringify(fromMarkdown) !== JSON.stringify(fromHtml);
    });
    expect(differing.map(({ markdown }) => markdown)).toEqual([]);
  });

  test("real posts: the bot's review comments, and an attached image", () => {
    const posts = captured('posts.json', 'posts').map((item) => ({
      source: field(item, 'source'),
      markdown: field(item, 'markdown'),
      html: field(item, 'html'),
    }));
    expect(posts.length).toBeGreaterThan(10);
    const images = posts.flatMap((post) => collect(tree(post, post.source), 'image'));
    expect(images.map((image) => image.url)).toEqual([
      'https://github.com/user-attachments/assets/82098230-e8eb-49e2-8a8c-399d063cb759',
    ]);
    const reference = posts.find((post) => post.source.endsWith('/pull/74'));
    expect(collect(tree(reference!, reference!.source), 'link').map((link) => link.target)).toEqual(
      [{ kind: 'web', url: 'https://github.com/rozed-dev/e2e/pull/75' }],
    );
    // A review comment's suggested change, which GitHub draws as a diff, reads as Markdown's does,
    // with the lines it replaces besides, which Markdown alone doesn't have.
    const suggesting = posts.filter((post) => post.markdown.includes('```suggestion'));
    expect(suggesting).toHaveLength(1);
    const { markdown, html, source } = suggesting[0]!;
    const suggestion = tree({ html, markdown }, source).blocks;
    expect(collect({ blocks: suggestion, notes: [], diagnostics: [] }, 'suggestion')).toEqual([
      { kind: 'suggestion', text: 'slow\npass', removed: 'slow' },
    ]);
    expect(
      suggestion.map((block) =>
        block.kind === 'suggestion' ? { kind: block.kind, text: block.text } : block,
      ),
    ).toEqual(markdownTree(markdown, { page: source }).blocks);
  });
});

describe('forged markup', () => {
  test('a span outside highlighted code is only what’s in it, whatever its class', () => {
    const forged =
      '<span class="pl-k"><p>One</p></span><p>a <span class="pl-k">b</span> <span>c</span></p>' +
      '<pre><span class="pl-k">const</span></pre>';
    expect(tree(forged)).toEqual(tree(forged.replaceAll(/<\/?span[^>]*>/g, '')));
  });

  test('past the most stretches of code a post may colour, the rest is plain', () => {
    const words = '<span class="pl-k">if</span> '.repeat(MAX_CODE_TOKENS - 1);
    const made = tree(`${highlight('text-x', words)}${highlight('text-x', words)}`);
    const [first, second] = made.blocks;
    expect(lit(first)).toHaveLength(MAX_CODE_TOKENS - 1);
    expect(lit(second)).toHaveLength(1);
    expect(second).toMatchObject({ text: 'if '.repeat(MAX_CODE_TOKENS - 1) });
  });

  test("a stray table part doesn't change how the rest reads", () => {
    expect(tree('<col><p>shown</p>').blocks).toEqual([
      { kind: 'paragraph', children: [text('shown')] },
    ]);
    expect(textOf(tree('<tr><td>cell</td></tr><caption>c</caption><p>after</p>').blocks)).toBe(
      'cellcafter',
    );
  });

  test("an alert's title outside an alert is a paragraph", () => {
    expect(tree('<p class="markdown-alert-title">Forged</p>').blocks).toEqual([
      { kind: 'paragraph', children: [text('Forged')] },
    ]);
    // Inside an alert of no type, a quote, it shows too.
    expect(
      tree('<div class="markdown-alert"><p class="markdown-alert-title">Title</p><p>x</p></div>')
        .blocks,
    ).toEqual([
      {
        kind: 'quote',
        children: [
          { kind: 'paragraph', children: [text('Title')] },
          { kind: 'paragraph', children: [text('x')] },
        ],
      },
    ]);
  });

  test('a permalink or a link back that holds an image shows it', () => {
    const image = '<img src="https://camo.githubusercontent.com/a" alt="pic">';
    const made = tree(
      `<p><a class="anchor" href="https://example.com/">${image}</a></p>` +
        `<p><a data-footnote-backref href="https://example.com/">↩${image}</a></p>`,
    );
    expect(collect(made, 'image').map((found) => found.alt)).toEqual(['pic', 'pic']);
  });

  test('what a footnote section holds besides its footnotes shows where it was', () => {
    const made = tree(
      '<p>Text<sup><a href="#user-content-fn-1" data-footnote-ref>1</a></sup></p>' +
        '<section data-footnotes class="footnotes"><h2>Footnotes</h2><p>Extra.</p>' +
        '<ol><li id="user-content-fn-1"><p>The note.</p></li>Stray.</ol><h3>Heading</h3></section>' +
        '<p>After.</p>',
    );
    expect(made.blocks.map((block) => [block.kind, textOf(block)])).toEqual([
      ['paragraph', 'Text'],
      ['paragraph', 'Extra.'],
      ['paragraph', 'Stray.'],
      ['heading', 'Heading'],
      ['paragraph', 'After.'],
      ['footnotes', ''],
    ]);
    expect(collect(made, 'heading').map((heading) => heading.anchor)).toEqual(['heading']);
    expect(collect(made, 'footnotes')[0]?.items.map((item) => textOf(item.children))).toEqual([
      'The note.',
    ]);
  });

  test('a suggested change with anything else in it is only content', () => {
    const rows =
      '<table><tr><td class="blob-code-deletion">old</td></tr>' +
      '<tr><td class="blob-code-addition">new</td></tr></table>';
    expect(
      tree(`<div class="js-suggested-changes-blob">Suggested change${rows}</div>`).blocks,
    ).toEqual([{ kind: 'suggestion', text: 'new', removed: 'old' }]);
    expect(tree(`<div class="js-suggested-changes-blob">Hidden text${rows}</div>`).blocks).toEqual([
      { kind: 'paragraph', children: [text('Hidden text')] },
      { kind: 'table', align: ['none'], head: [], rows: [[[text('old')]], [[text('new')]]] },
    ]);
  });

  test("a table's caption shows before it", () => {
    expect(
      tree('<table><caption>The <b>cap</b></caption><tr><td>a</td></tr></table>').blocks,
    ).toEqual([
      { kind: 'paragraph', children: [text('The '), { kind: 'strong', children: [text('cap')] }] },
      { kind: 'table', align: ['none'], head: [], rows: [[[text('a')]]] },
    ]);
  });
});

describe('bounds', () => {
  test('HTML nested past the depth limit shows as its text', () => {
    const made = tree(`${'<div>'.repeat(60_000)}deep`);
    expect(made.notes).toEqual(['deep']);
    expect(textOf(made.blocks)).toBe('deep');
    const quotes = tree(`<p>top</p>${'<blockquote>'.repeat(40)}inner`);
    expect(quotes.notes).toEqual(['deep']);
    expect(walk(quotes).depth).toBeLessThanOrEqual(DEFAULT_LIMITS.depth);
    expect(textOf(quotes.blocks)).toBe('topinner');
  });

  test("a template's content, which nothing shows, is never read", () => {
    // A template keeps its content apart from the page, and it could nest without end.
    const made = tree({
      html: `<p>shown</p><template>${'<div>'.repeat(60_000)}</template>`,
      markdown: 'fallback',
    });
    expect(made.blocks).toEqual([{ kind: 'paragraph', children: [text('shown')] }]);
  });

  test('HTML that would build too much shows from its Markdown', () => {
    // A formatting element closed early is made again for every later run of text.
    const bold = Array.from({ length: 1_000 }, (_, i) => `<b id=${i}>`).join('');
    const html = `${'<div>'.repeat(200)}${bold}${'</div>x'.repeat(200)}`;
    expect(html.length).toBeLessThan(20_000);
    expect(tree({ html, markdown: 'From *Markdown*.' }).blocks).toEqual([
      {
        kind: 'paragraph',
        children: [text('From '), { kind: 'emphasis', children: [text('Markdown')] }, text('.')],
      },
    ]);
  });

  test('the node limit holds, and the rest shows as text', () => {
    const made = tree('<p>a <b>b</b></p>'.repeat(20_000));
    expect(made.notes).toEqual(['nodes']);
    expect(walk(made).nodes).toBeLessThanOrEqual(DEFAULT_LIMITS.nodes);
    expect(textOf(made.blocks.at(-1))).toMatch(/^a b\n\na b/);
  });

  test('footnotes past the node limit show as their text', () => {
    const notes = Array.from(
      { length: 30 },
      (_, n) => `<li id="user-content-fn-${n}"><p>Note ${n}.</p></li>`,
    ).join('');
    const made = githubTree(
      { html: `<p>x</p><section data-footnotes><ol>${notes}</ol></section>`, markdown: '' },
      { limits: { nodes: 40 } },
    );
    expect(problems(made, { ...DEFAULT_LIMITS, nodes: 40 })).toEqual([]);
    expect(made.notes).toEqual(['nodes']);
    expect(textOf(made.blocks.at(-1))).toContain('Note 29.');
  });

  test('every depth a caller may set holds, footnotes included', () => {
    const html = fixture('constructs.html');
    const markdown = fixture('constructs.md');
    const over: unknown[] = [];
    for (let depth = 1; depth <= 6; depth++) {
      const limits = resolveLimits({ depth });
      const fromHtml = problems(githubTree({ html, markdown: '' }, { page: PAGE, limits }), limits);
      const fromMarkdown = problems(markdownTree(markdown, { page: PAGE, limits }), limits);
      if (fromHtml.length > 0 || fromMarkdown.length > 0) {
        over.push([depth, fromHtml[0], fromMarkdown[0]]);
      }
    }
    expect(over).toEqual([]);
  });

  test('every limit, held to the node', () => {
    const html = fixture('constructs.html');
    const over: unknown[] = [];
    for (let nodes = 16; nodes <= 400; nodes += 7) {
      const walked = walk(githubTree({ html, markdown: '' }, { page: PAGE, limits: { nodes } }), {
        ...DEFAULT_LIMITS,
        nodes,
      });
      if (walked.problems.length > 0) over.push([nodes, walked.problems[0]]);
    }
    expect(over).toEqual([]);
  });
});
