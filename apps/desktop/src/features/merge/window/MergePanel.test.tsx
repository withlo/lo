// @vitest-environment jsdom
// Merging from the merge panel, with main answered by a stand-in bridge: `⌘⏎` sends what the main
// button says, by the key main offered it under, with the method chosen and the text typed; the panel
// closes once main has sent it, and the header says how it goes, "Merging…" and then "Merged". A press
// made while Lo is still finding out what would merge goes once it knows, if that's what the panel
// showed. Where anything it named had changed, nothing goes, and the panel says what, for another
// press; and where main refuses it, why. One that didn't go is in the header, and in the panel it opens
// until the reader has seen it. Auto-merge is the main button while waits are all that's in the way,
// and `a` turns it on with the panel left open. Where your approval is missing, its own button, or
// `⌘⇧⏎`, has the main button give that first. A merge past the rules goes only with the number typed,
// asked afresh each time.

import { holdRegistry } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { notices, withdraw } from '../../../window/commands/notices.tsx';
import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { Confirmed, JobView, MergeState, Progress, Refusal } from '../contract.ts';
import { leaveCommit, openPanel } from './actions.ts';
import feature from './index.ts';
import { MergeHeader } from './MergeHeader.tsx';
import { autoMergeFromPanel, canAutoMerge, canShip, ship } from './merging.ts';
import { merging, panels, statuses } from './store.ts';
import { HEAD, jobOf, KEYS, owedOf, stateOf, waitingOf } from './test/states.ts';

const TAB: PullTab = {
  id: 't1',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 138,
  title: 't',
  state: 'open',
};

vi.mock('../../tab/window/shared.ts', async (original) => {
  const view = {
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    shown: 'a'.repeat(40),
    newer: null,
    header: { title: 'Rate limit by cost', state: 'open', base: { branch: 'main' } },
  };
  return {
    ...(await original<typeof TabShared>()),
    activeTab: () => TAB,
    namedIn: () => TAB,
    pullOf: () => view,
    usePull: () => view,
  };
});

/** The panel as a tab has it before it's opened. */
const unopened = panels.get(TAB.id);

/** How main answers a press: sent, unless a test says. */
let confirming: () => Confirmed | Promise<Confirmed> = () => ({ kind: 'sent' });

const bridge = installBridge({
  'merge.state': () => ({ kind: 'loading' }),
  'merge.sent': () => [],
  'merge.queue': () => ({ place: null, left: null }),
  'merge.panel': () => ({ title: 'Rate limit by cost (#138)', message: '', head: HEAD }),
  'merge.confirm': () => confirming(),
  'merge.askAgain': () => false,
  'merge.moveLayers': () => ({ kind: 'sent' }),
  'merge.dismiss': () => undefined,
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  holdRegistry(createRegistry(feature.commands, 'mac'));
  feature.start?.();
});

beforeEach(() => {
  confirming = () => ({ kind: 'sent' });
  bridge.calls.length = 0;
  merging.setState({
    jobs: new Map(),
    seen: new Set(),
    turningOff: new Set(),
    checking: new Set(),
  });
  statuses.setState({ views: new Map() });
  panels.set(TAB.id, unopened);
  for (const { title, body } of notices()) withdraw(title, body);
});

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

/** Lets what's waiting settle, until `done` holds. */
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !done(); round++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(done()).toBe(true);
}

/** A moment, so what happens next is stamped later than what came before. */
function later(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

/** Main says #138's merge status is `state`. */
function says(state: MergeState): void {
  act(() => bridge.push('merge.status', { id: TAB.id, view: { kind: 'known', state } }));
}

/** Main says how the merge Lo sent stands. */
function goes(job: JobView): void {
  act(() => bridge.push('merge.jobs', job));
}

/** The merge panel, while it's open. */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-lo-scope="merge"]:not([inert])');
}

/** Its main button. */
function primary(): HTMLButtonElement | null {
  return panel()?.querySelector<HTMLButtonElement>('[data-lo-main]') ?? null;
}

/** What the main button says it's doing, while it's busy. */
function working(): string | undefined {
  if (primary()?.getAttribute('aria-busy') !== 'true') return undefined;
  return primary()?.querySelector('span > span:not([aria-hidden])')?.textContent ?? undefined;
}

