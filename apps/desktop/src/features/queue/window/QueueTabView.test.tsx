// @vitest-environment jsdom
// A merge queue's tab, drawn from what main said of it: the queue's settings and the branches it
// can show, its entries with those tested together grouped, those waiting to join, those Lo saw
// leave with why, and what stands in for the queue when the branch has none, a read failed, or
// GitHub left part of it out; each row's `⋯`, what's at work in its place, and what went wrong
// under it; and the status bar's hints, which run what they name.

import { findScope, holdRegistry, menuSections, scopeTarget, type Registry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { notice } from '../../../window/commands/notices.tsx';
import { createRegistry } from '../../../window/commands/registry.ts';
import { explain } from '../../../window/explain.ts';
import { installBridge, type FakeBridge } from '../../../window/test/bridge.ts';
import type { QueueTab } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { Acted, Entry, QueueRead, QueueState } from '../contract.ts';
import { acting, canAct, canAutoMerge, problemKey } from './acting.ts';
import { canStepBranch, stepBranch } from './actions.ts';
import feature from './index.ts';
import { dropTurns, QueueTabView } from './QueueTabView.tsx';
import { focusedRows, forgetQueue, showQueue } from './store.ts';

// The tab on screen, as the tab feature names it: the queue's, unless a test says.
const on = vi.hoisted(() => ({
  tab: undefined as unknown,
  switched: [] as ((id: string) => void)[],
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => on.tab,
  onTabSwitch: (listener: (id: string) => void) => on.switched.push(listener),
}));

const TAB: QueueTab = {
  id: 'q',
  kind: 'queue',
  owner: 'rozed-dev',
  repo: 'e2e',
  branch: 'e4/queued',
  login: 'rozed-bot',
};

let bridge: FakeBridge;
let registry: Registry;

/** How main answers turning auto-merge off: as a test says, else that it's off. */
let turningOff: () => Promise<Acted> = () => Promise.resolve({ kind: 'autoMergeOff' });

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom lays nothing out, so it has nothing to scroll a row into view in.
  Element.prototype.scrollIntoView = () => undefined;
  registry = createRegistry(feature.commands, 'mac');
  // The tab's buttons run their commands through it, as the window's keys do.
  holdRegistry(registry);
  bridge = installBridge({
    'queue.state': () => undefined,
    'queue.show': () => 'q',
    'queue.look': () => ({ read: undefined, failed: undefined }),
    'queue.open': () => 'pull',
    'queue.plan': () => ({ kind: 'refused', why: '' }),
    'queue.autoMergeOff': () => turningOff(),
    'tab.openExternal': () => undefined,
  });
  feature.start?.();
});

beforeEach(() => {
  on.tab = TAB;
  turningOff = () => Promise.resolve({ kind: 'autoMergeOff' });
});

afterEach(() => {
  act(() => {
    forgetQueue(TAB.id);
    focusedRows.set(TAB.id, undefined);
    acting.setState({ dialog: undefined, working: new Map(), problems: new Map() });
  });
  bridge.calls.length = 0;
});

function entry(position: number, number: number, extra: Partial<Entry> = {}): Entry {
  return {
    position,
    number,
    title: `Fixture M4: ${number}`,
    url: `https://github.com/rozed-dev/e2e/pull/${number}`,
    author: 'rozed-bot',
    authorType: 'User',
    state: 'AWAITING_CHECKS',
    enqueuedAt: Date.now() - 60_000,
    timeToMerge: null,
    yours: true,
    queuedByYou: true,
    head: 'a'.repeat(40),
    testedTogether: false,
    stack: null,
    ...extra,
  };
}

function stateOf(read: QueueRead, extra: Partial<QueueState> = {}): QueueState {
  return {
    id: TAB.id,
    branch: TAB.branch,
    branches: [
      { name: 'e4/queued', count: 3 },
      { name: 'merge/4/base', count: null },
    ],
    branchesKnown: true,
    read,
    readAt: Date.now(),
    failure: null,
    away: false,
    ...extra,
  };
}

/** When the queue below was read: once, so the time between two of its times is exact. */
const READ = Date.now();

