/**
 * GitHub's rendering of a post (`bodyHTML`) to Lo's tree. GitHub has already sanitized it, but it's
 * read as untrusted anyway: parsed with a cap on the elements built and the attributes they carry,
 * stripped of what GitHub never shows, flattened past a depth before anything that recurses reads
 * it, sanitized again against an allowlist far tighter than GitHub's own, and mapped by a closed
 * switch that knows GitHub's markup (mentions, alerts, task lists, highlighted code, suggested
 * changes, footnotes, math and diagrams) as GitHub renders it. Every link and image passes the same
 * rules as Markdown's, through the same builder. A rendering too long to read, or one that would
 * build too much, shows from the post's Markdown.
 */

import type { Element, ElementContent, Properties, Root, RootContent } from 'hast';
import { fromParse5 } from 'hast-util-from-parse5';
import { sanitize, type Schema } from 'hast-util-sanitize';

import { append, assemble, type FootnotePart, type Part } from './assemble.ts';
import { Builder } from './build.ts';
import { parseHtml, prepare, REMOVED } from './html.ts';
import { MAX_CODE_TOKENS, resolveLimits, type Limits } from './limits.ts';
import { fragmentName, permalink } from './links.ts';
import { finish, markdownTree } from './markdown.ts';
import type { Repo } from './references.ts';
import {
  CODE_TOKENS,
  type Alert,
  type Block,
  type Code,
  type CodeSource,
  type CodeToken,
  type Inline,
  type ListItem,
  type Note,
  type Suggestion,
  type Table,
  type Tree,
} from './tree.ts';

/** A post as GitHub gives it: its rendering, and the Markdown it was rendered from. */
export interface Post {
  html: string;
  markdown: string;
}

export interface GithubOptions {
  /** The address of the page the post is on, which relative links resolve against. */
  page?: string;
  /** The repository the post is in, for its Markdown when that's what shows. */
  repo?: Repo;
  limits?: Partial<Limits>;
}

/** How many elements deep the HTML may nest, for each level of the tree's depth limit. */
const ELEMENTS_PER_LEVEL = 4;

/** How many elements a parse may build, for each node the tree may hold. */
const ELEMENTS_PER_NODE = 4;

/**
 * `post` as Lo's tree, from GitHub's rendering, or from its Markdown when the rendering is longer
 * than the limit on HTML, would build too many elements, or overflows the stack anyway. Pure and
 * synchronous; never throws on any text.
 */
export function githubTree(post: Post, options: GithubOptions = {}): Tree {
  const limits = resolveLimits(options.limits);
  const fromMarkdown = (): Tree =>
    markdownTree(post.markdown, { page: options.page, repo: options.repo, limits });
  if (utf8Length(post.html, limits.html) > limits.html) return fromMarkdown();
  const fragment = parseHtml(post.html.toWellFormed(), ELEMENTS_PER_NODE * limits.nodes);
  if (!fragment) return fromMarkdown();
  try {
    const notes = new Set<Note>();
    if (prepare(fragment, ELEMENTS_PER_LEVEL * limits.depth)) notes.add('deep');
    const root = sanitize(fromParse5(fragment), SCHEMA);
    if (root.type !== 'root') return finish([], notes, []);
    unwrapSpans(root);
    const builder = new Builder(limits, notes, options.page);
    return finish(new Mapper(root, builder).map(), notes, builder.diagnostics);
  } catch (error) {
    // Nothing recurses past the elements' depth limit, so this is a backstop.
    if (!(error instanceof RangeError)) throw error;
    return fromMarkdown();
  }
}

