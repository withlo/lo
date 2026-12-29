// What the diff asks for ahead, in main: the first page of a new pull request's files, for the tab
// in front alone and while its diff is on screen, whichever of the two is said last, as its own
// account's poller asks for it; and every page again as the reader refreshes a diff on screen.

import type { FilesAsker, PullRef, ReadFiles } from '@lo/github';
import { expect, it } from 'vitest';

import type { Caller, FeatureContext } from '../../../main/features.ts';
import type { Service } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { comparisons } from '../../revisions/service.ts';
import { settings } from '../../settings/service.ts';
import { tabs, type PullTabInfo, type TabService } from '../../tab/service.ts';
import feature from './index.ts';

const NO_WINDOW: Caller = { windowId: undefined, page: undefined };
const nothing = () => undefined;

/** Pull request `number`'s tab, opened for the first time: Lo has nothing of it. */
function opened(number: number): PullTabInfo {
  return {
    id: `t${number}`,
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number,
    acting: { kind: 'account', login: 'rozed-bot' },
    head: undefined,
    state: undefined,
    shown: undefined,
    fresh: true,
    latest: undefined,
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: false,
    run: undefined,
  };
}

/** Starts the feature with `pulls` open and `active` in front, and collects what it asks for ahead. */
function started(pulls: PullTabInfo[], active: string) {
  const asked: {
    login: string;
    pull: PullRef;
    limits: ReadFiles;
    asker: FilesAsker;
    again?: boolean | undefined;
  }[] = [];
  const front = { active };
  let changed: (id: string) => void = nothing;
  let refresher: Parameters<TabService['onRefresh']>[0] = nothing;
  const services = new Map<Service<unknown>, unknown>([
    [
      tabs,
      {
        list: () => ({ tabs: pulls.map(({ id }) => ({ id, kind: 'pull' })), active: front.active }),
        pull: (id: string) => pulls.find((each) => each.id === id),
        onPull: (listener: typeof changed) => {
          changed = listener;
          return nothing;
        },
        onRefresh: (listener: typeof refresher) => {
          refresher = listener;
          return nothing;
        },
      },
    ],
    [
      github,
      {
        poller: (login: string) =>
          Promise.resolve({
            beginPullFiles: (
              pull: PullRef,
              limits: ReadFiles,
              asker: FilesAsker,
              again?: boolean,
            ) => asked.push({ login, pull, limits, asker, again }),
            pullFiles: () => new Promise(nothing),
          }),
      },
    ],
    [comparisons, { onScreen: () => ({ kind: 'head' }), onChange: () => nothing }],
    [settings, { declare: nothing }],
  ]);
  const parts: Partial<FeatureContext<typeof feature.contract>> = {
    publish: nothing,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each stand-in is its service's.
    use: <T>(service: Service<T>) => services.get(service) as T,
  };
  const context: FeatureContext<typeof feature.contract> = Object.assign(
    Object.create(null),
    parts,
  );
  feature.start?.(context);
  const shown = (id: string, now: boolean) =>
    feature.handlers['shown']?.({ id, shown: now }, context, NO_WINDOW);
  return {
    asked,
    front,
    shown,
    changed: (id: string) => changed(id),
    refresh: (id: string, views: Parameters<typeof refresher>[1]) => refresher(id, views),
    context,
  };
}

it('asks for a new pull request’s files ahead only where its diff is what the reader waits for', async () => {
  const pulls = [{ ...opened(1), fresh: undefined }, opened(2), opened(3)];
  const { asked, front, shown, changed, context } = started(pulls, 't1');
  // On its timeline, in a tab behind, or before Lo has looked at what it saved, nobody does.
  changed('t1');
  shown('t2', true);
  shown('t1', true);
  await Promise.resolve();
  expect(asked).toEqual([]);
  // The tab in front, on its diff, once Lo has looked.
  pulls[0] = opened(1);
  changed('t1');
  await expect.poll(() => asked.length).toBe(1);
  const [first] = asked;
  expect(first).toMatchObject({ login: 'rozed-bot', pull: { number: 1 } });
  expect(first?.limits.keepRequests).toBe(100);
  const { priority, wanted } = first!.asker;
  const now = () => [typeof priority === 'function' ? priority() : priority, wanted()];
  expect(now()).toEqual(['foreground', true]);
  // Another tab comes in front, and its diff comes on screen after.
  front.active = 't3';
  expect(now()).toEqual(['background', true]);
  changed('t3');
  shown('t3', true);
  await expect.poll(() => asked.map(({ pull }) => pull.number)).toEqual([1, 3]);
  // Its tab closes.
  pulls.splice(0, 1);
  changed('t1');
  expect(wanted()).toBe(false);
  await feature.stop?.(context);
});

it('asks for a pull request’s files again as the reader refreshes it with its diff on screen', async () => {
  const head = '1'.repeat(40);
  const { asked, refresh, context } = started([{ ...opened(1), shown: head, latest: head }], 't1');
  void refresh('t1', ['timeline']);
  // Nor for another kind of tab, which has no diff.
  void refresh('t2', ['diff']);
  await Promise.resolve();
  expect(asked).toEqual([]);
  // The refresh doesn't wait for them.
  expect(refresh('t1', ['diff'])).toBeUndefined();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toMatchObject({ login: 'rozed-bot', pull: { number: 1 }, again: true });
  await feature.stop?.(context);
});
