// Finding text: where a search starts from, how it steps round the ends, how much of a view it reads
// and when, and what it says it found.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  Finder,
  type FindPlace,
  type FindSource,
  fold,
  type Found,
  type Part,
  Sought,
} from './find.ts';

/**
 * A finder of a view with `texts`, a part each, for a reader at `here`: in one, `|` starts what's
 * collapsed, and one that's undefined is still on its way.
 */
function open(texts: readonly (string | undefined)[], here: FindPlace = { part: 0, at: 0 }) {
  const read = new Set<string>();
  const partOf = (text: string | undefined): Part | undefined => {
    if (text === undefined) return undefined;
    const from = text.indexOf('|');
    const folded = fold(text.replace('|', ''));
    return {
      get text() {
        read.add(text);
        return folded;
      },
      collapsed: from === -1 ? [] : [{ from, to: Infinity }],
    };
  };
  const view = { here, parts: texts.map(partOf) };
  const draw = vi.fn<FindSource['draw']>();
  const finder = new Finder({
    parts: () => view.parts.length,
    part: (part) => view.parts[part],
    missed() {
      const count = view.parts.filter((part) => part === undefined).length;
      return count === 0 ? [] : [{ what: 'reading', count }];
    },
    here: () => view.here,
    draw,
    go: (place) => {
      view.here = place;
    },
    open: (starts) => {
      for (const part of starts.keys()) {
        view.parts[part] = { text: view.parts[part]!.text, collapsed: [] };
      }
    },
  });
  return {
    finder,
    view,
    draw,
    /** The texts read since this was last asked. */
    read: () => {
      const each = [...read];
      read.clear();
      return each;
    },
    /** The view shows `text` in part `part` now, or in one more before it. */
    show: (part: number, text: string, how: 'instead' | 'before' = 'instead') => {
      view.parts.splice(part, how === 'instead' ? 1 : 0, partOf(text));
      finder.changed();
    },
  };
}

/** The same with one part, and where in it the reader is. */
function openOne(text: string, at = 0) {
  const opened = open([text], { part: 0, at });
  return { ...opened, at: () => opened.view.here.at };
}

const found = (count: number, at: number, more = 0, rest: Partial<Found> = {}): Found => ({
  count,
  at,
  more,
  looking: false,
  missed: [],
  ...rest,
});

const READING = { missed: [{ what: 'reading', count: 1 }] } as const;

/** The last two letters of each of `texts`. */
function ends(texts: readonly string[]): string[] {
  return texts.map((text) => text.slice(-2));
}

describe('a search', () => {
  it('goes to the first match at or after the reader as they type, whatever its case', () => {
    const { finder, at } = openOne('Lease a lease, or release a Lea', 8);
    expect(finder.went).toBe(false);
    finder.find('L');
    expect([at(), finder.found, finder.went]).toEqual([8, found(4, 2), true]);
    finder.find('le');
    expect([at(), finder.found]).toEqual([8, found(4, 2)]);
    // Each letter searches from where they were, not from the match before it.
    finder.find('rel');
    expect(at()).toBe(18);
    finder.find('le');
    expect(at()).toBe(8);
  });

  it('starts again from where the reader went since', () => {
    const { finder, view, at } = openOne('one two one two one');
    finder.find('two');
    expect(at()).toBe(4);
    view.here = { part: 0, at: 8 };
    finder.find('one');
    expect(at()).toBe(8);
  });

  it('goes round the end, and says where the reader is among the matches', () => {
    const { finder, view, at } = openOne('a-a-a', 3);
    finder.find('a');
    expect([at(), finder.found.at]).toEqual([4, 3]);
    finder.step(1);
    expect([at(), finder.found.at]).toEqual([0, 1]);
    finder.step(-1);
    expect([at(), finder.found.at]).toEqual([4, 3]);
    // From where they've gone, not from the match.
    view.here = { part: 0, at: 1 };
    finder.step(1);
    expect(at()).toBe(2);
  });

  it('goes from part to part, past those with none', () => {
    const { finder, view } = open(['a-', '--', '-a']);
    finder.find('a', { stay: true });
    finder.step(1);
    expect([view.here, finder.found]).toEqual([{ part: 2, at: 1 }, found(2, 2)]);
    finder.step(1);
    expect(view.here).toEqual({ part: 0, at: 0 });
    finder.step(-1);
    expect(view.here).toEqual({ part: 2, at: 1 });
  });

  it('marks its matches and moves nothing while the reader stays', () => {
    const { finder, view, at, draw } = openOne('a-a-a', 1);
    finder.find('a', { stay: true });
    expect([at(), finder.found, finder.went]).toEqual([1, found(3, 0), false]);
    const marks = draw.mock.lastCall?.[0];
    expect([marks?.sought.text, marks?.starts(0), marks?.current]).toEqual([
      'a',
      [0, 2, 4],
      undefined,
    ]);
    view.here = { part: 0, at: 2 };
    finder.find('a', { stay: true });
    expect([at(), finder.found]).toEqual([2, found(3, 2)]);
  });

  it('counts what’s collapsed apart, and shows it when asked, or with nowhere else to step', () => {
    const { finder, at } = openOne('a-|a-a');
    finder.find('a');
    expect(finder.found).toEqual(found(1, 1, 2));
    finder.showMore();
    expect([at(), finder.found]).toEqual([0, found(3, 1)]);

    const none = openOne('--|a');
    none.finder.find('a');
    expect([none.at(), none.finder.found]).toEqual([0, found(0, 0, 1)]);
    none.finder.step(1);
    expect([none.at(), none.finder.found]).toEqual([2, found(1, 1)]);
  });

  it('counts and reaches every match, however many there are above the reader', () => {
    const { finder, at } = openOne('e'.repeat(30_000), 25_000);
    finder.find('e');
    expect([at(), finder.found]).toEqual([25_000, found(30_000, 25_001)]);
    finder.step(1);
    expect(at()).toBe(25_001);
  });

  it('ends with nothing highlighted, the reader where it took them', () => {
    const { finder, at, draw } = openOne('a-a');
    finder.find('a');
    finder.step(1);
    finder.end();
    expect([at(), finder.found, finder.went]).toEqual([2, found(0, 0), false]);
    expect(draw).toHaveBeenLastCalledWith(undefined);
  });
});

