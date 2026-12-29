import { cva } from 'class-variance-authority';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import { Button } from './Button.tsx';
import type { CommandControl } from './commands/control.ts';
import { ContextMenu, type ContextMenuAnchor } from './ContextMenu.tsx';
import { withoutBidi } from './controls.ts';
import { useGiveUp } from './giveUp.ts';
import { Icon } from './Icon.tsx';
import { pressedByKey } from './opener.ts';
import { motionReduced, whenSettled } from './motion.ts';
import { Skeleton, Spinner } from './Spinner.tsx';
import { Tooltip } from './Tooltip.tsx';
import { useControl } from './useControl.ts';

/** A tab in the strip: a pull request's (or a whole stack's), or one of Lo's own. */
export type Tab = PullTab | RecentTab | SettingsTab | QueueTab | GlossaryTab;

/** A pull request, or a whole stack, open in a tab. */
export interface PullTab {
  kind: 'pull';
  id: string;
  /** The repository's name, without its owner. */
  repo: string;
  number: number;
  /** Its title, once known. Until then the tab shows the repository and number alone. */
  title?: string | undefined;
  /** Its state, once known. */
  state?: 'open' | 'draft' | 'merged' | 'closed' | undefined;
  /** How many pull requests the tab's stack holds, when it holds one. */
  stack?: number | undefined;
  /**
   * Whether it's still opening, with no title yet: it shows a spinner where its state goes, and a
   * placeholder where its title will be.
   */
  loading?: boolean | undefined;
  /** Whether it's being read again, as the reader asked: a spinner takes its state's place. */
  refreshing?: boolean | undefined;
}

/** "Recent pull requests": the only tab while nothing else is open. It has no close button. */
export interface RecentTab {
  kind: 'recent';
  id: string;
}

/** Lo's settings. */
export interface SettingsTab {
  kind: 'settings';
  id: string;
}

/** A repository's merge queue for one branch. */
export interface QueueTab {
  kind: 'queue';
  id: string;
  /** The repository's name, without its owner. */
  repo: string;
  /** The branch whose queue it shows. */
  branch: string;
  /** Whether it's being read again, as the reader asked: a spinner takes its icon's place. */
  refreshing?: boolean | undefined;
}

/** A repository's glossary: every term its definitions hold. */
export interface GlossaryTab {
  kind: 'glossary';
  id: string;
  /** The repository's name, without its owner. */
  repo: string;
  /** Whether it's being read again, as the reader asked: a spinner takes its icon's place. */
  refreshing?: boolean | undefined;
}

export interface TabBarProps {
  tabs: readonly Tab[];
  /** The tab on screen. */
  selected?: string | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onClose?: ((id: string) => void) | undefined;
  /** Opens a pull request. Without it, the `+` button does nothing. */
  onNew?: (() => void) | undefined;
  /**
   * Moves a tab dragged along the strip to place `to` among those the strip shows, from 0, counted
   * without it. Without this, tabs don't drag. The strip shows the tab at its new place until
   * `tabs` comes in another order, or until what this returns settles.
   */
  onMove?: ((id: string, to: number) => void | Promise<unknown>) | undefined;
  /** Where the menu of tabs that don't fit is put in the page: an element inside `.lo-app`. */
  menuContainer?: HTMLElement | null | undefined;
  /** Whether the menu of tabs that don't fit is open, for a key to open it. */
  moreOpen?: boolean | undefined;
  /** Hears the menu of tabs that don't fit open or close. */
  onMoreOpenChange?: ((open: boolean) => void) | undefined;
  /** Hears which tabs don't fit, by id, each time that changes. */
  onFold?: ((folded: readonly string[]) => void) | undefined;
  /** What sits at the strip's end, after the tabs' room: a button that isn't about a tab. */
  end?: ReactNode;
  /**
   * The commands the strip's buttons stand for, by id: `open`, which the `+` runs, `close`, which
   * a tab's `×` runs on it, and `more`, which opens the menu of tabs that don't fit. Each button is
   * named by its command's label, with its key in its tooltip, so it follows the keymap file.
   */
  commands?: StripCommands | undefined;
}

/** The commands the strip's buttons stand for, by id. */
export interface StripCommands {
  readonly open?: string | undefined;
  readonly close?: string | undefined;
  readonly more?: string | undefined;
}

/** A button's words: its command's label and key, or its own words where it has no command. */
function wordsOf(control: CommandControl | undefined, words: string) {
  return {
    label: control?.label ?? words,
    keys: control?.keys,
    shortcut: control?.shortcut,
  };
}

