// What the review feature tells the others of a request for changes, as the merge's asks before each
// write: what its submitter says, a stand-in here, once it has started.

import { PullRef } from '@lo/github';
import { expect, it, onTestFinished, vi } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import type { FeatureContext } from '../../../main/features.ts';
import { migrate } from '../../../main/migrations.ts';
import type { Service } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { tabs } from '../../tab/service.ts';
import { submissions, type Submissions } from '../service.ts';
import feature from './index.ts';
import type * as Submitting from './submitter.ts';

const { requested, nothing } = vi.hoisted(() => ({
  requested: vi.fn<Submissions['requested']>(() => true),
  nothing: () => undefined,
}));

vi.mock('./submitter.ts', async (original) => {
  class Submitter {
    requested = requested;
    resume = nothing;
    stop = nothing;
  }
  return { ...(await original<typeof Submitting>()), Submitter };
});

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/review/'), sql]),
);

it('says whether you requested changes since a time, once it has started', async () => {
  const database = openDatabase(':memory:');
  onTestFinished(() => database.close());
  migrate(database, migrations);
  const services = new Map<Service<unknown>, unknown>([
    [github, { onEvent: () => nothing }],
    [tabs, { list: () => ({ tabs: [] }), onPull: () => nothing }],
  ]);
  const parts: Partial<FeatureContext<typeof feature.contract>> = {
    database,
    publish: nothing,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each stand-in is its service's.
    use: <T>(service: Service<T>) => services.get(service) as T,
  };
  const context: FeatureContext<typeof feature.contract> = Object.assign(
    Object.create(null),
    parts,
  );
  const provided = feature.provide?.(context).find(({ service }) => service === submissions);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as `provides` pairs them.
  const service = provided?.value as Submissions;
  const asked = ['rozed-bot', new PullRef('rozed-dev', 'e2e', 138), 1_000] as const;
  expect(service.requested(...asked)).toBe(false);
  feature.start?.(context);
  expect(service.requested(...asked)).toBe(true);
  expect(requested.mock.calls).toEqual([asked]);
  await feature.stop?.(context);
});
