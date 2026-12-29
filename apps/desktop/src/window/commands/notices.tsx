// The window's notes: toasts at the bottom of the window that go by themselves. Up to three stack,
// the newest lowest, each with time of its own, so a second note never wipes out the first: four
// seconds, or eight for one with a button or Details, which also stays while its Details is open.
// Its button takes it away. None goes while the reader is in another window. Something asked for
// that finished, such as a GitHub stack made, says so here, in a line.
//
// A key pressed for a command that can't run, with no control in view to say why, says the reason
// alone, in the status bar, and the next press takes it away: what it says is of the last one. Where
// the bar can't, it's a toast, which goes the same way. Where the command opens a field, as `c` does
// a comment box, the reader may type on without looking: those letters run no command, and are no
// press either, so the reason is still there as they look up.
//
// A note is one line: the result (`announce`), what came with it (`remark`), or the reason
// (`refuse`). A failure is said where it happened, in a `Problem` or on the control that was
// pressed. Only one with nothing in view to host it is a note, at danger tone, with what main said
// behind Details where it said something: `fail` for what failed alone, as for a key pressed with
// no control for it on screen, and `notify` for what failed with why under it, as for a command run
// from the menu. What a note says first is what happened, never a command's name. Its icon says
// which a note is: a tick for what's done, a failure's for what failed, a warning's for what can't
// be done here at all or wants a look, and an info icon for a reason.

import {
  StatusItem,
  Ticks,
  TOAST_MAX,
  TOAST_MS,
  ToastStack,
  toastTime,
  type StackedToast,
  type ToastAction,
} from '@lo/ui';
import { isModifier, takeKeys, takeTyping, typesText } from '@lo/ui/commands';
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';

/**
 * How long a note stays, in ms, while the pointer and focus are off it. One with a button or
 * Details stays twice as long: see `toastTime`.
 */
export const NOTICE_TIME = TOAST_MS;

/**
 * What a note says: a line, and under it, for a failure that has one, why, a line a reason.
 * `done` for what finished.
 */
export interface Note {
  readonly title: string;
  readonly body: string;
  readonly done?: boolean | undefined;
  /** Its one button, as "Back" on a note that something moved. */
  readonly action?: ToastAction | undefined;
  /** What main or the system said of a failure, as it came, behind Details. */
  readonly details?: string | undefined;
  /**
   * `danger` for a failure, and `warning` for what can't be done here at all, as a check for
   * updates on a build from source, which isn't a failure, or for news that wants a look. Without
   * it, a note is a result when it's `done` and a reason when it isn't.
   */
  readonly tone?: 'warning' | 'danger' | undefined;
}

/**
 * A note on screen, told from the others by its id. Its toast is the same object for as long as it
 * shows, and a new one when it's said again, which starts its time over.
 */
interface Shown {
  readonly id: string;
  readonly note: Note;
  readonly toast: StackedToast;
  /** How a reason goes ({@link refuse}): nothing for any other note. */
  readonly refusal?: Refusal | undefined;
}

/** How the reason a press did nothing shows, and goes: there's one at most, the last press's. */
interface Refusal {
  /** Whether the status bar says it, rather than a toast. */
  readonly inBar: boolean;
  /** From when a press takes it away, as `Date.now` counts. */
  readonly until: number;
  /** Which it is of all said: said again, it's a new one, which a screen reader hears again. */
  readonly count: number;
  /** Whether the status bar says it until the next press, however long that takes. */
  readonly stays: boolean;
}

/** The notes on screen, oldest first. */
let shown: readonly Shown[] = [];
let made = 0;
const listeners = new Set<() => void>();

/** How many status bars are drawn that say why a press did nothing: one at most, the tab's. */
let bars = 0;

/** When the reader last pressed a key or the pointer. */
let pressed = 0;

/**
 * What the last press asked for, where that opens a field, which what's typed on is for: by `key`, as
 * it was pressed, the last of a sequence, or by none, as from a menu.
 */
let forField: { readonly key: string | undefined } | undefined;

/**
 * How long after the reason, or a letter typed on, the next still goes on with the words, in ms: a
 * key pressed on purpose, once the reason is read, comes later.
 */
const TYPING = 400;

/** How soon after a press a reason answers it, in ms: the reader is still looking for what it did. */
const ANSWERS = 300;

/** How long one that comes later stays, in ms, whatever is pressed: it was never seen otherwise. */
const READ = 1000;

