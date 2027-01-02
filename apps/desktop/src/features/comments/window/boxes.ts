// The comment boxes of each view's diff, of its overview's code blocks and of its timeline, in the
// window until the view's tab closes: where each is, its text, and how sending it stands, as main
// keeps its draft. A box opens from `c`, `C`, `s` or a file's `c` in the diff, and in a thread,
// right after its card, from `r` (a reply) or `i` (an edit of your comment, which starts from
// GitHub's text and saves over it); from `c` on a code block, on the block's lines, on the lines
// they are at the head on screen, their file, or the pull request, and beside lines from `r` or `i`
// in its thread there; and in the timeline, the pull request's own box at its end, and an edit of
// your comment there in its card. Beside lines, the diff's and the blocks' boxes open in their
// threads' popovers, and a draft whose box is closed is a mark beside its lines. A draft opens in
// one box only: on the block it was written on while the tab's overview has that block, and
// otherwise where a draft of its place opens, in the diff for lines and a file, and in the timeline
// for the pull request. A box showing a draft keeps it while it's open, whatever the overview does,
// and a draft in no box waits while Lo can't tell whether the overview has its block. A draft main
// restored reopens there, unfocused, once its view's diff draws its line, its block is drawn or its
// timeline is, and so does a box the diff or a block took down as it was drawn again, or the
// timeline let go as it went, and, after the window is loaded again, every draft's. The one being
// written in as the page went, or its tab did, opens again with focus, what was typed since in it
// (`../../../window/writing.ts`). Text is saved 300 ms after typing stops, within a second while it
// goes on, and at once as the box, its tab or the window closes. As its tab closes, a note says the
// draft is saved, and opens it again; its files still uploading go into the draft, or the box that
// has it by then. What main refuses to save of a box its tab or a switch of account closes stays
// here, as the account's that wrote it: main is asked again, and its box has it as the pull request
// opens again, or the account is back. From the press that sends it, a comment or an edit is drawn
// as the comment it is, in its thread (`./outbox.ts`) or the timeline (`./onpull.ts`), and its box
// is closed, open again with its text if it doesn't go, or if nobody can say whether it did. The
// box at the timeline's end is a new, empty one from then on. A draft goes as it's discarded; `Esc
// Esc` closes its box and keeps it for the next box there. A box asked for on a thread's row in a
// list, before the diff shows the thread, is written in over the middle view (`./BoxAhead.tsx`)
// until it's put in the diff.
// Files dropped on it, pasted into it or picked are attached (`./uploads.ts`). Sent while one is on
// its way in, it's the comment it is from then, and goes once they all are, or is back in its box if
// one didn't attach, or to edit it. Its uploads are given up as its draft goes.

import { sameLogin } from '@lo/github';
import {
  type CommentableLines,
  Line,
  lineRefText,
  Lines,
  Screen,
  sameCommentText,
  suggestionBlock,
  takesSuggestion,
} from '@lo/review';
import type {
  CommentLines,
  ComposeOptions,
  Composer,
  ComposerEvents,
  DraftMark,
  KeptBox,
  Mode,
  Place,
  Send,
  SendKey,
  Span,
  ThreadView,
} from '@lo/ui/code';
import {
  type BoxTarget,
  cameUp,
  controlOf,
  type Handler,
  type HeaderTarget,
  type LinesTarget,
  type LineTarget,
  runControl,
  type Target,
} from '@lo/ui/commands';
import { z } from 'zod';

import { IpcError } from '../../../ipc/contract.ts';
import { Answers } from '../../../window/answers.ts';
import {
  announce,
  notice,
  notify,
  refuse,
  remark,
  onceRoom,
  saidBy,
  withdraw,
} from '../../../window/commands/notices.tsx';
import { registry } from '../../../window/commands/registry.ts';
import { explain, offlineLabel } from '../../../window/explain.ts';
import { inputsSoFar } from '../../../window/inputs.ts';
import { savesIn } from '../../../window/saving.ts';
import {
  noteWriting,
  takeMeanwhile,
  type TypedMeanwhile,
  writingBefore,
} from '../../../window/writing.ts';
import { ACCOUNT_CHANGED } from '../../accounts/contract.ts';
import {
  boxesChanged,
  diffOnScreen,
  diffStateOf,
  onDiffShown,
  showDiff,
  writingDiff,
  type DrawnDiff,
  type WritingDiff,
} from '../../diff/window/shared.ts';
import {
  blockInOverview,
  blockKey,
  blockLines,
  commentOnHead,
  commentOnHeadNow,
  type CommentOnHead,
  onOverviewChanged,
  onOverviewShown,
  overviewOnScreen,
  revisionName,
  showOverview,
  writingBlock,
  writingBlocks,
  type DrawnBlock,
  type WritingBlock,
} from '../../overview/window/shared.ts';
import { showNow, showRevision } from '../../revisions/window/shared.ts';
import {
  activeTab,
  asksForDiff,
  insteadShown,
  localCopyOf,
  namedIn,
  onPullView,
  pullOf,
  runOf,
  sendsOff,
  showInstead,
  showTabOf,
  tabState,
  type PullTab,
} from '../../tab/window/shared.ts';
import {
  type ActOutcome,
  type Commentable,
  draftHome,
  type DraftHomeRow,
  draftPlace,
  type DraftPlaceRow,
  type DraftRow,
  type DraftsView,
  type GoesIn,
  type JoinedView,
  numbered as numberedAs,
  type Numbered,
  type Numbering,
  onOldSide,
  refusedAtOnce,
  type SendOutcome,
  type Sending,
  SHOW_COMMENT,
  type ThreadPlaceRow,
  type ThreadRow,
} from '../contract.ts';
import { threadsOnBlock } from './blocks.ts';
import { main, tabs } from './main.ts';
import { threadsMode } from './mode.ts';
import { screenOf } from './placing.ts';
import type { PostPull } from './Post.tsx';
import { tell } from './Said.tsx';
import { landed } from './landed.ts';
import {
  beforeOnPull,
  noteOnPull,
  onPull,
  settleOnPull,
  standing,
  type SentBefore,
  textsOnPull,
} from './onpull.ts';
import { asKept, editsOver, hasText, type Outgoing, sentId, textIn } from './outbox.ts';
import { showForDraft, showThread } from './panel.ts';
import { askedAgain, goesUnsaid, posting, waitsSince } from './posting.ts';
import type { Missed } from './reviewing.ts';
import { drawWritten, TreeAhead, wroteText } from './store.ts';
import {
  catchUp,
  comparedBy,
  held,
  layComment,
  liftComment,
  liftComments,
  placeIn,
  refsIn,
  rowsSaid,
  shownAt,
} from './threads.ts';
import {
  attachFiles,
  clearStranded,
  draggingOver,
  endUploads,
  filesIn,
  isUploading,
  leaveUploads,
  pickFiles,
  type Saved,
  takeUploads,
} from './uploads.ts';
import { wrotePull } from './written.ts';
import {
  baseName,
  blockComment,
  type BlockSpan,
  blockWhere,
  type BoxNote,
  type BoxWhere,
  boxAt,
  changedLines,
  changedOnBlock,
  CHECK_FIRST,
  commentableOn,
  draftOn,
  draftOnPlace,
  githubPath,
  IN_A_LAYER,
  inTimeline,
  linesAt,
  linesOfBlock,
  type LinesChange,
  NEW_SIDE_ONLY,
  NO_LINES,
  NOT_IN_DIFF,
  NOT_THERE_YET,
  notesOf,
  offersOf,
  type Offer,
  ON_FILE_NOT_IN_DIFF,
  ON_PULL,
  placeKey,
  placeOf,
  threadLines,
  threadWhere,
  type Refusal,
  sentFromBlock,
  sentLabel,
  SIGN_IN,
  takesLines,
  UNCHANGED_FILE,
  couldnt,
  unconfirmed,
  whereText,
  whyOf,
  CLOSED_FIRST,
  couldntSaveOn,
  savedOn,
  NOTHING_TO_DISCARD,
  NOTHING_TO_UNDO,
  OPEN_DRAFT,
  STILL_UPLOADING,
  notFollowed,
  UNMOVED,
} from './writing.ts';

/** What a box's frame shows, which changes as it's typed in and sent. */
export interface BoxState {
  readonly place: DraftPlaceRow;
  /** What its main button does: `C` makes it post right away. */
  readonly primary: Send;
  readonly text: string;
  readonly mode: Mode;
  readonly previewing: boolean;
  /** Focus is in the box. */
  readonly focused: boolean;
  /** When the draft it shows was saved, for a draft restored as Lo started. */
  readonly restored: number | undefined;
  /** How sending it stands, as main says. */
  readonly sending: Sending | null;
  /** A send was asked for, and main hasn't answered. */
  readonly busy: boolean;
  /** That send waits for a file still on its way into the text: nothing has gone to main. */
  readonly uploading: boolean;
  /**
   * GitHub took the comment, or the edit, whose card doesn't show it yet: an edit's box shows it
   * meanwhile, so its text never leaves the screen.
   */
  readonly landing: boolean;
  /** Why the last send was refused. */
  readonly refusal: Refusal | undefined;
  /**
   * What its head says of where the comment goes, where that's more than its place says, as for a
   * comment on a block's file in place of its lines.
   */
  readonly where: BoxWhere | undefined;
  /**
   * What it waits for, as its head says, while it's written in over the middle view, ahead of the
   * diff showing where it goes ({@link aheadBoxes}): nothing is sent from it until it's there.
   */
  readonly ahead: string | undefined;
}

/**
 * Where a box would rather be drawn: in its view's diff, or on lines of a code block of its
 * overview, the block it was written from, as main keeps with its draft. A draft keeps that block
 * as its home wherever its comment goes, the pull request included, and opens there while the
 * tab's overview has the block; otherwise where a draft of its place opens with no home
 * ({@link opensAt}). A reply or an edit written in a block's popover has the block too, on its
 * thread's line, and opens there only while threads show beside lines.
 */
export type Home =
  { readonly kind: 'diff' } | { readonly kind: 'block'; readonly block: DraftHomeRow };

/** In the diff. */
export const IN_DIFF: Home = { kind: 'diff' };

/** The home main keeps with a box's draft: its block, or none for the diff. */
function homeRow(home: Home): DraftHomeRow | null {
  return home.kind === 'block' ? home.block : null;
}

/** The home of a draft main kept: its block, or the diff. */
function homeOf(row: DraftRow): Home {
  return row.home ? { kind: 'block', block: row.home } : IN_DIFF;
}

/** The key of the block a box's home is, as the overview draws it (`DrawnBlock.key`). */
function keyOfBlock(home: DraftHomeRow): string {
  return blockKey(home.commit, home.path, home.block.start, home.block.end);
}

/**
 * Whether a draft with `home` opens under its block in view `view`: it has one, and the tab's
 * overview has it now. `unknown` while Lo is still reading or checking the overview. A draft opens
 * in one box only: one on the pull request that doesn't open under a block is the timeline's.
 */
export function opensUnderBlock(view: string, home: DraftHomeRow | null): boolean | 'unknown' {
  return home ? blockInOverview(view, keyOfBlock(home)) : false;
}

/**
 * Where a box opens now, in one place only: on its home block, while the tab's overview has it, a
 * reply's or an edit's only beside lines, in the block's popover; otherwise where a draft of its
 * place opens with no home, the diff for lines, a file and a thread, and the timeline for the pull
 * request itself, its own box or an edit of your comment there. It `waits` while Lo can't tell yet
 * whether the overview has its block.
 */
type Opens =
  | { readonly kind: 'block'; readonly block: DraftHomeRow }
  | { readonly kind: 'diff' }
  | { readonly kind: 'timeline' }
  | { readonly kind: 'waits' };

function opensAt(box: Box): Opens {
  // Taken down open as the diff was drawn again, it's still in its box there, whatever the
  // overview did meanwhile, until the diff drawn anew has placed it or couldn't.
  if (box.kept !== undefined) return IN_DIFF;
  const { home } = box;
  if (home.kind === 'block' && (inThread(box.state.place) === undefined || besideLines())) {
    const under = opensUnderBlock(box.view, home.block);
    if (under === true) return home;
    if (under === 'unknown') return { kind: 'waits' };
  }
  return inTimeline(box.state.place) ? { kind: 'timeline' } : IN_DIFF;
}

/** The thread a box at `place` is written in, a reply's or an edit's of a comment in one. */
function inThread(place: DraftPlaceRow): string | undefined {
  if (place.kind === 'reply') return place.thread;
  return place.kind === 'edit' && place.thread !== null ? place.thread : undefined;
}

/** Whether threads show beside lines, where a code block's boxes open in its popover. */
function besideLines(): boolean {
  return threadsMode() === 'beside';
}

/**
 * Whether box `box` is the draft the box at the end of its view's timeline keeps: the one it's
 * showing, while it's open, whatever the overview does, so nothing on screen moves and focus stays;
 * otherwise a comment on the pull request itself with no home, or whose block the tab's overview
 * doesn't have now. Not one that waits while Lo can't tell: it opens in one box only. Nor one on its
 * way, which is a row of the timeline.
 */
function isPullsOwn(box: Box): boolean {
  if (box.state.place.kind !== 'conversation' || box.laid) return false;
  if (box.composer !== undefined && box.drawnIn === 'timeline') return true;
  return opensUnderBlock(box.view, homeRow(box.home)) === false;
}

/**
 * Where a box is drawn, as a key, where another box can be drawn there too: on a block's line on
 * its side, where one box goes, or under the last line of a new thread's lines in the diff, or its
 * file's header. Nothing for one drawn by its thread.
 */
function spotOf(home: Home, place: DraftPlaceRow): string | undefined {
  if (inThread(place) !== undefined) return undefined;
  if (home.kind === 'block') {
    const { side, to } = home.block.at;
    return JSON.stringify([keyOfBlock(home.block), side, to]);
  }
  if (place.kind !== 'thread') return undefined;
  const end = place.lines?.end;
  return JSON.stringify([place.commit.toLowerCase(), place.path, end?.side, end?.number]);
}

/** Where box `box`, drawn, is, as {@link spotOf} keys it. */
function spotOfBox(box: Box): string | undefined {
  return spotOf(box.drawnIn === 'block' ? box.home : IN_DIFF, box.state.place);
}

/**
 * The line box `box` is on where it's drawn, or where it opens now while it isn't, as {@link spotOf}
 * keys it: nothing for one in the timeline.
 */
function lineOf(box: Box): string | undefined {
  if (box.composer) return spotOfBox(box);
  const opens = opensAt(box);
  return opens.kind === 'block' || opens.kind === 'diff'
    ? spotOf(opens, box.state.place)
    : undefined;
}

/** Whether box `box` is on the line where one at `place`, written at `home`, is drawn. */
function onLineOf(box: Box, home: Home, place: DraftPlaceRow): boolean {
  const spot = spotOf(home, place);
  return spot !== undefined && lineOf(box) === spot;
}

/** Whether there's no text in box `box`. */
function isBlank({ state: { text } }: Box): boolean {
  return text.trim() === '';
}

/** Whether there's anything of the reader's in box `box`: more than the text it started from. */
function hasWords(box: Box): boolean {
  return !isBlank(box) && !sameCommentText(box.state.text, box.base);
}

/**
 * Which of `boxes` is the draft the reader means, where there may be several: the one they're typing
 * in, or just asked for, whatever has come since; otherwise the one that's `here`, on the very line
 * they asked on, an open one first; otherwise the newest. Never one whose comment is on its way.
 */
function draftAmong(
  boxes: Iterable<Box>,
  here: (box: Box) => boolean = () => false,
): Box | undefined {
  const drafts = [...boxes]
    .filter((each) => !going(each))
    .toSorted((a, b) => Number(hasWords(b)) - Number(hasWords(a)) || b.writtenAt - a.writtenAt);
  const there = drafts.filter(here);
  return (
    drafts.find((each) => each.focusOnOpen) ??
    drafts.find((each) => each.composer && each.state.focused) ??
    there.find((each) => each.composer) ??
    there[0] ??
    drafts[0]
  );
}

/**
 * The draft that `c` opens in view `view` where its comment would be at `place`, written at `home`:
 * of those at that place, wherever they were written, and the one on that line, whose comment may be
 * elsewhere ({@link draftAmong}). One closed there on other lines, as on a range that ends there,
 * counts for `c` on that `line` alone, while none is on just that line: lines selected are a
 * comment's own. Not `but`.
 */
function draftAt(
  view: string,
  home: Home,
  place: DraftPlaceRow,
  line = false,
  but?: Box,
): Box | undefined {
  const own = [...boxesOf(view).values()].filter((each) => each !== but && !going(each));
  const same = (box: Box) => samePlace(box.state.place, place);
  const written = (box: Box) => onLineOf(box, home, place) && hasWords(box);
  const others = line && !own.some((each) => written(each) && same(each));
  const here = (box: Box) =>
    box.composer ? onLineOf(box, home, place) : written(box) && (others || same(box));
  return draftAmong(
    own.filter((each) => same(each) || here(each)),
    here,
  );
}

/** What a box's head says of where a draft written on a block goes, as main kept it. */
function whereOf(view: string, home: DraftHomeRow, place: DraftPlaceRow): BoxWhere | undefined {
  return blockWhere(home.why, place, {
    written: revisionName(view, home.commit),
    now: revisionName(view, home.head),
  });
}

/** Whether a box's comment is being sent, may be on GitHub, or is: its text is held as it is. */
export function sendingNow(state: BoxState): boolean {
  const { busy, sending, landing } = state;
  return (
    busy || landing || sending === 'waiting' || sending === 'sending' || sending === 'checking'
  );
}

/**
 * Whether `box`'s comment was sent, and isn't back: from the press until it's in the threads, or
 * the box has its text again. What's written next at its place is a comment of its own.
 */
function going(box: Box): boolean {
  return sendingNow(box.state) || handing.has(box);
}

/**
 * Whether `box` may take focus for what it says: focus is in it already, or nowhere. A reader who
 * left it for the code, or for anything else, keeps their place there, and what they see.
 */
function mayFocus(box: Box): boolean {
  const active = document.activeElement;
  return box.state.focused || active === null || active === document.body;
}

/**
 * Whether focus is still where box `box`'s send left it, with nothing done since: its text coming
 * back takes it again.
 */
function stillThere({ handed }: Box): boolean {
  return (
    handed !== undefined && handed.inputs === inputsSoFar() && handed.to === document.activeElement
  );
}

/**
 * Whether the reader sees box `box` now, or will as the diff that took it down is drawn again: the
 * box, or, for one of the timeline's, the timeline, whose rows say how its comment stands.
 */
function inSight(box: Box): boolean {
  const { view, composer } = box;
  if (isGone(box) || activeTab()?.id !== view) return false;
  if (inTimeline(box.state.place) && box.drawnIn !== 'block') {
    if (!insteadShown(view)) return false;
    if (box.state.place.kind !== 'conversation') return true;
    // Another may be written in the timeline's own box since.
    return timelineBoxes.get(view).own === box && (composer?.onScreen ?? box.cameInSight);
  }
  return composer ? composer.onScreen : box.kept !== undefined && diffOnScreen(view);
}

/**
 * Says what changed in how a box's comment stands, to a screen reader, and shows it: that it's on
 * its way, or being looked for; and, once the box is written in again with a note on it, the note.
 * Focus comes back to the box with it, where what the note offers is one key away, only from where
 * the send left it, with nothing done since. A box out of the reader's sight says it in a toast. The
 * box of a comment that a review pressed since was to go with says nothing: that says why it didn't.
 */
function told(box: Box, was: BoxState): void {
  const now = box.state;
  const edit = now.place.kind === 'edit';
  const heldNow = sendingNow(now);
  const heldBefore = sendingNow(was);
  if (heldNow) {
    if (now.landing) return;
    if (!heldBefore) askedAgain(box.view, drawnBy(box));
    const label = sentLabel(now, edit);
    if (heldBefore && label === sentLabel(was, edit)) return;
    const after = waitsSince(posting.get(box.view)) !== undefined;
    tell(sentLabel(now, edit, after && !heldBefore));
    return;
  }
  const notes = notesOf(now);
  const first = notes[0];
  if (first === undefined) return;
  const before = notesOf(was)[0];
  // Asked for and let go before main had it, too, as when Lo went offline just then.
  const asked = heldBefore || handing.has(box);
  if (!asked && before?.title === first.title && before?.text === first.text) return;
  // The review it was to go with says it, as it didn't go for it.
  const edited = edit ? drawnBy(box) : undefined;
  if (heldBefore && goesUnsaid(box.view, { send: box.send, comment: edited })) return;
  // Where the reader doesn't see it, a toast says it, to a screen reader too.
  if (asked && !inSight(box)) {
    toastAway(box, first);
    return;
  }
  tell([first.title, first.text].filter((each) => each !== undefined && each !== '').join('. '));
  if (box.state.focused || !(stillThere(box) || mayFocus(box))) return;
  box.composer?.focus();
}

/**
 * What's said to a screen reader once GitHub took a box's comment: its card shows the rest. A
 * comment on the pull request itself joins no review, however it was sent.
 */
function sentWords(place: DraftPlaceRow, how: Send): string {
  if (place.kind === 'edit') return 'Saved edit';
  const what = place.kind === 'reply' ? 'reply' : 'comment';
  return how === 'now' || place.kind === 'conversation'
    ? `Sent ${what}`
    : `Added ${what} to review`;
}

/** A comment box of a view's diff. */
export class Box {
  readonly view: string;
  /** Its place's key among its view's boxes, which changes as a new comment's lines do. */
  key: string;
  /** Its id, which ties its foot's buttons to the notes that say why they're off. */
  readonly id: string;
  /** The box the diff draws, while it does. */
  composer: Composer | undefined;
  /** Whether it shows once its view's diff draws its line: it's open, or comes back open. */
  open = false;
  /** Whether it takes focus once it opens. */
  focusOnOpen = false;
  /**
   * How many inputs the reader had made as they asked for it on a code block, or in a diff or a
   * timeline, not drawn yet: it opens there, or takes focus, as that's drawn only if they've made
   * none since.
   */
  askedAt: number | undefined;
  /**
   * The text it started from, which nobody has written there: for an edit, the comment's as GitHub
   * had it then; for a suggestion, the block with its lines, until it's pressed to go
   * ({@link takeAsWritten}). Its text while it's still that is no draft, whatever GitHub, or a push,
   * has made of the comment or the lines since.
   */
  base = '';
  /**
   * Whether a press now is too soon for it, where it came back open by itself as the window did, as
   * after a crash.
   */
  tooSoon: (() => boolean) | undefined;
  /** How the last send was asked for, for one sent again once it's known not to have gone. */
  lastHow: Send;
  /** Whether main marked its draft sent, as after GitHub's answer to it was lost. */
  sentMark = false;
  /**
   * Where focus went from it as its comment was last sent, and how much the reader had done then:
   * nothing where it had none.
   */
  handed: { readonly to: Element | null; readonly inputs: number } | undefined;
  /**
   * How much the reader had done as focus left it for none of the tab's views, as for a banner's
   * button: where that has the diff drawn again, the box has focus again in it.
   */
  #blurredAt: number | undefined;
  /**
   * What GitHub may still have shown of the comment its edit is of as it was last pressed, to tell
   * the edit by as it comes: what it last said, and the reader's edits of it before this one.
   */
  over: readonly string[] = [];
  /** How many times it's been sent here: which send its comment on its way is. */
  sends = 0;
  /** What names its last send, for the comment GitHub makes of it: here, and to main. */
  send: string | undefined;
  /** When its comment was last sent, by this computer's clock. */
  wentAt = 0;
  /** What makes the tree of its text ahead of its send. */
  readonly tree = new TreeAhead();
  /** Whether its comment goes in the reader's pending review: as it was pressed, or as GitHub said. */
  joins = false;
  /**
   * Whether its comment, or its edit, was pressed to go, and GitHub isn't known to have it: whatever's
   * typed in it since, and before this window was there, as main keeps it.
   */
  pressed = false;
  /**
   * What main has yet to hear of that: what it was pressed to go in, or, once it's taken back, nothing
   * (`null`). The rest is main's to say, which alone hears what GitHub has: a save of what's typed says
   * nothing of it.
   */
  untold: GoesIn | null | undefined;
  /**
   * What it went in, where nobody could tell whether it was sent as it was discarded, and it's back:
   * until main has heard, which looks for it again, and says how that stands from then on.
   */
  lost: GoesIn | undefined;
  /**
   * Its comment is drawn as the comment it is, and the box is closed: from the press, until it's
   * known not to have gone ({@link follow}).
   */
  laid = false;
  /** What a toast says of where its comment, on its way, goes, where it won't show under its block. */
  went: { readonly title: string; readonly body: string } | undefined;
  /**
   * Whether the box at its timeline's end that its comment came back to, as it didn't go, was on
   * screen: until it's drawn there itself.
   */
  cameInSight = false;
  /** Whether it's on lines and drawn under its file's header, as in a file closed as viewed. */
  onHeader = false;
  /** When its comment on its way was sent, by GitHub's clock, as main says once it knows. */
  sentAt: number | undefined;
  /** GitHub's copy of its comment on the pull request itself, by its node ID, as its answer said. */
  copy: string | undefined;
  /** When GitHub answered its edit, by GitHub's clock, as its answer said. */
  editedAt: number | undefined;
  /**
   * What its view's timeline on screen held as its comment on the pull request itself was last
   * sent, while it had one, to tell GitHub's copy by.
   */
  sentBefore: SentBefore | undefined;
  /** Where it would rather be drawn. */
  home: Home = IN_DIFF;
  /**
   * What numbers its lines on the diff's old side: what it was drawn from as the reader chose them,
   * or what main last said of its draft. The diff may start elsewhere since.
   */
  numbered: Numbered | undefined;
  /** Where its composer is drawn, while it has one. */
  drawnIn: 'diff' | 'block' | 'timeline' | 'ahead' | undefined;
  /** The code block its composer is drawn in, while it's in one: of blocks drawn the same, its own. */
  drawnBlock: WritingBlock | undefined;
  /**
   * The box as it was as the diff, drawn again, took it down open: it opens in the diff drawn anew
   * as it was, whatever the overview did meanwhile, until that diff has placed it or couldn't
   * ({@link placeKept}).
   */
  kept: Kept | undefined;
  /**
   * Whether it was open as its tab went, and the tab is back where the reader was, or as its lines or
   * its code block went: it opens by itself, unfocused, once its line is drawn. A draft that wasn't is
   * its mark there.
   */
  wasOpen = false;
  /**
   * Whether it's a draft the diff on screen has no place for, as that was last drawn, or that went from
   * the diff while none is drawn: the status bar counts it.
   */
  away = false;
  /**
   * Where it was, once main has moved its draft to a newer push that isn't on screen yet: the diff that
   * is has it there.
   */
  before: ThreadPlaceRow | undefined;
  /** The pull request its tab showed, once that tab has closed with a draft in the box. */
  closedOn: PostPull | undefined;
  /** When its text was last written, here or as main kept it. */
  writtenAt = 0;
  /** Whether main has its text as last saved, once main says. */
  saved: Promise<Saved> = Promise.resolve('saved');
  /** Its editor is taking main's text, not the reader's typing, which isn't saved again. */
  taking = false;
  /**
   * What takes focus once the box goes while it had it, where the view it's drawn in doesn't take
   * it back itself, as the timeline's list does.
   */
  left: (() => void) | undefined;
  #login: string | undefined;
  #state: BoxState;
  #save: ReturnType<typeof setTimeout> | undefined;
  /** When it was first typed in since it was last saved, by `performance.now()`. */
  #typedAt: number | undefined;
  /** Counts the saves of its text asked of main: only the last one says whether main has it. */
  #asked = 0;
  /** Which of them main last said that of. */
  #answered = 0;
  /** Whether main refused the last save of its text. */
  #refused = false;
  readonly #listeners = new Set<() => void>();