const QUEUE: QueueRead = {
  kind: 'queue',
  url: 'https://github.com/rozed-dev/e2e/queue/e4/queued',
  method: 'squash',
  groups: 5,
  nextMerge: null,
  admin: true,
  entries: [
    entry(1, 150, { testedTogether: true }),
    entry(2, 151, { testedTogether: true }),
    entry(3, 152, { state: 'QUEUED' }),
  ],
  more: 0,
  leftOut: false,
  waiting: [
    {
      number: 153,
      title: 'Fixture M4: waiting',
      url: 'https://github.com/rozed-dev/e2e/pull/153',
      author: 'rozed-bot',
      authorType: 'User',
      yours: true,
      head: 'b'.repeat(40),
      review: null,
      checks: 'running',
    },
  ],
  waitingCutShort: false,
  left: [
    {
      number: 154,
      title: 'Fixture M4: queued, fails in the queue',
      url: 'https://github.com/rozed-dev/e2e/pull/154',
      at: READ - 5 * 60_000,
      enqueuedAt: READ - 28 * 60_000,
      why: {
        kind: 'failedChecks',
        checks: [{ name: 'ci', url: 'https://github.com/rozed-dev/e2e/actions/runs/1' }],
      },
      partial: false,
    },
    {
      number: 149,
      title: 'Fixture M4: gone',
      url: 'https://github.com/rozed-dev/e2e/pull/149',
      at: READ - 60 * 60_000,
      enqueuedAt: null,
      why: { kind: 'unknown' },
      partial: true,
    },
  ],
};

function render(): HTMLElement {
  const host = document.createElement('div');
  // Where its details are put in the page.
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<QueueTabView tab={TAB} />));
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

const rowsIn = (host: HTMLElement) =>
  [...host.querySelectorAll('[role="row"][data-key]')].map((row) => row.getAttribute('data-key'));

/** Lets what's waiting settle, until `done` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !done(); round++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(done()).toBe(true);
}

/** A button's words, without its key, or its name where it has no words. */
function wordsOf(button: Element): string {
  const label = button.getAttribute('aria-label');
  if (label !== null) return label;
  const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent?.trim()) return node.textContent;
  }
  return '';
}

/** The buttons in the row `key`, by their words. */
function buttonsIn(host: HTMLElement, key: string): string[] {
  return [...(host.querySelector(`[data-key="${key}"]`)?.querySelectorAll('button') ?? [])].map(
    wordsOf,
  );
}

/** The button in `within` whose words start with `label`. */
function buttonOf(
  within: Element | null | undefined,
  label: string,
): HTMLButtonElement | undefined {
  return [...(within?.querySelectorAll('button') ?? [])].find((each) =>
    each.textContent.startsWith(label),
  );
}

function calls(channel: string): unknown[] {
  return bridge.calls.filter(([each]) => each === channel).map(([, input]) => input);
}

/** Who a head's button says the tab acts as. */
const account = (head: Element | null) =>
  head?.querySelector('button[aria-haspopup="menu"]')?.getAttribute('aria-label');

