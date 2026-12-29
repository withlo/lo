// @vitest-environment jsdom
// Where the reader is in a tab's diff, and in a file shown whole, as it's kept across restarts: files
// by their keys, since the tab's ids for them are made anew, and what won't read left out.

import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as TabShared from '../../tab/window/shared.ts';
import type { Saved } from '../../tab/window/shared.ts';
import { carried, nearby } from './carried.ts';
import { FileIds } from './ids.ts';
import { places, writePlace } from './kept.ts';
import type * as Tabs from './tabs.ts';
import { opened, wholeNow, wholePlace, wholePlaces } from './whole.ts';

const made = vi.hoisted(() => ({
  ids: new Map<string, unknown>(),
  kept: new Map<string, Record<string, unknown>>(),
}));

// A tab's state starts as main kept it.
vi.mock('../../tab/window/shared.ts', async (original) => {
  const shared = await original<typeof TabShared>();
  return {
    ...shared,
    tabState: <T, K>(initial: () => T, saved?: Saved<T, K>) => ({
      ...shared.tabState(initial, saved),
      get: (tab: string) => {
        const kept = saved?.schema.safeParse(made.kept.get(tab)?.[saved.part]);
        return (kept?.success ? saved?.read(kept.data, tab) : undefined) ?? initial();
      },
    }),
  };
});

vi.mock('./tabs.ts', async (original) => ({
  ...(await original<typeof Tabs>()),
  loaderOf: (tab: string) => ({ ids: made.ids.get(tab) }),
}));

/** Opens a pull request's tab `id`, whose files so far are `keys`, with what main kept of it. */
function openTab(id: string, keys: string[], kept: Record<string, unknown> = {}): void {
  const ids = new FileIds();
  for (const key of keys) ids.of(key);
  made.ids.set(id, ids);
  made.kept.set(id, kept);
}

afterEach(() => {
  made.ids.clear();
  made.kept.clear();
});

/** New line `number` of a tab's first file. */
function line(number: number) {
  return { kind: 'line', at: { file: 'd0', side: 'new', line: number } } as const;
}

describe('where the reader is in the diff', () => {
  const kept = {
    compares: 'head:abc::',
    cursor: { file: 'src/b.ts', side: 'new', line: 12 },
    cursorAt: -40,
    top: { file: 'src/a.ts', side: 'old' },
    offset: 6,
  };

  it('is back at its files, whatever ids they have now', () => {
    openTab('t1', ['src/a.ts', 'src/b.ts'], { diff: kept });
    const cursor = { kind: 'line', at: { file: 'd1', side: 'new', line: 12 } } as const;
    const at = {
      compares: 'head:abc::',
      place: {
        cursor,
        viewport: { at: { kind: 'header', file: 'd0', side: 'old' }, offset: 6 },
        cursorAt: { at: cursor, offset: -40 },
      },
    } as const;
    expect(places.get('t1')).toEqual(at);
    // As it was kept: from a span of lines, at the end the cursor's on.
    const span = { kind: 'line', at: { file: 'd1', side: 'new', from: 9, to: 12 } } as const;
    expect(writePlace({ ...at, place: { ...at.place, cursor: span } }, 't1')).toEqual(kept);
    // Before the tab has heard of any file, they're the first it names.
    openTab('t2', [], { diff: kept });
    expect(places.get('t2')?.place.cursor).toMatchObject({ at: { file: 'd0', line: 12 } });
  });

  it('is found again on the lines a push since has moved, with none of the code kept', () => {
    openTab('t1', ['src/a.ts']);
    const lines = ['import a;', 'one();', 'two();', 'three();', 'four();'];
    const place = {
      cursor: line(4),
      viewport: { at: line(2), offset: 6 },
      cursorAt: { at: line(4), offset: -40 },
      near: {
        cursor: { spot: line(4), lines: nearby(lines, 4) },
        top: nearby(lines, 2),
      },
    };
    const written = JSON.stringify(writePlace({ compares: 'head:abc::', place }, 't1'));
    for (const each of lines) expect(written).not.toContain(each);
    openTab('t2', [], { diff: JSON.parse(written) });
    const back = places.get('t2')!.place;
    expect(carried(back, () => ['new();', 'more();', ...lines])).toEqual({
      cursor: line(6),
      viewport: { at: line(4), offset: 6 },
      cursorAt: { at: line(6), offset: -40 },
    });
  });

  it('is none where what was kept won’t read', () => {
    openTab('t1', [], { diff: { ...kept, cursor: { file: 'src/b.ts', side: 'both', line: 12 } } });
    expect(places.get('t1')).toBeUndefined();
    openTab('t2', [], { diff: { ...kept, cursor: { ...kept.cursor, line: 0 } } });
    expect(places.get('t2')).toBeUndefined();
  });
});

describe('a file shown whole', () => {
  it('is back with where the reader was in it, asking nothing of its view', () => {
    openTab('t1', ['src/a.ts', 'src/b.ts'], {
      whole: { key: 'src/b.ts', path: { text: 'src/b.ts' }, version: 'new' },
      wholeLine: { key: 'src/b.ts', version: 'new', cursor: 30, top: { line: 21, offset: 4.5 } },
    });
    expect(opened.get('t1')).toEqual({
      id: 'd1',
      key: 'src/b.ts',
      path: { text: 'src/b.ts' },
      version: 'new',
      ask: { at: undefined, focus: false, count: 0 },
    });
    expect(wholePlaces.get('t1')).toEqual({
      key: 'src/b.ts',
      version: 'new',
      cursor: 30,
      top: { line: 21, offset: 4.5 },
    });
  });

  it('is on the same lines in the file a push since has changed', () => {
    const lines = ['import a;', 'one();', 'two();', 'three();', 'four();'];
    const file = { key: 'src/a.ts', version: 'new' } as const;
    const at = { cursor: 4, top: { line: 2, offset: 4.5 } };
    const place = wholePlace(file, lines, at);
    openTab('t1', [], { wholeLine: JSON.parse(JSON.stringify(place)) });
    const back = wholePlaces.get('t1')!;
    expect(wholeNow(back, lines)).toEqual(at);
    expect(wholeNow(back, ['new();', ...lines])).toEqual({
      cursor: 5,
      top: { line: 3, offset: 4.5 },
    });
    // Kept by a Lo that knew its number alone.
    const { near: _near, ...number } = place;
    expect(wholeNow(number, ['new();', ...lines])).toEqual(at);
  });
});
