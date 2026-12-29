// @vitest-environment jsdom
// What the comments feature hears of its tabs, once it has started.

import { beforeAll, expect, test, vi } from 'vitest';

import { startCommands } from '../../../window/commands/index.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as DiffShared from '../../diff/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type * as Boxes from './boxes.ts';
import { joinReview, leavingFrom, restoreSoon } from './boxes.ts';
import feature from './index.ts';

type Threader = Parameters<typeof DiffShared.setThreader>[0];

/** Who asked, as it started, to hear a tab close and lines come, and what it draws threads with. */
const heard = vi.hoisted(() => ({
  closing: [] as unknown[],
  lines: [] as unknown[],
  threader: undefined as Threader | undefined,
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  onClosing(listener: unknown) {
    heard.closing.push(listener);
    return () => {};
  },
}));
vi.mock('../../diff/window/shared.ts', async (original) => ({
  ...(await original<typeof DiffShared>()),
  onDiffLines(listener: unknown) {
    heard.lines.push(listener);
    return () => {};
  },
  setThreader(threader: Threader) {
    heard.threader = threader;
    return () => {};
  },
}));
vi.mock('./boxes.ts', async (original) => ({
  ...(await original<typeof Boxes>()),
  joinReview: vi.fn<typeof Boxes.joinReview>(),
  restoreSoon: vi.fn<typeof Boxes.restoreSoon>(),
}));
vi.mock('./render.ts', () => ({
  renderThreads: () => () => ({ update() {}, destroy() {} }),
  renderPopover: () => () => ({ update() {}, destroy() {} }),
}));

const bridge = installBridge({});

beforeAll(() => {
  const stop = startCommands();
  feature.start?.();
  return stop;
});

test('a tab’s closing waits for the comments sent from it', () => {
  expect(heard.closing).toContain(leavingFrom);
});

test('what main says was sent joins your pending review as that comes', () => {
  bridge.push('comments.review', { id: 't1', review: { kind: 'none' } });
  expect(joinReview).toHaveBeenCalledWith('t1');
});

test('a box that waits opens as its file’s lines come, or as its thread is drawn', () => {
  expect(heard.lines).toContain(restoreSoon);
  const tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  const draw = heard.threader!.render(tab, () => {});
  expect(restoreSoon).not.toHaveBeenCalled();
  draw(document.createElement('div'), {
    id: 'T1',
    at: { file: 'f0', side: 'new', line: 5 },
    version: 1,
    open: true,
  });
  expect(restoreSoon).toHaveBeenCalledWith('t1');
});