/** The button in the panel that starts with `label`. */
function button(label: string): HTMLButtonElement | undefined {
  return [...(panel()?.querySelectorAll('button') ?? [])].find((each) =>
    each.textContent.startsWith(label),
  );
}

/** `⌘⏎` in the panel, after another key, so it's never the last one doubled. */
function send(): void {
  act(() => {
    for (const key of [{ key: 'F13' }, { key: 'Enter', metaKey: true }]) {
      panel()?.dispatchEvent(
        new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
      );
    }
  });
}

/** What the window asked main on `channel`, each time. */
function asked(channel: string): unknown[] {
  return bridge.calls.filter(([each]) => each === channel).map(([, input]) => input);
}

/** The header on `state` with its panel open, once Lo has read what GitHub would write. */
async function opened(state: MergeState): Promise<HTMLElement> {
  const page = draw(<MergeHeader tab={TAB} />);
  says(state);
  act(() => openPanel());
  await until(() => panel() !== null);
  await later();
  return page;
}

/** What the header's status says. */
function header(page: HTMLElement): string {
  return page.querySelector('[data-gives="title"]')?.parentElement?.textContent ?? '';
}

it('merges on `⌘⏎` with the method and the text the reader chose, and closes', async () => {
  const page = await opened(stateOf());
  expect(primary()?.textContent).toContain('Merge #138');
  expect(panel()?.textContent).toContain('into main as rozed-bot');
  act(() =>
    panels.update(TAB.id, (now) => ({ ...now, title: 'Rate limits', message: 'By cost.' })),
  );
  send();
  // It says so at the press, and main has it before GitHub answers.
  expect(working()).toBe('Merging…');
  await until(() => panel() === null);
  expect(asked('merge.confirm')).toEqual([
    { key: KEYS.merge, method: 'SQUASH', title: 'Rate limits', message: 'By cost.' },
  ]);
  goes(jobOf({ kind: 'sending' }));
  expect(header(page)).toContain('Merging…');
  goes(jobOf({ kind: 'pending', trouble: null }));
  expect(header(page)).toContain('Merging…');
  goes(jobOf({ kind: 'merged' }));
  expect(header(page)).toBe('Mergedinto main');
  // The header says it, so no toast says it again; the text went with it.
  expect(notices()).toEqual([]);
  expect(panels.get(TAB.id)).toMatchObject({ title: '', message: '' });
});

it('sends once, however often it’s pressed while main has it, and `Esc` leaves meanwhile', async () => {
  const answer = Promise.withResolvers<Confirmed>();
  confirming = () => answer.promise;
  await opened(stateOf());
  send();
  send();
  act(() => primary()?.click());
  await later();
  expect(asked('merge.confirm')).toHaveLength(1);
  act(() => {
    panel()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await until(() => panel() === null);
  await act(async () => answer.resolve({ kind: 'sent' }));
  expect(panels.get(TAB.id).open).toBe(false);
});

it('takes a press made while Lo finds out what would merge, unless that’s more than it showed', async () => {
  await opened(stateOf({ place: null }));
  expect(working()).toBe('Checking…');
  send();
  expect(working()).toBe('Merging…');
  expect(asked('merge.confirm')).toHaveLength(0);
  // Layers below it would merge too: it says so, and waits for a press for that.
  says(stateOf({ place: { kind: 'stack', stack: 90, below: [137] } }));
  await later();
  expect(asked('merge.confirm')).toHaveLength(0);
  expect(primary()?.textContent).toContain('Merge 2 layers');
  expect(working()).toBeUndefined();

  says(stateOf({ place: null }));
  send();
  says(stateOf());
  await until(() => asked('merge.confirm').length === 1);
});

it('says what changed where the press sent nothing, and waits for another', async () => {
  confirming = () => ({ kind: 'again', why: '#138 now merges into release.' });
  const page = await opened(stateOf());
  send();
  await until(() => panel()?.textContent.includes('#138 now merges into release.') === true);
  expect(panels.get(TAB.id).open).toBe(true);
  expect(header(page)).toContain('Ready to merge');
  says(stateOf({ base: 'release' }));
  confirming = () => ({ kind: 'sent' });
  await later();
  expect(asked('merge.confirm')).toHaveLength(1);
  send();
  await until(() => panel() === null);
  expect(asked('merge.confirm')).toHaveLength(2);
});

const REFUSAL: Refusal = {
  kind: 'failed',
  text: 'Required status check ci is expected.',
  rules: [],
  until: null,
  newer: null,
};

it('says why main sent nothing, with the panel left open', async () => {
  confirming = () => ({
    kind: 'refused',
    refusal: { ...REFUSAL, kind: 'busy', text: '#138 is still merging.' },
  });
  await opened(stateOf());
  send();
  await until(() => panel()?.querySelector('[role="alert"]') !== null);
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t merge #138');
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain('is still merging');
  expect(working()).toBeUndefined();
});

it('has a merge GitHub refused in the header, and in its panel until that closes', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf());
  goes(jobOf({ kind: 'refused', refusal: REFUSAL }));
  expect(header(page)).toContain('Couldn’t merge');
  expect(header(page)).toContain('Required status check ci is expected.');
  expect(notices()).toEqual([]);
  act(() => page.querySelector('button')?.click());
  await until(() => panel()?.querySelector('[role="alert"]') !== null);
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t merge #138');
  // It can be tried again from there, as it stands now.
  expect(primary()?.textContent).toContain('Merge #138');
  act(() => button('Cancel')?.click());
  await until(() => panel() === null);
  expect(header(page)).toContain('Ready to merge');
  expect(asked('merge.dismiss')).toEqual([{ key: KEYS.merge }]);
});