/** `text`'s length in UTF-8 bytes, counted no further than past `limit`. */
function utf8Length(text: string, limit: number): number {
  // A UTF-16 unit is at least one byte, so a text longer in units is longer in bytes.
  if (text.length > limit) return text.length;
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

const ALERTS = ['note', 'tip', 'important', 'warning', 'caution'] as const;

/**
 * The elements and attributes the mapping reads, and nothing else. Any other element is replaced
 * by its children; scripts, styles and the like are already gone. Classes and `data-*` attributes
 * stay only with the values GitHub's markup uses, which the mapping reads to know a mention, an
 * alert or a footnote; no class, style or attribute reaches the tree.
 */
export const SCHEMA: Schema = {
  tagNames: [
    'a',
    'b',
    'blockquote',
    'br',
    'code',
    'dd',
    'del',
    'details',
    'div',
    'dl',
    'dt',
    'em',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'i',
    'img',
    'input',
    'kbd',
    'li',
    'math-renderer',
    'ol',
    'p',
    'picture',
    'pre',
    's',
    'samp',
    'section',
    'source',
    'span',
    'strike',
    'strong',
    'sub',
    'summary',
    'sup',
    'table',
    'tbody',
    'td',
    'tfoot',
    'th',
    'thead',
    'tr',
    'tt',
    'ul',
    'var',
    'video',
  ],
  attributes: {
    a: [
      'href',
      'dataFootnoteRef',
      'dataFootnoteBackref',
      ['className', 'user-mention', 'team-mention', 'anchor'],
    ],
    img: ['src', 'alt', 'title', 'width', 'height', ['className', 'emoji']],
    source: ['srcSet', 'media'],
    div: [
      [
        'className',
        'markdown-alert',
        ...ALERTS.map((type) => `markdown-alert-${type}`),
        'highlight',
        /^highlight-(?:source|text)-[\w+#.-]{1,64}$/,
        'js-suggested-changes-blob',
        'Box--condensed',
        'blob-wrapper-embedded',
      ],
    ],
    p: [['className', 'markdown-alert-title']],
    pre: ['lang'],
    span: [['className', /^pl-[a-z0-9]{1,8}$/]],
    li: ['id', ['className', 'task-list-item']],
    input: [['type', 'checkbox'], 'checked'],
    section: [
      'dataFootnotes',
      'dataType',
      ['className', 'footnotes', 'js-render-needs-enrichment'],
    ],
    'math-renderer': [['className', 'js-display-math', 'js-inline-math']],
    ol: ['start'],
    th: ['align'],
    td: [
      'align',
      'dataLineNumber',
      ['className', 'blob-code-addition', 'blob-code-deletion', 'blob-num', 'blob-code'],
    ],
    details: ['open', ['className', 'details-reset']],
    video: ['src'],
  },
  // The mapping reads ids only as names; nothing it builds is an id.
  clobber: [],
  protocols: { href: ['http', 'https'], src: ['http', 'https'] },
  required: {},
  ancestors: {},
  // Removed already, with their content; removed again here, should any reach this far.
  strip: [...REMOVED],
  allowComments: false,
  allowDoctypes: false,
};

/** Elements that stand as blocks of their own; any other is inline. */
const BLOCK_TAGS = new Set([
  'blockquote',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);

function isElement(node: RootContent | ElementContent | undefined, tag?: string): node is Element {
  return node?.type === 'element' && (tag === undefined || node.tagName === tag);
}

function isBlock(node: RootContent | ElementContent): boolean {
  if (!isElement(node)) return false;
  if (node.tagName === 'math-renderer') return hasClass(node, 'js-display-math');
  return BLOCK_TAGS.has(node.tagName);
}

function classes(node: Element): string[] {
  const value = node.properties['className'];
  return Array.isArray(value) ? value.map(String) : [];
}

function hasClass(node: Element, name: string): boolean {
  return classes(node).includes(name);
}

function property(node: Element, name: keyof Properties): string | undefined {
  const value = node.properties[name];
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined;
}

function isBlank(node: RootContent | ElementContent): boolean {
  return node.type === 'text' && node.value.trim() === '';
}

/** The text in `node`, read with an explicit stack, newlines setting blocks apart. */
export function textOf(node: Root | RootContent | ElementContent): string {
  let text = '';
  const stack: (Root | RootContent | ElementContent | '\n')[] = [node];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (next === '\n') {
      text += '\n';
      continue;
    }
    if (next.type === 'text') {
      text += next.value;
      continue;
    }
    if (next.type !== 'element' && next.type !== 'root') continue;
    if (next.type === 'element' && next.tagName === 'br') {
      text += '\n';
      continue;
    }
    const apart = next.type === 'element' && BLOCK_TAGS.has(next.tagName);
    if (apart) stack.push('\n');
    for (let i = next.children.length - 1; i >= 0; i--) stack.push(next.children[i]!);
    if (apart) stack.push('\n');
  }
  return text;
}

/** The text in `node` exactly as written, as code keeps it. */
function rawText(node: Element): string {
  let text = '';
  const stack: ElementContent[] = [node];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (next.type === 'text') text += next.value;
    else if (next.type === 'element') {
      for (let i = next.children.length - 1; i >= 0; i--) stack.push(next.children[i]!);
    }
  }
  return text;
}

/**
 * What GitHub's highlighter says a stretch of code is, by its class, as one of Lo's syntax tokens.
 * A class that isn't here says the stretch is plain, inside another too, as a value put in a string.
 */
const HIGHLIGHTED: ReadonlyMap<string, CodeToken> = new Map([
  ['pl-c', 'comment'],
  ['pl-c1', 'constant'],
  ['pl-cce', 'string-escape'],
  ['pl-e', 'attribute'],
  ['pl-en', 'function'],
  ['pl-ent', 'tag'],
  ['pl-k', 'keyword'],
  ['pl-kos', 'punctuation'],
  ['pl-mb', 'emphasis-strong'],
  ['pl-mh', 'title'],
  ['pl-mi', 'emphasis'],
  ['pl-ml', 'punctuation-list_marker'],
  ['pl-pds', 'string'],
  ['pl-s', 'string'],
  ['pl-sr', 'string-regex'],
  ['pl-v', 'type'],
]);

/**
 * The code in `node` exactly as written, and what GitHub's highlighter says its stretches are, as
 * {@link Code} has them: the first `most`.
 */
function highlighted(node: Element, most: number): { text: string; tokens: number[] } {
  let text = '';
  const tokens: number[] = [];
  const stack: { node: ElementContent; is: CodeToken | undefined }[] = [{ node, is: undefined }];
  while (stack.length > 0) {
    const { node: next, is } = stack.pop()!;
    if (next.type === 'text') {
      const from = text.length;
      text += next.value;
      if (is === undefined || next.value === '') continue;
      // GitHub says "constant" of `=` in the languages it reads whole.
      const token = CODE_TOKENS.indexOf(
        is === 'constant' && !/\w/.test(next.value) ? 'operator' : is,
      );
      // One that goes on from the last is the same stretch.
      if (tokens.at(-1) === token && tokens.at(-2) === from)
        tokens[tokens.length - 2] = text.length;
      else if (tokens.length < 3 * most) tokens.push(from, text.length, token);
    } else if (next.type === 'element') {
      const said = classes(next).find((name) => name.startsWith('pl-'));
      const own = said === undefined ? is : HIGHLIGHTED.get(said);
      for (let i = next.children.length - 1; i >= 0; i--) {
        stack.push({ node: next.children[i]!, is: own });
      }
    }
  }
  return { text, tokens };
}

/** What `tokens` say of a text from `from` to `to`, for that stretch of it put at `at` in another. */
function within(tokens: readonly number[], from: number, to: number, at: number): number[] {
  const kept: number[] = [];
  for (let each = 0; each < tokens.length; each += 3) {
    const start = Math.max(tokens[each]!, from);
    const end = Math.min(tokens[each + 1]!, to);
    if (start < end) kept.push(start - from + at, end - from + at, tokens[each + 2]!);
  }
  return kept;
}

/** What the head over a permalink's lines says between its links: "Lines 7 to 9 in". */
const HEAD = /^Lines? [\d,]+(?: to [\d,]+)? in$/;

/** Whether `node` holds code GitHub highlighted: a block, or the lines a permalink is to. */
function isHighlighted(node: Element): boolean {
  return hasClass(node, 'highlight') || hasClass(node, 'blob-wrapper-embedded');
}

/**
 * Puts what's in each `span` of `root` in its place, but for the code GitHub highlighted, whose
 * `span`s say what its words are. With an explicit stack, so no nesting overflows it.
 */
function unwrapSpans(root: Root): void {
  const stack: (Root | Element)[] = [root];
  while (stack.length > 0) {
    const parent = stack.pop()!;
    if (parent.type === 'element' && isHighlighted(parent)) continue;
    const children: (RootContent | ElementContent)[] = [];
    const waiting = parent.children.toReversed();
    while (waiting.length > 0) {
      const next = waiting.pop()!;
      if (!isElement(next, 'span')) children.push(next);
      else for (let i = next.children.length - 1; i >= 0; i--) waiting.push(next.children[i]!);
    }
    parent.children = children as typeof parent.children;
    for (const child of children) if (isElement(child)) stack.push(child);
  }
}

/** Text as it reads on the page: every run of spaces and newlines one space. */
function collapse(text: string): string {
  return text.replace(/[ \t\n\r\f]+/g, ' ');
}

/** Plain text kept for a stand-in: its lines, without the blank ones around them. */
function lines(text: string): string {
  return text
    .split('\n')
    .map((line) => collapse(line).trim())
    .filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== ''))
    .join('\n')
    .trim();
}

