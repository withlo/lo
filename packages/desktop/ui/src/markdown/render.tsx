/**
 * Draws `@lo/markdown`'s tree: a closed switch over each node's `kind`, which makes only Lo's own
 * elements and sets every attribute itself. Nothing in the tree is markup, an attribute, a class or
 * a style, so whatever the text said, the page holds only what this file writes. Text is set only
 * as text, never as HTML. Nothing loads from anywhere but an image and a video, and those only from
 * main, at the address the document's `image` or `video` gives on Lo's scheme for it; without one,
 * each is a link.
 *
 * Links have no address on the page, so each says where it goes in the document's tooltip
 * (`LinkTip.tsx`), unless its words are that address. Following one hands its target to the document,
 * which opens an `https://` page through main or has a plain `http://` one's address copied, as
 * `links.ts` decides; moves to an anchor in itself; or gives an extension's target (an overview's code
 * or term) to whoever shows it. An anchor's name never becomes an id: the document's `Anchors` give
 * each one an id of Lo's own.
 */

import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import type {
  Alert,
  Block,
  Break,
  Code,
  Details,
  Emphasis,
  Extension,
  FootnoteReference,
  Footnotes,
  Heading,
  Image,
  Inline,
  InlineCode,
  Kbd,
  Link,
  List,
  Mention,
  Note,
  Paragraph,
  Plain,
  Quote,
  Rule,
  Strike,
  Strong,
  Sub,
  Suggestion,
  Sup,
  Table,
  Target,
  Text,
  Video as VideoNode,
} from '@lo/markdown';
import { imageSize } from '@lo/markdown';

import { movedByKey } from '../commands/focus.ts';
import type { CopySaid } from '../CopyButton.tsx';
import { UNFOCUSABLE } from '../focus.ts';
import { withoutBidi } from '../controls.ts';
import { Icon } from '../Icon.tsx';
import type { IconName } from '../icons.ts';
import type { NodeKeys } from './keys.ts';
import { goingTo, linkTip } from './links.ts';
import { LinkTipProvider, useLinkTips } from './LinkTip.tsx';
import { inDark, NoPicture, Picture, type ImageSizes } from './Picture.tsx';
import type { Anchors } from './scope.ts';
import { Video } from './Video.tsx';

/**
 * Where a reader followed a link: a page, by the `https://` address to open or the `http://` one to
 * copy (`goingTo`), a name in the document, or the extension's.
 */
export type Followed<X extends Extension = Plain> =
  { kind: 'web'; url: string } | { kind: 'anchor'; name: string } | X['target'];

/**
 * What an extension of the tree, such as the overview format, draws itself. Each is a closed switch
 * of its own over the extension's kinds.
 */
export interface MarkdownExtension<X extends Extension> {
  /** One of the extension's blocks. */
  block?(node: X['block']): ReactNode;
  /** One of the extension's inline nodes. */
  inline?(node: X['inline']): ReactNode;
  /** A run of plain text, in place of its own lines ({@link textLines}). */
  text?(node: Text): ReactNode;
  /** A link to one of the extension's targets, around what the link shows. */
  link?(target: X['target'], children: ReactNode): ReactNode;
  /** A `details` block, in place of the plain fold. */
  details?(node: Details<X>): ReactNode;
  /** A fenced block of code, in place of the plain one. */
  code?(node: Code): ReactNode;
}