const tab = cva(
  'relative isolate mt-8 flex max-w-tab-w min-w-tab-w-min shrink grow-0 basis-tab-w items-center rounded-t-md ps-12 pe-6 whitespace-nowrap no-drag text-small focus-visible:shadow-ring-inset',
  {
    variants: {
      // Only the tab on screen joins the page below it. Another under the pointer takes the hover
      // tint, held clear of the strip's foot, so two tabs never look current.
      selected: { true: 'tab-flares bg-bg-chrome text-fg', false: 'tab-hover' },
      // Over the tabs it passes, on a ground of its own, so theirs don't show through it.
      dragged: { true: 'tab-dragged', false: '' },
    },
    compoundVariants: [
      {
        selected: false,
        dragged: false,
        class: 'text-fg-muted move-tint before:move-tint hover:text-fg',
      },
      { selected: false, dragged: true, class: 'bg-bg-raised text-fg' },
    ],
  },
);

/** What a tab says, in one row, which gives up what comes before its title for the title's sake. */
const LABEL = 'give-up flex min-w-0 flex-1 items-center gap-6';

/**
 * What a pull request's tab gives up, measured, a step at a time: its stack's count and then its
 * repository, once its title would be cut to fewer than a few words, and last its number, only once
 * the title would keep hardly a letter (`least`), and only where it has one. The number is what
 * tells two tabs of one repository apart, so the narrowest tab keeps it, after its mark.
 */
const LABEL_STEPS = ['stack', 'repo', 'number'] as const;

/** The attribute the strip's row has, its tabs and what's at its end, for finding focus in it. */
export const STRIP_ATTRIBUTE = 'data-lo-strip';

/**
 * The end of what a tab says: its title, or the skeleton that stands for it. A tab that closes
 * keeps room at its end for its close button, so nothing before the title, its number above all,
 * ever sits under it. While the button shows, on the tab on screen or one under the pointer, the
 * title fades out under it, which takes no more room from it: a tab reads the same whether it's on
 * screen or not, and nothing moves as the pointer comes. A pull request's title (`least`) keeps
 * room for a few words, for which the tab gives up its stack's count and its repository, then for a
 * few letters, for which it gives up its number.
 */
const tail = cva('flex-1', {
  variants: {
    fade: { always: 'tab-fade', hover: 'group-hover:tab-fade', never: 'min-w-0' },
    least: { words: 'min-w-64', button: '' },
  },
  compoundVariants: [{ fade: ['always', 'hover'], least: 'button', class: 'min-w-control-h-sm' }],
  defaultVariants: { least: 'button' },
});

/** Whether, and when, a tab's title fades under its close button. */
type Fade = 'always' | 'hover' | 'never';

/** The icon before the words of each tab of Lo's own. */
const ICONS = {
  recent: 'clock',
  settings: 'settings',
  queue: 'text-align-start',
  glossary: 'book-a',
} as const;

/** A pull request's state, as its ball is named: as its pill in the header says it. */
const STATE_NAMES = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' } as const;

const state = cva('size-8 flex-none rounded-full', {
  variants: {
    state: {
      open: 'bg-state-open',
      draft: 'text-state-draft hollow',
      merged: 'bg-state-merged',
      closed: 'bg-state-closed',
    },
  },
});

/**
 * The strip of tabs at the top of the window, which Lo draws on every system. It's where the
 * window is dragged from; its tabs and buttons aren't. It starts after macOS's traffic lights and
 * ends before Linux's window controls (`--lo-window-inset-start` and `-end`). Each tab carries its
 * id in `data-tab`, for what a right-click on it acts on.
 *
 * Tabs shrink as more open, down to their mark and the start of their title, and those that still
 * don't fit fold into a menu after the last that does, "N more". So the strip shows the first tabs,
 * in order. The tab on screen never folds: one from further along, as one chosen from "N more", is
 * drawn in the last place that fits, and stays there until another from further along is. That
 * changes no tab's place in the order, which only the reader does, and a window made narrow for a
 * while and wide again shows the strip as it was.
 *
 * With `onMove`, a tab dragged along the strip follows the pointer, within the tabs shown, and the
 * others slide aside to show where it will land; letting go moves it there, and `Esc` puts it
 * back. A click that barely moves is still a click. Recent pull requests, the only tab while
 * nothing else is open, stays where it is. A tab that has focus keeps it as the strip reorders.
 */
