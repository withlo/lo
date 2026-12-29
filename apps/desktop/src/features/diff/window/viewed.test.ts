// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import type * as RevisionsShared from '../../revisions/window/shared.ts';
import type { Drawn } from './tabs.ts';
import { goToUnviewed, markViewed, marksFrom, nextUnviewed, unviewedLeft } from './viewed.ts';

// The viewed marks, as `e` reads and toggles them, by path, and the last one there was for it to give.
const marks = vi.hoisted(() => new Set<string>());
const last = vi.hoisted(() => ({ path: undefined as string | undefined }));
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  toggleViewed: (_tab: string, file: { path: { text: string } }) => {
    if (marks.delete(file.path.text)) return { kind: 'clearing' };
    marks.add(file.path.text);
    return { kind: 'marking' };
  },
  passedOver: (_marks: unknown, path: { text: string }) => marks.has(path.text),
  markedByKey: (_tab: string, path: { text: string }, ends: boolean) => {
    last.path = ends ? path.text : undefined;
  },
  oneTooMany: (_tab: string, { path }: { path: { text: string } }) => last.path === path.text,
}));

const order = ['d0', 'd1', 'd2', 'd3'];

/** Says `ids` are viewed. */
const viewed = (ids: string[]) => (id: string) => ids.includes(id);

describe('where e goes after marking a file viewed', () => {
  it('to the next file that isn’t viewed, in the order the diff shows them', () => {
    expect(nextUnviewed(order, 'd0', viewed(['d0', 'd1']))).toBe('d2');
  });

  it('round the end to the start', () => {
    expect(nextUnviewed(order, 'd2', viewed(['d2', 'd3']))).toBe('d0');
  });

  it('nowhere when every other file is viewed', () => {
    expect(nextUnviewed(order, 'd1', viewed(['d0', 'd1', 'd2', 'd3']))).toBeUndefined();
    expect(nextUnviewed(order, 'd1', viewed(['d0', 'd2', 'd3']))).toBeUndefined();
    expect(nextUnviewed(order, 'gone', viewed([]))).toBeUndefined();
  });
});

describe('what 3e marks', () => {
  it('that many files from the one at the cursor, and goes to the one after them', () => {
    expect(marksFrom(order, 'd0', 2, viewed([]))).toEqual({ marks: ['d0', 'd1'], next: 'd2' });
  });

  it('past files that are viewed, the one at the cursor too, and round the end', () => {
    expect(marksFrom(order, 'd1', 2, viewed(['d1', 'd3']))).toEqual({
      marks: ['d2', 'd0'],
      next: undefined,
    });
  });

  it('as many as there are when the count is more', () => {
    expect(marksFrom(order, 'd2', 10, viewed(['d0']))).toEqual({
      marks: ['d2', 'd3', 'd1'],
      next: undefined,
    });
  });
});

/** A diff of `ids`, where each mark it heard sends the cursor, and the files put at its top. */
function diffOf(ids: readonly string[]) {
  const went: [string, boolean, string | undefined][] = [];
  const tops: string[] = [];
  const entries = ids.map((id) => ({ id, versions: { path: { text: id }, previous: null } }));
  const fake = {
    tab: 't1',
    order: ids,
    writing: () => false,
    loader: { snapshot: () => ({ ready: { entries } }) },
    viewedHere: (id: string, marked: boolean, next: string | undefined) => {
      went.push([id, marked, next]);
    },
    toTop: (id: string) => tops.push(id) > 0,
    view: { focus: () => undefined },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what `e` reads is here.
  return { drawn: fake as unknown as Drawn, went, tops };
}

describe(']e and [e in the diff', () => {
  const header = { kind: 'header', file: 'd1', side: 'new' } as const;

  it('go to the next file not viewed, or the one before, round the end, and mark none', () => {
    marks.clear();
    marks.add('d2');
    const { drawn, tops } = diffOf(order);
    goToUnviewed(drawn, header, false);
    goToUnviewed(drawn, header, true);
    goToUnviewed(drawn, { ...header, file: 'd3' }, false);
    expect(tops).toEqual(['d3', 'd0', 'd0']);
    expect([...marks]).toEqual(['d2']);
  });

  it('say so where no other file is left', () => {
    marks.clear();
    for (const id of ['d0', 'd2', 'd3']) marks.add(id);
    const { drawn, tops } = diffOf(order);
    expect(unviewedLeft(drawn, header, false)).toBe('No other unviewed files');
    goToUnviewed(drawn, header, false);
    expect(tops).toEqual([]);
    expect(unviewedLeft(drawn, { ...header, file: 'd0' }, true)).toBe(true);
  });
});

describe('e in the diff', () => {
  const line = { kind: 'line', at: { file: 'd1', side: 'new', line: 1 } } as const;

  it('alone, marks the file or clears its mark; with a count, even 1e, only marks', () => {
    marks.clear();
    marks.add('d1');
    const { drawn, went } = diffOf(order);
    markViewed(drawn, line, 1);
    expect([...marks].toSorted()).toEqual(['d1', 'd2']);
    expect(went).toEqual([['d2', true, 'd3']]);
    markViewed(drawn, line);
    expect([...marks].toSorted()).toEqual(['d2']);
    expect(went.at(-1)).toEqual(['d1', false, undefined]);
  });

  it('once too often after the last file does nothing, and a click on its ball clears its mark', () => {
    marks.clear();
    last.path = undefined;
    for (const id of ['d0', 'd2', 'd3']) marks.add(id);
    const { drawn, went } = diffOf(order);
    markViewed(drawn, line, undefined, true);
    expect(went).toEqual([['d1', true, undefined]]);
    markViewed(drawn, line, undefined, true);
    expect(marks.size).toBe(order.length);
    expect(went).toHaveLength(1);
    markViewed(drawn, line);
    expect(marks.has('d1')).toBe(false);
    // Marked by a click, or by a count, it's nobody's run of presses.
    for (const count of [undefined, 1]) {
      last.path = undefined;
      markViewed(drawn, line, count, count !== undefined);
      markViewed(drawn, line, undefined, true);
      expect(marks.has('d1')).toBe(false);
    }
  });
});