/** How a document draws: its anchors, where its links go, and its extension. */
export interface Rendering<X extends Extension = Plain> {
  readonly anchors: Anchors;
  /** A link was followed, from `from`. Where that copies its address, resolves with how it went. */
  follow(target: Followed<X>, from: Element): void | Promise<CopySaid>;
  readonly extension: MarkdownExtension<X>;
  /**
   * Whether links can be followed. A copy of text from elsewhere in the document, such as a
   * term's definition in its hover card, shows them as their text.
   */
  readonly interactive: boolean;
  /**
   * Whether its links take focus: `false` on a surface that takes none, as a term's card, where a
   * link takes a click, which leaves focus where it was, and the keyboard never reaches it.
   */
  readonly focusable?: boolean | undefined;
  /** Whether what's drawn is in a link, whose words a link of its own would be part of. */
  readonly linked?: boolean | undefined;
  /**
   * Which way a paragraph or a heading reads. `auto` leaves it to its own text, as GitHub does, so
   * a line of Hebrew in English docs reads from the right and the rest from the left. Without it
   * each reads as the place it's in does.
   */
  readonly dir?: 'auto' | undefined;
  /**
   * Where to load `url`, one of image `node`'s addresses (its own, or its dark or light theme's),
   * from: an address on Lo's image scheme, which main serves, or nothing to show the image as a
   * link to it. Without this, every image is a link.
   */
  readonly image?: ((node: Image, url: string) => string | undefined) | undefined;
  /** How big images are, for those whose text doesn't say. */
  readonly sizes?: ImageSizes | undefined;
  /**
   * Where to play a video from: an address on Lo's media scheme, which main serves, or nothing to
   * show it as a link to it. Without this, every video is a link.
   */
  readonly video?: ((node: VideoNode) => string | undefined) | undefined;
  /**
   * The lines a suggested change in it replaces, where the tree doesn't say, as Markdown alone
   * doesn't: those the comment is on, as the diff shows them.
   */
  readonly replaced?: string | undefined;
  /**
   * What its nodes are drawn by, in a document whose tree can change while it's on screen: without
   * it, their place among their siblings.
   */
  readonly keys?: NodeKeys | undefined;
}

/** What `node`, `index`th among its siblings, is drawn by. */
function keyOf<X extends Extension>(r: Rendering<X>, node: object, index: number): string | number {
  return r.keys?.of(node, index) ?? index;
}

/** The scheme main serves images on, the only one an image here loads from. */
const IMAGE_SCHEME = 'lo-image:';

/** The scheme main serves videos on, the only one a video here plays from. */
const MEDIA_SCHEME = 'lo-media:';

const RenderingContext = createContext<Rendering<Extension> | undefined>(undefined);

/** Gives `children` the document's rendering. */
export function MarkdownProvider<X extends Extension>({
  rendering,
  children,
}: {
  rendering: Rendering<X>;
  children: ReactNode;
}) {
  return (
    <RenderingContext value={rendering}>
      <LinkTipProvider>{children}</LinkTipProvider>
    </RenderingContext>
  );
}

/** The document's rendering, from the nearest `MarkdownProvider`. */
export function useRendering<X extends Extension = Plain>(): Rendering<X> {
  const rendering = useContext(RenderingContext);
  if (!rendering) throw new Error('Markdown is drawn only inside a MarkdownProvider.');
  return rendering;
}

/** `blocks`, in order. */
export function MarkdownBlocks<X extends Extension = Plain>({
  blocks,
}: {
  blocks: readonly Block<X>[];
}) {
  const r = useRendering<X>();
  return drawBlocks(blocks, r);
}

/** One block. */
export function MarkdownBlock<X extends Extension = Plain>({ node }: { node: Block<X> }) {
  const r = useRendering<X>();
  return drawBlock(node, r);
}

/** Inline nodes, in order. */
export function MarkdownInlines<X extends Extension = Plain>({
  nodes,
}: {
  nodes: readonly Inline<X>[];
}) {
  const r = useRendering<X>();
  return drawInlines(nodes, r);
}

/** What the reader should know about how the text is shown, one line each. */
export function MarkdownNotes({ notes }: { notes: readonly Note[] }) {
  if (notes.length === 0) return null;
  return notes.map((note) => (
    <p key={note} role="note" className="text-fg-muted text-small">
      {noteText(note)}
    </p>
  ));
}

function noteText(note: Note): string {
  switch (note) {
    case 'cut':
      return 'Only the start shown';
    case 'deep':
      return 'Deepest parts shown as plain text';
    case 'nodes':
      return 'Rest shown as plain text';
    default:
      note satisfies never;
      throw new Error(`A note Lo doesn’t know: ${JSON.stringify(note)}.`);
  }
}

