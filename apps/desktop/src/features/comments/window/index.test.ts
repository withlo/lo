// @vitest-environment jsdom
// What the comments feature hears of its tabs, once it has started.

import type { ThreadsMode } from '@lo/ui/code';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { startCommands } from '../../../window/commands/index.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as DiffShared from '../../diff/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type * as Boxes from './boxes.ts';
import { leavingFrom, restoreSoon } from './boxes.ts';
import feature from './index.ts';
import type * as Mode from './mode.ts';

type Threader = Parameters<typeof DiffShared.setThreader>[0];

/** How threads show in code. */
const shows = vi.hoisted(() => ({ mode: 'beside' as ThreadsMode }));
vi.mock('./mode.ts', async (original) => ({
  ...(await original<typeof Mode>()),
  threadsMode: () => shows.mode,
}));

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
  restoreSoon: vi.fn<typeof Boxes.restoreSoon>(),
}));
vi.mock('./render.ts', () => ({
  renderThreads: () => () => ({ update() {}, destroy() {} }),
  renderPopover: () => () => ({ update() {}, destroy() {} }),
}));

installBridge({});

beforeAll(() => {
  const stop = startCommands();
  feature.start?.();
  return stop;
});

test('a tab’s closing waits for the comments sent from it', () => {
  expect(heard.closing).toContain(leavingFrom);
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

test('a diff waits for threads GitHub has yet to give only where they’d come between its lines', () => {
  onTestFinished(() => void (shows.mode = 'beside'));
  expect(heard.threader!.settled('unread')).toBe(true);
  shows.mode = 'between';
  expect(heard.threader!.settled('unread')).toBe(false);
});
