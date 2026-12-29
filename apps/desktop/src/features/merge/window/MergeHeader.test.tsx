// @vitest-environment jsdom
// The header's merge status and the panel it opens, with main answered by a stand-in bridge: it
// shows nothing until main says, then "Checking…" until the first read, why it can't check once a
// read failed, and the status as main says it, merged as soon as the merge Lo sent merged; a click
// opens the panel with a row for each reason, whose runs open through main, and the controls of its
// keys, which run through the registry. Its main button names what it merges, dimmed with why as its
// tooltip; auto-merge turns off from a button, and the panel says when that failed. A squash shows
// GitHub's commit text, read as the panel opens, which the reader's own text stands in front of. A
// pull request in a merge queue says its place and when it should merge, as main last read its queue,
// or that it's leaving it; once it left, a banner says so, and the panel's first row says why. One
// ready for a queue says what's ahead of it, read once as the panel opens. Where the pull request sits
// says what its main button merges: a GitHub stack's layers below it too, a chain's bottom layer,
// with the layers it moves, or nothing until the chain is a GitHub stack, which the panel offers while
// the stacks offer it over the tree. The button is busy while the status doesn't say yet. And whether
// your verdict is still to be read, for the review's buttons beside it.

import { handlers, holdRegistry } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import queueKeys from '../../queue/keys.ts';
import type * as StacksShared from '../../stacks/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { InQueue, JobView, MergeState, MergeView, Placement } from '../contract.ts';
import feature from './index.ts';
import { LeftBanner } from './LeftBanner.tsx';
import { MergeHeader } from './MergeHeader.tsx';
import { autoMergeFromPanel, canAutoMerge, turnOffAutoMerge } from './merging.ts';
import { useMergesPast, useReadsVerdict } from './shared.ts';
import { merging, panels } from './store.ts';
import { HEAD, NOW, stateOf } from './test/states.ts';

// The tab on screen, as the tab feature names it: none, unless a test says. And the view of each,
// read as its account unless a test says it isn't yet.
const on = vi.hoisted(() => {
  const tabs = {
    tab: undefined as unknown,
    reading: undefined as true | undefined,
    /** What the header says its state is, before a test says. */
    state: undefined as string | undefined,
    /** Hears each view whose repo is switched to another account. */
    left: undefined as ((view: string) => void) | undefined,
  };
  const view = () => ({
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    reading: tabs.reading,
    header: tabs.state === undefined ? null : { state: tabs.state },
    shown: 'a'.repeat(40),
    newer: null,
  });
  return Object.assign(tabs, { view });
});
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => on.tab,
  pullOf: on.view,
  usePull: on.view,
  onSwitch: ({ leave }: { leave: (view: string) => void }) => {
    on.left = leave;
  },
}));

// The views whose stack the stacks offer to convert to a GitHub stack, standing in for the stacks
// feature, which offers it over the tree too: none, unless a test says.
const offered = vi.hoisted(() => {
  const ids = new Set<string>();
  const listeners = new Set<() => void>();
  return {
    ids,
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // What the offer's element takes: a `notice` scope, whose menu the stacks list.
    props: { ref: () => undefined, 'data-lo-scope': 'notice', onContextMenu: () => undefined },
  };
});
vi.mock('../../stacks/window/shared.ts', async (original) => {
  const { useSyncExternalStore } = await import('react');
  return {
    ...(await original<typeof StacksShared>()),
    useConvertOffer: (tab: PullTab) =>
      useSyncExternalStore(offered.subscribe, () => offered.ids.has(tab.id))
        ? offered.props
        : undefined,
  };
});

/** Has the stacks offer, or not, to convert view `id`'s stack to a GitHub stack. */
function offerConvert(id: string, made: boolean): void {
  act(() => {
    if (made) offered.ids.add(id);
    else offered.ids.delete(id);
    for (const listener of offered.listeners) listener();
  });
}

const RUN = 'https://github.com/rozed-dev/e2e/actions/runs/1';

/** What main says of each view's status, by its id. */
const views = new Map<string, MergeView>();
/** What main says of each view's pull request in a merge queue, by its id. */
const queues = new Map<string, InQueue>();

/** Each time the merge queue was shown, as `gq` shows it. */
let queueShown = 0;

/** Each time the pull request on screen was asked out of its merge queue, as `dd` asks. */
let queueLeft = 0;

/** What main waits on before it answers that it couldn't turn off auto-merge. */
let autoOff: Promise<void> = Promise.resolve();

/** The view whose squash commit text GitHub doesn't say. */
const UNSAID = 't10';

