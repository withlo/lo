import { Dialog as Base } from '@base-ui/react/dialog';
import { cva } from 'class-variance-authority';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';

import { Button } from './Button.tsx';
import { sinceSame } from './commands/press.ts';
import { handOffFocus, useTakeFocus, type FocusTarget } from './focus.ts';
import { Key } from './Key.tsx';
import { motionReduced, useHeld, useOnClose } from './motion.ts';
import { Problem, ProblemTone, type ProblemProps } from './Problem.tsx';
import { useReturnFocus } from './returnFocus.ts';
import { isSend, pressesAgain, sendKey, useSend, type Send } from './send.ts';

/** How wide a dialog is: `sm` for a question, `md` for a form, `lg` for something to read. */
export type DialogSize = 'sm' | 'md' | 'lg';

/**
 * Where a dialog that does something has got to. `ask`: nothing is sent yet. `working`: it's being
 * done. `done`: it worked, for a dialog that stays to say so. `failed`: it didn't, and can be tried
 * again.
 */
export type DialogState = 'ask' | 'working' | 'done' | 'failed';

/** What a dialog does: its one main button, which `⌘⏎` presses from anywhere in it. */
export interface DialogAction {
  /** The action and what it acts on: "Merge #264", never "OK" or "Confirm". */
  label: string;
  /** What the button says while it's being done, the verb alone: "Merging…". */
  working?: string | undefined;
  onRun: () => void;
  /** `danger` for what destroys or refuses, as every delete does. */
  tone?: 'primary' | 'danger' | undefined;
  /**
   * Why it can't be run yet, in a few words with no full stop: "Getting code". The button is
   * greyed and does nothing, with the reason as its tooltip and said to a screen reader.
   */
  disabled?: string | undefined;
  /** The button was pressed while it's `disabled`, for a form that marks what's in its way. */
  onRefused?: (() => void) | undefined;
  /**
   * What the button says after a failure, where running it again isn't the way on: "Sign in
   * again", "Quit Lo". "Try again" without one, and no button at all for `null`, where there's
   * nothing to do but close.
   *
   * When what was sent may have gone through and its result isn't known, it's "Check again", and
   * `onRun` then only looks for the result: it never sends the action a second time. Say so with
   * `unconfirmed`.
   */
  again?: string | null | undefined;
  /**
   * After a failure: what was sent may have gone through, and Lo can't tell, as when GitHub's answer
   * was lost. Nothing is known to have failed, so what went wrong is in the warn tone, not danger's,
   * until Lo knows. "Check again" for something missing, which has failed, isn't this.
   */
  unconfirmed?: boolean | undefined;
  /**
   * It's at work while nothing that can't be left is: before what it asks can be confirmed, as
   * while it's checked, or while "Check again" looks. It's busy, saying `working`, and the button
   * that leaves still leaves. While `state` is `working` it's busy whatever this says.
   */
  busy?: boolean | undefined;
  /**
   * What a press sends, as the dialog says it: the account, the method, the branch, the revision
   * and what goes with it, as one string. With it, a press made while it's checked (`busy`) counts:
   * the button says `pressed`, and it runs as the check ends if this still says the same. If it
   * doesn't, nothing runs, and the dialog shows what changed and waits for another press.
   */
  asks?: string | undefined;
  /** What the button says once it's pressed while it's checked: "Merging…". */
  pressed?: string | undefined;
  /**
   * Every press runs it, for what it was as the press was made: `onRun` as it was drawn then, which
   * sends just that or says why not. So one made while it's checked (`busy`), or heard once it has
   * changed, is never dropped here. A press while it's being done is `onRun`'s to leave alone. `asks`
   * then only tells one drawn from the next, where what goes changes and the button's words don't.
   */
  keeps?: boolean | undefined;
  /**
   * It only looks, as "Check again" does at what was sent before, or "Try again" at what couldn't be
   * read: there's nothing to cancel, so the button that leaves says `Close`.
   */
  looks?: boolean | undefined;
  /**
   * The widest of what it may say, for a button whose label changes from step to step, "Merge #264"
   * to "Check again": it holds that room from its first draw, so it never changes width.
   */
  widest?: string | undefined;
}

/** A button in a dialog's foot besides the main one, before the one that leaves: "Open #265". */
export interface DialogOther {
  label: string;
  onRun: () => void;
}