describe('a merge queue’s tab', () => {
  it('names the repository, the branch, the queue’s settings, the branches and the account', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    const header = host.querySelector('header');
    expect(header?.textContent).toContain('Merge queue');
    expect(header?.textContent).toContain('rozed-dev/e2e into');
    expect(header?.textContent).toContain('e4/queued');
    expect(header?.textContent).toContain('Squash · groups of up to 5');
    expect(account(header)).toBe('as rozed-bot');
    const tabs = [...(header?.querySelectorAll('[role="tab"]') ?? [])];
    expect(tabs.map((each) => each.textContent)).toEqual(['e4/queued3', 'merge/4/base']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('lists the entries, those tested together in a group, then those waiting to join, then those that left', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    expect(rowsIn(host)).toEqual([
      'queued-150',
      'queued-151',
      'queued-152',
      'waiting-153',
      'left-154',
      'left-149',
    ]);
    const group = host.querySelector(
      '[role="rowgroup"][aria-label="Testing together, 2 pull requests"]',
    );
    expect(group?.querySelectorAll('[data-key]')).toHaveLength(2);
    const joining = host.querySelector('[role="rowgroup"][aria-label="Waiting to join"]');
    expect(joining?.textContent).toContain('Auto-merge is on');
    expect(joining?.textContent).toContain('checks running');
    expect(host.querySelector('footer')?.textContent).toContain('Checked just now');
  });

  it('says why each that left did, its failed check’s run opening on GitHub', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    const left = host.querySelector('[role="rowgroup"][aria-label="Left"]');
    const failed = left?.querySelector('[data-key="left-154"]');
    expect(failed?.textContent).toContain('Left 5 min ago · ci failed');
    expect(failed?.textContent).toContain('Checks failed');
    expect(failed?.textContent).toContain('23 min');
    const unknown = left?.querySelector('[data-key="left-149"]');
    expect(unknown?.textContent).toContain('Left 1 h ago');
    expect(unknown?.textContent).not.toContain('GitHub');
    act(() => buttonOf(failed, 'ci')?.click());
    expect(bridge.calls).toContainEqual([
      'tab.openExternal',
      { url: 'https://github.com/rozed-dev/e2e/actions/runs/1' },
    ]);
  });

  it('switches branch from the header, through main', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    const other = [...host.querySelectorAll('[role="tab"]')].find((each) =>
      each.textContent.startsWith('merge/4/base'),
    );
    act(() => {
      other?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(bridge.calls).toContainEqual(['queue.show', { id: 'q', branch: 'merge/4/base' }]);
  });

  it('says GitHub left part of the queue out, counting down to the next read, never that it’s empty', async () => {
    act(() =>
      showQueue(
        stateOf({ ...QUEUE, url: null, entries: [], waiting: [], left: [], leftOut: true }),
      ),
    );
    const host = render();
    expect(host.textContent).toContain('Can’t show the whole queue');
    expect(host.textContent).toContain('GitHub left part of it out. Retrying in 20 s');
    expect(host.textContent).not.toContain('No pull requests in the queue');
    act(() => buttonOf(host.querySelector('[data-lo-page-body]'), 'Try now')?.click());
    await until(() => calls('queue.look').length === 1);
    expect(calls('queue.look')).toEqual([{ id: 'q' }]);
  });

  it('says why the last check failed in a red item after when it was checked, the queue left as it is, with GitHub’s words behind Details', async () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    expect(host.querySelector('footer [data-ball]')).toBeNull();
    expect(host.querySelector('footer')?.textContent).not.toContain('rozed-bot');
    const before = rowsIn(host);
    act(() =>
      showQueue(
        stateOf(QUEUE, {
          failure: {
            message: 'HTTP 502',
            reason: 'GitHub returned an error.',
            retryAt: Date.now() + 40_000,
          },
        }),
      ),
    );
    expect(rowsIn(host)).toEqual(before);
    expect(host.querySelector('[data-lo-page-body] [role="alert"]')).toBeNull();
    const bar = host.querySelector('footer');
    expect(bar?.textContent).toMatch(/^Checked just nowMerge queue/);
    const item = buttonOf(bar, 'Merge queue');
    expect(item?.querySelector('[data-ball]')?.getAttribute('data-ball')).toBe('failed');
    act(() => item?.click());
    const details = document.body.querySelector('[role="dialog"]');
    const alert = details?.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Can’t check the merge queue');
    expect(alert?.textContent).toContain('GitHub returned an error. Retrying in 40 s');
    expect(alert?.textContent).not.toContain('502');
    expect(buttonOf(details, 'Details')).toBeDefined();
    act(() => buttonOf(details, 'Try now')?.click());
    await until(() => calls('queue.look').length === 1);
    expect(calls('queue.look')).toEqual([{ id: 'q' }]);
    act(() => showQueue(stateOf(QUEUE)));
    expect(buttonOf(host.querySelector('footer'), 'Merge queue')).toBeUndefined();
  });

  it('says GitHub gave no answer in its chip, whatever it shows, and in no item', async () => {
    act(() =>
      showQueue(
        stateOf(
          { kind: 'none' },
          {
            failure: {
              message: 'getaddrinfo ENOTFOUND api.github.com',
              reason: 'Offline.',
              cause: { kind: 'offline' },
              retryAt: Date.now() + 40_000,
            },
          },
        ),
      ),
    );
    const host = render();
    expect(host.querySelector('[data-lo-empty] p')?.textContent).toBe(
      'e4/queued has no merge queue',
    );
    expect(host.querySelector('footer [data-ball]')).toBeNull();
    const chip = buttonOf(host.querySelector('header'), 'Offline');
    act(() => chip?.click());
    const details = document.body.querySelector('[role="dialog"]');
    expect(details?.textContent).toContain('Offline. Retrying in 40 s');
    act(() => buttonOf(details, 'Try now')?.click());
    await until(() => calls('queue.look').length === 1);
  });

  it('keeps its head, and fills its body with why, when the queue was never read', () => {
    act(() =>
      showQueue(
        stateOf(
          { kind: 'reading' },
          {
            readAt: null,
            failure: {
              message: 'getaddrinfo ENOTFOUND api.github.com',
              reason: 'Offline.',
              cause: { kind: 'offline' },
              retryAt: null,
            },
          },
        ),
      ),
    );
    const host = render();
    const header = host.querySelector('header');
    expect(header?.textContent).toContain('rozed-dev/e2e into');
    expect(account(header)).toBe('as rozed-bot');
    // Said once, by the problem in the body.
    expect(buttonOf(header, 'Offline')).toBeUndefined();
    expect(host.querySelector('footer [data-ball]')).toBeNull();
    const alert = host.querySelector('[data-lo-page-body] [role="alert"]');
    expect(alert?.textContent).toContain('Can’t check the merge queue');
  });

  it('offers to sign in again when the queue’s account is signed out', () => {
    act(() =>
      showQueue(
        stateOf(QUEUE, {
          away: true,
          failure: { message: 'rozed-bot is signed out.', retryAt: null },
        }),
      ),
    );
    const host = render();
    act(() => buttonOf(host.querySelector('footer'), 'Merge queue')?.click());
    const details = document.body.querySelector('[role="dialog"]');
    expect(details?.textContent).toContain('rozed-bot is signed out.');
    expect(buttonOf(details, 'Sign in again')).toBeDefined();
  });

  it('says why GitHub gave no answer by its cause, where main has no words for it', async () => {
    const failure = {
      message: 'net::ERR_CERT_AUTHORITY_INVALID',
      cause: { kind: 'certificate' },
      retryAt: Date.now() + 40_000,
    } as const;
    act(() => showQueue(stateOf(QUEUE, { failure })));
    const host = render();
    act(() => host.querySelector<HTMLElement>('header button[aria-haspopup="dialog"]')?.click());
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      `${explain({ kind: 'certificate' })} Retrying in 40 s`,
    );
    act(() => showQueue(stateOf({ kind: 'reading' }, { readAt: null, failure })));
    expect(host.querySelector('[data-lo-page-body] [role="alert"]')?.textContent).toContain(
      `${explain({ kind: 'certificate' })} Retrying in 40 s`,
    );
  });

  it('holds the switch’s row until its branches are known, and moves nothing it drew as they come or go', () => {
    const one = [{ name: 'e4/queued', count: 3 }];
    const two = [...one, { name: 'main', count: 1 }];
    const host = render();
    // The row: there with the switch, or held for it, or not there.
    const row = () => {
      const head = host.querySelector('header');
      if (head?.querySelector('[role="tablist"]')) return 'switch';
      return head?.querySelector('[data-lo-page-tools]') ? 'held' : 'none';
    };
    const show = (read: QueueRead, branches: typeof one, branchesKnown: boolean) =>
      act(() => showQueue(stateOf(read, { branches, branchesKnown, readAt: null })));
    expect(row()).toBe('held');
    // Known to be one before anything is read: no row, then nor with what's read.
    show({ kind: 'reading' }, one, false);
    expect(row()).toBe('held');
    show({ kind: 'reading' }, one, true);
    expect(row()).toBe('none');
    show(QUEUE, one, true);
    expect(row()).toBe('none');
    // Others come by themselves: the table stays where it is, and the keys step through none of them.
    show(QUEUE, two, true);
    expect(row()).toBe('none');
    expect(canStepBranch()).toBe('');
    void stepBranch(1);
    expect(calls('queue.show')).toEqual([]);
    // Read again from nothing, not known till after it's read: held, and the switch comes in it.
    show({ kind: 'reading' }, one, false);
    show(QUEUE, one, false);
    expect(row()).toBe('held');
    expect(canStepBranch()).toBe('No other branch has a merge queue');
    show(QUEUE, two, true);
    expect(row()).toBe('switch');
    expect(canStepBranch()).toBe(true);
    void stepBranch(1);
    expect(calls('queue.show')).toEqual([{ id: 'q', branch: 'main' }]);
    // Those others go: the row stays.
    show(QUEUE, one, true);
    expect(row()).toBe('held');
    show({ kind: 'none' }, one, true);
    expect(row()).toBe('none');
  });

  it('cuts a long branch in its middle, in its facts and in the switch, which still name it whole', () => {
    const long = 'release/2026-11-a-very-long-branch-name-indeed';
    act(() =>
      showQueue(
        stateOf(QUEUE, {
          branches: [
            { name: 'e4/queued', count: 3 },
            { name: long, count: 1 },
          ],
        }),
      ),
    );
    const host = render();
    const tab = [...host.querySelectorAll('[role="tab"]')][1];
    expect(tab?.textContent).toMatch(/^release\/20…/);
    expect(tab?.getAttribute('aria-label')).toBe(`${long} 1`);
  });

  it('says more are waiting to join when GitHub listed only some', () => {
    act(() => showQueue(stateOf({ ...QUEUE, waitingCutShort: true })));
    const host = render();
    expect(host.textContent).toContain('More pull requests are waiting to join.');
  });

  it('keeps focus on the page as the table goes for a branch with no queue, so its keys still work', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    const grid = host.querySelector<HTMLElement>('[role="grid"]');
    act(() => grid?.focus());
    expect(document.activeElement).toBe(grid);
    act(() => showQueue(stateOf({ kind: 'none' }, { branch: 'merge/4/base' })));
    expect(document.activeElement).toBe(host.querySelector('[data-lo-scope="queue"]'));
  });

  it('waits for the queue, asking main what it has, when it has heard nothing yet', () => {
    const host = render();
    const body = host.querySelector('[data-lo-page-body]');
    expect(body?.getAttribute('aria-busy')).toBe('true');
    expect(body?.querySelector('[role="status"]')).not.toBeNull();
    const header = host.querySelector('header');
    expect(header?.textContent).toContain('Merge queue');
    expect(account(header)).toBe('as rozed-bot');
    expect(header?.querySelector('.skeleton')).not.toBeNull();
    expect(host.querySelector('footer')?.textContent).not.toContain('Checked');
    expect(bridge.calls).toContainEqual(['queue.state', { id: 'q' }]);
  });
});