export function TabBar({
  tabs,
  selected,
  onSelect,
  onClose,
  onNew,
  onMove,
  menuContainer,
  moreOpen,
  onMoreOpenChange,
  onFold,
  end,
  commands,
}: TabBarProps) {
  const list = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [landed, setLanded] = useState<Landed | undefined>(undefined);
  const room = useRoom(list, plus, more, tabs.length);
  // Read once for every tab: what the close buttons say doesn't depend on the tab.
  const closeWords = wordsOf(useControl(commands?.close ?? ''), 'Close tab');
  const visiting = useRef<string | undefined>(undefined);
  visiting.current = visitorOf(tabs, room, selected, visiting.current);
  const fold = foldTabs(tabs, room, visiting.current);
  const { folded } = fold;
  const shown = inOrder(fold.shown, landed, orderOf(tabs));
  const drag = useDrag(list, shown, onMove !== undefined, (id, to) => {
    if (!onMove) return;
    const mine: Landed = {
      from: orderOf(tabs),
      order: shown
        .filter((item) => item.id !== id)
        .map((item) => item.id)
        .toSpliced(to, 0, id),
    };
    setLanded(mine);
    const settle = () => setLanded((current) => (current === mine ? undefined : current));
    void Promise.resolve(onMove(id, to)).then(settle, settle);
  });
  useKeptFocus(list);
  const foldedIds = folded.map((item) => item.id).join('\n');
  useEffect(() => {
    onFold?.(foldedIds === '' ? [] : foldedIds.split('\n'));
  }, [foldedIds, onFold]);
  return (
    <div
      className="flex h-tabbar-h shrink-0 bg-bg ps-window-inset-start pe-window-inset-end drag"
      {...{ [STRIP_ATTRIBUTE]: '' }}
    >
      <div
        ref={list}
        role="tablist"
        aria-label="Tabs"
        className="relative flex h-full min-w-0 flex-1 gap-2 px-8"
      >
        {shown.map((item, index) => (
          <TabItem
            key={item.id}
            tab={item}
            selected={item.id === selected}
            position={tabs.indexOf(item) + 1}
            count={tabs.length}
            onSelect={onSelect}
            onClose={onClose}
            words={closeWords}
            drag={drag(item, index)}
          />
        ))}
        {folded.length > 0 && (
          <MoreTabs
            trigger={more}
            tabs={folded}
            onSelect={onSelect}
            container={menuContainer}
            open={moreOpen}
            onOpenChange={onMoreOpenChange}
            command={commands?.more}
          />
        )}
        <NewTab button={plus} onNew={onNew} command={commands?.open} />
        <div className="flex-1 self-stretch" />
      </div>
      {/* On the tabs' line, as the `+` is: under the strip's top edge as the tabs are, so its
          buttons and the `+` share a centre, and `lo-sp-2` apart, as the tabs are. */}
      {end !== undefined && (
        <div className="mt-8 flex flex-none items-center gap-2 pe-8 no-drag">{end}</div>
      )}
    </div>
  );
}

/**
 * The tabs the strip shows and those it folds, when `room` tabs fit (all of them while it isn't
 * known): the first that fit, and the rest, in order. `visiting`, one of the rest, is shown in the
 * last place that fits, and the tab whose place that is folds.
 */
export function foldTabs<T extends { readonly id: string }>(
  tabs: readonly T[],
  room: number | undefined,
  visiting?: string,
): { shown: T[]; folded: T[] } {
  if (room === undefined || tabs.length <= room) return { shown: [...tabs], folded: [] };
  const fits = Math.max(1, room);
  const rest = tabs.slice(fits);
  const visitor = rest.find((item) => item.id === visiting);
  if (!visitor) return { shown: tabs.slice(0, fits), folded: rest };
  return {
    shown: [...tabs.slice(0, fits - 1), visitor],
    folded: tabs.slice(fits - 1).filter((item) => item !== visitor),
  };
}

/**
 * The tab `foldTabs` shows in the last place that fits, with `selected` on screen and `was` there so
 * far: `was` still, while the strip shows the one on screen, so choosing another of those shown
 * changes nothing in it; else the one on screen, which takes back the last place where it's its own.
 */
export function visitorOf(
  tabs: readonly { readonly id: string }[],
  room: number | undefined,
  selected: string | undefined,
  was: string | undefined,
): string | undefined {
  return foldTabs(tabs, room, was).folded.some((item) => item.id === selected) ? selected : was;
}

/** The strip's room, in CSS pixels, as `tabsThatFit` reads it. */
export interface StripRoom {
  /** The width tabs and buttons share. */
  readonly width: number;
  /** The narrowest a tab gets. */
  readonly tab: number;
  /** The gap between neighbours. */
  readonly gap: number;
  /** The `+` button, with its margin. */
  readonly plus: number;
  /** The "N more" button, with its margin. */
  readonly more: number;
}

/**
 * How many of `count` tabs fit in the strip at their narrowest: all of them beside `+`, or else
 * as many as fit beside both `+` and the "N more" button, and at least one.
 */
export function tabsThatFit({ width, tab: narrowest, gap, plus, more }: StripRoom, count: number) {
  const each = narrowest + gap;
  if (count * each + plus + gap <= width) return count;
  return Math.max(1, Math.floor((width - plus - more - 2 * gap) / each));
}

/**
 * How many tabs fit in the strip, measured after each render and as the window resizes, or
 * undefined until it's known. The "N more" button is held at the widest it has been, so its
 * count's digits can't make the strip fold and unfold in turn.
 */
