// A review thread's card in a diff, drawn in the element the code view makes for it: its comments,
// each with its author's avatar, when it was written and its text, and its state; its buttons,
// which reply, resolve or unresolve it, where GitHub lets you, and the `⋯` of each of your comments,
// whose menu, the code view's right-click on it, edits or deletes it; and, under it, how a change
// asked of it stands while GitHub's answer was lost. A comment's text is drawn as GitHub renders it,
// through `Post`. One the reader sent is drawn the same from the press, and as GitHub's own comes
// nothing of it changes but its time's place.

import { lineRefText, onLines } from '@lo/review';
import { ago, Button, Callout, Problem, ReplySlot, Thread, type ThreadComment } from '@lo/ui';
import { keyLabels } from '@lo/ui/commands';
import { useRef, type MouseEvent, type ReactNode } from 'react';

import { registry } from '../../../window/commands/registry.ts';
import { avatarImage } from '../../../window/images.ts';
import { revisionLabel, useRevisions } from '../../revisions/window/shared.ts';
import { usePull, useTabState, type PullTab } from '../../tab/window/shared.ts';
import type { ActRow, ThreadCommentRow, ThreadRow } from '../contract.ts';
import {
  acting,
  actNote,
  type ActNote,
  checkAgain,
  closeAct,
  closedActs,
  noteKey,
  reply,
  resolve,
  threw,
  type Threw,
  tryAgain,
  underWay,
  unfailed,
  unshown,
} from './acts.ts';
import { drafted, editing, replacedIn, replying } from './boxes.ts';
import { useExcerpt } from './excerpts.ts';
import { landed } from './landed.ts';
import { refOf } from './marks.ts';
import { type Going, isAhead, isGoing, outbox, savingOf, sentId, threadNamed } from './outbox.ts';
import { Post, type PostPull } from './Post.tsx';
import { held } from './threads.ts';

/** The tag on a thread holding a draft in a box that's closed, in a popover's head. */
const DRAFT = 'Draft';

/** What a tag says of one on a removed line that the base branch, changed as it was sent, may move. */
const BASE_CHANGED = 'Base branch changed';

/** Whether two logins name one account: GitHub's ignore case. */
function same(a: string | null | undefined, b: string | null | undefined): boolean {
  return a !== null && a !== undefined && a.toLowerCase() === b?.toLowerCase();
}

/** The first keys `id` has now, as this system shows them, if it has any. */
function keysOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

export interface CardProps {
  /** The view of a pull request's tab the thread is in. */
  readonly tab: PullTab;
  readonly id: string;
  /** Whether it shows open, or collapsed to one line. */
  readonly open: boolean;
  /** The keyboard is on it: the code cursor is on its line, and its keys act on it. */
  readonly focused?: boolean;
  /** Opens or collapses it, as its own buttons ask. */
  readonly onToggle: () => void;
  /**
   * Drawn in a popover over the code, beside lines, not under its line: its head says its lines,
   * and `focused` is the popover pinned, its Close and key chips shown.
   */
  readonly popover?: boolean;
  /** In a popover, its Close: the popover's, on its first thread. */
  readonly onClose?: (() => void) | undefined;
  /**
   * In a popover, the comment box the code view puts in it: a reply's, in place of the row that
   * offers one, or, with `edits`, an edit's, in place of that comment.
   */
  readonly box?: { readonly edits?: string | undefined } | undefined;
}

