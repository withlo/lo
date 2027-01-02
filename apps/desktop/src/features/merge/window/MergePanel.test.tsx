// @vitest-environment jsdom
// Merging from the merge panel, with main answered by a stand-in bridge: `⌘⏎` sends what the main
// button says, by the key main offered it under, with the method chosen and the text typed; the panel
// closes once main has sent it, and the header says how it goes, "Merging…" and then "Merged". A press
// made while Lo is still reading what it takes is held in main with all the panel said: the panel and
// the header say so until it goes, `Esc` takes it back, and leaving the panel any other way doesn't.
// Where anything it named had changed, nothing goes, and the panel says what, for another press; and
// where main refuses it, why. One that didn't go is in the header, and in the panel it opens until the
// reader has seen it: the title says how it ended, and one box why. Where Lo couldn't read what the
// merge takes, `⌘⏎` only reads it again. `⌘R` with the panel open on a revision that's out of date shows
// the newest. Auto-merge is the main button while waits are all that's in the way, and `a`
// turns it on with the panel left open. Where your approval is missing, its own button, or `⌘⇧⏎`, has
// the main button give that first. A merge past the rules goes only with the number typed under the list
// on screen. The commit's text as the reader typed it is kept. `gx` opens the page of the reason the
// keyboard is on, or, where it has none, the pull request's.

import { commandsOf, holdRegistry, NO_TARGET } from '@lo/ui/commands';
import { act, type ReactNode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { notices, withdraw } from '../../../window/commands/notices.tsx';
import { createRegistry, registry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { Unsettled } from '../../comments/contract.ts';
import type * as CommentsShared from '../../comments/window/shared.ts';
import type * as RevisionsShared from '../../revisions/window/shared.ts';
import { showsRevision } from '../../revisions/window/shared.ts';
import tabKeys from '../../tab/keys.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type {
  Confirmed,
  JobView,
  MergeState,
  MergeView,
  Moved,
  Progress,
  Refusal,
  TakenBack,
  TypedText,
} from '../contract.ts';
import { closePanel, leaveCommit, openPanel } from './actions.ts';
import feature from './index.ts';
import { MergeHeader } from './MergeHeader.tsx';
import { autoMergeFromPanel, canAutoMerge, canShip, refreshed, ship } from './merging.ts';
import { closePanel as closeForDialog } from './shared.ts';
import { merging, panels, statuses } from './store.ts';
import { APPROVAL, HEAD, jobOf, KEYS, owedOf, stateOf, waitingOf } from './test/states.ts';

const TAB: PullTab = {
  id: 't1',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 138,
  title: 't',
  state: 'open',
};

/** The pull request as its tab has it: at `shown`, its newest revision unless a test says. */
const on = vi.hoisted(() => ({
  acting: { kind: 'account', login: 'rozed-bot' },
  connection: { kind: 'live' },
  shown: 'a'.repeat(40),
  newer: null as string | null,
  /** The head it's compared up to, where that isn't the one it shows. */
  compared: undefined as string | undefined,
  header: { title: 'Rate limit by cost', state: 'open', base: { branch: 'main' } },
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => TAB,
  namedIn: () => TAB,
  pullOf: () => on,
  usePull: () => on,
}));

const NEWER = 'b'.repeat(40);

vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  revisionLabel: (_view: unknown, head: string) => (head.startsWith('b') ? 'r5' : 'r3'),
  headOnScreen: () => on.compared ?? on.shown,
  useHeadOnScreen: () => on.compared ?? on.shown,
}));

/** Whether a comment that goes in your pending review waits for a file to upload, and who hears it. */
const written = vi.hoisted(() => ({
  uploading: false,
  /** How many threads aren't resolved, known once they're read. */
  unresolved: undefined as number | undefined,
  /** What goes with a review now, of which `checked` are looked for. */
  review: {
    threads: [],
    checked: new Map<string, string>(),
    left: { unsent: 0, unconfirmed: 0, unsaved: 0, unsure: 0 },
  },
  heard: new Set<() => void>(),
}));

/** Tells `listener` as that changes, until the returned function. */
function hearUploads(listener: () => void): () => void {
  written.heard.add(listener);
  return () => written.heard.delete(listener);
}

function isUploading(): boolean {
  return written.uploading;
}

function unresolvedNow(): number | undefined {
  return written.unresolved;
}

function goesNow(): typeof written.review {
  return written.review;
}

vi.mock('../../comments/window/shared.ts', async (original) => ({
  ...(await original<typeof CommentsShared>()),
  pendingIn: (view: string, login: string) => [`PRRC_1 of ${login} in ${view}`],
  reviewUploading: isUploading,
  unresolvedIn: unresolvedNow,
  useReviewUploading: () => useSyncExternalStore(hearUploads, isUploading),
  reviewNow: goesNow,
  useReviewNow: () => useSyncExternalStore(hearUploads, goesNow),
}));

/** The panel as a tab has it before it's opened. */
const unopened = panels.get(TAB.id);

/** How many times the pull request's own page was opened, as `gx` opens it from its tab. */
let ownPage = 0;

/** Opens the pull request's own page, as its tab does. */
const openOwnPage = () => void (ownPage += 1);

/** How main answers a press: sent, unless a test says. */
let confirming: () => Confirmed | Promise<Confirmed> = () => ({ kind: 'sent' });

/** How main answers a press made while it's still reading: held, under the key it's then known by. */
const HELD = '00000000-0000-4000-8000-000000000009';
let holding: () => Confirmed | Promise<Confirmed> = () => ({ kind: 'held', key: HELD });

/** How main answers that what the merge takes is to be read again: that it was, unless a test says. */
let trying: () => boolean | Promise<boolean> = () => true;

/** How main answers a press taken back: that none of it had left, unless a test says. */
let letsGo: TakenBack = { went: 'all', moved: null };

/** What main answers of a base branch that was moving then, once GitHub has. */
let moves: Promise<Moved | null> = Promise.resolve(null);

/** The commit's text main kept for #138 before. */
let kept: TypedText | undefined;

