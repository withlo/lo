import { Autocomplete } from '@base-ui/react/autocomplete';
import { Dialog } from '@base-ui/react/dialog';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { useTakeFocus } from './focus.ts';
import { Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { Key, type KeyAria } from './Key.tsx';
import { useHeld, useOnClose } from './motion.ts';
import { useReturnFocus } from './returnFocus.ts';
import { reveal } from './reveal.ts';

/** A run of a palette's items, under a label or none. */
export interface PaletteGroup<T> {
  readonly label?: string | undefined;
  readonly items: readonly T[];
}

export interface PaletteProps<T> {
  open: boolean;
  /**
   * Whether it doesn't show yet, for one whose first rows take a moment to know: it has focus and
   * takes what's typed all the same, and comes in once this is false. For 100 ms at most.
   */
  unseen?: boolean | undefined;
  onOpenChange: (open: boolean) => void;
  /** What the palette is, for screen readers: "Command palette". */
  label: string;
  /**
   * The key scope of its own its keys apply in, for one with keys no other palette has, inside
   * `palette`: a key kept out of palettes stays out of it. Without one, `palette`.
   */
  scope?: string | undefined;
  placeholder: string;
  query: string;
  /** The query changed, by the input's own `event`: a key, a paste, an undo. */
  onQueryChange: (query: string, event: Event) => void;
  /**
   * The items that match the query, in the order to show them. The highlight keeps its place among
   * them while the query stays, so items that come later go after those there.
   */
  groups: readonly PaletteGroup<T>[];
  itemId: (item: T) => string;
  /** An item's row: its label, a detail, and its marks or keys at the end. */
  renderItem: (item: T) => ReactNode;
  /**
   * What a screen reader hears of an item's key in place of its key caps, which its row marks
   * `decorative`: `keyAria` makes it.
   */
  itemKeys?: ((item: T) => KeyAria) | undefined;
  /**
   * Whether an item is checked, for a switch or a choice's option: `renderItem` draws the check,
   * and the row says it to a screen reader. `undefined` for an item that's neither.
   */
  itemChecked?: ((item: T) => boolean | undefined) | undefined;
  /** `⏎` on the highlighted item, or a click on one. */
  onRun: (item: T) => void;
  /** The highlighted item changed, as the arrows, the pointer or typing moved it. */
  onHighlight?: ((item: T | undefined) => void) | undefined;
  /** What the list says when nothing matches, as one of its rows: an `EmptyState` `row`. */
  empty: ReactNode;
  /** The icon before the input, in place of the prompt's (`terminal`). */
  icon?: IconName | undefined;
  /**
   * A message under the list, or under the input with none, so that it moves no item as it comes:
   * what's typed can't be used, and why. It's no live region of its own: the line in it that a
   * screen reader should hear says so itself, as a `Problem` does, so no region holds another.
   */
  message?: ReactNode;
  /** `⏎` with no row to act on, such as under a message: what the foot says `⏎` does. */
  onSubmit?: (() => void) | undefined;
  /** The row of hints at the bottom. */
  foot?: ReactNode;
  /** Where the dialog is put in the page: an element inside `.lo-app`. */
  container?: HTMLElement | null | undefined;
  /**
   * The palette has closed, and focus has gone back to where it was. This comes as it starts to
   * leave, not once it has faded, and it keeps what it showed while it fades, so a caller is free
   * to clear the query here.
   */
  onClosed?: (() => void) | undefined;
}

/**
 * A keyboard list over the window: the command palette, the file finder and the box that opens
 * a pull request. Typing narrows it, the arrows move through it, and `⏎` acts on the
 * highlighted row, which is always one: nothing hides behind a second step. It comes and goes with
 * the Pop move, from the top of the window.
 */
export function Palette<T>(props: PaletteProps<T>) {
  const { open, onOpenChange, onQueryChange, itemId, itemKeys, onRun, onHighlight, onSubmit } =
    props;
  const { itemChecked, container, onClosed } = props;
  // What it shows stays as it was while it leaves.
  const held = useHeld(open, props);
  const { label, scope, placeholder, query, groups, renderItem, empty, icon = 'terminal' } = held;
  const { message, foot } = held;
  const unseen = held.unseen === true ? '' : undefined;
  const [reached, setReached] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement | null>(null);
  const returnFocus = useReturnFocus(open);
  useOnClose(open, () => {
    returnFocus(popup.current);
    onClosed?.();
  });
  // The input has focus as the palette mounts, not a frame on, so the keys typed after the one
  // that opened it are the palette's.
  const takeFocus = useTakeFocus(input);
  const mounted = useCallback(
    (element: HTMLDivElement | null) => {
      popup.current = element;
      takeFocus(element);
    },
    [takeFocus],
  );
  const rows = groups.some((group) => group.items.length > 0);
  // A line parts the input from what's under it, but for the foot, which has its own.
  const under = rows || message !== undefined || (empty !== null && empty !== undefined);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <Dialog.Portal container={container}>
        <Dialog.Backdrop
          data-lo-scrim=""
          data-unseen={unseen}
          className="move-scrim fixed inset-0 z-dialog bg-scrim move-scrim-fast"
        />
        <Dialog.Viewport
          data-lo-scope={scope === undefined ? undefined : 'palette'}
          className="fixed inset-0 z-dialog flex items-start justify-center px-16 pt-64 pb-16"
        >
          <Dialog.Popup
            ref={mounted}
            initialFocus={input}
            finalFocus={false}
            // Leaving, it takes no focus: a caller that focuses something in it as it closes, a
            // frame or two on, would leave focus on nothing once it's gone.
            inert={!open}
            aria-label={label}
            data-lo-scope={scope ?? 'palette'}
            data-lo-over=""
            data-unseen={unseen}
            className="move-pop flex max-h-full w-palette-w max-w-full flex-col overflow-hidden rounded-lg bg-bg-overlay text-fg shadow-dialog move-pop-down"
          >
            <Autocomplete.Root
              inline
              open
              virtualized
              mode="none"
              autoHighlight="always"
              items={groups}
              value={query}
              onValueChange={(value, { event }) => onQueryChange(value, event)}
              onItemHighlighted={(item: T | undefined, { index }) => {
                // Twelve rows at a time, so most moves draw none again.
                setReached(index - (index % 12));
                onHighlight?.(item);
              }}
            >
              <div
                className={`flex h-palette-input-h flex-none items-center gap-12 ps-16 pe-12 ${under ? 'border-b border-border-subtle' : ''}`}
              >
                <Icon name={icon} size={16} className="text-fg-muted" />
                <Autocomplete.Input
                  ref={input}
                  placeholder={placeholder}
                  aria-label={label}
                  spellCheck={false}
                  onKeyDown={(event) => {
                    // With no row to act on, `⏎` does what the palette offers instead, if anything.
                    if (event.key !== 'Enter' || rows || event.nativeEvent.isComposing) return;
                    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                    event.preventDefault();
                    onSubmit?.();
                  }}
                  className="h-full min-w-0 flex-1 border-0 bg-transparent text-fg outline-none read-body placeholder:text-fg-subtle focus-visible:shadow-none"
                />
              </div>
              <Results
                label={label}
                query={query}
                groups={groups}
                itemId={itemId}
                renderItem={renderItem}
                itemKeys={itemKeys}
                itemChecked={itemChecked}
                onRun={onRun}
                reached={reached}
              />
              {/* One of the list's rows, at its height and inset, while the list has none. */}
              <Autocomplete.Empty className="px-6 not-empty:py-6 empty:p-0">
                {empty !== null && empty !== undefined && (
                  <div className="flex min-h-palette-item-h items-center px-12 py-6 text-fg-muted text-ui">
                    {empty}
                  </div>
                )}
              </Autocomplete.Empty>
            </Autocomplete.Root>
            {message !== undefined && (
              <div
                className={`flex flex-none gap-12 px-16 py-12 text-ui ${rows ? 'border-t border-border-subtle' : ''}`}
              >
                {message}
              </div>
            )}
            {foot !== undefined && (
              <div className="flex flex-none flex-wrap items-center gap-16 border-t border-border-subtle bg-bg-chrome px-16 py-8 text-fg-muted text-small">
                {foot}
              </div>
            )}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** How many rows are drawn past the one reached, or scrolled to: about twice what shows. */
const AHEAD = 24;

/**
 * A palette's rows, drawn as far as anyone has gone down them: a letter typed makes them all anew, and
 * a dozen of a hundred show. Room is held for the rest, so the scrollbar says how many there are.
 */
function Results<T>({
  label,
  query,
  groups,
  itemId,
  renderItem,
  itemKeys,
  itemChecked,
  onRun,
  reached,
}: Pick<
  PaletteProps<T>,
  'label' | 'query' | 'groups' | 'itemId' | 'renderItem' | 'itemKeys' | 'itemChecked' | 'onRun'
> & {
  /** About where the highlighted row is among them all, counted from 0. */
  reached: number;
}) {
  const list = useRef<HTMLDivElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  // The last row scrolled to, of those `query` found.
  const [scrolled, setScrolled] = useState({ query, to: 0 });
  const total = groups.reduce((count, { items }) => count + items.length, 0);
  const last = Math.max(reached, scrolled.query === query ? scrolled.to : 0);
  const drawn = Math.min(total, last + AHEAD);
  // What matches best comes first.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query]);
  // The list goes to the row the arrows reach by itself, but for one drawn only as they do, as the
  // last is from the first.
  const drew = useRef(drawn);
  useLayoutEffect(() => {
    const row = list.current?.querySelector('[data-highlighted]');
    if (row && Number(row.getAttribute('aria-posinset')) > drew.current) reveal(row);
    drew.current = drawn;
  }, [drawn]);
  const drawnGroups: ReactNode[] = [];
  let before = 0;
  for (const group of groups) {
    if (before >= drawn) break;
    const first = before;
    before += group.items.length;
    drawnGroups.push(
      <Autocomplete.Group key={groupKey(groups, group)} className="flex flex-col">
        {group.label !== undefined && (
          <Autocomplete.GroupLabel className="px-12 pt-12 pb-4 label-caps text-fg-muted text-label">
            {group.label}
          </Autocomplete.GroupLabel>
        )}
        {group.items.slice(0, drawn - first).map((item, index) => (
          <Autocomplete.Item
            key={itemId(item)}
            value={item}
            index={first + index}
            aria-posinset={first + index + 1}
            aria-setsize={total}
            {...itemKeys?.(item)}
            aria-checked={itemChecked?.(item)}
            onClick={() => onRun(item)}
            className="flex min-h-palette-item-h cursor-default items-center gap-12 rounded-sm px-12 py-6 text-fg text-ui data-highlighted:bg-current-strong"
          >
            {renderItem(item)}
          </Autocomplete.Item>
        ))}
      </Autocomplete.Group>,
    );
  }
  return (
    <Autocomplete.List
      ref={list}
      aria-label={`${label} results`}
      onScroll={() => {
        if (!list.current || !rest.current) return;
        const undrawn = rest.current.getBoundingClientRect();
        const row = undrawn.height / (total - drawn);
        const past = (list.current.getBoundingClientRect().bottom - undrawn.top) / row;
        if (past > -AHEAD / 2) setScrolled({ query, to: drawn + Math.ceil(past) });
      }}
      // With no rows it takes no room, so what's above it is the last thing in the box.
      className={`max-h-palette-list-h min-h-0 overflow-auto ${total > 0 ? 'p-6' : ''}`}
    >
      {drawnGroups}
      {drawn < total && (
        <div
          ref={rest}
          aria-hidden="true"
          style={{ height: `calc(${total - drawn} * var(--lo-palette-item-h))` }}
        />
      )}
    </Autocomplete.List>
  );
}

/** What tells `group` from the others: its label, and how many before it have the same. */
function groupKey<T>(groups: readonly PaletteGroup<T>[], group: PaletteGroup<T>): string {
  const same = groups.filter(({ label }) => label === group.label);
  return `${same.indexOf(group)} ${group.label ?? ''}`;
}

/**
 * A hint in a palette's foot: what a key does, then the key. With `onClick`, it's the key's control
 * too, a button a click runs, which leaves focus in the palette's input.
 */
export function PaletteHint({
  keys,
  children,
  onClick,
}: {
  keys: readonly string[];
  children: ReactNode;
  onClick?: (() => void) | undefined;
}) {
  if (onClick === undefined) {
    return (
      <span className="inline-flex items-center gap-6 whitespace-nowrap">
        {children}
        <Key keys={keys} quiet />
      </span>
    );
  }
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="inline-flex items-center gap-6 rounded-sm whitespace-nowrap text-fg-muted hover:text-fg focus-visible:shadow-ring"
    >
      {children}
      <Key keys={keys} quiet decorative />
    </button>
  );
}