const bridge = installBridge({
  'merge.state': (input) =>
    views.get(String(Reflect.get(Object(input), 'id'))) ?? { kind: 'loading' },
  // The pull request's title, which its author wrote, with characters that turn text around.
  'merge.panel': (input) => {
    if (Reflect.get(Object(input), 'id') === UNSAID) {
      throw new IpcError('unavailable', 'GitHub didn’t answer.');
    }
    return {
      title: 'Fixture M3: ‮squash‬ and merge (#138)',
      message: '* Add ⁦squash.txt⁩',
      head: HEAD,
    };
  },
  'merge.open': () => undefined,
  'merge.sent': () => [],
  'merge.dismiss': () => undefined,
  'merge.queue': (input) =>
    queues.get(String(Reflect.get(Object(input), 'id'))) ?? { place: null, left: null },
  'merge.typed': () => undefined,
  'merge.ahead': () => ({ kind: 'queue', count: 4, atLeast: false, timeToMerge: 1080 }),
  'merge.forgetLeft': () => undefined,
  'merge.autoMergeOff': async () => {
    await autoOff;
    return {
      kind: 'refused',
      refusal: {
        kind: 'failed',
        text: 'GitHub didn’t answer.',
        rules: [],
        until: null,
        newer: null,
      },
    };
  },
});

/** `gq` and `dd`, which the merge queue's feature has, standing in. */
const idle = { run: () => undefined };
const queueCommands = handlers(queueKeys, {
  show: { run: () => void queueShown++ },
  down: idle,
  up: idle,
  open: idle,
  remove: { run: () => void queueLeft++ },
  jump: idle,
  autoMerge: idle,
  nextBranch: idle,
  previousBranch: idle,
  openOnGithub: idle,
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // The window's controls run their commands through the registry its keys go through.
  holdRegistry(createRegistry([...feature.commands, ...queueCommands], 'mac'));
  feature.start?.();
});

// No merge is being sent, nor auto-merge turned off, unless a test says.
beforeEach(() => {
  merging.setState({ jobs: new Map(), seen: new Set(), turningOff: new Set() });
});

function tabOf(id: string, number = 138): PullTab {
  return { id, kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number, title: 't', state: 'open' };
}

/** Puts `tab` on screen, until the test ends. */
function onScreen(tab: PullTab): void {
  on.tab = tab;
  onTestFinished(() => {
    on.tab = undefined;
  });
}

/** Draws `node` on the page, until the test ends. */
function draw(node: ReactNode): HTMLElement {
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

/** Lets what's waiting on main settle, until `done` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !done(); round++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(done()).toBe(true);
}

/** The merge panel, once open: Base UI draws it into the page's root. */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-lo-scope="merge"]');
}

/** A button on the page or in the panel, by what it says. */
function buttonSaying(text: string, within: ParentNode = document): HTMLButtonElement | undefined {
  return [...within.querySelectorAll('button')].find((button) =>
    button.textContent?.includes(text),
  );
}

/** What the window asked main to open for view `id` first, if it asked. */
function pageOpened(id: string): unknown {
  return bridge.calls.find(
    ([channel, input]) => channel === 'merge.open' && Reflect.get(Object(input), 'id') === id,
  )?.[1];
}

/** What a button that does work says now: its label, or while it's busy, what it's doing. */
function showing(button: HTMLElement | undefined): string | undefined {
  return button?.querySelector('span > span:not([aria-hidden])')?.textContent ?? undefined;
}

/** The pull request ready to merge into `e4/gated` that a check and a thread block. */
const GATED = {
  verdict: 'blocked',
  base: 'e4/gated',
  action: { kind: 'notPossible', reason: 'blocked' },
  override: { kind: 'override' },
  blockers: [
    { kind: 'check', check: { name: 'ci', state: 'failed', url: RUN } },
    { kind: 'conversations', unresolved: 1, cutShort: false },
  ],
} satisfies Partial<MergeState>;
const BLOCKED = stateOf(GATED);

it('shows nothing until main says, then opens the panel with each reason', async () => {
  onScreen(tabOf('t1', 148));
  const page = draw(<MergeHeader tab={tabOf('t1', 148)} />);
  expect(page.querySelector('button')).toBeNull();
  act(() => bridge.push('merge.status', { id: 't1', view: { kind: 'known', state: BLOCKED } }));
  const status = page.querySelector('button');
  expect(status?.textContent).toContain('Can’t merge');
  expect(status?.textContent).toContain('1 check failed · 1 unresolved');
  act(() => status?.click());
  await until(() => panel() !== null);
  expect(panel()?.querySelector('h2')?.textContent).toBe('Can’t merge');
  const list = panel()?.querySelector('[role="listbox"]');
  expect(list?.getAttribute('aria-label')).toBe('Reasons');
  const reasons = list?.querySelectorAll('[role="option"]') ?? [];
  expect([...reasons].map((row) => row.getAttribute('data-key'))).toEqual([
    'checks-failed',
    'conversations',
  ]);
  expect(panel()?.textContent).toContain('aaaaaaa into e4/gated as rozed-bot');
  // The threads' reason goes to the next one, and the keys between the reasons are buttons too.
  const threads = panel()?.querySelector('[data-key="conversations"]') ?? undefined;
  expect(threads && buttonSaying('Next thread', threads)).toBeDefined();
  const focused = () => panel()?.querySelector('[data-focused]')?.getAttribute('data-key');
  expect(focused()).toBe('checks-failed');
  act(() => buttonSaying('Next reason', panel() ?? undefined)?.click());
  expect(focused()).toBe('conversations');
  act(() => buttonSaying('Previous reason', panel() ?? undefined)?.click());
  expect(focused()).toBe('checks-failed');
  expect(buttonSaying('Bypass rules…', panel() ?? undefined)).toBeDefined();
  // The main button names the pull request, dimmed, with the reasons as its tooltip.
  expect(primary()?.textContent).toContain('Merge #148');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe(
    '1 required check failed\n1 unresolved thread',
  );
  const run = buttonSaying('Open in browser', panel() ?? undefined);
  act(() => run?.click());
  await until(() => pageOpened('t1') !== undefined);
  expect(pageOpened('t1')).toEqual({ id: 't1', url: RUN });
  // Merged, it's a line that opens nothing, and the panel goes.
  act(() =>
    bridge.push('merge.status', {
      id: 't1',
      view: { kind: 'known', state: stateOf({ verdict: 'merged' }) },
    }),
  );
  expect(page.querySelector('button')).toBeNull();
  expect(page.textContent).toContain('Merged');
  expect(page.textContent).toContain('into main');
  await until(() => panel() === null);
});