class Mapper {
  private readonly root: Root;
  private readonly builder: Builder;
  private readonly headings = new Map<Element, string>();
  /** Each footnote's number, by its name. */
  private readonly footnotes = new Map<string, number>();
  /** How many more stretches of code may say what they are. */
  private codeTokens = MAX_CODE_TOKENS;

  constructor(root: Root, builder: Builder) {
    this.root = root;
    this.builder = builder;
  }

  map(): Block[] {
    const parts: Part[] = [];
    const footnotes: FootnotePart[] = [];
    let run: RootContent[] = [];
    const endRun = (): void => {
      if (run.some((node) => !isBlank(node))) parts.push(this.part(run));
      run = [];
    };
    for (const node of this.root.children) {
      if (isFootnotes(node)) {
        endRun();
        const { parts: items, rest } = this.footnoteParts(node);
        append(footnotes, items);
        // Whatever else the section holds shows where it was.
        if (rest.some((child) => !isBlank(child))) parts.push(this.part(rest));
      } else if (isBlock(node)) {
        endRun();
        parts.push(this.part([node]));
      } else {
        run.push(node);
      }
    }
    endRun();
    this.nameHeadings();
    return assemble(this.builder, parts, footnotes, (index) =>
      parts
        .slice(index)
        .map((part) => part.plain())
        .join('\n\n'),
    );
  }

  private part(nodes: readonly RootContent[]): Part {
    const plain = (): string => lines(nodes.map((node) => textOf(node)).join(''));
    return { build: () => this.blocks(nodes), plain };
  }