/** View `tab`'s thread `id`, as main last sent it: nothing once it's gone. */
export function Card({
  tab,
  id,
  open,
  focused = false,
  onToggle,
  popover = false,
  onClose,
  box,
}: CardProps): ReactNode {
  const view = tab.id;
  const pull: PostPull = { owner: tab.owner, repo: tab.repo, number: tab.number };
  const threads = useTabState(held, view, (value) => value.threads);
  const shown = usePull(view);
  const author = shown?.header?.author;
  const login = shown?.acting?.kind === 'account' ? shown.acting.login : undefined;
  const moved = useTabState(landed, view, (all) => all.get(id));
  const revisions = useRevisions(view);
  const replied = useTabState(replying, view, (ids) => ids.has(id));
  const edited = useTabState(editing, view);
  // In a popover, a draft in a box that's closed shares the dot with a pending comment: a tag says
  // which.
  const hasDraft = useTabState(drafted, view, (ids) => popover && ids.has(id));
  const asked = useTabState(acting, view, (acts) => acts.get(id));
  const kept = useTabState(unshown, view, (keys) => keys.has(id));
  const isClosed = useTabState(
    closedActs,
    view,
    (keys) => asked !== undefined && keys.has(noteKey(asked)),
  );
  // A write that failed before GitHub had it says so in the note's place: one note on a card.
  const thrown = useTabState(threw, view, (all) => all.get(id));
  // Drawn once more under the ID it had until GitHub's, as main's threads come.
  const row = threadNamed(threads?.threads ?? [], id);
  const going = useTabState(outbox, view);
  // Its first comment's opening, as plain words, which it shows while it's collapsed.
  const opening = useExcerpt(row?.comments[0]?.body, !open);
  // Every hook comes before this: a card's row comes and goes while the card is drawn.
  if (!row) return null;
  // A suggested change shows the lines it replaces from the first frame, as the comment's box did.
  const replaced = replacedIn(view, row);
  const body = (comment: ThreadCommentRow) => (
    <Post
      view={view}
      post={{ kind: 'post', id: comment.id }}
      was={comment.sent === undefined ? undefined : sentId(comment.sent)}
      markdown={comment.body}
      ahead={isAhead(going, comment.id)}
      pull={pull}
      replaced={replaced}
    />
  );
  const on = row.currentOn === null ? undefined : revisionLabel(revisions, row.currentOn);
  const thread = { kind: 'thread' as const, thread: id };
  const note = actNote(asked, row, isClosed);
  // In a popover, a note under the card stands inside its edges.
  const under = popover ? 'mx-12 mb-8 mt-8' : 'mt-8 max-w-read-measure';
  // What it's on: a popover's head says it, and a card's where it's on more than one line.
  const ref = refOf(row, (head) => revisionLabel(revisions, head));
  return (
    <>
      <ThreadCard
        row={row}
        lines={popover || onLines(ref) ? lineRefText(ref) : undefined}
        popover={popover ? { onClose } : undefined}
        asked={asked}
        atWork={!kept}
        open={open}
        focused={focused}
        onToggle={onToggle}
        author={author}
        body={body}
        excerpt={opening}
        landed={moved && (moved === 'base' ? BASE_CHANGED : `On ${on ?? 'a later revision'}`)}
        login={login}
        going={going}
        // In a popover, only the box it holds takes the place of the row that offers a reply, or of
        // a comment, as it goes in its slot as the popover is drawn, before the boxes say it's open.
        // One open elsewhere, as in the diff while this is a code block's, leaves the card whole.
        replying={popover ? box !== undefined && box.edits === undefined : replied}
        editing={popover ? new Set(box?.edits === undefined ? [] : [box.edits]) : edited}
        reply={box && box.edits === undefined ? <ReplySlot thread={id} /> : undefined}
        drafted={hasDraft}
        actions={{
          onReply: () => reply(tab, thread),
          onResolve: () => resolve(tab, thread),
        }}
      />
      {thrown ? (
        <div data-act-note="" className={under}>
          <ThrewProblem view={view} id={id} thrown={thrown} />
        </div>
      ) : (
        note &&
        asked && (
          <div data-act-note="" className={under}>
            <ActCallout
              note={note}
              onAgain={() =>
                note.again === 'check' ? checkAgain(tab, asked) : tryAgain(tab, asked)
              }
              onClose={() => closeAct(view, asked)}
            />
          </div>
        )
      )}
    </>
  );
}

/**
 * What the card of view `view`'s thread or comment `id` says of a change whose write failed before
 * GitHub had it: what wasn't done, what came back behind Details, and "Try again", or "Check again"
 * where it may have gone.
 */
export function ThrewProblem({
  view,
  id,
  thrown,
}: {
  view: string;
  id: string;
  thrown: Threw;
}): ReactNode {
  const at = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={at}>
      <Problem
        title={thrown.title}
        details={thrown.details}
        action={{
          label: thrown.again === 'check' ? 'Check again' : 'Try again',
          // Focus goes to the card first: the button goes with the problem.
          onClick: () => {
            if (at.current) focusCard(at.current);
            unfailed(view, id);
            thrown.run();
          },
        }}
      />
    </div>
  );
}