it('merges nothing once a newer push is on GitHub, and offers to show it', async () => {
  await opened(stateOf({ head: 'b'.repeat(40) }));
  expect(primary()?.getAttribute('aria-description')).toBe('This revision is out of date');
  send();
  expect(asked('merge.confirm')).toHaveLength(0);
  expect(button('Show latest')?.getAttribute('aria-busy')).toBeNull();
});

it('follows a stack’s merge layer by layer, opened again while it runs', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf({ place: { kind: 'stack', stack: 90, below: [136, 137] } }));
  const together: Progress = {
    kind: 'stack',
    layers: [136, 137, 138].map((number) => ({
      number,
      title: `Layer ${number}`,
      state: number === 136 ? 'merged' : 'open',
    })),
    above: [139],
    takenAt: null,
    landed: null,
  };
  goes(jobOf({ kind: 'pending', trouble: null }, { together }));
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect([...(panel()?.querySelectorAll('li') ?? [])].map((row) => row.textContent)).toEqual([
    expect.stringMatching(/#136 Layer 136.*Merged/),
    expect.stringMatching(/#137 Layer 137.*Merging…/),
    expect.stringMatching(/#138 Layer 138.*Waiting/),
  ]);
  expect(panel()?.textContent).toContain('#139 stays open and moves onto main.');
  expect(working()).toBe('Merging…');
  send();
  expect(asked('merge.confirm')).toHaveLength(0);
  // Merged, the header says so, and the panel goes.
  goes(jobOf({ kind: 'merged' }, { together: { ...together, landed: [136, 137, 138] } }));
  await until(() => panel() === null);
});

it('checks a merge whose answer was lost, and never sends it again', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf());
  const lost = { why: 'noAnswer', text: 'GitHub didn’t respond.', askAgain: false } as const;
  goes(jobOf({ kind: 'unknown', ...lost, shows: null }));
  expect(header(page)).toContain('Merge not confirmed');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  await later();
  expect(primary()?.textContent).toContain('Check again');
  send();
  await until(() => asked('merge.askAgain').length === 1);
  expect(asked('merge.confirm')).toHaveLength(0);
  // Closed, it's still not known, so the header goes on saying so.
  act(() => button('Cancel')?.click());
  await until(() => panel() === null);
  expect(header(page)).toContain('Merge not confirmed');
});

/** A chain's merge once it landed, moving the layer on it onto main, or stopped before it did. */
function chain(phase: 'moving' | 'stopped'): Progress {
  return {
    kind: 'chain',
    phase,
    moves: [
      {
        move: { pr: 139, from: 'branch-139', to: 'main' },
        before: false,
        status: phase === 'moving' ? 'now' : 'skipped',
        detail: null,
      },
    ],
    needsRebase: [139],
    text: null,
  };
}

