// What the window asks of a comment's draft, as main hands it to the writer, a stand-in here. A save
// or a discard says how many of the drafts' moves the window had heard of: without that, one a push
// moved just then stays, and comes back on its new line.

import { expect, it, vi } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import type { Caller, FeatureContext } from '../../../main/features.ts';
import { migrate } from '../../../main/migrations.ts';
import type * as Security from '../../../main/security.ts';
import type { Service } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { comparisons } from '../../revisions/service.ts';
import { settings } from '../../settings/service.ts';
import { tabs } from '../../tab/service.ts';
import feature from './index.ts';
import type * as Writing from './writer.ts';

const { save, discard, nothing } = vi.hoisted(() => ({
  save: vi.fn<Writing.Writer['save']>(),
  discard: vi.fn<Writing.Writer['discard']>(),
  nothing: () => undefined,
}));

vi.mock('electron', () => ({
  app: { isPackaged: true },
  net: {},
  session: { fromPartition: nothing },
}));
vi.mock('../../../main/security.ts', async (original) => ({
  ...(await original<typeof Security>()),
  serveImages: () => nothing,
  serveVideos: () => nothing,
}));
vi.mock('./wiring.ts', () => ({ startKept: () => ({ images: {}, stop: nothing }) }));
vi.mock('./writer.ts', async (original) => {
  class Writer {
    save = save;
    discard = discard;
    finish = nothing;
    stop = nothing;
  }
  return { ...(await original<typeof Writing>()), Writer };
});

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/comments/'), sql]),
);

it('hands the writer how many moves the window had heard of as a draft was saved, or discarded', async () => {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  const services = new Map<Service<unknown>, unknown>([
    [settings, { declare: nothing }],
    [tabs, { list: () => ({ tabs: [] }), onPull: () => nothing, onTabs: () => nothing }],
    [comparisons, { onChange: () => nothing }],
    [github, { onEvent: () => nothing, finishing: nothing }],
  ]);
  const parts: Partial<FeatureContext<typeof feature.contract>> = {
    database,
    cacheFolder: '',
    publish: nothing,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each stand-in is its service's.
    use: <T>(service: Service<T>) => services.get(service) as T,
  };
  const context: FeatureContext<typeof feature.contract> = Object.assign(
    Object.create(null),
    parts,
  );
  const caller: Caller = { windowId: undefined, page: undefined };
  feature.start?.(context);
  const at = { id: 't1', as: 'rozed-bot', place: { kind: 'reply', thread: 'PRRT_1' }, moves: 3 };
  void feature.handlers['draft']?.({ ...at, text: 'Hm.', pressed: 'review' }, context, caller);
  void feature.handlers['discard']?.(at, context, caller);
  expect(save.mock.lastCall?.at(-1)).toEqual({ pressed: 'review', heard: 3 });
  expect(discard.mock.lastCall).toEqual([at.id, at.as, at.place, 3]);
  await feature.stop?.(context);
  database.close();
});