/** The blocks `@lo/markdown` makes itself, whatever the extension. */
type PlainBlock<X extends Extension> =
  | Paragraph<X>
  | Heading<X>
  | Quote<X>
  | Alert<X>
  | List<X>
  | Code
  | Table<X>
  | Rule
  | Details<X>
  | Suggestion
  | Footnotes<X>;

/** The inline nodes `@lo/markdown` makes itself. */
type PlainInline<X extends Extension> =
  | Text
  | Strong<X>
  | Emphasis<X>
  | Strike<X>
  | InlineCode
  | Link<X>
  | Image
  | VideoNode
  | Break
  | Sub<X>
  | Sup<X>
  | Kbd<X>
  | Mention
  | FootnoteReference;

/** The targets `@lo/markdown` makes itself. */
type PlainTarget = { kind: 'web'; url: string } | { kind: 'anchor'; name: string };

/** Every kind of plain block, so a kind `@lo/markdown` adds fails to compile until it's drawn. */
const PLAIN_BLOCKS: ReadonlySet<string> = new Set(
  Object.keys({
    paragraph: true,
    heading: true,
    quote: true,
    alert: true,
    list: true,
    code: true,
    table: true,
    rule: true,
    details: true,
    suggestion: true,
    footnotes: true,
  } satisfies Record<Block['kind'], true>),
);

const PLAIN_INLINES: ReadonlySet<string> = new Set(
  Object.keys({
    text: true,
    strong: true,
    emphasis: true,
    strike: true,
    inlineCode: true,
    link: true,
    image: true,
    video: true,
    break: true,
    sub: true,
    sup: true,
    kbd: true,
    mention: true,
    footnoteReference: true,
  } satisfies Record<Inline['kind'], true>),
);

function isPlainBlock<X extends Extension>(node: Block<X>): node is PlainBlock<X> {
  return PLAIN_BLOCKS.has(node.kind);
}

function isPlainInline<X extends Extension>(node: Inline<X>): node is PlainInline<X> {
  return PLAIN_INLINES.has(node.kind);
}

function isParagraph<X extends Extension>(node: Block<X>): node is Paragraph<X> {
  return node.kind === 'paragraph';
}

/** Whether `target` is a page or an anchor, read from its own fields. */
function isPlainTarget<X extends Extension>(target: Target<X>): target is PlainTarget {
  if (target.kind === 'web') return 'url' in target && typeof target.url === 'string';
  if (target.kind === 'anchor') return 'name' in target && typeof target.name === 'string';
  return false;
}

/**
 * The first `most` images and videos in `blocks`, in the order they're read, an extension's own
 * blocks included. It walks with an explicit stack, so no tree can overflow it.
 */
export function firstImages<X extends Extension>(
  blocks: readonly Block<X>[],
  most: number,
): ReadonlySet<object> {
  const found = new Set<object>();
  const stack: unknown[] = [blocks];
  while (stack.length > 0 && found.size < most) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null) continue;
    if ('kind' in node && (node.kind === 'image' || node.kind === 'video')) {
      found.add(node);
      continue;
    }
    // What's inside, last first, so the stack gives it back in order.
    const inside: unknown[] = Object.values(node);
    for (let at = inside.length - 1; at >= 0; at--) stack.push(inside[at]);
  }
  return found;
}

export function drawBlocks<X extends Extension>(
  blocks: readonly Block<X>[],
  r: Rendering<X>,
): ReactNode {
  return blocks.map((node, index) => (
    <Fragment key={keyOf(r, node, index)}>{drawBlock(node, r)}</Fragment>
  ));
}

