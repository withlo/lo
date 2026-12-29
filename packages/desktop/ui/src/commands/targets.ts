// What a command acts on. A key takes it from the focused scope, a right-click from what was
// clicked, and the palette from what had focus before it, so one handler serves all three.

/** A side of a diff: the base's lines (`old`) or the head's (`new`). */
export type Side = 'old' | 'new';

/** A line in a code view, and a column on it. `file` is the caller's id for the file. */
export interface Place {
  file: string;
  side: Side;
  /** From 1. */
  line: number;
  /** From 0, in UTF-16 code units. */
  column?: number;
}

/** Lines `from` to `to` on one side of a file, as `v` selects them. */
export interface Span {
  file: string;
  side: Side;
  from: number;
  to: number;
}

/**
 * What of a key's target is out of sight, each asked of itself: the cursor's line may be scrolled off
 * the screen with its thread's card still there, or be there with the card gone. A key never acts on
 * what can't be seen. One on the file takes the file on screen; any other brings what it acts on
 * back, and the next press acts.
 */
export interface Away {
  /**
   * The file on screen, by the line or header at the top of it, once the cursor's line is scrolled
   * away: the one the tree marks.
   */
  readonly file?: LineTarget | HeaderTarget | undefined;
  /** Brings the line, the header or a list's row back in sight, while it's out of it. */
  readonly line?: BringBack | undefined;
  /** Brings the thread back in sight, while none of it is. */
  readonly thread?: BringBack | undefined;
}

/**
 * Brings something back in sight, and says whether that changed what's on screen, as a scroll of a
 * pixel or more does. Where nothing did, it's as much in sight as it can be, and the key that asked
 * acts at once: bringing it back again would do nothing either, at any press.
 */
export type BringBack = () => boolean;

/**
 * A line, or the lines `v` selected, with the thread on it when there's one to act on, and the
 * comment box a key in one under it is in.
 */
export interface LineTarget {
  kind: 'line';
  at: Place | Span;
  /**
   * The lines a key takes, as they show, where they're more than one run of lines of one file on
   * one side: those `v` selected, inline the other side's between them too; or, with a count, as
   * `4yy` takes, that many from the cursor's. `at` is the cursor's line, or the lines `v` selected
   * when they start and end on one side of one file, for what acts on those.
   */
  across?: readonly Span[];
  /** How many files with none of their lines loaded are among those lines, where any are. */
  unloaded?: number;
  /** The thread `]t` landed on, or the only one on the cursor's line. */
  thread?: string;
  /** The thread is a card of its own under the line, which collapses to one line, not a mark. */
  card?: true;
  /**
   * A draft's mark is on the line, which `⏎` opens: its own, or between lines the dot on the threads'
   * mark there. Beside lines, a thread there opens instead, the draft with it.
   */
  draft?: true;
  /**
   * The line is among an overview note's lines. A line gives it as a note only where it gives no
   * thread and no draft.
   */
  note?: true;
  /** The comment box the key is in, by its caller's name for it. */
  box?: string;
  /**
   * A right-click inside lines selected, more than one of one file on one side: those lines, which
   * the commands that comment take. `at` is the line and column clicked, for the rest.
   */
  selected?: Span;
  /** From a key, what of it is out of sight. */
  away?: Away;
}

/**
 * A draft's mark, by the line it's on, which `⏎` there opens, or by line 0, its file's header, where a
 * click on it does.
 */
export interface DraftTarget {
  kind: 'draft';
  at: Place;
}

/**
 * An overview note in a code view, by its line: what `⏎` on its lines opens, a line it ends on or
 * one among its lines, and with `note`, the one note its own controls act on, by the view's name for
 * it.
 */
export interface NoteTarget {
  kind: 'note';
  at: Place;
  note?: string;
  /**
   * From a key in its popover, it's out of sight, and the line it's open at with it: what brings the
   * popover back is its `line`.
   */
  away?: Away;
}

