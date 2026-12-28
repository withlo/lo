// @vitest-environment jsdom
// Where the reader is in a tab's diff, and in a file shown whole, as it's kept across restarts: files
// by their keys, since the tab's ids for them are made anew, and what won't read left out.

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Tab } from '../../tab/contract.ts';
import { showTabs } from '../../tab/window/store.ts';
import { FileIds } from './ids.ts';
import { places, writePlace } from './kept.ts';
import type * as Tabs from './tabs.ts';
import { opened, wholePlaces } from './whole.ts';

const made = vi.hoisted(() => ({ ids: new Map<string, unknown>() }));

vi.mock('./tabs.ts', async (original) => ({
  ...(await original<typeof Tabs>()),
  loaderOf: (tab: string) => ({ ids: made.ids.get(tab) }),
}));

/** Opens a pull request's tab `id`, whose files so far are `keys`, with what main kept of it. */
function openTab(id: string, keys: string[], kept: Record<string, unknown> = {}): void {
  const ids = new FileIds();
  for (const key of keys) ids.of(key);
  made.ids.set(id, ids);
  const tab: Tab = { id, kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212 };
  const place = Object.fromEntries(
    Object.entries(kept).map(([part, value]) => [part, JSON.stringify(value)]),
  );
  showTabs({ tabs: [tab], active: id, places: { [id]: place } });
}

afterEach(() => {
  showTabs({ tabs: [{ id: 'recent', kind: 'recent' }], active: 'recent' });
  made.ids.clear();
});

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
});