describe('a row’s actions', () => {
  it('has a shy `⋯` at every row’s end, and none of the row’s actions as buttons of its own', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    for (const [key, number] of [
      ['queued-150', 150],
      ['queued-151', 151],
      ['waiting-153', 153],
      ['left-149', 149],
    ] as const) {
      expect(buttonsIn(host, key)).toEqual([`More actions for #${number}`]);
      const more = host.querySelector(`[data-key="${key}"] button`);
      // It shows on its row under the pointer, the keyboard's row, and with focus in it.
      expect(more?.closest('.shy')).not.toBeNull();
      expect(more?.closest('[data-shy-scope]')?.getAttribute('data-key')).toBe(key);
    }
  });

  it('asks about a removal from its menu in the queue’s dialog', async () => {
    act(() => showQueue(stateOf(QUEUE)));
    render();
    act(() => void registry.run('queue.remove', { kind: 'row', row: 'queued-152' }));
    expect(acting.getState().dialog?.sketch).toMatchObject({ kind: 'remove', number: 152 });
    await until(() => calls('queue.plan').length === 1);
    expect(calls('queue.plan')).toEqual([{ id: 'q', number: 152, kind: 'remove' }]);
  });

  it('turns auto-merge off from a waiting row’s menu, saying so in place of its `⋯` meanwhile, and a toast says it went', async () => {
    let answer: ((acted: Acted) => void) | undefined;
    turningOff = () => new Promise((resolve) => (answer = resolve));
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    const row = () => host.querySelector('[data-key="waiting-153"]');
    act(() => void registry.run('queue.autoMerge', { kind: 'row', row: 'waiting-153' }));
    await until(() => calls('queue.autoMergeOff').length === 1);
    expect(calls('queue.autoMergeOff')).toEqual([{ id: 'q', as: 'rozed-bot', number: 153 }]);
    await until(() => row()?.textContent.includes('Turning off…') === true);
    expect(buttonsIn(host, 'waiting-153')).toEqual([]);
    await act(async () => answer?.({ kind: 'autoMergeOff' }));
    await until(() => buttonsIn(host, 'waiting-153').length === 1);
    expect(row()?.textContent).not.toContain('Turning off…');
    expect(notice()).toMatchObject({ title: 'Turned off auto-merge for #153', done: true });
  });

  it('says under its row why auto-merge didn’t go off, and tries again from there', async () => {
    turningOff = () =>
      Promise.resolve({ kind: 'refused', why: 'GitHub returned an error.', details: 'HTTP 502' });
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    act(() => void registry.run('queue.autoMerge', { kind: 'row', row: 'waiting-153' }));
    await until(() => host.querySelector('[role="alert"]') !== null);
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Couldn’t turn off auto-merge');
    expect(alert?.textContent).toContain('GitHub returned an error.');
    turningOff = () => Promise.resolve({ kind: 'autoMergeOff' });
    act(() => buttonOf(host.querySelector('[role="grid"]'), 'Try again')?.click());
    await until(() => calls('queue.autoMergeOff').length === 2);
    await until(() => host.querySelector('[role="alert"]') === null);
  });

  it('run by a key on a row scrolled out of sight, bring it back, and the next runs', async () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    act(() => focusedRows.set(TAB.id, 'queued-152'));
    const row = host.querySelector<HTMLElement>('[data-key="queued-152"]')!;
    const pane = row.closest<HTMLElement>('.overflow-auto')!;
    pane.style.overflowY = 'auto';
    Object.defineProperty(pane, 'clientHeight', { value: 400 });
    Object.defineProperty(pane, 'scrollHeight', { value: 900 });
    pane.scrollTop = 300;
    pane.getBoundingClientRect = () => DOMRect.fromRect({ y: 0, width: 700, height: 400 });
    row.getBoundingClientRect = () =>
      DOMRect.fromRect({ y: 100 - pane.scrollTop, width: 700, height: 40 });
    Reflect.set(row, 'getClientRects', () => [row.getBoundingClientRect()]);
    const press = () => {
      act(() => void registry.run('queue.open', scopeTarget(findScope(row)), undefined, true));
    };
    press();
    expect(pane.scrollTop).toBe(100);
    expect(calls('queue.open')).toEqual([]);
    press();
    await until(() => calls('queue.open').length === 1);
    expect(calls('queue.open')).toEqual([{ id: 'q', number: 152 }]);
  });

  it('opens a row’s pull request on a double click', async () => {
    act(() => showQueue(stateOf(QUEUE)));
    const host = render();
    const row = host.querySelector('[data-key="queued-151"] [role="gridcell"]');
    act(() => {
      row?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    await until(() => calls('queue.open').length === 1);
    expect(calls('queue.open')).toEqual([{ id: 'q', number: 151 }]);
  });
});

