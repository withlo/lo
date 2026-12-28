// @vitest-environment jsdom
// The find bar over a middle view, with a stand-in for what finds text in it: where focus goes as it
// opens and closes, what it searches for, and that it stays with the tab.

import type { Found, ViewFinder } from '@lo/ui';
import { holdRegistry, NO_TARGET, type Entry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import {
  createRegistry,
  escapeToMiddle,
  registry,
  setMiddle,
} from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import { type PullTab, setViewsShown } from '../../tab/window/shared.ts';
import { bars } from './bar.ts';
import { FindIn } from './FindIn.tsx';
import feature from './index.ts';
import { useSearching } from './shared.ts';

const VIEW = 'timeline';
const TAB: PullTab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 };
/** Where the reader is in the view. */
const READING: Entry = { view: 'timeline', at: { kind: 'row', row: 'IC_1' } };

const shows = vi.hoisted(() => ({
  tab: undefined as unknown,
  view: undefined as string | undefined,
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => shows.tab,
  middleShown: () => shows.view,
}));

installBridge({});

/** Stands in for what finds text in a view: it has three matches of anything, and `more` collapsed. */
function finderOf(more = 0) {
  const listeners = new Set<() => void>();
  let went = false;
  let found: Found | undefined;
  const say = (next: Partial<Found> | undefined) => {
    const none: Found = { count: 0, at: 0, more: 0, looking: false, missed: [] };
    found = next && { ...none, ...found, ...next };
    for (const listener of listeners) listener();
  };
  return {
    get found() {
      return found;
    },
    get went() {
      return went;
    },
    say,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    find: vi.fn<ViewFinder['find']>((text, options) => {
      went ||= text !== '' && options?.stay !== true;
      say(text === '' ? undefined : { count: 3, at: options?.stay === true ? 0 : 1, more });
    }),
    step: vi.fn<ViewFinder['step']>((by) => {
      went = true;
      say({ at: (found?.at ?? 0) + by });
    }),
    showMore: vi.fn<ViewFinder['showMore']>(() => say({ count: 3 + more, more: 0 })),
    stay: vi.fn<ViewFinder['stay']>(),
    end: vi.fn<ViewFinder['end']>(() => {
      went = false;
      say(undefined);
    }),
  };
}

/** One that's still searching once it's asked to find something, as in a large diff. */
function slowFinder() {
  const finder = finderOf();
  finder.find.mockImplementation(() => finder.say({ looking: true }));
  return finder;
}

/** Does what the command `id` does, or says why it can't. */
function run(id: 'open' | 'next' | 'previous' | 'more' | 'close'): true | string {
  const { handler } = feature.commands.find((each) => each.id === `find.${id}`)!;
  if (!handler) throw new Error(`Nothing runs find.${id}.`);
  const enabled = handler.enabled?.(NO_TARGET) ?? true;
  if (enabled === true) act(() => void handler.run(NO_TARGET));
  return enabled;
}

/** A view of `TAB`, with text to select and the find bar over it, whose text `finder` finds. */
function draw(finder?: ViewFinder) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const redraw = (props: { shown: boolean; finder: ViewFinder | undefined }) => {
    act(() =>
      root.render(
        <div data-lo-middle-view={VIEW}>
          <p tabIndex={0}>Retries twice, then gives up.</p>
          <textarea />
          <FindIn
            {...props}
            tab={TAB.id}
            view={VIEW}
            focus={() => host.querySelector('p')!.focus()}
          />
        </div>,
      ),
    );
  };
  redraw({ shown: true, finder });
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const text = host.querySelector('p')!;
  onTestFinished(
    setMiddle({ focus: () => text.focus(), holds: (each) => each === text, here: () => READING }),
  );
  return {
    text,
    box: host.querySelector('textarea')!,
    redraw,
    field: () => host.querySelector('input'),
    bar: () => host.textContent,
    /** What it says of the matches. */
    says: () => host.querySelector('[role="status"]')?.textContent,
  };
}