function useRoom(
  list: RefObject<HTMLDivElement | null>,
  plus: RefObject<HTMLButtonElement | null>,
  more: RefObject<HTMLButtonElement | null>,
  count: number,
): number | undefined {
  const [room, setRoom] = useState<number | undefined>(undefined);
  const widest = useRef(0);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = list.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);

  // After every render, since the buttons' widths and the count change with what's shown.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || width === 0) return;
    const style = getComputedStyle(element);
    const gap = parseFloat(style.columnGap) || 0;
    const outer = (button: HTMLElement | null) =>
      button
        ? button.offsetWidth + (parseFloat(getComputedStyle(button).marginInlineStart) || 0)
        : 0;
    widest.current = Math.max(widest.current, outer(more.current));
    setRoom(
      tabsThatFit(
        {
          width:
            element.clientWidth -
            (parseFloat(style.paddingInlineStart) || 0) -
            (parseFloat(style.paddingInlineEnd) || 0),
          tab: parseFloat(style.getPropertyValue('--lo-tab-w-min')) || 0,
          gap,
          plus: outer(plus.current),
          more: widest.current,
        },
        count,
      ),
    );
  });

  return room;
}

/** The tabs' ids, in order, as one string to compare. */
function orderOf(tabs: readonly { readonly id: string }[]): string {
  return tabs.map((item) => item.id).join('\n');
}

/** A tab let go at a new place, which the strip shows there until `tabs` has it there too. */
interface Landed {
  /** The order of `tabs` it was let go in. */
  readonly from: string;
  /** The ids of the tabs the strip showed, in their new order. */
  readonly order: readonly string[];
}

/**
 * `shown`, the tabs the strip shows, as a tab just let go left them, while `tabs` stays in the
 * `order` it was let go in, and they're the same ones.
 */
function inOrder<T extends { readonly id: string }>(
  shown: readonly T[],
  landed: Landed | undefined,
  order: string,
): readonly T[] {
  if (landed?.from !== order) return shown;
  const items = landed.order.flatMap((id) => shown.find((item) => item.id === id) ?? []);
  return items.length === shown.length ? items : shown;
}

/** A tab shown in the strip, as a drag starts: its left edge, from the strip's, and its width. */
export interface Slot {
  readonly left: number;
  readonly width: number;
}

/** How far the tab in `slots[from]` follows a pointer moved by `moved`: within the tabs shown. */
export function dragOffset(slots: readonly Slot[], from: number, moved: number): number {
  const self = slots[from];
  const first = slots[0];
  const last = slots.at(-1);
  if (!self || !first || !last) return 0;
  const least = first.left - self.left;
  const most = last.left + last.width - (self.left + self.width);
  return Math.min(Math.max(moved, least), most);
}

/**
 * How many of the other tabs shown the tab in `slots[from]`, dragged by `offset`, lands after:
 * those whose middle its own middle has passed, or reached, for those it started before. So at
 * either end of the strip it passes them all.
 */
export function dragPlace(slots: readonly Slot[], from: number, offset: number): number {
  const self = slots[from];
  if (!self) return from;
  const middle = self.left + self.width / 2 + offset;
  return slots.filter((slot, index) => {
    const theirs = slot.left + slot.width / 2;
    return index < from ? theirs < middle : index > from && theirs <= middle;
  }).length;
}

/**
 * How far the tab shown at `index` slides aside for the one at `from` to land after `place` of the
 * others: by `space`, the room the dragged tab leaves, toward where it came from, if it's passed.
 */
export function slideOf(index: number, from: number, place: number, space: number): number {
  if (index < from && index >= place) return space;
  if (index > from && index <= place) return -space;
  return 0;
}

/** How far, in CSS pixels, a pressed tab moves before it drags: a click that wobbles is a click. */
const DRAG_START = 4;

/** A tab being dragged, or sliding back after `Esc`. */
interface Drag {
  readonly id: string;
  /** The dragged tab's element. */
  readonly element: HTMLElement;
  /** The tabs shown as it started, in order, and the dragged one's index among them. */
  readonly slots: readonly Slot[];
  readonly from: number;
  /** The shown tabs' order as it started: a change puts the tab back. */
  readonly order: string;
  /** The room the dragged tab leaves: its width and a gap. */
  readonly space: number;
  /** How far it's dragged. */
  readonly offset: number;
  /** How many of the other tabs shown it lands after. */
  readonly place: number;
  /** Whether it's sliding back to where it was. */
  readonly back: boolean;
}

/** What a tab takes from a drag: its handlers, how it's drawn, and whether a click selects it. */
interface TabDrag {
  readonly handlers: Pick<
    HTMLAttributes<HTMLDivElement>,
    | 'onPointerDown'
    | 'onPointerMove'
    | 'onPointerUp'
    | 'onPointerCancel'
    | 'onLostPointerCapture'
    | 'onKeyDown'
    | 'onKeyUp'
    | 'onBlur'
  >;
  readonly dragged: boolean;
  readonly className: string | undefined;
  readonly style: CSSProperties | undefined;
  /** Whether the click on hand ends a drag, and selects nothing. */
  clickEndsDrag(): boolean;
}