const bridge = installBridge({
  'merge.state': () => ({ kind: 'loading' }),
  'merge.sent': () => [],
  'merge.queue': () => ({ place: null, left: null }),
  'merge.panel': () => ({ title: 'Rate limit by cost (#138)', message: '', head: HEAD }),
  'merge.confirm': () => confirming(),
  'merge.hold': () => holding(),
  'merge.letGo': () => letsGo,
  'merge.moved': () => moves,
  'merge.tryAgain': () => trying(),
  'merge.typed': () => kept,
  'merge.keepTyped': () => undefined,
  'tab.open': () => 't2',
  // What the tab's own banner asks for.
  'tab.reload': () => {
    on.shown = on.newer ?? on.shown;
    on.newer = null;
  },
  'merge.askAgain': () => false,
  'merge.moveLayers': () => ({ kind: 'sent' }),
  'merge.dismiss': () => undefined,
  'merge.open': () => undefined,
  'tab.openExternal': () => undefined,
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // `⌘R` is the tab's, which the panel shows on "Show r5", and so is the pull request's own page.
  const ofTab = commandsOf(tabKeys).map((command) =>
    command.name === 'openOnGithub' ? { ...command, handler: { run: openOwnPage } } : command,
  );
  holdRegistry(createRegistry([...feature.commands, ...ofTab], 'mac'));
  feature.start?.();
});

beforeEach(() => {
  confirming = () => ({ kind: 'sent' });
  holding = () => ({ kind: 'held', key: HELD });
  trying = () => true;
  letsGo = { went: 'all', moved: null };
  kept = undefined;
  written.uploading = false;
  written.review = { ...written.review, checked: new Map() };
  on.shown = HEAD;
  on.newer = null;
  on.compared = undefined;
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

/** What the toasts and the status bar say, each with why. */
function saying(): string[][] {
  return notices().map(({ title, body }) => [title, body]);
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

/** A comment that goes in your pending review waits for a file to upload, or, with `false`, no more. */
function uploads(now: boolean): void {
  act(() => {
    written.uploading = now;
    for (const listener of written.heard) listener();
  });
}

/** Lo looks for `unsettled`, each of a comment of your pending review. */
function looksFor(...unsettled: Unsettled[]): void {
  act(() => {
    const checked = new Map(unsettled.map((what, at) => [`PRRC_${at}`, what]));
    written.review = { ...written.review, checked };
    for (const listener of written.heard) listener();
  });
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

/** The panel's title. */
function titled(): string | undefined {
  return panel()?.querySelector('h2')?.textContent;
}

/** What the panel says went wrong, a box each. */
function problems(): (string | null)[] {
  return [...(panel()?.querySelectorAll('[role="alert"]') ?? [])].map((box) => box.textContent);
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

/** `Esc` in the panel. */
function escape(): void {
  act(() => {
    panel()?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
}

/** Runs command `id`, as its key does in the panel. */
function runs(id: string): void {
  act(() => expect(registry().run(id, NO_TARGET)).toBe(true));
}

/** A press and a click of the pointer on `at`, as one outside the panel. */
function pointed(at: Element): void {
  act(() => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      at.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 }));
    }
  });
}

/** Types `text` in the field `at`, in place of what's there. */
function typeIn(at: HTMLInputElement | null, text: string): void {
  if (!at) throw new Error('There’s no field to type in.');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(at, text);
    at.dispatchEvent(new Event('input', { bubbles: true }));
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

/** What the header's status says: its verdict, then its detail. */
function header(page: HTMLElement): string {
  const [verdict, detail] = ['title', 'detail'].map(
    (part) => page.querySelector(`[data-gives="${part}"]`)?.textContent,
  );
  return detail === undefined ? (verdict ?? '') : `${verdict} · ${detail}`;
}

it('merges on `⌘⏎` with the method and the text the reader chose, and closes', async () => {
  const page = await opened(stateOf());
  expect(primary()?.textContent).toContain('Merge #138');
  expect(panel()?.textContent).toContain('r3 into main as rozed-bot');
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
  expect(header(page)).toBe('Merged · into main');
  // The header says it, so no toast says it again.
  expect(notices()).toEqual([]);
});

it('sends once, however often it’s pressed while main has it, and closes once that’s sent', async () => {
  const answer = Promise.withResolvers<Confirmed>();
  confirming = () => answer.promise;
  await opened(stateOf());
  send();
  send();
  act(() => primary()?.click());
  await later();
  expect(asked('merge.confirm')).toHaveLength(1);
  // What the panel says stays, though main says it goes before it answers the press.
  const said = panel()?.textContent;
  goes(jobOf({ kind: 'sending' }));
  expect(panel()?.textContent).toBe(said);
  await act(async () => answer.resolve({ kind: 'sent' }));
  await until(() => panel() === null);
  expect(asked('merge.letGo')).toHaveLength(0);
});

it('presses its button by a click only once it has been there a moment', async () => {
  const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1_000);
  onTestFinished(() => clock.mockRestore());
  await opened(stateOf());
  const clicked = (ms: number, detail: number) => {
    clock.mockReturnValue(1_000 + ms);
    act(() => {
      primary()?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, detail }),
      );
    });
  };
  // The header clicked twice, as fast as a double click, and slower.
  clicked(150, 1);
  clicked(420, 2);
  await later();
  expect(asked('merge.confirm')).toHaveLength(0);
  clicked(900, 1);
  await until(() => asked('merge.confirm').length === 1);
});

/** #138's merge pressed while Lo was still reading, standing as `state`. */
function heldJob(state: JobView['state']): JobView {
  return jobOf(state, { key: HELD, ...(state.kind === 'checking' && { stoppable: true }) });
}