it('offers no bypass to an account GitHub won’t let past the rules', async () => {
  onScreen(tabOf('t1', 148));
  const page = draw(<MergeHeader tab={tabOf('t1', 148)} />);
  const below = stateOf({ ...GATED, override: { kind: 'notPossible', reason: 'noPermission' } });
  act(() => bridge.push('merge.status', { id: 't1', view: { kind: 'known', state: below } }));
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.querySelectorAll('[role="option"]')).toHaveLength(2);
  expect(buttonSaying('Bypass rules…', panel() ?? undefined)).toBeUndefined();
});

/** Main says view `t48`'s status is `next`, the tab not `reading` as its account yet, where it isn't. */
function saysOfT48(next: MergeState, reading?: true): void {
  on.reading = reading;
  act(() => bridge.push('merge.status', { id: 't48', view: { kind: 'known', state: next } }));
}

/** How many requests main had on `channel`. */
function asks(channel: string): number {
  return bridge.calls.filter(([each]) => each === channel).length;
}

it('dims what merges, each saying why, until the tab is read as the account its repo was switched to', async () => {
  onScreen(tabOf('t48'));
  onTestFinished(() => {
    on.reading = undefined;
  });
  const page = draw(<MergeHeader tab={tabOf('t48')} />);
  const READY = stateOf();
  const WAITING = stateOf({
    verdict: 'waiting',
    action: { kind: 'notPossible', reason: 'blocked' },
    blockers: [{ kind: 'check', check: { name: 'ci', state: 'running', url: RUN } }],
    auto: { kind: 'on' },
  });
  saysOfT48(READY);
  act(() => page.querySelector('button')?.click());
  await until(() => primary() !== undefined && primary()?.getAttribute('aria-disabled') === null);

  const off = 'Reading as rozed-bot…';
  saysOfT48({ ...READY, readAt: NOW + 1 }, true);
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe(off);
  act(() => primary()?.click());
  expect(asks('merge.confirm')).toBe(0);
  expect(asks('merge.hold')).toBe(0);
  // Nothing else in the panel says why, so a press of the dimmed button does.
  expect(panel()?.querySelector('[role="status"]')?.textContent).toBe(`${off}.`);

  saysOfT48(WAITING);
  expect(canAutoMerge()).toBe(true);
  saysOfT48({ ...WAITING, readAt: NOW + 1 }, true);
  expect(canAutoMerge()).toBe(off);
  // Asked from the banner of a pull request it's watched on, the panel says why.
  const sent = asks('merge.autoMergeOff');
  await act(async () => {
    await turnOffAutoMerge({ id: 't48', owner: 'rozed-dev', repo: 'e2e', number: 138 });
  });
  expect(asks('merge.autoMergeOff')).toBe(sent);
  expect(panel()?.textContent).toContain(off);
});

it('closes the panel as the tab’s repo is switched to another account, and keeps nothing it said', () => {
  act(() => {
    panels.update('t48', (each) => ({
      ...each,
      open: true,
      bypass: { typed: '138', list: undefined, before: undefined },
      ship: true,
      trouble: { title: 'x', reason: 'x', details: undefined },
    }));
    on.left?.('another');
  });
  expect(panels.get('t48').open).toBe(true);
  act(() => on.left?.('t48'));
  expect(panels.get('t48')).toMatchObject({
    open: false,
    bypass: undefined,
    ship: false,
    trouble: undefined,
  });
});

it('asks main for a tab drawn before main said anything', async () => {
  views.set('t2', { kind: 'known', state: stateOf({ verdict: 'queued', position: 2 }) });
  const page = draw(<MergeHeader tab={tabOf('t2')} />);
  await until(() => page.textContent?.includes('Queued, 2nd') ?? false);
  expect(page.querySelector('button')?.textContent).toContain('Queued, 2nd');
});

