import { Tooltip as Base } from '@base-ui/react/tooltip';
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';

import { movedByKey } from './commands/focus.ts';
import { cutShort } from './cut.ts';
import { Glyphs } from './Icon.tsx';
import { Key } from './Key.tsx';

/** How long the pointer rests on a control before its tooltip comes, in milliseconds. */
export const TOOLTIP_DELAY = 500;

/** How long after a tooltip has gone the next one still comes at once, in milliseconds. */
const TOOLTIP_STILL = 400;

/** The tooltips on screen now, and when the last one went. */
const showing = { count: 0, until: Number.NEGATIVE_INFINITY };

/**
 * How long the pointer rests on something before the tooltip its owner opens comes ({@link TipAt}):
 * not at all while another shows or just did, as in a {@link TooltipGroup}.
 */
export function tooltipDelay(): number {
  const isShowing = showing.count > 0 || performance.now() - showing.until < TOOLTIP_STILL;
  return isShowing ? 0 : TOOLTIP_DELAY;
}

/** In each tooltip, for as long as it's on screen. */
function Showing(): null {
  useEffect(() => {
    showing.count += 1;
    return () => {
      showing.count -= 1;
      showing.until = performance.now();
    };
  }, []);
  return null;
}

const Container = createContext<HTMLElement | null | undefined>(undefined);

export interface TooltipGroupProps {
  children?: ReactNode;
  /** Where tooltips are put in the page: an element inside `.lo-app`. */
  container?: HTMLElement | null | undefined;
}

/**
 * Makes neighbours of the controls inside it: once one tooltip has shown, the next control's comes
 * with no delay, so a row of icon buttons can be read by running the pointer along it. One goes
 * around the window.
 */
export function TooltipGroup({ children, container }: TooltipGroupProps) {
  return (
    <Base.Provider delay={TOOLTIP_DELAY} closeDelay={0} timeout={TOOLTIP_STILL}>
      <Container value={container}>{children}</Container>
    </Base.Provider>
  );
}

/**
 * Puts the tooltips of the controls inside it in `container`: an element in the top layer, as a
 * video shown large is, which nothing outside it draws over. Without one, they go where they did.
 */
export function TooltipsIn({ children, container }: TooltipGroupProps) {
  const outer = useContext(Container);
  return <Container value={container ?? outer}>{children}</Container>;
}

export interface TooltipProps {
  /**
   * What the control is or does, in a few words: "Next unread file". With `null` there's nothing
   * to show and it stays shut, in place: a control whose tooltip comes and goes is the same
   * element throughout.
   */
  label: ReactNode;
  /** Its key, as the system shows each key of it: `[']', 'f']`. */
  keys?: readonly string[] | undefined;
  /** Which side of the control it shows on, unless there's no room. */
  side?: 'top' | 'bottom' | 'left' | 'right' | undefined;
  /**
   * It shows only while the text it's around is cut short with an ellipsis, as a long path or
   * title is in a narrow row, and its label is then that text whole. A name drawn whole has no
   * tooltip: it would only say it again.
   */
  cut?: boolean | undefined;
  /** The control: one element, which takes the props that make it the trigger. */
  children: ReactElement<Record<string, unknown>>;
}

/**
 * A control's name and its key, shown after the pointer rests on it or a key, as `Tab`, moves focus
 * to it. Focus Lo puts on a control, as back on what opened a menu that closes, shows none, which
 * nobody asked for. It never takes the pointer, so it can't sit between it and what it names, or
 * cover what's beside that from a click.
 *
 * It names the control and nothing more: it never carries an error, a state, or anything that's
 * the only place to learn something. There are three exceptions, and a screen reader hears each as a
 * description: a dimmed control, whose tooltip is the reason it can't be used now, which `Button`
 * takes through its `hint` too; a link in Markdown or in a timeline, whose tooltip is where it goes
 * (`Tips.tsx`); and "3 d ago", whose tooltip is the day and time (`Time`).
 *
 * A mark with no words, such as a file's change letter, shows its name alone, with no key. So does a
 * name cut short, with `cut`: the name whole, only while it's cut.
 *
 * It isn't the control's accessible name: an icon button still has its `aria-label`, and gives its
 * key with `aria-keyshortcuts`, as `Button` does from its `hintShortcut`.
 */
export function Tooltip({ label, keys, side = 'bottom', cut, children }: TooltipProps) {
  const trigger = useRef<HTMLElement | null>(null);
  // One function throughout, so the ref Base UI merges it into, and the control's own, stay put.
  const setTrigger = useCallback((element: HTMLElement | null) => {
    trigger.current = element;
  }, []);
  // How many times it has opened. Its label is drawn again each time, so a label read as it opens,
  // as the merge status's is, is read again when it opens before it has gone, rather than saying
  // what it said the time before.
  const [opened, setOpened] = useState(0);
  return (
    <Base.Root
      disabled={label === null}
      disableHoverablePopup
      onOpenChange={(open, details) => {
        if (!open) return;
        if (details.reason === 'trigger-focus' && !movedByKey()) details.cancel();
        // Asked as it's about to show, so a row that narrowed or widened since is taken as it is.
        else if (cut === true && !(trigger.current !== null && cutShort(trigger.current))) {
          details.cancel();
        } else setOpened((count) => count + 1);
      }}
    >
      <Base.Trigger ref={setTrigger} render={children} delay={TOOLTIP_DELAY} />
      <Box side={side}>
        {typeof label === 'string' ? (
          <span>
            <Glyphs text={label} />
          </span>
        ) : (
          <Fragment key={opened}>{label}</Fragment>
        )}
        {keys !== undefined && keys.length > 0 && <Key keys={keys} quiet decorative />}
      </Box>
    </Base.Root>
  );
}

/** Somewhere on the page a tooltip shows beside: a part of `contextElement`, wherever that goes. */
export interface TipAnchor {
  readonly contextElement: Element;
  getBoundingClientRect(): DOMRect;
}

export interface TipAtProps {
  open: boolean;
  anchor: TipAnchor;
  /** `Esc` was pressed, or somewhere else on the page. */
  onClose: () => void;
  children: ReactNode;
}

/**
 * A tooltip whose owner opens and closes it, beside `anchor`: for what draws one for many places, as
 * a document does for its links. Anything else that names a control is a `Tooltip`.
 */
export function TipAt({ open, anchor, onClose, children }: TipAtProps) {
  return (
    <Base.Root
      open={open}
      disableHoverablePopup
      onOpenChange={(next, { event, reason }) => {
        // A press on what it's for is that's to answer: it may be about to say something else.
        const { target } = event;
        const own = target instanceof Node && anchor.contextElement.contains(target);
        if (!next && !(reason === 'outside-press' && own)) onClose();
      }}
    >
      <Box side="bottom" anchor={anchor}>
        {children}
      </Box>
    </Base.Root>
  );
}

/** A tooltip's box and what it says, over everything in the window. */
function Box({
  side,
  anchor,
  children,
}: {
  side: NonNullable<TooltipProps['side']>;
  anchor?: TipAnchor | undefined;
  children: ReactNode;
}) {
  const container = useContext(Container);
  return (
    <Base.Portal container={container ?? globalThis.document?.querySelector('.lo-app')}>
      <Base.Positioner
        side={side}
        anchor={anchor}
        sideOffset={6}
        collisionPadding={8}
        className="z-tooltip"
      >
        <Base.Popup className="move-pop flex tooltip items-center gap-8 rounded-sm bg-bg-overlay px-8 py-4 text-fg shadow-pop text-small">
          <Showing />
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}