/** The status bar's buttons, each with why it's dimmed, if it is. */
function hints(host: HTMLElement): [string, string | null][] {
  return [...(host.querySelector('footer')?.querySelectorAll('button') ?? [])]
    .filter((button) => button.textContent !== 'rozed-bot')
    .map((button) => [
      wordsOf(button),
      button.getAttribute('aria-disabled') === 'true'
        ? (document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent ??
          '')
        : null,
    ]);
}

/** The status bar's row of hints, which the measuring test gives a width. */
function measured(element: HTMLElement): boolean {
  return element.classList.contains('give-up') && element.closest('footer') !== null;
}

/** How many steps a row has given up. */
function given(element: HTMLElement): number {
  return element.getAttribute('data-gave-up')?.split(' ').length ?? 0;
}

describe('the status bar’s hints', () => {
  it('give up hints from the right where they don’t fit, the dimmed ones first', () => {
    // #4 goes first, then #2, then the rest from the right.
    expect(dropTurns([false, false, true, false, true, false])).toEqual([6, 5, 2, 4, 1, 3]);
    expect(dropTurns([false, false, false])).toEqual([3, 2, 1]);
  });

  it('measures as one row: key chips first, then the hints from the right', () => {
    // The row is 200 px wide; its hints take 300 with their chips, and each step given up saves 50.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return measured(this) ? 200 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return measured(this) ? 300 - 50 * given(this) : 0;
      },
    });
    onTestFinished(() => {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    });
    act(() => showQueue(stateOf(QUEUE)));
    act(() => focusedRows.set(TAB.id, 'waiting-153'));
    const host = render();
    const row = host.querySelector<HTMLElement>('footer .give-up')!;
    expect(row.getAttribute('data-gave-up')).toBe('keys drop1');
    const going = (turn: string) => row.querySelector(`[data-gives="${turn}"]`)?.textContent;
    expect(going('drop1')).toContain('Open on GitHub');
    expect(going('drop2')).toContain('Open');
  });

  it('names the keys that move, open and go to GitHub, and leaves what changes a row to its menu', () => {
    act(() => showQueue(stateOf(QUEUE)));
    act(() => focusedRows.set(TAB.id, 'waiting-153'));
    const host = render();
    expect(hints(host)).toEqual([
      ['Next', null],
      ['Previous', null],
      ['Open', null],
      ['Open on GitHub', null],
    ]);
  });

  it('names the row’s menu’s auto-merge by what it does, as turning it on for one that left', () => {
    act(() => showQueue(stateOf(QUEUE)));
    render();
    expect(named('waiting-153')).toBe('Turn off auto-merge');
    expect(named('left-154')).toBe('Turn on auto-merge…');
  });

  it('runs what it names', () => {
    act(() => showQueue(stateOf(QUEUE)));
    act(() => focusedRows.set(TAB.id, 'queued-150'));
    const host = render();
    act(() => buttonOf(host.querySelector('footer'), 'Next')?.click());
    expect(focusedRows.get(TAB.id)).toBe('queued-151');
  });
});