  /**
   * The footnotes in GitHub's footnote section, each named as its references name it, and the
   * rest of what the section holds besides its heading.
   */
  private footnoteParts(section: Element): { parts: FootnotePart[]; rest: ElementContent[] } {
    const label = footnoteLabel(section);
    const list = section.children.find((child) => isElement(child, 'ol'));
    const rest: ElementContent[] = [];
    for (const child of section.children) {
      if (child === label) continue;
      if (child === list && isElement(list)) {
        for (const item of list.children) if (!isElement(item, 'li')) rest.push(item);
      } else {
        rest.push(child);
      }
    }
    if (!isElement(list)) return { parts: [], rest };
    const items = list.children.filter((child): child is Element => isElement(child, 'li'));
    // References name the first footnote with each name. One with no name, or a name already
    // taken, still shows, under a name no reference can mean, given once every name is known.
    const taken = new Set<string>();
    const names = items.map((item) => {
      const name = fragmentName(`#${property(item, 'id') ?? ''}`) ?? '';
      if (name === '' || taken.has(name) || this.footnotes.has(name)) return undefined;
      taken.add(name);
      return name;
    });
    const parts = items.map((item, index) => {
      const number = index + 1;
      let name = names[index];
      for (let repeat = 1; name === undefined; repeat++) {
        const candidate = `fn-${number}-${repeat}`;
        if (taken.has(candidate) || this.footnotes.has(candidate)) continue;
        taken.add(candidate);
        name = candidate;
      }
      this.footnotes.set(name, number);
      this.builder.anchors.reserve(name);
      this.builder.references.set(name, `[${number}]`);
      return {
        name,
        number,
        build: () => this.blocks(item.children),
        plain: () => lines(textOf(item)),
      };
    });
    return { parts, rest };
  }