export interface DialogProps {
  open: boolean;
  /**
   * `Esc`, or a click outside it, asks for it to close: `by` says which, `leave` for `Esc` and the
   * button that leaves, whose word is Cancel until something is sent. While its `state` is `working`
   * it isn't asked: what's being done can't be left, as its Cancel says.
   */
  onOpenChange: (open: boolean, by: 'leave' | 'outside') => void;
  title: ReactNode;
  /**
   * A line under the title; over it, in a dialog that hangs from the header, as what its main button
   * acts on is read before the button. That line keeps its height whatever it says.
   */
  description?: ReactNode;
  /** What it asks or shows. */
  children?: ReactNode;
  /** How wide it is. `md` without one. */
  size?: DialogSize | undefined;
  /** The key scope its keys apply in: `dialog` without one, where it has none but its own. */
  scope?: string | undefined;
  /**
   * It's as tall as a dialog can be, whatever it holds, so it keeps one height as what it lists
   * changes, and its body's own list scrolls inside: keyboard shortcuts.
   */
  tall?: boolean | undefined;
  /**
   * Where it has got to, for a dialog with an `action`. The body stays the same through all four:
   * only the foot changes, so nothing jumps.
   */
  state?: DialogState | undefined;
  /**
   * What it does. With one, the dialog draws its own foot: the button that leaves, then this one.
   * The button that leaves reads `Cancel` until something is sent, `Close` after a failure or where
   * the action only `looks`, and `Done` once it has worked. Without one, a dialog that hangs from the
   * header has only `Close`.
   */
  action?: DialogAction | undefined;
  /**
   * What the button that leaves says, where its `state` and `action` don't: `Cancel` while leaving by
   * it stops what was sent, and `Close` once nothing would.
   */
  leaves?: 'Cancel' | 'Close' | undefined;
  /** What went wrong, shown above the foot while `state` is `failed`. The title isn't said again. */
  problem?: Omit<ProblemProps, 'layout' | 'action'> | undefined;
  /** The start of the foot it draws: what it acts as, such as the account. */
  note?: ReactNode;
  /** Another button in the foot it draws, before the one that leaves: what comes next. */
  other?: DialogOther | undefined;
  /**
   * Why it can't be left while its `state` is `working`, in a few words with no full stop: "The
   * account check can’t be stopped". It's the tooltip of Cancel, which is dimmed then. "Wait for
   * GitHub to answer" without one, the same in every dialog that sends something.
   */
  stays?: string | undefined;
  /**
   * A foot of its own, in place of the one `action` draws, for a dialog that only shows something:
   * what it acts as on the left, then a {@link DialogSpacer}, then its buttons, each with its key.
   */
  foot?: ReactNode;
  /** What has focus once it opens, such as its field. Without one it's the dialog itself. */
  initialFocus?: RefObject<HTMLElement | null> | undefined;
  /**
   * The control in the header it opens from, for a dialog that's part of the view, as Submit review
   * is. It hangs from there, over the view, which isn't dimmed and still scrolls, and a press on the
   * view closes it. Its buttons are beside its title, the main one over that control, so a second
   * click in the same place presses it, and its description has the line over both to itself. What
   * comes in later grows the dialog downward and moves none of them.
   */
  over?: Element | null | undefined;
  /**
   * Where that control was clicked, from the window's left, for one wider than the main button:
   * that button is then under the pointer, not at the control's end. Nothing for a key.
   */
  at?: number | undefined;
  /**
   * The next choice in it, or with -1 the one before, for `⇥` and `⇧⇥` from anywhere in it, a text
   * field included: a review's verdict. Without one they move focus, as in any form.
   */
  onStep?: ((by: 1 | -1) => void) | undefined;
  /**
   * It opened by itself, not at a press of the reader's: `⌘⏎` does nothing in its first 350 ms, as it
   * was meant for what was there before.
   */
  unasked?: boolean | undefined;
  /** Where the dialog is put in the page: an element inside `.lo-app`. */
  container?: HTMLElement | null | undefined;
  /**
   * Where focus goes as it closes, where what had it is gone, as a row is that the dialog deleted:
   * the first that can hold it.
   */
  landing?: (() => readonly (FocusTarget | null | undefined)[]) | undefined;
  /**
   * It has closed, and focus has gone back to where it was, if focus was still its own: focus that
   * moved into a dialog or popup that opened in its place stays there. This comes as it starts to
   * leave, not once it has faded: nothing waits on an animation. It keeps what it showed while it
   * fades, so a caller is free to clear its state here.
   */
  onClosed?: (() => void) | undefined;
  /** For tests to find it by. */
  testId?: string | undefined;
}

