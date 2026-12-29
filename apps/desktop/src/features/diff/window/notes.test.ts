// @vitest-environment jsdom
// `⏎` on an overview note's lines, and on a file's header: just after `c` was refused there, it
// takes the toast's offer of a comment on the file, as `⏎` on a thread's line does; else it opens the
// note, and opens or closes the file. And `⇥`, which goes to the other side where there are two.

import type { HeaderTarget, LineTarget } from '@lo/ui/commands';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type * as comments from '../../comments/window/shared.ts';
import type * as tabShared from '../../tab/window/shared.ts';
import type * as tabs from './tabs.ts';
import type * as whole from './whole.ts';

const now = vi.hoisted(() => ({
  offer: false,
  openNote: vi.fn<(at: unknown) => boolean>(),
  fold: vi.fn<(at: unknown, how: string) => void>(),
  layout: 'split',
}));

vi.mock('../../comments/window/shared.ts', async (real) => ({
  ...(await real<typeof comments>()),
  takeFileOffer: () => {
    const had = now.offer;
    now.offer = false;
    return had;
  },
}));
vi.mock('../../tab/window/shared.ts', async (real) => ({
  ...(await real<typeof tabShared>()),
  activeTab: () => ({ kind: 'pull', id: 'v1' }),
}));
vi.mock('./tabs.ts', async (real) => ({
  ...(await real<typeof tabs>()),
  drawnFor: () => ({
    view: { openNote: now.openNote, fold: now.fold, probe: { layout: now.layout } },
    tab: 'v1',
    acted: () => undefined,
  }),
}));
vi.mock('./whole.ts', async (real) => ({
  ...(await real<typeof whole>()),
  wholeDrawn: () => false,
}));

const { default: feature } = await import('./index.ts');

const LINE: LineTarget = { kind: 'line', at: { file: 'f0', side: 'new', line: 6 }, note: true };

const HEADER: HeaderTarget = { kind: 'header', file: 'f0', side: 'new' };

/** Runs "Show overview note", or on a header "Collapse file", on `target`, as `⏎` there does. */
function enter(target: LineTarget | HeaderTarget): void {
  const id = target.kind === 'line' ? 'diff.overviewNote' : 'diff.enterFile';
  const command = feature.commands?.find((each) => each.id === id);
  void command?.handler?.run(target, undefined);
}

beforeEach(() => {
  now.offer = false;
  now.layout = 'split';
  now.openNote.mockClear();
  now.fold.mockClear();
});

test('⏎ on a file’s header opens or closes it, or just after `c` was refused, comments on it', () => {
  now.offer = true;
  enter(HEADER);
  expect(now.fold).not.toHaveBeenCalled();
  enter(HEADER);
  expect(now.fold.mock.calls).toEqual([[HEADER, 'toggle']]);
});

test('⇥ goes to the other side of a diff side by side, and says why an inline one has none', () => {
  const command = feature.commands?.find((each) => each.id === 'diff.otherSide');
  expect(command?.handler?.enabled?.(HEADER)).toBe(true);
  now.layout = 'inline';
  expect(command?.handler?.enabled?.(HEADER)).toBe('The diff is inline');
});

describe('⏎ on an overview note’s line', () => {
  test('opens the note', () => {
    enter(LINE);
    expect(now.openNote).toHaveBeenCalledWith({ file: 'f0', side: 'new', line: 6 });
  });

  test('just after the line refused a comment, takes the offer of one on the file instead', () => {
    now.offer = true;
    enter(LINE);
    expect(now.openNote).not.toHaveBeenCalled();
    // Taken once: the next opens the note.
    enter(LINE);
    expect(now.openNote).toHaveBeenCalledTimes(1);
  });
});