export interface FileTarget {
  kind: 'file';
  file: string;
  /** From a key on its row, the row is out of sight: what brings it back is its `line`. */
  away?: Away;
}

/**
 * A file's header in a code view that shows one, on one side: where `]f` lands. With the comment
 * box on the file a key is in.
 */
export interface HeaderTarget {
  kind: 'header';
  file: string;
  side: Side;
  /** The thread on the file `]t` landed on, or the only one under the header. */
  thread?: string;
  /** A draft's mark is in it: one on the file, or on lines of it that don't show. */
  draft?: true;
  /** The comment box the key is in, by its caller's name for it. */
  box?: string;
  /** From a key, what of it is out of sight: the header isn't while it's pinned for its file. */
  away?: Away;
}

export interface ThreadTarget {
  kind: 'thread';
  thread: string;
  /**
   * It's drawn collapsed to one line, where what names it knows: what opens or collapses it is
   * called by which it would do.
   */
  collapsed?: boolean;
  /** The comment of it the keyboard's ring is on, as in a thread's popover: what `i` edits. */
  comment?: string;
  /**
   * From a key in its popover over the diff, the line it's open at, or the header, for one on the
   * file: what a key for a line or its file acts on, as from there.
   */
  on?: LineTarget | HeaderTarget;
  /**
   * It's the thread's row in a list, as the threads panel's, not its card: what's written in it, as a
   * reply, is written in the diff, which shows the thread first.
   */
  row?: true;
  /**
   * From a key in its popover, or on its row in the threads panel, it's out of sight: with `on`, what
   * brings the popover back brings back its line.
   */
  away?: Away;
}

/** A layer of a stack, by its pull request's number. */
export interface LayerTarget {
  kind: 'layer';
  layer: number;
  /** From a key on its row, the row is out of sight: what brings it back is its `line`. */
  away?: Away;
}

/** A block of an overview. */
export interface BlockTarget {
  kind: 'block';
  block: string;
}

/**
 * A term a glossary defines, by its key: one in an overview's text, its card, or its row in a
 * glossary. With `block`, the overview's block it's in, which a block's commands take from it.
 */
export interface TermTarget {
  kind: 'term';
  term: string;
  block?: string;
  /**
   * It's the term's row in a glossary, not a use of it in the text: its menu and the palette offer
   * what a row does, as expanding it, where a use's go to the row.
   */
  row?: true;
  /**
   * On a row, focus is on its term itself, not a link or control in what the row holds: a key there
   * is on a row, as a command's `when.on` asks (`isOn`), so `⏎` expands the row, where on a link in
   * it, it follows the link.
   */
  onTerm?: true;
  /**
   * One of the term's suggestions, by the pull request that offered it and when, which name it:
   * what its own Accept and Dismiss act on, where `a` and `x` take the oldest.
   */
  suggestion?: { readonly from: number; readonly at: string };
  /** From a key on its row, the row is out of sight: what brings it back is its `line`. */
  away?: Away;
}

/**
 * Text selected in an overview: its words, where they're in one paragraph of its prose, else that
 * they're `apart`, in more than one, or in `code`.
 */
export type Selected = { kind: 'text'; text: string } | { kind: 'apart' } | { kind: 'code' };

/**
 * Text selected in an overview, over the block or term a key there acts on, or the one clicked, if
 * there's one: what only acts on the text takes this, and everything else takes that.
 */
export interface SelectionTarget {
  kind: 'selection';
  selected: Selected;
  on?: BlockTarget | TermTarget;
}

export interface TabTarget {
  kind: 'tab';
  tab: string;
}

/** A row of a list that isn't code, such as an event of a pull request's timeline, by its key. */
export interface RowTarget {
  kind: 'row';
  row: string;
  /** From a key, the row is out of sight: what brings it back is its `line`. */
  away?: Away;
}

/** A comment box, by its caller's name for it: what its frame's buttons do. */
export interface BoxTarget {
  kind: 'box';
  box: string;
}