/**
 * How many windows draw the notes. The stack that draws them counts each one's time, which stops
 * while the pointer is on it. With nothing drawing them, each still goes after its time.
 */
let drawing = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function set(next: readonly Shown[]): void {
  shown = next;
  for (const [id, timer] of timers) {
    if (next.some((each) => each.id === id)) continue;
    clearTimeout(timer);
    timers.delete(id);
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Counts `id`'s time from now, where nothing on screen does. */
function time(id: string): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const on = shown.find((each) => each.id === id);
  if (on?.refusal?.inBar === true ? on.refusal.stays : drawing > 0) return;
  timers.set(
    id,
    setTimeout(() => dismiss(id), on === undefined ? NOTICE_TIME : toastTime(on.note)),
  );
}

/** Takes the note `id` away: its time is up. */
function dismiss(id: string): void {
  if (shown.some((each) => each.id === id)) set(shown.filter((each) => each.id !== id));
}

/**
 * `note`, shown as `id`, going as its button is pressed: what that does or shows says the rest, and
 * may come under it. It goes first, so what that says is a note of its own.
 */
function goesOnPress(id: string, note: Note): Note {
  const { action } = note;
  if (!action) return note;
  const onClick = () => {
    dismiss(id);
    action.onClick();
  };
  return { ...note, action: { ...action, onClick } };
}

const same = (one: Note, other: Note) =>
  one.title === other.title &&
  one.body === other.body &&
  (one.done ?? false) === (other.done ?? false) &&
  one.action?.label === other.action?.label &&
  one.details === other.details &&
  one.tone === other.tone;

/** Whether the stack of toasts holds `each`: not a reason the status bar says. */
const stacked = (each: Shown) => each.refusal?.inBar !== true;

/** Whether the stack holds all the toasts it can. */
const full = () => shown.filter(stacked).length >= TOAST_MAX;

/**
 * Shows `asked` under the others. One already showing that says the same isn't said twice: it's the
 * newest again. Past three toasts, the oldest goes. A reason, `refusal`, takes the last one's place.
 * Gives its id.
 */
function show(asked: Note, refusal?: Refusal): string {
  const again = shown.find((each) => same(each.note, asked));
  if (!again) made += 1;
  const id = again?.id ?? `note-${made}`;
  const note = goesOnPress(id, asked);
  const rest = shown.filter(
    (each) => each !== again && (refusal === undefined || each.refusal === undefined),
  );
  const next: readonly Shown[] = [...rest, { id, note, toast: toastOf(id, note), refusal }];
  const kept = new Set(next.filter(stacked).slice(-TOAST_MAX));
  set(next.filter((each) => !stacked(each) || kept.has(each)));
  time(id);
  return id;
}

/** Starts the time of the note `id` over, if it's a toast still there. */
function startOver(id: string): void {
  if (!shown.some((each) => each.id === id && stacked(each))) return;
  set(shown.map((each) => (each.id === id ? { ...each, toast: toastOf(id, each.note) } : each)));
  time(id);
}

/** The newest note showing. */
export function notice(): Note | undefined {
  return shown.at(-1)?.note;
}

/** Every note showing, oldest first. */
export function notices(): readonly Note[] {
  return shown.map((each) => each.note);
}

/** Resolves once another note sends none away: now, or as one of three goes. */
function roomForNote(): Promise<void> {
  if (!full()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = subscribe(() => {
      if (full()) return;
      stop();
      resolve();
    });
  });
}

/** Settles once everything that waited for room so far ({@link onceRoom}) has had its turn. */
let turns: Promise<unknown> = Promise.resolve();

/**
 * Runs `say`, which shows one note at most, once that sends none away, and gives what it does. What
 * waits has its turn one after another, so two never go by the same free place.
 */
export function onceRoom<T>(say: () => T | Promise<T>): Promise<T> {
  const turn = turns.then(roomForNote).then(say);
  turns = turn.catch(() => undefined);
  return turn;
}

/** Whether a dialog's or the palette's scrim is over the window, and its status bar with it. */
const covered = () => document.querySelector('[data-lo-scrim][data-open]') !== null;