it('holds a press made while Lo is still reading, with all the panel said, and closes as it goes', async () => {
  const page = await opened(stateOf({ place: null }));
  expect(working()).toBe('Checking…');
  typeIn(panel()?.querySelector('input') ?? null, 'Rate limits');
  send();
  expect(asked('merge.confirm')).toHaveLength(0);
  expect(asked('merge.hold')).toEqual([
    {
      id: TAB.id,
      shown: {
        login: 'rozed-bot',
        kind: 'merge',
        method: 'SQUASH',
        base: 'main',
        head: HEAD,
        named: null,
        together: null,
        commits: 'read',
      },
      title: 'Rate limits',
      message: '',
    },
  ]);
  goes(heldJob({ kind: 'checking' }));
  await later();
  // The panel and the header say what it waits for, and what it does then.
  expect(header(page)).toBe('Checking… · then merges into main');
  expect(titled()).toBe('Checking…');
  expect(panel()?.textContent).toContain('Then merges r3 into main as rozed-bot');
  expect(working()).toBe('Checking…');
  // It was pressed for what they say, so nothing changes that, and a second press sends no second one.
  const [title] = panel()?.querySelectorAll('input') ?? [];
  expect(title?.readOnly).toBe(true);
  const rebase = [...(panel()?.querySelectorAll('[role="radio"]') ?? [])].at(-1);
  act(() => {
    rebase?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(panels.get(TAB.id).method).toBeUndefined();
  send();
  await later();
  expect(asked('merge.hold')).toHaveLength(1);
  // Read, it goes: the panel closes at once, and the header has it.
  goes(heldJob({ kind: 'sending' }));
  await until(() => panel() === null);
  expect(header(page)).toContain('Merging…');
});

it('sends what the panel said as the press was made, though it said more by the time that’s heard', async () => {
  await opened(stateOf({ place: null, commits: 'reading' }));
  const press = new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true });
  await later();
  says(stateOf({ place: null, commits: 'unread' }));
  act(() => {
    // Another key, so it isn't one doubled.
    panel()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'F13', bubbles: true }));
    panel()?.dispatchEvent(press);
  });
  expect(asked('merge.hold')).toMatchObject([{ shown: { commits: 'reading' } }]);
});

it('takes a held press back with `Esc` or Cancel, and says it isn’t merged', async () => {
  const page = await opened(stateOf({ place: null }));
  send();
  goes(heldJob({ kind: 'checking' }));
  await later();
  expect(button('Cancel')).toBeDefined();
  escape();
  await until(() => panel() === null);
  expect(asked('merge.letGo')).toEqual([{ key: HELD }]);
  goes(heldJob({ kind: 'notSent', why: '' }));
  expect(header(page)).toBe('Not merged');
  // The reader did it: the status bar says it's done, and it's no trouble to read about.
  await until(() => notices().length > 0);
  expect(saying()).toEqual([['Cancelled the merge of #138', '']]);
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.querySelector('[role="alert"]')).toBeNull();

  send();
  goes(heldJob({ kind: 'checking' }));
  await later();
  act(() => button('Cancel')?.click());
  await until(() => panel() === null);
  expect(asked('merge.letGo')).toHaveLength(2);
});

it('opened on a press that’s sent, says Cancel, which stops it, while main says it can be, and then Close', async () => {
  for (const [kind, state] of [
    ['merge', stateOf()],
    ['autoMerge', waitingOf()],
  ] as const) {
    bridge.calls.length = 0;
    await opened(state);
    // Turned on from the panel itself, auto-merge leaves it open.
    goes(jobOf({ kind: 'sending' }, { kind, stoppable: true }));
    expect(button('Cancel')).toBeDefined();
    goes(jobOf({ kind: 'sending' }, { kind }));
    expect(button('Cancel')).toBeUndefined();
    expect(button('Close')).toBeDefined();
    escape();
    await until(() => panel() === null);
    expect(asked('merge.letGo')).toEqual([]);
    goes(jobOf({ kind: 'sending' }, { kind, stoppable: true }));
    act(() => openPanel());
    await until(() => panel() !== null);
    escape();
    await until(() => panel() === null);
    expect(asked('merge.letGo')).toEqual([{ key: KEYS.merge }]);
    merging.setState({ jobs: new Map() });
  }
});

it('takes back a press left with `Esc` before main has said it’s held', async () => {
  const answer = Promise.withResolvers<Confirmed>();
  holding = () => answer.promise;
  await opened(stateOf({ place: null }));
  send();
  escape();
  await until(() => panel() === null);
  expect(asked('merge.letGo')).toHaveLength(0);
  await act(async () => answer.resolve({ kind: 'held', key: HELD }));
  await until(() => asked('merge.letGo').length === 1);
  goes(heldJob({ kind: 'notSent', why: '' }));
  await later();
  expect(panels.get(TAB.id).open).toBe(false);
});

it('keeps a held press as the panel is left for the view behind, and says so when it’s opened again', async () => {
  const page = await opened(stateOf({ place: null }));
  send();
  goes(heldJob({ kind: 'checking' }));
  await later();
  pointed(document.body);
  await until(() => panel() === null);
  expect(asked('merge.letGo')).toHaveLength(0);
  expect(header(page)).toContain('Checking…');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(titled()).toBe('Checking…');
  expect(working()).toBe('Checking…');
  // It can still be taken back from there.
  act(() => button('Cancel')?.click());
  await until(() => asked('merge.letGo').length === 1);
});

it('says why a held press never went, in the header and in the panel it opens', async () => {
  const page = await opened(stateOf({ place: null }));
  send();
  goes(heldJob({ kind: 'checking' }));
  await later();
  const chained = stateOf({ place: { kind: 'chain', into: 'main', above: [139], reasons: [] } });
  says(chained);
  goes(heldJob({ kind: 'notSent', why: '#139 would move with it.' }));
  await until(() => panel()?.querySelector('[role="alert"]') !== null);
  expect(header(page)).toBe('Not merged · #139 would move with it.');
  // The title says how it ended, and the box only why.
  expect(titled()).toBe('Not merged');
  expect(problems()).toEqual(['#139 would move with it.']);
  // The panel stayed open on it, and a press now is for that too.
  expect(primary()?.textContent).toContain('Merge #138');
  send();
  await until(() => asked('merge.confirm').length === 1);
});

it('says once why a held press stopped, where that’s where the pull request sits', async () => {
  await opened(stateOf({ place: null }));
  send();
  goes(heldJob({ kind: 'checking' }));
  const why = 'Merge #137 first';
  says(stateOf({ place: { kind: 'refused', why, again: false } }));
  goes(heldJob({ kind: 'notSent', why }));
  await until(() => titled() === 'Not merged');
  expect(problems()).toEqual([why]);
  expect(button('Open on GitHub')).toBeDefined();
});

/** Where #138 sits, once Lo couldn't read it `tries` times. */
function unread(tries: number, details: string | null = null): MergeState {
  return stateOf({ place: { kind: 'unread', why: 'GitHub didn’t respond.', details, tries } });
}