/**
 * Dragging tabs along the strip, with the pointer. A press on a tab, but not on its close button,
 * holds the pointer; past a few pixels the tab follows it, within the tabs shown, and the others
 * slide aside. Letting go hands `drop` the tab and how many of the other tabs it lands after.
 * `Esc`, focus leaving the tab (as `Esc` sends it to the middle view), a lost pointer or the strip
 * changing puts it back. Returns what each tab shown, at its index, takes.
 */
function useDrag(
  list: RefObject<HTMLDivElement | null>,
  shown: readonly Tab[],
  movable: boolean,
  drop: (id: string, place: number) => void,
): (item: Tab, index: number) => TabDrag {
  const press = useRef<{ id: string; pointer: number; x: number } | undefined>(undefined);
  const live = useRef<Drag | undefined>(undefined);
  const [drag, setDrag] = useState<Drag | undefined>(undefined);
  /** A drag ended under the pointer, so the click that follows selects nothing. */
  const ended = useRef(false);

  const set = (next: Drag | undefined) => {
    live.current = next;
    setDrag(next);
  };

  /**
   * Puts the dragged tab back where it was, sliding, and forgets a press. With moves off it's back
   * at once: no slide runs, so none ends to say it's home.
   */
  const putBack = () => {
    press.current = undefined;
    const current = live.current;
    if (!current || current.back) return;
    ended.current = true;
    set(
      current.offset === 0 || motionReduced()
        ? undefined
        : { ...current, offset: 0, place: current.from, back: true },
    );
  };

  // Put back, it's home once its slide has run, and only then: a new press starts over at once.
  useEffect(() => {
    if (!drag?.back) return undefined;
    return whenSettled(drag.element, () => {
      if (live.current !== drag) return;
      live.current = undefined;
      setDrag(undefined);
    });
  }, [drag]);

  const order = orderOf(shown);
  useEffect(() => {
    if (live.current && live.current.order !== order) {
      press.current = undefined;
      set(undefined);
    }
  }, [order]);

  /** Starts dragging `element`, the tab pressed, from where it is. */
  const start = (id: string, element: HTMLElement): Drag | undefined => {
    const strip = list.current;
    if (!strip) return undefined;
    const elements = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')];
    const from = elements.indexOf(element);
    // Layout's places, which a tab still sliding doesn't change.
    const slots = elements.map((each) => ({ left: each.offsetLeft, width: each.offsetWidth }));
    const self = slots[from];
    if (!self) return undefined;
    const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
    if (element.ownerDocument.activeElement !== element) element.focus({ preventScroll: true });
    return {
      id,
      element,
      slots,
      from,
      order,
      space: self.width + gap,
      offset: 0,
      place: from,
      back: false,
    };
  };

  /**
   * `Esc` on the dragged tab. Lo's keys take its press first, and send focus to the middle view,
   * which puts the tab back as it blurs; its release reaches the tab when focus stays.
   */
  const escape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !live.current || live.current.back) return;
    event.preventDefault();
    putBack();
  };

  const clickEndsDrag = () => {
    const was = ended.current;
    ended.current = false;
    return was;
  };

  return (item, index) => {
    const handlers: TabDrag['handlers'] = {
      onPointerDown(event) {
        ended.current = false;
        press.current = undefined;
        if (live.current?.back) set(undefined);
        const plain = !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey);
        if (!movable || item.kind === 'recent' || event.button !== 0 || !plain) return;
        if (event.target instanceof Element && event.target.closest('button')) return;
        press.current = { id: item.id, pointer: event.pointerId, x: event.clientX };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event) {
        const pressed = press.current;
        if (pressed?.id !== item.id || pressed.pointer !== event.pointerId) return;
        const moved = event.clientX - pressed.x;
        const current =
          live.current ??
          (Math.abs(moved) >= DRAG_START ? start(item.id, event.currentTarget) : undefined);
        if (!current) return;
        const offset = dragOffset(current.slots, current.from, moved);
        set({ ...current, offset, place: dragPlace(current.slots, current.from, offset) });
      },
      onPointerUp(event) {
        const pressed = press.current;
        press.current = undefined;
        const current = live.current;
        if (pressed?.pointer !== event.pointerId || !current || current.back) return;
        ended.current = true;
        set(undefined);
        // Where it's let go, which the last move drawn may not have reached: moves wait for a frame.
        const offset = dragOffset(current.slots, current.from, event.clientX - pressed.x);
        const place = dragPlace(current.slots, current.from, offset);
        if (place !== current.from) drop(current.id, place);
      },
      onPointerCancel: putBack,
      onLostPointerCapture: putBack,
      onKeyDown: escape,
      onKeyUp: escape,
      onBlur() {
        if (live.current?.id === item.id) putBack();
      },
    };
    if (!drag) {
      return { handlers, dragged: false, className: undefined, style: undefined, clickEndsDrag };
    }
    if (item.id === drag.id) {
      return {
        handlers,
        dragged: !drag.back,
        // Put back, it slides home over the others.
        className: drag.back ? 'tab-dragged tab-slide' : undefined,
        style: { transform: `translateX(${drag.offset}px)` },
        clickEndsDrag,
      };
    }
    return {
      handlers,
      dragged: false,
      className: 'tab-slide',
      style: { transform: `translateX(${slideOf(index, drag.from, drag.place, drag.space)}px)` },
      clickEndsDrag,
    };
  };
}

