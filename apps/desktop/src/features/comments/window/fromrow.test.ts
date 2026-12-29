// @vitest-environment jsdom
// Writing asked for on a thread's row, on a revision the diff shows first: where main couldn't
// compare that, the reason is that, in the words the note over the diff has. A box with nothing
// typed in it closes and the status bar says so, and one with words in it stays and says so itself.

import { afterEach, describe, expect, test, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { aheadBoxes } from './boxes.ts';
import { writeFromRow } from './fromrow.ts';

const TAB: PullTab = { kind: 'pull', id: 'v1', owner: 'rozed-dev', repo: 'e2e', number: 94 };
const FIRST = 'f'.repeat(40);

const said = vi.hoisted(() => ({
  refused: [] as string[],
  /** That main couldn't compare the thread's revision, once it's said so. */
  couldnt: undefined as string | undefined,
  /** Has what waits hear that main said something of the revisions. */
  revised: (): void => undefined,
}));

vi.mock('../../../window/commands/notices.tsx', async (original) => ({
  ...(await original<typeof Notices>()),
  refuse: (why: string) => said.refused.push(why),
}));
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  couldntCompare: () => said.couldnt,
  onRevisions: (listener: () => void) => {
    said.revised = listener;
    return () => undefined;
  },
}));
vi.mock('./panel.ts', () => ({
  wayTo: () => ({ where: 'backoff.ts · line 9 · r1' }),
  showThread: () => 'compare',
  neverShows: () =>
    said.couldnt === undefined
      ? undefined
      : { kind: 'compare', compared: { from: null, to: FIRST }, label: 'r1' },
}));

installBridge({});

/** Asks for a reply on the row, types `text` in its box, and has main fail to compare r1. */
function replying(text: string): void {
  writeFromRow(TAB, 'T1', { place: () => ({ kind: 'reply', thread: 'T1' }), how: 'now' });
  aheadBoxes.get(TAB.id)?.box.set({ text });
  said.couldnt = 'Couldn’t compare base → r1';
  said.revised();
}

afterEach(() => {
  aheadBoxes.get(TAB.id)?.close();
  Object.assign(said, { refused: [], couldnt: undefined });
});

describe('where the thread’s revision couldn’t be compared', () => {
  test('a box nobody typed in closes, and the status bar says why', () => {
    replying('');
    expect(said.refused).toEqual(['Couldn’t compare base → r1']);
    expect(aheadBoxes.get(TAB.id)).toBeUndefined();
  });

  test('a box with words in it stays, and says why itself', () => {
    replying('Yes, a cap.');
    expect(aheadBoxes.get(TAB.id)?.box.state).toMatchObject({
      text: 'Yes, a cap.',
      ahead: 'Couldn’t compare base → r1. Saved as a draft.',
    });
    expect(said.refused).toEqual([]);
  });
});