it('says how it stands as main and GitHub do, never by the state its tab was opened with', () => {
  const tab: PullTab = { ...tabOf('t50'), state: 'merged' };
  onScreen(tab);
  const page = draw(<MergeHeader tab={tab} />);
  act(() => bridge.push('merge.status', { id: 't50', view: { kind: 'known', state: BLOCKED } }));
  expect(page.querySelector('button')?.textContent).toContain('Can’t merge');
  expect(page.textContent).not.toContain('Merged');
});

it('says it’s checking until the first read, and its panel opens saying the same', async () => {
  const page = draw(<MergeHeader tab={tabOf('t7')} />);
  await until(() => page.querySelector('button')?.textContent?.includes('Checking…') === true);
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.textContent).toContain('Checking…');
  expect(panel()?.querySelector('[role="option"]')).toBeNull();
  // Read, the panel open says what was read.
  act(() => bridge.push('merge.status', { id: 't7', view: { kind: 'known', state: BLOCKED } }));
  await until(() => panel()?.textContent?.includes('1 unresolved thread') === true);
  expect(page.querySelector('button')?.textContent).toContain('Can’t merge');
});

it('says it can’t check merge status once a read failed, and its panel says why', async () => {
  views.set('t8', { kind: 'failed', why: 'GitHub didn’t answer.' });
  const page = draw(<MergeHeader tab={tabOf('t8')} />);
  await until(
    () => page.querySelector('button')?.textContent?.includes('Can’t check merge status') === true,
  );
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  // The title says it, and the box only why.
  expect(panel()?.querySelector('h2')?.textContent).toBe('Can’t check merge status');
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toBe('GitHub didn’t answer.');
});

function Reads() {
  return String(useReadsVerdict('t52'));
}

it('has your verdict still to be read until the first read says, or fails', () => {
  const page = draw(<Reads />);
  const says = (view: MergeView) => {
    act(() => bridge.push('merge.status', { id: 't52', view }));
    return page.textContent;
  };
  expect([page.textContent, says({ kind: 'loading' })]).toEqual(['true', 'true']);
  for (const view of [
    { kind: 'known', state: BLOCKED },
    { kind: 'failed', why: 'GitHub didn’t answer.' },
    { kind: 'none', why: 'Sign in to merge' },
  ] satisfies MergeView[]) {
    expect(says(view)).toBe('false');
    says({ kind: 'loading' });
  }
});

function Past() {
  return useMergesPast('t53') ?? 'nothing';
}

it('has a queue merge past your request until it says the pull request is leaving', () => {
  const page = draw(<Past />);
  expect(page.textContent).toBe('nothing');
  act(() => bridge.push('merge.status', { id: 't53', view: queued() }));
  expect(page.textContent).toBe('queue');
  const place = { kind: 'unlisted', partial: false } as const;
  act(() => bridge.push('merge.queued', { id: 't53', queue: { place, left: null } }));
  expect(page.textContent).toBe('nothing');
});

it('says in its line what a read may be missing, and nothing of it on hover', async () => {
  views.set('t13', { kind: 'known', state: stateOf({ partial: true }) });
  const page = draw(<MergeHeader tab={tabOf('t13')} />);
  await until(() => page.querySelector('button') !== null);
  const status = page.querySelector('button');
  expect(status?.textContent).toContain('Ready to merge');
  expect(status?.textContent).toContain('Some rules aren’t shown');
  // Its tooltip is Lo's, and names only the panel it opens: what's missing is on the line.
  expect(status?.hasAttribute('title')).toBe(false);
});

it('says it merged as soon as the merge Lo sent merged, before its status is read again', async () => {
  views.set('t11', { kind: 'known', state: stateOf() });
  const page = draw(<MergeHeader tab={tabOf('t11', 151)} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  const job: JobView = {
    key: '00000000-0000-4000-8000-000000000151',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 151,
    login: 'rozed-bot',
    kind: 'merge',
    method: 'SQUASH',
    base: 'main',
    head: 'a'.repeat(40),
    already: false,
    state: { kind: 'merged' },
    together: null,
  };
  act(() => bridge.push('merge.jobs', job));
  expect(page.querySelector('button')).toBeNull();
  expect(page.textContent).toContain('Merged');
  await until(() => panel() === null);
});

/** Main says tab `id`'s pull request is in merge state `state`. */
const say = (id: string, state: MergeState) =>
  act(() => bridge.push('merge.status', { id, view: { kind: 'known', state } }));

it('has no status for a pull request already merged or closed, and keeps one that merges here', () => {
  onTestFinished(() => {
    on.state = undefined;
  });
  for (const [index, verdict] of (['merged', 'closed'] as const).entries()) {
    on.state = verdict;
    const page = draw(<MergeHeader tab={tabOf(`t20${index}`, 152 + index)} />);
    say(`t20${index}`, stateOf({ verdict }));
    expect(page.textContent).toBe('');
  }
  on.state = 'open';
  const page = draw(<MergeHeader tab={tabOf('t203', 155)} />);
  say('t203', stateOf());
  expect(page.textContent).toContain('Ready to merge');
  on.state = 'merged';
  say('t203', stateOf({ verdict: 'merged' }));
  expect(page.textContent).toContain('Merged');
});

it('reads GitHub’s squash text as the panel opens, without what turns text around, and keeps what the reader typed', async () => {
  views.set('t3', { kind: 'known', state: stateOf({ approvedBy: ['jun-‮park'] }) });
  const page = draw(<MergeHeader tab={tabOf('t3')} />);
  await until(() => page.querySelector('button') !== null);
  expect(page.querySelector('button')?.textContent).toContain('Squash into main');
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.querySelector('input') !== null && panel() !== null);
  await until(() => bridge.calls.some(([channel]) => channel === 'merge.panel'));
  const title = panel()?.querySelector('input');
  await until(() => title?.getAttribute('placeholder') === 'Fixture M3: squash and merge (#138)');
  expect(panel()?.querySelector('textarea')?.getAttribute('placeholder')).toBe('* Add squash.txt');
  expect(panel()?.textContent).toContain('Approved by jun-park');
  expect(panel()?.innerHTML).not.toMatch(/[‪-‮⁦-⁩]/);
  // The fields are a scope of their own, where `Tab` moves between them.
  expect(title?.closest('[data-lo-scope]')?.getAttribute('data-lo-scope')).toBe('commit');
  expect(panel()?.textContent).toContain('Merge commit is off in this repo.');
  act(() => panels.update('t3', (current) => ({ ...current, title: 'Mine' })));
  expect(panel()?.querySelector('input')?.value).toBe('Mine');
});

