// @vitest-environment jsdom
// What a file whose lines couldn't be read says under its header, and what it offers to do.

import type { FileProblem, ProblemContent } from '@lo/ui/code';
import { act } from 'react';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';

import type * as RevisionsShared from '../../revisions/window/shared.ts';
import { problemsOf } from './problems.tsx';

const NEXT = 'b'.repeat(40);

/** The newer push that waits for the diff on screen, what it's called, and what was shown. */
const now = vi.hoisted(() => ({
  loading: undefined as string | undefined,
  label: undefined as string | undefined,
  shown: [] as string[],
}));

vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  headLoading: () => now.loading,
  revisionLabel: () => now.label,
  showNow: (tab: string, head: string) => void now.shown.push(`${tab} ${head}`),
}));
vi.mock('../../../window/ipc.ts', () => ({ client: () => ({}) }));

const PROBLEM: FileProblem = {
  title: 'Couldn’t load the file',
  reason: 'It couldn’t be downloaded.',
  command: 'diff.fold',
};

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

it('offers the newer push that waits for it beside trying again', () => {
  const host = document.createElement('div');
  document.body.append(host);
  let drawn: ProblemContent | undefined;
  const says = () => [...host.querySelectorAll('button')].map((each) => each.textContent);
  act(() => {
    drawn = problemsOf('t1')(host, PROBLEM, 'd0');
  });
  onTestFinished(async () => {
    await act(async () => {
      drawn?.destroy();
      await Promise.resolve();
    });
    host.remove();
  });
  expect(host.textContent).toContain('It couldn’t be downloaded.');
  expect(says()).toEqual(['Try again']);

  now.loading = NEXT;
  act(() => drawn?.update(PROBLEM));
  expect(says()).toEqual(['Try again', 'Show latest']);
  now.label = 'r5';
  act(() => drawn?.update(PROBLEM));
  expect(says()).toEqual(['Try again', 'Show r5']);
  act(() => host.querySelectorAll('button')[1]?.click());
  expect(now.shown).toEqual([`t1 ${NEXT}`]);
});
