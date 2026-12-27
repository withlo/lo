// @vitest-environment jsdom
// What the comments feature hears of its tabs, once it has started.

import { expect, test, vi } from 'vitest';

import { startCommands } from '../../../window/commands/index.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import { leavingFrom } from './boxes.ts';
import feature from './index.ts';

const onClosing = vi.hoisted(() => vi.fn<typeof TabShared.onClosing>(() => () => {}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  onClosing,
}));

installBridge({});

test('a tab’s closing waits for the comments sent from it', () => {
  startCommands();
  feature.start?.();
  expect(onClosing).toHaveBeenCalledWith(leavingFrom);
});
