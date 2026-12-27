// A closed tab's pull request opened again from a draft: as its writer, or as the repository's open
// tabs act by now.

import { PullRef } from '@lo/github';
import { expect, test, vi } from 'vitest';

import type { TabService } from '../../tab/service.ts';
import { openAgain } from './again.ts';

const PULL = new PullRef('rozed-dev', 'e2e', 94);

test.each([
  ['no tab of the repository is open', [], { login: 'rozed-bot' }],
  ['its tabs act as the one who wrote it', ['Rozed-Bot'], { login: 'rozed-bot' }],
  ['its tabs act as another by now', ['elle-kzn'], undefined],
])('opens as the draft’s writer where %s', (_, acting, as) => {
  const open = vi.fn<TabService['open']>(() => 'v2');
  const view = openAgain({ acting: () => acting, open }, { login: 'rozed-bot', pull: PULL });
  expect(view).toBe('v2');
  const named = { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };
  expect(open.mock.calls).toEqual([[named, as]]);
});