/**
 * The lines a new comment's box is on, by the box's caller's name for it: what its head's lines
 * button, its keys and its bracket's ends in the gutter change.
 */
export interface LinesTarget {
  kind: 'lines';
  box: string;
}

/**
 * Something Lo offers or advises unasked, such as the offer over a stack's tree to convert it to a
 * GitHub stack, by its id (`stacks.convert`), in the tab it's shown in: what its Dismiss's menu
 * acts on, there, whichever tab is on screen by the time it runs.
 */
export interface NoticeTarget {
  kind: 'notice';
  notice: string;
  /** The tab it's shown in, by its id. */
  tab: string;
  /** The pull request it's about, by its number, where it's about one: "Dismiss for #84". */
  pull?: number;
}

/** A link to a web page in a post, an event or an overview: what its own menu acts on. */
export interface LinkTarget {
  kind: 'link';
  /** The address its writer gave. */
  url: string;
  /** Shows in the diff the lines it's to, where the diff on screen has them. */
  show?: (() => void) | undefined;
}

/** Nothing in particular: the command acts on the window or the review. */
export interface NoTarget {
  kind: 'none';
}

export type Target =
  | LineTarget
  | HeaderTarget
  | FileTarget
  | ThreadTarget
  | DraftTarget
  | NoteTarget
  | LayerTarget
  | BlockTarget
  | TermTarget
  | SelectionTarget
  | TabTarget
  | RowTarget
  | BoxTarget
  | LinesTarget
  | NoticeTarget
  | LinkTarget
  | NoTarget;

export type TargetKind = Target['kind'];

/** The target of one kind. */
export type TargetOf<K extends TargetKind> = Extract<Target, { kind: K }>;

/** Every kind of target. */
export const targetKinds: readonly TargetKind[] = [
  'line',
  'header',
  'file',
  'thread',
  'draft',
  'note',
  'layer',
  'block',
  'term',
  'selection',
  'tab',
  'row',
  'box',
  'lines',
  'notice',
  'link',
  'none',
];

export const NO_TARGET: NoTarget = { kind: 'none' };

/**
 * `target` as one of `kinds`, which a command takes, or undefined if it's none of them. A target of
 * one of the kinds is taken as it is. Otherwise, in `kinds`' order: a line or a header gives its file,
 * a line its thread, a thread or a note in a popover over the diff the line it's open at, a line or a
 * header in a comment box the box, a term in an overview's block the block, text selected whatever
 * what it's over gives, and a command that takes `none` takes anything.
 */
export function fit<K extends TargetKind>(
  kinds: readonly K[],
  target: Target,
): TargetOf<K> | undefined {
  if (isOneOf(target, kinds)) return target;
  if (target.kind === 'selection') return fit(kinds, target.on ?? NO_TARGET);
  for (const kind of kinds) {
    const fitted = derive(kind, target);
    if (fitted && isOneOf(fitted, kinds)) return fitted;
  }
  return undefined;
}

/**
 * Whether a key acts on a target of kind `kind` at `target`, as a command's `when.on` asks: it's
 * one, or a line that gives one. A header names its file before anything on it. A term's row in a
 * glossary, with focus on its term, is on a row too, though it gives none: the commands that take a
 * row, as a queue's, never take a term's, but a key for what's on a row holds there, as `⏎`
 * expanding it does. On a `card`, it's on a line whose thread is one, until neither can be seen: a
 * key for a card and for the file is then the file's on screen.
 */
export function isOn(target: Target, kind: TargetKind | 'card'): boolean {
  if (target.kind === 'selection' && kind !== 'selection') {
    return isOn(target.on ?? NO_TARGET, kind);
  }
  if (kind === 'row' && target.kind === 'term' && target.row === true && target.onTerm === true) {
    return true;
  }
  if (kind === 'card') {
    if (target.kind !== 'line' || target.card !== true) return false;
    return target.away?.line === undefined || target.away.thread === undefined;
  }
  return target.kind === kind || (target.kind === 'line' && fit([kind], target) !== undefined);
}

