// `⌘R` on a diff, with the diff and the tab's refreshes joined as main has them: a push's files are
// asked for while the tab reads whether there's been one, not once it has.

import type { FilesAsker, PullRef, ReadFiles } from '@lo/github';
import { expect, onTestFinished, test } from 'vitest';

import type { FeatureContext } from '../main/features.ts';
import type { Service } from '../main/services.ts';
import { github } from './accounts/service.ts';
import diff from './diff/main/index.ts';
import { comparisons } from './revisions/service.ts';
import { settings } from './settings/service.ts';
import { Refreshes } from './tab/main/refreshes.ts';
import { tabs, type PullTabInfo, type TabService } from './tab/service.ts';

const HEAD = 'a'.repeat(40);
const nothing = () => undefined;

/** The one tab open, on its diff, with no push known. */
const TAB: PullTabInfo = {
  id: 'v1',
  repository: { owner: 'rozed-dev', name: 'e2e' },
  number: 94,
  acting: { kind: 'account', login: 'rozed-bot' },
  head: undefined,
  state: 'open',
  shown: HEAD,
  latest: HEAD,
  provisional: false,
  local: { kind: 'waiting' },
  compareFrom: undefined,
  drawn: true,
  run: undefined,
};

test('a refresh of a diff asks for its files before the tab has read whether there’s been a push', async () => {
  const refreshes = new Refreshes(nothing);
  const asked: (boolean | undefined)[] = [];
  const poller = {
    beginPullFiles: (_pull: PullRef, _limits: ReadFiles, _asker: FilesAsker, again?: boolean) =>
      asked.push(again),
    pullFiles: () => new Promise(nothing),
  };
  const services = new Map<Service<unknown>, unknown>([
    [
      tabs,
      {
        list: () => ({ tabs: [{ id: TAB.id, kind: 'pull' }], active: TAB.id }),
        pull: () => TAB,
        onPull: () => nothing,
        onRefresh: (...listening: Parameters<TabService['onRefresh']>) =>
          refreshes.listen(...listening),
      },
    ],
    [github, { poller: () => Promise.resolve(poller) }],
    [comparisons, { onScreen: () => ({ kind: 'head' }), onChange: () => nothing }],
    [settings, { declare: nothing }],
  ]);
  const parts: Partial<FeatureContext<typeof diff.contract>> = {
    publish: nothing,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each stand-in is its service's.
    use: <T>(service: Service<T>) => services.get(service) as T,
  };
  const context: FeatureContext<typeof diff.contract> = Object.assign(Object.create(null), parts);
  diff.start?.(context);
  onTestFinished(() => diff.stop?.(context));
  // The tab's own part, which reads whether there's been a push.
  const read = Promise.withResolvers<undefined>();
  refreshes.listen(() => read.promise, ['diff', 'timeline']);
  const refresh = refreshes.refresh(TAB.id, ['diff']);
  await expect.poll(() => asked).toEqual([true]);
  read.resolve(undefined);
  await refresh;
  expect(asked).toEqual([true]);
});
