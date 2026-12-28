import { Menu } from '@base-ui/react/menu';
import { Separator } from '@base-ui/react/separator';
import { cva } from 'class-variance-authority';
import {
  Fragment,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { useTakeFocus } from './focus.ts';
import { Icon } from './Icon.tsx';
import { Key, keyAria } from './Key.tsx';
import { focusStillIn, giveFocusBack, useHeld, useOnClose } from './motion.ts';
import { Spinner } from './Spinner.tsx';

/** One action in a context menu. */
export interface ContextMenuItem {
  readonly id: string;
  readonly label: string;
  /** Its key, as the system shows each key of it: `['e']`, or `['g', 'f']` for a sequence. */
  readonly keys?: readonly string[] | undefined;
  /**
   * That key as `aria-keyshortcuts` says it, which a screen reader hears in place of the key caps.
   * A sequence has none, so it's described instead.
   */
  readonly shortcut?: string | undefined;
  /**
   * Why it can't be done now. The item is greyed, says so, and does nothing when chosen; the
   * arrows still reach it, so its reason can be read. `''` greys it with nothing to say, where
   * the greyed label says it all: Back with nowhere to go.
   */
  readonly disabled?: string | undefined;
  /**
   * For a switch of Lo's, whether it's on: the item shows a check while it is, and a screen reader
   * hears it as a checkbox. Choosing it runs its action, as any item's does. Absent for anything
   * else.
   */
  readonly checked?: boolean | undefined;
  /**
   * For one of several to choose from, whether it's the one in use: it shows a check while it is,
   * and a screen reader hears its section as radio buttons, named by the menu's `caption`.
   */
  readonly chosen?: boolean | undefined;
  /** A picture of 16 px before its label, as an account's. */
  readonly picture?: ReactNode;
  /** How its label is drawn, for one that's more than plain words, as a tab's is. */
  readonly words?: ReactNode;
  /** It's a command of the row above it, whose label it lines up with. */
  readonly under?: boolean | undefined;
  /** Why it can't be done isn't known yet: a ring turns at its end. */
  readonly busy?: boolean | undefined;
  /**
   * What its reason may come to be while the menu is open, longest of all: its second line is there
   * from the first draw, and as wide, so nothing moves as the reason changes or goes. One that opens
   * with no reason has its label in the middle of that room until a reason comes.
   */
  readonly room?: readonly string[] | undefined;
}

/** Where a menu opens in the window: a point, or the box of what it's for, in window pixels. */
export interface ContextMenuAnchor {
  readonly x: number;
  readonly y: number;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

export interface ContextMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the menu is, for screen readers: "File actions". */
  label: string;
  /** Where it opens. Its top left corner is at the anchor, or under its box, unless that's off screen. */
  anchor: ContextMenuAnchor | undefined;
  /**
   * `end` for one that opens under a control at a row's end: their end edges line up, 4 px between
   * them.
   */
  align?: 'start' | 'end' | undefined;
  /** What its rows are for, over them: "Account for rozed-dev/e2e". It's no row. */
  caption?: string | undefined;
  /** The actions, with a separator between sections. */
  sections: readonly (readonly ContextMenuItem[])[];
  /**
   * Where focus goes when the menu closes: the element that had it when the menu was asked to
   * open, of the page or of a drawing in it. Without one, or once it has left the page, wherever
   * Base UI found focus to give back. Either way only while focus is still the menu's: focus that an
   * action moved somewhere else, such as into the panel an offer it dismissed was in, stays there.
   */
  finalFocus?: HTMLElement | SVGElement | undefined;
  /**
   * The control it opened from, as a `⋯` opens its surface's menu (`menuOpener`): it says it's
   * expanded while the menu is open, which keeps a `shy` one showing once the pointer has left it.
   */
  opener?: Element | undefined;
  /**
   * Highlights the first action that can be done now as the menu opens, as a menu opened from the
   * keyboard does, so `⏎` acts at once: the first action, where none can. Of several to choose from
   * (`chosen`), it's the first that can be chosen and isn't in use, else the one in use, and never a
   * command. A pointer opens it with nothing highlighted.
   */
  highlightFirst?: boolean | undefined;
  /**
   * The menu has closed, and focus has gone back to where it was, with the action chosen, by `⏎`
   * or a click, if one was. A caller runs it here, so it acts where its key would have. This comes
   * as the menu starts to leave, not once it has faded, and the menu keeps what it showed while it
   * fades, so a caller is free to clear its state here.
   */
  onClosed?: ((chosen: string | undefined) => void) | undefined;
  /** Where the menu is put in the page: an element inside `.lo-app`. */
  container?: HTMLElement | null | undefined;
  /**
   * A menu that can list more than the window holds, such as the tabs that don't fit: it grows to
   * a palette's list at most, and scrolls.
   */
  long?: boolean | undefined;
}

/** A row of the menu: an action, or a switch. */
const ITEM =
  'group flex min-h-menu-item-h cursor-default items-center gap-8 rounded-sm px-8 py-2 text-fg outline-none select-none focus-visible:shadow-none data-disabled:text-fg-disabled data-highlighted:bg-accent data-highlighted:text-on-accent data-highlighted:data-disabled:bg-hover data-highlighted:data-disabled:text-fg-disabled';

/** A row that may change while its menu is open, as whether an account can be switched to does. */
const CHANGES = `${ITEM} move-tint`;

/** For a row under one with a picture: its label is where that row's is, past the picture. */
const UNDER = 'ps-32';

/**
 * The box a row's key sits in, or its picture: as tall as the label's line, and at the row's top
 * when a reason makes the row two lines, so each lines up with its label in every row.
 */
const keyBox = cva('flex h-1lh flex-none items-center', {
  variants: { reason: { true: 'self-start', false: '' } },
});

/** A row's reason, under its label: on one line, where its room is held for what it may come to say. */
const reasonLine = cva('grid text-fg-muted text-micro', {
  variants: { held: { true: 'grid-cols-1 *:truncate', false: '' } },
});

/**
 * A menu at a point: the actions that can be done to what was right-clicked, each with its key,
 * and greyed with the reason when it can't be done now. Keys move through it (`j` and `k` as the
 * arrows do, in the `menu` scope), `⏎` chooses, and `Esc` closes it and gives focus back. It comes
 * and goes with the Pop move.
 */
export function ContextMenu({
  open,
  onOpenChange,
  label,
  anchor,
  align = 'start',
  caption,
  sections,
  finalFocus,
  opener,
  highlightFirst = false,
  onClosed,
  container,
  long = false,
}: ContextMenuProps) {
  const chosen = useRef<string | undefined>(undefined);
  const popup = useRef<HTMLDivElement | null>(null);
  const captionId = useId();
  // The menu takes focus as it mounts, not a frame on. An action that has focus by then keeps it.
  const takeFocus = useTakeFocus();
  const mounted = useCallback(
    (element: HTMLDivElement | null) => {
      popup.current = element;
      takeFocus(element);
    },
    [takeFocus],
  );
  const at = useMemo(() => (anchor ? virtual(anchor) : undefined), [anchor]);
  const shown = open && at !== undefined;
  // What it shows, and where, stay as they were while it leaves.
  const held = useHeld(shown, { at, sections, label, caption });
  // Each opening starts with nothing chosen: an action pressed as the last one faded ran nothing,
  // and isn't this one's.
  useLayoutEffect(() => {
    if (shown) chosen.current = undefined;
  }, [shown]);
  // The control it opened from says so while it's open, and no longer once it starts to leave.
  useLayoutEffect(() => {
    if (!shown || !opener) return undefined;
    opener.setAttribute('aria-expanded', 'true');
    return () => opener.removeAttribute('aria-expanded');
  }, [shown, opener]);
  useOnClose(shown, () => {
    // Focus goes back to the element itself. Base UI would give it to the element's first
    // tabbable child when the element is focusable only from a script, such as a block of
    // text with a link in it. Focus that has gone somewhere else by itself stays there.
    giveFocusBack(finalFocus, popup.current);
    const id = chosen.current;
    chosen.current = undefined;
    onClosed?.(id);
  });
  // Focusing an action is what highlights it. It waits for the frame in which Base UI has taken
  // note of the menu's actions, and for nothing else: not for the menu to finish coming.
  useLayoutEffect(() => {
    if (!shown || !highlightFirst) return undefined;
    const frame = requestAnimationFrame(() => {
      queueMicrotask(() => {
        firstOf([
          ...(popup.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []),
        ])?.focus();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [shown, highlightFirst]);
  return (
    <Menu.Root open={shown} onOpenChange={(next) => onOpenChange(next)}>
      <Menu.Portal container={container}>
        <Menu.Positioner
          anchor={held.at}
          side="bottom"
          align={align}
          sideOffset={align === 'end' ? 4 : 0}
          collisionPadding={8}
          className="z-popover outline-none"
        >
          <Menu.Popup
            ref={mounted}
            // Base UI gives focus back only where Lo couldn't: the element left the page before the
            // menu had gone, and focus with it. Focus that has gone somewhere else by then, as to
            // the panel an offer dismissed from its own Dismiss was in, stays there.
            finalFocus={() => !finalFocus?.isConnected && focusStillIn(popup.current)}
            // Leaving, it takes no focus: a caller that focuses something in it as it closes, a
            // frame or two on, would leave focus on nothing once it's gone.
            inert={!shown}
            aria-label={held.label}
            data-lo-scope="menu"
            data-lo-over=""
            className={`move-pop min-w-menu-w rounded-md bg-bg-overlay p-4 text-fg shadow-pop outline-none text-ui ${long ? 'max-h-palette-list-h overflow-y-auto' : ''} ${held.caption === undefined ? '' : 'max-w-toast-w'}`}
          >
            {held.caption !== undefined && (
              // As wide as the rows are: a long name ends where they do.
              <div
                id={captionId}
                className="flex h-menu-item-h w-0 min-w-full items-center px-8 text-fg-muted text-micro"
              >
                <span className="truncate">{held.caption}</span>
              </div>
            )}
            {held.sections.map((section, index) => {
              const rows = section.map((item) => (
                <Row
                  key={item.id}
                  item={item}
                  shown={shown}
                  onClick={() => {
                    // Leaving, it has said what was chosen already.
                    if (shown) chosen.current = item.id;
                  }}
                />
              ));
              const among = section.some((item) => item.chosen !== undefined);
              return (
                <Fragment key={section.map((item) => item.id).join(' ')}>
                  {index > 0 && <Separator className="mx-6 my-4 h-px bg-border" />}
                  {among ? (
                    <Menu.RadioGroup
                      value={section.find((item) => item.chosen === true)?.id ?? ''}
                      aria-labelledby={held.caption === undefined ? undefined : captionId}
                    >
                      {rows}
                    </Menu.RadioGroup>
                  ) : (
                    rows
                  )}
                </Fragment>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Whether `action`, a row, can be chosen now. */
function can(action: HTMLElement): boolean {
  return action.getAttribute('aria-disabled') !== 'true';
}

/** What a menu opened from the keyboard highlights of `actions`, its rows (`highlightFirst`). */
function firstOf(actions: readonly HTMLElement[]): HTMLElement | undefined {
  const choices = actions.filter((action) => action.getAttribute('role') === 'menuitemradio');
  if (choices.length === 0) return actions.find(can) ?? actions[0];
  const inUse = choices.find((action) => action.getAttribute('aria-checked') === 'true');
  return choices.find((action) => action !== inUse && can(action)) ?? inUse ?? choices[0];
}

/** Only a fresh press chooses: a held key that opened the menu would choose what it highlights. */
function dropRepeat(event: KeyboardEvent): void {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}

/** A row: an action, a switch, or one of several to choose from. */
function Row({
  item,
  shown,
  onClick,
}: {
  item: ContextMenuItem;
  shown: boolean;
  onClick: () => void;
}) {
  const { disabled, room } = item;
  // Two lines, the second under its label, where it has a reason or may come to.
  const reason = Boolean(disabled) || room !== undefined;
  // One that opened with a reason keeps its label where it is as the reason goes.
  const opened = useRef({ shown: false, reason: false });
  if (shown !== opened.current.shown) {
    opened.current = { shown, reason: shown ? Boolean(disabled) : opened.current.reason };
  }
  const middle = room !== undefined && !opened.current.reason && !disabled;
  const own = {
    label: item.label,
    disabled: disabled !== undefined,
    ...keyAria(item.keys, item.shortcut),
    onClick,
    onKeyDown: dropRepeat,
    className: `${room === undefined ? ITEM : CHANGES} ${item.under === true ? UNDER : ''}`,
  };
  const beside = keyBox({ reason: reason && !middle });
  const words = item.words ?? item.label;
  const lines = (
    <>
      <span>{words}</span>
      {reason && (
        <span className={reasonLine({ held: room !== undefined })}>
          {/* A line, whatever it says now. */}
          <span className="col-start-1 row-start-1 min-h-1lh">{disabled}</span>
          {room?.map((each) => (
            <span key={each} aria-hidden="true" className="invisible col-start-1 row-start-1">
              {each}
            </span>
          ))}
        </span>
      )}
    </>
  );
  const face = (
    <>
      {item.picture !== undefined && (
        <span className={`${beside} group-data-disabled:opacity-50`}>{item.picture}</span>
      )}
      {middle ? (
        <span className="grid min-w-0 flex-1 grid-cols-1 items-center">
          <span className="col-start-1 row-start-1">{words}</span>
          {/* The room its two lines take. */}
          <span aria-hidden="true" className="invisible col-start-1 row-start-1 flex flex-col">
            {lines}
          </span>
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">{lines}</span>
      )}
      {item.busy === true && (
        <span className={beside}>
          <Spinner />
        </span>
      )}
      {(item.checked === true || item.chosen === true) && (
        // On the label's line, before its key, as the palette draws a switch's.
        <span className={beside}>
          <Icon name="check" size={14} />
        </span>
      )}
      {item.keys && item.keys.length > 0 && (
        // On the label's line, where it is in a row with no reason under it.
        <span className={beside}>
          <Key
            keys={item.keys}
            decorative
            className="group-data-highlighted:border-current group-data-highlighted:text-inherit group-data-highlighted:opacity-70 group-data-highlighted:shadow-none"
          />
        </span>
      )}
    </>
  );
  if (item.chosen !== undefined) {
    return (
      <Menu.RadioItem {...own} value={item.id} closeOnClick>
        {face}
      </Menu.RadioItem>
    );
  }
  // A switch is ticked as it is, and choosing it closes the menu, as any item does: its action, run
  // as the menu goes, turns it.
  return item.checked === undefined ? (
    <Menu.Item {...own}>{face}</Menu.Item>
  ) : (
    <Menu.CheckboxItem {...own} checked={item.checked} closeOnClick>
      {face}
    </Menu.CheckboxItem>
  );
}

/** A box for the menu to open at, as a position the menu is placed against. */
function virtual(anchor: ContextMenuAnchor) {
  const { x, y, width = 0, height = 0 } = anchor;
  const rect = {
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({ x, y, width, height }),
  };
  return { getBoundingClientRect: () => rect };
}