it('moves the layers a chain’s merge left, from the panel the merged header opens', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf());
  goes(jobOf({ kind: 'merged' }, { together: chain('stopped') }));
  expect(header(page)).toContain('Merged');
  expect(header(page)).toContain('#139 wasn’t moved onto main');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(primary()).toBeNull();
  act(() => button('Move #139')?.click());
  await until(() => asked('merge.moveLayers').length === 1);
  expect(asked('merge.moveLayers')).toEqual([{ key: KEYS.merge, as: 'rozed-bot' }]);
  goes(jobOf({ kind: 'merged' }, { together: chain('moving') }));
  expect(header(page)).toContain('moving #139 onto main');
  // Dismissed instead, it's not said again.
  goes(jobOf({ kind: 'merged' }, { together: chain('stopped') }));
  act(() => page.querySelector('button')?.click());
  await until(() => button('Dismiss') !== undefined);
  act(() => button('Dismiss')?.click());
  await until(() => panel() === null);
  expect(header(page)).toBe('Mergedinto main');
});

it('turns on auto-merge as its main button while waits are all that’s in the way', async () => {
  await opened(waitingOf({ afterPush: 'keepsApprovals' }));
  expect(primary()?.textContent).toContain('Turn on auto-merge');
  expect(panel()?.textContent).toContain(
    'GitHub merges #138 into main once e2e (chromium) and typecheck pass.',
  );
  expect(panel()?.textContent).toContain(
    'A commit pushed before it merges will merge with the same approvals.',
  );
  // GitHub writes the commit's text, so there's none to type.
  expect(panel()?.querySelector('input')).toBeNull();
  send();
  await until(() => panel() === null);
  expect(asked('merge.confirm')).toEqual([
    { key: KEYS.autoMerge, method: 'SQUASH', title: '', message: '' },
  ]);
});

it('leaves the panel open on `a`, saying auto-merge is on from the press', async () => {
  const page = await opened(waitingOf());
  expect(canAutoMerge()).toBe(true);
  act(() => autoMergeFromPanel());
  await until(() => asked('merge.confirm').length === 1);
  goes(jobOf({ kind: 'sending' }, { kind: 'autoMerge' }));
  expect(header(page)).toContain('Auto-merge is on');
  expect(panel()).not.toBeNull();
  // Main says GitHub did; the status that says so comes after.
  goes(jobOf({ kind: 'autoMergeOn' }, { kind: 'autoMerge' }));
  expect(header(page)).toContain('Auto-merge is on');
  says(waitingOf({ auto: { kind: 'off' }, autoMerge: { method: 'SQUASH', by: 'rozed-bot' } }));
  expect(button('Turn off auto-merge')).toBeDefined();
  expect(primary()).toBeNull();
});

/** Types `text` in the field a merge past the rules asks for. */
function type(text: string): void {
  act(() => panels.update(TAB.id, (now) => ({ ...now, bypass: text })));
}

it('approves first once asked, listing each step, and the header says how both go', async () => {
  const page = await opened(owedOf());
  expect(primary()?.textContent).toContain('Turn on auto-merge');
  expect(panel()?.textContent).toContain('Review required');
  act(() => button('Approve and merge…')?.click());
  expect(primary()?.textContent).toContain('Approve and merge');
  expect(button('Approve and merge…')).toBeUndefined();
  expect(panel()?.textContent).toContain('Approve aaaaaaa.');
  expect(panel()?.textContent).toContain('Merge #138 into main.');
  expect(panel()?.textContent).not.toContain('Review required');
  send();
  expect(working()).toBe('Approving…');
  await until(() => panel() === null);
  expect(asked('merge.confirm')).toEqual([
    { key: KEYS.ship, method: 'SQUASH', title: '', message: '' },
  ]);

  const job = jobOf({ kind: 'sending' }, { key: KEYS.ship, approval: 'now' });
  goes(job);
  expect(header(page)).toBe('Approving…');
  expect(canShip()).toBe('Approving…');
  // Opened meanwhile, the panel says how far it has got.
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(working()).toBe('Approving…');
  expect(panel()?.textContent).toContain('Merge #138 into main.');
  goes({ ...job, approval: 'done' });
  expect(header(page)).toContain('Merging…');
  goes({ ...job, approval: 'done', state: { kind: 'merged' } });
  expect(header(page)).toBe('Mergedinto main');
});