it('says when it can’t show GitHub’s commit message, and why', async () => {
  views.set(UNSAID, { kind: 'known', state: stateOf() });
  const page = draw(<MergeHeader tab={tabOf(UNSAID)} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.textContent?.includes('Can’t show GitHub’s commit message') === true);
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain('GitHub didn’t answer.');
  expect(panel()?.querySelector('input')?.getAttribute('placeholder')).toBeNull();
});

/** The panel's main button, in its head. */
function primary(): HTMLButtonElement | undefined {
  return panel()?.querySelector<HTMLButtonElement>('[data-lo-main]') ?? undefined;
}

it('dims the main button with why while Lo merges nothing, its words the same', async () => {
  views.set('t12', {
    kind: 'known',
    state: stateOf({ off: { kind: 'offline', cause: { kind: 'offline' } } }),
  });
  const page = draw(<MergeHeader tab={tabOf('t12')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null && primary()?.getAttribute('aria-busy') === null);
  expect(primary()?.textContent).toContain('Merge #138');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe('Offline');
  // The dimmed button says it, and the panel once it's pressed anyway.
  expect(panel()?.textContent).not.toContain('Offline');
  act(() => primary()?.click());
  expect(panel()?.querySelector('[role="status"]')?.textContent).toBe('Offline.');
});

it('turns auto-merge off from its button, once, and says in the panel when it couldn’t', async () => {
  views.set('t9', {
    kind: 'known',
    state: stateOf({
      verdict: 'waiting',
      blockers: [{ kind: 'check', check: { name: 'ci', state: 'running', url: RUN } }],
      autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
      action: { kind: 'notPossible', reason: 'blocked' },
      auto: { kind: 'off' },
      picked: 'MERGE',
    }),
  });
  onScreen(tabOf('t9'));
  const page = draw(<MergeHeader tab={tabOf('t9')} />);
  await until(
    () => page.querySelector('button')?.textContent?.includes('Auto-merge is on') === true,
  );
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.textContent).toContain('Squash · turned on by rozed-bot');
  // It names no other method than the one auto-merge merges with, and has no main button.
  expect(primary()).toBeUndefined();
  expect(panel()?.textContent).not.toContain('Merge commit');
  const off = () => buttonSaying('Turn off auto-merge', panel() ?? undefined);
  expect(off()?.getAttribute('aria-disabled')).toBeNull();
  const answer = Promise.withResolvers<void>();
  autoOff = answer.promise;
  onTestFinished(() => {
    autoOff = Promise.resolve();
  });
  act(() => off()?.click());
  await until(() => off()?.getAttribute('aria-disabled') === 'true');
  expect(canAutoMerge()).toBe('Turning off…');
  answer.resolve();
  await until(() => panel()?.textContent?.includes('Couldn’t turn off auto-merge') === true);
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain('GitHub didn’t answer.');
  expect(off()?.getAttribute('aria-disabled')).toBeNull();
});

/** Lo's write turning auto-merge off for #172, standing as `said`. */
function offJob(said: JobView['state']): JobView {
  return {
    key: '00000000-0000-4000-8000-000000000172',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 172,
    login: 'rozed-bot',
    kind: 'autoMergeOff',
    method: null,
    base: 'main',
    head: 'a'.repeat(40),
    already: false,
    state: said,
    together: null,
  };
}

/** How many times the window asked main to turn auto-merge off. */
function turnOffsSent(): number {
  return bridge.calls.filter(([channel]) => channel === 'merge.autoMergeOff').length;
}