const popup = cva(
  'flex max-h-full max-w-full flex-col overflow-hidden rounded-lg bg-bg-overlay text-fg text-ui',
  {
    variants: {
      hangs: {
        true: 'move-pop pointer-events-auto shadow-pop move-pop-down',
        false: 'move-sheet shadow-dialog',
      },
      size: { sm: 'w-dialog-w-sm', md: 'w-dialog-w', lg: 'w-dialog-w-lg' },
      // The room the viewport leaves under its top edge.
      tall: { true: 'h-full', false: '' },
    },
  },
);

/** Its title and its line, with, hung from the header, its buttons beside the title. */
const head = cva('flex-none', {
  variants: {
    hangs: { true: 'ps-20 pe-12 pt-12 pb-4', false: 'px-20 pt-16 pb-4' },
  },
});

const viewport = cva('fixed inset-0 z-dialog flex items-start pb-16', {
  variants: {
    // Hung from the header, only the panel takes the pointer: the view around it is live.
    hangs: {
      true: 'pointer-events-none justify-end ps-8',
      false: 'justify-center px-16 pt-dialog-top',
    },
  },
});

/** The room round the buttons in the head of a dialog that hangs from the header: `py-12 pe-12`. */
const HEAD_ROOM = 12;

/** What its line takes over them: `h-20 mb-4`. */
const LINE_ROOM = 24;

/**
 * Puts what the viewport `room` holds where its head's main button, or the one that leaves where it
 * has no other, covers `over`: its top in line with that control's, and its end too, or, clicked `at`
 * a place its end leaves out, its middle there. Its line, if it's `lined`, is over the button. It's put
 * there as it opens, and as the window changes size, so nothing else the header does moves it.
 */
function hang(room: HTMLElement, over: Element, at: number | undefined, lined: boolean): void {
  const { top, right } = over.getBoundingClientRect();
  const width = room.ownerDocument.documentElement.clientWidth;
  const button = (which: string) => room.querySelector<HTMLElement>(`[data-lo-${which}]`);
  const main = (button('main') ?? button('leave'))?.offsetWidth ?? 0;
  const end = at === undefined ? right : Math.min(right, at + main / 2);
  room.style.paddingTop = `${Math.max(0, top - HEAD_ROOM - (lined ? LINE_ROOM : 0))}px`;
  room.style.paddingRight = `${Math.max(0, width - end - HEAD_ROOM)}px`;
}

/** Keeps the dialog's viewport, which the ref returned takes, where it hangs from `over` ({@link hang}). */
function usePlace(
  open: boolean,
  over: Element | null | undefined,
  at: number | undefined,
  lined: boolean,
) {
  const room = useRef<HTMLDivElement | null>(null);
  const place = useCallback(() => {
    if (room.current && over?.isConnected) hang(room.current, over, at, lined);
  }, [over, at, lined]);
  // Again as it's asked for again while it leaves, when it's already drawn.
  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, place]);
  return useCallback(
    (element: HTMLDivElement | null) => {
      room.current = element;
      place();
    },
    [place],
  );
}

/**
 * A focused decision over a dimmed window, such as signing in. It says exactly what will happen
 * before anything does. Never stack two.
 *
 * With an `action` it has the keys itself, and draws them on its buttons: `⌘⏎` presses the main
 * button from anywhere in it, and `Esc` the one that leaves. Only a fresh press counts, never a key
 * held down, and only for what was on screen as it was made. Plain `⏎` presses nothing, but a
 * button the reader moved focus to.
 *
 * Its top edge stays where it is: a step taller than the last grows downward. It comes and goes
 * with the Sheet move, and gives focus back the moment it's asked to close.
 */
