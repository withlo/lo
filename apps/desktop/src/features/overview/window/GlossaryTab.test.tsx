// @vitest-environment jsdom
// A glossary's tab, drawn from what main said of the repo's definitions: its head, which shows
// whatever its body does; the skeletons it waits with; and its status bar, which says when the
// definitions were last checked and, only where the last check failed, why, in an item of its own,
// but for GitHub giving no answer, which the chip says.

import { commandsOf, findScope, holdRegistry, scopeTarget } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge, type FakeBridge } from '../../../window/test/bridge.ts';
import { scrollPast } from '../../../window/test/scrolled.ts';
import glossaryKeys from '../../glossary/keys.ts';
import type { GlossaryTab } from '../../tab/contract.ts';
import type { Setting } from '../../settings/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import { readTerms } from '../background/index.ts';
import type { Problem, StoreState } from '../contract.ts';
import { changeFailures } from './changes.ts';
import { editStore, forgetDrafts } from './edit.ts';
import { GlossaryTabView } from './GlossaryTab.tsx';
import { canFilter, canNextSuggestion } from './glossaries.ts';
import feature from './index.ts';
import { newTerm, newTermReady } from './shared.ts';
import { storeStates, terms, type RepoTerms } from './terms.ts';
import { workKey } from './working.ts';

const on = vi.hoisted(() => ({ tab: undefined as unknown, overviews: true }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => on.tab,
}));
/** `kept`, what `setting` is, but overviews off while a test says so. */
function valueOf<T>(setting: Setting<T>, kept: T): T {
  return setting.key === 'overview.on' && !on.overviews ? setting.schema.parse(false) : kept;
}
vi.mock(import('../../settings/window/shared.ts'), async (original) => {
  const shared = await original();
  return {
    ...shared,
    settingNow: (setting) => valueOf(setting, shared.settingNow(setting)),
    useSetting: (setting) => valueOf(setting, shared.useSetting(setting)),
  };
});

const TAB: GlossaryTab = {
  id: 'g',
  kind: 'glossary',
  owner: 'rozed-dev',
  repo: 'e2e',
  login: 'rozed-bot',
};
const REPO = { owner: 'rozed-dev', name: 'e2e' };

const BROKEN: Problem = { kind: 'failed', message: 'HTTP 502', retryAt: 5 };
const OFFLINE: Problem = {
  kind: 'offline',
  cause: { kind: 'offline' },
  message: 'getaddrinfo ENOTFOUND',
  retryAt: 5,
};

let bridge: FakeBridge;
/** How main answers Try again: as a test says. */
let checking: () => Promise<void> = () => Promise.resolve();

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const glossary = commandsOf(glossaryKeys).map((command) =>
    command.id === 'glossary.new'
      ? { ...command, handler: { run: newTerm, enabled: newTermReady } }
      : command,
  );
  holdRegistry(createRegistry([...glossary, ...feature.commands], 'mac'));
  bridge = installBridge({
    'overview.currentStore': () => undefined,
    'overview.retryStore': () => checking(),
    'settings.get': () => undefined,
  });
  on.tab = TAB;
});

afterEach(() => {
  act(() => {
    terms.set(TAB.id, { kind: 'reading' });
    storeStates.set(TAB.id, undefined);
    forgetDrafts();
  });
  bridge.calls.length = 0;
  checking = () => Promise.resolve();
  on.overviews = true;
});

/** Term `term`, as `terms.json` holds it. */
function entry(term: string) {
  return {
    term,
    definition: `what ${term} is.`,
    written: 'agent',
    by: { login: 'elle-kzn' },
    from: '#80',
    at: '2026-11-11T09:30:00Z',
  };
}

/** Two terms, read. */
function read(problem: Problem | null = null, checkedAt = minutes(4), readable = true): RepoTerms {
  const parsed = readTerms(
    new TextEncoder().encode(
      JSON.stringify({ format: 1, terms: { bucket: entry('bucket'), lease: entry('lease') } }),
    ),
  );
  if (!parsed.ok) throw new Error(parsed.problem.message);
  return {
    kind: 'read',
    repository: REPO,
    terms: {
      format: parsed.format,
      terms: new Map(parsed.terms.map((term) => [term.key, term])),
      names: new Map(parsed.names),
      waiting: new Map(parsed.waiting),
    },
    saved: false,
    checkedAt,
    problem,
    readable,
  };
}