export function drawBlock<X extends Extension>(node: Block<X>, r: Rendering<X>): ReactNode {
  if (!isPlainBlock(node)) {
    if (!r.extension.block) {
      throw new Error(`A kind of block Lo doesn’t draw here: ${JSON.stringify(node.kind)}.`);
    }
    return r.extension.block(node);
  }
  const plain = node;
  switch (plain.kind) {
    case 'paragraph':
      return <p dir={r.dir}>{drawInlines(plain.children, r)}</p>;
    case 'heading':
      return heading(plain, r);
    case 'quote':
      return (
        <blockquote className="comment-blocks space-y-8 border-s-2 border-border-strong ps-12 text-fg-muted">
          {drawBlocks(plain.children, r)}
        </blockquote>
      );
    case 'alert':
      return alert(plain, r);
    case 'list':
      return list(plain, r);
    case 'code':
      return r.extension.code ? r.extension.code(plain) : <Fence text={plain.text} />;
    case 'table':
      return table(plain, r);
    case 'rule':
      return <hr className="mx-0 h-px max-w-read-measure border-0 bg-border" />;
    case 'details':
      return r.extension.details ? r.extension.details(plain) : <Fold node={plain} />;
    case 'suggestion': {
      // As the diff draws a change: the lines it replaces, where known, over the lines it suggests.
      return (
        <div className="overflow-hidden rounded-md border border-border">
          <p className="bg-bg-chrome px-12 py-6 text-fg-muted text-small">Suggested change</p>
          <Suggested removed={plain.removed ?? r.replaced} added={plain.text} />
        </div>
      );
    }
    case 'footnotes':
      return footnotes(plain, r);
    default:
      plain satisfies never;
      throw new Error(`A kind of block Lo doesn’t know: ${JSON.stringify(node.kind)}.`);
  }
}

function heading<X extends Extension>(node: Heading<X>, r: Rendering<X>): ReactNode {
  // Headings take focus when a link moves to them, so the keyboard reads on from there. Where
  // nothing can be followed, nothing moves there, and a click on one has nothing to focus.
  const props = {
    id: r.anchors.id(node.anchor),
    tabIndex: r.interactive ? -1 : undefined,
    dir: r.dir,
  };
  const content = drawInlines(node.children, r);
  switch (node.level) {
    case 1:
      return <h1 {...props}>{content}</h1>;
    case 2:
      return <h2 {...props}>{content}</h2>;
    case 3:
      return <h3 {...props}>{content}</h3>;
    case 4:
      return <h4 {...props}>{content}</h4>;
    case 5:
      return <h5 {...props}>{content}</h5>;
    case 6:
      return <h6 {...props}>{content}</h6>;
    default:
      node.level satisfies never;
      throw new Error(`A heading level Lo doesn’t know: ${JSON.stringify(node.level)}.`);
  }
}

/** How an alert is drawn: its word, the icon before it, and the status it's drawn in. */
interface AlertTone {
  label: string;
  icon: IconName;
  box: string;
  word: string;
}

/**
 * Each alert's word, its icon, and the status it's drawn in: the color never shows without the
 * word. The icons are Lucide's nearest to the octicons GitHub draws: `info` for its info,
 * `lightbulb` for light-bulb, `message-square-exclamation-point` for report,
 * `triangle-exclamation-point` for alert, and `octagon-exclamation-point` for stop.
 */
function alertTone(kind: Alert['type']): AlertTone {
  switch (kind) {
    case 'note':
      return {
        label: 'Note',
        icon: 'info',
        box: 'border-info-border bg-info-bg',
        word: 'text-info',
      };
    case 'tip':
      return {
        label: 'Tip',
        icon: 'lightbulb',
        box: 'border-success-border bg-success-bg',
        word: 'text-success',
      };
    case 'important':
      return {
        label: 'Important',
        icon: 'message-square-exclamation-point',
        box: 'border-important-border bg-important-bg',
        word: 'text-important',
      };
    case 'warning':
      return {
        label: 'Warning',
        icon: 'triangle-exclamation-point',
        box: 'border-warning-border bg-warning-bg',
        word: 'text-warning',
      };
    case 'caution':
      return {
        label: 'Caution',
        icon: 'octagon-exclamation-point',
        box: 'border-danger-border bg-danger-bg',
        word: 'text-danger',
      };
    default:
      kind satisfies never;
      throw new Error(`A kind of alert Lo doesn’t know: ${JSON.stringify(kind)}.`);
  }
}

