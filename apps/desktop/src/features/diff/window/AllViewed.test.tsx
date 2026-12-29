// @vitest-environment jsdom
// The line under a diff once every file it shows is viewed: when it's there, what it says of how many
// files and of which part of the pull request, and what it offers next.

import { commandsOf, holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import mergeKeys from '../../merge/keys.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import type { ShownMarks } from '../../revisions/window/shared.ts';
import reviewKeys from '../../review/keys.ts';
import type * as ReviewShared from '../../review/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { AllViewed, allViewed } from './AllViewed.tsx';

/** What the marks, whether you approved, if Lo knows, and each command say now. */
const now = vi.hoisted(() => ({
  viewed: [] as string[],
  approved: false as boolean | undefined,
  off: new Set<string>(),
  ran: [] as string[],
}));

vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  useViewedMarks: (): ShownMarks => ({
    byPath: new Map(now.viewed.map((path) => [path, 'viewed'])),
    count: undefined,
  }),
}));
vi.mock('../../review/window/shared.ts', async (original) => ({
  ...(await original<typeof ReviewShared>()),
  useApproved: () => now.approved,
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  usePull: () => undefined,
}));

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const commands = [...commandsOf(reviewKeys), ...commandsOf(mergeKeys)].map((command) => ({
    ...command,
    handler: {
      run: () => void now.ran.push(command.id),
      enabled: () => (now.off.has(command.id) ? 'Not now' : true),
    },
  }));
  holdRegistry(createRegistry(commands, 'mac'));
});

beforeEach(() => {
  now.viewed = ['a.ts', 'b.ts', 'c.ts'];
  now.approved = false;
  now.off.clear();
  now.ran = [];
});

type Files = Parameters<typeof AllViewed>[0]['files'];

/** The files at `paths`, as the diff has them. */
const filesAt = (...paths: string[]) => paths.map((text) => ({ path: { text }, previous: null }));

/** What `button` says, before its key. */
function wordsOf(button: HTMLElement): string {
  const keys = [...button.querySelectorAll('kbd')].map((each) => each.textContent).join('');
  return button.textContent.slice(0, button.textContent.length - keys.length);
}

/** Draws the line under a diff of `files`, and again with what's given each time. */
function drawn(files: Files, range?: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const draw = (given: Files, held = false) =>
    act(() => root.render(<AllViewed tab={TAB} files={given} range={range} held={held} />));
  draw(files);
  return {
    draw,
    says: () => host.querySelector('[role="status"]')?.textContent,
    buttons: () => [...host.querySelectorAll('button')].map(wordsOf),
    hidden: () => [...host.querySelectorAll<HTMLElement>('.invisible button')].map(wordsOf),
    press: (label: string) =>
      act(() =>
        [...host.querySelectorAll('button')]
          .find((each) => each.textContent.startsWith(label))
          ?.click(),
      ),
  };
}

it('is there only once every file the diff shows is viewed, and what’s next runs from it', () => {
  const line = drawn(filesAt('a.ts', 'b.ts', 'd.ts'));
  expect([line.says(), line.buttons()]).toEqual(['', []]);
  now.viewed = [...now.viewed, 'd.ts'];
  line.draw(filesAt('a.ts', 'b.ts', 'd.ts'));
  expect(line.says()).toBe('All 3 files viewed');
  expect(line.buttons()).toEqual(['Approve…', 'Submit review…', 'Merge panel']);
  for (const label of ['Approve…', 'Submit review…', 'Merge panel']) line.press(label);
  expect(now.ran).toEqual(['review.approve', 'review.submit', 'merge.panel']);
  // GitHub didn't take the last mark.
  now.viewed = ['a.ts', 'b.ts'];
  line.draw(filesAt('a.ts', 'b.ts', 'd.ts'));
  expect([line.says(), line.buttons()]).toEqual(['', []]);
});

it('isn’t there while GitHub hasn’t said which files changed', () => {
  expect(drawn(undefined).says()).toBe('');
  expect(drawn([]).says()).toBe('');
});

it('says how many files, and which part of the pull request they’re of', () => {
  expect(allViewed(1, undefined)).toBe('1 file viewed');
  expect(allViewed(2, undefined)).toBe('Both files viewed');
  expect(allViewed(1200, undefined)).toBe('All 1,200 files viewed');
  expect(drawn(filesAt('a.ts', 'b.ts', 'c.ts'), 'r1 → r3').says()).toBe(
    'All 3 files in r1 → r3 viewed',
  );
});

it('leaves out what can’t run, and Approve… once you’ve approved what’s on screen', () => {
  now.off.add('review.approve');
  const line = drawn(filesAt('a.ts', 'b.ts', 'c.ts'));
  expect(line.buttons()).toEqual(['Submit review…', 'Merge panel']);
  now.off.clear();
  now.approved = true;
  line.draw(filesAt('a.ts', 'b.ts', 'c.ts'));
  expect(line.buttons()).toEqual(['Submit review…', 'Merge panel']);
  // While Lo doesn't know, it has only its room.
  for (const [approved, hidden] of [
    [undefined, ['Approve…']],
    [false, []],
  ] as const) {
    now.approved = approved;
    line.draw(filesAt('a.ts', 'b.ts', 'c.ts'));
    expect([line.buttons().length, line.hidden()]).toEqual([3, hidden]);
  }
});

it('stays as it was while the diff holds the view it drew', () => {
  const line = drawn(filesAt('a.ts', 'b.ts', 'c.ts'));
  line.draw(undefined, true);
  expect(line.says()).toBe('All 3 files viewed');
  line.draw(filesAt('a.ts', 'z.ts'));
  expect(line.says()).toBe('');
});
