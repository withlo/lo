// Finding text: where a search starts from, how it steps round the ends, and what it says it found.

import { describe, expect, it, vi } from 'vitest';

import { Finder, type FindSource, fold, type Matches, startsIn } from './find.ts';

/**
 * A finder of the places in `text`, for a reader at `at`, and what it's been told: `|` starts what's
 * collapsed.
 */
function open(text: string, at = 0) {
  let [shown = '', collapsed = ''] = text.split('|');
  const reader = { at };
  const source: FindSource<number, number> = {
    here: () => reader.at,
    compare: (match, place) => match - place,
    matches: (sought): Matches<number> => ({
      shown: [...startsIn(fold(shown), sought)],
      over: false,
      more: [...startsIn(fold(collapsed), sought)].length,
    }),
    draw: vi.fn<FindSource<number, number>['draw']>(),
    go: (match) => {
      reader.at = match;
    },
    open: () => {
      shown += collapsed;
      collapsed = '';
    },
  };
  const finder = new Finder(source);
  return {
    finder,
    reader,
    source,
    show: (next: string) => {
      shown = next;
      finder.changed();
    },
  };
}

const found = (count: number, at: number, more = 0) => ({ count, over: false, at, more });

describe('a search', () => {
  it('goes to the first match at or after the reader as they type, whatever its case', () => {
    const { finder, reader } = open('Lease a lease, or release a Lea', 8);
    finder.find('L');
    expect([reader.at, finder.found]).toEqual([8, found(4, 2)]);
    finder.find('le');
    expect([reader.at, finder.found]).toEqual([8, found(4, 2)]);
    // Each letter searches from where they were, not from the match before it.
    finder.find('rel');
    expect(reader.at).toBe(18);
    finder.find('le');
    expect(reader.at).toBe(8);
  });

  it('starts again from where the reader went since', () => {
    const { finder, reader } = open('one two one two one', 0);
    finder.find('two');
    expect(reader.at).toBe(4);
    reader.at = 8;
    finder.find('one');
    expect(reader.at).toBe(8);
  });

  it('goes round the end, and says where the reader is among the matches', () => {
    const { finder, reader } = open('a-a-a', 3);
    finder.find('a');
    expect([reader.at, finder.found.at]).toEqual([4, 3]);
    finder.step(1);
    expect([reader.at, finder.found.at]).toEqual([0, 1]);
    finder.step(-1);
    expect([reader.at, finder.found.at]).toEqual([4, 3]);
    // From where they've gone, not from the match.
    reader.at = 1;
    finder.step(1);
    expect(reader.at).toBe(2);
  });

  it('marks its matches and moves nothing while the reader stays', () => {
    const { finder, reader, source } = open('a-a-a', 1);
    finder.find('a', { stay: true });
    expect([reader.at, finder.found]).toEqual([1, found(3, 0)]);
    expect(source.draw).toHaveBeenLastCalledWith('a', [0, 2, 4], undefined);
    reader.at = 2;
    finder.find('a', { stay: true });
    expect([reader.at, finder.found]).toEqual([2, found(3, 2)]);
  });

  it('counts what’s collapsed apart, and shows it when asked, or with nowhere else to step', () => {
    const { finder, reader } = open('a-|a-a', 0);
    finder.find('a');
    expect(finder.found).toEqual(found(1, 1, 2));
    finder.showMore();
    expect([reader.at, finder.found]).toEqual([0, found(3, 1)]);

    const none = open('--|a', 0);
    none.finder.find('a');
    expect(none.finder.found).toEqual(found(0, 0, 1));
    none.finder.step(1);
    expect([none.reader.at, none.finder.found]).toEqual([2, found(1, 1)]);
  });

  it('finds its matches again as the view changes, the reader staying where they are', () => {
    const { finder, reader, show } = open('a-a', 0);
    const said = vi.fn<() => void>();
    finder.subscribe(said);
    show('a-a-a');
    expect(finder.found.count).toBe(0);
    finder.find('a');
    said.mockClear();
    show('a-a-a-a');
    expect([reader.at, finder.found]).toEqual([0, found(4, 1)]);
    expect(said).toHaveBeenCalledOnce();
    show('a-a-a-a');
    expect(said).toHaveBeenCalledOnce();
  });

  it('ends with nothing highlighted', () => {
    const { finder, reader, source } = open('a-a', 0);
    finder.find('a');
    finder.step(1);
    finder.end();
    expect([reader.at, finder.found]).toEqual([2, found(0, 0)]);
    expect(source.draw).toHaveBeenLastCalledWith('', [], undefined);
  });
});

it('folds text to lower case without moving anything in it', () => {
  expect(fold('README İstanbul')).toHaveLength('README İstanbul'.length);
  expect(fold('README')).toBe('readme');
});