/** A press of `key` with focus on `element`. */
function press(element: Element, key: string): void {
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

/** The reader types `text` in the bar. */
function typeIn(field: HTMLInputElement, text: string): void {
  act(() => {
    // React hears of a value set through the element's own setter.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

beforeEach(() => {
  onTestFinished(holdRegistry(createRegistry(feature.commands, 'mac')));
  shows.tab = TAB;
  shows.view = VIEW;
});

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  bars.update(TAB.id, () => ({ over: undefined, text: '', asked: 0 }));
});

test('it opens with focus in its field, steps, and gives the view focus back as it closes, its text kept', () => {
  const finder = finderOf();
  const { text, field, bar } = draw(finder);
  expect(field()).toBeNull();
  text.focus();
  expect(run('open')).toBe(true);
  expect(document.activeElement).toBe(field());
  typeIn(field()!, 'retries');
  expect(finder.find).toHaveBeenLastCalledWith('retries');
  expect(bar()).toContain('1 of 3');
  run('next');
  expect(finder.step).toHaveBeenLastCalledWith(1);
  expect(bar()).toContain('2 of 3');
  expect(document.activeElement).toBe(field());

  run('close');
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(text);
  expect(finder.end).toHaveBeenCalled();
  // Asked for again, it starts from what was searched for last, all of it selected.
  run('open');
  expect(field()!.value).toBe('retries');
  expect([field()!.selectionStart, field()!.selectionEnd]).toEqual([0, 7]);
  expect(finder.find).toHaveBeenLastCalledWith('retries', { stay: true });
});

test('it starts on what’s selected in the view, within a line', () => {
  const { text, field } = draw(finderOf());
  const select = (from: number, to: number) => {
    const words = text.firstChild!;
    document.getSelection()!.setBaseAndExtent(words, from, words, to);
  };
  select(8, 13);
  run('open');
  expect(field()!.value).toBe('twice');
  run('close');
  // Text to copy, not to look for.
  text.firstChild!.textContent = 'Retries twice. '.repeat(20);
  select(0, 250);
  run('open');
  expect(field()!.value).toBe('twice');
});

test('closed without going to a match, it gives focus back to what had it, and after one to the view', () => {
  const finder = finderOf();
  const { text, box, field, redraw } = draw(finder);
  box.focus();
  run('open');
  run('close');
  expect(document.activeElement).toBe(box);
  // Come back to from the view, that's where focus was before it.
  run('open');
  text.focus();
  field()!.focus();
  run('close');
  expect(document.activeElement).toBe(text);
  box.focus();
  run('open');
  typeIn(field()!, 'retries');
  run('close');
  expect(document.activeElement).toBe(text);
  // What's gone by then takes none.
  box.focus();
  run('open');
  box.disabled = true;
  run('close');
  expect(document.activeElement).toBe(text);
  redraw({ shown: true, finder });
});

test('a match still to come takes the reader there, unless they do something in the view first', () => {
  const finder = finderOf();
  const { text, field, bar } = draw(finder);
  run('open');
  typeIn(field()!, 'retries');
  act(() => finder.say({ count: 0, at: 0, missed: [{ what: 'reading', count: 1 }] }));
  expect(bar()).toContain('No matches so far');
  // It may come as they step.
  expect(run('next')).toBe(true);
  press(field()!, 'a');
  press(text, 'Shift');
  expect(finder.stay).not.toHaveBeenCalled();
  press(text, 'j');
  expect(finder.stay).toHaveBeenCalledOnce();
  text.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  expect(finder.stay).toHaveBeenCalledTimes(2);
  run('close');
  press(text, 'j');
  expect(finder.stay).toHaveBeenCalledTimes(2);
});

test('Esc in the view closes it too, and focus stays where it is', () => {
  const { text, field } = draw(finderOf());
  run('open');
  text.focus();
  act(() => escapeToMiddle());
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(text);
});

test('n in the code brings it back on the last search, with focus left in the code, or opens it to be typed in', () => {
  const finder = finderOf();
  const { text, field } = draw(finder);
  text.focus();
  run('previous');
  expect(document.activeElement).toBe(field());
  typeIn(field()!, 'retries');
  run('close');
  finder.step.mockClear();
  run('next');
  expect(field()!.value).toBe('retries');
  expect(finder.step.mock.calls).toEqual([[1]]);
  expect(document.activeElement).toBe(text);
});

test('where the reader was goes in the tab’s history once a search, for Back', () => {
  const { field } = draw(finderOf());
  run('open');
  typeIn(field()!, 'retries');
  run('next');
  run('open');
  run('next');
  expect(registry().history.entries()).toEqual([READING]);
});

test('matches the view has collapsed are offered, and shown', () => {
  const finder = finderOf(5);
  const { field, bar } = draw(finder);
  run('open');
  expect(run('more')).toBe('');
  typeIn(field()!, 'retries');
  expect(bar()).toContain('5 more collapsed');
  expect(run('more')).toBe(true);
  expect(finder.showMore).toHaveBeenCalledOnce();
  expect(bar()).not.toContain('collapsed');
});

test('it comes back with its view, on what’s in it by then, and takes no focus', () => {
  const finder = finderOf();
  const { text, redraw, field, bar } = draw(finder);
  run('open');
  typeIn(field()!, 'retries');
  text.focus();
  redraw({ shown: false, finder });
  expect(field()).toBeNull();
  expect(finder.end).toHaveBeenCalled();
  const next = finderOf();
  redraw({ shown: true, finder: next });
  expect(field()!.value).toBe('retries');
  expect(next.find.mock.calls).toEqual([['retries', { stay: true }]]);
  expect(bar()).toContain('3 matches');
  expect(document.activeElement).toBe(text);
});

test('one that comes back, or is drawn anew, and is still being searched has nothing said of it', () => {
  const finder = finderOf();
  const { redraw, field, says } = draw(finder);
  run('open');
  typeIn(field()!, 'retries');
  redraw({ shown: false, finder });
  const back = slowFinder();
  redraw({ shown: true, finder: back });
  expect([says(), run('next'), run('more')]).toEqual(['', true, true]);
  act(() => back.say({ count: 3, at: 0, looking: false }));
  expect(says()).toBe('3 matches');
  redraw({ shown: true, finder: slowFinder() });
  expect(says()).toBe('');
});

test('a view is searched while it’s on screen with the bar over it', () => {
  const seen: boolean[] = [];
  const Searched = () => {
    seen.push(useSearching(TAB.id, VIEW));
    return null;
  };
  const root = createRoot(document.createElement('div'));
  onTestFinished(() => act(() => root.unmount()));
  const last = (change: () => void) => {
    act(change);
    return seen.at(-1);
  };
  setViewsShown(TAB.id, [VIEW]);
  expect(last(() => root.render(<Searched />))).toBe(false);
  expect(last(() => bars.update(TAB.id, (bar) => ({ ...bar, over: VIEW })))).toBe(true);
  expect(last(() => setViewsShown(TAB.id, ['diff']))).toBe(false);
  expect(last(() => setViewsShown(TAB.id, [VIEW, 'diff']))).toBe(true);
});

test('⌘F says why it can’t search: a view with nothing to, or no pull request', () => {
  const { redraw } = draw();
  expect(run('open')).toBe('Nothing to search here');
  redraw({ shown: true, finder: finderOf() });
  expect(run('open')).toBe(true);
  shows.tab = { kind: 'glossary', id: 'glossary' };
  expect(run('open')).toBe('Open a pull request first');
});