  /** Names every heading, in order, as GitHub makes its anchors, so links find them. */
  private nameHeadings(): void {
    const stack: (Root | RootContent)[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.type !== 'element' && node.type !== 'root') continue;
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName)) {
        this.headings.set(node, this.builder.anchors.heading(collapse(textOf(node)).trim()));
        continue;
      }
      // The footnote section's own heading is the renderer's to show.
      const label = node.type === 'element' && isFootnotes(node) ? footnoteLabel(node) : undefined;
      for (let i = node.children.length - 1; i >= 0; i--) {
        if (node.children[i] !== label) stack.push(node.children[i]!);
      }
    }
  }

  // The mapping: a closed switch over the elements the schema lets through, recursing no deeper
  // than the elements nest, which `prepare` capped.

  /** Blocks from `nodes`, inline content between blocks gathered into paragraphs. */
  private blocks(nodes: readonly (RootContent | ElementContent)[]): Block[] {
    const out: Block[] = [];
    let run: (RootContent | ElementContent)[] = [];
    const endRun = (): void => {
      if (run.length > 0) {
        const children = this.paragraph(run);
        if (children.length > 0) out.push({ kind: 'paragraph', children });
      }
      run = [];
    };
    for (const node of nodes) {
      if (isElement(node) && isBlock(node)) {
        endRun();
        append(out, this.block(node));
      } else {
        run.push(node);
      }
    }
    endRun();
    return out;
  }

  private block(node: Element): Block[] {
    switch (node.tagName) {
      case 'p': {
        const children = this.paragraph(node.children);
        return children.length > 0 ? [{ kind: 'paragraph', children }] : [];
      }
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        return [
          {
            kind: 'heading',
            level: headingLevel(node.tagName),
            anchor: this.headings.get(node) ?? '',
            children: this.paragraph(node.children),
          },
        ];
      case 'blockquote':
        return [{ kind: 'quote', children: this.blocks(node.children) }];
      case 'ul':
      case 'ol':
        return [this.list(node)];
      case 'pre':
        return [this.pre(node)];
      case 'table':
        return this.table(node);
      case 'hr':
        return [{ kind: 'rule' }];
      case 'details': {
        const video = attachedVideo(node);
        if (video === undefined) return [this.details(node)];
        const children = this.video(video.node, video.name, false);
        return children.length > 0 ? [{ kind: 'paragraph', children }] : [];
      }
      case 'div':
        return this.div(node);
      case 'section':
        return this.section(node);
      case 'math-renderer':
        return [{ kind: 'code', language: 'math', text: math(rawText(node)) }];
      case 'dt': {
        const children = this.paragraph(node.children);
        return children.length > 0
          ? [{ kind: 'paragraph', children: [{ kind: 'strong', children }] }]
          : [];
      }
      default:
        // `dl`, `dd`, `li`, `summary` and table parts out of place: their content.
        return this.blocks(node.children);
    }
  }

  /**
   * GitHub's alerts, highlighted code, code linked to and review comments' suggested changes are
   * `div`s; any other `div` is its content.
   */
  private div(node: Element): Block[] {
    const names = classes(node);
    if (names.includes('js-suggested-changes-blob')) {
      const suggestion = suggested(node);
      return suggestion ? [suggestion] : this.blocks(node.children);
    }
    if (names.includes('markdown-alert')) {
      const type = ALERTS.find((alert) => names.includes(`markdown-alert-${alert}`));
      if (type) {
        // GitHub's title ("Note" and the like) comes first, and is the renderer's to show.
        const title = node.children.find((child) => !isBlank(child));
        const rest =
          isElement(title, 'p') && hasClass(title, 'markdown-alert-title')
            ? node.children.filter((child) => child !== title)
            : node.children;
        const alert: Alert = { kind: 'alert', type, children: this.blocks(rest) };
        return [alert];
      }
      return [{ kind: 'quote', children: this.blocks(node.children) }];
    }
    if (names.includes('highlight')) {
      const scope = names.find((name) => /^highlight-(?:source|text)-/.test(name));
      const language = scope?.replace(/^highlight-(?:source|text)-/, '').split('-')[0];
      return [this.highlight(node, language)];
    }
    if (names.includes('Box--condensed') || names.includes('blob-wrapper-embedded')) {
      const code = this.linked(node);
      if (code) return [code];
    }
    return this.blocks(node.children);
  }

  /**
   * The lines a permalink is to, which GitHub shows in its place: a table with a row for each, under
   * a head that links to them by their file's name, says which they are, and links to their commit.
   * With no head, as once it's drawn as what's in it, it's the lines alone. Undefined for a box with
   * no lines, or with anything else beside them, which is only content.
   */
  private linked(node: Element): Code | undefined {
    const links: Element[] = [];
    const numbers: number[] = [];
    const cells: Element[] = [];
    let words = '';
    const stack: ElementContent[] = node.children.toReversed();
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (next.type === 'text') words += next.value;
      if (next.type !== 'element') continue;
      if (next.tagName === 'a') links.push(next);
      else if (next.tagName === 'td' && hasClass(next, 'blob-num')) {
        numbers.push(Number(property(next, 'dataLineNumber')));
      } else if (next.tagName === 'td' && hasClass(next, 'blob-code')) cells.push(next);
      else for (let i = next.children.length - 1; i >= 0; i--) stack.push(next.children[i]!);
    }
    words = collapse(words).trim();
    if (cells.length === 0) return undefined;
    const [file, commit, ...more] = links;
    if (!file && words === '') return this.rows(cells);
    if (!file || !commit || more.length > 0 || !HEAD.test(words)) return undefined;
    const code = this.rows(cells);
    const href = property(file, 'href');
    const target = href === undefined ? undefined : this.builder.target(href);
    const url = target?.kind === 'web' ? target.url : undefined;
    const page = url === undefined ? undefined : permalink(url);
    const from: CodeSource = { file: collapse(textOf(file)).trim() };
    if (url !== undefined) from.url = url;
    // The rows count up from the line the address picks out, or say nothing Lo can hold to it.
    const [first = 0] = numbers;
    const count = code.text.split('\n').length;
    const counted = numbers.length === count && numbers.every((each, at) => each === first + at);
    if (counted && Number.isSafeInteger(first) && first > 0) {
      if (url === undefined || page?.from === first) from.line = first;
    }
    const id = textOf(commit).trim();
    if (/^[\da-f]{7,40}$/.test(id) && page?.commit.startsWith(id)) from.commit = id;
    return { ...code, from };
  }

  /**
   * The code in `cells`, a line in each. GitHub puts a space before and after the line's own text,
   * and where it puts a newline too, that's no part of the line either.
   */
  private rows(cells: readonly Element[]): Code {
    let text = '';
    const tokens: number[] = [];
    for (const [index, cell] of cells.entries()) {
      const row = highlighted(cell, this.codeTokens - tokens.length / 3);
      const from = row.text.startsWith(' ') ? 1 : 0;
      let to = row.text.length;
      for (const end of ['\n', ' ', '\n']) if (to > from && row.text[to - 1] === end) to -= 1;
      if (index > 0) text += '\n';
      tokens.push(...within(row.tokens, from, to, text.length));
      text += row.text.slice(from, to);
    }
    return this.code(text, tokens);
  }

  /** Code GitHub highlighted, in `language` where it says, with what it says its words are. */
  private highlight(node: Element, language: string | undefined): Code {
    const { text: written, tokens } = highlighted(node, this.codeTokens);
    const text = withoutNewline(written);
    return this.code(text, within(tokens, 0, text.length, 0), language);
  }

  /** `text` as code, `tokens` of its stretches counted among those the post may have. */
  private code(text: string, tokens: number[], language?: string): Code {
    this.codeTokens -= tokens.length / 3;
    const code: Code =
      language && isLanguage(language) ? { kind: 'code', language, text } : { kind: 'code', text };
    if (tokens.length > 0) code.tokens = tokens;
    return code;
  }

  /** A diagram GitHub renders in the page, as its code; any other section, its content. */
  private section(node: Element): Block[] {
    if (hasClass(node, 'js-render-needs-enrichment')) {
      const pre = find(node, 'pre');
      const language = (pre && property(pre, 'lang')) ?? property(node, 'dataType');
      const text = withoutNewline(rawText(pre ?? node));
      return [
        language && isLanguage(language)
          ? { kind: 'code', language, text }
          : { kind: 'code', text },
      ];
    }
    return this.blocks(node.children);
  }

  private pre(node: Element): Block {
    const text = withoutNewline(rawText(node));
    const language = property(node, 'lang');
    if (language === 'suggestion') return { kind: 'suggestion', text };
    return language && isLanguage(language)
      ? { kind: 'code', language, text }
      : { kind: 'code', text };
  }

  private list(node: Element): Block {
    const ordered = node.tagName === 'ol';
    const start = Number(property(node, 'start') ?? 1);
    const items: ListItem[] = [];
    let tight = true;
    let loose: (RootContent | ElementContent)[] = [];
    const endLoose = (): void => {
      if (loose.some((child) => !isBlank(child))) items.push({ children: this.blocks(loose) });
      loose = [];
    };
    for (const child of node.children) {
      if (!isElement(child, 'li')) {
        loose.push(child);
        continue;
      }
      endLoose();
      if (child.children.some((grandchild) => isElement(grandchild, 'p'))) tight = false;
      items.push(this.item(child));
    }
    endLoose();
    return {
      kind: 'list',
      ordered,
      start: ordered && Number.isSafeInteger(start) && start >= 0 && start < 1e9 ? start : 1,
      tight,
      items,
    };
  }

  /**
   * A list item, ticked or not when it's a task: GitHub marks it with a checkbox first, in its
   * first paragraph when the list is loose.
   */
  private item(node: Element): ListItem {
    if (!hasClass(node, 'task-list-item')) return { children: this.blocks(node.children) };
    const children = [...node.children];
    const first = children.findIndex((child) => !isBlank(child));
    const lead = children[first];
    if (isElement(lead, 'p')) {
      const inner = [...lead.children];
      const box = withoutCheckbox(inner);
      if (box === undefined) return { children: this.blocks(node.children) };
      children[first] = { ...lead, children: inner };
      return { checked: box, children: this.blocks(children) };
    }
    const box = withoutCheckbox(children);
    if (box === undefined) return { children: this.blocks(node.children) };
    return { checked: box, children: this.blocks(children) };
  }

  /** A table, after what it holds besides its rows: its caption, which GitHub shows as text. */
  private table(node: Element): Block[] {
    const rows: { cells: Element[]; head: boolean }[] = [];
    const caption = node.children.filter(
      (child) => !isElement(child) || !['tr', 'thead', 'tbody', 'tfoot'].includes(child.tagName),
    );
    // Rows in order, through the table's sections, which nest no further.
    const visit = (parent: Element, head: boolean): void => {
      for (const child of parent.children) {
        if (!isElement(child)) continue;
        if (child.tagName === 'tr') {
          const cells = child.children.filter(
            (cell): cell is Element => isElement(cell, 'td') || isElement(cell, 'th'),
          );
          rows.push({ cells, head: head || cells.every((cell) => cell.tagName === 'th') });
        } else if (['thead', 'tbody', 'tfoot'].includes(child.tagName)) {
          visit(child, child.tagName === 'thead');
        }
      }
    };
    visit(node, false);
    const headRow = rows[0]?.head ? rows.shift() : undefined;
    const cell = (element: Element): Inline[] => this.paragraph(element.children);
    const head = headRow?.cells.map(cell) ?? [];
    const align = (headRow?.cells ?? rows[0]?.cells ?? []).map((element) => {
      const value = property(element, 'align');
      return value === 'left' || value === 'center' || value === 'right' ? value : 'none';
    });
    const table: Table = {
      kind: 'table',
      align,
      head,
      rows: rows.map((row) => row.cells.map(cell)),
    };
    return [...this.blocks(caption), table];
  }

  private details(node: Element): Block {
    const summary = node.children.find((child) => isElement(child, 'summary'));
    const rest = node.children.filter((child) => child !== summary);
    return {
      kind: 'details',
      open: node.properties['open'] !== undefined && node.properties['open'] !== false,
      summary: isElement(summary) ? this.paragraph(summary.children) : [],
      children: this.blocks(rest),
    };
  }

  /** Inline content laid out as on the page: spaces collapsed, and none at a line's ends. */
  private paragraph(nodes: readonly (RootContent | ElementContent)[]): Inline[] {
    const out = this.inlines(nodes, false);
    trimInlines(out);
    return out;
  }

  /** Inline nodes. `linked` when inside a link, where another link can't go. */
  private inlines(nodes: readonly (RootContent | ElementContent)[], linked: boolean): Inline[] {
    const out: Inline[] = [];
    for (const node of nodes) {
      if (node.type === 'text') push(out, [{ kind: 'text', value: collapse(node.value) }]);
      else if (node.type === 'element') push(out, this.inline(node, linked));
    }
    return out;
  }

  private inline(node: Element, linked: boolean): Inline[] {
    const made = this.element(node, linked);
    // A container with nothing in it shows nothing, and isn't kept to fill the tree.
    return made.filter((inline) => !('children' in inline) || inline.children.length > 0);
  }

  private element(node: Element, linked: boolean): Inline[] {
    const children = (inLink = linked): Inline[] => this.inlines(node.children, inLink);
    switch (node.tagName) {
      case 'a':
        return this.anchor(node, linked);
      case 'img':
        if (hasClass(node, 'emoji')) {
          const alt = property(node, 'alt') ?? property(node, 'title') ?? '';
          return alt === '' ? [] : [{ kind: 'text', value: alt }];
        }
        return this.image(node, linked);
      case 'picture':
        return this.picture(node, linked);
      case 'source':
        return [];
      case 'br':
        return [{ kind: 'break' }];
      case 'strong':
      case 'b':
        return [{ kind: 'strong', children: children() }];
      case 'em':
      case 'i':
      case 'var':
        return [{ kind: 'emphasis', children: children() }];
      case 'del':
      case 's':
      case 'strike':
        return [{ kind: 'strike', children: children() }];
      case 'code':
      case 'samp':
      case 'tt':
        return [{ kind: 'inlineCode', value: rawText(node) }];
      case 'sub':
        return [{ kind: 'sub', children: children() }];
      case 'sup': {
        // GitHub writes a footnote's reference as a link in `sup`.
        const only = node.children.filter((child) => !isBlank(child));
        if (
          only.length === 1 &&
          isElement(only[0], 'a') &&
          only[0].properties['dataFootnoteRef'] !== undefined
        ) {
          return this.anchor(only[0], linked);
        }
        return [{ kind: 'sup', children: children() }];
      }
      case 'kbd':
        return [{ kind: 'kbd', children: children() }];
      case 'math-renderer':
        return [{ kind: 'inlineCode', value: math(rawText(node)) }];
      case 'video':
        return this.video(node, '', linked);
      case 'details': {
        // In a table's cell, as anywhere GitHub draws a video in a line.
        const video = attachedVideo(node);
        return video === undefined ? children() : this.video(video.node, video.name, linked);
      }
      case 'input':
        return [];
      default:
        // Blocks within inline content, and anything else: their content.
        return children();
    }
  }

  /** A `<video>`, called `name` where GitHub says. */
  private video(node: Element, name: string, linked: boolean): Inline[] {
    const src = property(node, 'src');
    return src === undefined ? [] : this.builder.video(src, name, linked);
  }

  /** An `<img>`: where it is, its alt text, its size, and where it is in each theme, if given. */
  private image(node: Element, linked: boolean, themes: Themes = {}): Inline[] {
    return this.builder.image(
      property(node, 'src'),
      collapse(property(node, 'alt') ?? ''),
      linked,
      {
        width: node.properties['width'],
        height: node.properties['height'],
        ...themes,
      },
    );
  }

  /**
   * A `<picture>`: its `<img>`, with where it is in a dark theme and a light one where a source
   * says, by `prefers-color-scheme`, as GitHub's pictures for each theme do. A browser takes the
   * first source whose media matches; any other source, it would take over the image in either
   * theme, so is passed over here, and the image shown as it is.
   */
  private picture(node: Element, linked: boolean): Inline[] {
    const image = node.children.find((child) => isElement(child, 'img'));
    if (!isElement(image)) return [];
    const themes: Themes = {};
    for (const source of node.children) {
      if (source === image) break;
      if (!isElement(source, 'source')) continue;
      const theme = schemeOf(property(source, 'media'));
      const at = property(source, 'srcSet')?.trim();
      // One address, with no width or density after it: GitHub gives one for each theme.
      if (theme === undefined || at === undefined || at === '' || /[\s,]/.test(at)) continue;
      themes[theme] ??= at;
    }
    return this.image(image, linked, themes);
  }

  private anchor(node: Element, linked: boolean): Inline[] {
    const href = property(node, 'href');
    if (node.properties['dataFootnoteRef'] !== undefined) {
      const name = href === undefined ? undefined : fragmentName(href);
      const number = name === undefined ? undefined : this.footnotes.get(name);
      if (name !== undefined && number !== undefined)
        return [{ kind: 'footnoteReference', name, number }];
      return this.inlines(node.children, linked);
    }
    // Footnotes' links back, and headings' permalinks, are the renderer's to draw: GitHub's hold
    // an arrow, or only an icon. Anything else marked as one is an ordinary link.
    const written = collapse(textOf(node)).trim();
    const pictured = find(node, 'img') !== undefined;
    if (
      node.properties['dataFootnoteBackref'] !== undefined &&
      /^↩\d*$/.test(written) &&
      !pictured
    ) {
      return [];
    }
    if (hasClass(node, 'anchor') && written === '' && !pictured) return [];
    if (hasClass(node, 'user-mention') || hasClass(node, 'team-mention')) {
      if (written.startsWith('@') && !linked)
        return this.builder.mention(written.slice(1), written);
    }
    // GitHub links each image to itself; the image is enough.
    const content = node.children.filter((child) => !isBlank(child));
    const [image] = content;
    if (
      content.length === 1 &&
      isElement(image, 'img') &&
      href !== undefined &&
      property(image, 'src') === href
    ) {
      return this.inline(image, linked);
    }
    if (href === undefined || linked) return this.inlines(node.children, linked);
    return this.builder.link(href, this.inlines(node.children, true));
  }
}

