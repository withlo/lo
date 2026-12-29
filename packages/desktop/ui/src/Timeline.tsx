import { cva } from 'class-variance-authority';
import {
  createContext,
  use,
  useId,
  useMemo,
  useRef,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';

import { Avatar } from './Avatar.tsx';
import { Button } from './Button.tsx';
import { Chevron, type ChevronProps } from './Chevron.tsx';
import { Collapse } from './Collapse.tsx';
import { CommandButton } from './CommandButton.tsx';
import { CommentTime, type CommentGoing } from './CommentTime.tsx';
import type { CopySaid } from './CopyButton.tsx';
import { unsearched } from './find.ts';
import { useGiveUpInList } from './giveUp.ts';
import { HintButton } from './HintButton.tsx';
import { Glyphs, Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { Label } from './Label.tsx';
import { Link } from './Link.tsx';
import { LinkButton } from './LinkButton.tsx';
import { useWaited } from './Loading.tsx';
import { goingTo, linkTip } from './markdown/links.ts';
import { MoreButton } from './MoreButton.tsx';
import { Skeleton, Spinner } from './Spinner.tsx';
import { STATE_ICONS } from './StatePill.tsx';
import { Tag } from './Tag.tsx';
import { Time } from './Time.tsx';
import { TipsProvider, useTip } from './Tips.tsx';
import { Tooltip } from './Tooltip.tsx';

/** What a one-line event or a row's marker draws: an icon, or a ring. */
export type TimelineGlyph =
  | 'comment'
  | 'changes'
  | 'check'
  | 'x'
  | 'ring'
  | 'eye'
  | 'person'
  | 'tag'
  | 'commits'
  | 'force'
  | 'link'
  | 'deploy'
  | 'queue'
  | 'merged'
  | 'closed'
  | 'reopened'
  | 'draft'
  | 'branch'
  | 'dismissed'
  | 'auto'
  | 'stack'
  | 'more';

/** The color of a marker's disc: GitHub's own meanings, or none. */
export type TimelineTone = 'neutral' | 'ok' | 'fail' | 'warn' | 'merged';

/** Where a row's marker is: a glyph in a disc, or a person's avatar. */
export type TimelineMarker =
  | { glyph: TimelineGlyph; tone?: TimelineTone | undefined }
  | { login: string; image?: string | undefined };

/** Each glyph's icon, but the ring's: a ring is drawn as a ring, for something still running. */
const GLYPHS: Readonly<Record<Exclude<TimelineGlyph, 'ring'>, IconName>> = {
  comment: 'message-square',
  changes: 'message-square-x',
  check: 'check',
  x: 'x',
  eye: 'eye',
  person: 'user-round',
  tag: 'tag',
  commits: 'git-commit-horizontal',
  force: 'arrow-up-down',
  link: 'link',
  deploy: 'arrow-up-to-line',
  queue: 'text-align-start',
  merged: STATE_ICONS.merged,
  closed: STATE_ICONS.closed,
  reopened: STATE_ICONS.open,
  draft: STATE_ICONS.draft,
  branch: 'git-branch',
  dismissed: 'circle-slash',
  auto: 'zap',
  stack: 'layers',
  more: 'ellipsis',
};

/** A ring, for something still running: a ball, not an icon. */
const RING = <span className="size-6 flex-none rounded-pill hollow" />;

const disc = cva('relative tl-marker grid flex-none place-items-center rounded-pill inset-ring-2', {
  variants: {
    tone: {
      neutral: 'bg-bg text-icon-muted inset-ring-border',
      ok: 'bg-success-bg text-success inset-ring-success-border',
      fail: 'bg-danger-bg text-danger inset-ring-danger-border',
      warn: 'bg-warning-bg text-warning inset-ring-warning-border',
      merged: 'bg-state-merged-bg text-state-merged inset-ring-state-merged-border',
    },
  },
});

function Marker({ marker }: { marker: TimelineMarker }) {
  if ('login' in marker) {
    return (
      <span className="relative flex-none">
        <Avatar login={marker.login} image={marker.image} size="xl" />
      </span>
    );
  }
  return (
    <span className={disc({ tone: marker.tone ?? 'neutral' })} aria-hidden="true">
      {marker.glyph === 'ring' ? RING : <Icon name={GLYPHS[marker.glyph]} size={14} />}
    </span>
  );
}

/** What a timeline's links open. */
export interface TimelineLinks {
  /** A commit's page. */
  commit: (oid: string) => string;
  /** Follows a link to `address`, or says how copying it went, where that's what it does. */
  follow: (address: string) => void | Promise<CopySaid>;
}

/**
 * What a timeline tells its rows: how their ids start, which row the keyboard is on, and where what
 * they name is.
 */
interface Rows {
  readonly prefix: string;
  readonly focused: string | undefined;
  readonly ringed: boolean;
  readonly links: TimelineLinks;
}

const RowsContext = createContext<Rows | undefined>(undefined);

/** What the links in the timeline around it open. */
function useLinks(): TimelineLinks {
  const rows = use(RowsContext);
  if (!rows) throw new Error('A row’s links are only in a Timeline.');
  return rows.links;
}

/** The id of the row whose `item` is `item`, in the timeline whose ids start with `prefix`. */
function rowId(prefix: string, item: string): string {
  return `${prefix}-row-${encodeURIComponent(item)}`;
}

/**
 * What every row takes beside its own: what identifies it in its timeline, a `data-` attribute to
 * find it by, a right-click.
 */
export type TimelineRowAttributes = Omit<
  HTMLAttributes<HTMLLIElement>,
  'children' | 'hidden' | 'title'
> & {
  /**
   * What identifies the row in its timeline, which the timeline's `focused` names: the row gets an
   * id from it, which the timeline names as its active descendant while the keyboard is on it.
   */
  item?: string | undefined;
};

export interface TimelineRowProps extends TimelineRowAttributes {
  marker: TimelineMarker;
  /**
   * The keyboard is on it: by default, when its `item` is the one the timeline's `focused` names.
   * A ball before its marker says so, and the timeline's `ringed` rings it.
   */
  focused?: boolean | undefined;
  /** The last event, with only lines of its own card after it: the rail ends at its marker. */
  railEnds?: boolean | undefined;
  children: ReactNode;
}

/**
 * What says a row is one of its timeline's options, for its `item`, and whether the keyboard is on
 * it: `focused` where it's given, or else as the timeline says, which says whether it's ringed too.
 */
function useOption(item: string | undefined, focused: boolean | undefined) {
  const rows = use(RowsContext);
  const on = focused ?? (item !== undefined && rows?.focused === item);
  const id = item !== undefined && rows !== undefined ? rowId(rows.prefix, item) : undefined;
  const option = { id, role: 'option', 'aria-selected': on, 'data-focused': on ? '' : undefined };
  return { on, ringed: on && rows?.ringed === true, option };
}

/**
 * One row of the timeline: a marker on the rail, and what happened beside it, as one of the
 * timeline's options. The other rows are made of this one.
 */
export function TimelineRow({
  marker,
  item,
  focused,
  railEnds = false,
  children,
  className = '',
  ...rest
}: TimelineRowProps) {
  const { on, ringed, option } = useOption(item, focused);
  return (
    <li
      {...option}
      {...rest}
      data-rail={railEnds ? 'ends' : undefined}
      className={`tl-row flex tl-marked rounded-md py-8 ${on ? 'tl-current' : ''} ${ringed ? 'group-focus-visible/timeline:shadow-ring-inset' : ''} ${className}`}
    >
      <Marker marker={marker} />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

export interface TimelineProps extends Omit<
  HTMLAttributes<HTMLOListElement>,
  'children' | 'title'
> {
  /** The rows, each a {@link TimelineRow} or one of the kinds below. */
  children: ReactNode;
  /**
   * The row the keyboard is on, by its `item`: the timeline names it as its active descendant,
   * and marks it. It must be one of the rows.
   */
  focused?: string | undefined;
  /**
   * A key moved the keyboard to that row, rather than the timeline opening on it: it's ringed too
   * while the timeline has keyboard focus. A row can be taller than the pane, so a ring that comes
   * unasked would be the loudest thing on it.
   */
  ringed?: boolean | undefined;
  /** What the links in its rows open. */
  links: TimelineLinks;
  /** The list itself, which can take focus, with the row the keyboard is on as its active descendant. */
  listRef?: Ref<HTMLOListElement> | undefined;
  /** What stands above the rows, outside the list: a {@link TimelineSkeleton} while they're read. */
  lead?: ReactNode;
  /** What's between the rows and what follows them: a {@link TimelineNews}, which takes no room. */
  news?: ReactNode;
  /** What follows the rows, outside the list: the box at the timeline's end, a {@link TimelineEnd}. */
  end?: ReactNode;
}

/**
 * The pull request's history as one column of rows down a rail, oldest first: a listbox, whose
 * options are its rows, as the threads list is. Like the threads list it takes what a focusable
 * list takes: a ref, `tabIndex` and the rest. The column is as wide as its pane allows, up to
 * `--lo-timeline-w`, so a post's code block of 100 columns fits; a post's prose keeps to the read
 * measure.
 */
export function Timeline({
  children,
  focused,
  ringed = false,
  links,
  listRef,
  lead,
  news,
  end,
  className = '',
  ...rest
}: TimelineProps) {
  const prefix = useId();
  const rows = useMemo<Rows>(
    () => ({ prefix, focused, ringed, links }),
    [prefix, focused, ringed, links],
  );
  return (
    <div className="@container py-24">
      <div className="timeline-inset">
        <TipsProvider>
          {lead}
          <ol
            ref={listRef}
            role="listbox"
            aria-label="Timeline"
            aria-activedescendant={focused === undefined ? undefined : rowId(prefix, focused)}
            {...rest}
            className={`group/timeline mx-auto flex max-w-timeline-w list-none flex-col ${className}`}
          >
            <RowsContext value={rows}>{children}</RowsContext>
          </ol>
          {news}
          {end}
        </TipsProvider>
      </div>
    </div>
  );
}

export interface TimelineNewsProps {
  /** The command that shows what's new and goes to it, by its id. */
  command: string;
  /** What's new, as the button says it: "1 new comment". Nothing while there's nothing. */
  says: string | undefined;
  /**
   * The rows' end is out of sight above the pane, under a box taller than it: the button would be
   * over the box, so {@link TimelineEnd}'s says it instead.
   */
  above?: boolean | undefined;
  /** `false` while its key doesn't work, as while the reader types in the box: no chip shows it. */
  chip?: boolean | undefined;
}

/**
 * What came to a timeline that the reader hasn't seen, on a small button between its rows and what
 * follows them, over the last row's foot, or at the pane's foot while the rows' end is under it. It
 * takes no room, so it moves nothing as it comes and goes, and never covers the box at the end. A
 * screen reader hears its words as it comes, and not each time their count changes. Draw it with
 * nothing to say too, so that it's heard.
 */
export function TimelineNews({ command, says, above = false, chip }: TimelineNewsProps) {
  const heard = useRef<string | undefined>(undefined);
  if (says === undefined) heard.current = undefined;
  else heard.current ??= says;
  return (
    <div className="sticky bottom-12 z-1 flex h-0 items-end justify-center">
      <span role="status" className="sr-only">
        {heard.current}
      </span>
      <Collapse open={says !== undefined && !above}>
        <div className="rounded-sm shadow-pop">
          <HintButton command={command} variant="secondary" chip={chip}>
            {says}
          </HintButton>
        </div>
      </Collapse>
    </div>
  );
}

export interface TimelineEndProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  marker: TimelineMarker;
  /**
   * What's new while the rows' end is out of sight above ({@link TimelineNews}'s `above`): an arrow
   * under the marker, which stays in sight beside what's here, with its words in its tooltip.
   */
  news?: { readonly command: string; readonly says: string } | undefined;
  children: ReactNode;
}

/**
 * What follows a timeline's rows, outside its list, laid out as a row is, off the rail: a marker,
 * such as the avatar of whoever writes in the box at the timeline's end, and what's beside it.
 */
export function TimelineEnd({ marker, news, children, className = '', ...rest }: TimelineEndProps) {
  return (
    <div {...rest} className={`mx-auto flex max-w-timeline-w tl-marked px-8 py-8 ${className}`}>
      <div className="flex flex-none flex-col items-center gap-8">
        <Marker marker={marker} />
        {news && (
          // It takes no room: the marker's column is narrower than it in a narrow pane.
          <div className="sticky top-12 flex size-0 justify-center">
            <CommandButton
              command={news.command}
              icon
              size="sm"
              aria-label={news.says}
              hint={news.says}
              keyless
              // A click leaves focus in the box, with what's typed there.
              onMouseDown={(event) => event.preventDefault()}
            >
              <Icon name="arrow-up" size={14} />
            </CommandButton>
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A tag in a line of words, after what it's of. */
function LineTag({ children }: { children: ReactNode }) {
  return (
    <>
      {' '}
      <span className="inline-flex align-middle">
        <Tag>{children}</Tag>
      </span>
    </>
  );
}

/** Who did something, and that it's a bot, where it is. */
export function TimelineName({
  children,
  bot = false,
}: {
  children: ReactNode;
  bot?: boolean | undefined;
}) {
  return (
    <>
      <span className="font-semibold text-fg">{children}</span>
      {bot && <LineTag>Bot</LineTag>}
    </>
  );
}

/** A revision's number, such as `r2`. */
function Revision({ children }: { children: string }) {
  return (
    <Tag>
      <span className="lo-num">{children}</span>
    </Tag>
  );
}

/**
 * What a row's line names that has a page of its own, such as a pull request that mentions this one:
 * where it goes is in its tooltip, and the timeline's owner follows it (`TimelineLinks`).
 */
export function TimelineLink({ address, children }: { address: string; children: ReactNode }) {
  const { follow } = useLinks();
  const going = goingTo(address);
  if (!going) return children;
  return (
    <Link
      tip={linkTip(going)}
      page={{ url: address }}
      onFollow={() => follow(address)}
      className="cursor-pointer rounded-xs text-link underline-offset-2 hover:text-link-hover hover:underline focus-visible:shadow-ring"
    >
      {children}
    </Link>
  );
}

/** A commit's ID, shortened, which opens its page. */
function Oid({ children: oid }: { children: string }) {
  const { commit } = useLinks();
  return (
    <span className="code-small">
      <TimelineLink address={commit(oid)}>{oid.slice(0, 7)}</TimelineLink>
    </span>
  );
}

/** When a row's event was. */
interface RowTime {
  /** How long ago, as the row says it: "3 d ago". */
  when: string;
  /** The time itself, in ISO 8601, which its tooltip says. */
  at: string;
}

/** When a post was written, and when it was last edited, if it was: "3 d ago · edited". */
interface PostTime extends RowTime {
  edited?: string | undefined;
}

function When({ when, at, edited }: PostTime) {
  return (
    <span className="whitespace-nowrap">
      <Time at={at}>{when}</Time>
      {edited !== undefined && (
        <>
          {' · '}
          <Time at={edited} says={(exact) => `Edited ${exact}`}>
            edited
          </Time>
        </>
      )}
    </span>
  );
}

/**
 * A row that a right-click opens a menu on, where whoever draws the timeline gives its rows one: the
 * `⋯` at the end of a post's head, or of an event's line, opens the same menu, of what its buttons
 * and keys do, among them Edit and Delete on a comment of yours. It shows on the row under the
 * pointer, the one the keyboard is on and the one with focus in it, and keeps its room meanwhile, so
 * nothing beside it moves.
 */
interface RowMenu {
  menu?: boolean | undefined;
}

/** What makes a row the scope its `⋯` shows in (`shy`). */
function shyScope(shown: boolean): { 'data-shy-scope'?: '' } {
  return shown ? { 'data-shy-scope': '' } : {};
}

/**
 * The end of a row's head: when, and the row's `⋯` where it has a menu. It's on the head's first
 * line, however many the words beside it run to, or under them where they have too little room.
 */
function HeadEnd({
  children,
  menu,
  className = '',
}: {
  /** When: nothing for what says no time, or says it in its words. */
  children?: ReactNode;
  menu: boolean;
  className?: string | undefined;
}) {
  return (
    <span
      className={`row-head-end gap-x-8 text-small ${children === undefined ? 'row-head-alone' : ''} ${className}`}
    >
      {children !== undefined && <span className="me-auto">{children}</span>}
      {menu && <MoreButton shy />}
    </span>
  );
}

/**
 * An event's line: what happened, then when, and the row's `⋯` where it has a menu, set in from the
 * row's end by a card head's own inset, so its time and `⋯` are in the cards' columns.
 */
function Line({
  children,
  time,
  menu = false,
}: {
  children: ReactNode;
  time?: RowTime | undefined;
  menu?: boolean | undefined;
}) {
  return (
    <div className="row-head min-h-32 gap-x-6 py-4 text-fg-muted text-ui">
      {children}
      {(time || menu) && (
        <HeadEnd menu={menu} className="pe-12">
          {time ? <When {...time} /> : undefined}
        </HeadEnd>
      )}
    </div>
  );
}

/** What an event's line says in parts, a gap apart, each whole while there's room for it. */
function Parts({ children }: { children: ReactNode }) {
  return (
    <div className="flex row-head-words flex-wrap items-center gap-x-6 gap-y-4">{children}</div>
  );
}

export interface TimelineEventProps extends TimelineRowAttributes, RowMenu, RowTime {
  glyph: TimelineGlyph;
  tone?: TimelineTone | undefined;
  focused?: boolean | undefined;
  /** The sentence: who did what, with {@link TimelineName} for the names, {@link Label}s and {@link TimelineLink}s. */
  children: ReactNode;
}

/**
 * A one-line event: a label added, someone assigned or asked for a review, a mention, a merge, a
 * queue change, a deployment, a draft changed, a pull request closed or reopened, its base
 * changed, a review dismissed, auto-merge, a stack. The sentence is the caller's; the glyph and
 * its tone say the kind.
 */
export function TimelineEvent({
  glyph,
  tone,
  when,
  at,
  menu = false,
  children,
  ...row
}: TimelineEventProps) {
  return (
    <TimelineRow marker={{ glyph, tone }} {...row} {...shyScope(menu)}>
      <Line time={{ when, at }} menu={menu}>
        <span className="row-head-text row-head-words">{children}</span>
      </Line>
    </TimelineRow>
  );
}

/** What each state of a commit's checks says, and how its marker looks. */
const CHECKS = {
  passed: { words: 'Checks passed', glyph: 'check', tone: 'ok' },
  failed: { words: 'Checks failed', glyph: 'x', tone: 'fail' },
  running: { words: 'Checks running', glyph: 'ring', tone: 'warn' },
} as const satisfies Record<string, { words: string; glyph: TimelineGlyph; tone: TimelineTone }>;

export interface TimelineChecksProps extends TimelineRowAttributes, RowMenu {
  /** Where a commit's checks stand. */
  state: keyof typeof CHECKS;
  /** The revision they ran on: "r2". */
  revision?: string | undefined;
  focused?: boolean | undefined;
}

/** A commit's checks, as their state and the revision they ran on: "Checks failed · r2". */
export function TimelineChecks({ state, revision, menu = false, ...row }: TimelineChecksProps) {
  const { words, glyph, tone } = CHECKS[state];
  return (
    <TimelineRow marker={{ glyph, tone }} {...row} {...shyScope(menu)}>
      <Line menu={menu}>
        <span className="row-head-text row-head-words">
          {words}
          {revision !== undefined && ` · ${revision}`}
        </span>
      </Line>
    </TimelineRow>
  );
}

/** A commit, as a push lists it. */
export interface TimelineCommit {
  oid: string;
  headline: string;
}

/** The commits a push brought, oldest first. */
function Commits({ commits }: { commits: readonly TimelineCommit[] }) {
  return (
    <ul className="mt-6 flex list-none flex-col gap-4">
      {commits.map((commit) => (
        <li key={commit.oid} className="flex items-center gap-8 text-fg text-small">
          <Oid>{commit.oid}</Oid>
          <span className="min-w-0 truncate">{commit.headline}</span>
        </li>
      ))}
    </ul>
  );
}

export interface TimelinePushProps extends TimelineRowAttributes, RowMenu, RowTime {
  actor: string;
  /** A bot did it. */
  bot?: boolean | undefined;
  /** The revision the push made: "r2". */
  revision?: string | undefined;
  /** The commits, oldest first. Consecutive commits are one push. */
  commits: readonly TimelineCommit[];
  focused?: boolean | undefined;
}

/** Consecutive commits as one row: who pushed how many, the revision, and each commit's headline. */
export function TimelinePush({
  actor,
  bot,
  when,
  at,
  revision,
  commits,
  focused,
  menu = false,
  ...row
}: TimelinePushProps) {
  return (
    <TimelineRow marker={{ glyph: 'commits' }} focused={focused} {...row} {...shyScope(menu)}>
      <Line time={{ when, at }} menu={menu}>
        <Parts>
          <TimelineName bot={bot}>{actor}</TimelineName>{' '}
          <span>
            pushed {commits.length} {commits.length === 1 ? 'commit' : 'commits'}
          </span>{' '}
          {revision !== undefined && <Revision>{revision}</Revision>}
        </Parts>
      </Line>
      <Commits commits={commits} />
    </TimelineRow>
  );
}

/** What a force-push did. */
export interface TimelineForced {
  /** The branch's commit before and after, when GitHub still has them. */
  before?: string | undefined;
  after?: string | undefined;
  /** The revision it made: "r3". */
  revision?: string | undefined;
  /** The comparison of what changed: "Compare r2 → r3", which the button sets. */
  compare?: { from: string; to: string; onCompare?: (() => void) | undefined } | undefined;
}

function Forced({ before, after, revision, compare }: TimelineForced) {
  return (
    <>
      {before !== undefined && after !== undefined && (
        <span className="inline-flex items-center gap-4">
          <Oid>{before}</Oid>
          <Glyphs text="→" />
          <Oid>{after}</Oid>
        </span>
      )}{' '}
      {revision !== undefined && <Revision>{revision}</Revision>}
      {compare !== undefined && (
        <Button variant="ghost" size="sm" onClick={compare.onCompare}>
          <span>
            <Glyphs text={`Compare ${compare.from} → ${compare.to}`} />
          </span>
        </Button>
      )}
    </>
  );
}

export interface TimelineForcePushProps
  extends TimelineRowAttributes, RowMenu, TimelineForced, RowTime {
  actor: string;
  /** A bot did it. */
  bot?: boolean | undefined;
  /** The head branch, or the base branch. */
  branch?: 'head' | 'base' | undefined;
  /** The commits it brought, oldest first, where GitHub lists them with it. */
  commits?: readonly TimelineCommit[] | undefined;
  /**
   * Each of several force-pushes with nothing between them, oldest first, which the row stands for
   * as one: it says how many, what they did together, and lists them while its chevron is `open`.
   */
  each?:
    | {
        pushes: readonly (TimelineForced & RowTime)[];
        /** The command that opens and closes the list. */
        command: ChevronProps['command'];
        open: boolean;
      }
    | undefined;
  focused?: boolean | undefined;
}

/**
 * A force-push: the commit before and after it, its revision, a button that compares the revision
 * before with it, and the commits it brought; or several, one after another, as one.
 */
export function TimelineForcePush({
  actor,
  bot,
  when,
  at,
  branch = 'head',
  before,
  after,
  revision,
  compare,
  commits = [],
  each,
  focused,
  menu = false,
  ...row
}: TimelineForcePushProps) {
  const list = useId();
  return (
    <TimelineRow
      marker={{ glyph: 'force', tone: 'warn' }}
      focused={focused}
      {...row}
      {...shyScope(menu)}
    >
      <Line time={{ when, at }} menu={menu}>
        <Parts>
          <TimelineName bot={bot}>{actor}</TimelineName>{' '}
          <span {...(each?.open === false ? unsearched('row') : {})}>
            force-pushed{branch === 'base' && ' the base branch'}
            {each && ` ${each.pushes.length} times`}
          </span>{' '}
          {each && (
            <Chevron
              command={each.command}
              open={each.open}
              controls={each.open ? list : undefined}
            />
          )}
          <Forced before={before} after={after} revision={revision} compare={compare} />
        </Parts>
      </Line>
      {each && (
        <Collapse open={each.open}>
          <ol id={list} className="flex list-none flex-col gap-4 pt-4">
            {each.pushes.map(({ when: said, at: then, ...forced }, index) => (
              <li
                key={index}
                className="flex min-h-24 flex-wrap items-center gap-x-6 gap-y-4 text-fg-muted text-small"
              >
                <Forced {...forced} />
                <When when={said} at={then} />
              </li>
            ))}
          </ol>
        </Collapse>
      )}
      {commits.length > 0 && <Commits commits={commits} />}
    </TimelineRow>
  );
}

const card = 'overflow-hidden rounded-md bg-bg-raised ring-1 ring-border';
const cardHead = cva('row-head min-h-40 gap-x-8 px-12 py-8 text-fg-muted text-small', {
  variants: {
    edge: {
      none: '',
      below: 'border-b border-border-subtle',
      above: 'border-t border-border-subtle',
    },
  },
  defaultVariants: { edge: 'below' },
});

/** What a card shows in place of a hidden comment's text. Its images load only once it's shown. */
export interface TimelineHidden {
  /** Why GitHub hid it, in a word: `outdated`, `resolved`, `spam`. */
  reason?: string | undefined;
  /** "Show comment" was pressed. */
  onShow?: (() => void) | undefined;
}

function HiddenBody({ hidden }: { hidden: TimelineHidden }) {
  return (
    <div
      className="flex items-center gap-8 px-12 py-8 text-fg-muted text-small"
      {...unsearched('hidden')}
    >
      <span>
        {hidden.reason === undefined || hidden.reason === ''
          ? 'Hidden'
          : `Hidden · ${hidden.reason}`}
      </span>
      <Button size="sm" onClick={hidden.onShow}>
        Show comment
      </Button>
    </div>
  );
}

/** A post's text, already drawn: a card's body. */
function Text({ children }: { children: ReactNode }) {
  return <div className="lo-selectable px-12 py-12 text-fg read-comment">{children}</div>;
}

export interface TimelineCommentProps extends TimelineRowAttributes, RowMenu, PostTime {
  author: string;
  /** A bot wrote it. */
  bot?: boolean | undefined;
  image?: string | undefined;
  /** It's yours: it says so. Edit and Delete are in its menu, as no one else's are. */
  mine?: boolean | undefined;
  /** Written by the pull request's author. */
  byAuthor?: boolean | undefined;
  /** The comment's text, already drawn. It isn't drawn while the comment is hidden. */
  body: ReactNode;
  /**
   * An edit box, in place of the text, while the comment is being edited. Its `⋯` steps aside while
   * it shows, and the row isn't one of the timeline's options, whose content is read as their name
   * alone.
   */
  editing?: ReactNode;
  hidden?: TimelineHidden | undefined;
  focused?: boolean | undefined;
  /**
   * For one of yours on its way to GitHub, or an edit of one, how it stands, in its time's place
   * until GitHub has it. Nothing else of it is drawn otherwise.
   */
  going?: CommentGoing | undefined;
}

/**
 * A comment on the pull request, as a card beside its author's avatar. One of yours says so, and
 * its menu, from its `⋯` or a right-click, has Edit and Delete with their keys, which another
 * person's never has. One on its way to GitHub, or whose edit is, is drawn as it will be once GitHub
 * has it: only its time waits.
 */
export function TimelineComment({
  author,
  bot,
  image,
  when,
  at,
  edited,
  mine,
  byAuthor,
  body,
  editing,
  hidden,
  focused,
  menu = false,
  going,
  ...row
}: TimelineCommentProps) {
  const more = menu && editing === undefined;
  // An option's content is read as its name alone, so while an edit box shows, the row isn't one:
  // the box is read as the text box it is.
  const role = editing === undefined ? {} : { role: 'none', 'aria-selected': undefined };
  return (
    <TimelineRow
      marker={{ login: author, image }}
      focused={focused}
      {...row}
      {...role}
      {...shyScope(more)}
    >
      <div className={card}>
        <div className={cardHead({ edge: 'below' })}>
          <span className="row-head-text row-head-words">
            <TimelineName bot={bot}>{author}</TimelineName>
            {mine === true && <span> (you)</span>} commented
            {byAuthor && <LineTag>Author</LineTag>}
          </span>
          <HeadEnd menu={more}>
            {going === undefined ? (
              <When when={when} at={at} edited={edited} />
            ) : (
              <CommentTime when={when} at={at} going={going} />
            )}
          </HeadEnd>
        </div>
        {hidden !== undefined ? (
          <HiddenBody hidden={hidden} />
        ) : editing !== undefined ? (
          <div className="px-12 py-12">{editing}</div>
        ) : (
          <Text>{body}</Text>
        )}
      </div>
    </TimelineRow>
  );
}

/** What a review said. */
export type TimelineVerdict = 'approved' | 'changes' | 'commented';

const VERDICTS = {
  approved: { words: 'approved these changes', glyph: 'check', tone: 'ok' },
  changes: { words: 'requested changes', glyph: 'changes', tone: 'fail' },
  commented: { words: 'left a review', glyph: 'comment', tone: 'neutral' },
} as const satisfies Record<
  TimelineVerdict,
  { words: string; glyph: TimelineGlyph; tone: TimelineTone }
>;

export interface TimelineReviewProps extends TimelineRowAttributes, RowMenu, PostTime {
  author: string;
  /** A bot reviewed. */
  bot?: boolean | undefined;
  image?: string | undefined;
  verdict: TimelineVerdict;
  /** It was dismissed since: it says what it said, and that it no longer counts. */
  dismissed?: boolean | undefined;
  /** The revision it reviewed: "r2". */
  revision?: string | undefined;
  /** The review's summary, already drawn, if it has one. */
  body?: ReactNode;
  hidden?: TimelineHidden | undefined;
  /**
   * The threads it left comments in come right after it, a {@link TimelineThread} for each: its card
   * stays open at its foot, and they close it.
   */
  under?: boolean | undefined;
  /** It has no threads under it yet, as they weren't read since it came: how many comments it left. */
  comments?: { count: number; onShowInDiff: () => void } | undefined;
  /**
   * Those threads couldn't be read: how many comments it left, and what reads them again, which it
   * says while it does (`trying`).
   */
  unread?: { count: number; trying?: boolean | undefined; onRetry: () => void } | undefined;
  focused?: boolean | undefined;
  railEnds?: boolean | undefined;
  /**
   * For one of yours on its way to GitHub, how it stands, in its time's place until GitHub has it.
   * Nothing else of it is drawn otherwise.
   */
  going?: CommentGoing | undefined;
}

/**
 * A review as a card: who reviewed, what they said and on which revision, and their summary, with
 * the threads they left comments in under it.
 */
export function TimelineReview({
  author,
  bot,
  image,
  when,
  at,
  edited,
  verdict,
  dismissed = false,
  revision,
  body,
  hidden,
  under = false,
  comments,
  unread,
  focused,
  menu = false,
  going,
  ...row
}: TimelineReviewProps) {
  const { words, glyph, tone } = VERDICTS[verdict];
  return (
    <TimelineRow
      marker={{ glyph, tone: dismissed ? 'neutral' : tone }}
      focused={focused}
      {...row}
      {...shyScope(menu)}
      className={under ? 'pb-0' : undefined}
    >
      <div className={under ? `${card} rounded-b-none` : card}>
        <div
          className={cardHead({
            edge: hidden === undefined && body === undefined ? 'none' : 'below',
          })}
        >
          <span className="row-head-lead">
            <Avatar login={author} image={image} size="sm" />
          </span>
          <span className="row-head-text row-head-words">
            <TimelineName bot={bot}>{author}</TimelineName> {words}
            {/* Never on a line of its own. */}
            {revision !== undefined && (
              <span className="whitespace-nowrap">{` · ${revision}`}</span>
            )}
            {dismissed && <LineTag>Dismissed</LineTag>}
          </span>
          <HeadEnd menu={menu}>
            {going === undefined ? (
              <When when={when} at={at} edited={edited} />
            ) : (
              <CommentTime when={when} at={at} going={going} />
            )}
          </HeadEnd>
        </div>
        {hidden !== undefined ? (
          <HiddenBody hidden={hidden} />
        ) : (
          body !== undefined && <Text>{body}</Text>
        )}
        {comments !== undefined && (
          <CommentsFoot
            action={<LinkButton onClick={comments.onShowInDiff}>Show in diff</LinkButton>}
          >
            {comments.count} {comments.count === 1 ? 'comment' : 'comments'}
          </CommentsFoot>
        )}
        {unread !== undefined && (
          <CommentsFoot action={<ReadAgain trying={unread.trying} onRetry={unread.onRetry} />}>
            Can’t show {unread.count === 1 ? 'its comment' : `its ${unread.count} comments`}
          </CommentsFoot>
        )}
      </div>
    </TimelineRow>
  );
}

/** The foot of a review's card without its threads under it: what it says of them, and its action. */
function CommentsFoot({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <div className={cardHead({ edge: 'above' })}>
      <span className="row-head-lead">
        <Icon name="message-square" size={12} />
      </span>
      <span className="row-head-text row-head-words">{children}</span>
      <HeadEnd menu={false}>{action}</HeadEnd>
    </div>
  );
}

/** The button that reads comments again, and what says that they're being read. */
function ReadAgain({
  trying = false,
  onRetry,
}: {
  trying?: boolean | undefined;
  onRetry: () => void;
}) {
  if (trying) return <span>Trying…</span>;
  return <LinkButton onClick={onRetry}>Try again</LinkButton>;
}

export interface TimelineUnderProps extends TimelineRowAttributes, RowMenu {
  /** The last under its card, which it closes. */
  last?: boolean | undefined;
  /** The rail goes on beside it, to the events after its card. */
  rail?: boolean | undefined;
  focused?: boolean | undefined;
  children: ReactNode;
}

/**
 * A line under a review's card, and part of it: an option of the timeline's list of its own, with no
 * marker on the rail. Each is as tall as any other, whatever a thread's says.
 */
function Under({
  item,
  focused,
  last = false,
  rail = true,
  menu = false,
  children,
  className = '',
  ...rest
}: TimelineUnderProps) {
  const { on, ringed, option } = useOption(item, focused);
  return (
    <li
      {...option}
      {...rest}
      {...shyScope(menu)}
      data-rail={rail ? undefined : 'none'}
      className={`tl-row flex tl-marked tl-under ${on ? 'tl-current' : ''} ${last ? 'pb-8' : ''} ${className}`}
    >
      <span className="tl-marker flex-none" aria-hidden="true" />
      {/* Over the card's own edge, which is a ring outside its box. A line far off screen is wider
          than it until it's fitted (`useGiveUpInList`), which mustn't let the timeline scroll
          sideways. */}
      <div
        className={`-mx-px min-w-0 flex-1 border-x border-border bg-bg-raised ${last ? 'overflow-hidden rounded-b-md border-b' : 'overflow-x-clip'}`}
      >
        <div
          className={`flex min-h-32 items-center gap-8 border-t border-border-subtle px-12 text-fg-muted text-small hover:bg-hover ${ringed ? 'group-focus-visible/timeline:shadow-ring-inset' : ''}`}
        >
          {children}
          {menu && <MoreButton shy />}
        </div>
      </div>
    </li>
  );
}

/** A thread a review left a comment in, as its line says it. */
export interface TimelineThreadWords {
  /** Its file's path: the line shows its name, and the whole path is its tooltip. */
  path: string;
  /** Where it is in it: "line 41", "lines 60–72", "line 9 · r2". */
  where: string;
  /** The opening of what the review said there, as plain text. */
  words: string;
  /** How many replies it has, and who wrote the last. */
  replies: number;
  last?: string | undefined;
  /** How many of its comments are yours, not yet sent. */
  pending?: number | undefined;
  resolved: boolean;
  /** Its line has changed since it was written. */
  outdated?: boolean | undefined;
}

export interface TimelineThreadProps extends Omit<TimelineUnderProps, 'children'> {
  /** What it says: until the threads are read, nothing, and the line holds its room. */
  thread: TimelineThreadWords | undefined;
  /** The review it's under, by a key of its own: the lines of one review leave out the same. */
  review?: string | undefined;
}

/**
 * A thread a review left a comment in, as a line under the review's card: where it is, the opening
 * of what the review said there, its replies and its state. The words are cut short first.
 */
export function TimelineThread({ thread, review, ...line }: TimelineThreadProps) {
  return (
    <Under {...line} aria-busy={thread === undefined || undefined}>
      {thread === undefined ? (
        <>
          <Icon name="message-square" size={12} className="flex-none" />
          <ThreadWaits />
        </>
      ) : (
        <ThreadLine {...thread} review={review} />
      )}
    </Under>
  );
}

/** A line's place while its thread is read: nothing for the wait's first 300 ms, then a bar. */
function ThreadWaits() {
  const shows = useWaited();
  return (
    <span className="flex min-w-0 flex-1 items-center">
      <span className="sr-only">Reading comment…</span>
      {shows && <Skeleton className="w-3/5 move-swap" />}
    </span>
  );
}

/**
 * What a thread's line gives up as it narrows, once its words are cut to a few letters: who wrote
 * the last reply, "replies" for a mark, its tags for theirs, then its lines. Then its file's name is
 * cut, at its start, since a name's end is what tells it from the others. Its words, which a reader
 * knows a comment by, go last. The lines of one review give up as much as one another, so they read
 * as one list.
 */
const LINE_STEPS = ['last', 'replies', 'tags', 'where', 'cut', 'words'];

function ThreadLine({
  path,
  where,
  words,
  replies,
  last,
  pending = 0,
  resolved,
  outdated = false,
  review,
}: TimelineThreadWords & Pick<TimelineThreadProps, 'review'>) {
  const row = useRef<HTMLDivElement>(null);
  const given = useGiveUpInList(row, LINE_STEPS, review);
  /** What says `says` once the line has given up `step`, which says it at more length. */
  const short = (step: string, says: string) =>
    LINE_STEPS.indexOf(step) < given ? says : undefined;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const answered = replies === 1 ? ' reply' : ' replies';
  const from = last === undefined ? '' : ` · ${last}`;
  const tip = useTip(short('where', `${path} · ${where}`) ?? (path === name ? undefined : path));
  const repliesTip = useTip(short('last', `${replies}${answered}${from}`));
  const stateTip = useTip(short('tags', 'Resolved'));
  const outdatedTip = useTip(short('tags', 'Out of date'));
  const pendingTip = useTip(short('tags', `${pending} pending`));
  return (
    <div ref={row} className="give-up flex min-w-0 flex-1 items-center gap-8 whitespace-nowrap">
      <span data-gives={resolved ? 'tags' : undefined} className="flex flex-none">
        <Icon name="message-square" size={12} />
      </span>
      {resolved && (
        <span {...stateTip} data-takes="tags" className="flex flex-none text-success">
          <Icon name="circle-check" size={12} />
        </span>
      )}
      <span {...tip} data-cuts className="flex min-w-cut code-small">
        <span className={`cut-start ${resolved ? '' : 'text-fg'}`}>
          <bdi dir="ltr">{name}</bdi>
        </span>
        <span data-gives="where" data-heard className="flex-none whitespace-pre">
          {` · ${where}`}
        </span>
      </span>
      {outdated && (
        <>
          <span data-gives="tags" data-heard className="flex flex-none">
            <Tag>Out of date</Tag>
          </span>
          <span {...outdatedTip} data-takes="tags" className="flex flex-none">
            <Icon name="history" size={12} />
          </span>
        </>
      )}
      {/* They have the room the rest leaves. Once they're given up, so is the gap before them. */}
      <span className="-ms-8 flex flex-1 basis-0">
        <span
          data-gives="words"
          data-heard
          className={`ms-8 w-cut grow truncate ${resolved ? '' : 'text-fg'}`}
        >
          {words}
        </span>
      </span>
      {replies > 0 && (
        <span {...repliesTip} className="flex flex-none items-center">
          <span data-takes="replies" className="flex pe-4">
            <Icon name="reply" size={12} />
          </span>
          <span className="lo-num">{replies}</span>
          <span data-gives="replies" data-heard className="whitespace-pre">
            {answered}
          </span>
          <span data-gives="last" data-heard className="whitespace-pre">
            {from}
          </span>
        </span>
      )}
      {pending > 0 && (
        <span {...pendingTip} className="flex flex-none">
          <Tag tone="warning">
            <span className="lo-num">{pending}</span>{' '}
            <span data-gives="tags" data-heard>
              pending
            </span>
          </Tag>
        </span>
      )}
      {resolved && (
        <span data-gives="tags" data-heard className="flex flex-none">
          <Tag tone="ok">Resolved</Tag>
        </span>
      )}
    </div>
  );
}

export interface TimelineMoreThreadsProps extends Omit<TimelineUnderProps, 'children'> {
  /** How many threads are behind it. */
  count: number;
  /** How many of them are unresolved: none while that isn't known. */
  unresolved?: number | undefined;
  /** They show, after it. */
  open: boolean;
  /** The command that shows them and puts them away. */
  command: ChevronProps['command'];
}

/**
 * The line under a review's first threads that opens to the rest: how many there are, and how many
 * of them still need someone, "34 more · 4 unresolved".
 */
export function TimelineMoreThreads({
  count,
  unresolved = 0,
  open,
  command,
  ...line
}: TimelineMoreThreadsProps) {
  return (
    <Under {...line}>
      {/* In the column of the icons over it. */}
      <span className="-mx-6 flex flex-none">
        <Chevron command={command} open={open} focusable={false} />
      </span>
      <span className="flex-1" {...(open ? {} : unsearched('row'))}>
        <span className="lo-num">{count}</span> more
        {unresolved > 0 && (
          <>
            {' · '}
            <span className="lo-num">{unresolved}</span> unresolved
          </>
        )}
      </span>
    </Under>
  );
}

export interface TimelineUnreadProps extends Omit<TimelineUnderProps, 'children'> {
  /** How many of the review's comments couldn't be read. */
  count: number;
  /** They're being read again. */
  trying?: boolean | undefined;
  /** Reads them again. */
  onRetry: () => void;
}

/** The line after a review's threads that says some of its comments couldn't be read. */
export function TimelineUnread({ count, trying, onRetry, ...line }: TimelineUnreadProps) {
  return (
    <Under {...line}>
      <Icon name="message-square" size={12} className="flex-none" />
      <span className="min-w-0 flex-1 py-6">
        Can’t show <span className="lo-num">{count}</span> more{' '}
        {count === 1 ? 'comment' : 'comments'}
      </span>
      <ReadAgain trying={trying} onRetry={onRetry} />
    </Under>
  );
}

/** Where a requested reviewer stands. */
export type TimelineReviewerState =
  'requested' | 'approved' | 'changes' | 'commented' | 'dismissed';

/** A reviewer, as the description card lists them. */
export interface TimelineReviewer {
  login: string;
  image?: string | undefined;
  state: TimelineReviewerState;
}

const REVIEWER_STATES: Readonly<
  Record<TimelineReviewerState, { words: string; tone: string; glyph: TimelineGlyph }>
> = {
  requested: { words: 'Review requested', tone: 'text-fg-muted', glyph: 'ring' },
  approved: { words: 'Approved', tone: 'text-success', glyph: 'check' },
  changes: { words: 'Requested changes', tone: 'text-danger', glyph: 'x' },
  commented: { words: 'Commented', tone: 'text-fg-muted', glyph: 'comment' },
  dismissed: { words: 'Review dismissed', tone: 'text-fg-muted', glyph: 'dismissed' },
};

function Reviewer({ reviewer }: { reviewer: TimelineReviewer }) {
  const { words, tone, glyph } = REVIEWER_STATES[reviewer.state];
  return (
    <li className="inline-flex items-center gap-4">
      <Avatar login={reviewer.login} image={reviewer.image} size="sm" />
      <span className="text-fg">{reviewer.login}</span>
      <Tooltip label={words}>
        <span
          role="img"
          aria-label={words}
          className={`grid size-12 flex-none place-items-center ${tone}`}
        >
          {glyph === 'ring' ? RING : <Icon name={GLYPHS[glyph]} size={12} />}
        </span>
      </Tooltip>
    </li>
  );
}

export interface TimelineDescriptionProps extends TimelineRowAttributes, RowMenu, PostTime {
  author: string;
  /** A bot opened it. */
  bot?: boolean | undefined;
  image?: string | undefined;
  /** The description, already drawn. A pull request with none says so. */
  body?: ReactNode;
  /** It's a draft. */
  draft?: boolean | undefined;
  labels?: readonly { name: string; color: string }[] | undefined;
  reviewers?: readonly TimelineReviewer[] | undefined;
  focused?: boolean | undefined;
}

/**
 * The pull request's description as the timeline's first card: who opened it and when, the text,
 * its labels in their own colors and its reviewers with where each stands. Lo reads all of it and
 * edits none, and the card says so.
 */
export function TimelineDescription({
  author,
  bot,
  image,
  when,
  at,
  edited,
  body,
  draft,
  labels = [],
  reviewers = [],
  focused,
  menu = false,
  ...row
}: TimelineDescriptionProps) {
  return (
    <TimelineRow marker={{ login: author, image }} focused={focused} {...row} {...shyScope(menu)}>
      <div className={card}>
        <div className={cardHead({ edge: 'below' })}>
          <span className="row-head-text row-head-words">
            <TimelineName bot={bot}>{author}</TimelineName> opened this{' '}
            <When when={when} at={at} edited={edited} />
            <LineTag>Author</LineTag>
            {draft && <LineTag>Draft</LineTag>}
          </span>
          {menu && <HeadEnd menu />}
        </div>
        <Text>{body ?? <p className="text-fg-muted">No description</p>}</Text>
        {(labels.length > 0 || reviewers.length > 0) && (
          <div className="flex flex-wrap items-center gap-8 px-12 pb-12">
            {labels.map((label) => (
              <Label key={label.name} color={label.color}>
                {label.name}
              </Label>
            ))}
            {reviewers.length > 0 && (
              <div className="ms-auto flex flex-wrap items-center gap-8 text-fg-muted text-small">
                <span>Reviewers</span>
                <ul className="flex list-none flex-wrap items-center gap-8">
                  {reviewers.map((reviewer) => (
                    <Reviewer key={reviewer.login} reviewer={reviewer} />
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </TimelineRow>
  );
}

export interface TimelineOlderProps extends TimelineRowAttributes, RowMenu {
  /** How many events are left out, or still to read. */
  count: number;
  /**
   * Whether they're still being read, while the newest are drawn: "Reading older events…", with a
   * spinner, until they take the row's place.
   */
  reading?: boolean | undefined;
  /** "Open on GitHub" was pressed. */
  onSee?: (() => void) | undefined;
  focused?: boolean | undefined;
}

/**
 * Past the pages Lo reads, what's left out: "120 older events", and Open on GitHub. While the
 * older events are still being read, "Reading older events…", with a spinner. It's a row on the
 * rail like the others, so the line runs through it.
 */
export function TimelineOlder({
  count,
  reading,
  onSee,
  focused,
  menu = false,
  ...row
}: TimelineOlderProps) {
  return (
    <TimelineRow marker={{ glyph: 'more' }} focused={focused} {...row} {...shyScope(menu)}>
      <div
        className="flex min-h-32 flex-wrap items-center gap-x-6 gap-y-2 text-fg-muted text-small"
        {...unsearched(reading === true ? 'olderReading' : 'older')}
      >
        {reading ? (
          <span className="inline-flex items-center gap-6" aria-busy="true">
            <Spinner />
            Reading older events…
          </span>
        ) : (
          <>
            <span>
              {count.toLocaleString('en-US')} older {count === 1 ? 'event' : 'events'}
            </span>
            <LinkButton onClick={onSee}>Open on GitHub</LinkButton>
          </>
        )}
        {menu && (
          // In the cards' column, as an event's is.
          <span className="ms-auto flex flex-none pe-12">
            <MoreButton shy />
          </span>
        )}
      </div>
    </TimelineRow>
  );
}

/** A row's place while the timeline is read: its marker's disc, empty, and what's beside it. */
function RowSkeleton({ children }: { children: ReactNode }) {
  return (
    <li className="tl-row flex tl-marked rounded-md py-8">
      <span className={disc({ tone: 'neutral' })} />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** A one-line event's place: its line, at its height. */
function EventSkeleton({ width }: { width: string }) {
  return (
    <RowSkeleton>
      <div className="flex min-h-32 items-center">
        <Skeleton className={width} />
      </div>
    </RowSkeleton>
  );
}

/** A post's place: its card, with its head row and a bar for each line of its text. */
function CardSkeleton({ lines }: { lines: readonly string[] }) {
  return (
    <RowSkeleton>
      <div className={card}>
        <div className={cardHead({ edge: 'below' })}>
          <Skeleton className="w-1/4" />
        </div>
        <div className="px-12 py-12 read-comment">
          {lines.map((width, line) => (
            <div key={line} className="flex h-1lh items-center">
              <Skeleton className={width} />
            </div>
          ))}
        </div>
      </div>
    </RowSkeleton>
  );
}

/**
 * The timeline's rows as they lay out while they're read, its `lead`: the description's card, events
 * and comments' cards, each a row on the rail at its usual height, with bars where the words will
 * be: as many as fill the pane in a window of the usual height, cut off at its foot, or, `short`,
 * the first two, with the box at the timeline's end under them. The rows take its place in one Swap.
 * Put it in `Skeletons`, which says what's read.
 */
export function TimelineSkeleton({ short = false }: { short?: boolean | undefined }) {
  return (
    <ol className="mx-auto flex max-w-timeline-w list-none flex-col">
      <CardSkeleton lines={['w-full', 'w-full', 'w-3/5']} />
      <EventSkeleton width="w-1/3" />
      {!short && (
        <>
          <EventSkeleton width="w-2/5" />
          <CardSkeleton lines={['w-full', 'w-1/2']} />
          <EventSkeleton width="w-1/4" />
          <EventSkeleton width="w-1/3" />
          <CardSkeleton lines={['w-full', 'w-3/5']} />
          <EventSkeleton width="w-2/5" />
          <EventSkeleton width="w-1/4" />
          <CardSkeleton lines={['w-full', 'w-full', 'w-1/2']} />
          <EventSkeleton width="w-1/3" />
        </>
      )}
    </ol>
  );
}
