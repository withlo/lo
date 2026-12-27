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
import { handOffFocus, useTakeFocus, type FocusTarget } from './focus.ts';
import { Key } from './Key.tsx';
import { motionReduced, useHeld, useOnClose } from './motion.ts';
import { Problem, ProblemTone, type ProblemProps } from './Problem.tsx';
import { useReturnFocus } from './returnFocus.ts';
import { isSend, pressesAgain, sendKey, useSend } from './send.ts';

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
   * `Esc`, or a click outside it, asks for it to close. While its `state` is `working` it isn't
   * asked: what's being done can't be left, as its Cancel says.
   */
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** A line under the title. */
  description?: ReactNode;
  /** What it asks or shows. */
  children?: ReactNode;
  /** How wide it is. `md` without one. */
  size?: DialogSize | undefined;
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
   * The button that leaves reads `Cancel` until something is sent, `Close` after a failure, and
   * `Done` once it has worked.
   */
  action?: DialogAction | undefined;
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
  'move-sheet flex max-h-full max-w-full flex-col overflow-hidden rounded-lg bg-bg-overlay text-fg shadow-dialog text-ui',
  {
    variants: {
      size: { sm: 'w-dialog-w-sm', md: 'w-dialog-w', lg: 'w-dialog-w-lg' },
      // The room the viewport leaves under its top edge.
      tall: { true: 'h-full', false: '' },
    },
  },
);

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
  const { open, onOpenChange, initialFocus, container, landing, onClosed, testId } = props;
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
    foot,
    other,
  } = useHeld(open, props);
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
    const at = panel.current;
    if (!open || !at) return;
    const active = at.ownerDocument.activeElement;
    // Gone from the page with what had it, focus is on the page's body.
    const gone = active === null || active === at.ownerDocument.body;
    const hidden =
      active instanceof HTMLElement &&
      at.contains(active) &&
      !(active.checkVisibility?.({ visibilityProperty: true }) ?? true);
    if (gone || hidden) at.focus({ preventScroll: true });
  }, [state, open, drawn]);
  const busy = state === 'working' || action?.busy === true;
  const done = state === 'done';
  const send = useSend(
    open && action !== undefined && drawn && foot === undefined
      ? {
          what: `${state ?? 'ask'} ${mainLabel(action, state)}`,
          busy: !done && busy,
          asks: action.asks,
          run: () => {
            if (done) onOpenChange(false);
            else if (action.disabled === undefined) action.onRun();
            else action.onRefused?.();
          },
        }
      : undefined,
  );
  const { press } = send;
  useEffect(() => {
    if (!open) return undefined;
    // Before what has focus in it hears the key, such as an editor, which has its own for `⌘⏎`. A
    // menu or a popover over it has its own keys.
    const onKey = (event: KeyboardEvent) => {
      const { target } = event;
      const inside = target instanceof Node && panel.current?.contains(target) === true;
      if (!inside && target !== document.body) return;
      const sends = isSend(event);
      if (!sends && !pressesAgain(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (sends && !event.repeat) press(event.timeStamp);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, press]);
  return (
    <Base.Root
      open={open}
      onOpenChange={(next, details) => {
        // Esc and a click outside refuse while it works, as its Cancel does.
        if (!next && open && props.state === 'working') {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
    >
      <Base.Portal container={container}>
        <Base.Backdrop className="move-scrim fixed inset-0 z-dialog bg-scrim" />
        <Base.Viewport className="fixed inset-0 z-dialog flex items-start justify-center px-16 pt-dialog-top pb-16">
          <Base.Popup
            ref={mounted}
            // Base UI would move focus again a frame on, scrolling the body to it.
            initialFocus={skip}
            finalFocus={false}
            // Leaving, it takes no focus: a caller that focuses something in it as it closes, a
            // frame or two on, would leave focus on nothing once it's gone.
            inert={!open}
            data-lo-scope="dialog"
            data-lo-over=""
            data-testid={testId}
            className={popup({ size: size ?? 'md', tall: tall === true })}
          >
            <div className="flex flex-none items-start gap-12 px-20 pt-16 pb-4">
              <div className="min-w-0">
                <Base.Title className="m-0 text-title">{title}</Base.Title>
                {description !== undefined && (
                  <Base.Description className="m-0 mt-2 text-fg-muted text-small">
                    {description}
                  </Base.Description>
                )}
              </div>
            </div>
            {/* It takes what height the panel has to spare, so while the panel moves to a new
                height the foot stays on its bottom edge. */}
            <div
              ref={body}
              className="flex min-h-0 flex-auto flex-col gap-12 overflow-auto px-20 pt-12 pb-16"
            >
              <ProblemTone value={unsure ? 'warn' : 'danger'}>
                {children}
                {foot === undefined && state === 'failed' && problem !== undefined && (
                  <Problem {...problem} layout="inline" />
                )}
              </ProblemTone>
            </div>
            {foot !== undefined ? (
              <Foot>{foot}</Foot>
            ) : (
              action !== undefined && (
                <Foot>
                  {note}
                  <DialogSpacer />
                  {other && <Button onClick={other.onRun}>{other.label}</Button>}
                  {state !== 'done' && (
                    <Button
                      // Dimmed while it works, with why as its tooltip.
                      disabled={state === 'working'}
                      hint={state === 'working' ? (stays ?? WAIT) : null}
                      onClick={() => onOpenChange(false)}
                    >
                      {state === 'failed' ? 'Close' : 'Cancel'}
                      <Key keys={LEAVE} decorative />
                    </Button>
                  )}
                  <MainButton
                    action={action}
                    state={state}
                    busy={busy}
                    waiting={send.waiting}
                    onPress={press}
                  />
                </Foot>
              )
            )}
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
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
 * pressed for its action or does it: "Try again" and "Done" are the main button's own. A click
 * leaves focus where it was, so plain `⏎` never presses it again.
 */
function MainButton({
  action,
  state,
  busy,
  waiting,
  onPress,
}: {
  action: DialogAction;
  state: DialogState | undefined;
  busy: boolean;
  /** Pressed while it's checked, it goes as the check ends. */
  waiting: boolean;
  onPress: (at: number) => void;
}) {
  const failed = state === 'failed';
  const done = state === 'done';
  if (failed && action.again === null) return null;
  // Done, a hint that says nothing, as the button had when it could run.
  const off = done ? undefined : action.disabled;
  const { keys, shortcut } = sendKey();
  return (
    <Button
      variant={failed || done ? 'primary' : (action.tone ?? 'primary')}
      busy={done ? undefined : busy}
      working={done ? undefined : waiting ? (action.pressed ?? action.working) : action.working}
      widest={action.widest}
      aria-disabled={off === undefined ? undefined : true}
      aria-description={off}
      aria-keyshortcuts={shortcut}
      hint={off ?? null}
      onMouseDown={(event) => event.preventDefault()}
      // Before the button, which drops a click while it's busy.
      onClickCapture={(event) => {
        // Not a double click's second, which would press what came up in its place unseen.
        if (event.detail <= 1) onPress(event.timeStamp);
      }}
    >
      {mainLabel(action, state)}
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