/**
 * Says why a press did nothing, as a command asked for by its key that can't run now, with no
 * control in view to say it: the reason alone, in a line with no full stop, such as "Sign in to
 * comment". Never the command's name. The status bar says it, and the next press takes it away, or
 * a few seconds do; one that comes a while after the press it answers stays long enough to read.
 * It's a toast instead where no bar can hold it: in a tab with none, under a dialog, with several
 * reasons, a line each, or with `action`, its one button, where the next step is one: "Comment on
 * file" for lines that take no comment. A toast with a button stays through what's pressed next.
 * Where the press asked for a field ({@link asksField}), what's typed on runs no command.
 */
export function refuse(reason: string, action?: ToastAction): void {
  const id = action
    ? show({ title: reason, body: '', action })
    : show({ title: reason, body: '' }, refusalNow(reason));
  if (forField) takeWords(forField.key, reason, id);
}

/**
 * The field the reader asked for didn't open, since what it's for was out of sight, and is back now.
 * It's nothing they need told, but if they type on, not looking, `reason` says what to press.
 */
export function onlyBroughtBack(reason: string): void {
  takeWords(forField?.key, reason);
}

/**
 * Says `line` of what the last press did in the status bar, as {@link refuse} says why one did
 * nothing: that it took something back, where the view only goes back to how it was.
 */
export function sayInBar(line: string): void {
  show({ title: line, body: '' }, refusalNow(line));
}

/** How `line`, said now of the last press, shows and goes. */
function refusalNow(line: string): Refusal {
  made += 1;
  const now = Date.now();
  return {
    inBar: bars > 0 && !line.includes('\n') && !covered(),
    until: now - pressed > ANSWERS ? now + READ : now,
    count: made,
    stays: forField !== undefined,
  };
}

/** Says whether what the reader asks for, as they do, opens a field to type in. */
export function asksField(opens: boolean): void {
  const { event } = window;
  forField = opens ? { key: event instanceof KeyboardEvent ? event.key : undefined } : undefined;
}

/**
 * Keeps what the reader types on, having asked for a field that didn't open, from running commands,
 * and `reason`, which says why, there meanwhile: note `id`, or from the first of it. A key held down is
 * no typing, nor is `asked`, the key that asked for the field: again, in a word or on purpose, it opens
 * that or says why it can't.
 */
function takeWords(asked: string | undefined, reason: string, id?: string): void {
  let said = id;
  takeTyping({
    pause: TYPING,
    typed: (event) => typesText(event) && !event.repeat && event.key !== asked,
    take: () => {
      pressed = Date.now();
      if (said === undefined) said = show({ title: reason, body: '' }, refusalNow(reason));
      else startOver(said);
    },
  });
}

/** The reader pressed something: what the last press was refused with goes, once it's been read. */
function heard(event: Event): void {
  if (event instanceof KeyboardEvent && isModifier(event.key)) return;
  pressed = Date.now();
  // Held down, a key is one press: what it was refused with is there while it is.
  if (event instanceof KeyboardEvent && event.repeat) return;
  forField = undefined;
  const over = shown.find((each) => each.refusal !== undefined && each.refusal.until <= pressed);
  if (over) dismiss(over.id);
}

/**
 * Takes away why the last press did nothing as the reader presses anything in `win`: the pointer, or
 * a key the key listener (`listen`) hears, but for one that only changes others or that something
 * else took, as what's typed on is ({@link takeWords}). Returns a function that stops.
 */
export function hearPresses(win: Window): () => void {
  const stopKeys = takeKeys((event) => {
    heard(event);
    return false;
  });
  win.addEventListener('pointerdown', heard, true);
  return () => {
    stopKeys();
    win.removeEventListener('pointerdown', heard, true);
  };
}

/**
 * Says that something asked for is done, in a line: the verb in the past, then what it acted on,
 * such as "Merged #264". Nothing for what already shows where the reader is looking. `action` is
 * its one button, where there's a way back from it: "Back".
 */
export function announce(title: string, body = '', action?: ToastAction): void {
  show({ title, body, done: true, action });
}

/**
 * Says what something asked for leaves the reader to know, in a line, such as "3 drafts stay with
 * rozed-bot". `action` is its one button, where there's a way back from it: "Switch back".
 */
export function remark(line: string, action?: ToastAction): void {
  show({ title: line, body: '', action });
}

/** What a failure's note may carry besides its words. */
export interface NoteMore {
  /** The one thing to do about it: "Try again". */
  readonly action?: ToastAction | undefined;
  /** What main or the system said of it, as it came, behind Details. */
  readonly details?: string | undefined;
  /**
   * `danger`, the default, for a failure; `warning` for what can't be done here at all, or for
   * news that wants a look, such as a push after an approval.
   */
  readonly tone?: 'warning' | 'danger' | undefined;
}