  constructor(view: string, place: DraftPlaceRow, primary: Send, text: string) {
    this.view = view;
    this.key = placeKey(place);
    this.#login = loginOf(view);
    this.id = `lo-box-${++made}`;
    this.lastHow = primary;
    this.#state = {
      place,
      primary,
      text,
      mode: 'insert',
      previewing: false,
      focused: false,
      restored: undefined,
      sending: null,
      busy: false,
      uploading: false,
      landing: false,
      refusal: undefined,
      where: undefined,
      ahead: undefined,
    };
  }

  get state(): BoxState {
    return this.#state;
  }

  /**
   * The account it's written as, never another once it has one: who its view acted as when it was
   * made, or, made while the view acted as no one yet, as it first acts as one.
   */
  get login(): string | undefined {
    this.#login ??= loginOf(this.view);
    return this.#login;
  }

  set(change: Partial<BoxState>): void {
    const was = this.#state;
    this.#state = { ...was, ...change };
    if (change.focused === true) {
      been.delete(this);
      been.add(this);
    }
    noteSoon();
    follow(this);
    // Frozen as it's sent, it's written in again where it doesn't go.
    if (!drawing.has(this) && !sendingNow(this.#state)) this.composer?.freeze(false);
    this.#notePull();
    for (const listener of this.#listeners) listener();
    told(this, was);
    boxesChanged(this.view);
    missedChanged(this.view);
  }

  /**
   * That its comment, or its edit, was pressed and didn't go, or whether nobody can say it did
   * (`unsure`): nothing while it's on its way.
   */
  get notSent(): { readonly unsure: boolean } | undefined {
    if (!this.pressed || drawing.has(this) || sendingNow(this.#state)) return undefined;
    return { unsure: this.#state.sending === 'unknown' };
  }

  /** Focus left it for `to`, if for anything. */
  blurred(to: EventTarget | null): void {
    const elsewhere = to instanceof Element && to.closest('[data-lo-middle-view]') !== null;
    this.#blurredAt = elsewhere ? undefined : inputsSoFar();
    this.set({ focused: false });
  }

  /** Whether it has focus, or the reader's last press took it, and to none of the tab's views. */
  get hadFocus(): boolean {
    return this.#state.focused || this.#blurredAt === inputsSoFar();
  }

  /**
   * Says how its comment stands, where it's on the pull request itself, or an edit of one there:
   * the timeline's to show from the moment it's sent until the timeline has GitHub's copy.
   */
  #notePull(): void {
    const { place, text, landing, sending, uploading } = this.#state;
    noteOnPull({
      key: this.id,
      view: this.view,
      place,
      text,
      held: sendingNow(this.#state),
      uploading,
      landing,
      sending,
      send: this.sends,
      wentAt: this.wentAt,
      sentAt: this.sentAt,
      before: this.sentBefore,
      over: this.over,
      copy: this.copy,
      editedAt: this.editedAt,
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Saves its text in a moment, once typing stops, or while it goes on, as often as it may wait. */
  saveSoon(): void {
    const now = performance.now();
    this.writtenAt = Date.now();
    this.#typedAt ??= now;
    clearTimeout(this.#save);
    this.#save = setTimeout(() => this.saveNow(), savesIn(this.#typedAt, now));
  }

  /** Saves its text now, if it's waiting to be saved, or main refused to save it. */
  saveNow(): void {
    if (!this.saving) return;
    clearTimeout(this.#save);
    this.#save = undefined;
    this.#typedAt = undefined;
    save(this, this.state.place, this.state.text, homeRow(this.home));
  }

  /** Whether its text is waiting to be saved, or main refused to save it. */
  get saving(): boolean {
    return this.#save !== undefined || this.#refused;
  }

  /** Whether main may not have its text as it is: it's {@link saving}, or main has yet to say. */
  get unsaved(): boolean {
    return this.saving || this.#answered !== this.#asked;
  }

  /**
   * Its text is asked of main to be saved: what's returned takes whether main did, and says whether
   * that's still so, with nothing saved or forgotten since.
   */
  asksSave(): (saved: boolean) => boolean {
    this.#asked += 1;
    const asked = this.#asked;
    return (saved) => {
      if (asked !== this.#asked) return false;
      this.#answered = asked;
      this.#refused = !saved;
      return true;
    };
  }

  /**
   * Puts `text` in as its text while it isn't drawn, as when an upload's placeholder becomes its
   * Markdown, and saves it once typing would have stopped: at once, where its tab has closed.
   */
  rewrite(text: string): Promise<Saved> | undefined {
    this.set({ text, restored: undefined });
    this.saveSoon();
    if (!isGone(this)) return undefined;
    this.saveNow();
    return this.saved;
  }

  /** Says in a toast what it can't once it's gone: a file didn't attach. */
  missed(title: string, why: string, details: string | undefined): void {
    const { closedOn } = this;
    const action = { label: OPEN_DRAFT, onClick: () => showDraft(this) };
    if (closedOn) notify(`${title} on #${closedOn.number}`, why, { action, details });
    else notify(title, why, { details });
  }

  /** Forgets the text waiting to be saved, as when its draft is discarded or sent. */
  dropSave(): void {
    clearTimeout(this.#save);
    this.#save = undefined;
    this.#typedAt = undefined;
    this.#asked += 1;
    this.#answered = this.#asked;
    this.#refused = false;
  }
}

let made = 0;

/** Each view's boxes, by their places' keys. */
const views = new Map<string, Map<string, Box>>();

/** The pull request each view shows, as its diff was drawn. */
const pulls = new Map<string, PostPull>();

/**
 * What main was asked of the comments a file takes, for view `view`: once it's said, its answer,
 * and when, by `performance.now()`.
 */
interface Asked {
  readonly view: string;
  readonly asked: Promise<Commentable>;
  answer?: Commentable;
  when?: number;
}

/** What main said of the comments each file takes, by view, what numbers its lines, and path. */
const commentables = new Map<string, Asked>();

/** How long a drag from the `+` waits to ask main again while it can't tell, in milliseconds. */
const ASK_AGAIN_MS = 1000;

/**
 * Each view's places whose drafts were dropped here, until main says so: drafts it sent before it
 * heard don't bring their boxes back.
 */
const dropped = new Map<string, Set<string>>();

/**
 * What main's drafts say of each view's comments sent from here, by place, against main's answers:
 * main says in its drafts that a comment is on its way, then that it isn't, before it answers, but
 * they can come after the answer, and those change nothing at its place.
 */
const answers = new Map<string, Answers>();

/** What main's drafts say of view `view`'s comments sent from here. */
function answersOf(view: string): Answers {
  let own = answers.get(view);
  if (!own) {
    own = new Answers();
    answers.set(view, own);
  }
  return own;
}

/** Whether main's draft row `row` shows a comment on its way: sent, or about to be. */
function onItsWay(row: DraftRow): boolean {
  const { sending } = row;
  return row.sent !== null || sending === 'waiting' || sending === 'sending';
}

/**
 * The views whose drafts the window has heard of since it was loaded, as the account they act as,
 * with how many drafts had moved by then, which each send says.
 */
const heard = new Map<string, number>();

/** The drafts main sent for each view of the account it was switched to, before the switch came. */
const early = new Map<string, DraftsView>();

function boxesOf(view: string): Map<string, Box> {
  let own = views.get(view);
  if (!own) {
    own = new Map();
    views.set(view, own);
  }
  return own;
}

/**
 * Has main keep `text` as `box`'s draft at `place`, of the account it's written as, with whether its
 * comment waits for a file to upload, and what main has yet to hear of how it was pressed.
 */
function save(box: Box, place: DraftPlaceRow, text: string, home: DraftHomeRow | null): void {
  const { view, login } = box;
  if (login === undefined) return;
  // What leaves a place its box moved from says nothing of its text.
  const settle = placeKey(place) === box.key ? box.asksSave() : undefined;
  // What main couldn't save of it before is older: it never goes over this.
  const again = settle && isGone(box) ? forgetUnsaved(box, login) : undefined;
  const waits = settle && box.pressed && box.state.uploading ? goesOf(box) : undefined;
  const pressed = settle && box.untold;
  const lost = settle && box.lost;
  const on = numbersOf(place, box.numbered);
  const moves = heard.get(view);
  const base = baseOf(box, text);
  const saved = main()
    .draft({ id: view, as: login, place, text, home, on, waits, pressed, lost, moves, base })
    .then(
      (): Saved => {
        if (settle?.(true) === true) {
          if (box.untold === pressed) box.untold = undefined;
          box.lost = undefined;
        }
        if (again !== undefined) savedAfterAll(again);
        return 'saved';
      },
      (error: unknown): Saved => {
        console.error("Lo couldn't save a comment's draft:", error);
        const kept = settle?.(false) === true && isGone(box);
        if (refused(error)) return { refused: error.message };
        if (kept) keepUnsaved(box, login);
        return 'failed';
      },
    );
  if (settle) box.saved = saved;
}

/**
 * The text main is told that `text`, `box`'s, started from, to keep nothing of it where it's still
 * that as Lo starts again.
 */
function baseOf({ base }: Box, text: string): string | undefined {
  return base === '' || text.trim() === '' ? undefined : base;
}

/** What main is told numbers the lines of a comment at `place`: only those on the old side. */
function numbersOf(place: DraftPlaceRow, numbered: Numbered | undefined): Numbered | undefined {
  return onOldSide(place) ? numbered : undefined;
}

/** The boxes a switch of their view's account closed. */
const switchedAway = new WeakSet<Box>();

/**
 * Whether main refused to save a draft for good, rather than failed to: what's there was written in
 * another view since, or its account has been removed.
 */
function refused(error: unknown): error is IpcError {
  return error instanceof IpcError && error.code === 'refused';
}

/** Whether box `box` closed with its tab, or as its view's account was switched. */
function isGone(box: Box): boolean {
  return box.closedOn !== undefined || switchedAway.has(box);
}

/** The text of a box its tab or a switch of account closed, which main refused to save. */
interface Unsaved extends Discarded {
  /** The account that wrote it. */
  readonly login: string;
}

/**
 * What main refused to save of boxes as they closed, by their pull request ({@link pullKey}), then by
 * who wrote it and its place.
 */
const unsaved = new Map<string, Map<string, Unsaved>>();

/** How long after main refused to save what a box left it's asked again, in milliseconds. */
export const SAVE_AGAIN = 5_000;

let savingAgain: ReturnType<typeof setTimeout> | undefined;

/** What {@link unsaved} has a pull request's text written at `place` as `login` by. */
function unsavedKey(login: string, place: DraftPlaceRow): string {
  return `${login.toLowerCase()} ${placeKey(place)}`;
}

/**
 * Forgets what main couldn't save of `box`, closed since, as a newer text of it is saved. Its pull
 * request, by {@link pullKey}, where there was any.
 */
function forgetUnsaved(box: Box, login: string): string | undefined {
  const pull = box.closedOn ?? pullNamed(box.view);
  if (!pull) return undefined;
  const key = pullKey(pull);
  return unsaved.get(key)?.delete(unsavedKey(login, box.state.place)) === true ? key : undefined;
}

/** Main saved a draft of the pull request `key` names that it couldn't before. */
function savedAfterAll(key: string): void {
  if ((unsaved.get(key)?.size ?? 0) === 0) withdrawSaved(key);
}

/** Keeps the text of `box`, closed with its tab, or as its view's account was switched, as `login`'s. */
function keepUnsaved(box: Box, login: string): void {
  const pull = box.closedOn ?? pullNamed(box.view);
  // Nothing typed is left of it.
  if (!hasWords(box) || !pull) return;
  const own = unsaved.get(pullKey(pull)) ?? new Map<string, Unsaved>();
  unsaved.set(pullKey(pull), own);
  own.set(unsavedKey(login, box.state.place), { ...asItIs(box), untold: box.untold, login });
  // Switched back, or open again, already.
  for (const open of views.keys()) {
    if (!takeUnsaved(open)) continue;
    reopen(open);
    replyingChanged(open);
  }
  saveAgainSoon();
}

/**
 * Puts what main refused to save on view `view`'s pull request, of the account it acts as, back in
 * its boxes, as it opens or is switched back to that account. Says whether there was any.
 */
function takeUnsaved(view: string): boolean {
  const me = loginOf(view);
  const pull = pullNamed(view);
  const own = pull && unsaved.get(pullKey(pull));
  let any = false;
  for (const [key, each] of own ?? []) {
    if (me === undefined || !sameLogin(each.login, me)) continue;
    own?.delete(key);
    putBack({ ...each, view });
    any = true;
  }
  // What said it couldn't be saved is no longer so.
  if (any && pull) savedAfterAll(pullKey(pull));
  return any;
}

/** Asks main in a while to save what it refused to of boxes that closed, if there's any. */
function saveAgainSoon(): void {
  clearTimeout(savingAgain);
  const any = [...unsaved.values()].some(({ size }) => size > 0);
  savingAgain = any ? setTimeout(saveUnsaved, SAVE_AGAIN) : undefined;
}

/** Asks main again to save what it refused to of boxes that closed: what it takes is done with. */
function saveUnsaved(): void {
  for (const [pull, own] of unsaved) {
    for (const [key, each] of own) {
      const { view, login, place, text, base, untold: pressed, lost } = each;
      const on = numbersOf(place, each.numbered);
      const home = homeRow(each.home);
      main()
        .draft({ id: view, as: login, place, text, home, on, pressed, lost, base })
        .then(
          () => {
            if (own.get(key) === each) own.delete(key);
            savedAfterAll(pull);
          },
          // Said as it was first refused: it's asked again, unless it never could be.
          (error: unknown) => {
            if (refused(error) && own.get(key) === each) own.delete(key);
          },
        );
    }
  }
  saveAgainSoon();
}

/** The box named `id`, its frame's name for it, in any view. */
export function boxNamed(id: string): Box | undefined {
  for (const own of views.values()) {
    for (const box of own.values()) if (box.id === id) return box;
  }
  return undefined;
}

/** Notes the pull request `tab` shows, as its diff is drawn. */
export function knowPull(tab: PullTab): void {
  pulls.set(tab.id, { owner: tab.owner, repo: tab.repo, number: tab.number });
}

/** The pull request view `view` shows, once its diff has been drawn. */
export function pullIn(view: string): PostPull | undefined {
  return pulls.get(view);
}

/** The pull request drafts in view `view` are of, as its tab names it, or as it was last drawn. */
function pullNamed(view: string): PostPull | undefined {
  // A run of a stack's layers takes none.
  return runOf(view) ? undefined : (namedIn(view) ?? pulls.get(view));
}

/** Why view `view` can't take a comment now, or `true`. */
export function canWrite(view: string): true | string {
  const pull = pullOf(view);
  if (pull?.acting?.kind !== 'account') return SIGN_IN;
  if (runOf(view)) return IN_A_LAYER;
  return true;
}

/** The login view `view` writes as, if it writes as anyone. */
export function loginOf(view: string): string | undefined {
  const acting = pullOf(view)?.acting;
  return acting?.kind === 'account' ? acting.login : undefined;
}

/**
 * Why nothing sends for view `view` while GitHub gives it no answer, or it isn't read yet as the
 * account its repo was switched to, as {@link sendsOff} says it.
 */
export function offline(view: string): string | undefined {
  return sendsOff(pullOf(view));
}

/** The screen a view's diff shows, as its threads are placed on it, for a file of it. */
function screenFor(view: string, diff: WritingDiff, since: boolean) {
  const drawn = diff.drawn();
  return screenIn(view, drawn, since);
}

/**
 * The screen `drawn` shows in view `view`, for a file of it, from a revision of its own if `since`.
 */
function screenIn(view: string, drawn: DrawnDiff, since: boolean) {
  const screen = screenOf(drawn, comparedBy(view, drawn));
  return since ? { ...screen, left: { kind: 'replayed' as const, head: drawn.at } } : screen;
}

/** What numbers the lines of a diff, as it's drawn. */
function numberingOf({ at, comparison, compareFrom, start }: DrawnDiff): Numbering {
  return { commit: at, comparison, compareFrom, start };
}

/**
 * What numbers the lines of code block `block` at `head`, the head on screen, where they are there:
 * its older side's only where that's the commit it shows, as they're mapped to no other.
 */
function numberingOn(block: DrawnBlock, head: string): Numbering {
  const start = block.commit.toLowerCase() === head.toLowerCase() ? block.start : null;
  return { commit: head, comparison: null, compareFrom: block.from, start };
}

/** What numbers the lines of view `view`'s whole pull request at `head` now, as its local copy says. */
function numberingNow(view: string, head: string): Numbering {
  const local = localCopyOf(view);
  const now = local?.kind === 'ready' && local.head === head ? local : undefined;
  return {
    commit: head,
    comparison: null,
    compareFrom: now?.from?.commit ?? null,
    start: now?.mergeBase ?? null,
  };
}

/** What numbers the lines at `place`, chosen in `diff` or on code block `block`, as it's drawn. */
function numberingAt(
  place: DraftPlaceRow,
  diff: WritingDiff | undefined,
  block: WritingBlock | undefined,
): Numbering | undefined {
  if (diff) return numberingOf(diff.drawn());
  return block && place.kind === 'thread' ? numberingOn(block.block, place.commit) : undefined;
}

/** Whether lines numbered as `was` says have the same numbers as `now` says. */
function sameNumbers(was: Numbering, now: Numbering): boolean {
  return (
    now.commit === was.commit &&
    now.comparison === was.comparison &&
    now.compareFrom === was.compareFrom &&
    now.start === was.start
  );
}

/** Whether view `view`'s diff is on screen, its lines still numbered as `was` says. */
function numbersAs(view: string, was: Numbering): boolean {
  const diff = writingDiff(view);
  return diff !== undefined && sameNumbers(was, numberingOf(diff.drawn()));
}

/** What's kept of the comments a file of view `view` takes, its lines numbered as `on` says, by. */
function askedKey(view: string, on: Numbering, path: string, previous: string | null): string {
  const { commit, comparison, compareFrom, start } = on;
  return JSON.stringify([view, commit, comparison, compareFrom, start, path, previous]);
}

/**
 * Which comments GitHub takes on a file whose lines are numbered as `on` says, as main says, asked
 * once a view: asked again while main can't tell.
 */
function commentableOf(
  view: string,
  on: Numbering,
  path: string,
  previous: string | null,
): Promise<Commentable> {
  const key = askedKey(view, on, path, previous);
  const known = commentables.get(key);
  if (known && known.answer?.kind !== 'unknown') return known.asked;
  const entry: Asked = {
    view,
    asked: main()
      .commentable({ id: view, on, path, previous })
      .catch((error: unknown): Commentable => {
        console.error("Lo couldn't read which lines take a comment:", error);
        return { kind: 'unknown' };
      })
      .then((answer) => {
        entry.answer = answer;
        entry.when = performance.now();
        return answer;
      }),
  };
  commentables.set(key, entry);
  return entry.asked;
}

/**
 * What main last said of which comments a file takes, its lines numbered as `on` says, once it has,
 * asked as `commentableOf` asks; while it can't tell, as before its copy of the pull request is in,
 * nothing, and asked again a second after it last said so.
 */
function commentableNow(
  view: string,
  on: Numbering,
  path: string,
  previous: string | null,
): Commentable | undefined {
  const known = commentables.get(askedKey(view, on, path, previous));
  const answer = known?.answer;
  if (answer && answer.kind !== 'unknown') return answer;
  if (!known || (answer && performance.now() - (known.when ?? 0) >= ASK_AGAIN_MS)) {
    void commentableOf(view, on, path, previous);
  }
  return undefined;
}

/**
 * What's known now of which comments `file` of view `view`'s diff takes, at `path`. While the diff is
 * GitHub's files, that's what the patch it's drawn from says: nothing says where they start, so
 * another read of them could number their removed lines otherwise. After that it's what main last
 * said, as `commentableNow` has it.
 */
function takenNow(
  view: string,
  diff: WritingDiff,
  file: DrawnDiff['files'][number],
  path: string,
): Commentable | undefined {
  const numbering = numberingOf(diff.drawn());
  if (numbering.comparison !== null || numbering.start !== null) {
    return commentableNow(view, numbering, path, previousOf(file));
  }
  const hunks = diff.hunks(file.id);
  return hunks && { kind: 'diff', hunks: [...hunks] };
}

/**
 * What to ask main by of which comments the file of code block `block`'s lines takes at `head`, the
 * lines `onHead` there. Those on the newer side have their numbers wherever the head's changes
 * start, so that's as it is now. Those on the older have the block's own: nothing once the changes
 * start elsewhere than it was read from, as main can't say of them any more.
 */
function askedOn(
  view: string,
  block: DrawnBlock,
  head: string,
  onHead: CommentOnHead,
): Numbering | undefined {
  const now = numberingNow(view, head);
  if (onHead.kind !== 'lines' || onHead.side === 'new') return now;
  return sameNumbers(numberingOn(block, head), now) ? now : undefined;
}

/**
 * What's known now of which comments the file of code block `block`'s lines takes at `head`, the
 * lines `onHead` there, as `commentableNow` has it. Where main can't say of lines the block was read
 * with, they take one: its draft goes to its lines as they're numbered now.
 */
function takenOnBlock(
  view: string,
  block: DrawnBlock,
  head: string,
  onHead: CommentOnHead,
): Commentable | undefined {
  const on = askedOn(view, block, head, onHead);
  if (!on) return takesThese(onHead);
  return commentableNow(view, on, onHead.path, previousOnHead(view, onHead));
}

/** {@link takenOnBlock}, once it's known, by where the head's changes start by then. */
async function takenOnBlockLater(
  view: string,
  block: DrawnBlock,
  head: string,
  onHead: CommentOnHead,
): Promise<Commentable> {
  for (;;) {
    const on = askedOn(view, block, head, onHead);
    if (!on) return takesThese(onHead);
    const said = await commentableOf(view, on, onHead.path, previousOnHead(view, onHead));
    const now = askedOn(view, block, head, onHead);
    if (now && sameNumbers(on, now)) return said;
  }
}

/** A file none of whose lines take a comment. */
const NO_LINES_TAKEN: CommentLines = { on: () => undefined };

/**
 * Which lines of file `id` in view `view`'s diff take a comment, as main says, for a drag from the
 * `+`: nothing until main has said, or while it can't tell, which it's asked. What a comment on
 * lines goes on is in the words its box's head says, as `comment` places it.
 */
export function linesTaken(view: string, id: string): CommentLines | undefined {
  const diff = writingDiff(view);
  if (!diff) return undefined;
  const drawn = diff.drawn();
  const file = drawn.files.find((each) => each.id === id);
  const path = file && githubPath(file);
  if (!file || path === undefined) return NO_LINES_TAKEN;
  const answer = takenNow(view, diff, file, path);
  if (!answer) return undefined;
  const takes = commentableOn(screenFor(view, diff, file.since), answer);
  return {
    on(span) {
      const on = linesAt(takes, span);
      return on && whereText(placeOf(drawn.at, path, on));
    },
  };
}

/**
 * How box `box` sends as `key` asks: `⌘⏎` as its filled button does, adding to the review while your
 * pending review takes every comment, and `⌥⏎` the other way.
 */
function sends(box: Box, key: SendKey): Send {
  const filled = joinsPending(box.view) ? 'review' : box.state.primary;
  if (key === 'main') return filled;
  return filled === 'review' ? 'now' : 'review';
}

/** Whether view `view` has a pending review, which GitHub adds every comment sent to. */
function joinsPending(view: string): boolean {
  return held.get(view).review?.review.kind === 'pending';
}

/**
 * Has the tree of `box`'s text made ahead of its send, as the box opens or, `typed`, once typing
 * pauses: what's sent is then drawn formatted from the press.
 */
function treeAhead(box: Box, typed: boolean): void {
  const pull = pullIn(box.view);
  if (!pull) return;
  if (typed) box.tree.typed(box.state.text, pull);
  else box.tree.opened(box.state.text, pull);
}

/** The events of a box the diff draws. */
function eventsOf(box: Box): ComposerEvents {
  return {
    change(text) {
      if (box.taking) {
        box.set({ text });
        return;
      }
      box.set({ text, restored: undefined });
      box.saveSoon();
      treeAhead(box, true);
    },
    submit(key) {
      pressedSend(box, sends(box, key));
    },
    close(keep) {
      shut(box);
      if (keep && hasWords(box)) box.saveNow();
      else keepNothing(box);
      replyingChanged(box.view);
    },
    mode(mode) {
      box.set({ mode });
    },
    preview(on) {
      box.set({ previewing: on });
    },
    // Nothing is attached while its text is held, as while it's sent.
    attach() {
      if (!sendingNow(box.state)) pickFiles(box);
    },
    files(files) {
      if (!sendingNow(box.state)) attachFiles(box, files);
    },
    dragging(count) {
      draggingOver(box, count);
    },
    lines(at) {
      dragLines(box, at);
    },
  };
}

/** Shuts box `box`: it's kept nowhere, and takes no focus the next time it opens by itself. */
function shut(box: Box): void {
  box.composer = undefined;
  box.open = false;
  box.kept = undefined;
  box.focusOnOpen = false;
}

/**
 * Nothing of box `box` is kept as it closes: it goes with its draft, unless main is still settling what
 * it sent, and nothing still uploading goes into it. An edit's keeps its draft even with no text, so
 * it goes as discarded.
 */
function keepNothing(box: Box): void {
  box.dropSave();
  endUploads(box);
  if (box.sentMark || box.state.busy) return;
  boxesOf(box.view).delete(box.key);
  holdDropped(box);
  if (box.state.place.kind === 'edit') discard(box);
  else save(box, box.state.place, '', null);
}

/** Has main keep box `box` as it goes with its tab or its account: nothing, where it has no words. */
function keepWritten(box: Box): void {
  if (isBlank(box) || hasWords(box) || going(box)) box.saveNow();
  else keepNothing(box);
}

/**
 * What draws a box's frame: given by the window feature, so the frame's React stays out of here.
 */
let framer: ((box: Box) => Parameters<WritingDiff['compose']>[3]) | undefined;

/** Takes `given` as what draws boxes' frames. */
export function frameWith(given: (box: Box) => Parameters<WritingDiff['compose']>[3]): void {
  framer = given;
}

/**
 * View `view`'s code block drawn with key `key`, if one is: of blocks drawn the same, which share
 * it, `asked`, the one the reader asked in, while it's still drawn.
 */
function blockDrawn(
  view: string,
  key: string,
  asked: WritingBlock | undefined,
): WritingBlock | undefined {
  const own = asked?.block.tab === view && asked.block.key === key;
  return own && writingBlocks(view).includes(asked) ? asked : writingBlock(view, key);
}

/**
 * Opens `box` where it opens now ({@link opensAt}), if its place is drawn: in its view's diff,
 * `diff`, or on its code block's lines while the block is drawn, beside lines in its popover, a
 * reply's or an edit's in its thread there; focused when it asks to be. Of two blocks drawn the
 * same, it's `preferred`, as the one it was asked for in. Says whether it's open.
 */
function show(box: Box, diff: WritingDiff | undefined, preferred?: WritingBlock): boolean {
  if (box.composer) {
    if (box.focusOnOpen) box.composer.focus();
    box.focusOnOpen = false;
    return true;
  }
  const options = {
    focus: box.focusOnOpen,
    name: box.id,
    hint: hintOf(box.state.place),
    ...editsOf(box.state.place),
  };
  try {
    const opens = opensAt(box);
    if (opens.kind === 'block') {
      const block = blockDrawn(box.view, keyOfBlock(opens.block), preferred);
      if (!block) return false;
      const thread = inThread(box.state.place);
      const at = thread === undefined ? blockAt(block, opens.block) : { thread };
      // A block draws one box on a line: another box's there stays, and this one waits, unless the
      // reader asked for it, as by its mark or "Show comment". A reply's or an edit's is on no line
      // of its own, and the popover takes it whatever's open.
      const spot = spotOf(opens, box.state.place);
      const there = [...boxesOf(box.view).values()].filter(
        (each) => spot !== undefined && each !== box && each.composer && spotOfBox(each) === spot,
      );
      if (!options.focus && there.some((each) => !going(each))) return false;
      // One whose comment is on its way gives its line to what's written next too.
      for (const each of there) stepAside(each);
      const composer = block.compose(at, box.state.text, eventsOf(box), framer?.(box), options);
      drew(box, composer, 'block', block);
    } else {
      if (opens.kind !== 'diff' || !diff) return false;
      const where = inDiffAt(box, diff);
      if (!where) return false;
      drew(box, composeIn(diff, box, where.at, options), 'diff');
    }
  } catch {
    // Its line isn't drawn yet, as while its file's diff is worked out.
    return false;
  }
  return true;
}

/** The box a diff is drawing now. */
let entering: Box | undefined;

/**
 * Has `diff` draw box `box` at `at`. Beside lines, the one open there closes first: the next diff,
 * where it waited for that one, isn't to take the place of this before `box` is in it.
 */
function composeIn(
  diff: WritingDiff,
  box: Box,
  at: Parameters<WritingDiff['compose']>[0],
  options: ComposeOptions,
): Composer {
  entering = box;
  try {
    return diff.compose(at, box.state.text, eventsOf(box), framer?.(box), options);
  } finally {
    entering = undefined;
  }
}

/**
 * Box `box` is drawn no more, as another takes its line: it closes as the reader's closing it would,
 * its words kept, or, its comment on its way, a toast says it if it doesn't go.
 */
function stepAside(box: Box): void {
  const { composer } = box;
  if (going(box)) {
    box.composer = undefined;
    box.open = false;
  } else {
    eventsOf(box).close(hasWords(box));
  }
  composer?.dismiss();
}

/** What a home on `side` of code block `block` says its lines are of: nothing on the newer side. */
function startIn({ start }: DrawnBlock, side: 'old' | 'new'): Pick<DraftHomeRow, 'start'> {
  return side === 'old' && start !== null ? { start } : {};
}

/** The line or lines of code block `block` a box with home `home` is on. */
function blockAt(block: WritingBlock, home: DraftHomeRow): Place | Span {
  const { file } = block.block;
  const { side, from, to } = home.at;
  return from === to ? { file, side, line: to } : { file, side, from, to };
}

/** What a box at `place` says while it's empty, where its place has a name of its own. */
export function hintOf(place: DraftPlaceRow, pull?: number): string | undefined {
  return place.kind === 'conversation' && pull !== undefined ? `Comment on #${pull}` : undefined;
}

/** The comment a box at `place` edits in a thread's card, where the code view opens it. */
function editsOf(place: DraftPlaceRow): { edits?: string } {
  return place.kind === 'edit' && place.thread !== null ? { edits: place.comment } : {};
}

/** Box `box` is drawn, as `composer`, in `where`: in code block `block`, where it's in one. */
function drew(box: Box, composer: Composer, where: 'diff' | 'block', block?: WritingBlock): void {
  box.composer = composer;
  box.onHeader = false;
  box.drawnIn = where;
  box.drawnBlock = where === 'block' ? block : undefined;
  // Its text was rewritten as its frame was drawn, before there was an editor to change, as when a
  // draft comes back with a placeholder whose upload is gone: the editor takes the text as it is.
  const { text } = box.state;
  if (composer.text !== text) composer.replace(0, composer.text.length, text);
  if (sendingNow(box.state)) composer.freeze(true);
  box.set({ mode: composer.mode, previewing: composer.previewing });
  treeAhead(box, false);
  box.focusOnOpen = false;
  box.kept = undefined;
  box.wasOpen = false;
  leaving.delete(box);
  marksSoon(box.view);
  cameBack(box);
}

/**
 * Where box `box` goes in `diff` as it's drawn now: under the last of its lines, or its file's
 * header, or in its thread, as {@link boxAt} places it. Nowhere where the diff can't place it.
 */
function inDiffAt(box: Box, diff: WritingDiff): ReturnType<typeof boxAt> {
  const placed = (thread: string) => shownAt(box.view, thread) !== undefined;
  const at = placedOn(box, diff.drawn(), placed);
  return at ?? (box.before && placedOn(box, diff.drawn(), placed, box.before));
}

/**
 * Where box `box` goes in `drawn`, a diff that has the threads `placed` says, as {@link boxAt} has
 * it.
 */
function placedOn(
  box: Box,
  drawn: DrawnDiff,
  placed: (thread: string) => boolean,
  place = box.state.place,
): ReturnType<typeof boxAt> {
  const file =
    place.kind === 'thread'
      ? drawn.files.find((each) => githubPath(each) === place.path)
      : undefined;
  return boxAt(drawn, screenIn(box.view, drawn, file?.since ?? false), place, placed);
}

/**
 * Where a box at `place`, on lines, goes in the diff `drawn` where that doesn't place it on them:
 * under their file's header, if it's of the revision they're at and has the file.
 */
function headerAt(place: DraftPlaceRow, drawn: DrawnDiff): ReturnType<typeof boxAt> {
  if (place.kind !== 'thread' || place.commit.toLowerCase() !== drawn.at.toLowerCase()) {
    return undefined;
  }
  const file = drawn.files.find((each) => githubPath(each) === place.path);
  return file ? { at: { file: file.id } } : undefined;
}

/**
 * Whether the reader has a comment box open in view `view`, in its diff or under a code block, which
 * another revision on screen would shut. The box at the timeline's end is there whatever's written.
 */
export function boxOpen(view: string): boolean {
  return [...(views.get(view)?.values() ?? [])].some(
    (box) => box.composer !== undefined && (box.drawnIn === 'diff' || box.drawnIn === 'block'),
  );
}

/** Whether focus is in a comment box of view `view`, wherever it's drawn. */
export function boxFocused(view: string): boolean {
  return [...(views.get(view)?.values() ?? [])].some((box) => box.state.focused);
}

/** A box the diff took down open as it was drawn again: what opens it as it was there anew. */
interface Kept {
  /** The box as it was. */
  readonly box: KeptBox;
  /** Whether focus was in it. */
  readonly focused: boolean;
  /** How much the reader had done as it was taken down: focus comes back with nothing since. */
  readonly inputs: number;
  /** It wasn't open, and the reader asked for it: it opens only with nothing done since. */
  readonly asked?: boolean;
}

/**
 * Opens box `box`, kept as the diff was drawn again, in the diff drawn anew, `diff`, as it was, in
 * the first place it can of: its line, or its thread; its file's header, as for a file closed as
 * viewed, still on its lines; its block, only where the diff has neither, unfocused. Focused if it
 * had focus, the reader has done nothing since and holds no keys for the rest of a sequence, and
 * focus is where the redraw left it, or on the control that asked for it, which brings it on screen
 * too. It waits while its file's lines are on their way, and where they can't be read goes under
 * the file's header. Says where it went: nowhere, in the end, where it can't be placed, and it's
 * kept for the next time its line or block is drawn. One whose comment is on its way goes to its
 * line alone: where that's not drawn, as in a file the reader closed since, it closes, and a toast
 * says it if it doesn't go.
 */
function placeKept(
  box: Box,
  kept: Kept,
  diff: WritingDiff,
): 'diff' | 'waits' | 'block' | 'nowhere' | 'gone' {
  const sending = sendingNow(box.state);
  const line = inDiffAt(box, diff);
  const header = sending ? undefined : headerAt(box.state.place, diff.drawn());
  const at = line ?? header;
  if (at) {
    if (showKept(box, kept, diff, at.at)) {
      box.onHeader = line === undefined;
      return 'diff';
    }
    const file = 'thread' in at.at ? shownAt(box.view, at.at.thread)?.file : at.at.file;
    if (file !== undefined && diff.awaits(file)) return 'waits';
    if (line && header && showKept(box, kept, diff, header.at)) {
      box.onHeader = true;
      return 'diff';
    }
  }
  box.kept = undefined;
  box.focusOnOpen = false;
  if (opensAt(box).kind === 'block') return 'block';
  return sending ? 'gone' : 'nowhere';
}

/** Opens box `box`, kept as `kept`, at `at` in `diff`, as it was. Says whether it opened. */
function showKept(
  box: Box,
  kept: Kept,
  diff: WritingDiff,
  at: Parameters<WritingDiff['compose']>[0],
): boolean {
  const focused = document.activeElement;
  const asked = box.focusOnOpen;
  // Written in ahead of the diff until now, it's written in there without a break.
  const goesOn = box.composer !== undefined && box.drawnIn === 'ahead';
  const free = asked || !focused || focused === document.body || diff.hasFocus();
  // Keys held for a sequence count once it ends, and focus moved now would end it in the box.
  const back = kept.focused && kept.inputs === inputsSoFar() && free && !registry().isPending();
  const focus = goesOn || back;
  const options = {
    focus,
    name: box.id,
    // Opened as it was, the diff puts it under its file's header where its line isn't drawn.
    ...(sendingNow(box.state) ? {} : { kept: kept.box }),
    hint: hintOf(box.state.place),
    ...editsOf(box.state.place),
  };
  try {
    drew(box, composeIn(diff, box, at, options), 'diff');
  } catch {
    // Its lines aren't drawn yet, as while its file's diff is worked out.
    return false;
  }
  if (asked && focus) box.composer?.focus();
  return true;
}

/** A kept draft, as the kept drafts' list names it: "retry.ts · line 41 · r2". */
export interface KeptAway {
  readonly box: string;
  readonly where: string;
}

/**
 * Each view's kept drafts: those the diff on screen has no place for, neither their lines, nor their
 * file's header, nor their thread, whether they were open or not. The status bar counts them, and its
 * item opens their list.
 */
export const keptAway = tabState<readonly KeptAway[]>(() => []);

/** The list of a view's kept drafts, open over the status bar's item for them. */
export interface KeptList {
  /** A key opened it, or a command, so its first draft is highlighted. */
  readonly keyed: boolean;
  /** What had focus as it opened, which gets it back. */
  readonly from: HTMLElement | undefined;
}

/** Each view's list of kept drafts, while it's open. */
export const keptList = tabState<KeptList | undefined>(() => undefined);

/**
 * Whether box `box` is a draft with no sign in the diff on screen, `diff`: it isn't open, and the diff
 * has neither its lines, nor its file's header, nor its thread. With no diff drawn, or none of the
 * threads yet, it's as the last one had it.
 */
function isAway(box: Box, diff: WritingDiff | undefined): boolean {
  if (box.composer || box.laid || sentBoxes.has(box) || leaving.has(box) || !hasWords(box)) {
    return false;
  }
  if (opensAt(box).kind !== 'diff') return false;
  const { place } = box.state;
  const reading = inThread(place) !== undefined && !threadsRead(box.view);
  if (!diff || reading) return box.away;
  // A closed one has a mark on its lines alone; an open one goes under its file's header too.
  return box.open ? !hasPlace(box, diff) : !inDiffAt(box, diff);
}

/** Whether view `view`'s threads were read, or can't be. */
function threadsRead(view: string): boolean {
  const { threads } = held.get(view);
  return threads !== undefined && threads.status !== 'loading';
}

/** Counts view `view`'s kept drafts in its status bar, with `diff` on screen: as that changes. */
function countKept(view: string, diff: WritingDiff | undefined): void {
  const kept: KeptAway[] = [];
  for (const box of views.get(view)?.values() ?? []) {
    box.away = isAway(box, diff);
    if (box.away) kept.push({ box: box.id, where: keptWhere(box) });
  }
  const was = keptAway.get(view);
  if (JSON.stringify(was) === JSON.stringify(kept)) return;
  keptAway.set(view, kept);
  if (kept.length === 0) closeKeptDrafts(view);
}

/**
 * Where a kept draft is, as the list of kept drafts names it: its file and lines at its revision,
 * "retry.ts · line 41 · r2"; for a reply or an edit, what it is first, and where its thread is, as
 * the threads panel says it, "Reply · retry.ts · line 41 · r2"; and "Comment · pull request" for the
 * pull request's own.
 */
function keptWhere(box: Box): string {
  const { place } = box.state;
  if (place.kind === 'conversation') return 'Comment · pull request';
  if (place.kind !== 'thread') {
    const what = place.kind === 'reply' ? 'Reply' : 'Edit';
    const row = held.get(box.view).threads?.threads.find((each) => each.id === place.thread);
    if (!row) return what;
    return `${what} · ${threadWhere(row, refsIn(box.view)(row))}`;
  }
  const revision = revisionName(box.view, place.commit);
  return `${baseName(place.path)} · ${lineRefText({ lines: place.lines, revision }, true)}`;
}

/** What the status bar's item for view `view`'s kept drafts says: "2 kept drafts". */
export function keptCount(kept: readonly KeptAway[]): string | undefined {
  if (kept.length === 0) return undefined;
  return kept.length === 1 ? '1 kept draft' : `${kept.length} kept drafts`;
}

/**
 * Opens view `view`'s list of kept drafts, over its status bar: by a key or a command, `keyed`, or by
 * the pointer.
 */
export function showKeptDrafts(view: string, keyed = true): void {
  if (keptAway.get(view).length === 0) return;
  const { activeElement } = document;
  const from = activeElement instanceof HTMLElement ? activeElement : undefined;
  keptList.set(view, { keyed, from });
}

export function closeKeptDrafts(view: string): void {
  if (keptList.get(view)) keptList.set(view, undefined);
}

/** Opens the draft of box `id`, one of view `view`'s kept drafts, where it was written. */
export function openKeptDraft(view: string, id: string): void {
  const box = [...(views.get(view)?.values() ?? [])].find((each) => each.id === id);
  if (box) showDraft(box);
}

/**
 * Opens view `view`'s boxes that should show in its diff, as it's drawn now: drafts restored as Lo
 * started, boxes the diff took down as it was drawn again ({@link placeKept}), and those whose
 * block the overview no longer has. One whose line isn't drawn yet opens as it is: this is asked
 * again as the diff's lines or its threads come. The status bar counts those it has nowhere to open.
 */
export function restore(view: string): void {
  openComing(view);
  const diff = writingDiff(view);
  const own = views.get(view);
  if (!diff || !own) return;
  let moved = false;
  let closed = false;
  const beside = threadsMode() === 'beside';
  for (const box of own.values()) {
    if (!box.open || box.composer || opensAt(box).kind !== 'diff') continue;
    // The revision it was asked for on is on its way ({@link showElsewhere}).
    if (box.askedAt === inputsSoFar() && !hasPlace(box, diff)) continue;
    // One asked for before Lo knew where it opens takes focus only if the reader has done nothing
    // since.
    const awaited = box.askedAt === inputsSoFar();
    if (box.askedAt !== undefined && !awaited) box.focusOnOpen = false;
    box.askedAt = undefined;
    // Nor does one open whose file's lines came after they went on to something else.
    if (box.kept?.asked && box.kept.inputs !== inputsSoFar()) {
      box.kept = undefined;
      box.focusOnOpen = false;
    }
    // A box opens as the reader asks for it: a draft that would open by itself stays closed, its mark
    // on its lines, and so does one the reader asked for that couldn't open. One the diff took down
    // as it was drawn again opens as it was, and so does one that was open, as its tab comes back.
    if (!box.kept && !box.focusOnOpen) {
      if (!opensAsItWas(box, diff)) {
        box.open = false;
        closed = true;
        continue;
      }
      const { text } = box.state;
      box.kept = { box: { text, editor: undefined }, focused: false, inputs: inputsSoFar() };
    }
    // Beside lines one opens at a time: one that waited for its lines closes as its mark too, where
    // the popover has another by now, unless the revision it's on came on screen for it.
    if (
      beside &&
      !awaited &&
      [...own.values()].some((each) => each.composer && each.drawnIn === 'diff')
    ) {
      stepAside(box);
      continue;
    }
    if (box.kept) {
      if (seeksLines(box, diff.drawn())) {
        seekLines(box, diff.drawn());
        continue;
      }
      const went = placeKept(box, box.kept, diff);
      if (went === 'block') {
        // It opens under its block as it was open here.
        box.wasOpen = true;
        moved = true;
      } else if (went === 'gone') {
        box.open = false;
        closed = true;
      } else if (went === 'nowhere') {
        // The reader never closed it: it opens again once its line is there again.
        box.wasOpen = true;
        notComing(box);
      }
    } else show(box, diff);
  }
  if (moved) queueMicrotask(() => reopen(view));
  if (closed) replyingChanged(view);
  marksSoon(view);
}

/**
 * Whether box `box` opens by itself in `drawn`, as it was open: beside lines, unless the reader has a
 * thread open there by now. Asked once.
 */
function opensAsItWas(box: Box, drawn: WritingDiff | WritingBlock): boolean {
  const { wasOpen } = box;
  box.wasOpen = false;
  return wasOpen && (!besideLines() || drawn.pinned().length === 0);
}

/** The boxes main is asked where the lines of are, now that their diff starts elsewhere. */
const seeking = new WeakSet<Box>();

/**
 * Where the changes started that each box was last asked main of for, in the diff and on its code
 * block: once for each start, as main may know of a newer one than is drawn.
 */
const askedFor = { diff: new WeakMap<Box, string>(), block: new WeakMap<Box, string>() };

/** Where the changes start whose old side's lines are numbered as `on` says, if that's known. */
function startOf(on: Numbered): string | null {
  return 'start' in on ? on.start : on.at;
}

/**
 * Where the lines of `place`, in view `view`, are now that `on` no longer numbers them, as main
 * says, and what does: `place` itself where main couldn't look, and `null` where they're gone.
 */
function numberedNow(view: string, place: ThreadPlaceRow, on: Numbered): Promise<Renumbered> {
  return main()
    .numbered({ id: view, place, on })
    .catch((error: unknown) => {
      console.error("Lo couldn't look where a comment box's lines are now:", error);
      return { place, old: on };
    });
}

type Renumbered = { readonly place: ThreadPlaceRow; readonly old: Numbered } | null;

/**
 * Whether box `box`, open in a diff as `drawn`, another, is ready to take its place, or kept as
 * that was drawn, needs main to say where its lines are: it's on the old side, which `drawn`
 * numbers otherwise, and has nothing typed in it, so main has no draft of it to move as it moves
 * the others. {@link seekLines} asks.
 */
function seeksLines(box: Box, { at, start }: DrawnDiff): boolean {
  if (seeking.has(box)) return true;
  const { numbered: was } = box;
  const { place, text } = box.state;
  if (!was || !onOldSide(place) || text.trim() !== '') return false;
  if (place.commit.toLowerCase() !== at.toLowerCase()) return false;
  return start !== null && startOf(was) !== start && askedFor.diff.get(box) !== start;
}

/**
 * Asks main where the lines of box `box` are as `drawn` numbers them, if it needs them
 * ({@link seeksLines}) and hasn't asked. Once main says, the box opens there, and where its lines
 * are no longer there, one kept closes, and one open stays as it is.
 */
function seekLines(box: Box, drawn: DrawnDiff): void {
  const { view, numbered: was } = box;
  const { place } = box.state;
  if (seeking.has(box) || !seeksLines(box, drawn) || !was || !onOldSide(place)) return;
  if (drawn.start === null) return;
  seeking.add(box);
  askedFor.diff.set(box, drawn.start);
  numberedNow(view, place, was)
    .then((now) => {
      seeking.delete(box);
      // It closed, or its tab did, meanwhile, or it was written in, closed since or not: main
      // moves its draft.
      if (boxesOf(view).get(box.key) !== box || !isBlank(box)) return;
      if (now === null) {
        if (!box.composer) dropEmpty(box);
        return;
      }
      putAt(box, now.place, now.old);
      if (!box.composer) restoreSoon(view);
    })
    .catch((error: unknown) => console.error("Lo couldn't open a comment box again:", error))
    .finally(() => boxesChanged(view));
}

/**
 * Whether `next`, the diff ready to take the place of view `view`'s on screen, has no place for a
 * box the reader is writing in there: one with focus, or with words in it, on lines `next` doesn't
 * have, or numbers otherwise until main has said where they are, or in a thread it doesn't show.
 * Nor while an input method is halfway through a word in it. Nor for one whose comment is on its
 * way from there, until it's known how that went: GitHub may not take it, and its box opens again.
 * Nor while a box is being drawn there.
 */
export function keepsDiff(view: string, next: DrawnDiff): boolean {
  if (entering?.view === view) return true;
  let threads: ReadonlySet<string> | undefined;
  const placed = (thread: string) => {
    threads ??= new Set(placeIn(view, next).threads.map(({ id }) => id));
    return threads.has(thread);
  };
  const goesThere = (box: Box, place = box.state.place) =>
    (placedOn(box, next, placed, place) ?? headerAt(place, next)) !== undefined;
  if (sentFromDiff(view).some((box) => !goesThere(box))) return true;
  return inDiffNow(view).some((box) => {
    if (sendingNow(box.state) || !(box.state.focused || !isBlank(box))) return false;
    if (seeksLines(box, next) || numbersElse(box, next)) return true;
    return !goesThere(box, samePlaceIn(box, next));
  });
}

/** View `view`'s boxes closed in its diff as their comments went, while nobody knows how that went. */
function sentFromDiff(view: string): Box[] {
  return [...(views.get(view)?.values() ?? [])].filter(
    (box) => box.laid && box.drawnIn === 'diff' && sendingNow(box.state),
  );
}

/**
 * Where box `box` is in `next`, another revision's diff than the one on screen: with nothing typed
 * in it, so that main has no draft of it to move, on the same lines of that revision, where the side
 * they're on is the same file there.
 */
function samePlaceIn(box: Box, next: DrawnDiff): DraftPlaceRow {
  const { place, text } = box.state;
  if (text.trim() !== '' || place.kind !== 'thread') return place;
  const fileIn = (drawn: DrawnDiff | undefined) =>
    drawn?.files.find((each) => githubPath(each) === place.path);
  const was = fileIn(writingDiff(box.view)?.drawn());
  const now = fileIn(next);
  if (!was || !now) return place;
  const ends = place.lines ? [place.lines.start ?? place.lines.end, place.lines.end] : [];
  const same = ends.every(({ side }) => {
    // Shown from a revision of its own, its older side is that's.
    if (side === 'LEFT')
      return !was.since && !now.since && sameBlob(was.blobs?.old, now.blobs?.old);
    return sameBlob(was.blobs?.new, now.blobs?.new);
  });
  return same ? { ...place, commit: next.at } : place;
}

/** Whether `was` and `now` are known, and are the same file. */
function sameBlob(was: string | undefined, now: string | undefined): boolean {
  return was !== undefined && was === now;
}

/**
 * Asks main where the lines are, as `next` numbers them, of the box the reader is in in view
 * `view`'s diff, which `next` is ready to take the place of: until main says, it keeps it
 * ({@link keepsDiff}).
 */
export function seekForNext(view: string, next: DrawnDiff): void {
  for (const box of inDiffNow(view)) {
    if (box.state.focused && !sendingNow(box.state)) seekLines(box, next);
  }
}

/** View `view`'s boxes open in its diff on screen, or kept as that went from the screen. */
function inDiffNow(view: string): Box[] {
  return [...(views.get(view)?.values() ?? [])].filter(
    (box) => box.open && (box.composer ? box.drawnIn === 'diff' : box.kept !== undefined),
  );
}

/**
 * Whether box `box`, on the old side, has its lines numbered otherwise than `drawn` numbers that:
 * one with words in it goes there once main has moved its draft.
 */
function numbersElse({ numbered, state: { place } }: Box, { at, start }: DrawnDiff): boolean {
  if (!numbered || !onOldSide(place) || place.commit.toLowerCase() !== at.toLowerCase())
    return false;
  const was = startOf(numbered);
  return was !== null && start !== null && was !== start;
}

/** The paths of the files that the boxes open in view `view`'s diff are on. */
export function filesWritten(view: string): string[] {
  return inDiffNow(view).flatMap((box) => pathOf(view, box.state.place) ?? []);
}

/** The path of the file a box at `place` in view `view` is on, if it's on one. */
function pathOf(view: string, place: DraftPlaceRow): string | undefined {
  const thread = inThread(place);
  if (thread !== undefined) return rowsOf(view).find((row) => row.id === thread)?.path;
  return place.kind === 'thread' ? place.path : undefined;
}

/**
 * View `view`'s diff on screen gives way to `next`, drawn right after this in the same task: each
 * box open in it is kept as it is, and opens there, as {@link takenDown} has it. Nothing is typed
 * between.
 */
export function crossBoxes(view: string, next: DrawnDiff): void {
  for (const box of inDiffNow(view)) {
    if (!box.composer) continue;
    const place = samePlaceIn(box, next);
    if (place !== box.state.place) putAt(box, place, numberingOf(next));
    takenDown(box, box.composer);
  }
}

/** Box `box`, with nothing in it, goes: its lines are no longer there. */
function dropEmpty(box: Box): void {
  boxesOf(box.view).delete(box.key);
  box.open = false;
  box.kept = undefined;
  replyingChanged(box.view);
}

/** Box `box` is at `to` now, numbered as `on` says, beside any there: its draft is its caller's. */
function putAt(box: Box, to: DraftPlaceRow, on: Numbered): void {
  box.numbered = on;
  if (placeKey(to) === box.key) return;
  const own = boxesOf(box.view);
  const place = nextAt(box.view, to);
  own.delete(box.key);
  box.key = placeKey(place);
  own.set(box.key, box);
  box.set({ place });
}

/**
 * Whether box `box`, on the older side of code block `writing`, just drawn, waits for main to say
 * where its lines are: that side is of another commit than its home's lines are of, as once the pull
 * request's changes start elsewhere. It's drawn once main says ({@link followOnBlock}).
 */
function seeksOnBlock(box: Box, { block: { key, start } }: WritingBlock): boolean {
  const { home } = box;
  if (home.kind !== 'block' || keyOfBlock(home.block) !== key) return false;
  if (seeking.has(box)) return true;
  const { at, start: was } = home.block;
  if (at.side !== 'old' || was === undefined || start === null || was === start) return false;
  if (askedFor.block.get(box) === start) return false;
  seeking.add(box);
  askedFor.block.set(box, start);
  followOnBlock(box, was)
    .catch((error: unknown) => console.error("Lo couldn't move a comment box to its lines:", error))
    .finally(() => {
      seeking.delete(box);
      const writing = writingBlock(box.view, key);
      if (!writing) return;
      // Open as its block was drawn anew, it opens again, beside lines too.
      if (box.open && box.drawnIn === 'block') show(box, undefined, writing);
      restoreBlock(writing);
    });
  return true;
}

/**
 * Has the home of box `box`, on the older side of a code block, on lines of commit `was`, be on the
 * same lines where the changes start now: an empty box goes there, or closes where they're gone. A
 * draft on those lines in the diff goes to its place there as main moves it, its home with it.
 */
async function followOnBlock(box: Box, was: string): Promise<void> {
  const { view } = box;
  // Where its comment goes on its lines comes first, while Lo is working that out.
  await placings.get(box)?.done;
  const home = homeRow(box.home);
  if (home?.start !== was) return;
  const now = await numberedNow(view, placeOf(home.commit, home.path, linesOfBlock(home.at)), {
    commit: home.commit,
    comparison: null,
    compareFrom: null,
    start: was,
  });
  // It closed, was moved, or its tab closed, meanwhile.
  if (boxesOf(view).get(box.key) !== box || homeRow(box.home) !== home) return;
  const { text } = box.state;
  const empty = text.trim() === '';
  if (now === null && empty) {
    dropEmpty(box);
    return;
  }
  const lines = now?.place.lines;
  // Gone, it's on the lines it was, as they were.
  if (!now || !lines) return;
  const at = { ...home.at, from: (lines.start ?? lines.end).number, to: lines.end.number };
  const goes: DraftHomeRow = { ...home, at, start: startOf(now.old) ?? was };
  box.home = { kind: 'block', block: goes };
  const { place } = box.state;
  if (!onOldSide(place)) {
    if (!empty) save(box, place, text, goes);
  } else if (empty) putAt(box, { ...place, lines }, now.old);
  box.set({ where: whereOf(view, goes, box.state.place) });
}

/**
 * Opens the boxes of a code block just drawn, `block`, that were open on its lines, unfocused, but
 * one the reader asked for: once its drawing is done. As in the diff, another that would open by
 * itself stays closed, its mark on its line. Its marks show the drafts no box shows.
 */
export function restoreBlock(block: WritingBlock): void {
  const { tab, key } = block.block;
  queueMicrotask(() => {
    let closed = false;
    for (const box of views.get(tab)?.values() ?? []) {
      if (box.composer || seeksOnBlock(box, block) || !box.open) continue;
      const opens = opensAt(box);
      if (opens.kind !== 'block' || keyOfBlock(opens.block) !== key) continue;
      // One asked for before the block was drawn takes focus only if the reader has done nothing
      // since.
      if (box.askedAt !== undefined && inputsSoFar() !== box.askedAt) box.focusOnOpen = false;
      box.askedAt = undefined;
      // A box opens there only as the reader asks, or as it was, and now or never: one that can't
      // open is its mark, rather than one that opens later, focused.
      const shows = box.focusOnOpen || opensAsItWas(box, block);
      if (shows && show(box, undefined, block)) continue;
      box.open = false;
      box.focusOnOpen = false;
      closed = true;
      notComing(box);
    }
    if (closed) replyingChanged(tab);
    marksSoon(tab);
  });
}

/**
 * Opens view `view`'s boxes that should show where they open now, as after the overview changed or
 * a block was taken down: in the diff, or under a block drawn.
 */
export function reopen(view: string): void {
  const own = views.get(view);
  if (!own) return;
  restore(view);
  const blocks = new Set<string>();
  for (const box of own.values()) {
    if (!box.open || box.composer) continue;
    const opens = opensAt(box);
    if (opens.kind === 'block') blocks.add(keyOfBlock(opens.block));
  }
  for (const key of blocks) {
    const block = writingBlock(view, key);
    if (block) restoreBlock(block);
  }
  // The pull request's draft goes to or from the timeline's box as its block comes or goes.
  timelineChanged(view);
}

/** Opens every view's boxes that should show where they open now, as after the overview changed. */
export function reopenAll(): void {
  for (const view of views.keys()) reopen(view);
}

const caught = new Set<string>();

/** Asks main once for view `view`'s drafts, for a view drawn before main said anything of them. */
export function catchUpDrafts(view: string): void {
  if (caught.has(view)) return;
  caught.add(view);
  main()
    .currentDrafts({ id: view })
    .then((drafts) => {
      // Unless the drafts came meanwhile. A box drawn before main said anything, as the timeline's
      // own is, takes its draft's text.
      if (drafts && !heard.has(view)) takeDrafts(drafts);
      // It doesn't know yet who the view acts as: it's asked again.
      if (!drafts) caught.delete(view);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a view's drafts:", error));
}

/** Whether two places are one new thread's on the same lines of the same file, at whatever revision. */
function sameLines(a: DraftPlaceRow, b: DraftPlaceRow): boolean {
  if (a.kind !== 'thread' || b.kind !== 'thread') return false;
  return (
    a.path === b.path && a.nth === b.nth && JSON.stringify(a.lines) === JSON.stringify(b.lines)
  );
}

/** Whether `a` and `b` are the same place, whichever of the comments written there each is. */
function samePlace(a: DraftPlaceRow, b: DraftPlaceRow): boolean {
  return placeKey(firstAt(a)) === placeKey(firstAt(b));
}

/** The first comment's place where `place` is. */
function firstAt(place: DraftPlaceRow): DraftPlaceRow {
  return place.kind === 'edit' ? place : { ...place, nth: undefined };
}

/**
 * Which comment at `place` in view `view` a new one there is: the first, or, while those written
 * there are on their way, the next.
 */
function nextAt(view: string, place: DraftPlaceRow): DraftPlaceRow {
  if (place.kind === 'edit') return place;
  const own = boxesOf(view);
  let next: DraftPlaceRow = place;
  for (let nth = 1; own.has(placeKey(next)); nth++) next = { ...place, nth };
  return next;
}

/**
 * Which comment at `place` box `box`, on its way there, is: the first that no other box is, but the
 * timeline's own while it's empty and out of use.
 */
function freeAt(box: Box, place: DraftPlaceRow): DraftPlaceRow {
  if (place.kind === 'edit') return place;
  const own = boxesOf(box.view);
  const taken = (at: DraftPlaceRow) => {
    const other = own.get(placeKey(at));
    if (!other || other === box) return false;
    if (other.state.text.trim() !== '' || other.state.focused || going(other)) return true;
    return other.composer !== undefined && other.drawnIn !== 'timeline';
  };
  let next: DraftPlaceRow = place;
  for (let nth = 1; taken(next); nth++) next = { ...place, nth };
  return next;
}

/** What's said when a comment sent to post at once went into your pending review instead. */
const JOINED = 'Added to pending review';

/**
 * A comment sent to post at once, whose answer was lost, was found in your pending review: says so,
 * as its answer would have, in the view whose box sent it.
 */
export function takeJoined({ id: view, place }: JoinedView): void {
  if (!boxesOf(view).get(placeKey(place))?.sentMark) return;
  announce(JOINED);
}

/**
 * Takes the drafts main sent for a view: each box takes how sending it stands, and a box not yet
 * typed in since takes its text. A draft restored as Lo started gets a box that opens once its line
 * is drawn. A draft that moved to a newer push takes its box's place. A box whose draft went after
 * GitHub's answer to it was lost is closed, since main found it posted. Drafts main sent before its
 * answer that GitHub took a comment, come after it, bring no box back.
 */
export function takeDrafts(given: DraftsView): void {
  const { id: view } = given;
  // Drafts of an account the view doesn't act as: the one it's being switched to, which they wait
  // for, or the one it was switched from, whose drafts come as it's switched back.
  const me = loginOf(view);
  if (given.login !== null && me !== undefined && !sameLogin(given.login, me)) {
    early.set(view, given);
    return;
  }
  early.delete(view);
  const own = boxesOf(view);
  // The first the window hears of a view's drafts, as after it's loaded again, each draft's box
  // comes back, as after a restart.
  const first = !heard.has(view);
  heard.set(view, given.moves ?? 0);
  takeUnsaved(view);
  const rows = new Map(given.drafts.map((row) => [placeKey(row.place), row]));
  // One dropped here as main moved it goes from there too, once main hears.
  const gone = (given.moved ?? []).filter(({ from }) => dropped.get(view)?.has(placeKey(from)));
  const left = (given.moved ?? []).filter(({ from, to }) =>
    takeMoved(view, from, to, rows.get(placeKey(to)), rows.has(placeKey(from))),
  );
  for (const { to } of gone) holdDroppedAt(view, placeKey(to));
  // A draft dropped here is gone, whatever main sent before it heard; once it says so, it's done.
  const dropping = dropped.get(view);
  for (const key of dropping ?? []) {
    if (rows.has(key)) rows.delete(key);
    else dropping?.delete(key);
  }
  for (const { from } of left) holdDroppedAt(view, placeKey(from));
  // What main sent before its answer to a box's comment can come after the answer: it changes
  // nothing at its place, until what main sent with its answer comes.
  const older = answers.get(view)?.take((key) => {
    const row = rows.get(key);
    return row !== undefined && onItsWay(row);
  });
  const stale = new Set<string>();
  for (const key of older ?? []) stale.add(key);
  for (const [key, box] of own) {
    if (rows.has(key) || stale.has(key)) continue;
    if (box.sentMark) {
      // What GitHub's lost answer was to posted, or what was sent and posted before its answer
      // came here: it's done, and its box goes as its card comes. The answer still to come says
      // so itself, with where the comment went.
      if (!sentBoxes.has(box)) {
        closeSent(box);
        if (!box.state.busy) tell(sentWords(box.state.place, box.lastHow));
      }
      continue;
    }
    if (box.saving || box.state.busy) continue;
    if (box.composer) {
      // Discarded in another tab, which no review is missing: what's in the box is a new comment.
      if (box.untold === undefined) box.pressed = false;
      continue;
    }
    own.delete(key);
    // Discarded elsewhere before it went.
    if (box.laid) lift(box);
  }
  for (const [key, row] of rows) {
    if (stale.has(key)) continue;
    let box = own.get(key);
    if (!box) {
      box = new Box(view, row.place, 'review', row.text);
      box.base = row.base ?? '';
      box.home = homeOf(row);
      if (row.home) box.set({ where: whereOf(view, row.home, row.place) });
      box.open = row.restored || first;
      if (first) box.set({ restored: row.savedAt });
      own.set(key, box);
    } else if (row.home && box.home.kind !== 'block' && !box.saving && box.state.text === '') {
      // Drawn before main said anything, as the timeline's box is, with nothing typed: it takes its
      // draft's home, and opens there, never drawn where it was with the draft's text.
      box.home = homeOf(row);
      box.set({ where: whereOf(view, row.home, row.place) });
      if (box.composer && opensAt(box).kind !== box.drawnIn) {
        const { composer } = box;
        box.composer = undefined;
        box.drawnIn = undefined;
        box.drawnBlock = undefined;
        composer.dismiss();
      }
    }
    takeRow(box, row);
    takeUploads(box);
  }
  for (const place of first ? openIn.get(view) : []) {
    const open = draftOf(own, place);
    if (open) open.wasOpen = true;
  }
  openComing(view);
  reopen(view);
  replyingChanged(view);
  openSought(view);
}

/** Why GitHub or Lo refused a comment for the push it was written on. */
const OF_A_PUSH = new Set<string>(['headMoved', 'notLatest'] satisfies Refusal['kind'][]);

/**
 * The box of view `view`'s draft at `from` goes with it to `to`, where main found its lines on a
 * newer push, or as the diff numbers them now, `row` there: an open one under them, as it is, or
 * drawn again there once they are. One the reader has begun there meanwhile, which main hadn't heard
 * of, is another comment there. Says whether main may make it a draft at `from` again meanwhile, from
 * what was typed before the window heard: that goes, but where `taken`, as another draft is there
 * now, which this one went after.
 */
function takeMoved(
  view: string,
  from: DraftPlaceRow,
  to: DraftPlaceRow,
  row: DraftRow | undefined,
  taken: boolean,
): boolean {
  const own = boxesOf(view);
  const [old, key] = [placeKey(from), placeKey(to)];
  // Its lines are known again, though they may have the numbers they had.
  const sure = own.get(old);
  if (sure) sure.numbered = row?.old;
  const refusal = sure?.state.refusal?.kind;
  const pushed = from.kind === 'thread' && to.kind === 'thread' && from.commit !== to.commit;
  if (refusal === 'baseChanged' || (pushed && refusal !== undefined && OF_A_PUSH.has(refusal))) {
    sure?.set({ refusal: undefined });
  }
  if (key === old) return false;
  // What's there from here on is this draft, whichever was dropped there before.
  dropped.get(view)?.delete(key);
  const box = own.get(old);
  if (!box) return false;
  if (pushed && from.kind === 'thread') box.before ??= from;
  const { composer } = box;
  const typed = box.unsaved;
  const again = typed && !taken;
  // On its way, it goes from there: main says how that stands by its new place.
  answers.get(view)?.moved(old, key);
  const text = composer?.text ?? box.state.text;
  // On its code block's lines as main numbers them now, unless Lo is placing it on others there.
  if (row?.home && box.home.kind === 'block' && !placings.has(box)) box.home = homeOf(row);
  const home = homeRow(box.home);
  box.dropSave();
  own.delete(old);
  if (again) save(box, from, '', null);
  const there = own.get(key);
  box.key = key;
  own.set(key, box);
  box.set({ place: to, ...(home ? { where: whereOf(view, home, to) } : {}) });
  // What the other had asked main to save there would be over it.
  if (typed || there?.unsaved) save(box, to, text, home);
  if (there) {
    const next = nextAt(view, to);
    const { text: begun } = there.state;
    there.dropSave();
    there.key = placeKey(next);
    own.set(there.key, there);
    there.set({ place: next });
    goesElsewhere(there);
    if (begun.trim() !== '') save(there, next, begun, homeRow(there.home));
  }
  if (!composer || box.drawnIn !== 'diff') return again;
  const diff = writingDiff(view);
  // The one it's in stays on screen until the one it goes to takes its place, where the box opens
  // as it was.
  if (!diff || diff.held) return again;
  const at = boxAt(diff.drawn(), screenFor(view, diff, false), to)?.at;
  if (at && 'side' in at && composer.move(at)) return again;
  box.composer = undefined;
  box.drawnIn = undefined;
  keepFrom(box, composer);
  composer.dismiss();
  return again;
}

/**
 * A box takes its draft's row: how sending it stands, and its text unless it was typed in. One drawn
 * with nothing in it yet, as the timeline's own box drawn before main said anything, takes the
 * draft's text too.
 */
function takeRow(box: Box, row: DraftRow): void {
  // What was typed or moved since is the window's to say.
  if (!box.unsaved) box.numbered = row.old;
  box.sentMark = row.sent !== null;
  // Main says how it was pressed, but not in a row from before it heard of the last press, as any may
  // be while it's on its way. One it says nothing of any more is on GitHub, or was taken back: what's
  // typed in it since is a draft like any other.
  if (box.untold === undefined && !box.state.busy) {
    box.pressed = row.pressed !== undefined;
    if (row.pressed !== undefined) box.joins = row.pressed === 'review';
  }
  // One on its way as the window was loaded, or that main looks for, is that send of it.
  if (row.send !== undefined && row.send !== box.send) {
    box.send = row.send;
    box.wentAt = row.sentAt ?? Date.now();
  }
  box.writtenAt = Math.max(box.writtenAt, row.savedAt);
  // When it went, by GitHub's clock, once main knows: a send here, or one before, as after a restart.
  if (row.sentAt !== null) box.sentAt = row.sentAt;
  const { composer } = box;
  const blank = composer !== undefined && !box.saving && composer.text === '' && row.text !== '';
  const typed = (composer !== undefined || box.saving) && !blank;
  if (!typed || box.sentMark) box.base = row.base ?? '';
  box.set({
    sending: row.sending,
    ...(row.restored ? { restored: row.savedAt } : {}),
    ...(typed ? {} : { text: row.text }),
  });
  // On its way as main says, it's a row of the timeline by now.
  if (!blank || box.laid) return;
  // Main's text, not typing: it isn't saved again, which would take back what main said of how
  // sending it stands, and the box still says it was restored.
  box.taking = true;
  try {
    composer.replace(0, 0, row.text);
  } finally {
    box.taking = false;
  }
  if (row.restored) box.set({ restored: row.savedAt });
}

/**
 * The box at `place` in view `view`, there's one or not, at `home` from now on, as the reader asks
 * for it: taken from where it's drawn, if that's elsewhere, its text as it is, or a new one. One with
 * no text yet has `draft`, its lines numbered as `on` says. Its main button does as `how` says.
 */
function boxAtHome(
  view: string,
  home: Home,
  place: DraftPlaceRow,
  how: Send,
  draft: string,
  on: Numbering | undefined,
): Box {
  const own = boxesOf(view);
  const key = placeKey(place);
  let box = own.get(key);
  if (!box) {
    box = new Box(view, place, how, draft);
    box.base = draft;
    box.numbered = on;
    own.set(key, box);
    dropped.get(view)?.delete(key);
  } else {
    const blank = !box.composer && isBlank(box);
    // With nothing in it, it's on the line it was asked for on, as that's drawn now.
    if (blank) {
      box.numbered = on;
      box.base = draft;
    }
    box.set({ primary: how, ...(blank ? { text: draft } : {}) });
  }
  // Opened here by the reader: it's kept nowhere else.
  box.kept = undefined;
  const elsewhere = box.composer !== undefined && box.drawnIn !== home.kind;
  if (elsewhere || JSON.stringify(box.home) !== JSON.stringify(home)) {
    // Drawn elsewhere: it comes here, its text as it is, and its draft's home with it.
    const { composer } = box;
    box.composer = undefined;
    composer?.dismiss();
    box.home = home;
    if (box.state.text.trim() !== '') save(box, place, box.state.text, homeRow(home));
  }
  return box;
}

/**
 * Opens a box at `asked` in view `view`, focused, at `home`: in the diff, `diff`, or on a code
 * block's lines, of two drawn the same the one it was asked for in, `block`. It's the draft
 * there, `meant` ({@link draftAt}), if there is one: one on that line as it is, and one from
 * elsewhere taken from wherever it's drawn. One whose comment is on its way isn't: a new one opens.
 * One with no text yet starts with `draft`. Its main button does as `how` says. `where` is what its
 * head says of where it goes, where that's more than its place says.
 */
export function openAt(
  view: string,
  diff: WritingDiff | undefined,
  home: Home,
  asked: DraftPlaceRow,
  how: Send,
  draft = '',
  where?: BoxWhere,
  block?: WritingBlock,
  meant = draftAt(view, home, asked),
): Box | undefined {
  if (meant && onLineOf(meant, home, asked)) {
    if (meant.composer && !samePlace(meant.state.place, asked)) {
      meant.set({ primary: how });
      meant.composer.focus();
      return meant;
    }
    // On its block's line already, it's on the lines it was written on, and says so.
    if (home.kind === 'block') {
      ({ home } = meant);
      ({ where } = meant.state);
    }
  }
  const place = meant?.state.place ?? nextAt(view, asked);
  const box = boxAtHome(view, home, place, how, draft, numberingAt(place, diff, block));
  box.set({ where });
  box.open = true;
  box.focusOnOpen = true;
  const fresh = box.composer !== undefined && box.composer.text.trim() === '' && draft !== '';
  const shown = show(box, diff, block);
  replyingChanged(view);
  if (!shown) return undefined;
  if (fresh && box.composer) {
    box.base = draft;
    box.composer.replace(0, box.composer.text.length, draft);
    box.composer.focus();
  }
  return box;
}

/**
 * A box written in ahead of the diff, over its tab's middle view: it's asked for on a thread's row
 * in a list, and the diff has yet to show the thread, or draw its lines ({@link writeAhead}).
 */
export interface Ahead {
  readonly box: Box;
  /** Where it's going, as its head and a screen reader say it. */
  readonly goes: string;
  /** Closes it, as `Esc` in it does: its text is its draft, and focus is where it was asked for. */
  readonly close: () => void;
  /** Its editor is gone, with what drew it. */
  readonly left: () => void;
}

/** The box each view is written in ahead of its diff, while one is: until the diff has it, or it closes. */
export const aheadBoxes = tabState<Ahead | undefined>(() => undefined);

/** Box `box` isn't written in ahead of its view's diff, or no longer is. */
function notAhead(box: Box): void {
  if (box.state.ahead !== undefined) box.set({ ahead: undefined });
  if (aheadBoxes.get(box.view)?.box === box) aheadBoxes.set(box.view, undefined);
}

/**
 * The box at `asked` for view `view`'s diff, which may have yet to show that: the draft there, as
 * {@link openAt} finds it, or a new one that starts with `draft`. It's drawn nowhere new until it's
 * put in the diff ({@link putInDiff}) or written in ahead of it ({@link writeAhead}).
 */
export function boxToWrite(view: string, asked: DraftPlaceRow, how: Send, draft = ''): Box {
  const meant = draftAt(view, IN_DIFF, asked, asked.kind === 'thread');
  const place = meant?.state.place ?? nextAt(view, asked);
  const on = place.kind === 'thread' ? numberingNow(view, place.commit) : undefined;
  const box = boxAtHome(view, IN_DIFF, place, how, draft, on);
  box.set({ where: undefined });
  return box;
}

/** Has the box of `ahead` be written in over its tab's middle view, ahead of its view's diff. */
export function writeAhead(ahead: Ahead): void {
  const { box, goes } = ahead;
  // Drawn in the diff, it comes from there: it's written in here alone.
  const { composer } = box;
  box.composer = undefined;
  composer?.dismiss();
  box.set({ ahead: goes });
  aheadBoxes.set(box.view, ahead);
}

/** Notes `composer` as the editor of `ahead`'s box, drawn over the middle view, so the box is open. */
export function drawnAhead({ box, close }: Ahead, composer: Composer): void {
  drawnOutside(box, composer, close, 'ahead');
  box.focusOnOpen = false;
  replyingChanged(box.view);
}

/** The events of `ahead`'s box while it's drawn over the middle view. */
export function aheadEvents({ box, close }: Ahead): ComposerEvents {
  return { ...eventsOf(box), close };
}

/**
 * Has box `box` go to `to`, where a new comment's lines are as `diff` has them, its draft with it.
 */
function relocate(box: Box, to: DraftPlaceRow, diff: WritingDiff): void {
  const { place: was, text } = box.state;
  const on = numberingOf(diff.drawn());
  if (samePlace(was, to)) {
    box.numbered = on;
    return;
  }
  putAt(box, to, on);
  if (text.trim() === '') return;
  box.dropSave();
  // Its draft is saved at its new place, then leaves its old one.
  goesElsewhere(box);
  save(box, box.state.place, text, homeRow(box.home));
  save(box, was, '', null);
  holdDroppedAt(box.view, placeKey(was));
}

/**
 * Puts box `box` in its view's diff, on screen, focused, a new comment's at `to` where that's given:
 * on its line, in its thread, or under its file's header where the diff draws neither, as in a file
 * too large to show. One written in ahead of the diff goes there as it is, with its caret, its
 * selection and its undo, in one task, so no key goes anywhere else on its way. Beside lines, the box
 * open there closes, its text kept, as when a box opens on a line. Says whether it's there:
 * otherwise it's still where it was.
 */
export function putInDiff(box: Box, to?: DraftPlaceRow): boolean {
  const { view, composer } = box;
  const diff = writingDiff(view);
  if (!diff) return false;
  if (composer && box.drawnIn === 'diff') {
    composer.focus();
    return true;
  }
  if (to?.kind === 'thread') relocate(box, to, diff);
  const thread = inThread(box.state.place);
  if (thread !== undefined) diff.openThread(thread, true);
  box.focusOnOpen = composer === undefined;
  const was = composer?.keep() ?? { text: box.state.text, editor: undefined };
  const kept = { box: was, focused: true, inputs: inputsSoFar() };
  if (placeKept(box, kept, diff) !== 'diff') {
    box.focusOnOpen = false;
    return false;
  }
  box.open = true;
  box.left = undefined;
  if (composer) box.composer?.reveal();
  composer?.dismiss();
  notAhead(box);
  askTaken(box, diff);
  replyingChanged(view);
  return true;
}

/**
 * Closes box `box`, written in ahead of its view's diff until now: its text is its draft, which the
 * status bar counts until the diff on screen has a place for it, unless it's an edit left
 * `untouched`, whose draft goes. Focus is its caller's.
 */
export function closeAhead(box: Box, untouched: boolean): void {
  const { view, composer } = box;
  box.left = undefined;
  notAhead(box);
  if (views.get(view)?.get(box.key) !== box) {
    // Its tab has closed, which kept its text.
    box.composer = undefined;
    composer?.dismiss();
    return;
  }
  if (untouched) {
    shut(box);
    replyingChanged(view);
  } else eventsOf(box).close(hasWords(box));
  composer?.dismiss();
  if (untouched) leaving.add(box);
  else box.away = true;
}

/** The edits closed as they were started, nobody having changed them: their drafts go. */
const leaving = new WeakSet<Box>();

/**
 * The place of another comment where thread `row` of view `view` is, on the line it's under or its
 * file, as `c` on the thread opens it: as the diff on screen shows it, or, until that does, at
 * `commit`, whose diff will.
 */
export function placeBeside(view: string, row: ThreadRow, commit: string): DraftPlaceRow {
  const diff = writingDiff(view);
  const at = shownAt(view, row.id);
  const drawn = diff?.drawn();
  const file = at && drawn?.files.find((each) => each.id === at.file);
  if (diff && drawn && file) {
    const path = githubPath(file) ?? row.path;
    if (!('line' in at)) return placeOf(drawn.at, path, undefined);
    const known = takenNow(view, diff, file, path);
    const hunks = diff.hunks(file.id);
    const says = known ?? (hunks && { kind: 'diff' as const, hunks: [...hunks] });
    const takes = says && commentableOn(screenFor(view, diff, file.since), says);
    const line = Line.of(at.side === 'new' ? 'RIGHT' : 'LEFT', at.line);
    return placeOf(drawn.at, path, linesAt(takes, at) ?? Lines.one(line));
  }
  const lines = threadLines(row);
  const place = placeOf(commit, row.path, undefined);
  return lines ? { ...place, lines: { start: null, end: lines.end } } : place;
}

/**
 * Keeps `words` as the draft at `place` in view `view`, after what it says: one that's closed, which
 * the status bar counts until the diff on screen has a place for it. Returns its box.
 */
export function keepWords(view: string, place: DraftPlaceRow, words: string): Box {
  const box = boxToWrite(view, place, 'review');
  const { composer } = box;
  const after = [box.state.text, words].filter((each) => each.trim() !== '').join('\n\n');
  if (composer) {
    composer.replace(0, composer.text.length, after);
    return box;
  }
  void box.rewrite(after);
  box.saveNow();
  box.away = true;
  replyingChanged(view);
  return box;
}

/**
 * Opens the box at `place` on a code block, `home`, in its popover, focused, as the reader asked
 * there, of two blocks drawn the same in `block`, with `draft` in it if it's new: one open
 * elsewhere comes here, as {@link openAt} brings it. Says whether it opened. Where the block can't
 * draw it, as on a line it holds out of sight, nothing is left open to come later: one new goes,
 * with what was saved of it, and one there before stays closed, its words its draft.
 */
export function openInBlock(
  view: string,
  home: Home,
  place: DraftPlaceRow,
  draft: string,
  block?: WritingBlock,
): boolean {
  const own = boxesOf(view);
  const key = draftAt(view, home, place)?.key ?? placeKey(nextAt(view, place));
  const had = own.has(key);
  if (openAt(view, undefined, home, place, 'review', draft, undefined, block)) return true;
  const box = own.get(key);
  if (!box || box.composer) return false;
  box.open = false;
  box.focusOnOpen = false;
  if (!had) {
    box.dropSave();
    own.delete(key);
    holdDropped(box);
    if (place.kind === 'edit') discard(box);
    else save(box, place, '', null);
  }
  replyingChanged(view);
  return false;
}

/**
 * Threads are about to show another way, which closes the boxes open in code. What it returns is
 * called once they do: those open again there, each as it was, with its cursor and its focus. Beside
 * lines one opens in a view: the one with focus, or else the one written in last.
 */
export function keepOpenAcross(): () => void {
  const open: { box: Box; kept: Kept | undefined; focused: boolean }[] = [];
  for (const own of views.values()) {
    for (const box of own.values()) {
      const { composer, drawnIn } = box;
      if (!composer || (drawnIn !== 'diff' && drawnIn !== 'block')) continue;
      const { focused } = box.state;
      const kept = { box: composer.keep(), focused, inputs: inputsSoFar() };
      open.push({ box, kept: drawnIn === 'diff' ? kept : undefined, focused });
    }
  }
  open.sort(
    (one, other) =>
      Number(other.focused) - Number(one.focused) || other.box.writtenAt - one.box.writtenAt,
  );
  return () => {
    const again = new Set<string>();
    for (const { box, kept, focused } of open) {
      const { view } = box;
      const gone = views.get(view)?.get(box.key) !== box || box.composer !== undefined;
      if (gone || box.laid || sentBoxes.has(box) || (besideLines() && again.has(view))) continue;
      again.add(view);
      box.open = true;
      box.kept = kept;
      if (!kept) box.wasOpen = true;
      box.focusOnOpen = !kept && focused;
    }
    for (const view of again) {
      reopen(view);
      replyingChanged(view);
    }
  };
}

/** A file's path in the base, for one the pull request renames. */
function previousOf(file: { path: string | null; old: string | null }): string | null {
  return file.path !== null && file.old !== null && file.old !== file.path ? file.old : null;
}

/**
 * The lines a suggested change in a comment on thread `row` of view `view` replaces, as its diff
 * shows them: the lines the thread is on, where they're the newer side's in the revision on
 * screen. Nothing elsewhere, as for an outdated thread, whose card has GitHub's own.
 */
export function replacedIn(view: string, row: ThreadRow): string | undefined {
  const { line, startLine, startSide, side, currentOn } = row;
  if (row.subject !== 'LINE' || row.outdated || line === null || side !== 'RIGHT') return undefined;
  if (startLine !== null && startSide !== null && startSide !== 'RIGHT') return undefined;
  const diff = writingDiff(view);
  const at = shownAt(view, row.id);
  if (!diff || !at || currentOn?.toLowerCase() !== diff.drawn().at.toLowerCase()) return undefined;
  return linesOf(diff, at.file, startLine ?? line, line);
}

/**
 * The lines a suggested change in box `box`'s text replaces: those it's on, as its diff shows them,
 * for a box on the newer side's lines in the revision on screen, or in a thread that is.
 */
export function replacedOf(box: Box): string | undefined {
  const { view } = box;
  const { place } = box.state;
  if (place.kind === 'reply' || (place.kind === 'edit' && place.thread !== null)) {
    const row = held.get(view).threads?.threads.find((each) => each.id === place.thread);
    return row && replacedIn(view, row);
  }
  if (place.kind !== 'thread' || place.lines === null) return undefined;
  const { start, end } = place.lines;
  if (end.side !== 'RIGHT' || (start !== null && start.side !== 'RIGHT')) return undefined;
  const diff = writingDiff(view);
  if (!diff) return undefined;
  const drawn = diff.drawn();
  if (place.commit.toLowerCase() !== drawn.at.toLowerCase()) return undefined;
  const file = drawn.files.find((each) => githubPath(each) === place.path);
  return file && linesOf(diff, file.id, start?.number ?? end.number, end.number);
}

/** File `file`'s newer lines `from` to `to` in `diff`, as one text: nothing where it has none. */
function linesOf(diff: WritingDiff, file: string, from: number, to: number): string | undefined {
  const lines = diff.lines({ file, side: 'new', from: Math.min(from, to), to: Math.max(from, to) });
  return lines.length === 0 ? undefined : lines.join('\n');
}

/** Why a key does nothing while the pull request it's in is still opening. */
export const OPENING = 'Opening pull request…';

/**
 * Why a key that acts in view `view`'s diff does nothing while the diff isn't drawn: the pull
 * request is still opening, or else `then`, what to do, as the diff isn't on screen.
 */
export function noDiff(view: string, then = 'Go to the diff first'): string {
  return (pullOf(view)?.shown ?? undefined) === undefined ? OPENING : then;
}

/** The command that comments on a line's file once the line took no comment. */
const ON_FILE_INSTEAD = 'comments.onFileInstead';

/** A line a comment was refused on, whose file `⏎` comments on while the note says so, `said`. */
let offered: { view: string; file: string; how: Send; said: string } | undefined;

/**
 * `c`, `C` or `s` in view `tab`'s diff, on `target`: opens a box under the cursor's line, or the
 * lines `v` selected, or on a header, on the file; `s` with the lines in a `suggestion` block.
 * Where GitHub takes no comment, it says so, and `⏎` comments on the file instead.
 *
 * It opens or says so before the next key. Main may not have said yet which lines take a comment:
 * then they're those the diff shows in the pull request's hunks. Where main finds that one of them
 * takes none, its box says so; where it finds one that does outside them, the box opens after all,
 * if the reader has done nothing since.
 */
export async function comment(
  tab: PullTab,
  target: LineTarget | HeaderTarget,
  how: Send,
  suggest = false,
): Promise<void> {
  const view = tab.id;
  const diff = writingDiff(view);
  if (!diff) return;
  knowPull(tab);
  const drawn = diff.drawn();
  const id = target.kind === 'header' ? target.file : target.at.file;
  const file = drawn.files.find((each) => each.id === id);
  const path = file && githubPath(file);
  if (!file || path === undefined) return;
  const screen = screenFor(view, diff, file.since);
  const numbering = numberingOf(drawn);
  const known = takenNow(view, diff, file, path);
  const asked = known
    ? Promise.resolve(known)
    : commentableOf(view, numbering, path, previousOf(file));
  const seen = known ? undefined : diff.hunks(file.id);
  let takes = known
    ? commentableOn(screen, known)
    : seen && commentableOn(screen, { kind: 'diff', hunks: [...seen] });
  if (!takes && !known && target.kind !== 'header') {
    // Its lines aren't in yet, so the diff can't say either.
    const commentable = await asked;
    // The reader moved on meanwhile, to another tab, or the diff to another push or start.
    if (!numbersAs(view, numbering)) return;
    takes = commentableOn(screen, commentable);
  }
  /** Opens a box at `place`, which main may yet say takes no comment, or the draft `meant`. */
  const open = (place: DraftPlaceRow, draft = '', meant?: Box): Box | undefined => {
    const box = openAt(view, diff, IN_DIFF, place, how, draft, undefined, undefined, meant);
    if (box && !known) askTaken(box, diff);
    return box;
  };
  if (target.kind === 'header') {
    if (takes && !takes.takesFileComment()) {
      refuse(UNCHANGED_FILE);
      return;
    }
    open(placeOf(drawn.at, path, undefined));
    return;
  }
  const on = linesAt(takes, target.at);
  if (!on) {
    if (takes && !takes.takesFileComment()) {
      refuse(UNCHANGED_FILE);
      return;
    }
    // Where main couldn't read the file's patch, it takes a comment on the file only.
    const said = takes ? NOT_IN_DIFF : NO_LINES;
    offered = { view, file: file.id, how, said };
    // Its button is the command's control, as `⏎` runs it.
    const instead = controlOf(ON_FILE_INSTEAD, target);
    refuse(
      said,
      instead && {
        label: instead.label,
        keys: instead.keys,
        onClick: () => void runControl(ON_FILE_INSTEAD, target),
      },
    );
    if (known || !seen) return;
    const inputs = inputsSoFar();
    const commentable = await asked;
    if (inputsSoFar() !== inputs || !numbersAs(view, numbering)) return;
    if (!linesAt(commentableOn(screen, commentable), target.at)) return;
    withdraw(said, '');
    offered = undefined;
    await comment(tab, target, how, suggest);
    return;
  }
  if (suggest && !takesSuggestion(on)) {
    refuse(NEW_SIDE_ONLY);
    return;
  }
  const place = placeOf(drawn.at, path, on);
  if (!suggest) {
    // On one line, with none selected, a draft closed on it opens: never for lines selected, nor
    // for a suggestion, which would replace that draft's lines.
    open(place, '', draftAt(view, IN_DIFF, place, 'line' in target.at));
    return;
  }
  const lines = {
    file: file.id,
    side: 'new' as const,
    from: Lines.first(on).number,
    to: on.end.number,
  };
  const block = suggestionBlock(diff.lines(lines));
  // In a box with no text yet the cursor goes inside the block, after its last line, in insert
  // mode; in one with text, the block goes after it.
  const end = block.lastIndexOf('\n');
  const box = open(place, block.slice(0, end));
  const composer = box?.composer;
  if (!composer) return;
  const { text } = composer;
  if (text === block.slice(0, end)) {
    box.base = block;
    composer.replace(text.length, text.length, block.slice(end));
    return;
  }
  const added = `${text.trim() === '' ? '' : '\n\n'}${block}`;
  // With nothing of the reader's in it yet, there still isn't.
  if (!hasWords(box)) box.base = `${text}${added}`;
  composer.replace(text.length, text.length, added);
  composer.focus();
}

/**
 * Has box `box`, opened in `diff` before it was known whether GitHub takes a comment there, say so
 * once main says it takes none ({@link checkTaken}).
 */
function askTaken(box: Box, diff: WritingDiff): void {
  const { view } = box;
  const { place } = box.state;
  const drawn = diff.drawn();
  const file =
    place.kind === 'thread'
      ? drawn.files.find((each) => githubPath(each) === place.path)
      : undefined;
  const path = file && githubPath(file);
  if (!file || path === undefined) return;
  const screen = screenFor(view, diff, file.since);
  const numbering = numberingOf(drawn);
  void commentableOf(view, numbering, path, previousOf(file)).then((commentable) => {
    // The lines main answered of may have other numbers by now.
    if (writingDiff(view) && !numbersAs(view, numbering)) return;
    checkTaken(box, commentableOn(screen, commentable));
  });
}

/**
 * Main said which comments the file of box `box` takes, `takes`, after the box opened on lines the
 * diff shows: where GitHub takes none there, the box says so, and offers its file. Nothing for one
 * gone, moved, or sent meanwhile, whose answer says so, nor where main can't tell.
 */
function checkTaken(box: Box, takes: CommentableLines | undefined): void {
  const { place, refusal } = box.state;
  if (!takes || boxesOf(box.view).get(box.key) !== box || place.kind !== 'thread') return;
  if (refusal || sendingNow(box.state)) return;
  if (!takes.takesFileComment()) box.set({ refusal: { kind: 'unchanged' } });
  else if (place.lines && !takesLines(takes, place.lines))
    box.set({ refusal: { kind: 'notInDiff' } });
}

/**
 * `⏎` just after a line refused a comment: a comment on its file instead. Says whether there was
 * an offer to take.
 */
export function takeOffer(tab: PullTab): boolean {
  const offer = offered;
  offered = undefined;
  if (offer?.view !== tab.id || notice()?.title !== offer.said) return false;
  withdraw(offer.said, '');
  void comment(tab, { kind: 'header', file: offer.file, side: 'new' }, offer.how);
  return true;
}

/**
 * Runs `then` once view `view`'s diff is next drawn, if the reader has done nothing by then. Returns
 * a function that calls it off.
 */
function onceDrawn(view: string, then: () => void): () => void {
  const asked = inputsSoFar();
  const stop = onDiffShown((drawn) => {
    if (drawn !== view) return;
    stop();
    // It's said before the diff has its threads, and with them what draws a box over the code.
    queueMicrotask(() => {
      if (inputsSoFar() === asked && writingDiff(view)) then();
    });
  });
  return stop;
}

/**
 * `c` on a file in the tree, by its key there: a box on the file under its header in the diff,
 * which shows the diff and the file at the top first.
 */
export async function commentOnFile(tab: PullTab, key: string): Promise<void> {
  const view = tab.id;
  showDiff(view);
  const diff = writingDiff(view);
  if (!diff) {
    // The diff comes on screen, and takes the comment once it's drawn, if the reader has done
    // nothing since.
    const opening = noDiff(view, '');
    if (opening !== '') {
      refuse(opening);
      return;
    }
    onceDrawn(view, () => void commentOnFile(tab, key));
    return;
  }
  const file = diff.drawn().files.find((each) => each.key === key);
  if (!file) {
    refuse('This file isn’t in this diff');
    return;
  }
  diff.toTop(file.id);
  await comment(tab, { kind: 'header', file: file.id, side: 'new' }, 'review');
}

/**
 * What changing box `box`'s lines works from, where they can change now: a new comment's box on
 * lines, open in its view's diff, not on its way nor maybe on GitHub, with what GitHub takes in its
 * file as main last said; otherwise why not, or `''` where nothing need be said, as for a box that
 * isn't on lines.
 */
interface Relining {
  readonly kind: 'diff';
  readonly box: Box;
  readonly diff: WritingDiff;
  readonly drawn: ReturnType<WritingDiff['drawn']>;
  readonly path: string;
  readonly takes: CommentableLines | undefined;
  readonly lines: Lines;
}

/**
 * What changing the lines of box `box`, a new comment's written on a code block of its overview,
 * works from, where they can change now: the block drawn, the box's home there, and the lines the
 * block shows on its lines' side. Its comment goes where those lines are at the head on screen, as
 * `c` on them places it: on those lines there, their file or the pull request, as its head says.
 */
interface BlockRelining {
  readonly kind: 'block';
  readonly box: Box;
  readonly writing: WritingBlock;
  readonly home: DraftHomeRow;
  /** The lines the block shows on the side its lines are on, in order. */
  readonly shown: readonly number[];
}

/**
 * A box as {@link Relining} has it, while main hasn't said yet which lines of its file, numbered as
 * `on` says, take a comment, as right after the diff starts elsewhere. `ask` asks it.
 */
interface Asking {
  readonly kind: 'asking';
  readonly on: Numbering;
  readonly ask: () => Promise<Commentable>;
}

/**
 * Box `box`'s lines as they can change now, or why they can't. With `own`, for a change asked for
 * before the box's comment was sent: the send waits for it, so it doesn't hold them.
 */
function reliningOf(box: Box, own = false): Relining | BlockRelining | Asking | string {
  const { view, state } = box;
  const { place } = state;
  if (!box.composer) return '';
  if (box.drawnIn === 'block') return blockReliningOf(box);
  if (place.kind !== 'thread' || place.lines === null || box.drawnIn !== 'diff') return '';
  const why = own && sendsWaiting.has(box) ? undefined : heldWhere(box);
  if (why !== undefined) return why;
  const diff = writingDiff(view);
  if (!diff) return '';
  const drawn = diff.drawn();
  if (place.commit.toLowerCase() !== drawn.at.toLowerCase()) return '';
  const file = drawn.files.find((each) => githubPath(each) === place.path);
  if (!file) return '';
  const answer = takenNow(view, diff, file, place.path);
  if (!answer) {
    const on = numberingOf(drawn);
    const ask = () => commentableOf(view, on, place.path, previousOf(file));
    return { kind: 'asking', on, ask };
  }
  const takes = commentableOn(screenFor(view, diff, file.since), answer);
  const { start, end } = place.lines;
  const last = Line.of(end.side, end.number);
  const lines = start ? Lines.range(Line.of(start.side, start.number), last) : Lines.one(last);
  return { kind: 'diff', box, diff, drawn, path: place.path, takes, lines };
}

/**
 * Box `box`'s lines on its code block as they can change now, or why they can't: a new comment's,
 * on any place, not a reply's or an edit's, which are in a thread.
 */
function blockReliningOf(box: Box): BlockRelining | string {
  const { home } = box;
  if (home.kind !== 'block' || inThread(box.state.place) !== undefined) return '';
  const why = heldWhere(box);
  if (why !== undefined) return why;
  // The block it's drawn in, of blocks drawn the same: the lines it shows, and its own place names.
  const writing = blockDrawn(box.view, keyOfBlock(home.block), box.drawnBlock);
  if (!writing) return '';
  const { at } = home.block;
  return { kind: 'block', box, writing, home: home.block, shown: writing.lines(at.side) };
}

/**
 * Why box `box`'s comment can't go elsewhere now, if it can't: it's being sent, or main marked it
 * sent and nobody knows yet whether GitHub has it. Moved then, it would leave a draft that says it
 * was sent where it was, and could post twice.
 */
function heldWhere(box: Box): string | undefined {
  if (sendingNow(box.state) || drawing.has(box)) return 'Sending…';
  return box.sentMark || box.state.sending === 'unknown' ? CHECK_FIRST : undefined;
}

/** Where the lines of the box being relined in the diff go as they change `how`, or why they can't. */
function changedInDiff(relining: Relining, how: LinesChange): Lines | string {
  const lines = changedLines(relining.takes, relining.lines, how);
  if (typeof lines === 'string') return lines;
  return draftThere(relining, lines) ?? lines;
}

/** Why a box being relined can't go on `lines`: another draft is on them. */
function draftThere({ box, drawn, path }: Relining, lines: Lines): string | undefined {
  const other = boxesOf(box.view).get(placeKey(placeOf(drawn.at, path, lines)));
  const there = other !== undefined && other !== box;
  return there && (other.composer !== undefined || other.state.text.trim() !== '')
    ? draftOn(lines)
    : undefined;
}

/**
 * The code block lines box `box`'s lines go on as they change `how`, within those the block
 * shows, or why they can't: as in the diff, not onto a line another box of the block is on, and
 * not where its comment would go on a place another draft is on, where Lo knows that yet.
 */
function changedFromBlock(relining: BlockRelining, how: LinesChange): BlockSpan | string {
  const at = changedOnBlock(relining.shown, relining.home.at, how);
  return typeof at === 'string' ? at : (blockRefusal(relining, at) ?? at);
}

/**
 * Why the box being relined can't go on its block's lines `at`, if it can't: another box of the
 * block is on their last line, or its comment would go where another draft is, where Lo knows
 * where it goes yet.
 */
function blockRefusal(relining: BlockRelining, at: BlockSpan): string | undefined {
  const goes = blockGoesNow(relining, at);
  return goes ? clashOf(relining, goes) : drawnThere(relining, at);
}

/**
 * Why a box being relined on a code block can't go on its lines `at`: the block draws one box on a
 * line, and another is on their last, open or kept with words in it. It names that one's lines.
 */
function drawnThere({ box, home }: BlockRelining, at: BlockSpan): string | undefined {
  const spot = spotOf({ kind: 'block', block: { ...home, at } }, box.state.place);
  for (const each of boxesOf(box.view).values()) {
    if (each === box || (each.composer === undefined && each.state.text.trim() === '')) continue;
    if (spotOf(each.home, each.state.place) !== spot) continue;
    return draftOn(linesOfBlock(each.home.kind === 'block' ? each.home.block.at : at));
  }
  return undefined;
}

/** Where a comment written on a code block's lines goes, as `c` on them places it. */
interface BlockGoes {
  readonly place: DraftPlaceRow;
  /** What numbers its lines. */
  readonly numbered: Numbering;
  /** Its draft's home: the lines, and why the comment isn't on them where it isn't. */
  readonly home: DraftHomeRow;
}

/**
 * Where a comment on lines `at` of the block in `relining` goes, as `c` on them places it: at
 * `onHead` on `head`, where `commentable` says which lines there take one.
 */
function blockGoes(
  { writing, home }: BlockRelining,
  at: BlockSpan,
  head: string,
  onHead: CommentOnHead,
  commentable: Commentable,
): BlockGoes {
  const { from } = writing.block;
  const screen = from === null ? Screen.full(head) : Screen.replayed(from, head);
  const goes = blockComment(onHead, commentableOn(screen, commentable));
  const place =
    goes.kind === 'pull'
      ? ON_PULL
      : placeOf(head, onHead.path, goes.kind === 'lines' ? goes.lines : undefined);
  const numbered = numberingOn(writing.block, head);
  const numbers = startIn(writing.block, at.side);
  const row = { ...home, ...numbers, at, why: whyOf(goes), head: head.toLowerCase() };
  return { place, numbered, home: row };
}

/**
 * Where a comment on lines `at` of the block in `relining` goes, if Lo knows yet: it knows once
 * it's worked out how the file changed since the block's revision, and which lines take a comment
 * at the head, as it has for the lines `c` was pressed on.
 */
function blockGoesNow(relining: BlockRelining, at: BlockSpan): BlockGoes | undefined {
  const { view } = relining.box;
  const { home } = relining;
  const head = pullOf(view)?.shown ?? undefined;
  if (head === undefined) return undefined;
  const onHead = commentOnHeadNow(view, home.commit, home.path, at);
  if (!onHead) return undefined;
  const commentable = takenOnBlock(view, relining.writing.block, head, onHead);
  return commentable && blockGoes(relining, at, head, onHead, commentable);
}

/**
 * Where a comment on lines `at` of the block in `relining` goes, once Lo has worked it out: none
 * where another push came meanwhile.
 */
async function blockGoesLater(
  relining: BlockRelining,
  at: BlockSpan,
): Promise<BlockGoes | undefined> {
  const { view } = relining.box;
  const { home } = relining;
  const head = pullOf(view)?.shown ?? undefined;
  if (head === undefined) return undefined;
  const onHead = await commentOnHead(view, home.commit, home.path, at);
  const commentable = await takenOnBlockLater(view, relining.writing.block, head, onHead);
  if (pullOf(view)?.shown !== head) return undefined;
  return blockGoes(relining, at, head, onHead, commentable);
}

/**
 * Why the box being relined can't go where `goes` says: another draft is on that place, or another
 * box of the block is on the last of its lines.
 */
function clashOf(relining: BlockRelining, goes: BlockGoes): string | undefined {
  const { box } = relining;
  const other = boxesOf(box.view).get(placeKey(goes.place));
  const taken =
    other !== undefined &&
    other !== box &&
    (other.composer !== undefined || other.state.text.trim() !== '');
  return taken ? draftOnPlace(goes.place) : drawnThere(relining, goes.home.at);
}

/**
 * A box whose lines on its code block went before Lo knew where its comment goes on them: the home
 * it had where that was last known, which it goes back to if its comment can't go there, and the
 * answer that's waited for, the last change's.
 */
interface Placing {
  readonly settled: DraftHomeRow;
  /** What its head said there. */
  readonly where: BoxWhere | undefined;
  /**
   * Whether it's only opened, on lines Lo takes to be its own until it knows. Its comment was never
   * anywhere to go back to, so where there's a draft already, it's another comment there.
   */
  readonly opened: boolean;
  done: Promise<void>;
}

/** Each box whose lines on its code block went before Lo knew where its comment goes. */
const placings = new WeakMap<Box, Placing>();

/**
 * Changes the lines of box `box`, on a code block, to those `change` gives for them as they are
 * now, or says why it can't. The box goes to them at once. Its comment goes where `c` on them
 * places it, at once where Lo knows that, else once it's worked it out; where it then can't go, as
 * another draft is there, the box goes back to the lines it was on, and a toast says why. A key
 * pressed twice moves the lines twice.
 */
function reliningOnBlock(box: Box, change: (relining: BlockRelining) => BlockSpan | string): void {
  const relining = reliningOf(box);
  if (typeof relining === 'string' || relining.kind !== 'block') {
    if (relining !== '' && typeof relining === 'string') refuse(relining);
    return;
  }
  const at = change(relining);
  if (typeof at === 'string') {
    if (at !== '') refuse(at);
    return;
  }
  const goes = blockGoesNow(relining, at);
  if (!goes) {
    placeLater(relining, at);
    return;
  }
  const why = clashOf(relining, goes);
  if (why !== undefined) {
    refuse(why);
    return;
  }
  if (box.composer?.move(blockAt(relining.writing, goes.home))) landOnBlock(box, goes);
}

/**
 * Moves the box being relined to its block's lines `at` before Lo knows where its comment goes on
 * them, and places its comment once it does, as {@link reliningOnBlock} says. Meanwhile its comment
 * is where it was, and a send waits for it; its bracket is on the new lines, and its head names
 * them as the block does.
 */
function placeLater(relining: BlockRelining, at: BlockSpan): void {
  const { box, writing } = relining;
  const { composer } = box;
  if (!composer) return;
  const before = placings.get(box);
  const settled = before?.settled ?? relining.home;
  const where = before ? before.where : box.state.where;
  const opened = before?.opened ?? false;
  const lines: DraftHomeRow = { ...relining.home, at };
  if (!composer.move(blockAt(writing, lines))) return;
  box.home = { kind: 'block', block: lines };
  box.set({ where: blockLinesWhere(lines) });
  settleLater({ ...relining, home: lines }, { settled, where, opened });
}

/**
 * Places the comment of the box in `relining`, on its block's lines already, once Lo knows where it
 * goes on them, as {@link placeLater} says, with `from` where it was.
 */
function settleLater(relining: BlockRelining, from: Omit<Placing, 'done'>): void {
  const { box, home: lines } = relining;
  const { view } = box;
  const { at } = lines;
  const { settled, opened } = from;
  const placing: Placing = { ...from, done: Promise.resolve() };
  placings.set(box, placing);
  markDrafts(view);
  placing.done = blockGoesLater(relining, at)
    // Where Lo couldn't work it out, it goes back.
    .catch((error: unknown) => {
      console.error("Lo couldn't follow a comment's lines to the head:", error);
      return undefined;
    })
    .then((found) => {
      // Another change, or one Lo could place at once, came after it.
      if (placings.get(box) !== placing) return;
      placings.delete(box);
      // Where it is already, it's the same one of the comments there.
      const { place } = box.state;
      const same = found && samePlace(found.place, place);
      const goes = found && {
        ...found,
        place: same ? place : opened ? freeAt(box, found.place) : found.place,
      };
      // Gone meanwhile, discarded or moved to its file: nothing of it comes back.
      if (boxesOf(view).get(box.key) !== box) return;
      const here = box.home.kind === 'block' && box.home.block === lines;
      if (!here) return;
      // It opened as if its lines took a comment, and they don't: with nothing written in it yet,
      // it's the draft that's where its comment goes, if there is one, as if Lo had known.
      if (goes && !same && opened && box.state.focused && !hasWords(box)) {
        const there: Home = { kind: 'block', block: goes.home };
        const meant = draftAt(view, there, goes.place, false, box);
        if (meant && hasWords(meant)) {
          const { primary } = box.state;
          const says = whereOf(view, goes.home, goes.place);
          openAt(view, undefined, there, goes.place, primary, '', says, box.drawnBlock, meant);
          return;
        }
      }
      // A send waiting for this answer holds the box from all but the answer.
      const holds = sendsWaiting.has(box) ? undefined : heldWhere(box);
      const why =
        goes === undefined
          ? notFollowed(linesOfBlock(at), headName(view))
          : (holds ?? (opened ? undefined : clashOf(relining, goes)));
      // Its comment goes there, whether or not the box is still open.
      if (goes && why === undefined) {
        landOnBlock(box, goes);
        return;
      }
      // Back where it was, its draft's home, its head and its bracket with it, in the block it's
      // drawn in now.
      box.home = { kind: 'block', block: settled };
      box.set({ where: placing.where });
      const drawn =
        box.drawnIn === 'block' ? blockDrawn(view, keyOfBlock(settled), box.drawnBlock) : undefined;
      if (drawn) box.composer?.move(blockAt(drawn, settled));
      const text = box.composer?.text ?? box.state.text;
      if (text.trim() !== '') save(box, box.state.place, text, settled);
      markDrafts(view);
      if (why) remark(why);
    })
    .catch((error: unknown) => {
      console.error("Lo couldn't change a comment's lines:", error);
    })
    // Its answer's in, whatever it was: a send waiting for it goes on.
    .finally(() => {
      if (placings.get(box) === placing) placings.delete(box);
    });
}

/**
 * What the head of a box moved to its block's lines `home` says while Lo works out where its
 * comment goes on them: those lines, as the block names them, and no revision, as which one its
 * comment goes on isn't known yet.
 */
function blockLinesWhere(home: DraftHomeRow): BoxWhere {
  return { head: lineRefText({ lines: linesOfBlock(home.at) }) };
}

/** The name of view `view`'s head on screen, "r2", while there is one. */
function headName(view: string): string | undefined {
  const head = pullOf(view)?.shown ?? undefined;
  return head === undefined ? undefined : revisionName(view, head);
}

/**
 * Box `box`, moved on its code block to the lines `goes` has, takes where its comment goes there:
 * its place, its head's words, and its draft, saved there before it leaves its old place, its home
 * the new lines. A screen reader hears the new words.
 */
function landOnBlock(box: Box, { place, numbered, home }: BlockGoes): void {
  const { view, composer } = box;
  placings.delete(box);
  const was = box.state.place;
  const old = box.key;
  const key = placeKey(place);
  // It's there already, as where it opened before Lo knew for sure.
  if (old === key && JSON.stringify(homeRow(box.home)) === JSON.stringify(home)) return;
  const own = boxesOf(view);
  if (old !== key) {
    // An empty box there gives way: closed, which nothing shows, or the timeline's own.
    const empty = own.get(key);
    empty?.dropSave();
    if (empty) takeAway(empty, 'dismiss');
    own.delete(old);
    box.key = key;
    own.set(key, box);
  }
  box.home = { kind: 'block', block: home };
  box.numbered = numbered;
  box.set({ place, where: whereOf(view, home, place) });
  // Its draft is saved at its new place, then leaves its old one, which main may still name until
  // it hears. Where its place stays, its text is saved even when there's none, so a draft it
  // emptied doesn't stay.
  box.dropSave();
  dropped.get(view)?.delete(key);
  const text = composer?.text ?? box.state.text;
  if (old !== key) goesElsewhere(box);
  if (old === key || text.trim() !== '') save(box, place, text, home);
  if (old !== key) {
    save(box, was, '', null);
    holdDroppedAt(view, old);
  }
  markDrafts(view);
  replyingChanged(view);
  tell(box.state.where?.head ?? whereText(place));
}

/**
 * Changes box `box`'s lines `how`, as its lines button's menu and its keys do: see
 * {@link moveTo}. Where they can't change that way, it says why.
 */
export function changeLines(box: Box, how: LinesChange): void {
  if (box.drawnIn === 'block') {
    reliningOnBlock(box, (relining) => changedFromBlock(relining, how));
    return;
  }
  relineInDiff(box, (relining) => changedInDiff(relining, how));
}

/**
 * The last change to each box's lines in the diff that waits for main to say which lines take a
 * comment, done once it is. Gives why one of them couldn't be, where nothing has said it: a send
 * waits for them, so its box does.
 */
const relinings = new WeakMap<Box, Promise<string | undefined>>();

/**
 * Moves box `box`, on lines of the diff, to those `change` gives for them as they are then, or says
 * why it can't. That's now, where main has said which lines take a comment, else once it has, each
 * change after those asked for before it. A box that's gone by then changes nothing.
 */
function relineInDiff(box: Box, change: (relining: Relining) => Lines | string): void {
  const relining = reliningOf(box);
  const before = relinings.get(box);
  if (typeof relining === 'string' || (!before && relining.kind === 'diff')) {
    const why = relineAs(relining, change);
    if (why !== undefined && why !== '') refuse(why);
    return;
  }
  const done = (async () => {
    const first = await before;
    const why = relineAs(await onceTaken(box), change);
    if (why === undefined) return first;
    if (sendsWaiting.has(box)) return first ?? (why === '' ? UNMOVED : why);
    if (why !== '') refuse(why);
    return first;
  })()
    .catch((error: unknown) => {
      console.error("Lo couldn't change a comment's lines:", error);
      return UNMOVED;
    })
    .finally(() => {
      if (relinings.get(box) === done) relinings.delete(box);
    });
  relinings.set(box, done);
}

/**
 * {@link relineInDiff}, of a box as `relining` has it. Gives why it didn't move, if it didn't: `''`
 * where nothing need be said.
 */
function relineAs(
  relining: Relining | BlockRelining | string,
  change: (relining: Relining) => Lines | string,
): string | undefined {
  if (typeof relining === 'string') return relining;
  if (relining.kind === 'block') return '';
  const lines = change(relining);
  if (typeof lines === 'string') return lines;
  return moveTo(relining, lines) ? undefined : UNMOVED;
}

/**
 * Box `box`'s lines as they can change once main has said which lines take a comment, or why they
 * can't, as where main couldn't tell.
 */
async function onceTaken(box: Box): Promise<Relining | BlockRelining | string> {
  let asked: Numbering | undefined;
  let relining = reliningOf(box, true);
  while (typeof relining !== 'string' && relining.kind === 'asking') {
    // The diff can start elsewhere again meanwhile, which asks again.
    if (asked && sameNumbers(asked, relining.on)) return NO_LINES;
    asked = relining.on;
    await relining.ask();
    relining = reliningOf(box, true);
  }
  // Still open, but its diff has gone from the screen, or shows another push.
  return relining === '' && box.open ? UNMOVED : relining;
}

/**
 * The reader dragged an end of box `box`'s lines in the gutter, to make them `at`: they're the
 * lines a comment on `at` goes on, as GitHub takes it, where they can be; else the box stays where
 * it was, and it says why.
 */
export function dragLines(box: Box, at: Place | Span): void {
  if (box.drawnIn === 'block') {
    reliningOnBlock(box, (relining) => {
      const span: BlockSpan =
        'line' in at
          ? { side: at.side, from: at.line, to: at.line }
          : { side: at.side, from: Math.min(at.from, at.to), to: Math.max(at.from, at.to) };
      const { shown, home } = relining;
      // Lines the block doesn't show on the box's side aren't the block's to give.
      if (span.side !== home.at.side || !shown.includes(span.from) || !shown.includes(span.to)) {
        return '';
      }
      return blockRefusal(relining, span) ?? span;
    });
    return;
  }
  relineInDiff(box, (relining) => {
    const lines = linesAt(relining.takes, at);
    return lines ? (draftThere(relining, lines) ?? lines) : NOT_IN_DIFF;
  });
}

/**
 * Moves the box being relined to `lines`, as it is: the diff moves it under their last line, and
 * its draft goes with it, to its new place, with its text, its uploads and how it's open. Nothing
 * stays under its old place. A suggestion block whose text is still the old lines' is written
 * again from the new lines, as no step of the box's undo; one the reader changed is left. A screen
 * reader hears the new words. Says whether it's there now: not where the diff doesn't draw them.
 */
function moveTo(relining: Relining, lines: Lines): boolean {
  const { box, diff, drawn, path } = relining;
  const { view, composer } = box;
  const was = box.state.place;
  const place = placeOf(drawn.at, path, lines);
  const key = placeKey(place);
  if (key === box.key) return true;
  const at = boxAt(drawn, screenFor(view, diff, false), place)?.at;
  if (!composer || !at || 'thread' in at || !('side' in at)) return false;
  const before = suggestionOf(diff, at, relining.lines);
  if (!composer.move(at)) return false;
  const own = boxesOf(view);
  const old = box.key;
  // An empty box closed there, which nothing shows, gives way.
  own.get(key)?.dropSave();
  own.delete(old);
  box.key = key;
  own.set(key, box);
  box.numbered = numberingOf(drawn);
  box.set({ place });
  box.dropSave();
  if (before !== undefined) {
    const { text } = composer;
    const from = text.indexOf(before);
    const after = suggestionOf(diff, at, lines);
    if (from >= 0 && after !== undefined && after !== before) {
      box.base = box.base.replace(before, () => after);
      composer.replace(from, from + before.length, after, false);
    }
  }
  // Its draft is saved at its new place, then leaves its old one, which main may still name until
  // it hears.
  dropped.get(view)?.delete(key);
  goesElsewhere(box);
  if (composer.text.trim() !== '') save(box, place, composer.text, homeRow(box.home));
  save(box, was, '', null);
  holdDroppedAt(view, old);
  markDrafts(view);
  replyingChanged(view);
  tell(whereText(place));
  return true;
}

/**
 * The `suggestion` block a box on `at` would open with for `lines`, from the diff's newer lines:
 * nothing for lines not all on the newer side, which take no suggestion.
 */
function suggestionOf(diff: WritingDiff, at: Place | Span, lines: Lines): string | undefined {
  if (!takesSuggestion(lines)) return undefined;
  const span = {
    file: at.file,
    side: 'new' as const,
    from: Lines.first(lines).number,
    to: lines.end.number,
  };
  return suggestionBlock(diff.lines(span));
}

/**
 * A command that changes a new comment's lines `how`, from its box, as its lines button's menu
 * and its keys do: dimmed, with why, where they can't change that way.
 */
export function changingLines(how: LinesChange): Handler<LinesTarget> {
  return {
    run(target) {
      const box = boxNamed(target.box);
      if (box) changeLines(box, how);
    },
    enabled(target) {
      const box = boxNamed(target.box);
      if (!box) return 'The comment box has closed.';
      const relining = reliningOf(box);
      if (typeof relining === 'string') return relining;
      // It waits for main to say which lines take a comment.
      if (relining.kind === 'asking') return true;
      const lines =
        relining.kind === 'block' ? changedFromBlock(relining, how) : changedInDiff(relining, how);
      return typeof lines === 'string' ? lines : true;
    },
    listed: (target) => linesChange(target.box),
  };
}

/**
 * Whether box `id`'s lines can change, its head's words a button: a new comment's on lines, open
 * in the diff, or any new comment's open in a code block, which is on the block's lines wherever
 * it goes.
 */
export function linesChange(id: string): boolean {
  const box = boxNamed(id);
  if (!box) return false;
  // One held where it is, as while it's sent, still has its button, its rows dimmed with why.
  const relining = reliningOf(box);
  return typeof relining !== 'string' || relining !== '';
}

/**
 * Boxes whose comment's tree is being made as they're sent, or whose send waits for where their
 * lines go: held, as one on its way is, from the send, so nothing their notes offer, nor "Discard
 * draft", nor a second send, takes them meanwhile.
 */
const drawing = new WeakSet<Box>();

/**
 * Boxes whose send waits for where their lines on a code block go, which changed before Lo knew:
 * held from the press, as one on its way is, however long that takes, so nothing typed after it
 * goes in the comment, and no key, drag, "Move comment to file", "Discard draft" or second send
 * takes them meanwhile. The answer they wait for still places them.
 */
const sendsWaiting = new WeakSet<Box>();

/**
 * Where box `box`, on a code block's lines, says its comment goes: those lines, and why it isn't on
 * them where it isn't. While Lo works out where lines it was just moved to are, it names only them.
 */
function saysOf(box: Box): string | undefined {
  if (box.home.kind !== 'block') return undefined;
  const { at, why } = box.home.block;
  return JSON.stringify([at.side, at.from, at.to, box.state.where?.why === undefined ? null : why]);
}

/**
 * How long a box's comment waits for its tree as it's sent, at most, before it goes and is drawn
 * without it: only where its typing didn't pause for long enough to have it made ahead.
 */
const TREE_WAIT = 50;

/** Each box whose comment is sent, until main has it: once Lo knows where it goes, and has its tree. */
const handing = new Map<Box, Promise<void>>();

/** How long a tab's closing waits for what's sent from it to reach main, at most. */
const LEAVE_WAIT = 300;

/** What view `view`'s closing waits for, so a comment sent just before still goes: main has it. */
export function leavingFrom(view: string): Promise<void> | undefined {
  const own = views.get(view)?.values() ?? [];
  // One that waits for a file can take minutes: it doesn't go from a tab that closed.
  const waits = [...own].flatMap((box) => (box.state.uploading ? [] : (handing.get(box) ?? [])));
  return waits.length === 0 ? undefined : within(Promise.all(waits), LEAVE_WAIT);
}

/** Settles once `work` does, or `ms` have passed, whichever is first. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether box `box`'s comment can go now: it isn't on its way, it has text, and its view can write.
 * With `own`, the send asking holds it, which doesn't count. What's left of an upload that didn't
 * finish is cleared from it first: that never goes to GitHub, nor holds the comment back.
 */
function sendable(box: Box, own = false): boolean {
  const { view } = box;
  const state = own ? { ...box.state, busy: false } : box.state;
  if (sendingNow(state)) return false;
  clearStranded(box);
  // Sent before, and nobody knows whether it posted: it's looked up first ("Check again").
  if (box.state.sending === 'unknown') return false;
  const { text } = box.state;
  return text.trim() !== '' && offline(view) === undefined && canWrite(view) === true;
}

/**
 * Lets go box `box`, held from its send's press, where its comment can't go after all: one still
 * among its view's boxes says `why`, as a send main refused does, where it doesn't say it already.
 */
function letGo(box: Box, why = unsent(box.view)): void {
  const here = boxesOf(box.view).get(box.key) === box;
  const waited = box.state.uploading;
  box.set({ busy: false, uploading: false, refusal: here ? why : undefined });
  // Main has it as one that waits for a file.
  if (here && waited) keepNow(box);
}

/**
 * Why nothing sends for view `view` now, as a send main refused would say it: its account is
 * signed out, it's in a layer of a stack, or GitHub gives it no answer, in the reason the guide
 * gives that cause ("Offline.", "GitHub didn’t respond."), or the chip's words where it has none;
 * or it isn't read yet as its account. Nothing for any other reason, which the box says itself.
 */
function unsent(view: string): Refusal | undefined {
  if (pullOf(view)?.acting?.kind !== 'account') return { kind: 'signIn' };
  if (runOf(view)) return { kind: 'run' };
  const connection = pullOf(view)?.connection;
  if (connection?.kind !== 'offline') {
    const why = offline(view);
    return why === undefined ? undefined : { kind: 'github', message: why };
  }
  const { cause } = connection;
  return { kind: 'github', message: explain(cause) ?? `${offlineLabel(cause)}.` };
}

/**
 * Sends `box` as its keys or its buttons ask, but nothing pressed as it comes back by itself: that was
 * for its text as it was, and what's back may lack the last words.
 */
export function pressedSend(box: Box, how: Send): void {
  if (box.tooSoon?.() === true) return;
  void send(box, how);
}

/**
 * Sends a box's text into the review, or `now`, as the button pressed says: an edit's saves it over
 * the comment, either way.
 */
export async function send(box: Box, how: Send): Promise<void> {
  if (box.state.ahead !== undefined) {
    refuse(NOT_THERE_YET);
    return;
  }
  if (!sendable(box) || drawing.has(box)) return;
  takeAsWritten(box);
  // Its text is what it was at the press, and the next key is for what's around it.
  const had = box.state.focused;
  box.composer?.freeze(true);
  box.handed = had ? { to: document.activeElement, inputs: inputsSoFar() } : undefined;
  let resolve!: () => void;
  const waits = new Promise<void>((done) => {
    resolve = done;
  });
  handing.set(box, waits);
  const handed = () => {
    if (handing.get(box) === waits) handing.delete(box);
    resolve();
  };
  try {
    await sendOn(box, how, handed);
  } finally {
    handed();
  }
  // Refused before main took it, main hasn't heard that it was pressed.
  const here = !isGone(box) && boxesOf(box.view).get(box.key) === box;
  if (here && box.untold !== undefined && box.notSent && hasWords(box)) keepNow(box);
}

/**
 * Box `box`'s comment is pressed to go: its text is the reader's from here on, though it's still the
 * one it started from, and main keeps it as theirs before anything else, whatever becomes of it. An
 * edit's still what GitHub has isn't: there's nothing in it to lose, and main saves over what it
 * started from.
 */
function takeAsWritten(box: Box): void {
  if (box.base === '' || box.state.place.kind === 'edit') return;
  box.base = '';
  keepNow(box);
}

/**
 * Names box `box`'s send, as it's pressed to go as `how` says, for the comment GitHub makes of it:
 * by the name returned.
 */
function nameSend(box: Box, how: Send): string {
  const name = crypto.randomUUID();
  pressedAs(box, how);
  box.sends += 1;
  box.send = name;
  box.wentAt = Date.now();
  box.over = textsOver(box);
  box.sentAt = undefined;
  box.copy = undefined;
  box.editedAt = undefined;
  return name;
}

/** Notes that box `box`'s comment was pressed to go as `how` says, and whether that joins the review. */
function pressedAs(box: Box, how: Send): void {
  box.lastHow = how;
  box.pressed = true;
  box.joins = how === 'review' || joinsPending(box.view);
  box.untold = goesOf(box);
}

/**
 * Box `box`'s draft goes from its place to one main has none at: what its comment was pressed to go in
 * goes with it.
 */
function goesElsewhere(box: Box): void {
  box.untold = box.pressed ? goesOf(box) : undefined;
}

/** Each box whose comment waits for a file still on its way into it, with what gives up the wait. */
const awaiting = new Map<Box, () => void>();

/**
 * Has box `box`'s comment, pressed to go as `how` says, wait for its files still on their way in,
 * drawn as the comment it is from the press. Gives the name it goes by once each is in its text, or
 * nothing where it can't go: one didn't attach, where it goes changed or it can't go now, as
 * offline, which its box says, open again; or the reader took it back ({@link takeBack}).
 */
async function filesFor(box: Box, how: Send): Promise<string | undefined> {
  const { view } = box;
  const said = saysOf(box);
  const name = nameSend(box, how);
  const back = new Promise<'back'>((resolve) => awaiting.set(box, () => resolve('back')));
  const files = filesIn(box);
  box.set({ busy: true, uploading: true, refusal: undefined });
  // Saved as it is, in case it doesn't go: main keeps that it waits, too.
  keepNow(box);
  const all = await Promise.race([files, back]);
  if (all === 'back') return undefined;
  awaiting.delete(box);
  const here = boxesOf(view).get(box.key) === box;
  if (here && !(all && saysOf(box) === said)) {
    letGo(box, { kind: all ? 'elsewhere' : 'notAttached' });
    return undefined;
  }
  // Gone meanwhile, as discarded, or it can't go now.
  if (!here || !sendable(box, true)) {
    letGo(box);
    return undefined;
  }
  return name;
}

/** Has main keep box `box`'s text now, as it stands. */
function keepNow(box: Box): void {
  box.dropSave();
  save(box, box.state.place, box.state.text, homeRow(box.home));
}

/**
 * Box `box`'s comment, if it waits for a file, doesn't go: it's a draft again, its files still on
 * their way in.
 */
function stopWaiting(box: Box): void {
  const giveUp = awaiting.get(box);
  if (!giveUp) return;
  awaiting.delete(box);
  giveUp();
  box.set({ busy: false, uploading: false });
  keepNow(box);
}

/** View `view`'s box whose comment, `id` as it's drawn, or an edit of `id`, waits for a file. */
function awaitingAs(view: string, id: string): Box | undefined {
  return [...awaiting.keys()].find((box) => {
    const { place } = box.state;
    const own = place.kind === 'edit' ? place.comment === id : sentId(box.send ?? '') === id;
    // One on the pull request itself is drawn by its box.
    return box.view === view && (own || sentId(box.id) === id);
  });
}

/**
 * The comments pressed on each view to go in the reader's pending review, and the edits, that aren't
 * on their way, nor known to have gone.
 */
export const missed = tabState<readonly Missed[]>(() => []);

/** Whether box `box`'s comment, as it was pressed last, goes in the reader's pending review. */
function goesInReview({ joins, state: { place } }: Box): boolean {
  return joins && (place.kind === 'thread' || place.kind === 'reply');
}

/** What box `box`'s comment, as it was pressed last, goes in, as main keeps it. */
function goesOf(box: Box): GoesIn {
  return goesInReview(box) ? 'review' : 'alone';
}

/** What's {@link missed} of box `box`, if anything is. */
function missedOf(box: Box): Missed | undefined {
  const { notSent } = box;
  const { place } = box.state;
  if (!notSent || !hasWords(box)) return undefined;
  if (place.kind === 'edit') return { edit: place.comment, ...notSent };
  return goesInReview(box) ? { edit: undefined, ...notSent } : undefined;
}

/** Notes what's {@link missed} on view `view`, as a box of its changes. */
function missedChanged(view: string): void {
  const now = [...(views.get(view)?.values() ?? [])].flatMap((box) => missedOf(box) ?? []);
  if (JSON.stringify(now) !== JSON.stringify(missed.get(view))) missed.set(view, now);
}

/**
 * The first of view `view`'s boxes whose comment, or whose edit of one, is among `ids`, by the IDs a
 * review showed them by, and isn't sent.
 */
export function unsentAmong(view: string, ids: readonly string[]): Box | undefined {
  return [...(views.get(view)?.values() ?? [])].find(
    (box) => ids.includes(drawnBy(box)) && box.notSent !== undefined,
  );
}

/** The ID box `box`'s comment is drawn by, as it was sent last, or an edit's comment's own. */
function drawnBy(box: Box): string {
  const { place } = box.state;
  return place.kind === 'edit' ? place.comment : sentId(box.send ?? '');
}

/** Whether comment `id`, as view `view` draws it, or an edit of it, waits for a file to upload. */
export function waitsForFile(view: string, id: string): boolean {
  return awaitingAs(view, id) !== undefined;
}

/**
 * Takes back the comment `id`, as view `view` draws it, or the edit of it, that waits for a file to
 * upload: nothing of it has gone, and its box is open again, focused, with its text, its files still
 * on their way in. Says whether there was one.
 */
export function takeBack(view: string, id: string): boolean {
  const box = awaitingAs(view, id);
  if (!box) return false;
  // It's as the reader asked, so a review isn't missing it.
  box.pressed = false;
  box.untold = null;
  stopWaiting(box);
  showDraft(box);
  return true;
}

/** {@link send}, of box `box`, which can go: calls `handed` once main has been asked to send it. */
async function sendOn(box: Box, how: Send, handed: () => void): Promise<void> {
  const { view } = box;
  // Held from the press, where it waits for where its lines go.
  const waits = relinings.has(box) || placings.has(box);
  // Lo doesn't know for sure yet where its comment goes, as on a code block's lines it just opened
  // on or moved to: it's held until Lo does, as it's on its way, its text as it was at the press. It
  // goes where the box said as it was pressed, or not at all. In the diff, a change of its lines
  // pressed before the send is done first: where it can't be, nothing goes, as the reader asked for
  // other lines than the box is on.
  if (waits) {
    const said = saysOf(box);
    pressedAs(box, how);
    drawing.add(box);
    sendsWaiting.add(box);
    box.set({ busy: true, refusal: undefined });
    // Main has it as pressed before the wait, in case it doesn't go.
    keepNow(box);
    let why: string | undefined;
    try {
      why = await relinings.get(box);
      for (let placing = placings.get(box); placing; placing = placings.get(box)) {
        await placing.done;
      }
    } finally {
      sendsWaiting.delete(box);
      drawing.delete(box);
    }
    // Gone meanwhile, as with its tab, or it can't go now, as offline: it's let go, and nothing goes.
    if (boxesOf(view).get(box.key) !== box || !sendable(box, true)) {
      letGo(box);
      return;
    }
    if (why !== undefined) {
      box.set({ busy: false, refusal: { kind: 'lines', why } });
      return;
    }
    if (saysOf(box) !== said) {
      box.set({ busy: false, refusal: { kind: 'elsewhere' } });
      return;
    }
  }
  box.tree.take(view, box.state.text);
  // Its tree is there or, for a moment at most, is made first, so what's sent draws formatted from
  // its first frame, as its card from GitHub then does. Past that, the formatting comes in after.
  // One on the pull request itself waits for nothing: the next key is for the box that's there then.
  // Nor does one with a file still on its way in, which goes once that's in.
  const pull = pullIn(view);
  let name: string | undefined;
  if (isUploading(box)) {
    name = await filesFor(box, how);
    if (name === undefined) return;
  } else if (pull && box.state.place.kind !== 'conversation') {
    drawing.add(box);
    // Main has it as pressed first, in case it doesn't go: but an edit that changes nothing isn't kept.
    if (waits || !hasWords(box)) box.saveNow();
    else {
      pressedAs(box, how);
      keepNow(box);
    }
    try {
      await within(drawWritten(view, box.state.text, pull), TREE_WAIT);
    } finally {
      drawing.delete(box);
    }
    // Gone meanwhile, as with its tab: nothing goes.
    if (boxesOf(view).get(box.key) !== box || !sendable(box, waits)) {
      letGo(box);
      return;
    }
  }
  const { place, text } = box.state;
  const as = box.login;
  if (as === undefined) {
    letGo(box);
    return;
  }
  box.dropSave();
  // One that waited for its files went as they came in, by the name it's drawn by already.
  if (name === undefined) name = nameSend(box, how);
  else {
    box.wentAt = Date.now();
    // Main has it as one that waits, until it's told otherwise.
    box.untold = goesOf(box);
    // Its files' links are in its text since it was drawn.
    wroteText(view, text);
  }
  box.sentBefore = place.kind === 'conversation' ? beforeOnPull(view, text) : undefined;
  box.set({ busy: true, uploading: false, refusal: undefined });
  const answer = answersOf(view);
  const asked = answer.ask(box.key);
  let answeredYet = false;
  try {
    const sent: Promise<SendOutcome | ActOutcome> =
      place.kind === 'edit'
        ? main().edit({ id: view, as, place, text })
        : main().send({
            id: view,
            as,
            place,
            text,
            how,
            moves: heard.get(view) || undefined,
            on: numbersOf(place, box.numbered),
            goes: goesOf(box),
            send: name,
          });
    handed();
    const outcome = await sent;
    answeredYet = true;
    // What main's drafts said of it on its way, still to come, changes nothing at its place.
    answer.answered(asked, saidFirst(outcome));
    // Main took it on, so it has how it was pressed.
    if (outcome.kind !== 'refused' || !refusedAtOnce(outcome.refusal)) box.untold = undefined;
    switch (outcome.kind) {
      case 'done':
        box.editedAt = outcome.editedAt;
        closeSent(box);
        tell(sentWords(place, how));
        if (place.kind === 'edit' && place.thread === null) {
          wrotePull(view, { kind: 'edited', comment: place.comment, text });
        }
        break;
      case 'sent': {
        box.copy = outcome.comment;
        box.joins = outcome.pending;
        closeSent(box);
        if (place.kind === 'conversation') wrotePull(view, { kind: 'posted', text });
        if (outcome.landedOn) onNewer(view, outcome.thread);
        // "Send now" that went into the pending review says so, to a screen reader too: its card's
        // "Pending" tag shows the rest.
        if (outcome.joined) announce(JOINED);
        else tell(sentWords(place, how));
        break;
      }
      case 'refused':
        // One main refused on its way is no longer: so its drafts said last, which may come after.
        if (refusedAtOnce(outcome.refusal)) box.set({ refusal: outcome.refusal });
        else {
          box.sentMark = false;
          box.set({ refusal: outcome.refusal, sending: null });
        }
        break;
      case 'lost':
        if ('thread' in outcome) onNewer(view, outcome.thread);
        // Main looks whether it posted, and says so to its view. Once that's closed, or acts as
        // another account, the box says it isn't known, and its draft, back, says what main found.
        if (isGone(box)) box.set({ sending: 'unknown' });
        break;
      default:
        outcome satisfies never;
    }
  } catch (error) {
    if (!answeredYet) answer.answered(asked, false);
    box.set({
      refusal: { kind: 'github', message: error instanceof Error ? error.message : String(error) },
    });
  } finally {
    // What GitHub's answer said of its comment goes to the timeline with it, closed already or not.
    box.set({ busy: false });
  }
}

/** GitHub put thread `thread`, if it named one, on a newer push than it was written on. */
function onNewer(view: string, thread: string | null | undefined): void {
  if (thread) landed.update(view, (was) => new Set([...was, thread]));
}

/** What sending what's written at `place` does. */
function doingAt(place: DraftPlaceRow): 'comment' | 'edit' {
  return place.kind === 'edit' ? 'edit' : 'comment';
}

/**
 * Says `note` in a toast, of box `box`'s comment that wasn't sent, or may not have been, where the
 * reader doesn't see the box: they've gone on to other lines, another view or another tab, or it
 * closed. Its button shows the box where it was written, opened again if it closed, the draft in it,
 * the note saying the rest. From another tab it names the pull request, and one whose tab closed
 * meanwhile opens that again too. One left with the account its view had is a draft of that account,
 * which the switch's own toast counts, with the way back: this one names the pull request, and has
 * no button. Where the same is so of `count` of its pull request's, it says how many, once.
 */
function toastAway(box: Box, note: BoxNote, count = 1): void {
  const { place } = box.state;
  const { closedOn } = box;
  const left = switchedAway.has(box);
  const title = note.title ?? couldnt(doingAt(place), count);
  const here = !left && activeTab()?.id === box.view;
  const elsewhere = closedOn ?? (here ? undefined : pullIn(box.view));
  const label = closedOn ? OPEN_DRAFT : inTimeline(place) ? SHOW_COMMENT : SHOW_THREAD;
  const said = elsewhere ? `${title} on #${elsewhere.number}` : title;
  const open = () => {
    withdraw(said, note.text);
    showDraft(box);
  };
  notify(said, note.text, {
    action: left ? undefined : { label, onClick: open },
    details: note.details,
    // A comment nobody knows went is a wait, as its box's note says it: one that didn't, a failure.
    tone: note.tone === 'danger' ? 'danger' : 'warning',
  });
}

/**
 * The toast's button that shows a box whose comment wasn't sent, in the diff or a code block: for one
 * in the timeline it's {@link SHOW_COMMENT}.
 */
const SHOW_THREAD = 'Show thread';

/**
 * Opens box `box` again where it was written, focused, its draft in it, as its mark's click, `⏎` on
 * its line or a toast's "Show thread" does: in its view's diff, or its code block, where it opens
 * now ({@link opensAt}), or its timeline, which comes on screen first where it isn't, and opens it
 * once it's drawn if the reader has done nothing since. Of blocks drawn the same, it opens in
 * `block`, the one whose mark was asked for, while it's drawn. One whose tab has closed opens that
 * first. Nothing for a box that's gone, as one discarded or sent meanwhile.
 */
export function showDraft(box: Box, block?: WritingBlock): void {
  const { view } = box;
  if (box.closedOn) {
    openAgain(box, box.closedOn);
    return;
  }
  if (views.get(view)?.get(box.key) !== box) return;
  const opens = opensAt(box);
  switch (opens.kind) {
    case 'block':
      showOnBlock(box, block);
      return;
    case 'timeline':
      showOnTimeline(box);
      return;
    case 'waits': {
      // It opens in one place only, which Lo can tell once it knows the tab's overview.
      const asked = inputsSoFar();
      const stop = onOverviewChanged(() => {
        const here = views.get(view)?.get(box.key) === box;
        if (here && opensAt(box).kind === 'waits') return;
        stop();
        if (here && inputsSoFar() === asked) showDraft(box, block);
      });
      return;
    }
    case 'diff':
      break;
    default:
      opens satisfies never;
  }
  const diff = writingDiff(view);
  if (!diff || activeTab()?.id !== view) {
    box.askedAt = inputsSoFar();
    const stop = onceDrawn(view, () => showDraft(box));
    showTabOf(view)
      .then(() => showDiff(view))
      .catch((error: unknown) => {
        stop();
        console.error("Lo couldn't show the tab:", error);
      });
    return;
  }
  if (hasPlace(box, diff)) {
    openInDiff(box, diff);
    replyingChanged(view);
  } else showElsewhere(box);
}

/** Whether `diff` has a place for box `box`: its lines, its file's header or its thread. */
function hasPlace(box: Box, diff: WritingDiff): boolean {
  return (inDiffAt(box, diff) ?? headerAt(box.state.place, diff.drawn())) !== undefined;
}

/**
 * Opens box `box`, which the diff on screen has no place for, focused, where it has one: on the
 * revision it was written on, or in its thread, on the one that shows that. That comes on screen
 * first, and it opens there if the reader has done nothing since.
 */
function showElsewhere(box: Box): void {
  const { view, state } = box;
  const { place } = state;
  const tab = activeTab();
  if (tab?.kind !== 'pull') return;
  const thread = inThread(place);
  if (thread !== undefined) {
    const there = () => {
      const diff = writingDiff(view);
      if (!diff || views.get(view)?.get(box.key) !== box || !hasPlace(box, diff)) return;
      openInDiff(box, diff);
      replyingChanged(view);
    };
    showThread(tab, thread, { shown: there, ours: () => false });
    return;
  }
  if (place.kind !== 'thread' || !showForDraft(view, place.commit)) return;
  // A comment open in the diff on screen doesn't hold it back.
  showNow(view, place.commit);
  box.open = true;
  box.focusOnOpen = true;
  box.askedAt = inputsSoFar();
}

/**
 * Opens box `box` in its view's diff, `diff`, focused. Where its line isn't drawn, it opens under its
 * file's header, as in a file closed as viewed, or, while the line is on its way, there as it comes.
 * If the reader has done something else by then, it stays closed, as its mark, or, brought back open
 * (`back`), it opens unfocused.
 */
function openInDiff(box: Box, diff: WritingDiff | undefined, back = false): void {
  box.open = true;
  box.focusOnOpen = true;
  box.askedAt = undefined;
  box.kept = undefined;
  if (show(box, diff)) return;
  const { text } = box.state;
  const inputs = inputsSoFar();
  box.kept = { box: { text, editor: undefined }, focused: true, inputs, asked: !back };
  restore(box.view);
}

/**
 * Opens box `box` again on its code block, focused, as {@link showDraft} does: the tab's overview
 * comes on screen first where it isn't, and, once it's drawn, if the reader has done nothing
 * since, the box opens as its block is drawn. Of blocks drawn the same, it opens in `wanted` while
 * that one's drawn.
 */
function showOnBlock(box: Box, wanted?: WritingBlock): void {
  const { view } = box;
  const open = () => {
    if (views.get(view)?.get(box.key) !== box) return;
    box.open = true;
    box.focusOnOpen = true;
    box.kept = undefined;
    const opens = opensAt(box);
    const block = opens.kind === 'block' && blockDrawn(view, keyOfBlock(opens.block), wanted);
    if (block) {
      // Its block is drawn: it opens now, or stays its mark.
      box.askedAt = undefined;
      if (!show(box, undefined, block)) {
        box.open = false;
        box.focusOnOpen = false;
      }
    } else {
      // It opens as its block is drawn, if the reader does nothing first.
      box.askedAt = inputsSoFar();
      reopen(view);
    }
    replyingChanged(view);
  };
  if (activeTab()?.id === view && overviewOnScreen(view)) {
    open();
    return;
  }
  const asked = inputsSoFar();
  const stop = onOverviewShown((shown) => {
    if (shown !== view) return;
    stop();
    if (inputsSoFar() === asked) open();
  });
  showTabOf(view)
    .then(() => {
      if (!showOverview(view)) stop();
    })
    .catch((error: unknown) => {
      stop();
      console.error("Lo couldn't show the tab:", error);
    });
}

/**
 * Opens box `box`, on the pull request itself, again in its timeline, which comes on screen first,
 * focused: as it's drawn, if the reader has done nothing since.
 */
function showOnTimeline(box: Box): void {
  const { view } = box;
  box.open = true;
  asInTimeline(box);
  replyingChanged(view);
  showTabOf(view)
    .then(() => {
      showInstead(view);
      if (box.composer && takesFocus(box)) box.composer.focus();
    })
    .catch((error: unknown) => console.error("Lo couldn't show the tab:", error));
}

/**
 * Gives box `box`, the one at its timeline's end, focus: now, or as the timeline draws it, before
 * its rows are read where they aren't yet, if the reader has done nothing since.
 */
export function focusInTimeline(box: Box): void {
  if (box.composer) {
    box.composer.focus();
    return;
  }
  asInTimeline(box);
  // The timeline's box may have another whose comment is on its way.
  timelineChanged(box.view);
}

/**
 * Has box `box` take focus as its timeline draws it, which it does before its rows are read: it, and
 * none asked for before it.
 */
function asInTimeline(box: Box): void {
  for (const each of boxesOf(box.view).values()) {
    if (inTimeline(each.state.place)) each.focusOnOpen = false;
  }
  box.focusOnOpen = true;
  box.askedAt = inputsSoFar();
  aheadOfRows.set(box.view, true);
}

/**
 * Whether box `box`, drawn now, takes focus: it was asked for, with nothing done since where it had
 * to be drawn first. Asked once: it takes focus for one asking only.
 */
export function takesFocus(box: Box): boolean {
  const takes = box.focusOnOpen && (box.askedAt === undefined || box.askedAt === inputsSoFar());
  box.focusOnOpen = false;
  box.askedAt = undefined;
  return takes;
}

/**
 * The drafts asked for in views opened again, whose boxes come as main sends their drafts: each
 * opens then, if the reader has done nothing since.
 */
const sought = new Map<string, { readonly place: DraftPlaceRow; readonly asked: number }>();

/**
 * Opens the pull request box `box` was on, `pull`, whose tab has closed, in a tab again, and its
 * draft there, as it stands now: what main couldn't save of it as the tab closed is in the box.
 */
function openAgain(box: Box, pull: PostPull): void {
  const { view, login } = box;
  if (login !== undefined) openDraft({ id: view, as: login }, pull, box.state.place);
}

/** Opens `pull`, which `from` names to main, in a tab again, and the draft at `place` there. */
function openDraft(
  from: Parameters<ReturnType<typeof main>['openAgain']>[0],
  pull: PostPull,
  place: DraftPlaceRow,
): void {
  withdrawSaved(pullKey(pull));
  const asked = inputsSoFar();
  main()
    .openAgain(from)
    .then((again) => {
      sought.set(again, { place, asked });
      openSought(again);
    })
    .catch((error: unknown) => {
      console.error("Lo couldn't open a closed tab again:", error);
      notify(`Couldn’t open #${pull.number}`, '', { details: saidBy(error) });
    });
}

/** What {@link noteWriting} has a comment box by. */
const COMMENT = 'comment';

/** Where a comment box is, as the window's page tells the one after it. */
const writtenBox = z.strictObject({
  view: z.string(),
  place: draftPlace,
  /** The code block it was written on, if it was. */
  home: draftHome.nullable(),
  /** What numbers its lines on the diff's old side. */
  on: numberedAs.optional(),
  /** What its main button does. */
  primary: z.enum(['review', 'now']),
});
type Written = z.output<typeof writtenBox>;

/** The boxes the reader has been in since the window's page started, the last one last. */
const been = new Set<Box>();

/**
 * Whether the reader sees box `box`, open in the tab on screen. The one at the timeline's end is open
 * whatever's written, so it's only while they're in it.
 */
function openInSight(box: Box): boolean {
  const { view, composer, drawnIn } = box;
  if (activeTab()?.id !== view || views.get(view)?.get(box.key) !== box) return false;
  if (!box.open || going(box)) return false;
  if (drawnIn === 'timeline') {
    if (composer === undefined || !insteadShown(view)) return false;
    return box.state.focused || box.state.place.kind !== 'conversation';
  }
  if (drawnIn === 'block') return composer !== undefined && overviewOnScreen(view);
  return (composer !== undefined || box.kept !== undefined) && diffOnScreen(view);
}

/**
 * Where the boxes open in each view are, the one written in last first, which beside lines is the
 * only one: with the rest of where the reader is in the view, so they're open again as its tab comes
 * back there.
 */
const openIn = tabState<readonly DraftPlaceRow[], readonly DraftPlaceRow[]>(() => [], {
  part: 'box',
  schema: z.array(draftPlace),
  write: (places) => (places.length > 0 ? places : undefined),
  read: (places) => places,
});

/**
 * Whether box `box` is open, or opens again as its view is drawn: not a draft that waits only to be
 * its mark there, nor one the timeline draws, which is open anyway.
 */
function staysOpen(box: Box): boolean {
  if (!box.open || box.laid || opensAt(box).kind === 'timeline') return false;
  const { composer, kept, focusOnOpen, wasOpen } = box;
  return Boolean(composer ?? kept) || focusOnOpen || wasOpen || leftIn.get(box.view) === box;
}

/** Notes where each view's open boxes are, once its drafts are in: until then they're those that were. */
function noteOpen(): void {
  for (const [view, own] of views) {
    if (!heard.has(view)) continue;
    const places = [...own.values()]
      .filter(staysOpen)
      .toSorted((one, other) => other.writtenAt - one.writtenAt)
      .slice(0, besideLines() ? 1 : undefined)
      .map((box) => box.state.place);
    const was = openIn.get(view).map(placeKey);
    if (places.length === was.length && places.every((each, at) => placeKey(each) === was[at])) {
      continue;
    }
    openIn.set(view, places);
  }
}

/**
 * The box the reader is writing in, in each view, or was as the view was left: with the rest of where
 * they are in the view, so they go on in it as its tab comes back there ({@link focusAgainIn}).
 */
const writingIn = tabState<Written | undefined, Written>(() => undefined, {
  part: 'writing',
  schema: writtenBox,
  write: (at) => at,
  read: (at) => at,
});

/**
 * Notes whether the reader is writing in box `box`, in the view on screen, once its drafts are in.
 * While another app has the keyboard, it's as they left it.
 */
function noteWritingIn(box: Box | undefined): void {
  const view = activeTab()?.id;
  if (view === undefined || !heard.has(view) || !document.hasFocus()) return;
  const at = box?.state.focused && hasWords(box) ? whereWritten(box) : undefined;
  if (JSON.stringify(at) !== JSON.stringify(writingIn.get(view))) writingIn.set(view, at);
}

let noting = false;

/**
 * Notes the box the reader is writing in, or was last in while it's open in sight, for the window's page
 * to open again if this one goes, and which are open: once what's changing is done.
 */
export function noteSoon(): void {
  if (noting) return;
  noting = true;
  queueMicrotask(() => {
    noting = false;
    for (const box of been) if (views.get(box.view)?.get(box.key) !== box) been.delete(box);
    const box = [...been].findLast(openInSight);
    noteWriting(COMMENT, box && whereWritten(box));
    noteOpen();
    noteWritingIn(box);
  });
}

/** Where box `box` is, for the next page to open it again. */
function whereWritten({ view, home, numbered: on, state }: Box): Written {
  return { view, place: state.place, home: homeRow(home), on, primary: state.primary };
}

/**
 * The box the reader was in as the window's last page went, or its tab did, until it's open again or
 * can't be.
 */
let coming:
  | {
      readonly at: Written;
      readonly typed: TypedMeanwhile;
      /** The box, once main has said its draft, if it has one. */
      readonly box: Box | undefined;
      /** Stops hearing of its view. */
      readonly stop: () => void;
    }
  | undefined;

/**
 * Has the box the reader was writing in as the window's last page went, as in a crash, open again,
 * focused, with what they type meanwhile in it: once its draft is here, as its line, its thread, its
 * block or its timeline is drawn. Once, as the window starts.
 */
export function goOnInBox(): void {
  const before = writingBefore(COMMENT, writtenBox);
  if (before) goOnIn(before.at, before.typed);
}

/** Has the box that was at `at` open again, focused, with what's `typed` meanwhile in it. */
function goOnIn(at: Written, typed: TypedMeanwhile): void {
  const { view, place } = at;
  // As soon as it's known whose they are, for it to open with the first of its diff.
  let asked = false;
  const ask = () => {
    if (asked || loginOf(view) === undefined) return;
    asked = true;
    catchUpDrafts(view);
    if (inThread(place) !== undefined) catchUp(view);
  };
  const stop = onPullView(view, () => {
    ask();
    openComing(view);
    if (coming?.box) reopen(view);
  });
  coming = { at, typed, box: undefined, stop };
  ask();
}

/**
 * Has {@link goOnIn}'s box, in view `view`, open as it's drawn, once main has said its draft, who the
 * view acts as is known, and so are its threads where it's in one. Main has none of a box with
 * nothing typed, or just now: it opens empty.
 */
function openComing(view: string): void {
  if (coming?.at.view !== view || coming.box) return;
  if (!heard.has(view) || loginOf(view) === undefined) return;
  const { place, home, on, primary } = coming.at;
  const { threads } = held.get(view);
  if (inThread(place) !== undefined && (!threads || threads.status === 'loading')) return;
  const own = boxesOf(view);
  const kept = draftOf(own, place);
  if (kept && going(kept)) {
    notComing();
    return;
  }
  const block: Home = home ? { kind: 'block', block: home } : IN_DIFF;
  const box = kept ?? boxAtHome(view, block, place, primary, '', undefined);
  if (!kept) {
    box.numbered = on;
    if (home) box.set({ where: whereOf(view, home, place) });
  }
  coming = { ...coming, box };
  box.open = true;
  if (box.composer) {
    cameBack(box);
    return;
  }
  const opens = opensAt(box).kind;
  // Beside lines one opens in a tab, and it's this.
  if (opens !== 'timeline' && besideLines()) for (const each of own.values()) each.wasOpen = false;
  // With something done before it's drawn, it opens as any that was open does, and never over a
  // thread the reader opened meanwhile.
  box.wasOpen = true;
  if (opens === 'timeline') asInTimeline(box);
  else if (opens === 'diff') {
    // It takes focus as it's there, at the end of its text ({@link cameBack}).
    box.kept = {
      box: { text: box.state.text, editor: undefined },
      focused: false,
      inputs: inputsSoFar(),
      asked: true,
    };
  } else {
    box.focusOnOpen = coming.typed.on;
    box.askedAt = inputsSoFar();
  }
}

/** Box `box` is drawn: where it's the one {@link goOnIn} waits for, the reader goes on in it. */
function cameBack(box: Box): void {
  const { composer } = box;
  if (coming?.box !== box || !composer) return;
  const { typed, stop } = coming;
  coming = undefined;
  stop();
  box.tooSoon = cameUp();
  if (!typed.on) return;
  typed.goesIn(composer);
  // Its frame may hear focus only from its next move on.
  box.set({ focused: true });
}

/**
 * The box {@link goOnIn} waits for can't open again, where that's `box`, or any with none given:
 * with nothing in it, it's gone. Says whether it is.
 */
function notComing(box?: Box): boolean {
  if (!coming || (box && coming.box !== box)) return false;
  const { typed, stop } = coming;
  coming = undefined;
  stop();
  typed.lost();
  noteSoon();
  if (!box || hasWords(box)) return false;
  // Main has the text it started from.
  if (!isBlank(box)) keepNothing(box);
  dropEmpty(box);
  return true;
}

/**
 * The box of `own` that was at `place` as the window or Lo last went: main moves a draft whose lines are
 * the same at a newer push there.
 */
function draftOf(own: ReadonlyMap<string, Box>, place: DraftPlaceRow): Box | undefined {
  return (
    own.get(placeKey(place)) ?? [...own.values()].find((each) => sameLines(each.state.place, place))
  );
}

/** Opens the draft asked for in view `view`, opened again, once its box is there. */
function openSought(view: string): void {
  const found = sought.get(view);
  if (!found) return;
  const { place, asked } = found;
  if (inputsSoFar() !== asked) {
    sought.delete(view);
    return;
  }
  const box = draftOf(boxesOf(view), place);
  if (!box || box.state.text.trim() === '') return;
  sought.delete(view);
  showDraft(box);
}

/**
 * Says each comment that waited for a file to upload as the window it was pressed in went, and so
 * didn't go, in a toast for each pull request, whose button opens the first there: as this window
 * opens, each once there's room for it.
 */
export async function sayUnsaid(): Promise<void> {
  const waited = Map.groupBy(await main().unsaid(), ({ pull }) => pullKey(pull));
  for (const [first, ...others] of waited.values()) {
    if (!first) continue;
    const { pull, as, place } = first;
    const { owner, repo, number } = pull;
    const couldntSend = couldnt(doingAt(place), 1 + others.length);
    // Its tab may never have been open here, so its repo is said too.
    const title = `${couldntSend} on ${owner}/${repo}#${number}`;
    const onClick = () => {
      withdraw(title, STILL_UPLOADING);
      openDraft({ pull, as }, pull, place);
    };
    await onceRoom(() =>
      notify(title, STILL_UPLOADING, { action: { label: OPEN_DRAFT, onClick } }),
    );
  }
}

/**
 * The path of the file view `view`'s diff should read first: that of the box the reader asked for in
 * it, or was writing in as it was taken down, while that waits for its lines and they've done
 * nothing since.
 */
export function fileSought(view: string): string | undefined {
  const now = inputsSoFar();
  const again = sought.get(view);
  const waits = (box: Box): boolean =>
    !box.composer &&
    (box.askedAt === now || (box.kept?.focused === true && box.kept.inputs === now)) &&
    opensAt(box).kind === 'diff';
  const place =
    again?.asked === now
      ? again.place
      : [...(views.get(view)?.values() ?? [])].find(waits)?.state.place;
  return place && pathOf(view, place);
}

/**
 * Where a comment view `view` sent from block `home` goes, into the pending review where it `joins`
 * it, where it won't show under the block: on the pull request, its file, or lines of a newer head.
 */
function wentFrom(
  view: string,
  home: DraftHomeRow,
  place: DraftPlaceRow,
  joins: boolean,
): Box['went'] {
  const pull = pullIn(view);
  return sentFromBlock(place, home.commit, joins, {
    written: revisionName(view, home.commit),
    now: place.kind === 'thread' ? revisionName(view, place.commit) : '',
    pull: pull === undefined ? 'the pull request' : `#${pull.number}`,
  });
}

/**
 * Takes `box`'s editor away, as `how` does. Focus in it goes where the box says it goes, if it says,
 * as one the timeline draws does; the diff takes it back itself.
 */
function takeAway(box: Box, how: 'close' | 'landed' | 'dismiss'): void {
  const { composer } = box;
  const focused = box.state.focused;
  box.composer = undefined;
  notAhead(box);
  if (how === 'dismiss') composer?.dismiss();
  else composer?.close(how === 'landed');
  if (focused) box.left?.();
}

/** Whether `box`'s comment is drawn elsewhere than in it once it's sent, where its name is known. */
function isDrawnSent(box: Box): boolean {
  const { kind } = box.state.place;
  // One on the pull request is a row of the timeline by its box, as an edit is by its comment.
  return kind === 'conversation' || kind === 'edit' || box.send !== undefined;
}

/** The boxes {@link follow} is at work on, which what it changes of them says nothing new of. */
const following = new WeakSet<Box>();

/**
 * Has `box` follow how sending its comment stands. From the press, the comment is drawn as the
 * comment it is, wherever its thread is, and the box is closed, focus where the send left it: nothing
 * waits for GitHub's answer. Known not to have gone, or with nobody to say whether it did, the
 * comment goes, and its box is open again in its place with its text.
 */
function follow(box: Box): void {
  if (following.has(box) || drawing.has(box) || sentBoxes.has(box)) return;
  const goes = sendingNow(box.state);
  if (!goes && !box.laid) return;
  // Its tab closed, or its view acts as another account: it says itself how it went.
  if (views.get(box.view)?.get(box.key) !== box || !isDrawnSent(box)) return;
  following.add(box);
  try {
    if (goes) lay(box);
    else bringBack(box);
  } finally {
    following.delete(box);
  }
}

/** Draws `box`'s comment, on its way, as it stands now, closing the box first if it's open. */
function lay(box: Box): void {
  const { view, home } = box;
  if (!box.laid) {
    const { place, text } = box.state;
    box.laid = true;
    box.open = false;
    box.kept = undefined;
    // Its card starts from the tree made of it as it was sent.
    wroteText(view, text);
    const edit = place.kind === 'edit';
    box.went =
      home.kind === 'block' && !edit ? wentFrom(view, home.block, place, box.joins) : undefined;
    // Its view keeps the box drawn until the comment is, in the same place: where it's drawn
    // elsewhere, the box goes now. An edit's comment is there already.
    if (box.drawnIn === 'timeline' && !edit) followOnPull(box);
    else if (edit) takeAway(box, 'landed');
    else takeAway(box, box.went || box.onHeader ? 'dismiss' : 'close');
    // Nothing else shows where it went.
    if (box.went) announce(box.went.title, box.went.body);
  }
  const sent = goingOf(box, standing(box.state));
  if (sent) layComment(view, sent);
  replyingChanged(view);
}

/**
 * `box`'s comment is its timeline's last row from here on, and an empty box takes the place of the
 * box at its end, with its focus: the next key typed is in a comment of its own. The timeline takes
 * `box`'s editor away as it draws the other.
 */
function followOnPull(box: Box): void {
  const { view } = box;
  const next = new Box(view, nextAt(view, ON_PULL), 'now', '');
  next.open = true;
  next.focusOnOpen = box.state.focused;
  boxesOf(view).set(next.key, next);
  box.left = undefined;
  box.set({ focused: false });
}

/** `box`'s comment, sent, as its threads draw it while it stands as `state` says: none in no thread. */
function goingOf(box: Box, state: Outgoing['state']): Outgoing | undefined {
  const { view, wentAt, joins, over, login } = box;
  const { place, text } = box.state;
  const name = nameOf(box);
  if (place.kind === 'conversation' || inTimeline(place)) return undefined;
  if (name === undefined || login === undefined) return undefined;
  const on = place.kind === 'thread' ? place.commit : (pullOf(view)?.shown ?? null);
  const sent = { send: name, place, text, author: login, on, state, at: wentAt };
  return place.kind === 'edit' ? { ...sent, over, pending: false } : { ...sent, pending: joins };
}

/** What names `box`'s comment, sent, among those on their way: its send, or, an edit's, its box. */
function nameOf({ id, send: name, state }: Box): string | undefined {
  return state.place.kind === 'edit' ? id : name;
}

/** `box`'s comment is drawn no more: it didn't go, or nobody can say that it did. */
function lift(box: Box): void {
  const { went } = box;
  box.laid = false;
  box.went = undefined;
  if (went) withdraw(went.title, went.body);
  const name = nameOf(box);
  if (name !== undefined) liftComment(box.view, name);
}

/**
 * Opens `box` again where it was, as its comment didn't go, or nobody can say that it did, and takes
 * the comment away in the same drawing. Between lines it opens wherever its lines are drawn, as one
 * the diff took down does. Beside them it opens in its thread's popover, while that's still open with
 * nothing else being written, and is otherwise its draft's mark, as a toast says it ({@link told}).
 * An edit of a comment in the timeline opens in its card.
 */
function bringBack(box: Box): void {
  const { view, state } = box;
  const thread = inThread(state.place) ?? sentId(box.send ?? '');
  const opens = opensAt(box);
  if (opens.kind === 'timeline') {
    if (state.place.kind === 'conversation') bringToEnd(box);
    else {
      box.open = true;
      box.focusOnOpen = stillThere(box);
    }
    lift(box);
    replyingChanged(view);
    return;
  }
  const diff = opens.kind === 'diff' ? writingDiff(view) : undefined;
  const block =
    opens.kind === 'block' ? blockDrawn(view, keyOfBlock(opens.block), box.drawnBlock) : undefined;
  const beside = besideLines();
  const free = (diff ?? block)?.pinned().includes(thread) === true && !boxOpen(view);
  box.focusOnOpen = false;
  box.open = !beside || free;
  const shown = box.open && (diff ?? block) !== undefined && show(box, diff, block);
  if (!shown && beside) box.open = false;
  else if (!shown && opens.kind === 'diff') {
    const { text } = box.state;
    box.kept = { box: { text, editor: undefined }, focused: false, inputs: inputsSoFar() };
    restore(view);
  } else if (!shown) {
    box.wasOpen = true;
    reopen(view);
  }
  // What goes from under its line is the reader's doing, as what they sent was.
  if (diff) claimBriefly(diff, thread);
  lift(box);
  replyingChanged(view);
}

/**
 * Has the box at the end of `box`'s timeline have its text again, as its comment didn't go, or
 * nobody can say that it did: with focus, where the box that took its place has it. Where another
 * comment is being written there, that one stays, and `box` is a draft, which a toast says, with the
 * way to it ({@link told}).
 */
function bringToEnd(box: Box): void {
  const { view } = box;
  const { own: now } = timelineBoxes.get(view);
  const free = now !== undefined && now !== box && !hasWords(now);
  box.open = true;
  box.focusOnOpen = free && now.state.focused;
  box.cameInSight = free && now.composer?.onScreen === true;
  if (free) {
    now.dropSave();
    now.left = undefined;
    now.open = false;
    boxesOf(view).delete(now.key);
  }
}

/**
 * GitHub took what `box` sent: it's done with. What's drawn of it stays, as taken, until main's
 * threads, or the timeline, have GitHub's. A box is done with once: main says a comment was taken
 * twice, in its drafts and in its answer.
 */
function closeSent(box: Box): void {
  if (sentBoxes.has(box)) return;
  sentBoxes.add(box);
  const { view } = box;
  const own = boxesOf(view);
  // Unless main's drafts took it down first, and another box is there now, or its tab has closed.
  const here = own.get(box.key) === box;
  if (here) own.delete(box.key);
  const sent = here && box.laid ? goingOf(box, 'sent') : undefined;
  if (sent) layComment(view, sent);
  // One on its way in still is one whose place in the text the reader took out.
  endUploads(box);
  box.open = false;
  box.set({ landing: true });
  takeAway(box, 'close');
  replyingChanged(view);
}

/** The boxes done with, as their comments were taken. */
const sentBoxes = new WeakSet<Box>();

/** View `view`'s threads, as they're drawn. */
function rowsOf(view: string): readonly ThreadRow[] {
  return held.get(view).threads?.threads ?? [];
}

/**
 * What GitHub may still show of the comment box `box`'s edit is of, as it's pressed: what it last
 * said, and the reader's edits of it that it hasn't shown yet. None for a new comment, or where the
 * comment isn't read.
 */
function textsOver({ view, state: { place } }: Box): readonly string[] {
  if (place.kind !== 'edit') return [];
  if (place.thread === null) return textsOnPull(view, place.comment);
  const said = textIn(rowsSaid(view), place.comment);
  return said === undefined ? [] : [said, ...editsOver(view, place.comment)];
}

/**
 * View `view`'s threads came: an edit on its way, or whose answer was lost, that they show GitHub
 * has is done with. The answer still to come says how it went itself.
 */
export function landEdits(view: string): void {
  // One done with is taken out of the map this goes through, which a `Map` allows.
  for (const box of views.get(view)?.values() ?? []) {
    if (!box.laid || !isOnGitHub(box)) continue;
    const { busy, place } = box.state;
    closeSent(box);
    // Main's draft of it, until main says it's gone, brings no box back.
    holdDropped(box);
    if (!busy) tell(sentWords(place, box.lastHow));
  }
}

/**
 * Whether main's threads show the edit `box` saved: its text, which wasn't there before. An edit
 * that changes nothing shows nothing new: its answer says how it went.
 */
function isOnGitHub({ view, state: { place, text }, over }: Box): boolean {
  if (place.kind !== 'edit' || over.length === 0 || hasText(over, text)) return false;
  const body = textIn(rowsSaid(view), place.comment);
  return body !== undefined && asKept(body) === asKept(text);
}

/** Does what a box's note offers. */
export function act(box: Box, offer: Offer): void {
  const { view } = box;
  // Being sent: it's held.
  if (drawing.has(box)) return;
  switch (offer) {
    case 'discard':
      drop(box);
      return;
    case 'sendAgain':
      void send(box, box.lastHow);
      return;
    // Main looks whether it posted, and the box is its card again meanwhile: found, it goes;
    // not there, it can be sent again.
    case 'checkAgain':
      main()
        .check({ id: view, place: box.state.place })
        .catch((error: unknown) => console.error("Lo couldn't check a comment:", error));
      return;
    case 'loadNewer': {
      const inputs = inputsSoFar();
      asksForDiff(view);
      tabs()
        .reload({ id: view })
        .then((head) => {
          // Loaded already, it may be waiting for this comment, which the reader may have gone on with.
          if (head !== undefined && inputsSoFar() === inputs) showNow(view, head);
        })
        .catch((error: unknown) => console.error("Lo couldn't load the newer push:", error));
      return;
    }
    case 'showLatest': {
      const { refusal } = box.state;
      const head = refusal?.kind === 'notLatest' ? refusal.head : undefined;
      if (head === undefined) return;
      showRevision(view, head).catch((error: unknown) =>
        console.error("Lo couldn't show the latest push:", error),
      );
      return;
    }
    case 'onFile':
      toFile(box);
      return;
    default:
      offer satisfies never;
  }
}

/**
 * Takes `box` away with its draft, as "Discard" does: its box, if it's drawn, closes with nothing
 * sent.
 */
function drop(box: Box): void {
  const { view, key } = box;
  if (hasWords(box)) remember(asItIs(box));
  endUploads(box);
  boxesOf(view).delete(key);
  box.dropSave();
  box.open = false;
  takeAway(box, 'dismiss');
  holdDropped(box);
  discard(box);
  replyingChanged(view);
}

/** A draft "Discard draft" took, with what brings its box back as it was. */
export interface Discarded {
  readonly view: string;
  readonly place: DraftPlaceRow;
  /** What numbers its lines on the diff's old side. */
  readonly numbered: Numbered | undefined;
  readonly home: Home;
  readonly primary: Send;
  readonly text: string;
  /** The text it started from, which nobody wrote, for one never pressed to go. */
  readonly base: string | undefined;
  readonly where: BoxWhere | undefined;
  /** What it was last pressed to go in, for one that didn't go, or that nobody can tell of (`unsure`). */
  readonly pressed: GoesIn | undefined;
  readonly unsure: boolean;
  /** What of that main has yet to hear, as it's back ({@link Box.untold}, {@link Box.lost}). */
  readonly untold: GoesIn | null | undefined;
  readonly lost: GoesIn | undefined;
}

/** Box `box`'s draft as it is, for what brings it back once main has nothing of it. */
function asItIs(box: Box): Discarded {
  const { view, numbered, home } = box;
  const { place, primary, text, where } = box.state;
  const base = baseOf(box, text);
  const pressed = box.pressed ? goesOf(box) : undefined;
  const unsure = box.state.sending === 'unknown';
  const tells = unsure
    ? { untold: undefined, lost: pressed }
    : { untold: pressed, lost: undefined };
  const goes = { pressed, unsure, ...tells };
  return { view, place, numbered, home, primary, text, base, where, ...goes };
}

/** How long "Undo" is offered for a draft discarded, in ms. */
export const UNDO_TIME = 8000;

/** The last draft discarded, while "Undo" brings it back. */
let discarded: Discarded | undefined;
let forgetting: ReturnType<typeof setTimeout> | undefined;
const discardedListeners = new Set<() => void>();

function setDiscarded(next: Discarded | undefined): void {
  clearTimeout(forgetting);
  forgetting = undefined;
  discarded = next;
  for (const listener of discardedListeners) listener();
}

/** Holds `draft` as the one "Undo" brings back, for {@link UNDO_TIME}. */
function remember(draft: Discarded): void {
  setDiscarded(draft);
  forgetting = setTimeout(() => setDiscarded(undefined), UNDO_TIME);
}

/** The draft "Undo" would bring back now. */
export function lastDiscarded(): Discarded | undefined {
  return discarded;
}

/** Calls `listener` as a draft is discarded, comes back, or its "Undo" runs out. */
export function onDiscarded(listener: () => void): () => void {
  discardedListeners.add(listener);
  return () => {
    discardedListeners.delete(listener);
  };
}

/**
 * Brings back the draft "Discard draft" last took, as "Undo" does: its box opens where it was, with
 * its text, focused, and the draft is saved again. In a file closed since, that's under the file's
 * header. A box opened at its place since keeps what was typed in it, with the draft's text after.
 */
export function undiscard(): void {
  const last = discarded;
  if (!last) return;
  setDiscarded(undefined);
  const { view, place } = last;
  dropped.get(view)?.delete(placeKey(place));
  const box = putBack(last);
  if (box.composer) box.composer.focus();
  else if (opensAt(box).kind === 'diff') openInDiff(box, writingDiff(view), true);
  else {
    // As its block or its timeline is drawn, if the reader has done nothing since.
    box.focusOnOpen = true;
    box.askedAt = inputsSoFar();
    reopen(view);
  }
  replyingChanged(view);
}

/**
 * Puts `draft` back in its place's box, open as its view next opens its boxes, and has it saved. One
 * there since keeps what was typed in it, with the draft's text after.
 */
function putBack(draft: Discarded): Box {
  const { view, place, numbered, home, primary, text, base = '', where } = draft;
  const { pressed, unsure, untold, lost } = draft;
  const own = boxesOf(view);
  const key = placeKey(place);
  let box = own.get(key);
  if (!box) {
    box = new Box(view, place, primary, text);
    box.base = base;
    box.numbered = numbered;
    box.home = home;
    box.set({ where });
    own.set(key, box);
  } else {
    const typed = (box.composer?.text ?? box.state.text).replace(/\s+$/, '');
    // One it starts with is the same draft, as it was earlier.
    const whole = text.startsWith(typed) ? text : `${typed}\n\n${text}`;
    if (box.composer) box.composer.replace(0, box.composer.text.length, whole);
    else box.set({ text: whole, restored: undefined });
  }
  if (pressed !== undefined) comesPressed(box, pressed);
  if (untold !== undefined) box.untold = untold;
  if (lost !== undefined) box.lost = lost;
  // It's as the reader last had it, until main says how it stands once it has looked again.
  if (unsure && !sendingNow(box.state)) box.set({ sending: 'unknown' });
  box.open = true;
  takeUploads(box);
  // Saved in a moment, as typing is: main's drafts from before it hears leave the box be meanwhile.
  box.saveSoon();
  return box;
}

/** Box `box` takes the words of a comment that was pressed to go in `goes`, and didn't go. */
function comesPressed(box: Box, goes: GoesIn): void {
  box.pressed = true;
  box.joins = goes === 'review';
}

/** "Undo", for the draft last discarded: in the palette while there's one to bring back. */
export const undiscarding: Handler = {
  run: undiscard,
  enabled: () => discarded !== undefined || NOTHING_TO_UNDO,
  listed: () => discarded !== undefined,
};

/** Has main discard `box`'s draft. */
function discard(box: Box): void {
  discardAt(box.view, box.login, box.state.place);
}

/** Has main discard the draft at `place` in view `view` of `login`, which wrote it. */
function discardAt(view: string, login: string | undefined, place: DraftPlaceRow): void {
  if (login === undefined) return;
  main()
    .discard({ id: view, as: login, place, moves: heard.get(view) })
    .catch((error: unknown) => console.error("Lo couldn't discard a draft:", error));
}

/**
 * Whether main said in its drafts that a comment was on its way before it answered `outcome`, and
 * then that it wasn't: for every answer but a refusal it gave at once, and a lost one, after which
 * its drafts go on saying how the comment stands.
 */
function saidFirst(outcome: SendOutcome | ActOutcome): boolean {
  switch (outcome.kind) {
    case 'sent':
    case 'done':
      return true;
    case 'refused':
      return !refusedAtOnce(outcome.refusal);
    case 'lost':
      return false;
    default:
      outcome satisfies never;
      throw new Error(`An answer Lo doesn’t know: ${JSON.stringify(outcome)}.`);
  }
}

/** Keeps drafts main sent before it heard `box`'s went from bringing it back. */
function holdDropped(box: Box): void {
  holdDroppedAt(box.view, box.key);
}

/** Keeps drafts main sent before it heard view `view`'s draft at key `key` went from coming back. */
function holdDroppedAt(view: string, key: string): void {
  let own = dropped.get(view);
  if (!own) {
    own = new Set();
    dropped.set(view, own);
  }
  own.add(key);
}

/** Whether view `view` has a box at `place`, open or a draft's. */
export function hasBox(view: string, place: DraftPlaceRow): boolean {
  return boxesOf(view).has(placeKey(place));
}

/**
 * Lets go of the draft of the edit at `place` in view `view` that `i` started as account `as`, as it
 * gave up before its box opened: it goes as an untouched edit's does as its box closes, with the box
 * main's drafts brought for it meanwhile. One the reader opened meanwhile stays.
 */
export function dropStartedEdit(view: string, place: DraftPlaceRow, as: string): void {
  const now = loginOf(view);
  // Switched to another account meanwhile, the view's boxes are that one's.
  if (now !== undefined && !sameLogin(now, as)) {
    discardAt(view, as, place);
    return;
  }
  const own = boxesOf(view);
  const key = placeKey(place);
  const box = own.get(key);
  if (box && (box.open || box.composer)) return;
  // Gone already, as the box a code block couldn't draw went.
  if (!box && dropped.get(view)?.has(key)) return;
  if (box) {
    box.dropSave();
    own.delete(key);
  }
  holdDroppedAt(view, key);
  discardAt(view, box?.login ?? as, place);
  replyingChanged(view);
}

/**
 * Moves a box's text to a box on its file, as GitHub takes no comment on its lines, or as the
 * reader `chose` from its lines button's menu: in the diff, under the file's header; on a code
 * block, under the same lines, its head saying why where GitHub refused them.
 */
function toFile(box: Box, chose = false): void {
  const { view, home } = box;
  const { place, text, primary } = box.state;
  if (place.kind !== 'thread') return;
  const diff = writingDiff(view);
  if (home.kind === 'diff' && !diff) return;
  const { base, pressed } = asItIs(box);
  const onFile: DraftPlaceRow = { ...place, lines: null };
  // Of blocks drawn the same, it opens again in the one it's in.
  const block = box.drawnBlock;
  drop(box);
  const where = home.kind === 'block' && !chose ? ON_FILE_NOT_IN_DIFF : undefined;
  const there = openAt(view, diff, home, onFile, primary, '', where, block);
  if (!there?.composer) return;
  const kept = there.composer.text.replace(/\s+$/, '');
  const moved = kept === '' ? text : `${kept}\n\n${text}`;
  if (kept === '') there.base = base ?? '';
  if (pressed !== undefined) {
    comesPressed(there, pressed);
    there.untold = pressed;
  }
  there.composer.replace(0, there.composer.text.length, moved);
  there.composer.focus();
}

/** Saves every box's text waiting to be saved, as the window goes. */
export function saveAll(): void {
  for (const own of views.values()) for (const box of own.values()) box.saveNow();
  saveUnsaved();
}

/** How many drafts view `view` holds, in boxes or not, but those GitHub took. */
export function draftsIn(view: string): number {
  return [...(views.get(view)?.values() ?? [])].filter(hasWords).length;
}

/**
 * View `view`'s repo is switched to another account: its boxes close, each with its text kept as a
 * draft of the account that wrote it, which brings it back as the view acts as it again, with what
 * was sent on the pull request itself that its timeline doesn't show yet. What main refuses to save
 * is kept here meanwhile, as that account's ({@link keepUnsaved}). A draft that account discarded
 * doesn't come back as the other's. Of those that were sent, a toast says they didn't go, where main
 * hasn't been asked to send them yet, as while they wait for a file, and another that they aren't
 * confirmed, where Lo is still looking for them.
 */
export function leaveBoxes(view: string): void {
  if (coming?.at.view === view) notComing();
  const own = views.get(view);
  const boxes = [...(own?.values() ?? [])];
  for (const box of boxes) {
    switchedAway.add(box);
    keepWritten(box);
    leaveUploads(box);
    box.open = false;
    takeAway(box, 'dismiss');
  }
  own?.clear();
  liftComments(view);
  settleOnPull(view, new Set(onPull.get(view).map(({ key }) => key)));
  dropped.delete(view);
  answers.delete(view);
  openIn.set(view, []);
  heard.delete(view);
  caught.delete(view);
  if (discarded?.view === view) setDiscarded(undefined);
  aheadOfRows.set(view, false);
  replyingChanged(view);
  const unasked = boxes.filter((box) => handing.has(box));
  for (const box of unasked) stopWaiting(box);
  const [first] = unasked;
  const note = { key: 'switched', tone: 'danger', text: ACCOUNT_CHANGED } as const;
  if (first) toastAway(first, note, unasked.length);
  const lost = boxes.filter(
    (box) => !unasked.includes(box) && !box.state.busy && box.state.sending === 'checking',
  );
  const [one] = lost;
  if (one) toastAway(one, unconfirmed(doingAt(one.state.place), lost.length));
}

/** View `view` was switched to another account: what main sent of its drafts already comes. */
export function takeEarlyDrafts(view: string): void {
  const given = early.get(view);
  if (given) takeDrafts(given);
}

/** What the note of each pull request closed with drafts says while it may show, by {@link pullKey}. */
const savedNotes = new Map<string, string>();

function pullKey({ owner, repo, number }: PostPull): string {
  return `${owner}/${repo}#${number}`.toLowerCase();
}

/** Takes away the note of the drafts of the pull request `key` names ({@link pullKey}). */
function withdrawSaved(key: string): void {
  const line = savedNotes.get(key);
  if (line === undefined) return;
  savedNotes.delete(key);
  withdraw(line, '');
}

/**
 * Says that the drafts among `boxes`, whose tab showed `pull` and closed, are saved, once main has
 * them, or that it couldn't save one. Its button opens the one that was open, or the last, again.
 * One on its way to GitHub says itself how that goes, and a toast says how many sent that main didn't
 * have yet as the tab closed didn't go.
 */
function saySaved(pull: PostPull | undefined, boxes: readonly Box[]): void {
  if (!pull) return;
  for (const box of boxes) box.closedOn = pull;
  const written = boxes.filter(hasWords);
  const late = written.filter((box) => handing.has(box));
  const [first] = late;
  const note = { key: 'closed', tone: 'danger', text: CLOSED_FIRST } as const;
  if (first) toastAway(first, note, late.length);
  const drafts = written.filter((box) => !late.includes(box) && !box.state.busy);
  const kept = [...late, ...drafts];
  const last = drafts.findLast((box) => box.open) ?? kept.at(-1);
  if (!last) return;
  void Promise.all(kept.map((box) => box.saved)).then((saved) => {
    const lost = saved.some((each) => each !== 'saved');
    if (!lost && drafts.length === 0) return;
    const line = lost ? couldntSaveOn(pull.number) : savedOn(pull.number, drafts.length);
    const action = { label: OPEN_DRAFT, onClick: () => showDraft(last) };
    withdrawSaved(pullKey(pull));
    savedNotes.set(pullKey(pull), line);
    if (lost) notify(line, '', { action });
    else remark(line, action);
  });
}

/** Forgets the boxes of every view but those in `kept`, as their tabs close. */
export function keepBoxesOf(kept: ReadonlySet<string>): void {
  if (coming && !kept.has(coming.at.view)) notComing();
  for (const [view, own] of views) {
    if (kept.has(view)) continue;
    for (const box of own.values()) {
      keepWritten(box);
      leaveUploads(box);
    }
    saySaved(pulls.get(view), [...own.values()]);
    views.delete(view);
    for (const box of own.values()) stopWaiting(box);
    sought.delete(view);
    pulls.delete(view);
    dropped.delete(view);
    answers.delete(view);
    if (discarded?.view === view) setDiscarded(undefined);
    heard.delete(view);
    caught.delete(view);
    early.delete(view);
  }
  for (const [key, { view }] of commentables) if (!kept.has(view)) commentables.delete(key);
  saveAgainSoon();
}

/** The box focus was in, in each view, as it was last left. */
const leftIn = tabState<Box | undefined>(() => undefined);

/** Notes which of view `view`'s boxes has focus, as it's left. */
export function noteFocusIn(view: string): void {
  leftIn.set(
    view,
    [...(views.get(view)?.values() ?? [])].find((box) => box.composer && box.state.focused),
  );
}

/**
 * Has the box focus was in as view `view` was left take it again as it's drawn, now the view is back,
 * however much the reader did in others since, so they go on writing where they were. One that
 * closed meanwhile, as one sent does, takes nothing. In a tab that's back, as after a restart, it's
 * the box they were writing in as it went, once that's open again ({@link goOnIn}): with a key that
 * isn't text, a click or the wheel before then, it opens without focus.
 */
export function focusAgainIn(view: string): void {
  if (coming?.at.view !== view) notComing();
  const box = leftIn.get(view);
  const at = writingIn.get(view);
  if (!box && !coming && at) goOnIn({ ...at, view }, takeMeanwhile(true));
  if (!box?.open || box.composer || views.get(view)?.get(box.key) !== box) return;
  if (box.kept) box.kept = { ...box.kept, focused: true, inputs: inputsSoFar() };
  else box.focusOnOpen = true;
}

/** The threads of each view a reply box is open in, by their ids. */
export const replying = tabState<ReadonlySet<string>>(() => new Set());

/**
 * The comments of each view's threads an edit box is open on, by their ids: a comment's text shows
 * once, in its box, from the edit opening to its card showing what was saved.
 */
export const editing = tabState<ReadonlySet<string>>(() => new Set());

/**
 * The boxes of each view its timeline draws: the pull request's own, if there's one yet, and the
 * edits of your comments on the pull request itself that are open, by the comments' ids.
 */
export interface TimelineBoxes {
  readonly own: Box | undefined;
  /**
   * Where the pull request's draft opens while it isn't the timeline's: under the code block it was
   * written on (`block`), or, while Lo can't tell yet whether the overview has the block, in no box
   * until it can (`waits`). Nothing while it's the timeline's, or there's none.
   */
  readonly away: 'block' | 'waits' | undefined;
  readonly edits: ReadonlyMap<string, Box>;
}

export const timelineBoxes = tabState<TimelineBoxes>(() => ({
  own: undefined,
  away: undefined,
  edits: new Map(),
}));

/**
 * Whether the box at the end of each view's timeline was asked for before its rows were read: the
 * timeline draws it without them, so what's typed next goes in it.
 */
export const aheadOfRows = tabState<boolean>(() => false);

/**
 * Which of the drafts on the pull request itself of view `view` its timeline's own box shows, of
 * those that are its ({@link isPullsOwn}): the one that box has, with words in it, is the one on the
 * very line there.
 */
function pullsOwn(view: string): Box | undefined {
  return draftAmong(
    [...boxesOf(view).values()].filter(isPullsOwn),
    (box) => box.composer !== undefined && box.drawnIn === 'timeline' && hasWords(box),
  );
}

/** Notes which boxes view `view`'s timeline draws, as a box opens or goes, or its block does. */
function timelineChanged(view: string): void {
  let own = pullsOwn(view);
  let away: TimelineBoxes['away'];
  const edits = new Map<string, Box>();
  for (const box of views.get(view)?.values() ?? []) {
    const { place } = box.state;
    if (place.kind === 'conversation') {
      // One on its way is a row there, no draft.
      if (box.laid) continue;
      if (isPullsOwn(box)) own ??= box;
      else away = opensUnderBlock(view, homeRow(box.home)) === true ? 'block' : 'waits';
    } else if (place.kind === 'edit' && place.thread === null && box.open) {
      edits.set(place.comment, box);
    }
  }
  const was = timelineBoxes.get(view);
  const same =
    was.own === own &&
    was.away === away &&
    was.edits.size === edits.size &&
    [...edits].every(([id, each]) => was.edits.get(id) === each);
  if (!same) timelineBoxes.set(view, { own, away, edits });
}

/**
 * The box at `place` in view `view`, which its timeline draws: the one there is, or a new one, with
 * no text yet. A new one is noted as the timeline's. Nothing while the pull request's draft opens
 * elsewhere, as under the code block it was written on: it opens in one box only.
 */
export function timelineBox(view: string, place: DraftPlaceRow): Box | undefined {
  // The one it's showing, whichever of the comments there that is.
  const shown = pullsOwn(view);
  if (shown) return shown;
  const own = boxesOf(view);
  for (const each of own.values()) {
    if (!each.laid && samePlace(each.state.place, place)) return undefined;
  }
  const box = new Box(view, nextAt(view, place), 'now', '');
  box.open = true;
  // A draft discarded here stays so, whatever main sent before it heard.
  own.set(box.key, box);
  queueMicrotask(() => timelineChanged(view));
  return box;
}

/**
 * `c` in view `view`'s timeline while the pull request's draft opens under the code block it was
 * written on, or waits for Lo to tell whether it does: the draft comes to the timeline's box, its
 * text as it is, and keeps no block, as `c` on a block takes it there. Says whether there was one to
 * bring: none while the timeline's box has a draft of its own.
 */
export function bringToTimeline(view: string): boolean {
  const written = [...boxesOf(view).values()].filter(
    (each) => each.state.place.kind === 'conversation' && !going(each),
  );
  const box = written.some(isPullsOwn) ? undefined : draftAmong(written);
  if (!box) return false;
  const { composer } = box;
  box.composer = undefined;
  box.drawnIn = undefined;
  box.drawnBlock = undefined;
  composer?.dismiss();
  box.home = IN_DIFF;
  box.set({ where: undefined });
  box.open = true;
  box.focusOnOpen = true;
  if (box.state.text.trim() !== '') save(box, box.state.place, box.state.text, null);
  replyingChanged(view);
  return true;
}

/**
 * Opens the edit at `place`, of your comment on the pull request itself, in view `view`'s timeline,
 * in the comment's card, focused: the one there is, with its draft as it was left, or one starting
 * from `base`, GitHub's text.
 */
export function openInTimeline(view: string, place: DraftPlaceRow, base: string): Box {
  const own = boxesOf(view);
  const key = placeKey(place);
  let box = own.get(key);
  if (!box) {
    box = new Box(view, place, 'review', base);
    box.base = base;
    own.set(key, box);
    dropped.get(view)?.delete(key);
  } else if (!box.composer && isBlank(box)) {
    box.base = base;
    box.set({ text: base });
  }
  box.open = true;
  box.focusOnOpen = true;
  box.composer?.focus();
  replyingChanged(view);
  return box;
}

/**
 * The events of a box the timeline draws. `Esc` in normal mode, or in the preview, leaves it,
 * keeping its draft: the pull request's own box stays where it is, and an edit's closes, its card
 * showing the comment again, and is discarded where it has no words of the reader's. Focus goes back
 * to the timeline's list, as `leave` does. Files are attached as in the diff's boxes.
 */
export function timelineEvents(box: Box, leave: () => void): ComposerEvents {
  return {
    change(text) {
      if (box.taking) {
        box.set({ text });
        return;
      }
      box.set({ text, restored: undefined });
      box.saveSoon();
      treeAhead(box, true);
    },
    submit(key) {
      pressedSend(box, sends(box, key));
    },
    close(keep) {
      const { view } = box;
      if (box.state.place.kind === 'conversation') {
        box.saveNow();
        leave();
        // Left empty, it gives way to a draft that waited, as one a toast said didn't go.
        timelineChanged(view);
        return;
      }
      box.open = false;
      if (keep && hasWords(box)) box.saveNow();
      else keepNothing(box);
      replyingChanged(view);
      leave();
    },
    mode(mode) {
      box.set({ mode });
    },
    preview(on) {
      box.set({ previewing: on });
    },
    // Files are attached as in the diff's boxes, and nothing while its text is held.
    attach() {
      if (!sendingNow(box.state)) pickFiles(box);
    },
    files(files) {
      if (!sendingNow(box.state)) attachFiles(box, files);
    },
    dragging(count) {
      draggingOver(box, count);
    },
  };
}

/** The frame a box drawn outside any code view gets, as the window feature draws frames. */
export function outsideFrame(box: Box): Parameters<WritingDiff['compose']>[3] {
  return framer?.(box);
}

/**
 * Notes `composer` as `box`'s editor, drawn in its view's timeline, so the box is open; `left` takes
 * focus once it goes while it had it.
 */
export function drawnInTimeline(box: Box, composer: Composer, left: () => void): void {
  drawnOutside(box, composer, left, 'timeline');
}

/** Notes `composer` as `box`'s editor, drawn outside any code view, as {@link drawnInTimeline} says. */
function drawnOutside(
  box: Box,
  composer: Composer,
  left: () => void,
  where: 'timeline' | 'ahead',
): void {
  box.composer = composer;
  box.drawnIn = where;
  box.drawnBlock = undefined;
  box.open = true;
  box.left = left;
  if (sendingNow(box.state)) composer.freeze(true);
  box.set({ mode: composer.mode });
  treeAhead(box, false);
  cameBack(box);
}

/**
 * The timeline stopped drawing `composer`, `box`'s editor, as when the timeline goes. Unless it was
 * closed already or taken elsewhere, it's taken down, and a box still open opens where it opens now:
 * under the code block it was written on, if the overview has it now, though the block was drawn
 * while the timeline still had the draft.
 */
export function leftTimeline(box: Box, composer: Composer): void {
  if (box.composer !== composer) return;
  box.composer = undefined;
  box.drawnIn = undefined;
  box.drawnBlock = undefined;
  composer.dismiss();
  if (box.open) queueMicrotask(() => reopen(box.view));
}

/**
 * Notes which threads of view `view` a reply box is open in, as a box opens or goes: their cards
 * offer no reply of their own meanwhile. The card that changes is the reader's doing. Notes which
 * boxes its timeline draws, too.
 */
function replyingChanged(view: string): void {
  noteSoon();
  timelineChanged(view);
  marksSoon(view);
  boxesChanged(view);
  missedChanged(view);
  const now = new Set<string>();
  // Each comment an edit box is open on, with its thread.
  const edits = new Map<string, string>();
  for (const box of views.get(view)?.values() ?? []) {
    const { place } = box.state;
    if (!box.open) continue;
    if (place.kind === 'reply') now.add(place.thread);
    else if (place.kind === 'edit' && place.thread !== null) edits.set(place.comment, place.thread);
  }
  const diff = writingDiff(view);
  const edited = editing.get(view);
  if (edited.size !== edits.size || [...edits.keys()].some((each) => !edited.has(each))) {
    // The card that draws without its comment, or with it again, is the reader's doing too.
    const threads = new Set(edits.values());
    for (const each of edited) {
      const thread = edits.has(each) ? undefined : threadOf(view, each);
      if (thread !== undefined) threads.add(thread);
    }
    if (diff) for (const thread of threads) claimBriefly(diff, thread);
    editing.set(view, new Set(edits.keys()));
  }
  const was = replying.get(view);
  if (was.size === now.size && [...now].every((thread) => was.has(thread))) return;
  for (const thread of new Set([...was, ...now])) {
    if (was.has(thread) !== now.has(thread) && diff) claimBriefly(diff, thread);
  }
  replying.set(view, now);
}

/**
 * Each view's threads that hold a draft whose box is closed, a reply's or an edit's, which share
 * the dot on their mark with a pending comment beside lines: the popover's head says which.
 */
export const drafted = tabState<ReadonlySet<string>>(() => new Set());

/** The views whose diff is told of their drafts once what's changing them is done. */
const marking = new Set<string>();

/** Tells view `view`'s diff of its drafts once what's changing them is done: once for them all. */
export function marksSoon(view: string): void {
  if (marking.has(view)) return;
  marking.add(view);
  queueMicrotask(() => {
    marking.delete(view);
    markDrafts(view);
  });
}

/**
 * Tells view `view`'s diff, and its overview's code blocks, of the comments written in them that
 * aren't sent, which their marks show beside lines: a new comment's while its box is open there,
 * and once it's closed with words in it, and a reply's or an edit's once its box is closed with
 * words in it. Each one's mark opens its box again. Notes which threads hold one of the last,
 * whose popover's head says so.
 */
export function markDrafts(view: string): void {
  const diff = writingDiff(view);
  const marks: DraftMark[] = [];
  const onBlocks = new Map<string, { box: Box; mark: DraftMark }[]>();
  const threads = new Set<string>();
  for (const box of views.get(view)?.values() ?? []) {
    const { place } = box.state;
    // One sent and not known to have gone is a draft still, as nobody knows it went: its mark is
    // where "Check again" is. One on its way is the comment drawn there.
    if (sentBoxes.has(box) || box.laid) continue;
    // One written in ahead of the diff is on its way to its place there, or closes.
    if (box.composer && box.drawnIn === 'ahead') continue;
    const opens = opensAt(box);
    if (opens.kind === 'block') {
      const mark = blockMark(box, opens.block);
      if (!mark) continue;
      const key = keyOfBlock(opens.block);
      onBlocks.set(key, [...(onBlocks.get(key) ?? []), { box, mark }]);
      if ('thread' in mark.at) threads.add(mark.at.thread);
      continue;
    }
    if (place.kind === 'conversation' || opens.kind !== 'diff') continue;
    const shown = box.composer !== undefined && box.drawnIn === 'diff';
    const written = hasWords(box);
    const open = () => showDraft(box);
    if (place.kind === 'thread') {
      if (!shown && !written) continue;
      const at = diff && inDiffAt(box, diff)?.at;
      if (!at) continue;
      // The newer push it was moved to is on screen.
      if (place.commit.toLowerCase() === diff.drawn().at.toLowerCase()) box.before = undefined;
      const { lines } = box.before ?? place;
      marks.push({ at, words: lineRefText({ lines }, true), shown, open });
      continue;
    }
    if (shown || !written || place.thread === null) continue;
    threads.add(place.thread);
    // Its thread's mark, wherever the thread is drawn, once it is: the diff finds it.
    marks.push({ at: { thread: place.thread }, words: '', open });
  }
  const was = drafted.get(view);
  if (was.size !== threads.size || [...threads].some((each) => !was.has(each))) {
    drafted.set(view, threads);
  }
  diff?.setDrafts(marks);
  countKept(view, diff);
  for (const block of writingBlocks(view)) {
    // Of blocks drawn the same, each marks them on its own code's lines, and its marks open them
    // in it.
    const { file } = block.block;
    const own = (onBlocks.get(block.block.key) ?? []).map(({ box, mark }) => ({
      ...mark,
      at: 'file' in mark.at ? { ...mark.at, file } : mark.at,
      open: () => showDraft(box, block),
    }));
    block.setDrafts(own);
  }
}

/**
 * The mark of box `box`, on its code block, `home`, as {@link markDrafts} has it: a new comment's,
 * on any place, on the lines it was written on, while it's open there or once it's closed with
 * words in it; a reply's or an edit's on its thread's, once it's closed with words in it. None
 * while it's open elsewhere, as the pull request's in the timeline's box.
 */
function blockMark(box: Box, home: DraftHomeRow): DraftMark | undefined {
  const shown = box.composer !== undefined && box.drawnIn === 'block';
  const written = hasWords(box);
  if (box.composer !== undefined && !shown) return undefined;
  const open = () => showDraft(box);
  const thread = inThread(box.state.place);
  if (thread !== undefined) {
    return shown || !written ? undefined : { at: { thread }, words: '', open };
  }
  const block = writingBlock(box.view, keyOfBlock(home));
  if (!block || (!shown && !written)) return undefined;
  const { side, from, to } = home.at;
  const end = { side: side === 'old' ? ('LEFT' as const) : ('RIGHT' as const), number: to };
  const lines = { start: from === to ? null : { ...end, number: from }, end };
  return { at: blockAt(block, home), words: lineRefText({ lines }, true), shown, open };
}

/** The thread of view `view` that holds the comment with id `id`, by its own. */
function threadOf(view: string, id: string): string | undefined {
  return rowsOf(view).find((row) => row.comments.some((each) => each.id === id))?.id;
}

/**
 * Has what next comes under thread `thread` in `diff` be the reader's doing, for as long as a card
 * takes to be drawn again: what comes in the second frame from now, after the next has laid it out
 * and measured it. One the diff doesn't draw comes back `at` where it was.
 */
export function claimBriefly(diff: WritingDiff, thread: string, at?: ThreadView['at']): void {
  const release = diff.claimThread(thread, at);
  requestAnimationFrame(() => requestAnimationFrame(release));
}

/**
 * The box the diff or a block took down as it was drawn again: one the diff took down, open, is
 * kept, and opens again as it was once the diff is drawn anew ({@link placeKept}); one from a
 * block the overview no longer has, where it opens now.
 */
export function takenDown(box: Box, composer: Composer): void {
  if (box.composer !== composer) return;
  box.composer = undefined;
  // A block goes as its overview changes: its boxes open where they open now, once it's gone. One
  // whose comment is on its way says how that went in a toast, unless it's drawn again first.
  if (box.drawnIn === 'block') {
    box.wasOpen = box.open;
    queueMicrotask(() => reopen(box.view));
  }
  // The diff is drawn again: a box open there stays in its box, as it was, once the diff drawn
  // anew places it, whatever the overview did meanwhile. Until a box takes it, it's in none, and
  // the status bar counts it, unless it's on its way. The diff drawn anew may be drawn already, as
  // one drawn over the last is before the last goes: it places the box now.
  else if (box.drawnIn === 'diff' && box.open) {
    keepFrom(box, composer);
    if (!keptOnScreen(box)) return;
    box.away = !sendingNow(box.state) && hasWords(box);
    marksSoon(box.view);
    restoreSoon(box.view);
  }
}

/** Keeps box `box` as `composer` has it, to open again as it was once the diff is drawn anew. */
function keepFrom(box: Box, composer: Composer): void {
  box.kept = { box: composer.keep(), focused: box.hadFocus, inputs: inputsSoFar() };
}

/**
 * Whether box `box`, kept as the diff took it down, is kept on screen: its view is the one on
 * screen, and its tab is still open. A tab left, or closed, takes its diff down with it: its boxes
 * aren't counted then, and the diff drawn as the tab is shown again places them.
 */
function keptOnScreen(box: Box): boolean {
  return activeTab()?.id === box.view && views.get(box.view)?.get(box.key) === box;
}

/** The views whose diff opens their boxes once its drawing is done. */
const restoring = new Set<string>();

/**
 * Has view `view`'s diff open the boxes that should show in it, as {@link restore} does, once its
 * drawing is done: once for however much of it changed.
 */
export function restoreSoon(view: string): void {
  if (restoring.has(view)) return;
  restoring.add(view);
  queueMicrotask(() => {
    restoring.delete(view);
    restore(view);
  });
}

/**
 * Whether a box in `state` has a draft "Discard draft" can take, or why not: one with no text has
 * nothing to discard, and one whose comment is on its way is held.
 */
export function discardable(state: BoxState): true | string {
  if (sendingNow(state)) return 'Sending…';
  return state.text.trim() !== '' || NOTHING_TO_DISCARD;
}

/**
 * "Discard draft", as the control in a box's foot and as a command on the box: there for any box
 * with text but one whose comment is on its way. "Undo" brings the draft back for a few seconds.
 */
export const discarding: Handler<BoxTarget> = {
  run(target) {
    const box = boxNamed(target.box);
    if (box && discardable(box.state) === true) act(box, 'discard');
  },
  enabled: (target) => {
    const box = boxNamed(target.box);
    if (box === undefined) return 'The comment box has closed.';
    // Being sent, it's held as one on its way is.
    return discardable(drawing.has(box) ? { ...box.state, busy: true } : box.state);
  },
  listed: (target) => boxNamed(target.box) !== undefined,
};

/**
 * What a box's note offers, as a command on the box: there only while the box offers it, in its
 * frame's menu and in the palette. Offers that read the same, as both ways to "Show latest" do, are
 * one command, which does whichever the box offers.
 */
export function offering(...among: readonly Offer[]): Handler<BoxTarget> {
  const offerIn = (target: BoxTarget) => {
    const box = boxNamed(target.box);
    const offers = box && offersOf(box.state, pullOf(box.view)?.newStart !== undefined);
    return among.find((each) => offers?.includes(each));
  };
  return {
    run(target) {
      const box = boxNamed(target.box);
      const offer = offerIn(target);
      if (box && offer !== undefined) act(box, offer);
    },
    // Listed only where its note offers it. Elsewhere it has no reason to give: a key bound to it
    // does nothing, and says nothing.
    enabled: (target) => offerIn(target) !== undefined || '',
    listed: (target) => offerIn(target) !== undefined,
  };
}

/**
 * "Move comment to file", as a command on a box: from its lines button's menu, on a new comment's
 * lines, and where its note offers it, as after GitHub took no comment on its lines.
 */
export const movingToFile: Handler<BoxTarget | LinesTarget> = {
  run(target) {
    const box = boxNamed(target.box);
    if (!box) return;
    if (target.kind === 'box') {
      void onFileOffered.run(target);
      return;
    }
    if (heldWhere(box) === undefined) toFile(box, true);
  },
  enabled(target) {
    if (target.kind === 'box') return onFileOffered.enabled?.(target) ?? true;
    const box = boxNamed(target.box);
    if (!box) return 'The comment box has closed.';
    return heldWhere(box) ?? true;
  },
  // From the lines button's menu, only where the comment goes on lines: a code block's may go on
  // their file already, or the pull request.
  listed: (target) =>
    target.kind === 'box'
      ? (onFileOffered.listed?.(target) ?? true)
      : linesChange(target.box) && onLines(target.box),
};

/** Whether box `id`'s comment goes on lines. */
function onLines(id: string): boolean {
  const place = boxNamed(id)?.state.place;
  return place?.kind === 'thread' && place.lines !== null;
}

/** "Move comment to file" where a box's note offers it. */
const onFileOffered = offering('onFile');

/**
 * The path in the base of the file `onHead` is in, for one the pull request renames at the head on
 * screen. One gone there is named by its path in the base, as GitHub names one it deletes.
 */
function previousOnHead(view: string, onHead: CommentOnHead): string | null {
  return onHead.kind === 'gone' ? null : previousAt(view, onHead.path);
}

/** A file's path in the base at the head on screen, for one the pull request renames there. */
function previousAt(view: string, path: string): string | null {
  const state = diffStateOf(view);
  if (state?.comparison !== null) return null;
  const file = state.files?.find((each) => each.path.text === path);
  return file?.previous && file.previous.text !== path ? file.previous.text : null;
}

/**
 * `c` on a code block of view `tab`'s overview, `target`: a box on the block's lines, or the
 * cursor's line in its code, or the lines `v` selected there, beside lines in the block's popover
 * under the last of them, and between lines under them. The lines are mapped to the head on
 * screen: where GitHub takes a comment on them there, it goes on them; otherwise on their file,
 * where the pull request changes or deletes it; otherwise on the pull request itself. Its head says
 * where it goes and why, where that's not the lines the block shows.
 */
export async function commentOnBlock(tab: PullTab, target: Target, how: Send): Promise<void> {
  const view = tab.id;
  const found = blockLines(view, target);
  if (typeof found === 'string') {
    refuse(found);
    return;
  }
  const { writing, at } = found;
  const { block } = writing;
  const head = pullOf(view)?.shown ?? undefined;
  if (head === undefined) {
    refuse(OPENING);
    return;
  }
  knowPull(tab);
  const lines =
    'line' in at
      ? { side: at.side, from: at.line, to: at.line }
      : { side: at.side, from: Math.min(at.from, at.to), to: Math.max(at.from, at.to) };
  const now = commentOnHeadNow(view, block.commit, block.path, lines);
  const onHead = now ?? (await commentOnHead(view, block.commit, block.path, lines));
  // The reader moved on meanwhile: to another push or tab, or the diff, or the block let go.
  const moved = pullOf(view)?.shown !== head || activeTab()?.id !== view || !overviewOnScreen(view);
  if (moved || !writingBlocks(view).includes(writing)) return;
  // The box is open before main says which lines there take a comment, as if these do, and its
  // comment goes where main says once it has.
  const known = takenOnBlock(view, block, head, onHead);
  const screen = block.from === null ? Screen.full(head) : Screen.replayed(block.from, head);
  const takes = commentableOn(screen, known ?? takesThese(onHead));
  const goes = blockComment(onHead, takes);
  const home: Home = {
    kind: 'block',
    block: {
      commit: block.commit.toLowerCase(),
      path: block.path,
      block: block.named,
      at: lines,
      ...startIn(block, lines.side),
      why: whyOf(goes),
      head: head.toLowerCase(),
    },
  };
  const place =
    goes.kind === 'pull'
      ? ON_PULL
      : placeOf(head, onHead.path, goes.kind === 'lines' ? goes.lines : undefined);
  // On one line, with none selected, a draft closed on it opens, as in the diff.
  const meant = draftAt(view, home, place, 'line' in at);
  // Its comment goes where it did already.
  const placed = known !== undefined || (meant !== undefined && onLineOf(meant, home, place));
  const where = whereOf(view, home.block, place);
  const box = openAt(view, undefined, home, place, how, '', where, writing, meant);
  if (placed || !box?.composer || box.home.kind !== 'block' || placings.has(box)) return;
  const shown = writing.lines(lines.side);
  const { block: settled } = box.home;
  settleLater(
    { kind: 'block', box, writing, home: settled, shown },
    { settled, where, opened: true },
  );
}

/** What GitHub would say of a file that takes a comment on the lines `onHead` has, and on itself. */
function takesThese(onHead: CommentOnHead): Commentable {
  if (onHead.kind !== 'lines') return { kind: 'diff', hunks: [] };
  const { side, from, to } = onHead;
  const kinds = (side === 'old' ? '-' : '+').repeat(to - from + 1);
  return { kind: 'diff', hunks: [{ old: from - 1, new: from - 1, kinds }] };
}

/**
 * Where a reply's or an edit's box in thread `thread`, asked for in code block `writing` of view
 * `view`'s overview, is written: on the block, beside lines, in its popover, on the line the block
 * shows the thread on. Nothing between lines, nor where the block doesn't show the thread.
 */
export function homeInBlock(view: string, writing: WritingBlock, thread: string): Home | undefined {
  const head = pullOf(view)?.shown ?? undefined;
  if (!besideLines() || head === undefined) return undefined;
  const { block } = writing;
  const at = threadsOnBlock(rowsOf(view), block).find((each) => each.id === thread)?.at;
  if (at === undefined || !('line' in at)) return undefined;
  return {
    kind: 'block',
    block: {
      commit: block.commit.toLowerCase(),
      path: block.path,
      block: block.named,
      at: { side: at.side, from: at.line, to: at.line },
      ...startIn(block, at.side),
      why: null,
      head: head.toLowerCase(),
    },
  };
}