/**
 * Gives focus to the card a note is under, at its first control: the note goes as its buttons are
 * pressed, and focus goes nowhere with it otherwise.
 */
function focusCard(from: Element): void {
  const card = from.closest('[data-act-note]')?.previousElementSibling;
  const control =
    card?.querySelector<HTMLElement>('button, [tabindex]') ??
    // No card over it, as in the timeline: whatever holds it that takes focus.
    from.parentElement?.closest<HTMLElement>('[tabindex]');
  control?.focus({ preventScroll: true });
}

/** Runs a note's button, focus going to its card first: the button goes with the note. */
function then(act: () => void) {
  return (event: MouseEvent<HTMLElement>): void => {
    focusCard(event.currentTarget);
    act();
  };
}

/**
 * What a card says of a change asked of it that didn't go, or may not have: what wasn't done, why,
 * and "Try again", or "Check again" where nobody knows whether it went, and "Dismiss". Whoever
 * shows it says it to a screen reader: it's drawn with its words on it.
 */
export function ActCallout({
  note,
  onAgain,
  onClose,
}: {
  note: ActNote;
  onAgain: () => void;
  onClose: () => void;
}): ReactNode {
  return (
    // Known not to have gone, it's a failure; nobody knowing whether it went, a wait.
    <Callout tone={note.again === 'try' ? 'danger' : 'warning'}>
      <div className="flex flex-wrap items-center gap-8">
        <span className="flex min-w-0 flex-1 flex-col">
          <b className="text-ui-strong">{note.title}</b>
          <span>{note.text}</span>
        </span>
        <span className="flex flex-none gap-4">
          <Button size="sm" onClick={then(onAgain)}>
            {note.again === 'check' ? 'Check again' : 'Try again'}
          </Button>
          <Button size="sm" variant="ghost" onClick={then(onClose)}>
            Dismiss
          </Button>
        </span>
      </div>
    </Callout>
  );
}

const NONE_GOING: readonly Going[] = [];

/** How `comment`, or its edit, stands on its way to GitHub, among `going`: nothing once it's there. */
function goingAs({ id, sent }: ThreadCommentRow, going: readonly Going[]): ThreadComment['going'] {
  const edit = !isGoing(id);
  const found = edit ? savingOf(going, id) : going.find((each) => each.send === sent);
  if (!found || found.state === 'sent') return undefined;
  const { at, state } = found;
  return { since: at, uploading: state === 'uploading', checking: state === 'checking', edit };
}

/**
 * What a thread's card's buttons do. Your comments' Edit and Delete are in their `⋯` menu, the
 * code view's right-click on the comment, which runs the keys' commands on it.
 */
export interface CardActions {
  readonly onReply: () => void;
  readonly onResolve: () => void;
}