it('says auto-merge is off from the press, and doesn’t turn it off again until the status says so too', async () => {
  const waiting = {
    verdict: 'waiting',
    blockers: [{ kind: 'check', check: { name: 'ci', state: 'running', url: RUN } }],
    action: { kind: 'notPossible', reason: 'blocked' },
  } satisfies Partial<MergeState>;
  views.set('t24', {
    kind: 'known',
    state: stateOf({
      ...waiting,
      autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
      auto: { kind: 'off' },
    }),
  });
  onScreen(tabOf('t24', 172));
  const page = draw(<MergeHeader tab={tabOf('t24', 172)} />);
  const status = () => page.querySelector('button')?.textContent;
  await until(() => status()?.includes('Auto-merge is on') === true);
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  act(() => bridge.push('merge.jobs', offJob({ kind: 'sending' })));
  expect(status()).toContain('Can’t merge yet');
  expect(buttonSaying('Turn off auto-merge', panel() ?? undefined)).toBeUndefined();
  // GitHub said it's off; the status that says so is read after, and comes later.
  act(() => bridge.push('merge.jobs', offJob({ kind: 'autoMergeOff' })));
  expect(status()).toContain('Can’t merge yet');
  expect(canAutoMerge()).toBe('Turning off…');
  // `a` sends nothing meanwhile, and nor does the main button, which waits for what's offered then.
  const before = turnOffsSent();
  await act(async () => {
    autoMergeFromPanel();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  expect(turnOffsSent()).toBe(before);
  expect(primary()?.getAttribute('aria-busy')).toBe('true');
  const off = stateOf({ ...waiting, auto: { kind: 'on' } });
  act(() => bridge.push('merge.status', { id: 't24', view: { kind: 'known', state: off } }));
  expect(primary()?.textContent).toContain('Turn on auto-merge');
  expect(primary()?.getAttribute('aria-busy')).toBeNull();
  expect(canAutoMerge()).toBe(true);
});

it('says what the main button merges, by where the pull request sits', async () => {
  views.set('t14', {
    kind: 'known',
    state: stateOf({ place: { kind: 'stack', stack: 90, below: [136, 137] } }),
  });
  const page = draw(<MergeHeader tab={tabOf('t14')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => (panel()?.querySelectorAll('li').length ?? 0) === 3);
  expect([...(panel()?.querySelectorAll('li') ?? [])].map((row) => row.textContent)).toEqual([
    expect.stringMatching(/#136 Layer 136.*Approved · checks passed/),
    expect.stringContaining('#137 Layer 137'),
    expect.stringContaining('#138'),
  ]);
  expect(panel()?.textContent).toContain('1 commit per layer.');
  expect(primary()?.textContent).toContain('Merge 3 layers');
});

it('offers to convert a chain to a GitHub stack first, and merges nothing until it is one', async () => {
  views.set('t15', {
    kind: 'known',
    state: stateOf({
      place: {
        kind: 'convert',
        offer: 'These PRs share commits but aren’t a GitHub stack. As one, they’d merge together.',
      },
    }),
  });
  offerConvert('t15', true);
  const page = draw(<MergeHeader tab={tabOf('t15')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.textContent?.includes('As one, they’d merge together.') === true);
  expect(buttonSaying('Convert to GitHub stack…', panel() ?? undefined)).toBeDefined();
  // Dismiss, at its line's end, asks where, in the menu the offer over the stack's tree has.
  const offer = panel()?.querySelector('[data-lo-scope="notice"]');
  expect(offer?.querySelector('button[aria-label="Dismiss"]')?.getAttribute('aria-haspopup')).toBe(
    'menu',
  );
  expect(primary()?.textContent).toContain('Merge #138');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe('Convert to GitHub stack first');
});

it('makes the offer to convert only while the stacks make it, and otherwise has nothing and no room in its place', async () => {
  const placement: Placement = {
    kind: 'convert',
    offer: 'These PRs share commits but aren’t a GitHub stack. As one, they’d merge together.',
  };
  views.set('t22', { kind: 'known', state: stateOf({ place: placement }) });
  const page = draw(<MergeHeader tab={tabOf('t22')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  // Turned off, or dismissed for the stack: no offer, and no Dismiss.
  expect(panel()?.textContent).not.toContain('As one, they’d merge together.');
  expect(buttonSaying('Convert to GitHub stack…', panel() ?? undefined)).toBeUndefined();
  expect(panel()?.querySelector('button[aria-label="Dismiss"]')).toBeNull();
  // It still merges nothing until the chain is a GitHub stack, and says so on its main button.
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe('Convert to GitHub stack first');
  // Offered, as when Settings turns it on again, it's there; dismissed over the tree, it goes.
  offerConvert('t22', true);
  await until(() => panel()?.textContent?.includes('As one, they’d merge together.') === true);
  expect(panel()?.querySelector('[data-lo-scope="notice"]')).not.toBeNull();
  offerConvert('t22', false);
  await until(() => panel()?.textContent?.includes('As one, they’d merge together.') === false);
  expect(panel()?.querySelector('button[aria-label="Dismiss"]')).toBeNull();
});

it('gives the panel focus as its offer to convert leaves with focus in it, as once it’s dismissed there', async () => {
  views.set('t23', {
    kind: 'known',
    state: stateOf({
      place: {
        kind: 'convert',
        offer: 'These PRs share commits but aren’t a GitHub stack. As one, they’d merge together.',
      },
    }),
  });
  offerConvert('t23', true);
  const page = draw(<MergeHeader tab={tabOf('t23')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.querySelector('button[aria-label="Dismiss"]') != null);
  panel()?.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')?.focus();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Dismiss');
  offerConvert('t23', false);
  await act(async () => {
    await Promise.resolve();
  });
  // In the panel, and not in the offer, which takes no focus as it goes.
  expect(document.activeElement?.closest('[data-lo-scope="merge"]')).toBe(panel());
  expect(document.activeElement?.closest('[inert]')).toBeNull();
});

it('says which layers a chain’s bottom one moves, and why it can’t be a GitHub stack', async () => {
  views.set('t16', {
    kind: 'known',
    state: stateOf({
      place: {
        kind: 'chain',
        into: 'main',
        above: [139, 140],
        reasons: ['This repo has no stacks.'],
      },
    }),
  });
  const page = draw(<MergeHeader tab={tabOf('t16')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.textContent?.includes('Move #139 onto main.') === true);
  expect(panel()?.textContent).toContain('Merge #138 into main.');
  expect(panel()?.textContent).toContain('Move #140 onto main.');
  expect(panel()?.textContent).toContain(
    'The layers above move once it has merged, while Lo is open.',
  );
  expect(panel()?.textContent).toContain('Can’t convert to GitHub stack');
  expect(panel()?.textContent).toContain('This repo has no stacks.');
  expect(primary()?.textContent).toContain('Merge #138');
  expect(primary()?.getAttribute('aria-disabled')).toBeNull();
});

it('says why it can’t merge where it sits, with the pull request on GitHub a click away', async () => {
  const why = 'Lo can’t read the GitHub stack #138 is in.';
  views.set('t21', {
    kind: 'known',
    state: stateOf({ place: { kind: 'refused', why, again: false } }),
  });
  const page = draw(<MergeHeader tab={tabOf('t21')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.textContent?.includes(why) === true);
  expect(panel()?.querySelector('h2')?.textContent).toBe('Can’t merge');
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toBe(why);
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe(why);
  act(() => buttonSaying('Open on GitHub', panel() ?? undefined)?.click());
  await until(() => pageOpened('t21') !== undefined);
  expect(pageOpened('t21')).toEqual({
    id: 't21',
    url: 'https://github.com/rozed-dev/e2e/pull/138',
  });
});

/** Main says view `id`'s pull request sits so now. */
function placed(id: string, place: Placement | null): void {
  act(() =>
    bridge.push('merge.status', { id, view: { kind: 'known', state: stateOf({ place }) } }),
  );
}

it('is busy checking what merges with it until Lo knows, saying nothing of it', async () => {
  views.set('t19', { kind: 'known', state: stateOf({ place: null }) });
  onScreen(tabOf('t19'));
  const page = draw(<MergeHeader tab={tabOf('t19')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => primary()?.getAttribute('aria-busy') === 'true');
  expect(showing(primary())).toBe('Checking…');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  // Still being looked up, as while Lo lists the open pull requests again.
  placed('t19', { kind: 'refused', why: 'Checking stack · 3 branches left', again: true });
  expect(showing(primary())).toBe('Checking…');
  expect(panel()?.querySelector('[role="alert"]')).toBeNull();
  placed('t19', { kind: 'stack', stack: 90, below: [137] });
  expect(primary()?.getAttribute('aria-busy')).toBeNull();
  expect(primary()?.textContent).toContain('Merge 2 layers');
});

it('says anew what merges with it as its status does, and why it can’t from there', async () => {
  views.set('t20', {
    kind: 'known',
    state: stateOf({ place: { kind: 'chain', into: 'main', above: [139], reasons: [] } }),
  });
  onScreen(tabOf('t20'));
  const page = draw(<MergeHeader tab={tabOf('t20')} />);
  await until(() => page.querySelector('button') !== null);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.textContent?.includes('Move #139 onto main.') === true);
  expect(primary()?.getAttribute('aria-disabled')).toBeNull();
  placed('t20', { kind: 'refused', why: 'Merge #137 first', again: false });
  expect(panel()?.textContent).not.toContain('Move #139 onto main.');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe('Merge #137 first');
});

/** Into `e4/queued`, whose queue squashes, 2nd as GitHub last said. */
function queued(change: Partial<MergeState> = {}): MergeView {
  return {
    kind: 'known',
    state: stateOf({
      verdict: 'queued',
      position: 2,
      base: 'e4/queued',
      action: { kind: 'notPossible', reason: 'queued' },
      queue: { required: true, method: 'SQUASH' },
      ...change,
    }),
  };
}

/** How many times the window asked main what's ahead in a queue. */
function aheadAsked(): number {
  return bridge.calls.filter(([channel]) => channel === 'merge.ahead').length;
}

it('says a queued pull request’s place and when it should merge, with the queue a key away', async () => {
  views.set('t4', queued());
  queues.set('t4', {
    place: {
      kind: 'listed',
      position: 3,
      state: 'AWAITING_CHECKS',
      timeToMerge: 720,
      failed: [],
      partial: false,
    },
    left: null,
  });
  const page = draw(<MergeHeader tab={tabOf('t4', 169)} />);
  await until(() => page.textContent?.includes('merges in about 12 min') ?? false);
  expect(page.querySelector('button')?.textContent).toContain('Queued, 3rd');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.textContent).toContain('In the merge queue for e4/queued · 3rd');
  expect(panel()?.textContent).toContain('Squash, set by the merge queue');
  // It leaves the queue from here too, by the queue's own key.
  const leave = buttonSaying('Remove from merge queue…', panel() ?? undefined);
  expect(leave?.textContent).toContain('dd');
  act(() => leave?.click());
  expect(queueLeft).toBe(1);
  const see = buttonSaying('Merge queue', panel() ?? undefined);
  expect(see?.textContent).toContain('gq');
  act(() => see?.click());
  expect(queueShown).toBe(1);
  expect(panels.get('t4').open).toBe(false);
});

it('says one whose checks failed in the queue is leaving it, and once it left, why, in the panel', async () => {
  views.set('t5', queued());
  const page = draw(
    <>
      <LeftBanner tab={tabOf('t5', 134)} />
      <MergeHeader tab={tabOf('t5', 134)} />
    </>,
  );
  await until(() => page.querySelector('button') !== null);
  const failed = { name: 'ci', state: 'failed', url: RUN } as const;
  act(() =>
    bridge.push('merge.queued', {
      id: 't5',
      queue: {
        place: {
          kind: 'listed',
          position: 4,
          state: 'UNMERGEABLE',
          timeToMerge: null,
          failed: [failed],
          partial: false,
        },
        left: null,
      },
    }),
  );
  expect(page.textContent).toContain('Leaving merge queue');
  expect(page.textContent).toContain('ci failed');
  // The queue no longer lists it, and its status hasn't caught up: it left, never its old place.
  act(() =>
    bridge.push('merge.queued', {
      id: 't5',
      queue: { place: { kind: 'unlisted', partial: false }, left: null },
    }),
  );
  expect(page.querySelector('button')?.textContent).toContain('Left merge queue');
  expect(page.querySelector('button')?.textContent).not.toContain('Queued');
  const blocked = stateOf({
    verdict: 'blocked',
    base: 'e4/queued',
    action: { kind: 'notPossible', reason: 'blocked' },
    queue: { required: true, method: 'SQUASH' },
  });
  act(() => {
    bridge.push('merge.status', { id: 't5', view: { kind: 'known', state: blocked } });
    bridge.push('merge.queued', {
      id: 't5',
      queue: {
        place: null,
        left: { at: NOW, why: { kind: 'failedChecks', checks: [failed] }, partial: false },
      },
    });
  });
  // The banner says it left, in a line; the panel says why.
  expect(page.textContent).toContain('#134 left the merge queue');
  expect(page.textContent).not.toContain('ci failed');
  const open = buttonSaying('Merge panel', page);
  expect(open?.textContent).toContain('m');
  act(() => open?.click());
  await until(() => panel() !== null);
  const first = panel()?.querySelector('[role="option"]');
  expect(first?.getAttribute('data-key')).toBe('left');
  expect(first?.textContent).toContain('Left merge queue');
  expect(first?.textContent).toContain('1 check failed in the merge queue.');
  act(() => page.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')?.click());
  expect(page.textContent).not.toContain('left the merge queue');
  await until(() => bridge.calls.some(([channel]) => channel === 'merge.forgetLeft'));
});

it('reads what’s ahead in the queue one ready for it would join, once, as the panel opens', async () => {
  views.set('t6', {
    kind: 'known',
    state: stateOf({
      action: { kind: 'enqueue', method: 'MERGE' },
      queue: { required: true, method: 'MERGE' },
    }),
  });
  const page = draw(<MergeHeader tab={tabOf('t6')} />);
  await until(() => page.textContent?.includes('Ready for merge queue') ?? false);
  expect(aheadAsked()).toBe(0);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.textContent?.includes('4 ahead') ?? false);
  expect(panel()?.textContent).toContain(
    'Merge commit, set by the merge queue · 4 ahead · merges in about 18 min',
  );
  expect(aheadAsked()).toBe(1);
  expect(buttonSaying('Merge queue', panel() ?? undefined)).toBeDefined();
  expect(primary()?.textContent).toContain('Add to merge queue');
  // The queue does the waiting: there's no auto-merge to turn on.
  const others = [...(panel()?.querySelectorAll('button') ?? [])].filter(
    (each) => each !== primary(),
  );
  expect(others.map((each) => each.textContent).join(' ')).not.toContain('auto-merge');
});