/**
 * The video GitHub drew in `node`, a fold, if it's one of GitHub's own for a video: open, with its
 * file's name as its title, and the video alone in it. A fold the writer made never has its class.
 */
function attachedVideo(node: Element): { node: Element; name: string } | undefined {
  if (!hasClass(node, 'details-reset')) return undefined;
  const content = node.children.filter((child) => !isBlank(child));
  const [summary, video] = content;
  if (content.length !== 2 || !isElement(summary, 'summary') || !isElement(video, 'video')) {
    return undefined;
  }
  return { node: video, name: collapse(textOf(summary)).trim() };
}

/** Where an image is in a dark theme and a light one. */
interface Themes {
  dark?: string;
  light?: string;
}

/** The theme a source's `media` asks for, when it asks for one by `prefers-color-scheme` alone. */
function schemeOf(media: string | undefined): 'dark' | 'light' | undefined {
  const match = /^\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)$/i.exec(media?.trim() ?? '');
  const scheme = match?.[1]?.toLowerCase();
  return scheme === 'dark' || scheme === 'light' ? scheme : undefined;
}

/**
 * A review comment's suggested change as GitHub draws it, a diff: the lines it suggests, in its
 * added rows, and the lines it replaces, in its removed rows. Anything besides the rows and
 * GitHub's label, and it's only content.
 */