/** A thread's card, from what main sent of it. */
export function ThreadCard({
  row,
  lines,
  asked,
  atWork = true,
  open,
  focused = false,
  onToggle,
  author,
  body,
  excerpt,
  landed: moved,
  login,
  going = NONE_GOING,
  replying: replied = false,
  editing: edited,
  reply: replySlot,
  drafted: hasDraft = false,
  actions,
  popover,
  now = Date.now(),
}: {
  row: ThreadRow;
  /** What its head says it's on: "Lines 10–35". */
  lines?: string | undefined;
  /** Drawn in a popover over the code, with its Close, the popover's, on its first thread. */
  popover?: { readonly onClose?: (() => void) | undefined } | undefined;
  /**
   * The change asked of it that GitHub hasn't answered for: the card shows it done already, with
   * its control at work, and goes back to what `row` says if it doesn't go.
   */
  asked?: ActRow | undefined;
  /**
   * Whether that change's control is still at work. It isn't once GitHub took the change and the
   * threads didn't show it in time: the card still shows it done, until they're read again.
   */
  atWork?: boolean;
  open: boolean;
  /** The keyboard is on it: the code cursor is on its line, and its keys act on it. */
  focused?: boolean;
  onToggle: () => void;
  /** The pull request's author's login, if GitHub still has the account. */
  author: string | null | undefined;
  /** Draws a comment's text. */
  body: (comment: ThreadCommentRow) => ReactNode;
  /** The first comment's opening as one line of plain text, which the collapsed line shows. */
  excerpt?: string | undefined;
  /**
   * You wrote it, and GitHub may have put it on other code: why, as "On r5", for a later revision
   * than the one you wrote it on.
   */
  landed?: string | undefined;
  /** The account the view writes as, whose comments are yours: nobody's while it writes as none. */
  login?: string | undefined;
  /** The view's comments on their way, each of which says so where its time will be. */
  going?: readonly Going[] | undefined;
  /** A reply box is open in it, right after it, in place of its own row that offers one. */
  replying?: boolean;
  /**
   * Its comments an edit box is open on, right after it, by their ids: the box is the comment
   * meanwhile, so the card draws without it, and offers no reply.
   */
  editing?: ReadonlySet<string> | undefined;
  /** A reply's box in it, in place of its row that offers one, in a popover: the box's slot. */
  reply?: ReactNode;
  /** A draft of yours in it, a reply's or an edit's, waits in a box that's closed: a tag says so. */
  drafted?: boolean;
  /** What its buttons do: it has none without. */
  actions?: CardActions | undefined;
  now?: number;
}): ReactNode {
  const inBox = edited !== undefined && row.comments.some((comment) => edited.has(comment.id));
  // What was asked, while the card shows it done.
  const done = underWay(asked) ? asked : undefined;
  const toggled = done !== undefined && done.change !== 'delete';
  // A comment GitHub deleted that the threads still hold isn't drawn.
  const gone = done?.change === 'delete' && !atWork ? done.comment : null;
  const kept = row.comments.filter((comment) => comment.id !== gone);
  const comments = kept.map((comment): ThreadComment => ({
    id: comment.id,
    was: comment.sent === undefined ? undefined : sentId(comment.sent),
    going: goingAs(comment, going),
    // GitHub shows a deleted account as "ghost".
    author: comment.author ?? 'ghost',
    bot: comment.authorType === 'Bot',
    image:
      comment.author === null
        ? undefined
        : avatarImage({ login: comment.author, type: comment.authorType ?? '' }, 'sm'),
    when: ago(Date.parse(comment.createdAt), now),
    at: comment.createdAt,
    byAuthor: same(comment.author, author),
    pending: comment.state === 'PENDING',
    mine: actions !== undefined && login !== undefined && same(comment.author, login),
    body: body(comment),
  }));
  const resolving = toggled && atWork;
  const resolved = toggled ? done.change === 'resolve' : row.resolved;
  const deleting = done?.change === 'delete' && atWork ? done.comment : null;
  return (
    <Thread
      comments={comments}
      resolved={resolved}
      resolving={resolving}
      deleting={deleting ?? undefined}
      editing={inBox ? edited : undefined}
      open={open}
      focused={focused}
      outdated={row.outdated}
      tags={[
        ...(moved === undefined ? [] : [{ label: moved, tone: 'warning' as const }]),
        ...(hasDraft ? [{ label: DRAFT }] : []),
      ]}
      excerpt={excerpt === '' ? undefined : excerpt}
      canResolve={
        actions !== undefined &&
        login !== undefined &&
        // It's the control that was pressed, whatever the thread takes next.
        (toggled || (row.resolved ? row.viewerCanUnresolve : row.viewerCanResolve))
      }
      canReply={
        actions !== undefined && login !== undefined && row.viewerCanReply && !replied && !inBox
      }
      keys={{
        toggle: keysOf('diff.toggleThread'),
        reply: keysOf('comments.reply'),
        resolve: keysOf('comments.resolve'),
      }}
      // Every card is drawn in a code view, whose right-click on it opens the thread's menu.
      menu
      variant={popover ? 'popover' : 'card'}
      lines={lines}
      onClose={popover?.onClose}
      closeKeys={popover?.onClose && keysOf('comments.closeThread')}
      reply={replySlot}
      onToggle={onToggle}
      onReply={actions?.onReply}
      onResolve={actions?.onResolve}
    />
  );
}