/**
 * Gives focus back to the tab that had it as the strip drew, if focus fell to nothing as it was
 * drawn: React moves a tab's element to reorder the strip, which drops its focus.
 */
function useKeptFocus(list: RefObject<HTMLDivElement | null>): void {
  const had = focusedTab(list.current);
  useLayoutEffect(() => {
    const strip = list.current;
    if (had === undefined || !strip) return;
    const { activeElement, body } = strip.ownerDocument;
    if (activeElement !== null && activeElement !== body) return;
    for (const each of strip.querySelectorAll<HTMLElement>('[role="tab"]')) {
      if (each.getAttribute('data-tab') === had) each.focus({ preventScroll: true });
    }
  });
}

/** The id of the tab in `strip` that has focus, if one has. */
function focusedTab(strip: HTMLElement | null): string | undefined {
  const focused = strip?.ownerDocument.activeElement;
  if (!strip || !focused || !strip.contains(focused)) return undefined;
  return focused.getAttribute('role') === 'tab'
    ? (focused.getAttribute('data-tab') ?? undefined)
    : undefined;
}

/**
 * The `+` at the end of the tabs, which opens a pull request: named by its command, with its key
 * in its tooltip. Like the strip's other buttons, it sits on the tabs' line, under the strip's top
 * edge as they do.
 */
function NewTab({
  button,
  onNew,
  command,
}: {
  button: RefObject<HTMLButtonElement | null>;
  onNew: TabBarProps['onNew'];
  command: string | undefined;
}) {
  const words = wordsOf(useControl(command ?? ''), 'Open pull request…');
  return (
    <span className="ms-6 mt-8 flex flex-none items-center self-center no-drag">
      <Button
        ref={button}
        variant="ghost"
        size="sm"
        icon
        aria-label={words.label}
        aria-disabled={onNew ? undefined : true}
        hint={words.label}
        hintKeys={words.keys}
        hintShortcut={words.shortcut}
        onClick={onNew}
      >
        <Icon name="plus" size={16} />
      </Button>
    </span>
  );
}

/** The menu of tabs that don't fit, open: where, from what, and whether a key opened it. */
interface MoreOpen {
  readonly anchor: ContextMenuAnchor;
  readonly keyboard: boolean;
  readonly from: HTMLElement | undefined;
}

/**
 * The "N more" button, and the menu of the tabs it holds, under it. Choosing one shows it. `Tab`
 * reaches the button, and a key can open the menu, through `open`, with its first tab
 * highlighted. The menu is the shared `ContextMenu`, so it comes and goes as every menu does.
 */
function MoreTabs({
  trigger,
  tabs,
  onSelect,
  container,
  open,
  onOpenChange,
  command,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  tabs: readonly Tab[];
  onSelect: TabBarProps['onSelect'];
  container: HTMLElement | null | undefined;
  open: boolean | undefined;
  onOpenChange: ((open: boolean) => void) | undefined;
  command: string | undefined;
}) {
  const words = wordsOf(useControl(command ?? ''), 'More tabs');
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const [at, setAt] = useState<MoreOpen | undefined>(undefined);
  const keyboard = useRef(true);
  const setOpen = (next: boolean) => {
    if (open === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  // Where it opens, read as it's asked to: under the button, from wherever focus was.
  useLayoutEffect(() => {
    if (!shown) return;
    const box = trigger.current?.getBoundingClientRect();
    if (!box) return;
    const active = document.activeElement;
    setAt({
      anchor: { x: box.left, y: box.top, width: box.width, height: box.height },
      keyboard: keyboard.current,
      from: active instanceof HTMLElement && active !== document.body ? active : undefined,
    });
    keyboard.current = true;
  }, [shown, trigger]);
  return (
    <span className="ms-4 mt-8 flex flex-none items-center self-center no-drag">
      <Button
        ref={trigger}
        variant="ghost"
        size="sm"
        aria-label={`${tabs.length} more tabs`}
        aria-haspopup="menu"
        aria-expanded={shown}
        hint={words.label}
        hintKeys={words.keys}
        hintShortcut={words.shortcut}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          // A press of the pointer opens it with nothing highlighted; `⏎` or Space, its first tab.
          keyboard.current = pressedByKey(event);
          setOpen(!shown);
        }}
      >
        <span className="lo-num">{tabs.length}</span> more
        <Icon name="chevron-down" size={12} />
      </Button>
      <ContextMenu
        open={shown && at !== undefined}
        onOpenChange={(next) => {
          if (!next) setOpen(false);
        }}
        label="More tabs"
        anchor={at?.anchor}
        sections={[
          tabs.map((item) => ({
            id: item.id,
            label: labelOf(item),
            picture: <RowMark tab={item} />,
            words: <RowWords tab={item} />,
          })),
        ]}
        finalFocus={at?.from}
        highlightFirst={at?.keyboard}
        onClosed={(chosen) => {
          if (chosen !== undefined) onSelect?.(chosen);
        }}
        container={container}
        long
      />
    </span>
  );
}