it('says once that it couldn’t read what the merge takes, and `⌘⏎` reads it again, sending nothing', async () => {
  const page = await opened(stateOf({ place: null }));
  send();
  goes(heldJob({ kind: 'checking' }));
  await later();
  says(unread(1));
  goes(heldJob({ kind: 'notSent', why: 'Couldn’t check the stack.' }));
  await until(() => problems().length > 0);
  // The header has how the press ended; the panel, what to do about it.
  expect(header(page)).toBe('Not merged · Couldn’t check the stack.');
  expect(titled()).toBe('Couldn’t check the stack');
  expect(problems()).toEqual(['GitHub didn’t respond.']);
  expect(primary()?.textContent).toContain('Try again');
  expect(primary()?.getAttribute('aria-disabled')).toBeNull();
  expect(button('Open on GitHub')).toBeDefined();

  await later();
  send();
  // Title and button change together, from the press.
  expect([titled(), working()]).toEqual(['Checking…', 'Checking…']);
  expect(problems()).toEqual([]);
  expect(asked('merge.tryAgain')).toEqual([{ id: TAB.id }]);
  // What the press before it came to has been seen.
  expect(header(page)).toBe('Ready to merge · Squash into main');
  send();
  await later();
  expect(asked('merge.tryAgain')).toHaveLength(1);
  // It couldn't again, and says so again.
  says(unread(2));
  expect([titled(), working()]).toEqual(['Couldn’t check the stack', undefined]);
  await later();
  send();
  says(stateOf());
  expect(titled()).toBe('Ready to merge');
  expect(primary()?.textContent).toContain('Merge #138');
  expect([asked('merge.tryAgain').length, asked('merge.confirm'), asked('merge.hold')]).toEqual([
    2,
    [],
    [expect.anything()],
  ]);
});

it('can be tried again at once where main read nothing', async () => {
  await opened(unread(1));
  trying = () => false;
  send();
  expect(titled()).toBe('Checking…');
  await until(() => titled() === 'Couldn’t check the stack');
  expect(primary()?.textContent).toContain('Try again');
});

it('changes the title and the button in one step, from the press', async () => {
  await opened(stateOf());
  expect(titled()).toBe('Ready to merge');
  send();
  expect([titled(), working()]).toEqual(['Merging…', 'Merging…']);
  await until(() => panel() === null);

  // Held until it's known whose commits it takes, it's checking, from the press too.
  confirming = () => ({ kind: 'held', key: HELD });
  says(stateOf({ commits: 'reading' }));
  act(() => openPanel());
  await until(() => panel() !== null);
  await later();
  expect(titled()).toBe('Ready to merge');
  send();
  expect([titled(), working()]).toEqual(['Checking…', 'Checking…']);
});

it('closes as its tab leaves the screen, and what was pressed in it goes on', async () => {
  const page = document.createElement('div');
  page.id = 'root';
  document.body.append(page);
  const root = createRoot(page);
  onTestFinished(() => page.remove());
  act(() => root.render(<MergeHeader tab={TAB} />));
  says(stateOf({ place: null }));
  act(() => openPanel());
  await until(() => panel() !== null);
  send();
  await later();
  act(() => root.unmount());
  expect(panels.get(TAB.id).open).toBe(false);
  expect(asked('merge.letGo')).toHaveLength(0);
});

it('says why a press does nothing before Lo has read anything', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  await until(() => header(page).includes('Checking…'));
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(panel()?.querySelector('[role="status"]')).toBeNull();
  send();
  expect(panel()?.querySelector('[role="status"]')?.textContent).toBe(
    'Merge status isn’t read yet.',
  );
  expect(asked('merge.hold')).toHaveLength(0);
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
  expect(titled()).toBe('Couldn’t merge');
  expect(problems()).toEqual(['Required status check ci is expected.']);
  // It can be tried again from there, as it stands now.
  expect(primary()?.textContent).toContain('Merge #138');
  act(() => button('Cancel')?.click());
  await until(() => panel() === null);
  expect(header(page)).toContain('Ready to merge');
  expect(asked('merge.dismiss')).toEqual([{ key: KEYS.merge }]);
});

it('says how a merge went in a toast where its header has no status, as on a run of layers', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf());
  goes(jobOf({ kind: 'sending' }));
  expect(header(page)).toContain('Merging…');
  const none: MergeView = { kind: 'none', why: 'Show a single layer first' };
  act(() => bridge.push('merge.status', { id: TAB.id, view: none }));
  expect(header(page)).toBe('');
  goes(jobOf({ kind: 'refused', refusal: REFUSAL }));
  // The words are the header's and the panel's.
  expect(notices()).toMatchObject([
    { title: 'Couldn’t merge #138', body: 'Required status check ci is expected.' },
  ]);
});

it('merges nothing once a newer push is on GitHub, and offers to show it', async () => {
  on.newer = NEWER;
  await opened(stateOf());
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe('Showing r3. r5 is newest');
  // It names the one that would merge, and says that isn't the one on screen.
  expect(panel()?.textContent).toContain('r5 into main');
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain(
    'Showing r3. r5 is newest',
  );
  send();
  await later();
  expect(asked('merge.confirm')).toHaveLength(0);
  expect(asked('merge.hold')).toHaveLength(0);
  expect(button('Show r5')?.getAttribute('aria-busy')).toBeNull();
});

it('merges nothing while the push the tab is on loads, and the diff draws the one before', async () => {
  onTestFinished(showsRevision(TAB.id, HEAD, null));
  Object.assign(on, { shown: NEWER, compared: HEAD });
  await opened(stateOf({ head: NEWER }));
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  send();
  await later();
  expect(asked('merge.confirm')).toHaveLength(0);
  expect(asked('merge.hold')).toHaveLength(0);
});

it('shows the newer push on `⌘R` too, while the panel is open on the one before', async () => {
  // Nothing newer, or no panel: it's the tab's to refresh.
  await opened(stateOf());
  expect(refreshed(TAB.id)).toBe(false);
  act(() => closePanel(TAB.id));
  on.newer = NEWER;
  expect(refreshed(TAB.id)).toBe(false);
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(button('Show r5')?.querySelector('kbd')).not.toBeNull();
  act(() => {
    expect(refreshed(TAB.id)).toBe(true);
  });
  await until(() => on.shown === NEWER);
});

it('shows the newer push from the panel, which then merges it', async () => {
  on.newer = NEWER;
  await opened(stateOf());
  act(() => button('Show r5')?.click());
  await until(() => panel() === null);
  await until(() => on.shown === NEWER);
  // Main reads the pull request again, at the head on screen.
  says(stateOf({ head: NEWER }));
  act(() => openPanel());
  await until(() => panel() !== null);
  await later();
  expect(panel()?.textContent).toContain('r5 into main');
  expect(panel()?.querySelector('[role="alert"]')).toBeNull();
  send();
  await until(() => asked('merge.confirm').length === 1);
});

