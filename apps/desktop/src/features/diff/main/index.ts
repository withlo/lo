// The diff feature in main: for each pull request's tab, each changed file's versions at the head
// on screen, sent to the window each time they change, their texts on request, and any file whole
// for the whole-file view. The window says once it has drawn the diff, and the tab keeps that head
// on screen.

import type { FilesAsker, GithubClient, ReadPriority } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import { defineFeature, type FeatureContext } from '../../../main/features.ts';
import { github } from '../../accounts/service.ts';
import { comparisons } from '../../revisions/service.ts';
import { settings } from '../../settings/service.ts';
import type { Acting } from '../../tab/contract.ts';
import { tabs, type TabService } from '../../tab/service.ts';
import { contract } from '../contract.ts';
import { layout, whitespace } from '../settings.ts';
import { DiffTab } from './diff.ts';

const diffs = new Map<string, DiffTab>();
/** The tabs whose diff is their view on screen, as the window says. */
const onScreen = new Set<string>();
const unfollow: (() => void)[] = [];

const log = (line: string) => console.error(`diff: ${line}`);

function diffOf(id: string): DiffTab {
  const diff = diffs.get(id);
  if (!diff) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
  return diff;
}

/**
 * How soon whoever's reading needs what `id`'s diff is drawn from: on screen, the diff waits on it.
 * Behind another view of its tab, that's the rest of what the tab shows.
 */
function priorityOf(service: TabService, id: string): ReadPriority {
  if (service.list().active !== id) return 'background';
  return onScreen.has(id) ? 'foreground' : 'next';
}

/** Has `id`'s diff begin on its files, once it's on screen ({@link DiffTab.begin}). */
function begin(service: TabService, id: string): void {
  if (priorityOf(service, id) === 'foreground') diffs.get(id)?.begin();
}

/** Follows pull request `id`'s tab: its diff made the first time, closed as the tab closes. */
function follow(context: FeatureContext<typeof contract>, id: string): void {
  const service = context.use(tabs);
  const info = service.pull(id);
  if (!info) {
    diffs.get(id)?.close();
    diffs.delete(id);
    onScreen.delete(id);
    return;
  }
  let diff = diffs.get(id);
  if (!diff) {
    const access = context.use(github);
    const priority = () => priorityOf(service, id);
    diff = new DiffTab({
      id,
      reads: {
        clone: () => service.clone(id),
        async github<T>(acting: Acting, request: (client: GithubClient) => Promise<T>) {
          if (acting.kind === 'anonymous') return request(access.anonymous);
          const poller = await access.poller(acting.login);
          return poller.readOnce(request, undefined, priority);
        },
        async pullFiles(acting, pull, head, limits, wanted) {
          const asker: FilesAsker = { wanted, priority };
          if (acting.kind === 'anonymous') {
            return access.anonymousPullFiles(pull, head, limits, asker);
          }
          const poller = await access.poller(acting.login);
          return poller.pullFiles(pull, head, limits, asker);
        },
        async beginPullFiles(login, pull, limits, wanted, again) {
          const poller = await access.poller(login);
          poller.beginPullFiles(pull, limits, { wanted, priority }, again);
        },
      },
      publish: (state) => context.publish('state', state),
      drawn: (head) => {
        service.drawn(id, head);
        context.use(comparisons).drawn(id, head);
      },
      log: (line) =>
        log(`${info.repository.owner}/${info.repository.name}#${info.number}: ${line}`),
    });
    diffs.set(id, diff);
  }
  diff.update(info, context.use(comparisons).onScreen(id));
  begin(service, id);
}

export default defineFeature(contract, {
  uses: [tabs, github, settings, comparisons],
  handlers: {
    versions: ({ id }) => diffs.get(id)?.state(),
    texts: ({ id, files, ...listed }) => diffOf(id).texts(listed, files),
    whole: ({ id, at, version, path, large }) => diffOf(id).whole(at, version, path, large),
    drawn({ id, at, compareFrom }) {
      diffOf(id).drawn(at, compareFrom);
    },
    shown({ id, shown }, context) {
      if (shown) onScreen.add(id);
      else onScreen.delete(id);
      begin(context.use(tabs), id);
    },
  },
  start(context) {
    const store = context.use(settings);
    store.declare(layout);
    store.declare(whitespace);
    const service = context.use(tabs);
    unfollow.push(
      service.onPull((id) => follow(context, id)),
      context.use(comparisons).onChange((id) => follow(context, id)),
      // The tab itself reads whether there's been a push.
      service.onRefresh(
        (id, front) => {
          if (front.includes('diff')) diffs.get(id)?.beginAgain();
          return undefined;
        },
        ['diff'],
      ),
    );
    for (const tab of service.list().tabs) if (tab.kind === 'pull') follow(context, tab.id);
  },
  stop() {
    for (const stop of unfollow.splice(0)) stop();
    for (const diff of diffs.values()) diff.close();
    diffs.clear();
  },
});