/** What a tab's row in the menu of tabs that don't fit has before its words: the tab's own mark. */
function RowMark({ tab: item }: { tab: Tab }) {
  return (
    <span className="flex size-16 items-center justify-center">
      {isRefreshing(item) || (item.kind === 'pull' && isLoading(item)) ? (
        <Spinner />
      ) : item.kind !== 'pull' ? (
        <Icon name={ICONS[item.kind]} size={12} />
      ) : (
        item.state && <StateBall of={item.state} />
      )}
    </span>
  );
}

/** A tab's row's words, as the tab has them with room for them all: its repository muted. */
function RowWords({ tab: item }: { tab: Tab }) {
  if (item.kind !== 'pull') return labelOf(item);
  return (
    <span className="block max-w-toast-w truncate">
      <span className="text-fg-muted group-data-highlighted:text-inherit">
        {item.repo} <span className="lo-num">#{item.number}</span>
      </span>
      {item.title === undefined ? '' : ` ${item.title}`}
    </span>
  );
}

/** A tab as words, for typing ahead in the menu of those that don't fit, and a cut one's tooltip. */
export function labelOf(item: Tab): string {
  switch (item.kind) {
    case 'pull':
      return `${item.repo} #${item.number} ${item.title ?? ''}`.trim();
    case 'recent':
      return 'Recent pull requests';
    case 'settings':
      return 'Settings';
    case 'queue':
      return `${item.repo} Merge queue · ${withoutBidi(item.branch)}`;
    case 'glossary':
      return `${item.repo} Glossary`;
    default:
      item satisfies never;
      throw new Error(`A tab of an unknown kind: ${JSON.stringify(item)}.`);
  }
}

/**
 * A tab in the strip. It says its place in the order of every tab open, `position` of `count`,
 * folded ones included.
 */
function TabItem({
  tab: item,
  selected,
  position,
  count,
  onSelect,
  onClose,
  words,
  drag,
}: {
  tab: Tab;
  selected: boolean;
  position: number;
  count: number;
  onSelect: TabBarProps['onSelect'];
  onClose: TabBarProps['onClose'];
  /** What the close buttons say, the same on every tab. */
  words: ReturnType<typeof wordsOf>;
  drag: TabDrag;
}) {
  const { id } = item;
  const busy = (item.kind === 'pull' && isLoading(item)) || isRefreshing(item);
  const closable = item.kind !== 'recent';
  const label = useRef<HTMLSpanElement>(null);
  const given = useGiveUp(label, LABEL_STEPS);
  return (
    <div
      role="tab"
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={count}
      aria-busy={busy ? true : undefined}
      tabIndex={selected ? 0 : -1}
      data-tab={id}
      onClick={() => {
        if (!drag.clickEndsDrag()) onSelect?.(id);
      }}
      {...drag.handlers}
      style={drag.style}
      className={['group', tab({ selected, dragged: drag.dragged }), drag.className]
        .filter(Boolean)
        .join(' ')}
    >
      <span ref={label} className={LABEL} data-tab-label>
        <TabLabel
          tab={item}
          selected={selected}
          fade={!closable ? 'never' : selected ? 'always' : 'hover'}
          whole={given === 0}
        />
      </span>
      {closable && (
        // Over the end of the tab, taking no room: the one on screen always shows it, another only
        // under the pointer, so a narrow tab keeps its name.
        <span
          className={`absolute inset-y-0 end-4 items-center ${selected ? 'flex' : 'hidden group-hover:flex'}`}
        >
          <Button
            variant="ghost"
            size="sm"
            icon
            aria-label={words.label}
            tabIndex={-1}
            hint={words.label}
            hintKeys={words.keys}
            hintShortcut={words.shortcut}
            onClick={(event: MouseEvent<HTMLButtonElement>) => {
              event.stopPropagation();
              onClose?.(id);
            }}
          >
            <Icon name="x" size={16} />
          </Button>
        </span>
      )}
    </div>
  );
}

/** Whether a pull request's tab is still opening: it has no title yet, and says it's loading. */
function isLoading(item: PullTab): boolean {
  return item.loading === true && item.title === undefined;
}