it('names the revision that’s compared, and merges it where it’s the newest', async () => {
  on.newer = NEWER;
  on.compared = NEWER;
  await opened(stateOf({ head: NEWER }));
  expect(panel()?.textContent).toContain('r5 into main');
  expect(button('Show r5')).toBeUndefined();
  expect(panel()?.querySelector('[role="alert"]')).toBeNull();
  await later();
  send();
  await until(() => asked('merge.confirm').length === 1);
});

it('warns of a layer under it that you requested changes on, and not of what others think', async () => {
  const state = stateOf({ place: { kind: 'stack', stack: 90, below: [136, 137] } });
  const { merge } = state.offers;
  const together = merge.kind === 'goes' ? merge.offer.together : undefined;
  if (merge.kind !== 'goes' || together?.kind !== 'stack') throw new Error('No stack');
  const reviews = { 136: 'changesRequested', 137: 'youRequestedChanges' } as const;
  const below = ([136, 137] as const).map((number, at) => ({
    ...together.below[at]!,
    review: reviews[number],
  }));
  const offer = { ...merge.offer, together: { ...together, below } };
  await opened({ ...state, offers: { ...state.offers, merge: { kind: 'goes', offer } } });
  expect([...(panel()?.querySelectorAll('li') ?? [])].map((row) => row.textContent)).toEqual([
    expect.stringContaining('Changes requested · checks passed'),
    expect.stringContaining('You requested changes · checks passed'),
    expect.stringContaining('#138'),
  ]);
  const warned = [...(panel()?.querySelectorAll('li .text-warning') ?? [])];
  expect(warned.map((line) => line.textContent)).toEqual(['You requested changes · checks passed']);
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
    expect.stringMatching(/#138 Rate limit by cost.*Waiting/),
  ]);
  expect(panel()?.textContent).toContain('#139 stays open and moves onto main.');
  // It's on its way: there's nothing to press but Close.
  expect(titled()).toBe('Merging…');
  expect(primary()).toBeNull();
  expect(button('Close')).toBeDefined();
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
  act(() => button('Close')?.click());
  await until(() => panel() === null);
  expect(header(page)).toContain('Merge not confirmed');
});

it('says a merge nobody can tell of had its account removed, with nothing to check, until it’s seen', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf());
  const text = 'The account was removed.';
  goes(jobOf({ kind: 'unknown', why: 'removed', text, askAgain: false, shows: null }));
  expect(header(page)).toContain('Merge not confirmed');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.textContent).toContain(text);
  expect(panel()?.textContent).not.toContain('Check again');
  // Closed, the reader has seen it, and nothing says it again.
  act(() => button('Cancel')?.click());
  await until(() => panel() === null);
  expect(asked('merge.dismiss')).toHaveLength(1);
  expect(header(page)).not.toContain('Merge not confirmed');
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
  expect(header(page)).toBe('Merged · into main');
});

it('goes on to the pull request above a merged one', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(stateOf());
  goes(jobOf({ kind: 'merged' }));
  expect(page.querySelectorAll('button')).toHaveLength(0);
  goes(jobOf({ kind: 'merged' }, { together: chain('moving') }));
  const next = [...page.querySelectorAll('button')].find(
    (each) => each.textContent === 'Open #139',
  );
  act(() => next?.click());
  await until(() => asked('tab.open').length === 1);
  expect(asked('tab.open')).toEqual([
    { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 139 },
  ]);
});

/** It waits, and a push would merge with the approvals given, yours of `at` as `event`, with `change`. */
function reviewedAt(
  event: 'APPROVE' | 'REQUEST_CHANGES',
  at: string,
  change: Partial<MergeState> = {},
): MergeState {
  return waitingOf({ afterPush: 'keepsApprovals', yours: { event, on: at }, ...change });
}

it('says that auto-merge turns off after a push where you approved the head it goes at, and only there', async () => {
  const off = 'auto-merge turns off if a commit is pushed after your approval.';
  await opened(reviewedAt('APPROVE', HEAD));
  expect(panel()?.textContent).toContain(`with the same approvals. While Lo is open, ${off}`);
  for (const state of [
    reviewedAt('APPROVE', NEWER),
    reviewedAt('REQUEST_CHANGES', HEAD),
    // The base branch wants a new approval then, so a push merges with none of yours.
    reviewedAt('APPROVE', HEAD, { afterPush: 'newApproval' }),
  ]) {
    says(state);
    expect(panel()?.textContent).toContain('GitHub merges #138 into main once');
    expect(panel()?.textContent).not.toContain(off);
  }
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
  // GitHub writes the commit's text, so there's none to type, and what was typed isn't used.
  expect(panel()?.querySelector('input')).toBeNull();
  expect(panel()?.textContent).not.toContain('commit message');
  act(() => panels.update(TAB.id, (now) => ({ ...now, title: 'Rate limits' })));
  expect(panel()?.textContent).toContain('Auto-merge uses GitHub’s commit message.');
  act(() => panels.update(TAB.id, (now) => ({ ...now, title: '' })));
  send();
  await until(() => panel() === null);
  expect(asked('merge.confirm')).toEqual([
    { key: KEYS.autoMerge, method: 'SQUASH', title: '', message: '' },
  ]);
});

it('leaves the panel open on `a`, saying auto-merge is on from the press, unless that waits', async () => {
  const page = await opened(waitingOf());
  expect(canAutoMerge()).toBe(true);
  act(() => autoMergeFromPanel());
  await until(() => asked('merge.confirm').length === 1);
  const waits = { kind: 'autoMerge', stoppable: true, delayed: true } as const;
  goes(jobOf({ kind: 'sending' }, waits));
  expect([header(page), titled()]).toEqual(['Turning on auto-merge…', 'Turning on…']);
  expect(button('Turn off auto-merge')).toBeUndefined();
  await later();
  expect([titled(), primary()]).toEqual(['Turning on…', null]);
  // What it waits for is still listed.
  expect(panel()?.textContent).toContain('e2e (chromium)');
  goes(jobOf({ kind: 'sending' }, { kind: 'autoMerge', stoppable: true }));
  expect(header(page)).toContain('Auto-merge is on');
  expect(panel()).not.toBeNull();
  // Main says GitHub did; the status that says so comes after.
  goes(jobOf({ kind: 'autoMergeOn' }, { kind: 'autoMerge' }));
  expect(header(page)).toContain('Auto-merge is on');
  says(waitingOf({ auto: { kind: 'off' }, autoMerge: { method: 'SQUASH', by: 'rozed-bot' } }));
  expect(button('Turn off auto-merge')).toBeDefined();
  expect(primary()).toBeNull();
});