/** What row `row`'s menu names its auto-merge. */
function named(row: string): string | undefined {
  return menuSections(registry, { kind: 'row', row })
    .flat()
    .find(({ id }) => id === 'queue.autoMerge')?.label;
}

/** The commands a right-click on row `row` lists. */
function listed(row: string): string[] {
  return menuSections(registry, { kind: 'row', row })
    .flat()
    .map(({ id }) => id);
}

describe('a row’s right-click menu', () => {
  it('lists the queue’s commands on the queue’s own rows', () => {
    act(() => showQueue(stateOf(QUEUE)));
    render();
    expect(listed('queued-151')).toEqual([
      'queue.open',
      'queue.remove',
      'queue.jump',
      'queue.autoMerge',
      'queue.openOnGithub',
    ]);
    // Moving to the front is for entries behind the front one only.
    const others = ['queue.open', 'queue.remove', 'queue.autoMerge', 'queue.openOnGithub'];
    expect(listed('queued-150')).toEqual(others);
    expect(listed('waiting-153')).toEqual(others);
    expect(listed('left-154')).toEqual(others);
  });

  it('offers moving to the front only to the repository’s admins', () => {
    act(() => showQueue(stateOf({ ...QUEUE, admin: false })));
    render();
    expect(listed('queued-151')).toEqual([
      'queue.open',
      'queue.remove',
      'queue.autoMerge',
      'queue.openOnGithub',
    ]);
  });

  it('lists none of them on another list’s rows, as a pull request’s timeline’s', () => {
    act(() => showQueue(stateOf(QUEUE)));
    // The queue's table isn't drawn: a pull request's tab is on screen.
    expect(listed('queued-150')).toEqual([]);
    render();
    expect(listed('comment-150')).toEqual([]);
  });
});

