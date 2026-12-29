import { cva } from 'class-variance-authority';
import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';

import { Glyphs, Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { SegmentedControl } from './SegmentedControl.tsx';
import { onScreen } from './sight.ts';
import { Spinner } from './Spinner.tsx';
import { Tag } from './Tag.tsx';
import { ThreadCount } from './ThreadCount.tsx';
import { Tooltip } from './Tooltip.tsx';

declare module 'react' {
  interface CSSProperties {
    /** A tree row's depth, which indents it. */
    '--depth'?: number;
  }
}

/** How a pull request changes a file: added, deleted, modified, renamed, or a path that changed type. */
export type FileTreeChange = 'added' | 'deleted' | 'modified' | 'renamed' | 'typeChanged';

/** A changed file's viewed mark: viewed, not yet, or changed since it was viewed. */
export type FileTreeViewed = 'viewed' | 'unviewed' | 'dismissed';

/** A folder, or a chain of folders with one folder in each, on one row. */
export interface FileTreeFolder {
  kind: 'folder';
  key: string;
  /** The chain's names, outermost first: one for a folder alone. */
  names: readonly string[];
  depth: number;
  open: boolean;
  /** How many changed files it holds, however deep. A closed folder shows it. */
  changes: number;
  /** Open, with what's in it still on its way. */
  loading?: boolean | undefined;
}

/** A file, symlink or submodule. */
export interface FileTreeFile {
  kind: 'file';
  key: string;
  name: string;
  depth: number;
  entry: 'file' | 'symlink' | 'submodule';
  /** How the pull request changes it; nothing for an unchanged file, which shows dimmed. */
  change?: FileTreeChange | undefined;
  /** A rename's old name, or old path. */
  previous?: string | undefined;
  /** Generated or a lockfile. */
  generated?: boolean | undefined;
  viewed?: FileTreeViewed | undefined;
  /** Its review threads on screen: how many, and how many of them are unresolved. */
  threads?: { total: number; unresolved: number } | undefined;
  /** In review order, the folder it's in, after its name. */
  folder?: string | undefined;
  /**
   * The whole path, as the name's tooltip, when the name shows only part of it. Without it, a name
   * cut short in a narrow tree shows whole as its tooltip.
   */
  title?: string | undefined;
  /** While two revisions are compared, whether it changed between them. */
  hit?: boolean | undefined;
}

/** A label over a group of files, in review order. */
export interface FileTreeGroup {
  kind: 'group';
  key: string;
  label: string;
}

export type FileTreeRow = FileTreeFolder | FileTreeFile | FileTreeGroup;

const LETTERS: Record<FileTreeChange, { letter: string; tone: string; word: string }> = {
  added: { letter: 'A', tone: 'text-change-added', word: 'Added' },
  deleted: { letter: 'D', tone: 'text-change-deleted', word: 'Deleted' },
  modified: { letter: 'M', tone: 'text-change-modified', word: 'Modified' },
  renamed: { letter: 'R', tone: 'text-change-renamed', word: 'Renamed' },
  typeChanged: { letter: 'T', tone: 'text-change-modified', word: 'Changed type' },
};

const BALLS: Record<FileTreeViewed, { className: string; word: string }> = {
  viewed: { className: 'ball ball-viewed', word: 'Viewed' },
  unviewed: { className: 'ball', word: 'Not viewed' },
  dismissed: { className: 'ball ball-stale', word: 'Changed since viewed' },
};

const row = cva(
  'relative flex h-row-h items-center gap-6 rounded-sm tree-row whitespace-nowrap text-small hover:bg-hover',
  {
    variants: {
      tone: {
        changed: 'text-fg',
        dim: 'text-fg-dim',
        viewed: 'text-fg-muted',
      },
      current: { true: 'tree-current', false: '' },
      // Only while the tree itself has keyboard focus: a click gives it focus too, with no ring.
      focused: { true: 'group-focus-visible/tree:shadow-ring-inset', false: '' },
    },
  },
);

/** The twisty of a folder: it turns down when the folder opens. */
function Twisty({ open }: { open: boolean }) {
  return (
    <Icon
      name="chevron-right"
      size={12}
      className={`text-fg-subtle transition-transform ease-out ${open ? 'rotate-90' : ''}`}
    />
  );
}

/** The colour of a file's or a folder's icon: set back, as an unchanged file is beside changed ones. */
function muted(dim: boolean): string {
  return dim ? 'text-fg-disabled' : 'text-icon-muted';
}

function FolderIcon({ open, dim }: { open: boolean; dim: boolean }) {
  return <Icon name={open ? 'folder-open' : 'folder'} size={12} className={muted(dim)} />;
}

/** Each kind of file's icon: a page, with a mark for a symlink or a submodule. */
const FILE_ICONS: Readonly<Record<FileTreeFile['entry'], IconName>> = {
  file: 'file',
  symlink: 'file-symlink',
  submodule: 'file-box',
};

/** A file's icon: a page, with a mark for a symlink or a submodule. */
export function FileIcon({
  entry = 'file',
  dim = false,
  size = 12,
}: {
  entry?: FileTreeFile['entry'];
  /** Set back, as an unchanged file is beside changed ones. */
  dim?: boolean;
  /** 12 in a tree's `text-small` rows, 14 beside `text-ui`, as in a palette's. */
  size?: 12 | 14;
}) {
  return <Icon name={FILE_ICONS[entry]} size={size} className={muted(dim)} />;
}

/**
 * A changed file's marks: that it's generated, how the pull request changes it and whether it's
 * viewed, as the tree and the file finder show them. Each is named as a mark is, in its tooltip and
 * to a screen reader: "Added", "Viewed". Until GitHub has said whether it's viewed, that mark's
 * place is kept, so the others don't move as it comes.
 */
export function FileMarks({
  change,
  viewed,
  generated = false,
}: {
  change: FileTreeChange;
  viewed?: FileTreeViewed | undefined;
  generated?: boolean | undefined;
}) {
  const letter = LETTERS[change];
  const ball = viewed && BALLS[viewed];
  return (
    <>
      {generated && <Tag>gen</Tag>}
      <Tooltip label={letter.word}>
        <span className={`change-letter ${letter.tone}`} role="img" aria-label={letter.word}>
          {letter.letter}
        </span>
      </Tooltip>
      {ball ? (
        <Tooltip label={ball.word}>
          <span className={ball.className} role="img" aria-label={ball.word} />
        </Tooltip>
      ) : (
        <span className="invisible ball" />
      )}
    </>
  );
}

/** How many changed files a closed folder holds, named for what the number counts. */
function ChangedCount({ count }: { count: number }) {
  const said = `${count} changed ${count === 1 ? 'file' : 'files'}`;
  return (
    <Tooltip label={said}>
      <span className="tree-badge" role="img" aria-label={said}>
        {count}
      </span>
    </Tooltip>
  );
}

/** Each row's height, in pixels: the design's `lo-row-h`. Rows are drawn only near the view. */
export const ROW_HEIGHT = 24;

/**
 * Whether the reader can see row `index` of `tree`, a {@link FileTree}'s own element, whether or not
 * it's drawn: any can be, in one too short to measure.
 */
export function isRowOnScreen(tree: HTMLElement, index: number): boolean {
  if (tree.clientHeight === 0) return true;
  const top = index * ROW_HEIGHT - tree.scrollTop;
  const box = { top, bottom: top + ROW_HEIGHT };
  return onScreen(box, { top: 0, bottom: tree.clientHeight }, ROW_HEIGHT);
}

/** Rows drawn beyond each end of what's in view, so scrolling never shows a gap. */
const OVERSCAN = 12;

/** Where a tree is scrolled. */
export interface FileTreePlace {
  /**
   * The row at the top of the view, by key: none where the tree is at its very top, where what comes
   * over the rows shows.
   */
  row?: string | undefined;
  /** How much of that row is over the top, in pixels. */
  past: number;
  /** How many reveals the tree had been asked for by then ({@link FileTreeProps.reveal}). */
  reveals?: number | undefined;
}

export interface FileTreeProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'title'> {
  rows: readonly FileTreeRow[];
  /** The row the keyboard is on, by key. */
  focused?: string | undefined;
  /** The file on screen, by key. */
  current?: string | undefined;
  /** A row was clicked: its key, and whether the click was on a folder's twisty. */
  onRowClick?: ((key: string, twisty: boolean) => void) | undefined;
  /** A right-click on a file's row. */
  onFileMenu?: ((key: string, event: MouseEvent<HTMLElement>) => void) | undefined;
  /**
   * Scrolls the row with this key into view, each time the count changes. It stays in view as rows
   * come above it, as a folder's do once they're read, until the reader scrolls or presses in the tree.
   */
  reveal?: { key: string; count: number } | undefined;
  /**
   * Where the tree was left, for it to open there, as long as it still has the row and nothing was
   * to be revealed since. Otherwise it opens with that, or `current`, in view.
   */
  place?: FileTreePlace | undefined;
  /** Says where the tree is, as it's drawn with rows and as it's scrolled. */
  onPlace?: ((place: FileTreePlace) => void) | undefined;
  /**
   * Whether two revisions are compared: the files that changed between them stand out, and the
   * pull request's other changes step back.
   */
  comparing?: boolean | undefined;
  /** The scrolling element, which is the tree and takes focus. */
  treeRef?: Ref<HTMLDivElement> | undefined;
  /** What it shows with no rows to list: an `EmptyState`, which takes the whole panel. */
  empty?: ReactNode;
}

/** Where the row `key` names is in `rows`, or -1. */
function rowOf(rows: readonly FileTreeRow[], key: string | undefined): number {
  return key === undefined ? -1 : rows.findIndex((each) => each.key === key);
}

function treeItemId(prefix: string, index: number): string {
  return `${prefix}-row-${index}`;
}

/**
 * The file tree's rows: folders with their twisties and changed-file counts, files with their
 * marks, and in review order, groups' labels. It's one focusable element with `role="tree"`: the
 * row the keyboard is on is its active descendant, and only rows near the view are drawn. With no
 * rows it stays, holding `empty`, so focus isn't lost when the rows go.
 */
export function FileTree({
  rows,
  focused,
  current,
  onRowClick,
  onFileMenu,
  reveal,
  place,
  onPlace,
  comparing = false,
  treeRef,
  empty,
  className = '',
  ...rest
}: FileTreeProps) {
  const scroller = useRef<HTMLDivElement | null>(null);
  // Each row asks for these as it's clicked, so a caller that gives others draws no row again.
  const asks = useRef({ onRowClick, onFileMenu });
  asks.current = { onRowClick, onFileMenu };
  const [view, setView] = useState({ top: 0, height: 0 });
  const [hasFocus, setHasFocus] = useState(false);
  const [prefix] = useState(() => `lo-tree-${Math.random().toString(36).slice(2, 8)}`);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return undefined;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The row at the top stays there as rows come and go over it, and one asked for is kept in view,
  // both before they're painted. At the very top, what comes there shows.
  const at = useRef(place);
  const kept = useRef<string | undefined>(undefined);
  const opened = useRef(false);
  /** Says where the tree is scrolled now. */
  const note = (element: HTMLElement) => {
    const top = Math.max(0, element.scrollTop);
    setView({ top, height: element.clientHeight });
    // With no rows yet, the reader has left it nowhere.
    if (rows.length === 0) return;
    const index = Math.min(Math.floor(top / ROW_HEIGHT), rows.length - 1);
    at.current = {
      row: top === 0 ? undefined : rows[index]?.key,
      past: top === 0 ? 0 : top - index * ROW_HEIGHT,
      reveals: reveal?.count,
    };
    onPlace?.(at.current);
  };
  useLayoutEffect(() => {
    const left =
      !opened.current &&
      at.current !== undefined &&
      at.current.reveals === reveal?.count &&
      (at.current.row === undefined || rowOf(rows, at.current.row) >= 0);
    kept.current = left ? undefined : (reveal?.key ?? (opened.current ? undefined : current));
    opened.current = true;
    // Only as it's asked for one, and as it opens: `current` moves without it while it's used.
  }, [reveal]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const anchor = rowOf(rows, at.current?.row);
    if (at.current && anchor >= 0) element.scrollTop = anchor * ROW_HEIGHT + at.current.past;
    const index = rowOf(rows, kept.current);
    const top = index * ROW_HEIGHT;
    if (index >= 0 && top < element.scrollTop) element.scrollTop = top;
    else if (index >= 0 && top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    }
    note(element);
  }, [reveal, rows]);

  // A tree too short to measure (or measured before it's laid out) draws a screenful.
  const height = view.height > 0 ? view.height : ROW_HEIGHT * 40;
  const first = Math.max(0, Math.floor(view.top / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((view.top + height) / ROW_HEIGHT) + OVERSCAN);
  const focusedIndex = rowOf(rows, focused);

  const setRefs = (element: HTMLDivElement | null) => {
    scroller.current = element;
    if (typeof treeRef === 'function') treeRef(element);
    else if (treeRef) treeRef.current = element;
  };

  // The reader moved in the tree, so what they look at is theirs to keep.
  const letGo = () => {
    kept.current = undefined;
  };

  // With nothing to list it's a group holding the message, not a tree without items, and no stop
  // for Tab, which would land on nothing. It's the same element either way.
  const none = rows.length === 0 && empty !== undefined;
  return (
    <div
      ref={setRefs}
      role={none ? 'group' : 'tree'}
      tabIndex={none ? -1 : 0}
      aria-activedescendant={focusedIndex < 0 ? undefined : treeItemId(prefix, focusedIndex)}
      className={`group/tree relative min-h-0 flex-1 overflow-auto outline-none ${none ? 'flex flex-col' : 'px-6 pb-12'} ${className}`}
      onScroll={(event) => note(event.currentTarget)}
      onFocus={() => setHasFocus(true)}
      onBlur={() => setHasFocus(false)}
      onWheelCapture={letGo}
      onPointerDownCapture={letGo}
      onKeyDownCapture={letGo}
      {...rest}
    >
      {none && empty}
      <div className="relative" style={{ height: rows.length * ROW_HEIGHT }}>
        {rows.slice(first, last).map((each, offset) => {
          const index = first + offset;
          return (
            <div key={each.key} className="absolute inset-x-0" style={{ top: index * ROW_HEIGHT }}>
              <Row
                row={each}
                id={treeItemId(prefix, index)}
                focused={hasFocus && index === focusedIndex}
                current={each.key === current}
                comparing={comparing}
                asks={asks}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface RowProps {
  row: FileTreeRow;
  id: string;
  focused: boolean;
  current: boolean;
  comparing: boolean;
  asks: RefObject<Pick<FileTreeProps, 'onRowClick' | 'onFileMenu'>>;
}

/**
 * A row, drawn again only when something it shows changes. The tree is drawn each time the file on
 * screen does, and its rows are made anew with each mark and thread, which is one row's news.
 */
const Row = memo(DrawnRow, (was, now) => {
  const same = was.row === now.row || JSON.stringify(was.row) === JSON.stringify(now.row);
  return (
    same &&
    was.id === now.id &&
    was.focused === now.focused &&
    was.current === now.current &&
    was.comparing === now.comparing
  );
});

function DrawnRow({ row: each, id, focused, current, comparing, asks }: RowProps): ReactNode {
  if (each.kind === 'group') {
    return (
      <div
        role="presentation"
        className="flex h-row-h items-end px-8 pb-2 label-caps text-fg-muted text-label"
      >
        {each.label}
      </div>
    );
  }
  if (each.kind === 'folder') {
    const dim = each.changes === 0;
    return (
      <div
        id={id}
        role="treeitem"
        aria-level={each.depth + 1}
        aria-expanded={each.open}
        aria-selected={focused}
        data-key={each.key}
        className={row({ tone: dim ? 'dim' : 'changed', current: false, focused })}
        style={{ '--depth': each.depth }}
        onClick={(event) => {
          const twisty = event.target instanceof Element && event.target.closest('svg') !== null;
          asks.current.onRowClick?.(each.key, twisty);
        }}
      >
        <Twisty open={each.open} />
        <FolderIcon open={each.open} dim={dim} />
        <span className="min-w-0 overflow-hidden text-ellipsis">
          {each.names.map((name, index) => (
            <span key={index}>
              {index > 0 && <span className="px-2 text-fg-subtle">/</span>}
              {name}
            </span>
          ))}
        </span>
        <span className="ms-auto flex flex-none items-center gap-6 ps-6">
          {each.loading && <Spinner />}
          {!each.open && each.changes > 0 && <ChangedCount count={each.changes} />}
        </span>
      </div>
    );
  }
  const dim = each.change === undefined;
  // Comparing two revisions, the pull request's changes that aren't between them step back.
  const aside = comparing && !dim && each.hit !== true;
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={each.depth + 1}
      aria-selected={focused}
      aria-current={current ? 'true' : undefined}
      aria-description={
        comparing && each.hit ? 'Changed between the revisions compared' : undefined
      }
      data-key={each.key}
      data-hit={comparing && each.hit ? '' : undefined}
      className={row({
        tone: dim || aside ? 'dim' : each.viewed === 'viewed' ? 'viewed' : 'changed',
        current,
        focused,
      })}
      style={{ '--depth': each.depth }}
      onClick={() => asks.current.onRowClick?.(each.key, false)}
      onContextMenu={(event) => asks.current.onFileMenu?.(each.key, event)}
    >
      <span className="lo-i lo-i--xs" aria-hidden="true" />
      <FileIcon entry={each.entry} dim={dim} />
      <Tooltip label={each.title ?? each.name} cut={each.title === undefined}>
        <span
          className={`min-w-0 overflow-hidden text-ellipsis ${each.change === 'deleted' ? 'text-fg-muted line-through decoration-fg-subtle' : ''}`}
        >
          {each.name}
        </span>
      </Tooltip>
      {each.folder !== undefined && each.folder !== '' && (
        <span className="min-w-0 shrink-first overflow-hidden text-ellipsis text-fg-muted text-micro">
          {each.folder}
        </span>
      )}
      {each.previous !== undefined && (
        <Tooltip
          label={
            <>
              Renamed from <code className="code-small">{each.previous}</code>
            </>
          }
        >
          <span className="min-w-0 shrink-first overflow-hidden text-ellipsis text-fg-muted text-micro">
            <Glyphs text={`← ${each.previous}`} />
          </span>
        </Tooltip>
      )}
      <span
        className={`ms-auto flex flex-none items-center gap-6 ps-6 ${aside ? 'opacity-45' : ''}`}
      >
        {each.threads && (
          <ThreadCount total={each.threads.total} unresolved={each.threads.unresolved} />
        )}
        {each.change && (
          <FileMarks change={each.change} viewed={each.viewed} generated={each.generated} />
        )}
      </span>
      {comparing && each.hit && (
        <span
          className="absolute -end-4 top-6 bottom-6 w-2 rounded-xs bg-accent"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

export interface FileTreePanelProps {
  /** How many of the changed files are viewed, of how many, once GitHub has said. */
  viewed?: { viewed: number; total: number } | undefined;
  /** Whether the files show as the tree, or the changed ones in review order. */
  mode: 'tree' | 'review';
  onMode?: ((mode: 'tree' | 'review') => void) | undefined;
  /** The key that switches between the tree and review order, as this system shows it. */
  modeKeys?: readonly string[] | undefined;
  changedOnly: boolean;
  onChangedOnly?: ((changedOnly: boolean) => void) | undefined;
  changedOnlyKeys?: readonly string[] | undefined;
  /**
   * The files aren't read yet: the toolbar's controls are dimmed until they are, and say so. They
   * stay in the tab order, as a toolbar's dimmed controls do, so the reason can be reached.
   */
  waiting?: boolean | undefined;
  /** A note over the files, such as why only the changed files show. */
  note?: ReactNode;
  /** The tree. */
  children?: ReactNode;
}

/** The ways the files are listed: as the tree, or the changed ones in review order. */
const MODES = [
  { value: 'tree', label: 'Tree' },
  { value: 'review', label: 'Review order' },
] as const;

/** What the switch that shows only the changed files is named. */
const CHANGED_ONLY = 'Changed files only';

/** Why the toolbar's controls are dimmed while the files are read. */
const WAITING = 'Reading files…';

/**
 * The left panel's files: its head with the viewed count, the `SegmentedControl` between the tree
 * and review order with its key after it, and the "Changed files only" switch with its key in its
 * tooltip, then any note, then the tree.
 */
export function FileTreePanel({
  viewed,
  mode,
  onMode,
  modeKeys,
  changedOnly,
  onChangedOnly,
  changedOnlyKeys,
  waiting = false,
  note,
  children,
}: FileTreePanelProps) {
  // Dimmed, with why: said to be disabled, not made so, so focus and the tooltip still reach it.
  const dimmed = waiting ? { 'aria-disabled': true, 'aria-description': WAITING } : {};
  return (
    <section aria-label="Files" className="flex min-h-0 flex-1 flex-col bg-bg-chrome">
      <div className="flex flex-none items-center gap-6 ps-16 pe-8 pt-12 pb-8">
        <h2 className="label-caps text-fg-muted text-label">Files</h2>
        {/* Its line is the head's height, so it's there before the count is. */}
        <span className="ms-auto min-h-1lh text-fg-muted text-small">
          {viewed && (
            <>
              <span className="lo-num">
                {viewed.viewed} / {viewed.total}
              </span>{' '}
              viewed
            </>
          )}
        </span>
      </div>
      {/* It never wraps or clips: narrow, "Changed files only" gives up its words for its icon,
          its key in its tooltip. The row is the container. */}
      <div className="@container flex-none ps-12 pe-8 pb-8">
        <div className="flex items-center gap-6">
          <SegmentedControl
            label="File list"
            kind="views"
            size="sm"
            items={MODES}
            value={mode}
            onChange={(next) => onMode?.(next)}
            keys={modeKeys}
            disabled={waiting}
            why={WAITING}
          />
          <span className="flex-1" />
          <Tooltip
            label={waiting ? WAITING : CHANGED_ONLY}
            keys={waiting ? undefined : changedOnlyKeys}
          >
            <button
              type="button"
              aria-pressed={changedOnly}
              aria-label={CHANGED_ONLY}
              {...dimmed}
              className={`inline-flex h-control-h-sm flex-none items-center gap-4 rounded-pill px-8 text-small-medium whitespace-nowrap focus-visible:shadow-ring ${changedOnly ? 'bg-accent-soft text-fg-accent inset-ring inset-ring-accent-line' : 'text-fg-muted inset-ring inset-ring-border hover:bg-hover hover:text-fg'} aria-disabled:bg-transparent aria-disabled:text-fg-disabled aria-disabled:hover:bg-transparent aria-disabled:hover:text-fg-disabled`}
              onClick={() => !waiting && onChangedOnly?.(!changedOnly)}
            >
              <Icon name="funnel" size={12} />
              <span className="panel-label">{CHANGED_ONLY}</span>
            </button>
          </Tooltip>
        </div>
      </div>
      {note !== undefined && note !== null && (
        <div
          role="note"
          className="mx-8 mb-8 flex-none rounded-sm bg-hover px-8 py-8 text-fg-muted text-small"
        >
          {note}
        </div>
      )}
      {children}
    </section>
  );
}