export function Dialog(props: DialogProps) {
  const { open, onOpenChange, initialFocus, container, landing, onClosed, onStep, testId } = props;
  // What it shows stays as it was while it leaves.
  const {
    title,
    description,
    children,
    size,
    tall,
    state,
    action,
    problem,
    note,
    stays,
    leaves,
    foot,
    other,
    over,
    at,
    scope,
    unasked,
  } = useHeld(open, props);
  const hangs = over != null;
  const returnFocus = useReturnFocus(open);
  const panel = useRef<HTMLDivElement | null>(null);
  useOnClose(open, () => {
    returnFocus(panel.current);
    if (landing) handOffFocus([panel.current], landing);
    onClosed?.();
  });
  const body = useRef<HTMLDivElement>(null);
  // What `initialFocus` names, or the panel itself, has focus as the dialog mounts, not a frame on,
  // and without scrolling its body.
  const takeFocus = useTakeFocus(initialFocus);
  const grow = useGrow(body);
  const mounted = useCallback(
    (element: HTMLDivElement | null) => {
      panel.current = element;
      grow(element);
      takeFocus(element);
    },
    [grow, takeFocus],
  );
  // The main button comes and goes with the state, or with `again` in a failure that stays one.
  const drawn = action !== undefined && !(state === 'failed' && action.again === null);
  // Whether what it sent went isn't known: nothing is known to have failed.
  const unsure = state === 'failed' && action?.unconfirmed === true;
  // A control that had focus can go with a step, as a Copy button does once there's nothing left
  // to copy, or the main button after a failure with nothing to do again. The panel takes focus
  // then, so the dialog's keys go on working.
  useLayoutEffect(() => {
    const { current } = panel;
    if (!open || !current) return;
    const active = current.ownerDocument.activeElement;
    // Gone from the page with what had it, focus is on the page's body.
    const gone = active === null || active === current.ownerDocument.body;
    const hidden =
      active instanceof HTMLElement &&
      current.contains(active) &&
      !(active.checkVisibility?.({ visibilityProperty: true }) ?? true);
    if (gone || hidden) current.focus({ preventScroll: true });
  }, [state, open, drawn]);
  const busy = state === 'working' || action?.busy === true;
  const done = state === 'done';
  const send = useSend(
    open && action !== undefined && drawn && foot === undefined
      ? {
          what: `${state ?? 'ask'} ${mainLabel(action, state)}`,
          busy: !done && busy,
          asks: action.asks,
          keeps: action.keeps,
          run: () => {
            if (done) onOpenChange(false, 'leave');
            else if (action.disabled === undefined) action.onRun();
            else action.onRefused?.();
          },
        }
      : undefined,
  );
  const { press } = send;
  const step = useRef(onStep);
  useLayoutEffect(() => {
    step.current = onStep;
  });
  useEffect(() => {
    if (!open) return undefined;
    // Before what has focus in it hears the key, such as an editor, which has its own for `⌘⏎`. A
    // menu or a popover over it has its own keys.
    const onKey = (event: KeyboardEvent) => {
      const after = sinceSame(event);
      const { target } = event;
      const inside = target instanceof Node && panel.current?.contains(target) === true;
      if (!inside && target !== document.body) return;
      const by = step.current && stepOf(event);
      if (by !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        step.current?.(by);
        return;
      }
      const sends = isSend(event);
      if (!sends && !pressesAgain(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!sends || event.repeat) return;
      press(event.timeStamp, { double: Number.isFinite(after), unasked });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, press, unasked]);
  const closes = state === 'failed' || !action || action.looks === true;
  const lined = description !== undefined;
  const place = usePlace(open, over, at, lined);
  // Asked for again as it leaves, it's the panel it was, which has given focus back.
  useLayoutEffect(() => {
    if (open) takeFocus(panel.current);
  }, [open, takeFocus]);
  const failed = foot === undefined && state === 'failed' && problem !== undefined && (
    <Problem {...problem} layout="inline" />
  );
  const buttons = foot === undefined && (action !== undefined || hangs) && (
    <>
      {note}
      <DialogSpacer />
      {other && <Button onClick={other.onRun}>{other.label}</Button>}
      {state !== 'done' && (
        <Button
          data-lo-leave=""
          // Dimmed while it works, with why as its tooltip.
          disabled={state === 'working'}
          hint={state === 'working' ? (stays ?? WAIT) : null}
          onClick={() => onOpenChange(false, 'leave')}
        >
          <Leaving word={leaves ?? (closes ? 'Close' : 'Cancel')} room={hangs} />
          <Key keys={LEAVE} decorative />
        </Button>
      )}
      {action !== undefined && (
        <MainButton
          action={action}
          state={state}
          busy={busy}
          waiting={send.waiting}
          lands={hangs}
          onPress={press}
        />
      )}
    </>
  );
  const line = lined && (
    <Base.Description
      className={`m-0 text-fg-muted text-small ${hangs ? 'mb-4 flex h-20 items-center' : 'mt-2'}`}
    >
      {description}
    </Base.Description>
  );
  return (
    <Base.Root
      modal={!hangs}
      open={open}
      onOpenChange={(next, details) => {
        // Esc and a click outside refuse while it works, as its Cancel does.
        if (!next && open && props.state === 'working') {
          details.cancel();
          return;
        }
        onOpenChange(next, details.reason === 'escape-key' ? 'leave' : 'outside');
      }}
    >
      <Base.Portal container={container}>
        {!hangs && (
          <Base.Backdrop data-lo-scrim="" className="move-scrim fixed inset-0 z-dialog bg-scrim" />
        )}
        <Base.Viewport ref={place} className={viewport({ hangs })}>
          <Base.Popup
            ref={mounted}
            // Base UI would move focus again a frame on, scrolling the body to it.
            initialFocus={skip}
            finalFocus={false}
            // Leaving, it takes no focus: a caller that focuses something in it as it closes, a
            // frame or two on, would leave focus on nothing once it's gone.
            inert={!open}
            data-lo-scope={scope ?? 'dialog'}
            data-lo-over=""
            data-testid={testId}
            className={popup({ size: size ?? 'md', tall: tall === true, hangs })}
          >
            <div className={head({ hangs })}>
              {hangs && line}
              <div className={hangs ? 'flex items-center gap-8' : undefined}>
                <Base.Title className="m-0 min-w-0 text-title">{title}</Base.Title>
                {hangs && buttons}
              </div>
              {!hangs && line}
            </div>
            {/* It takes what height the panel has to spare, so while the panel moves to a new
                height the foot stays on its bottom edge. */}
            <div
              ref={body}
              className="flex min-h-0 flex-auto flex-col gap-12 overflow-auto px-20 pt-12 pb-16"
            >
              <ProblemTone value={unsure ? 'warn' : 'danger'}>
                {/* Beside the buttons, wherever they are. */}
                {hangs && failed}
                {children}
                {!hangs && failed}
              </ProblemTone>
            </div>
            {(foot ?? (!hangs && buttons)) && <Foot>{foot ?? buttons}</Foot>}
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}

/** Which way a `⇥` or `⇧⇥` alone steps, or nothing for any other key, or one that composes. */
function stepOf(event: KeyboardEvent): 1 | -1 | undefined {
  if (event.key !== 'Tab' || event.isComposing) return undefined;
  if (event.metaKey || event.ctrlKey || event.altKey) return undefined;
  return event.shiftKey ? -1 : 1;
}

/** What the main button says while it can be pressed. */
function mainLabel(action: DialogAction, state: DialogState | undefined): string {
  if (state === 'done') return 'Done';
  return state === 'failed' ? (action.again ?? 'Try again') : action.label;
}

/**
 * The main button of the foot a dialog draws: the action, busy while it works, after a failure what
 * it says to do again, if anything, and "Done" once it has worked, which closes it. It's one
 * element through all of them, so focus stays on it. Its fill is its `tone` only while it can be
 * pressed for its action or does it: "Show r6" and "Done" are the main button's own. A click
 * leaves focus where it was, so plain `⏎` never presses it again.
 */
function MainButton({
  action,
  state,
  busy,
  waiting,
  lands,
  onPress,
}: {
  action: DialogAction;
  state: DialogState | undefined;
  busy: boolean;
  /** Pressed while it's checked, it goes as the check ends. */
  waiting: boolean;
  /** It comes up under the pointer, over what was clicked. */
  lands: boolean;
  onPress: Send['press'];
}) {
  const failed = state === 'failed';
  const done = state === 'done';
  if (failed && action.again === null) return null;
  // Done, a hint that says nothing, as the button had when it could run.
  const off = done ? undefined : action.disabled;
  const { keys, shortcut } = sendKey();
  const label = mainLabel(action, state);
  return (
    <Button
      variant={label === action.label ? (action.tone ?? 'primary') : 'primary'}
      data-lo-main=""
      busy={done ? undefined : busy}
      working={done ? undefined : waiting ? (action.pressed ?? action.working) : action.working}
      widest={
        action.widest === undefined ? undefined : (
          <>
            {action.widest}
            <Key keys={keys} decorative />
          </>
        )
      }
      aria-disabled={off === undefined ? undefined : true}
      aria-description={off}
      aria-keyshortcuts={shortcut}
      hint={off ?? null}
      onMouseDown={(event) => event.preventDefault()}
      // Before the button, which drops a click while it's busy. A key pressed on it is no click.
      onClickCapture={(event) =>
        onPress(event.timeStamp, { click: lands && event.detail > 0, double: event.detail > 1 })
      }
    >
      {label}
      <Key keys={keys} decorative />
    </Button>
  );
}

function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-none flex-wrap items-center gap-8 border-t border-border-subtle bg-bg-chrome px-20 py-12 text-fg-muted text-small">
      {children}
    </div>
  );
}

/** The key that leaves, as every system shows it. */
const LEAVE = ['Esc'];

/**
 * What the button that leaves says, `word`. Beside a dialog's title, it has `room` for Cancel, the
 * longer, whichever it says, so its button and the title stay where they are as the word changes.
 */
function Leaving({ word, room }: { word: 'Cancel' | 'Close'; room: boolean }) {
  if (!room || word === 'Cancel') return word;
  return (
    <span className="grid justify-items-center">
      <span className="col-start-1 row-start-1">{word}</span>
      <span aria-hidden="true" className="invisible col-start-1 row-start-1">
        Cancel
      </span>
    </span>
  );
}

/** Cancel's tooltip while what a dialog sent waits, unless it says why it can't be left. */
const WAIT = 'Wait for GitHub to answer';

/** Tells Base UI to focus nothing: the dialog has focused what it means to. */
const skip = () => false;

/**
 * A ref for a dialog's panel that moves its height when what's in it changes, as one step of a
 * dialog gives way to a taller one: the panel grows to the new height in the Sheet move's time,
 * and its top edge stays put. A window resized changes it at once.
 *
 * While it grows the panel has `data-growing`, and its body is clipped at the top, not scrolled:
 * the body is shorter than what's in it until the move ends, and would show a scroll bar or scroll
 * to a control focused meanwhile.
 */
function useGrow(body: RefObject<HTMLElement | null>): (panel: HTMLElement | null) => void {
  const watch = useRef<ResizeObserver | undefined>(undefined);
  return useCallback(
    (panel: HTMLElement | null) => {
      watch.current?.disconnect();
      watch.current = undefined;
      if (!panel || typeof ResizeObserver === 'undefined') return;
      const view = panel.ownerDocument.defaultView;
      let last: number | undefined;
      let within = { width: view?.innerWidth, height: view?.innerHeight };
      let moving = false;
      watch.current = new ResizeObserver(() => {
        // Its own frames, as it grows.
        if (moving) return;
        const from = last;
        const to = panel.offsetHeight;
        last = to;
        const was = within;
        within = { width: view?.innerWidth, height: view?.innerHeight };
        if (from === undefined || from === to || to === 0) return;
        if (was.width !== within.width || was.height !== within.height) return;
        if (motionReduced() || typeof panel.animate !== 'function') return;
        // Leaving: it fades where it is.
        if (panel.hasAttribute('data-ending-style') || panel.hasAttribute('data-closed')) return;
        const style = getComputedStyle(panel);
        const move = panel.animate(
          { height: [`${from}px`, `${to}px`] },
          {
            duration: milliseconds(style.getPropertyValue('--lo-dur')),
            easing: style.getPropertyValue('--lo-ease-in-out').trim() || 'ease-in-out',
          },
        );
        moving = true;
        panel.setAttribute('data-growing', '');
        const inside = body.current;
        if (inside) {
          inside.scrollTop = 0;
          // `clip` on both axes: `overflow-y: clip` beside `overflow-x: auto` would be `hidden`,
          // which still scrolls to a control that takes focus.
          inside.style.overflow = 'clip';
        }
        const rest = () => {
          moving = false;
          panel.removeAttribute('data-growing');
          inside?.style.removeProperty('overflow');
          last = panel.offsetHeight;
        };
        move.finished.then(rest, rest);
      });
      watch.current.observe(panel);
    },
    [body],
  );
}

/** A CSS time as milliseconds: `160ms`, `0.16s`. */
function milliseconds(time: string): number {
  const value = Number.parseFloat(time);
  if (Number.isNaN(value)) return 0;
  return time.trim().endsWith('ms') ? value : value * 1000;
}

/** Pushes what follows it in a dialog's foot to the end. */
export function DialogSpacer() {
  return <span className="flex-1" />;
}