/** What of `target` is out of sight, if any of it is. */
export function awayOf(target: Target): Away | undefined {
  return 'away' in target ? target.away : undefined;
}

/** What's at one line, a header or a row: out of sight as it is, but for a thread with its own card. */
const AT_LINE: readonly TargetKind[] = ['line', 'header', 'thread', 'draft', 'note', 'row'];

/**
 * What brings back what a key acts on at `target`, by its `kind`, while that's out of sight: the
 * thread there, or else the line, header or row itself, or the popover it was pressed in, for the
 * file it's open in too. Nothing while it's in sight, or for what has no one place on screen, as the
 * file a line is in.
 */
export function hiddenOf(target: Target, kind: TargetKind): BringBack | undefined {
  const away = awayOf(target);
  if (kind === 'thread' && fit(['thread'], target)) return away?.thread;
  const popover = target.kind === 'thread' || target.kind === 'note';
  const placed = kind === target.kind || AT_LINE.includes(kind) || (kind === 'file' && popover);
  return placed ? away?.line : undefined;
}

function isOneOf<K extends TargetKind>(target: Target, kinds: readonly K[]): target is TargetOf<K> {
  return kinds.some((kind) => kind === target.kind);
}

/** The target of kind `kind` that `target` gives, if any. */
function derive(kind: TargetKind, target: Target): Target | undefined {
  switch (kind) {
    case 'none':
      return NO_TARGET;
    case 'file':
      if (target.kind === 'thread') return target.on && derive('file', target.on);
      if (target.kind === 'line' || target.kind === 'note') {
        return { kind: 'file', file: target.at.file };
      }
      return target.kind === 'header' ? { kind: 'file', file: target.file } : undefined;
    case 'thread':
      return (target.kind === 'line' || target.kind === 'header') && target.thread !== undefined
        ? { kind: 'thread', thread: target.thread }
        : undefined;
    case 'box':
      return (target.kind === 'line' || target.kind === 'header') && target.box !== undefined
        ? { kind: 'box', box: target.box }
        : undefined;
    // A box's lines, from a key in it, or its own frame's.
    case 'lines':
      if (target.kind === 'box') return { kind: 'lines', box: target.box };
      return target.kind === 'line' && target.box !== undefined
        ? { kind: 'lines', box: target.box }
        : undefined;
    case 'draft':
      if (target.kind === 'header') {
        const { file, side } = target;
        return target.draft === true ? { kind: 'draft', at: { file, side, line: 0 } } : undefined;
      }
      return target.kind === 'line' && target.draft === true && 'line' in target.at
        ? { kind: 'draft', at: target.at }
        : undefined;
    // Never with either: theirs take the line, and the note's lines are beside them.
    case 'note':
      return target.kind === 'line' &&
        target.note === true &&
        target.thread === undefined &&
        target.draft !== true &&
        'line' in target.at
        ? { kind: 'note', at: target.at }
        : undefined;
    // A term in an overview's block gives the block, so a block's keys work on it as on the block.
    case 'block':
      return target.kind === 'term' && target.block !== undefined
        ? { kind: 'block', block: target.block }
        : undefined;
    // A popover's, of a thread or of the notes that end there.
    case 'line':
    case 'header':
      if (kind === 'line' && target.kind === 'note') return { kind: 'line', at: target.at };
      return target.kind === 'thread' && target.on?.kind === kind ? target.on : undefined;
    case 'layer':
    case 'term':
    case 'selection':
    case 'tab':
    case 'row':
    case 'notice':
    case 'link':
      return undefined;
    default:
      kind satisfies never;
      return undefined;
  }
}

/**
 * A copy of `target` with only a target's own fields, as plain data: whatever else the object a
 * caller handed over carries, such as an editor, isn't kept.
 */
