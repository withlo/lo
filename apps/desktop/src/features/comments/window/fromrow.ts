// Writing in a thread, asked for on its row in a list, the threads panel's or the timeline's. It's
// written in the diff, which shows the thread first: at once where it has it on screen, and
// otherwise as the diff, another comparison or its file's lines come. Its box is open from the press
// all the same, with focus, ahead of the diff over the middle view (`./BoxAhead.tsx`), and goes in
// the diff as it is once the thread is there. It's a comment box as any other is, but nothing is
// sent from it before then. Where Lo knows at the press that the diff can't come to the thread, it
// says why, and no box opens. Where that turns out later, or the wait gets long, the box closes if
// nothing was typed in it, and otherwise says why and stays, so no key typed on is the list's. As
// the reader goes on to something else first, it closes. Whatever closes it, its text is a draft. An
// edit main refuses to start can't be saved as one: its words are a reply's draft, which the box goes
// on as, still sending nothing.

import { LOADING_SLOW_MS } from '@lo/ui';
import type { Send } from '@lo/ui/code';

import { currentMenu } from '../../../window/commands/menus.tsx';
import { refuse } from '../../../window/commands/notices.tsx';
import { overlay } from '../../../window/commands/overlays.tsx';
import { focusMiddle } from '../../../window/commands/registry.ts';
import {
  type AskedThere,
  diffOnScreen,
  dropAsked,
  onDiffDrawn,
  onDiffLines,
  onDiffState,
  writingDiff,
} from '../../diff/window/shared.ts';
import { couldntCompare, onRevisions } from '../../revisions/window/shared.ts';
import { onFront, type PullTab } from '../../tab/window/shared.ts';
import type { DraftPlaceRow } from '../contract.ts';
import {
  aheadBoxes,
  boxToWrite,
  closeAhead,
  dropStartedEdit,
  hasBox,
  keepWords,
  knowPull,
  putInDiff,
  writeAhead,
} from './boxes.ts';
import { neverShows, showThread, wayTo } from './panel.ts';
import { tell } from './Said.tsx';
import { held, shownAt } from './threads.ts';
import { NOT_HERE } from './writing.ts';

/** What's asked for on a thread's row. */
export interface Writing {
  /** Where it goes, as far as is known now: the diff on screen may say better once it's there. */
  readonly place: () => DraftPlaceRow;
  /** What its box's main button does. */
  readonly how: Send;
  /** What a new box starts with: for an edit, the comment as it is. */
  readonly text?: string | undefined;
  /**
   * For an edit, has main start its draft, which keeps what it's from. Says why where main doesn't,
   * once it has told the reader, as a line with no full stop.
   */
  readonly start?: (() => Promise<string | undefined>) | undefined;
}

/** What draws a box ahead of the diff, by its attribute. */
const AHEAD = '[data-lo-ahead]';

/** What the box says, or the status bar, once the thread's diff has taken its time. */
const STILL_LOADING = 'The thread’s diff is still loading';

/** Whether `at` is in the box written in ahead of the diff. */
function inBox(at: EventTarget | null | undefined): boolean {
  return at instanceof Element && at.closest(AHEAD) !== null;
}

/** Whether `at` is in that box, or in a menu, the palette or the keys' list open over it. */
function staysAt(at: EventTarget | null): boolean {
  return inBox(at) || inBox(overlay()?.from) || inBox(currentMenu()?.from);
}

/** Gives focus back to `from`, which had it, or to the middle view where that's out of sight now. */
function giveBack(from: Element | null): void {
  if (from instanceof HTMLElement && !from.closest('[inert]')) from.focus({ preventScroll: true });
  if (document.activeElement !== from) focusMiddle();
}

/** What `text`, in the box of an edit, has more than `was`, the comment it's of, or else all of it. */
function addedTo(was: string, text: string): string {
  return (text.startsWith(was) ? text.slice(was.length) : text).trim();
}