/** `count` minutes ago. */
const minutes = (count: number) => Date.now() - count * 60_000 - 1_000;

/** What's known of the definitions, as main said it, last checked 4 minutes ago unless it says. */
function known(
  value: RepoTerms,
  problem: Problem | null = null,
  checkedAt = minutes(4),
  readable = true,
): void {
  const state: StoreState = {
    id: TAB.id,
    repository: { owner: 'rozed-dev', name: 'e2e' },
    found: { kind: 'none' },
    saved: false,
    checkedAt,
    problem,
    readable,
    push: true,
  };
  act(() => {
    storeStates.set(TAB.id, state);
    terms.set(TAB.id, value);
  });
}

function render(): HTMLElement {
  const host = document.createElement('div');
  // Where its details are put in the page.
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<GlossaryTabView tab={TAB} />));
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

const head = (host: HTMLElement) => host.querySelector('header');
const body = (host: HTMLElement) => host.querySelector('[data-lo-page-body]');
const bar = (host: HTMLElement) => host.querySelector('footer');
/** Who the head's button says the tab acts as. */
const account = (host: HTMLElement) =>
  head(host)?.querySelector('button[aria-haspopup="menu"]')?.getAttribute('aria-label');
const button = (within: Element | null | undefined, label: string) =>
  [...(within?.querySelectorAll('button') ?? [])].find((each) =>
    each.textContent.startsWith(label),
  );
const details = () => document.body.querySelector('[role="dialog"]');