function alert<X extends Extension>(node: Alert<X>, r: Rendering<X>): ReactNode {
  const tone = alertTone(node.type);
  return (
    <div
      role="note"
      className={`comment-blocks space-y-6 rounded-md border px-12 py-8 ${tone.box}`}
    >
      {/* GitHub's title: the icon, then the word, both in the alert's tone. */}
      <p className={`flex items-center gap-8 font-semibold ${tone.word}`}>
        <Icon name={tone.icon} size={16} />
        {tone.label}
      </p>
      {drawBlocks(node.children, r)}
    </div>
  );
}

function list<X extends Extension>(node: List<X>, r: Rendering<X>): ReactNode {
  const items = node.items.map((item, index) => {
    const classes = [
      item.checked === undefined ? '' : 'relative list-none',
      node.tight ? '' : 'space-y-8',
    ];
    return (
      // A tight list's items hold their paragraph's text themselves, so they take its direction.
      <li
        key={keyOf(r, item, index)}
        dir={node.tight ? r.dir : undefined}
        className={classes.join(' ').trim() || undefined}
      >
        {item.checked !== undefined && <TaskMark done={item.checked} />}
        {node.tight
          ? item.children.map((child, at) => (
              <Fragment key={keyOf(r, child, at)}>
                {/* A tight list's paragraphs are their text, as GitHub draws them. */}
                {isParagraph(child) ? drawInlines(child.children, r) : drawBlock(child, r)}
              </Fragment>
            ))
          : drawBlocks(item.children, r)}
      </li>
    );
  });
  if (!node.ordered) return <ul>{items}</ul>;
  return <ol start={node.start === 1 ? undefined : node.start}>{items}</ol>;
}

/**
 * A task's mark: a checkbox, empty or ticked, where a bullet would be. It's the writer's, so it's
 * drawn as GitHub draws it, not as a ball, which says how something of Lo's stands.
 */
function TaskMark({ done }: { done: boolean }) {
  return (
    <span
      role="img"
      aria-label={done ? 'Done' : 'Not done'}
      className={done ? 'task-box task-box-done' : 'task-box'}
    >
      {done && <Icon name="check" size={12} />}
    </span>
  );
}

function alignment(align: Table['align'][number] | undefined): string | undefined {
  switch (align) {
    case 'left':
      return 'text-left';
    case 'center':
      return 'text-center';
    case 'right':
      return 'text-right';
    case 'none':
    case undefined:
      return undefined;
    default:
      align satisfies never;
      throw new Error(`An alignment Lo doesn’t know: ${JSON.stringify(align)}.`);
  }
}

