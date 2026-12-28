// @vitest-environment jsdom
// Writing in a thread asked for on its row in a list: no press is lost, nor a word typed after it.
// The box opens at once, or as the diff, another comparison or the file's lines come, with what was
// typed meanwhile in it; or Lo says why it won't, the reader stays where they are, and the words are
// a draft.

import { KEY_EVENT } from '@lo/ui/commands';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import type { AskedThere } from '../../diff/window/shared.ts';
import type { Box } from './boxes.ts';
import { writeFromRow } from './fromrow.ts';

type Never = { kind: 'compare' } | { kind: 'why'; why: string } | undefined;

const seen = vi.hoisted(() => ({
  /** How the diff shows the thread, or that it can't, and whether it has it on screen at once. */
  how: 'here',
  atOnce: true,
  /** What it was asked for, each time. */
  asked: [] as AskedThere[],
  /** Whether the thread's file's lines are on their way. */
  awaits: false,
  /** What's known of the thread never showing. */
  never: undefined as Never,
  refused: [] as string[],
  dropped: 0,
  listeners: {} as Record<string, ((view: string) => void) | undefined>,
}));

/** Notes `listener` as the one that hears of `what`. */
const hears = vi.hoisted(() => (what: string) => (listener: (view: string) => void) => {
  seen.listeners[what] = listener;
  return () => {
    seen.listeners[what] = undefined;
  };
});

vi.mock('../../../window/commands/notices.tsx', () => ({
  refuse: (why: string) => seen.refused.push(why),
}));
vi.mock('../../../window/commands/registry.ts', () => ({ focusMiddle: () => middle.focus() }));
vi.mock('../../diff/window/shared.ts', () => ({
  dropAsked: () => {
    seen.dropped += 1;
  },
  onDiffDrawn: hears('drawn'),
  onDiffLines: hears('lines'),
  onDiffState: (_view: string, listener: () => void) => hears('state')(listener),
  writingDiff: () => ({ awaits: () => seen.awaits }),
}));
vi.mock('../../revisions/window/shared.ts', () => ({ onRevisions: hears('revisions') }));
vi.mock('../../tab/window/shared.ts', () => ({ onFront: hears('front') }));
vi.mock('./threads.ts', () => ({
  held: { subscribe: hears('threads') },
  shownAt: () => ({ file: 'f0', side: 'new', line: 4 }),
}));
vi.mock('./panel.ts', () => ({
  neverShows: (_view: string, _id: string, drawn: boolean) =>
    seen.never?.kind === 'why' && !drawn && seen.never.why === 'Not here' ? undefined : seen.never,
  showThread: (_tab: unknown, _id: string, asked: AskedThere) => {
    seen.asked.push(asked);
    if (seen.how === 'why') seen.refused.push('Can’t show it');
    else if (seen.atOnce) asked.shown();
    return seen.how;
  },
}));

const TAB = { kind: 'pull', id: 'v0', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;

/** The threads panel's list, which has the row, the middle view, and the box's editor. */
const list = document.createElement('div');
const middle = document.createElement('div');
const editor = document.createElement('textarea');
for (const each of [list, middle]) each.tabIndex = -1;

/** What went into the box, and the drafts kept. */
const inserted: string[] = [];
const kept: string[] = [];

/** Opens the box, focused, as the diff does. */
function openBox(): Box {
  document.body.append(editor);
  editor.focus();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this of it is used.
  return { composer: { insert: (words: string) => inserted.push(words) } } as unknown as Box;
}

/** `r` on the row, whose box `open` opens. */
function press(open: () => Box | undefined | Promise<Box | undefined> = openBox): void {
  list.focus();
  writeFromRow(TAB, 'T1', { name: 'Reply', open, keep: (words) => kept.push(words) });
}

/** Types `words` where focus is. Hands back what that's called, as the field is. */
function types(words: string): string | null {
  const field = document.activeElement;
  field?.dispatchEvent(new Event(KEY_EVENT, { bubbles: true }));
  if (field instanceof HTMLTextAreaElement) field.value += words;
  return field?.getAttribute('aria-label') ?? null;
}

/** Lets what waits for this task, and the next, run. */
function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 5));
}

beforeEach(() => {
  Object.assign(seen, {
    how: 'here',
    atOnce: true,
    asked: [],
    awaits: false,
    never: undefined,
    refused: [],
    dropped: 0,
    listeners: {},
  });
  inserted.length = 0;
  kept.length = 0;
  document.body.replaceChildren(list, middle);
});