describe('a glossary’s tab', () => {
  it('names the repo, its terms and the account in its head, the account nowhere else', () => {
    known(read());
    const host = render();
    expect(head(host)?.textContent).toContain('rozed-dev/e2e · 2 terms');
    expect(account(host)).toBe('as rozed-bot');
    expect(bar(host)?.textContent).not.toContain('rozed-bot');
    expect(bar(host)?.textContent).toMatch(/^Checked 4 min ago/);
    expect(bar(host)?.querySelector('[data-ball]')).toBeNull();
    expect(head(host)?.querySelector<HTMLInputElement>('input')?.disabled).toBe(false);
  });

  it('waits with its title, its account and its field, dimmed, and skeletons of the rest', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const host = render();
    expect(head(host)?.textContent).toContain('Glossary');
    expect(account(host)).toBe('as rozed-bot');
    expect(head(host)?.textContent).not.toContain('rozed-dev/e2e');
    expect(head(host)?.querySelector('.skeleton')).not.toBeNull();
    expect(head(host)?.querySelector<HTMLInputElement>('input')?.disabled).toBe(true);
    expect(canFilter()).toBe('Reading glossary…');
    expect(body(host)?.getAttribute('aria-busy')).toBe('true');
    act(() => void vi.advanceTimersByTime(300));
    // Its rows are 42 px tall, and the body of a window 1000 px tall is 816 px.
    expect(body(host)?.querySelectorAll('.lo-term-row').length).toBeGreaterThan(816 / 42);
    expect(bar(host)?.textContent).not.toContain('Checked');
    known(read());
    expect(head(host)?.querySelector('.skeleton')).toBeNull();
    expect(body(host)?.hasAttribute('aria-busy')).toBe(false);
    expect(body(host)?.querySelectorAll('[role="option"]')).toHaveLength(2);
  });

  it('gives its list the keys as anything around it is clicked', () => {
    known(read());
    const host = render();
    const list = body(host)?.querySelector<HTMLElement>('[role="listbox"]');
    act(() => {
      list?.blur();
      host.querySelector<HTMLElement>('[data-lo-glossary-tab]')?.focus();
    });
    expect(document.activeElement).toBe(list);
  });

  it('keeps its head on a page that can’t be read, and says why once', () => {
    known(
      { kind: 'unreadable', repository: REPO, why: { kind: 'problem', problem: BROKEN } },
      BROKEN,
    );
    const host = render();
    expect(head(host)?.textContent).toContain('rozed-dev/e2e');
    expect(account(host)).toBe('as rozed-bot');
    expect(head(host)?.querySelector('input')).toBeNull();
    expect(body(host)?.querySelector('[role="alert"]')?.textContent).toContain(
      'Can’t show the glossary',
    );
    expect(button(bar(host), 'Glossary')).toBeUndefined();
    expect(canFilter()).toBe('The glossary can’t be read');
  });

  it('keeps its list as a check fails, saying so in a red item after when it was checked, until one goes through', async () => {
    known(read());
    const host = render();
    known(read(BROKEN), BROKEN);
    expect(body(host)?.querySelectorAll('[role="option"]')).toHaveLength(2);
    expect(bar(host)?.textContent).toMatch(/^Checked 4 min agoGlossary/);
    const item = button(bar(host), 'Glossary');
    expect(item?.querySelector('[data-ball]')?.getAttribute('data-ball')).toBe('failed');
    act(() => item?.click());
    expect(details()?.textContent).toContain('Can’t check the glossary');
    let answer: (() => void) | undefined;
    checking = () => new Promise((resolve) => (answer = resolve));
    await act(async () => button(details(), 'Try again')?.click());
    expect(bridge.calls).toContainEqual(['overview.retryStore', { id: TAB.id }]);
    expect(details()?.querySelector('[aria-busy="true"]')?.textContent).toContain('Trying…');
    await act(async () => answer?.());
    known(read(null, minutes(0)), null, minutes(0));
    expect(button(bar(host), 'Glossary')).toBeUndefined();
  });

  it('says GitHub gave no answer in its chip, by its cause, and not in its status bar', () => {
    known(read(OFFLINE), OFFLINE);
    const host = render();
    expect(button(head(host), 'Offline')).toBeDefined();
    expect(bar(host)?.querySelector('[data-ball]')).toBeNull();
    const slow: Problem = { ...OFFLINE, cause: { kind: 'timeout' } };
    known(read(slow), slow);
    expect(button(head(host), 'No response')).toBeDefined();
    act(() => button(head(host), 'No response')?.click());
    expect(button(details(), 'Try again')).toBeDefined();
  });

  it('dims a row’s Try again offline, as its Edit term… is', () => {
    known(read());
    const run = vi.fn<() => void>();
    act(() =>
      changeFailures.setState({
        at: new Map([
          [
            workKey(TAB.id, 'bucket'),
            {
              title: 'Couldn’t dismiss the suggestion',
              reason: 'Offline.',
              details: undefined,
              action: { label: 'Try again', run },
              applies: () => true,
            },
          ],
        ]),
      }),
    );
    onTestFinished(() => act(() => changeFailures.setState({ at: new Map() })));
    const host = render();
    const again = () => button(body(host)?.querySelector('.lo-term-row__said'), 'Try again')!;
    act(() => again().click());
    expect(run).toHaveBeenCalledOnce();
    known(read(OFFLINE), OFFLINE);
    expect(again().getAttribute('aria-disabled')).toBe('true');
    expect(again().getAttribute('aria-description')).toBe('Offline');
    act(() => again().click());
    expect(run).toHaveBeenCalledOnce();
  });

  it('lists nothing GitHub refused the account, whatever its checks fail for since', () => {
    known(read());
    const host = render();
    for (const problem of [BROKEN, OFFLINE]) {
      known(read(problem, minutes(4), false), problem);
      expect(body(host)?.querySelectorAll('[role="option"]')).toHaveLength(0);
      expect(body(host)?.querySelector('[role="alert"]')?.textContent).toContain(
        'Can’t show the glossary',
      );
    }
    // Being read again: it waits.
    known(read(null, minutes(4), false));
    expect(body(host)?.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(body(host)?.getAttribute('aria-busy')).toBe('true');
    expect(canFilter()).toBe('Reading glossary…');
  });

  it('says nothing of what GitHub gave another account, until it’s read as its own', () => {
    const host = render();
    const none: RepoTerms = { kind: 'none', repository: REPO, problem: null };
    known(none, null, minutes(4), false);
    expect(body(host)?.textContent).not.toContain('No glossary yet');
    expect(body(host)?.getAttribute('aria-busy')).toBe('true');
    expect(canFilter()).toBe('Reading glossary…');
    known({ ...none, problem: BROKEN }, BROKEN, minutes(4), false);
    expect(body(host)?.textContent).not.toContain('No glossary yet');
    expect(body(host)?.querySelector('[role="alert"]')?.textContent).toContain(
      'Can’t show the glossary',
    );
    expect(canFilter()).toBe('The glossary can’t be read');
    known(none);
    expect(body(host)?.textContent).toContain('No glossary yet');
  });

  it('keeps focus as its list goes and comes back, as while it’s read as another account', () => {
    known(read());
    const host = render();
    const list = () => host.querySelector<HTMLElement>('[role="listbox"]');
    act(() => list()?.focus());
    expect(document.activeElement).toBe(list());
    known({ kind: 'reading' });
    expect(document.activeElement).toBe(host.querySelector('[data-lo-glossary-tab]'));
    known(read());
    expect(list()).not.toBeNull();
    expect(document.activeElement).toBe(list());
  });

  it('says what brings the row a key is for back, once it’s scrolled out of sight', () => {
    known(read());
    const host = render();
    const list = host.querySelector<HTMLElement>('[role="listbox"]')!;
    act(() => list.focus());
    const pane = host.querySelector<HTMLElement>('[data-lo-page-body]')!;
    scrollPast(pane, host.querySelector<HTMLElement>('[role="option"]')!);
    const bucket = { kind: 'term', term: 'bucket', row: true, onTerm: true } as const;
    const target = scopeTarget(findScope(list));
    expect(target).toMatchObject(bucket);
    if (target.kind === 'term') target.away?.line?.();
    expect(pane.scrollTop).toBe(100);
    expect(scopeTarget(findScope(list))).toEqual(bucket);
  });

  it('with overviews off, says so where its filter and Next suggestion are refused', () => {
    expect(canFilter()).toBe('Reading glossary…');
    on.overviews = false;
    const host = render();
    expect(body(host)?.textContent).toContain('Overviews are off');
    expect(canFilter()).toBe('Overviews are off');
    expect(canNextSuggestion()).toBe('Overviews are off');
  });

  it('with no glossary yet, still says when it checked, and that a check failed, and adds the first term', () => {
    known({ kind: 'none', repository: REPO, problem: BROKEN }, BROKEN);
    const host = render();
    expect(body(host)?.textContent).toContain('No glossary yet');
    expect(body(host)?.textContent).toContain(
      'Add a term here, or from a pull request’s overview.',
    );
    expect(bar(host)?.textContent).toMatch(/^Checked 4 min agoGlossary/);
    // Its key works with no list to be in.
    const root = host.querySelector('[data-lo-glossary-tab]');
    expect(root?.getAttribute('data-lo-scope')).toBe('glossary');
    act(() => button(body(host), 'New term…')?.click());
    expect(editStore.getState().open).toMatchObject({ held: 'none', login: 'rozed-bot' });
  });

  it('adds a term from its head and its status bar’s last hint, where the account may', () => {
    known(read());
    const host = render();
    expect(host.querySelector('[data-lo-glossary-tab]')?.hasAttribute('data-lo-scope')).toBe(false);
    const hints = [...(bar(host)?.querySelectorAll('button') ?? [])].map(
      (each) => each.textContent,
    );
    expect(hints.at(-1)).toMatch(/^New term…/);
    act(() => button(head(host), 'New term…')?.click());
    expect(editStore.getState().open).toMatchObject({ held: 'none', pull: undefined });
    act(() => forgetDrafts());
    known(read(OFFLINE), OFFLINE);
    expect(button(head(host), 'New term…')?.getAttribute('aria-disabled')).toBe('true');
    expect(newTermReady()).toBe('Offline');
  });

  it('with no terms left, says what to do', () => {
    const none = read();
    if (none.kind !== 'read') throw new Error('Not read.');
    known({ ...none, terms: { ...none.terms, terms: new Map(), names: new Map() } });
    const host = render();
    expect(body(host)?.textContent).toContain('No terms yet');
    expect(button(body(host), 'New term…')).toBeDefined();
  });
});
