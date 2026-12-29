// What the merge feature does as an account is removed: `merging.ts`, a stand-in here, hears of it, so
// a merge nobody can tell of says why, and holds its pull request no more.

import { expect, it, vi } from 'vitest';

import type { FeatureContext } from '../../../main/features.ts';
import type { Service } from '../../../main/services.ts';
import { github, type GithubEvent } from '../../accounts/service.ts';
import { submissions } from '../../review/service.ts';
import { comparisons } from '../../revisions/service.ts';
import { forest } from '../../stacks/service.ts';
import { tabs } from '../../tab/service.ts';
import feature from './index.ts';
import type * as Merges from './merging.ts';
import { database } from './test/database.ts';

const { removed, nothing } = vi.hoisted(() => ({
  removed: vi.fn<Merges.Merging['removed']>(),
  nothing: () => undefined,
}));

vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('./merging.ts', async (original) => {
  class Merging {
    removed = removed;
    resume = nothing;
    finish = nothing;
    stop = nothing;
  }
  return { ...(await original<typeof Merges>()), Merging };
});

it('has what an account sent say so once it’s removed, and not as it’s signed out', async () => {
  let says: (event: GithubEvent) => void = nothing;
  const services = new Map<Service<unknown>, unknown>([
    [
      github,
      {
        onEvent(listener: typeof says) {
          says = listener;
          return nothing;
        },
        finishing: nothing,
      },
    ],
    [tabs, { list: () => ({ tabs: [] }), onPull: () => nothing, onTabs: () => nothing }],
    [comparisons, { onChange: () => nothing }],
    [forest, { holdConversions: () => nothing }],
    [submissions, { onChange: () => nothing }],
  ]);
  const parts: Partial<FeatureContext<typeof feature.contract>> = {
    database: database(),
    publish: nothing,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each stand-in is its service's.
    use: <T>(service: Service<T>) => services.get(service) as T,
  };
  const context: FeatureContext<typeof feature.contract> = Object.assign(
    Object.create(null),
    parts,
  );
  feature.start?.(context);
  says({ kind: 'signedOut', login: 'rozed-bot', why: 'refused' });
  expect(removed).not.toHaveBeenCalled();
  says({ kind: 'removed', login: 'rozed-bot' });
  expect(removed.mock.calls).toEqual([['rozed-bot']]);
  await feature.stop?.(context);
});