/** Whether a tab is being read again, as the reader asked. */
function isRefreshing(item: Tab): boolean {
  return (
    (item.kind === 'pull' || item.kind === 'queue' || item.kind === 'glossary') &&
    item.refreshing === true
  );
}

/**
 * What a tab says: a pull request's state, place, stack and title, or the name of one of Lo's own.
 * As a pull request's tab narrows, its title is cut short first, then its repository's name; then
 * its stack's count goes, its repository, and last its number, from sight, not from the tab's name,
 * so what's left says which pull request it is. One with no title yet always keeps its number. Its
 * mark, the state's ball or the spinner in its place, always comes first. The marks, the state's
 * ball and the stack's count, are named in a tooltip and to a screen reader, and what's cut short or
 * gone from a tab that isn't drawn `whole` is in its title's and its number's.
 */
function TabLabel({
  tab: item,
  selected,
  fade,
  whole,
}: {
  tab: Tab;
  selected: boolean;
  fade: Fade;
  whole: boolean;
}) {
  const title = `${tail({ fade })} truncate ${selected ? 'font-medium' : ''}`;
  switch (item.kind) {
    case 'pull': {
      const words = `${tail({ fade, least: 'words' })} truncate ${selected ? 'font-medium' : ''}`;
      return (
        <>
          {isLoading(item) ? (
            <span className="flex flex-none">
              <Spinner />
            </span>
          ) : isRefreshing(item) ? (
            // In its state's room, so the tab's words stay put.
            <span className="flex size-12 flex-none items-center justify-center">
              <Spinner />
            </span>
          ) : (
            item.state && (
              // The spinner's room, so the tab's words stay put as it finishes opening.
              <span className="flex size-12 flex-none items-center justify-center">
                <Tooltip label={STATE_NAMES[item.state]}>
                  <StateBall of={item.state} />
                </Tooltip>
              </span>
            )
          )}
          <span
            data-gives="repo"
            className="max-w-1/2 min-w-cut shrink truncate text-fg-muted"
          >{`${item.repo} `}</span>
          {/* At the narrowest, the close button covers all that's left of the title. */}
          <Tooltip label={whole ? null : labelOf(item)}>
            <span
              data-gives={item.title === undefined ? undefined : 'number'}
              className="lo-num flex-none text-fg-muted"
            >
              #{item.number}
            </span>
          </Tooltip>
          {item.stack !== undefined && <StackCount layers={item.stack} />}
          {isLoading(item) ? (
            <span className={`${tail({ fade })} flex items-center`}>
              <Skeleton className="w-48 min-w-0 shrink" />
            </span>
          ) : item.title === undefined ? (
            <span className={title} />
          ) : (
            <Tooltip label={labelOf(item)} cut={whole}>
              <span data-shrinks="repo" className={words}>
                {item.title}
              </span>
            </Tooltip>
          )}
        </>
      );
    }
    case 'recent':
      return (
        <>
          <Icon name={ICONS.recent} size={12} />
          <span className={title}>Recent pull requests</span>
        </>
      );
    case 'settings':
      return (
        <>
          <Icon name={ICONS.settings} size={12} />
          <span className={title}>Settings</span>
        </>
      );
    case 'queue':
      return (
        <>
          {isRefreshing(item) ? (
            <Spinner />
          ) : (
            <Icon name={ICONS.queue} size={12} className="text-queue" />
          )}
          <span className="max-w-1/2 min-w-16 shrink truncate text-fg-muted">{item.repo}</span>
          <span className={title}>Merge queue · {withoutBidi(item.branch)}</span>
        </>
      );
    case 'glossary':
      return (
        <>
          {isRefreshing(item) ? <Spinner /> : <Icon name={ICONS.glossary} size={12} />}
          <span className="max-w-1/2 min-w-16 shrink truncate text-fg-muted">{item.repo}</span>
          <span className={title}>Glossary</span>
        </>
      );
    default:
      item satisfies never;
      throw new Error(`A tab of an unknown kind: ${JSON.stringify(item)}.`);
  }
}

/** A pull request's state, as a ball, named as its pill in the header says it. */
function StateBall({
  of,
  ...props
}: { of: keyof typeof STATE_NAMES } & Omit<ComponentProps<'span'>, 'className'>) {
  return (
    <span {...props} role="img" aria-label={STATE_NAMES[of]} className={state({ state: of })} />
  );
}

/**
 * How many pull requests a tab's stack holds, as a mark: the count beside the stack's icon. It's
 * the first thing a narrow tab gives up for its title's sake.
 */
function StackCount({ layers }: { layers: number }) {
  const name = `Stack · ${layers === 1 ? '1 layer' : `${layers} layers`}`;
  return (
    <Tooltip label={name}>
      <span
        role="img"
        aria-label={name}
        data-gives="stack"
        className="inline-flex flex-none items-center gap-4 text-fg-muted text-micro"
      >
        <Icon name="layers" size={12} />
        <span className="lo-num">{layers}</span>
      </span>
    </Tooltip>
  );
}