/** Has the reader write in thread `thread` of `tab`'s what `writing` says, asked for on its row. */
export function writeFromRow(tab: PullTab, thread: string, writing: Writing): void {
  const view = tab.id;
  const way = wayTo(view, thread);
  if ('why' in way) {
    refuse(way.why);
    return;
  }
  const from = document.activeElement;
  const stops: (() => void)[] = [];
  /** The box is in the diff, or closed. */
  let over = false;
  /** The box says why it doesn't go in the diff: that won't show the thread, or it's no edit's. */
  let given = false;
  /** The diff has come to the thread, its lines perhaps still to come. */
  let shown = false;
  let compared = false;
  /** Text is being composed, as with an input method or a dead key. */
  let composing = false;
  /** Main has the edit's draft started, where it's an edit. */
  let ready = writing.start === undefined;
  /** There's a box for the diff to have. */
  let begun = false;
  /** The frame it's looked at again in, while the diff is drawn unseen. */
  let unseen = 0;

  const asked: AskedThere = {
    shown() {
      shown = true;
      if (begun) put();
    },
    ours: staysAt,
  };
  /** Has the diff come to the thread. Says whether it can: where it can't, that's said. */
  const show = (): boolean => {
    const how = showThread(tab, thread, asked);
    if (how === 'compare') compared = true;
    return how !== 'why';
  };
  if (!show()) return;

  aheadBoxes.get(view)?.close();
  knowPull(tab);
  const place = writing.place();
  const fresh = writing.start !== undefined && !hasBox(view, place);
  let box = boxToWrite(view, place, writing.how, writing.text);
  /** Whose it is, as it's asked for: a tab that closes no longer says. */
  const as = box.login ?? '';
  const was = box.state.text;
  const typed = () => box.state.text !== was;
  /** It's an edit this started that nobody changed: its draft goes as it closes. */
  const untouched = () => fresh && !typed();

  /** Nothing waits any more. */
  const end = () => {
    over = true;
    cancelAnimationFrame(unseen);
    for (const stop of stops) stop();
    dropAsked(view, asked);
  };
  /** The box closes, its text a draft. */
  const leave = () => {
    if (over) return;
    end();
    closeAhead(box, untouched());
    if (ready && untouched()) dropStartedEdit(view, place, as);
  };
  /** The same, focus back where it was asked for. */
  const close = () => {
    leave();
    giveBack(from);
  };
  /**
   * The wait is over, or long, because `why`: a box nobody typed in closes, and otherwise it says so
   * and stays.
   */
  const say = (why: string) => {
    if (over) return;
    if (!typed()) {
      if (inBox(document.activeElement)) close();
      else leave();
      refuse(why);
      return;
    }
    box.saveNow();
    const says = `${why}. Saved as a draft.`;
    box.set({ ahead: says });
    tell(says);
  };
  /** Puts the box in the diff, once that can have it. Says whether it did. */
  const put = (): boolean => {
    const at = shownAt(view, thread);
    if (over || given || !shown || !ready || composing || at === undefined) return false;
    const diff = writingDiff(view);
    if (!diffOnScreen(view) || diff?.awaits(at.file) !== false) return false;
    // What's open over it gives focus back to it first.
    if (aheadBoxes.get(view)?.box === box && !inBox(document.activeElement)) return false;
    // It goes there in the frame the diff is first seen in: in no frame are there none, or two.
    if (!diff.seen()) {
      cancelAnimationFrame(unseen);
      unseen = requestAnimationFrame(() => void put());
      return false;
    }
    // A draft with words in it from before stays on the lines it's of.
    if (putInDiff(box, was === '' ? writing.place() : undefined)) {
      end();
      return true;
    }
    given = true;
    say(NOT_HERE);
    return false;
  };
  begun = true;
  if (writing.start) {
    void writing.start().then((why) => {
      if (why === undefined) {
        ready = true;
        if (!over) put();
        // It closed first.
        else if (untouched()) dropStartedEdit(view, place, as);
        return;
      }
      // What was typed is no edit's draft, which can't be sent: it's a reply's.
      const words = fresh ? addedTo(was, box.state.text) : '';
      const reply = { kind: 'reply', thread } as const;
      const here = !over && inBox(document.activeElement);
      if (here && typed()) {
        // Whoever is typing goes on in a box: no letter of theirs is a key of the list's.
        given = true;
        if (!fresh) {
          say(why);
          return;
        }
        const edited = box;
        box = keepWords(view, reply, words);
        writeAhead({ box, goes: `${why}. Saved as a draft reply.`, close, left: moved });
        closeAhead(edited, true);
        dropStartedEdit(view, place, as);
        return;
      }
      if (here) close();
      else leave();
      // Its tab closed, or acts as another account: the words stay where they were kept.
      if (!fresh || !hasBox(view, place)) return;
      dropStartedEdit(view, place, as);
      if (words !== '') keepWords(view, reply, words);
    });
  }
  if (put() || over) return;

  /** Whether the diff will show the thread after all: `drawn`, it's just been drawn. */
  const check = (drawn = false) => {
    if (over || given || (shown && shownAt(view, thread))) return;
    const never = neverShows(view, thread, drawn);
    if (!never || (never.kind === 'compare' && !compared && show())) return;
    given = true;
    say(never.kind === 'why' ? never.why : (couldntCompare(view, never.compared) ?? NOT_HERE));
  };
  // Where focus is once what moves it has: in the box, or what's open over it, or elsewhere.
  const look = () => {
    if (over) return;
    if (staysAt(document.activeElement)) put();
    else leave();
  };
  const moved = () => void setTimeout(look);
  const pressed = ({ target }: Event) => {
    if (!staysAt(target)) leave();
  };
  const composes = ({ type, target }: Event) => {
    if (!inBox(target)) return;
    composing = type === 'compositionstart';
    if (!composing) moved();
  };
  document.addEventListener('focusin', moved);
  document.addEventListener('focusout', moved);
  window.addEventListener('pointerdown', pressed, true);
  window.addEventListener('compositionstart', composes, true);
  window.addEventListener('compositionend', composes, true);
  const limit = setTimeout(() => {
    if (!given) say(STILL_LOADING);
  }, LOADING_SLOW_MS);
  stops.push(
    () => {
      document.removeEventListener('focusin', moved);
      document.removeEventListener('focusout', moved);
      window.removeEventListener('pointerdown', pressed, true);
      window.removeEventListener('compositionstart', composes, true);
      window.removeEventListener('compositionend', composes, true);
      clearTimeout(limit);
    },
    onFront(leave),
    onDiffDrawn((drawn) => {
      // It's said before the diff has its threads.
      if (drawn !== view) return;
      queueMicrotask(() => {
        if (!put()) check(true);
      });
    }),
    onDiffLines((of) => {
      // It's said before the lines are drawn, or after, in the same task.
      if (of === view) queueMicrotask(put);
    }),
    onDiffState(view, () => check()),
    onRevisions(() => check()),
    held.subscribe(() => check()),
    aheadBoxes.subscribe(() => {
      // Its draft was discarded, or its view was switched to another account.
      if (!over && aheadBoxes.get(view)?.box !== box) end();
    }),
  );
  writeAhead({ box, goes: `Going to ${way.where}…`, close, left: moved });
  moved();
}