/** The field a merge past the rules has its number typed in. */
function field(): HTMLInputElement | null {
  return panel()?.querySelector<HTMLInputElement>('[data-lo-bypass] input') ?? null;
}

/** One blocked that the account may merge past the rules, with `change`. */
function bypassable(change: Partial<MergeState> = {}): MergeState {
  return waitingOf({
    verdict: 'blocked',
    auto: { kind: 'notPossible', reason: 'blocked' },
    override: { kind: 'override' },
    ...change,
  });
}

it('approves first once asked, listing each step, and the header says how both go', async () => {
  const page = await opened(owedOf());
  expect(primary()?.textContent).toContain('Turn on auto-merge');
  expect(panel()?.textContent).toContain('Review required');
  expect(titled()).toBe('Can’t merge yet');
  act(() => button('Approve and merge…')?.click());
  expect(primary()?.textContent).toContain('Approve and merge');
  expect(titled()).toBe('Needs your approval');
  expect(header(page)).toBe('Can’t merge yet · Review required');
  expect(button('Approve and merge…')).toBeUndefined();
  expect(panel()?.textContent).toContain('Approve r3.');
  // What auto-merge waits for by itself isn't on screen.
  expect(button('Turn on auto-merge')).toBeUndefined();
  expect(canAutoMerge()).toBe('Leave “Approve and merge” first');
  expect(panel()?.textContent).toContain('Merge #138 into main.');
  expect(panel()?.textContent).not.toContain('Review required');
  send();
  expect(working()).toBe('Approving…');
  await until(() => panel() === null);
  const pending = ['PRRC_1 of rozed-bot in t1'];
  expect(asked('merge.confirm')).toEqual([
    { key: KEYS.ship, method: 'SQUASH', title: '', message: '', pending },
  ]);

  const job = jobOf({ kind: 'sending' }, { key: KEYS.ship, approval: 'now' });
  goes(job);
  expect(header(page)).toBe('Approving…');
  expect(canShip()).toBe('Approving…');
  // Opened meanwhile, the panel says how far it has got.
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(titled()).toBe('Approving…');
  expect(primary()).toBeNull();
  expect(panel()?.textContent).toContain('Merge #138 into main.');
  // The same goes for auto-merge.
  goes({ ...job, kind: 'autoMerge' });
  expect(panel()?.textContent).toContain('Approve r3.');
  expect(panel()?.textContent).not.toContain('Review required');
  goes({ ...job, approval: 'done' });
  expect(header(page)).toContain('Merging…');
  goes({ ...job, approval: 'done', state: { kind: 'merged' } });
  expect(header(page)).toBe('Merged · into main');
});

it('holds a press to approve first made while Lo still reads where it sits, once it has said what it approves', async () => {
  const page = await opened(owedOf({ place: null }));
  act(() => ship());
  expect(working()).toBe('Checking…');
  expect(panel()?.textContent).toContain('Approve r3.');
  await later();
  send();
  const pending = ['PRRC_1 of rozed-bot in t1'];
  expect(asked('merge.hold')).toMatchObject([
    { id: TAB.id, shown: { kind: 'merge', head: HEAD, approval: APPROVAL }, pending },
  ]);
  const waits = jobOf({ kind: 'checking' }, { key: HELD, approval: 'waits' });
  goes(waits);
  await later();
  expect(header(page)).toBe('Checking… · then approves and merges into main');
  expect(panel()?.textContent).toContain('Then approves and merges r3 into main as rozed-bot');
  // Left for the view behind and opened again, it's still on that.
  pointed(document.body);
  await until(() => panel() === null);
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(panel()?.textContent).toContain('Approve r3.');
  goes({ ...waits, state: { kind: 'notSent', why: '#137 would merge too' } });
  expect(header(page)).toBe('Not approved · #137 would merge too');
  expect(titled()).toBe('Not approved');
  expect(problems()).toEqual(['#137 would merge too']);
});

it('takes a held approve and merge back with `Esc`, and says that it was your approval', async () => {
  await opened(owedOf({ place: null }));
  act(() => ship());
  await later();
  send();
  goes({ ...heldJob({ kind: 'checking' }), approval: 'waits' });
  await later();
  escape();
  await until(() => notices().length > 0);
  expect(asked('merge.letGo')).toEqual([{ key: HELD }]);
  expect(saying()).toEqual([['Cancelled your approval', '']]);
});

/** One in the merge queue, where your approval is all there is to give. */
function queuedOf(): MergeState {
  const { offers, ...owed } = owedOf();
  if (offers.ship.kind !== 'goes') throw new Error('It has nothing to approve.');
  const approval = { ...APPROVAL, alone: true };
  const offer = { ...offers.ship.offer, kind: 'enqueue' as const, approval };
  return stateOf({ ...owed, offers: { ...offers, ship: { kind: 'goes', offer } } });
}

describe('left with `Esc` before main has answered, it’s cancelled', () => {
  const MERGE = 'Cancelled the merge of #138';
  const MOVED = '#138’s base branch is now main.';
  const HAD = 'Your approval had already gone.';
  const STATES = { merge: stateOf, ship: owedOf, autoMerge: waitingOf, approval: queuedOf };
  it.each<[what: keyof typeof STATES, TakenBack['went'], moved: boolean, string[]]>([
    ['merge', 'all', false, [MERGE, '']],
    ['ship', 'all', false, ['Cancelled your approval', '']],
    ['autoMerge', 'all', false, ['Didn’t turn on auto-merge for #138', '']],
    // What stays is said with it, by its number.
    ['merge', 'all', true, [MERGE, MOVED]],
    ['ship', 'rest', true, [MERGE, `${HAD} ${MOVED}`]],
    ['merge', 'left', false, ['Couldn’t cancel the merge of #138', 'It had already gone.']],
    ['approval', 'left', false, ['Couldn’t cancel the approval of #138', 'It had already gone.']],
  ])(
    '%s, where main says %s and that its base branch moved is %s',
    async (what, went, moved, said) => {
      letsGo = { went, moved: moved ? { pr: 138, to: 'main', sure: true } : null };
      const answer = Promise.withResolvers<Confirmed>();
      confirming = () => answer.promise;
      await opened(STATES[what]());
      const approves = what === 'ship' || what === 'approval';
      if (approves) act(() => ship());
      await later();
      expect(button('Cancel')).toBeDefined();
      send();
      escape();
      await until(() => panel() === null);
      expect(asked('merge.letGo')).toEqual([]);
      await act(async () => answer.resolve({ kind: 'sent' }));
      await until(() => notices().length > 0);
      expect(asked('merge.confirm')).toHaveLength(1);
      expect(asked('merge.letGo')).toEqual([{ key: approves ? KEYS.ship : KEYS[what] }]);
      expect(saying()).toEqual([said]);
    },
  );
});