it('stays on approving first where what it named has changed, and closes back to merging', async () => {
  await opened(owedOf());
  act(() => ship());
  confirming = () => ({ kind: 'again', why: 'What follows your approval has changed.' });
  await later();
  send();
  await until(
    () => panel()?.textContent.includes('What follows your approval has changed.') === true,
  );
  expect(primary()?.textContent).toContain('Approve and merge');
  act(() => button('Cancel')?.click());
  await until(() => panel() === null);
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(primary()?.textContent).toContain('Turn on auto-merge');
});

it('says at once why it can’t approve from there, and merges where there’s nothing to approve', async () => {
  await opened(owedOf({ ship: { kind: 'where', why: '#137 would merge too' } }));
  expect(button('Approve and merge…')).toBeUndefined();
  act(() => ship());
  expect(primary()?.textContent).toContain('Approve and merge');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(panel()?.textContent).toContain('#137 would merge too.');
  says(stateOf());
  expect(primary()?.textContent).toContain('Merge #138');
});

it('says an approval that didn’t go, and checks one it can’t tell of, approving nothing again', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(owedOf());
  const refusal = { kind: 'notApproved', text: 'No.', rules: [], until: null, newer: null };
  goes(jobOf({ kind: 'refused', refusal }, { key: KEYS.ship, approval: 'failed' }));
  expect(header(page)).toContain('Couldn’t approve');
  const text = 'GitHub didn’t respond.';
  const lost = { kind: 'unknown', why: 'approval', text, askAgain: true, shows: null } as const;
  goes(jobOf(lost, { key: KEYS.ship, approval: 'unknown' }));
  expect(header(page)).toContain('Approval not confirmed');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(primary()?.textContent).toContain('Check again');
  await later();
  send();
  await until(() => asked('merge.askAgain').length === 1);
  expect(asked('merge.confirm')).toEqual([]);
});

it('merges past the rules only with the number typed, asked afresh each time', async () => {
  await opened(
    waitingOf({
      verdict: 'blocked',
      auto: { kind: 'notPossible', reason: 'blocked' },
      override: { kind: 'override' },
    }),
  );
  expect(primary()?.textContent).toContain('Merge #138');
  act(() => button('Bypass rules…')?.click());
  const field = () => panel()?.querySelector<HTMLInputElement>('[data-lo-bypass] input') ?? null;
  expect(document.activeElement).toBe(field());
  expect(primary()?.textContent).toContain('Bypass rules and merge');
  expect(panel()?.textContent).toContain('Rules to bypass');
  expect(panel()?.textContent).toContain('2 checks running: e2e (chromium) and typecheck');
  // Not typed, or typed wrong, nothing goes.
  send();
  type('13');
  send();
  act(() => primary()?.click());
  expect(asked('merge.confirm')).toHaveLength(0);
  // Main found one more: it's typed again.
  confirming = () => ({ kind: 'again', why: 'It would bypass more than before.' });
  type('138');
  await later();
  send();
  await until(() => panel()?.textContent.includes('It would bypass more than before.') === true);
  expect(asked('merge.confirm')).toEqual([
    { key: KEYS.override, method: 'SQUASH', title: '', message: '', typed: '138' },
  ]);
  expect(field()?.value).toBe('');
  // `Esc` in the field gives it up, and leaves the panel open.
  field()?.focus();
  act(() => leaveCommit());
  expect(field()).toBeNull();
  expect(button('Bypass rules…')).toBeDefined();
  expect(document.activeElement?.closest('[data-lo-scope="merge"]')).toBe(panel());
});

it('draws GitHub’s text without the characters that turn it around', async () => {
  await opened(stateOf({ base: 'main‮evil' }));
  expect(panel()?.textContent).toContain('mainevil');
  expect(panel()?.textContent).not.toMatch(/[‪-‮⁦-⁩]/);
});
