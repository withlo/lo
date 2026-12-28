import { Tooltip as Base } from '@base-ui/react/tooltip';
import {
  cloneElement,
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';

import { cutShort } from './cut.ts';
import { Glyphs } from './Icon.tsx';
import { Key } from './Key.tsx';
import { sendTipAway, setTip, tipShows } from './pointed.ts';

export { TOOLTIP_DELAY, tooltipDelay } from './pointed.ts';

/** In each tooltip, for as long as it's on screen. */
function Showing(): null {
  useEffect(tipShows, []);
  return null;
}

const Container = createContext<HTMLElement | null | undefined>(undefined);

export interface TooltipsInProps {
  children?: ReactNode;
  /** Where tooltips are put in the page: an element inside `.lo-app`. */
  container: HTMLElement | null | undefined;
}

/**
 * Puts the tooltips of the controls inside it in `container`: an element in the top layer, as a
 * video shown large is, which nothing outside it draws over. Without one, they go where they did.
 */
export function TooltipsIn({ children, container }: TooltipsInProps) {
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
  /** The control: one element, which takes a `ref`. */
  children: ReactElement<{ ref?: Ref<Element> | undefined }>;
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
export function Tooltip(props: TooltipProps) {
  const { label, keys, side = 'bottom', children } = props;
  const [shown, setShown] = useState<Shown | undefined>();
  const said = useRef(props);
  said.current = props;
  const given = children.props.ref;
  // The same function while the control's own ref is, so neither is let go of and taken again.
  const control = useCallback(
    (element: Element | null) => {
      if (!element) return undefined;
      const letGo = typeof given === 'function' ? given(element) : undefined;
      if (given && typeof given === 'object') given.current = element;
      setTip(element, {
        says: () => said.current.label !== null,
        show: () => {
          // Asked as it's about to show, so a row that narrowed or widened since is taken as it is.
          if (said.current.cut === true && !cutShort(element)) return false;
          setShown((was) => ({ on: element, open: true, times: (was?.times ?? 0) + 1 }));
          return true;
        },
        hide: () => setShown((was) => was && { ...was, open: false }),
      });
      return () => {
        if (typeof letGo === 'function') letGo();
        else if (typeof given === 'function') given(null);
        else if (given) given.current = null;
      };
    },
    [given],
  );
  return (
    <>
      {cloneElement(children, { ref: control })}
      {shown && (
        <TipAt
          open={shown.open && label !== null}
          anchor={shown.on}
          side={side}
          onClose={() => sendTipAway(shown.on)}
          onGone={() => setShown((was) => (was?.open === true ? was : undefined))}
        >
          {typeof label === 'string' ? (
            <span>
              <Glyphs text={label} />
            </span>
          ) : (
            // Drawn again each time it opens, so a label read as it opens, as the merge status's is,
            // is read again when it opens before it has gone, rather than saying what it said the
            // time before.
            <Fragment key={shown.times}>{label}</Fragment>
          )}
          {keys !== undefined && keys.length > 0 && <Key keys={keys} quiet decorative />}
        </TipAt>
      )}
    </>
  );
}

/** A tooltip on `on`, open or leaving, and how many times it has opened since it last was gone. */
interface Shown {
  readonly on: Element;
  readonly open: boolean;
  readonly times: number;
}

/** Somewhere on the page a tooltip shows beside: a part of `contextElement`, wherever that goes. */
export interface TipAnchor {
  readonly contextElement: Element;
  getBoundingClientRect(): DOMRect;
}

export interface TipAtProps {
  open: boolean;
  anchor: Element | TipAnchor;
  /** Which side of that it shows on, unless there's no room. */
  side?: TooltipProps['side'];
  /** `Esc` was pressed, or somewhere else on the page. */
  onClose: () => void;
  /** It has closed, and faded. */
  onGone?: (() => void) | undefined;
  children: ReactNode;
}

/**
 * A tooltip whose owner opens and closes it, beside `anchor`: a `Tooltip`'s, once it shows, and what
 * draws one for many places, as a document does for its links. Anything else that names a control is
 * a `Tooltip`.
 */
export function TipAt({ open, anchor, side = 'bottom', onClose, onGone, children }: TipAtProps) {
  const container = useContext(Container);
  const about = anchor instanceof Element ? anchor : anchor.contextElement;
  return (
    <Base.Root
      open={open}
      disableHoverablePopup
      onOpenChange={(next, { event, reason }) => {
        // A press on what it's for is that's to answer: it may be about to say something else.
        const { target } = event;
        const own = target instanceof Node && about.contains(target);
        if (!next && !(reason === 'outside-press' && own)) onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onGone?.();
      }}
    >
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
    </Base.Root>
  );
}