function table<X extends Extension>(node: Table<X>, r: Rendering<X>): ReactNode {
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>
            {node.head.map((cell, index) => (
              <th key={keyOf(r, cell, index)} className={alignment(node.align[index])}>
                {drawInlines(cell, r)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {node.rows.map((row, index) => (
            <tr key={keyOf(r, row, index)}>
              {row.map((cell, at) => (
                <td key={keyOf(r, cell, at)} className={alignment(node.align[at])}>
                  {drawInlines(cell, r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function footnotes<X extends Extension>(node: Footnotes<X>, r: Rendering<X>): ReactNode {
  return (
    <section
      aria-label="Footnotes"
      className="max-w-read-measure border-t border-border-subtle pt-12 text-fg-muted text-small"
    >
      <ol>
        {node.items.map((item, index) => (
          <li
            key={keyOf(r, item, index)}
            id={r.anchors.id(item.name)}
            tabIndex={r.interactive ? -1 : undefined}
            className="space-y-6"
          >
            {drawBlocks(item.children, r)}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Code as written, never highlighted: Lo can't know it's the language it says. It takes the post's
 * whole width, where prose keeps to the read measure, and it's set as code in a comment is
 * (`code-small`).
 */
function Fence({ text, bare = false }: { text: string; bare?: boolean }) {
  return (
    <pre className={`overflow-x-auto px-12 py-8 ${bare ? 'bg-bg' : 'rounded-md bg-hover'}`}>
      <code className="rounded-none bg-transparent p-0 shadow-none code-small">{text}</code>
    </pre>
  );
}

/** How a suggested change's removed and added lines are drawn: the diff's tint and sign. */
const SUGGESTED = {
  removed: { sign: '−', row: 'bg-diff-del-bg', mark: 'text-diff-del-fg' },
  added: { sign: '+', row: 'bg-diff-add-bg', mark: 'text-diff-add-fg' },
} as const;

/** `text`'s lines as a suggested change draws them, as `tone`: each its sign, then the line. */
function suggestedRows(tone: keyof typeof SUGGESTED, text: string): ReactNode {
  const { sign, row, mark } = SUGGESTED[tone];
  return text.split('\n').map((line, at) => (
    <Fragment key={at}>
      {/* The sign is the diff's, which `del` and `ins` say to a screen reader. */}
      <span aria-hidden="true" className={`ps-12 pe-8 select-none ${row} ${mark}`}>
        {sign}
      </span>
      <span className={`pe-12 ${row}`}>{line}</span>
    </Fragment>
  ));
}

/**
 * A suggested change's lines as the diff draws a change, as code is set, a row on the code's line
 * each: the lines it replaces, where known, in a `del`, over the lines it suggests, in an `ins`,
 * each line with the diff's sign in a gutter of its own and its tint across the row, and the code
 * view's room over and under the pair.
 */
function Suggested({ removed, added }: { removed: string | undefined; added: string }) {
  return (
    <pre className="overflow-x-auto bg-bg py-8">
      <code className="grid w-max min-w-full suggestion-lines rounded-none bg-transparent p-0 shadow-none code-text">
        {removed !== undefined && (
          <del className="contents no-underline">{suggestedRows('removed', removed)}</del>
        )}
        {added !== '' && (
          <ins className="contents no-underline">{suggestedRows('added', added)}</ins>
        )}
      </code>
    </pre>
  );
}

export interface FoldProps<X extends Extension> {
  node: Details<X>;
  /** What kind of thing is behind the title, such as "More detail", at the end of its row. */
  kind?: string | undefined;
  className?: string | undefined;
  /** Its number among a document's blocks, for a fold the block keys stop at. */
  number?: number | undefined;
  /** What goes at the end of the title's row, such as a focused block's keys. */
  summaryEnd?: ReactNode;
}

/**
 * Content behind a title, open or closed as the text says to start. Clicking the title, `⏎` or
 * `Space` on it, opens and closes it.
 */
export function Fold<X extends Extension>({
  node,
  kind,
  className,
  number,
  summaryEnd,
}: FoldProps<X>) {
  const r = useRendering<X>();
  const [open, setOpen] = useState(node.open);
  // The browser's own toggle is left out, so what's open is always what Lo says. A link in the
  // title follows, and leaves the fold as it is.
  const toggle = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault();
    if (inLink(event)) return;
    setOpen((was) => !was);
  };
  return (
    <details
      className={className === undefined ? 'lo-fold' : `lo-fold ${className}`}
      data-lo-block={number}
      open={open}
      // The browser opens a fold itself to show what find in page found in it.
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !modified(event)) toggle(event);
        }}
      >
        <Icon name="chevron-right" size={16} />
        <span className="min-w-0">{drawInlines(node.summary, r)}</span>
        {kind !== undefined && <span className="lo-fold__kind">{kind}</span>}
        {summaryEnd}
      </summary>
      <div className="lo-fold__body">{drawBlocks(node.children, r)}</div>
    </details>
  );
}

/** Whether `event` came from a link inside the element it's handled on. */
function inLink(event: MouseEvent | KeyboardEvent): boolean {
  const { target, currentTarget } = event;
  const link = target instanceof Element ? target.closest('a') : null;
  return link !== null && link !== currentTarget && currentTarget.contains(link);
}

export function drawInlines<X extends Extension>(
  nodes: readonly Inline<X>[],
  r: Rendering<X>,
): ReactNode {
  return nodes.map((node, index) => (
    <Fragment key={keyOf(r, node, index)}>{drawInline(node, r)}</Fragment>
  ));
}

function drawInline<X extends Extension>(node: Inline<X>, r: Rendering<X>): ReactNode {
  if (!isPlainInline(node)) {
    if (!r.extension.inline) {
      throw new Error(`A kind of text Lo doesn’t draw here: ${JSON.stringify(node.kind)}.`);
    }
    return r.extension.inline(node);
  }
  const plain = node;
  switch (plain.kind) {
    case 'text':
      return r.extension.text ? r.extension.text(plain) : textLines(plain.value);
    case 'strong':
      return <strong>{drawInlines(plain.children, r)}</strong>;
    case 'emphasis':
      return <em>{drawInlines(plain.children, r)}</em>;
    case 'strike':
      return <del>{drawInlines(plain.children, r)}</del>;
    case 'inlineCode':
      return <code>{plain.value}</code>;
    case 'link': {
      const inside = drawInlines(plain.children, { ...r, linked: true });
      const link = drawLink(plain.target, inside, r, { words: wordsOf(plain.children) });
      // One that can't be followed is only what's in it, whose links are their own.
      return link === inside ? drawInlines(plain.children, r) : link;
    }
    case 'image': {
      // As a link to the image, unless main serves it, and as that link again if it fails. In a link,
      // as part of that one.
      const link = (words: ReactNode) =>
        r.linked === true ? words : drawLink({ kind: 'web', url: plain.url }, words, r);
      const served = (url: string | undefined) => {
        const src = url === undefined ? undefined : r.image?.(plain, url);
        return src?.startsWith(IMAGE_SCHEME) ? src : undefined;
      };
      const src = served(plain.url);
      if (src === undefined) return link(plain.alt === '' ? 'Image' : plain.alt);
      const [dark, light] = [served(plain.dark), served(plain.light)];
      // Its size is that of the one drawn, which in a theme with an address of its own isn't `url`.
      const themed = inDark() ? dark && plain.dark : light && plain.light;
      return (
        <Picture
          key={src}
          src={src}
          dark={dark}
          light={light}
          alt={plain.alt}
          width={size(plain.width)}
          height={size(plain.height)}
          known={r.sizes?.of(themed ?? plain.url)}
          failed={link(plain.alt === '' ? <NoPicture /> : plain.alt)}
        />
      );
    }
    case 'video': {
      const { url, name } = plain;
      // Not where nothing takes focus, as on a card that goes as the pointer does.
      const src = r.interactive && r.focusable !== false ? r.video?.(plain) : undefined;
      if (!src?.startsWith(MEDIA_SCHEME)) {
        // As a link to it, by its file's name, or as its Markdown has it, by its address.
        const words = name === undefined ? url : withoutBidi(name);
        return drawLink({ kind: 'web', url }, words, r, { words });
      }
      return (
        <Video
          key={src}
          src={src}
          name={name}
          onOpen={(from) => void r.follow({ kind: 'web', url }, from)}
        />
      );
    }
    case 'break':
      return <br />;
    case 'sub':
      return <sub>{drawInlines(plain.children, r)}</sub>;
    case 'sup':
      return <sup>{drawInlines(plain.children, r)}</sup>;
    case 'kbd':
      return (
        <kbd className="rounded-xs border border-border-strong px-4 key-edge code-key">
          {drawInlines(plain.children, r)}
        </kbd>
      );
    case 'mention':
      return drawLink({ kind: 'web', url: plain.url }, `@${plain.name}`, r);
    case 'footnoteReference':
      return (
        <sup>
          {drawLink({ kind: 'anchor', name: plain.name }, String(plain.number), r, {
            label: `Footnote ${plain.number}`,
          })}
        </sup>
      );
    default:
      plain satisfies never;
      throw new Error(`A kind of text Lo doesn’t know: ${JSON.stringify(node.kind)}.`);
  }
}

/**
 * `value` as an image's `width` or `height`, when it's a size as the tree writes one
 * (`imageSize`): CSS pixels, or a percentage, within its limits.
 */
function size(value: string | undefined): string | undefined {
  return value !== undefined && imageSize(value) === value ? value : undefined;
}

/** A text's lines, with its newlines as line breaks. */
export function textLines(value: string): ReactNode {
  if (!value.includes('\n')) return value;
  return value.split('\n').map((line, index) => (
    <Fragment key={index}>
      {index > 0 && <br />}
      {line}
    </Fragment>
  ));
}

/** What `nodes` say, when they're only words. */
function wordsOf<X extends Extension>(nodes: readonly Inline<X>[]): string | undefined {
  const [only, ...rest] = nodes;
  if (only === undefined || rest.length > 0 || !isPlainInline(only)) return undefined;
  return only.kind === 'text' ? only.value : undefined;
}

/**
 * A link to `target` around `children`, or only `children` when it can't be followed: an address that
 * isn't a web page's, an anchor the document doesn't have, or any link in a copy of text. `words` are
 * what it shows, where that's words alone, and `label` what a screen reader says for it instead.
 */
function drawLink<X extends Extension>(
  target: Target<X>,
  children: ReactNode,
  r: Rendering<X>,
  { words, label }: { words?: string | undefined; label?: string } = {},
): ReactNode {
  if (!r.interactive) return children;
  if (!isPlainTarget(target))
    return r.extension.link ? r.extension.link(target, children) : children;
  const plain = target;
  if (plain.kind === 'web') {
    const going = goingTo(plain.url);
    if (going === undefined) return children;
    const { url } = going;
    return (
      <FollowLink target={{ kind: 'web', url }} label={label} tip={linkTip(going, words)}>
        {children}
      </FollowLink>
    );
  }
  if (r.anchors.id(plain.name) === undefined) return children;
  return (
    <FollowLink target={{ kind: 'anchor', name: plain.name }} label={label}>
      {children}
    </FollowLink>
  );
}

function modified(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

export interface FollowLinkProps<X extends Extension> {
  target: Followed<X>;
  children: ReactNode;
  /** What a screen reader says for it, when its text doesn't say it all. */
  label?: string | undefined;
  /** Where it goes, for its tooltip, and as its description to a screen reader. */
  tip?: string | undefined;
  className?: string | undefined;
}

/**
 * A link with no address: a click or `⏎` hands its target to the document. With no `href`, the
 * page itself can't navigate, open a window or drag the address anywhere. Where the document's
 * links take no focus, as in a term's card, it's out of the tab order, and a click on it leaves
 * focus where it was.
 */
export function FollowLink<X extends Extension>({
  target,
  children,
  label,
  tip,
  className,
}: FollowLinkProps<X>) {
  const r = useRendering<X>();
  const tips = useLinkTips();
  const ref = useCallback(
    (link: HTMLElement | null) => (link ? () => tips.gone(link) : undefined),
    [tips],
  );
  const tipped = tip !== undefined && {
    ref,
    'aria-description': tip,
    onMouseEnter: (event: MouseEvent<HTMLElement>) => tips.rest(event.currentTarget, tip, event),
    onMouseLeave: (event: MouseEvent<HTMLElement>) => tips.leave(event.currentTarget),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (movedByKey()) tips.focus(event.currentTarget, tip);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => tips.leave(event.currentTarget),
  };
  return (
    <a
      role="link"
      {...(r.focusable === false ? UNFOCUSABLE : { tabIndex: 0 })}
      {...tipped}
      aria-label={label}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        const { currentTarget: link } = event;
        tips.press(link, r.follow(target, link), event);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || modified(event)) return;
        event.preventDefault();
        const { currentTarget: link } = event;
        tips.press(link, r.follow(target, link));
      }}
    >
      {children}
    </a>
  );
}