afterEach(() => document.body.replaceChildren());

/** Expects nothing left waiting, and the field gone. */
function expectDone(): void {
  expect(Object.values(seen.listeners).filter(Boolean)).toEqual([]);
  expect(document.querySelector('[aria-label="Reply"]')).toBeNull();
}

describe('a box asked for on a thread’s row', () => {
  test('opens at once where the diff has the thread on screen', async () => {
    press();
    expect(document.activeElement).toBe(editor);
    await settle();
    expect([inserted, kept, seen.refused]).toEqual([[], [], []]);
    expectDone();
  });

  test('opens as the diff shows the thread and its lines come, with what was typed meanwhile', async () => {
    seen.how = 'compare';
    seen.atOnce = false;
    seen.awaits = true;
    press();
    expect(types('Yes, ')).toBe('Reply');
    seen.asked[0]?.shown();
    await settle();
    expect(types('doubling')).toBe('Reply');
    seen.listeners['lines']?.('another');
    seen.awaits = false;
    await settle();
    expect(document.activeElement).not.toBe(editor);
    seen.listeners['lines']?.('v0');
    await settle();
    expect(document.activeElement).toBe(editor);
    expect(inserted).toEqual(['Yes, doubling']);
    expect(kept).toEqual([]);
    expectDone();
  });

  test('compares what has the thread, once the diff’s files say theirs doesn’t', async () => {
    seen.atOnce = false;
    press();
    types('Yes.');
    seen.never = { kind: 'compare' };
    seen.how = 'compare';
    seen.listeners['state']?.('v0');
    seen.never = undefined;
    expect(seen.asked).toHaveLength(2);
    seen.asked[1]?.shown();
    await settle();
    expect(inserted).toEqual(['Yes.']);
  });

  test.each<[string, Partial<typeof seen>, string, string]>([
    ['the thread can’t be shown', { how: 'why' }, 'nothing', 'Can’t show it'],
    ['it’s deleted', { never: { kind: 'why', why: 'Deleted' } }, 'threads', 'Deleted'],
    ['the diff fails', { never: { kind: 'why', why: 'Couldn’t read' } }, 'state', 'Couldn’t read'],
    ['it’s drawn without it', { never: { kind: 'why', why: 'Not here' } }, 'drawn', 'Not here'],
    [
      'its comparison fails',
      { how: 'compare', never: { kind: 'compare' } },
      'revisions',
      'This thread isn’t in this diff',
    ],
  ])('says why where %s, and keeps what was typed as a draft', async (_, now, event, why) => {
    const { never, how = 'here' } = now;
    Object.assign(seen, { how, atOnce: false });
    press();
    if (event !== 'nothing') types('Yes.');
    seen.never = never;
    seen.listeners[event]?.('v0');
    await settle();
    expect(seen.refused).toEqual([why]);
    expect(kept).toEqual(event === 'nothing' ? [] : ['Yes.']);
    expect(document.activeElement).toBe(list);
    expectDone();
  });

  test('is given up as the reader goes elsewhere, focus staying there', async () => {
    seen.atOnce = false;
    press();
    types('Yes.');
    // As `Esc` and the command palette move it.
    middle.focus();
    await settle();
    expect(document.activeElement).toBe(middle);
    press();
    window.dispatchEvent(new MouseEvent('pointerdown'));
    await settle();
    expect(document.activeElement).toBe(list);
    expect([kept, seen.refused, seen.dropped]).toEqual([['Yes.'], [], 2]);
    expectDone();
    // The diff that comes opens nothing.
    for (const { shown } of seen.asked) shown();
    await settle();
    expect(inserted).toEqual([]);
  });

  test('gives focus to the middle view where its list is out of sight by then', async () => {
    seen.atOnce = false;
    press();
    list.setAttribute('inert', '');
    onTestFinished(() => list.removeAttribute('inert'));
    seen.never = { kind: 'why', why: 'Couldn’t read' };
    seen.listeners['state']?.('v0');
    await settle();
    expect(document.activeElement).toBe(middle);
  });

  test('keeps what was typed where the box can’t open after all', async () => {
    seen.atOnce = false;
    press(() => undefined);
    types('Yes.');
    seen.asked[0]?.shown();
    await settle();
    expect(kept).toEqual(['Yes.']);
    expect(document.activeElement).toBe(list);
    expectDone();
  });
});