/**
 * Says that something asked for went wrong, in a line at danger tone, where nothing in view can
 * host it: "Couldn’t copy the prompt" for `ya` pressed with no Copy prompt button on screen, with
 * `details`, what main or the system said, behind Details. A control that's in view says it
 * itself, and a failure that has a view says it there, as a `Problem`.
 */
export function fail(line: string, details?: string): void {
  show({ title: line, body: '', tone: 'danger', details });
}

/** What main or the system said of `error`, as it came, for behind Details: nothing if it's empty. */
export function saidBy(error: unknown): string | undefined {
  const said = error instanceof Error ? error.message : String(error);
  return said === '' ? undefined : said;
}

/**
 * Says that something asked for failed, where nothing in view can hold it, as for a command run
 * from the menu or a toast that has gone: the error's shape, `title` what failed ("Couldn’t open
 * the licenses"), never a command's name, and `body` why, a line, or `''` where the cause isn't
 * known; with `more.action`, the one thing to do about it, and `more.details`, what main or the
 * system said, behind Details. At danger tone, unless `more.tone` says it's a warning. A command
 * that can't run says why with {@link refuse}, and something that failed in view says so there.
 */
export function notify(title: string, body: string, more: NoteMore = {}): void {
  show({ title, body, ...more, tone: more.tone ?? 'danger' });
}

/** Takes back the note `title` and `body` say, if it's showing: what it said is over. */
export function withdraw(title: string, body: string): void {
  const left = shown.filter((each) => each.note.title !== title || each.note.body !== body);
  if (left.length !== shown.length) set(left);
}

/** Lines of text, each on its own, with what's between backticks set as code. */
function lines(text: string): ReactNode {
  const each = text.split('\n');
  if (each.length === 1) return <Ticks text={text} />;
  return each.map((line, index) => (
    <span key={index} className="block">
      <Ticks text={line} />
    </span>
  ));
}

/** What a note's toast says: its line, and what's under it, quieter, each with its code as code. */
function lineOf(note: Note): ReactNode {
  if (note.body === '') return lines(note.title);
  return (
    <>
      <Ticks text={note.title} />
      <span className="block text-fg-muted text-small">{lines(note.body)}</span>
    </>
  );
}

/**
 * A note's toast: a tick and what's done; its `tone`'s icon where it has one, a failure's or a
 * warning's; or else an info icon and the reason.
 */
function toastOf(id: string, note: Note): StackedToast {
  return {
    id,
    tone: note.done ? 'success' : (note.tone ?? 'info'),
    title: lineOf(note),
    action: note.action,
    details: note.details,
  };
}

/** The reason the status bar says, if it says one. */
const inBar = () => shown.find((each) => !stacked(each));

/**
 * Why the last press did nothing, last of a status bar's items, as it comes and goes and they stay:
 * whole where the bar has room, up to half of it. The bar that goes takes it along.
 */
export function RefusedStatus(): ReactNode {
  const said = useSyncExternalStore(subscribe, inBar);
  // Before it's painted, so the first press in a tab just drawn is answered in its bar.
  useLayoutEffect(() => {
    bars += 1;
    return () => {
      bars -= 1;
      const left = inBar();
      if (bars === 0 && left) dismiss(left.id);
    };
  }, []);
  return (
    <span role="status" className="flex max-w-1/2 flex-none text-fg">
      {said && (
        <StatusItem key={said.refusal?.count}>
          <Ticks text={said.note.title} />
        </StatusItem>
      )}
    </span>
  );
}

/**
 * The window's notes, as a stack of toasts, each with its tone's icon: see {@link toastOf}.
 * `waiting` holds the toasts that stay until they're acted on, below the stack.
 */
export function Notices({ waiting }: { waiting?: ReactNode }) {
  const notes = useSyncExternalStore(subscribe, () => shown);
  // While this draws them, the stack counts each toast's time.
  useEffect(() => {
    drawing += 1;
    for (const each of shown) time(each.id);
    return () => {
      drawing -= 1;
      for (const each of shown) time(each.id);
    };
  }, []);
  const toasts = useMemo(() => notes.filter(stacked).map(({ toast }) => toast), [notes]);
  return <ToastStack toasts={toasts} onDismiss={dismiss} waiting={waiting} />;
}