export function plainTarget(target: Target): Target {
  switch (target.kind) {
    case 'line': {
      const line: LineTarget = { kind: 'line', at: plainAt(target.at) };
      if (target.thread !== undefined) line.thread = target.thread;
      if (target.draft === true) line.draft = true;
      if (target.note === true) line.note = true;
      if (target.box !== undefined) line.box = target.box;
      return line;
    }
    case 'header': {
      const header: HeaderTarget = { kind: 'header', file: target.file, side: target.side };
      if (target.thread !== undefined) header.thread = target.thread;
      if (target.draft === true) header.draft = true;
      if (target.box !== undefined) header.box = target.box;
      return header;
    }
    case 'file':
      return { kind: 'file', file: target.file };
    case 'thread': {
      const thread: ThreadTarget = { kind: 'thread', thread: target.thread };
      if (target.comment !== undefined) thread.comment = target.comment;
      const on = target.on && plainTarget(target.on);
      if (on?.kind === 'line' || on?.kind === 'header') thread.on = on;
      return thread;
    }
    case 'draft':
      return { kind: 'draft', at: plainPlace(target.at) };
    case 'note': {
      const note: NoteTarget = { kind: 'note', at: plainPlace(target.at) };
      if (target.note !== undefined) note.note = target.note;
      return note;
    }
    case 'layer':
      return { kind: 'layer', layer: target.layer };
    case 'block':
      return { kind: 'block', block: target.block };
    case 'term': {
      const term: TermTarget = { kind: 'term', term: target.term };
      if (target.block !== undefined) term.block = target.block;
      if (target.row === true) term.row = true;
      if (target.onTerm === true) term.onTerm = true;
      if (target.suggestion !== undefined) {
        const { from, at } = target.suggestion;
        term.suggestion = { from, at };
      }
      return term;
    }
    case 'selection': {
      const { selected } = target;
      const selection: SelectionTarget = {
        kind: 'selection',
        selected:
          selected.kind === 'text'
            ? { kind: 'text', text: selected.text }
            : { kind: selected.kind },
      };
      const on = target.on && plainTarget(target.on);
      if (on?.kind === 'block' || on?.kind === 'term') selection.on = on;
      return selection;
    }
    case 'tab':
      return { kind: 'tab', tab: target.tab };
    case 'row':
      return { kind: 'row', row: target.row };
    case 'box':
      return { kind: 'box', box: target.box };
    case 'lines':
      return { kind: 'lines', box: target.box };
    case 'notice': {
      const notice: NoticeTarget = { kind: 'notice', notice: target.notice, tab: target.tab };
      if (target.pull !== undefined) notice.pull = target.pull;
      return notice;
    }
    case 'link':
      return { kind: 'link', url: target.url };
    case 'none':
      return NO_TARGET;
    default:
      // Never kept as it came: it could be anything.
      target satisfies never;
      throw new Error('A target of an unknown kind.');
  }
}

function plainAt(at: Place | Span): Place | Span {
  if ('line' in at) return plainPlace(at);
  return { file: at.file, side: at.side, from: at.from, to: at.to };
}

function plainPlace(at: Place): Place {
  const place: Place = { file: at.file, side: at.side, line: at.line };
  if (at.column !== undefined) place.column = at.column;
  return place;
}

/** What a line gives one of at most: a thread, else a draft, else a note. A header is none of them. */
const ONE_OF: readonly TargetKind[] = ['thread', 'draft', 'note', 'header'];

/**
 * Whether one target can give both `a` and `b`, so that keys for what each acts on meet. A line
 * gives a draft only where it gives no thread, or where that's a card, and a note only where it gives
 * neither; a key on a header is on that alone, whatever is under it. A card is a thread's.
 */
export function together(a: TargetKind | 'card', b: TargetKind | 'card'): boolean {
  if ((a === 'card' && b === 'draft') || (a === 'draft' && b === 'card')) return true;
  const one = a === 'card' ? 'thread' : a;
  const other = b === 'card' ? 'thread' : b;
  return one === other || !(ONE_OF.includes(one) && ONE_OF.includes(other));
}
