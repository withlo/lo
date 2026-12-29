// @vitest-environment jsdom
// What the tab's commands say where they can't run: in a tab with no row to lay out, before there
// are two views, and with the layout as it first was.

import { NO_TARGET } from '@lo/ui/commands';
import { beforeAll, beforeEach, expect, it } from 'vitest';

import { createRegistry, registry } from '../../../window/commands/registry.ts';
import { FIRST_LAYOUT } from '../contract.ts';
import feature from './index.ts';
import { layout, row, viewCounts } from './layout.ts';
import { showTabs } from './store.ts';

beforeAll(() => {
  createRegistry(feature.commands ?? [], 'mac');
});

beforeEach(() => {
  showTabs({
    tabs: [
      { id: 'recent', kind: 'recent' },
      { id: 'pull', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 },
    ],
    active: 'pull',
  });
  layout.setState(FIRST_LAYOUT, true);
  row.setState({ width: 1440 });
  Object.assign(viewCounts, { reading: 1, code: 1 });
});

const inRecent = () => showTabs({ tabs: [{ id: 'recent', kind: 'recent' }], active: 'recent' });
const enabled = (id: string) => registry().enabled(id, NO_TARGET);

it('put the code beside in a pull request with two views, and say what’s missing elsewhere', () => {
  expect(enabled('tab.beside')).toBe(true);
  viewCounts.code = 0;
  expect(enabled('tab.beside')).toBe('Only one view so far');
  inRecent();
  expect(enabled('tab.beside')).toBe('Open a pull request first');
});

it('reset the layout once something in it moved, and say it’s the default until then', () => {
  expect(enabled('tab.resetLayout')).toBe('Already the default layout');
  layout.setState({ beside: true });
  expect(enabled('tab.resetLayout')).toBe(true);
  inRecent();
  expect(enabled('tab.resetLayout')).toBe('Open a pull request first');
});