describe('a queue whose repo is switched to another account', () => {
  const problem = {
    id: TAB.id,
    number: 152,
    asked: 'remove',
    title: 'Couldn’t remove #152 from merge queue',
    why: '',
  } as const;

  it('changes nothing until it’s read as that one, each saying so', () => {
    act(() => showQueue(stateOf(QUEUE)));
    const row = { kind: 'row', row: 'queued-152' } as const;
    const waiting = { kind: 'row', row: 'waiting-153' } as const;
    const can = () => [canAct('remove', row), canAct('jump', row), canAutoMerge(waiting)];
    expect(can()).toEqual([true, true, true]);
    on.tab = { ...TAB, login: 'elle-kzn' };
    act(() => showQueue(stateOf({ kind: 'reading' })));
    const off = 'Reading as elle-kzn…';
    expect(can()).toEqual([off, off, off]);
  });

  it('forgets what was asked as the one before, and what went wrong with it', () => {
    act(() => {
      showQueue(stateOf(QUEUE));
      acting.setState({
        dialog: {
          sketch: {
            id: TAB.id,
            branch: TAB.branch,
            login: TAB.login,
            kind: 'remove',
            number: 151,
            title: 'Fixture M4: 151',
            position: 2,
            enqueuedAt: 1,
          },
          step: { kind: 'planning', again: undefined, note: undefined },
        },
        problems: new Map([[problemKey(TAB.id, 152), problem]]),
      });
    });
    act(() => {
      for (const listener of on.switched) listener('another');
    });
    expect(acting.getState().dialog).toBeDefined();
    act(() => {
      for (const listener of on.switched) listener(TAB.id);
    });
    expect(acting.getState().dialog).toBeUndefined();
    expect(acting.getState().problems.size).toBe(0);
  });
});