function suggested(node: Element): Suggestion | undefined {
  const added: string[] = [];
  const removed: string[] = [];
  let other = '';
  const stack: ElementContent[] = node.children.toReversed();
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (next.type === 'text') other += next.value;
    if (next.type !== 'element') continue;
    if (next.tagName === 'td' && hasClass(next, 'blob-code-addition')) {
      added.push(rawText(next));
    } else if (next.tagName === 'td' && hasClass(next, 'blob-code-deletion')) {
      removed.push(rawText(next));
    } else {
      for (let i = next.children.length - 1; i >= 0; i--) stack.push(next.children[i]!);
    }
  }
  if (collapse(other).trim() !== 'Suggested change') return undefined;
  const text = added.join('\n');
  return removed.length > 0
    ? { kind: 'suggestion', text, removed: removed.join('\n') }
    : { kind: 'suggestion', text };
}

/** Whether `node` is GitHub's footnote section. */
function isFootnotes(node: RootContent | ElementContent): node is Element {
  return isElement(node, 'section') && node.properties['dataFootnotes'] !== undefined;
}

/** The heading GitHub puts first in its footnote section, which the renderer shows its own way. */
function footnoteLabel(section: Element): Element | undefined {
  const first = section.children.find((child) => !isBlank(child));
  return isElement(first, 'h2') && collapse(textOf(first)).trim() === 'Footnotes'
    ? first
    : undefined;
}

