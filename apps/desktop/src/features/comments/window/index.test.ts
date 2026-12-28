// @vitest-environment jsdom
// What the comments feature hears of its tabs, once it has started.

import { beforeAll, expect, test, vi } from 'vitest';

import { startCommands } from '../../../window/commands/index.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as DiffShared from '../../diff/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type * as Boxes from './boxes.ts';
import { leavingFrom, restoreSoon } from './boxes.ts';
import feature from './index.ts';

const onClosing = vi.hoisted(() => vi.fn<typeof TabShared.onClosing>(() => () => {}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  onClosing,
}));

const heard = vi.hoisted(() => ({
  lines: vi.fn<typeof DiffShared.onDiffLines>(() => () => {}),
  threader: vi.fn<typeof DiffShared.setThreader>(() => () => {}),
}));
vi.mock('../../diff/window/shared.ts', async (original) => ({
  ...(await original<typeof DiffShared>()),
  onDiffLines: heard.lines,
  setThreader: heard.threader,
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
  startCommands();
  feature.start?.();
});

test('a tab’s closing waits for the comments sent from it', () => {
  expect(onClosing).toHaveBeenCalledWith(leavingFrom);
});

test('a box that waits opens as its file’s lines come, or as its thread is drawn', () => {
  expect(heard.lines).toHaveBeenCalledWith(restoreSoon);
  const [threader] = heard.threader.mock.lastCall!;
  const tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  const draw = threader.render(tab, () => {});
  expect(restoreSoon).not.toHaveBeenCalled();
  draw(document.createElement('div'), {
    id: 'T1',
    at: { file: 'f0', side: 'new', line: 5 },
    version: 1,
    open: true,
  });
  expect(restoreSoon).toHaveBeenCalledWith('t1');
});