it('a merge cancelled as its base branch moves is said at once, and that branch once GitHub has answered', async () => {
  const title = 'Cancelled the merge of #138';
  const onMain = { pr: 138, to: 'main', sure: true };
  const unsure = '#138’s base branch move isn’t confirmed.';
  for (const [answers, said] of [
    [() => Promise.resolve(onMain), [[title, '#138’s base branch is now main.']]],
    [() => Promise.resolve({ ...onMain, sure: false }), [[title, unsure]]],
    [() => Promise.reject(new Error('Main went away.')), [[title, unsure]]],
    [() => Promise.resolve(null), []],
  ] as const) {
    const { promise, resolve } = Promise.withResolvers<void>();
    letsGo = { went: 'all', moved: 'moving' };
    moves = promise.then(answers);
    await opened(stateOf());
    goes(jobOf({ kind: 'sending' }, { stoppable: true }));
    escape();
    await until(() => notices().length > 0);
    expect(saying()).toEqual([[title, '']]);
    await act(async () => resolve());
    await later();
    expect(saying()).toEqual([[title, ''], ...said]);
    act(() => {
      for (const each of notices()) withdraw(each.title, each.body);
    });
    merging.setState({ jobs: new Map() });
  }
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

/** Why your approval can't go beside one on its way. */
const GOES = 'Your approval is still being submitted';

/** The pull request owed your approval while one is on its way. */
function busyOf(): MergeState {
  const { offers, ...owed } = owedOf();
  return stateOf({ ...owed, offers: { ...offers, ship: { kind: 'no', why: GOES } } });
}

/** What the panel says out loud, a line each. */
function aloud(): (string | null)[] {
  return [...(panel()?.querySelectorAll('[role="status"]') ?? [])].map((line) => line.textContent);
}

it('says why it can’t approve beside a review on its way, and keeps the keyboard as it can again', async () => {
  const page = await opened(busyOf());
  const standing = header(page);
  act(() => ship());
  expect(aloud()).toEqual([`${GOES}.`]);
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(primary()?.getAttribute('aria-description')).toBe(GOES);
  act(() => primary()?.focus());
  const line = panel()?.querySelector('[role="status"]');
  await later();
  send();
  // Said again, as a reason first said at the press is.
  expect(aloud()).toEqual([`${GOES}.`]);
  expect(panel()?.querySelector('[role="status"]')).not.toBe(line);
  await later();
  expect([asked('merge.confirm'), asked('merge.hold')]).toEqual([[], []]);
  expect(header(page)).toBe(standing);
  says(owedOf());
  expect(aloud()).toEqual([]);
  expect(primary()?.getAttribute('aria-disabled')).toBeNull();
  expect(document.activeElement).toBe(primary());
  await later();
  send();
  await until(() => asked('merge.confirm').length === 1);
});

it('says once why a press didn’t go beside a review on its way, and only until that’s over', async () => {
  const answer = Promise.withResolvers<Confirmed>();
  confirming = () => answer.promise;
  await opened(owedOf());
  act(() => ship());
  await later();
  send();
  // Main has it before the press, and answers both.
  says(busyOf());
  await act(async () => answer.resolve({ kind: 'again', why: GOES }));
  await until(() => working() === undefined);
  expect(aloud()).toEqual([`${GOES}.`]);
  says(owedOf());
  expect(aloud()).toEqual([]);
});

it('says of a held press that a review on its way stopped it, only until that’s over', async () => {
  const page = await opened(owedOf({ place: null }));
  const standing = header(page);
  act(() => ship());
  await later();
  send();
  goes({ ...heldJob({ kind: 'checking' }), approval: 'waits' });
  await later();
  says(busyOf());
  goes(heldJob({ kind: 'notSent', why: GOES }));
  await until(() => titled() === 'Not merged');
  expect(header(page)).toBe(`Not merged · ${GOES}`);
  expect([problems(), aloud()]).toEqual([[GOES], []]);
  says(owedOf());
  goes(heldJob({ kind: 'notSent', why: '' }));
  expect(header(page)).toBe(standing);
  expect(problems()).toEqual([]);
});

it('approves nothing while a comment that goes with it waits for a file, and can again once that’s in', async () => {
  await opened(owedOf());
  act(() => ship());
  expect(primary()?.getAttribute('aria-disabled')).not.toBe('true');
  uploads(true);
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(panel()?.textContent).toContain('A file is still uploading.');
  await later();
  send();
  await later();
  expect(asked('merge.confirm')).toEqual([]);
  uploads(false);
  expect(primary()?.getAttribute('aria-disabled')).not.toBe('true');
  await later();
  send();
  await until(() => asked('merge.confirm').length === 1);
});

it('approves nothing while Lo looks for a comment that goes with it, says so, and merges as ever', async () => {
  await opened(owedOf());
  looksFor('comment');
  // Merging waits for none.
  expect(primary()?.getAttribute('aria-disabled')).not.toBe('true');
  act(() => ship());
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(panel()?.textContent).toContain('1 comment isn’t confirmed yet.');
  await later();
  send();
  await later();
  expect(asked('merge.confirm')).toEqual([]);
  looksFor('delete', 'comment');
  expect(panel()?.textContent).toContain('1 comment and 1 delete aren’t confirmed yet.');
  looksFor();
  expect(primary()?.getAttribute('aria-disabled')).not.toBe('true');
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

it('an approval that can only go from GitHub is submitted there, from the panel', async () => {
  const page = draw(<MergeHeader tab={TAB} />);
  says(owedOf());
  const text = 'Couldn’t read every comment in your pending review.';
  const refusal = { kind: 'pendingUnread', text, rules: [], until: null, newer: null };
  goes(jobOf({ kind: 'refused', refusal }, { key: KEYS.ship, approval: 'failed' }));
  expect(header(page)).toContain('Couldn’t approve');
  act(() => page.querySelector('button')?.click());
  await until(() => panel() !== null);
  expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain(text);
  act(() => button('Submit it on GitHub')?.click());
  expect(asked('tab.openExternal')).toEqual([
    { url: `https://github.com/${TAB.owner}/${TAB.repo}/pull/138` },
  ]);
});

it('merges past the rules only with the number typed, asked afresh each time', async () => {
  await opened(bypassable());
  expect(primary()?.textContent).toContain('Merge #138');
  act(() => button('Bypass rules…')?.click());
  expect(document.activeElement).toBe(field());
  expect(primary()?.textContent).toContain('Bypass rules and merge');
  expect(panel()?.textContent).toContain('Rules to bypass');
  expect(panel()?.textContent).toContain('2 checks running: e2e (chromium) and typecheck');
  // Not typed, or typed wrong, nothing goes.
  send();
  typeIn(field(), '13');
  send();
  act(() => primary()?.click());
  expect(asked('merge.confirm')).toHaveLength(0);
  // Main found one more: it's typed again.
  confirming = () => ({ kind: 'again', why: 'It would bypass more than before.' });
  typeIn(field(), '138');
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

it('empties the number typed once the rules it was typed under change, and marks what’s new', async () => {
  await opened(bypassable());
  act(() => button('Bypass rules…')?.click());
  typeIn(field(), '138');
  expect(primary()?.getAttribute('aria-disabled')).toBeNull();
  const { blockers } = bypassable();
  // Read again with nothing changed, it stands.
  says(bypassable({ readAt: Date.now() + 1 }));
  expect(field()?.value).toBe('138');
  says(bypassable({ blockers: [...blockers, { kind: 'changesRequested', by: ['jun-park'] }] }));
  expect(field()?.value).toBe('');
  expect(primary()?.getAttribute('aria-disabled')).toBe('true');
  expect(panel()?.textContent).toContain('The rules to bypass have changed.');
  const marked = () =>
    [...(panel()?.querySelectorAll('[data-lo-bypass]') ?? [])].length > 0 &&
    [...(panel()?.querySelectorAll('li') ?? [])]
      .filter((row) => row.textContent.endsWith('New'))
      .map((row) => row.textContent);
  expect(marked()).toEqual([expect.stringMatching(/changes requested.*New$/i)]);
  send();
  expect(asked('merge.confirm')).toHaveLength(0);
  // Typed under the new list, it counts, and what's new in it stays marked.
  typeIn(field(), '138');
  expect(marked()).toHaveLength(1);
  send();
  await until(() => asked('merge.confirm').length === 1);
});

it('can’t turn on auto-merge while the number to merge past the rules is being typed', async () => {
  await opened(waitingOf({ override: { kind: 'override' } }));
  expect(canAutoMerge()).toBe(true);
  act(() => button('Bypass rules…')?.click());
  expect(button('Turn on auto-merge')).toBeUndefined();
  expect(canAutoMerge()).toBe('Leave “Bypass rules” first');
  act(() => autoMergeFromPanel());
  await later();
  expect(asked('merge.confirm')).toHaveLength(0);
});

it('has the commit text typed before, and has main keep it as it’s typed', async () => {
  kept = { title: 'Rate limits', message: 'By cost.' };
  await opened(stateOf());
  const title = () => panel()?.querySelector<HTMLInputElement>('input') ?? null;
  await until(() => title()?.value === 'Rate limits');
  expect(panel()?.querySelector('textarea')?.value).toBe('By cost.');
  typeIn(title(), 'Rate limits by cost');
  expect(asked('merge.keepTyped')).toEqual([
    { id: TAB.id, title: 'Rate limits by cost', message: 'By cost.' },
  ]);
  // Closed and opened again, it's still there.
  act(() => closePanel(TAB.id));
  act(() => openPanel());
  await until(() => panel() !== null);
  expect(title()?.value).toBe('Rate limits by cost');
  send();
  await until(() => asked('merge.confirm').length === 1);
  expect(asked('merge.confirm')).toMatchObject([{ title: 'Rate limits by cost' }]);
});

it('closes at once for a dialog that takes its place, focus back where it was before the panel', async () => {
  const before = document.createElement('button');
  document.body.append(before);
  onTestFinished(() => before.remove());
  before.focus();
  await opened(stateOf());
  expect(panel()?.contains(document.activeElement)).toBe(true);
  act(() => {
    closeForDialog(TAB.id);
    // As that dialog opens, in the same press.
    expect(document.activeElement).toBe(before);
  });
  expect(panel()).toBeNull();
});

it('draws GitHub’s text without the characters that turn it around', async () => {
  await opened(stateOf({ base: 'main‮evil' }));
  expect(panel()?.textContent).toContain('mainevil');
  expect(panel()?.textContent).not.toMatch(/[‪-‮⁦-⁩]/);
});

const nextThread = () => registry().enabled('merge.nextThread', NO_TARGET);

it('goes to an unresolved thread with `]t` though none blocks the merge, and says why with none', async () => {
  onTestFinished(() => void (written.unresolved = undefined));
  await opened(stateOf());
  expect(nextThread()).toBe('Threads aren’t loaded yet');
  written.unresolved = 0;
  expect(nextThread()).toBe('No unresolved threads');
  written.unresolved = 2;
  expect(nextThread()).toBe(true);
});

it('goes to one that blocks the merge with `]t` before the threads are read', async () => {
  await opened(
    waitingOf({ blockers: [{ kind: 'conversations', unresolved: 1, cutShort: false }] }),
  );
  expect(nextThread()).toBe(true);
});

it('opens the page of the reason the keyboard is on with `gx`, or the pull request’s where it has none', async () => {
  const url = 'https://github.com/rozed-dev/e2e/actions/runs/1';
  await opened(
    waitingOf({
      blockers: [
        { kind: 'check', check: { name: 'ci', state: 'running', url } },
        { kind: 'conversations', unresolved: 1, cutShort: false },
      ],
    }),
  );
  ownPage = 0;
  runs('merge.open');
  expect(asked('merge.open')).toEqual([{ id: TAB.id, url }]);
  expect(ownPage).toBe(0);
  runs('merge.down');
  runs('merge.open');
  expect(asked('merge.open')).toHaveLength(1);
  expect(ownPage).toBe(1);
});