/**
 * Takes the checkbox GitHub puts first in a task list's item out of `nodes`, and says whether it
 * was ticked; undefined, leaving `nodes` as they were, when they don't start with one.
 */
function withoutCheckbox(nodes: (RootContent | ElementContent)[]): boolean | undefined {
  const first = nodes.findIndex((child) => !isBlank(child));
  const box = nodes[first];
  if (!isElement(box, 'input') || property(box, 'type') !== 'checkbox') return undefined;
  nodes.splice(0, first + 1);
  return Boolean(box.properties['checked']);
}

/** The first `tag` element in `node`, found with an explicit stack. */
function find(node: Element, tag: string): Element | undefined {
  const stack: ElementContent[] = node.children.toReversed();
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (next.type !== 'element') continue;
    if (next.tagName === tag) return next;
    for (let i = next.children.length - 1; i >= 0; i--) stack.push(next.children[i]!);
  }
  return undefined;
}

function headingLevel(tag: string): 1 | 2 | 3 | 4 | 5 | 6 {
  switch (tag) {
    case 'h1':
      return 1;
    case 'h2':
      return 2;
    case 'h3':
      return 3;
    case 'h4':
      return 4;
    case 'h5':
      return 5;
    default:
      return 6;
  }
}

function isLanguage(name: string): boolean {
  return /^[A-Za-z0-9][\w+#.-]{0,63}$/.test(name);
}

function withoutNewline(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

/** TeX as GitHub writes it for its renderer, without the dollars around it. */
function math(text: string): string {
  const trimmed = text.trim();
  for (const fence of ['$$', '$']) {
    if (
      trimmed.length >= 2 * fence.length &&
      trimmed.startsWith(fence) &&
      trimmed.endsWith(fence)
    ) {
      return trimmed.slice(fence.length, -fence.length).trim();
    }
  }
  return trimmed;
}

/** Adds `nodes` to `out`, joining text to text and leaving out empty text. */
function push(out: Inline[], nodes: readonly Inline[]): void {
  for (const node of nodes) {
    if (node.kind === 'text') {
      if (node.value === '') continue;
      const last = out.at(-1);
      if (last?.kind === 'text') {
        out[out.length - 1] = { kind: 'text', value: last.value + node.value };
        continue;
      }
    }
    out.push(node);
  }
}

/**
 * Takes the spaces off each line's ends, as a page lays text out: at the paragraph's start and
 * end, and either side of each break, at any depth of inline nesting.
 */
function trimInlines(list: Inline[]): void {
  trimEdge(list, 'start');
  trimEdge(list, 'end');
  trimBreaks(list);
}

/** Trims the text at one end of `list`, the first or last text however deeply nested. */
function trimEdge(list: Inline[], edge: 'start' | 'end'): void {
  let children: Inline[] | undefined = list;
  while (children && children.length > 0) {
    const index: number = edge === 'start' ? 0 : children.length - 1;
    const node: Inline = children[index]!;
    if (node.kind === 'text') {
      const value = edge === 'start' ? node.value.trimStart() : node.value.trimEnd();
      if (value === '') {
        children.splice(index, 1);
        continue;
      }
      children[index] = { kind: 'text', value };
      return;
    }
    children = 'children' in node ? node.children : undefined;
  }
}

/** Trims text either side of every break, in `list` and the inline nodes in it. */
function trimBreaks(list: Inline[]): void {
  const kept: Inline[] = [];
  for (const [i, node] of list.entries()) {
    if (node.kind !== 'text') {
      if ('children' in node) trimBreaks(node.children);
      kept.push(node);
      continue;
    }
    let value = node.value;
    if (list[i - 1]?.kind === 'break') value = value.trimStart();
    if (list[i + 1]?.kind === 'break') value = value.trimEnd();
    if (value !== '') kept.push({ kind: 'text', value });
  }
  // A break at the very end shows nothing.
  while (kept.at(-1)?.kind === 'break') kept.pop();
  list.length = 0;
  append(list, kept);
}