describe('a view that changes', () => {
  it('has the part that changed searched again alone, the reader staying where they are', () => {
    const { finder, view, read, show } = open(['a-a', '--']);
    const said = vi.fn<() => void>();
    show(1, '-b');
    expect([finder.found, read()]).toEqual([found(0, 0), []]);
    finder.find('a');
    expect(read()).toEqual(['a-a', '-b']);
    finder.subscribe(said);
    show(1, '-a');
    expect([view.here, finder.found]).toEqual([{ part: 0, at: 0 }, found(3, 1)]);
    expect([read(), said.mock.calls.length]).toEqual([['-a'], 1]);
    show(1, '-a');
    expect(said).toHaveBeenCalledOnce();
  });

  it('says which match the reader is still at as more come above them', () => {
    const { finder, view, read, show } = open(['a-a', 'a']);
    finder.find('a');
    read();
    view.here = { part: 1, at: 0 };
    show(0, 'aa', 'before');
    expect([view.here, finder.found, read()]).toEqual([{ part: 1, at: 0 }, found(5, 3), ['aa']]);
  });

  it('takes the reader to the first match as it comes, where there was none', () => {
    const { finder, view, show } = open(['--', undefined]);
    finder.find('a');
    expect([view.here, finder.found]).toEqual([{ part: 0, at: 0 }, found(0, 0, 0, READING)]);
    show(1, '-a');
    expect([view.here, finder.found]).toEqual([{ part: 1, at: 1 }, found(1, 1)]);
  });

  it('leaves the reader where they are once they’ve done something else, until they step', () => {
    const { finder, view, show } = open(['--', undefined, undefined]);
    finder.find('a');
    finder.stay();
    show(1, '-a');
    expect([view.here, finder.found]).toEqual([{ part: 0, at: 0 }, found(1, 0, 0, READING)]);

    const stepped = open(['--', undefined]);
    stepped.finder.find('a', { stay: true });
    stepped.finder.step(1);
    stepped.show(1, '-a');
    expect(stepped.view.here).toEqual({ part: 1, at: 1 });
  });
});

describe('a long view', () => {
  /** Over half of what's searched at a time. */
  const LONG = '-'.repeat(600_000);
  const texts = [0, 1, 2, 3].map((part) => `${LONG}a${part}`);

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('has the part the reader is in searched first and at once, and the rest a slice at a time', () => {
    const { finder, view, read } = open(texts, { part: 2, at: 0 });
    finder.find('a');
    expect(view.here).toEqual({ part: 2, at: LONG.length });
    expect([ends(read()), finder.found]).toEqual([['a2', 'a3'], found(0, 0, 0, { looking: true })]);
    vi.runOnlyPendingTimers();
    expect([ends(read()), finder.found]).toEqual([['a0', 'a1'], found(4, 3)]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drops what’s left at the next letter', () => {
    const { finder, view, read } = open(texts, { part: 2, at: 0 });
    finder.find('a');
    finder.find('a3');
    expect([view.here, vi.getTimerCount()]).toEqual([{ part: 3, at: LONG.length }, 1]);
    read();
    vi.runAllTimers();
    expect([ends(read()), finder.found]).toEqual([['a0', 'a1'], found(1, 1)]);
  });

  it('has a step search what’s on its way', () => {
    const { finder, view, read } = open(texts, { part: 2, at: 0 });
    finder.find('a');
    read();
    finder.step(-1);
    expect([view.here, ends(read())]).toEqual([{ part: 1, at: LONG.length }, ['a1']]);
    vi.runAllTimers();
    expect([ends(read()), finder.found]).toEqual([['a0'], found(4, 2)]);
  });
});

it('folds text to lower case without moving anything in it', () => {
  expect(fold('README İstanbul')).toHaveLength('README İstanbul'.length);
  expect(fold('README')).toBe('readme');
});

it('finds an accented letter however it’s written, there and as it’s typed', () => {
  const text = fold('Café, café. (cafe)');
  for (const typed of ['é', 'é', 'É']) {
    const sought = new Sought(typed);
    expect([sought.next(text, 0), sought.end(text, 3)]).toEqual([3, 5]);
    expect([sought.next(text, 5), sought.end(text, 10)]).toEqual([10, 11]);
    expect(sought.next(text, 11)).toBe(-1);
  }
  // What means something in a pattern is itself.
  expect(new Sought('é. (').next(text, 0)).toBe(10);
});
