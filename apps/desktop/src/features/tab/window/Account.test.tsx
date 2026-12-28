// @vitest-environment jsdom
// Who a tab acts as, drawn: the button and its menu, what choosing a row does, and what's under the
// button once a switch came to nothing.

import { controlOf, holdRegistry, listen, NO_TARGET, type Registry } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
  type MockInstance,
} from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { loginImage } from '../../../window/images.ts';
import type { AccountStanding, PullView, Switched, Tab, TabAccounts } from '../contract.ts';
import { Account } from './Account.tsx';
import { accountsOf, askedFor, menus, refusals, switchesStore, switchTo } from './accounts.ts';
import { unlistedWords } from './accountWords.ts';
import feature from './index.ts';
import { PageAccount } from './shared.ts';
import { showPull, showTabs } from './store.ts';

const main = vi.hoisted(() => ({
  accounts: undefined as TabAccounts | undefined,
  /** Main can't say the accounts. */
  unlisted: false,
  switches: [] as unknown[],
  answer: { kind: 'sending', login: 'rozed-bot' } as Switched,
  opened: [] as string[],
}));

vi.mock('./main.ts', () => ({
  main: () => ({
    accountsFor: () =>
      main.unlisted
        ? Promise.reject(new Error('The database is locked.'))
        : Promise.resolve(main.accounts),
    switchAccount: (input: unknown) => {
      main.switches.push(input);
      return Promise.resolve(main.answer);
    },
    openExternal: ({ url }: { url: string }) => {
      main.opened.push(url);
      return Promise.resolve();
    },
  }),
}));

const signIns = vi.hoisted(() => ({ again: 0 }));
vi.mock('../../accounts/window/shared.ts', () => ({
  useAccounts: () => [],
  signInAgain: () => {
    signIns.again += 1;
  },
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

let registry: Registry;
let runs: MockInstance<Registry['run']>;

beforeEach(() => {
  registry = createRegistry(feature.commands ?? [], 'mac');
  runs = vi.spyOn(registry, 'run').mockReturnValue(true);
  holdRegistry(registry);
  showTabs({
    tabs: [{ id: 'a', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 }],
    active: 'a',
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only who it acts as is read.
  showPull({ id: 'a', acting: { kind: 'account', login: 'rozed-bot' } } as PullView);
});

afterEach(() => {
  act(() => {
    menus.set('a', undefined);
    refusals.set('a', undefined);
    accountsOf.set('a', undefined);
  });
  main.unlisted = false;
  main.switches = [];
  main.opened = [];
  main.answer = { kind: 'sending', login: 'rozed-bot' };
  vi.clearAllMocks();
});

let order = 0;

/** Has main say the accounts are `standings`, as the menu next opens. */
function says(standings: Readonly<Record<string, AccountStanding>>, using = 'rozed-bot'): void {
  order += 1;
  main.accounts = {
    id: 'a',
    owner: 'rozed-dev',
    repo: 'e2e',
    using,
    order,
    accounts: Object.entries(standings).map(([login, standing]) => ({ login, standing })),
  };
}

function draw(node: ReactNode): HTMLElement {
  const host = document.createElement('div');
  host.id = 'root';
  host.className = 'lo-app';
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

const header = (asked?: { logins: string[]; choose: (login: string) => void }) =>
  draw(<Account id="a" owner="rozed-dev" repo="e2e" account="rozed-bot" asked={asked} />);

const button = () => document.querySelector<HTMLElement>('button[aria-haspopup="menu"]')!;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
const row = (label: string) => rows().find((each) => each.textContent?.includes(label));

/** The "Try again" under the button. */
const again = () =>
  [...document.querySelectorAll('button')].find((each) => each.textContent === 'Try again');

const highlighted = () => rows().find((each) => each.hasAttribute('data-highlighted'));

/** Presses `Esc` at `target`. */
function esc(target: Element): void {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
}

/** Closes the menu of tab `a`. */
async function closed(): Promise<void> {
  await act(async () => {
    menus.set('a', undefined);
    await Promise.resolve();
  });
}

/** Presses `⏎` where focus is, or holds it down. */
async function enter(repeat = false): Promise<void> {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }),
    );
    await new Promise((settle) => setTimeout(settle, 0));
  });
}

/** Clicks `element`, a pointer's click unless it's a key's, and lets what it starts settle. */
async function click(element: Element | undefined, detail = 1): Promise<void> {
  await act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    await new Promise((settle) => setTimeout(settle, 0));
  });
}

const CAN: AccountStanding = { kind: 'can' };

/** An account whose organization requires single sign-on. */
const SSO = {
  kind: 'cant',
  cause: { kind: 'sso', org: 'rozed-dev' },
  link: {
    label: 'Authorize on GitHub',
    url: 'https://github.com/orgs/rozed-dev/sso?authorization_request=A',
  },
} satisfies AccountStanding;

/** The pictures drawn in `within`, by where each loads from. */
function pictures(within: Element | undefined): (string | null)[] {
  return [...(within?.querySelectorAll('img') ?? [])].map((each) => each.getAttribute('src'));
}

describe('the account in a header', () => {
  it('opens the menu of the repo’s accounts under the button, which switches to the one chosen', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    await click(button());
    expect(document.querySelector('[role="menu"]')?.textContent).toContain(
      'Account for rozed-dev/e2e',
    );
    expect(button().getAttribute('aria-expanded')).toBe('true');
    // Each with its picture, as the button has its own once its name gives way to it.
    expect(pictures(row('elle-kzn'))).toEqual([loginImage('elle-kzn', 'xs')]);
    expect(pictures(button())).toEqual([loginImage('rozed-bot', 'xs')]);
    expect(
      rows().map((each) => [each.getAttribute('role'), each.getAttribute('aria-checked')]),
    ).toEqual([
      ['menuitemradio', 'true'],
      ['menuitemradio', 'false'],
      ['menuitem', null],
    ]);
    await click(row('elle-kzn'));
    expect(main.switches).toEqual([{ id: 'a', login: 'elle-kzn' }]);
    expect(button().getAttribute('aria-expanded')).toBeNull();
  });

  it('only closes for the account in use', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    await click(button());
    await click(row('rozed-bot'));
    expect(menus.get('a')).toBeUndefined();
    expect(main.switches).toEqual([]);
  });

  it('opens with the first account it can be switched to highlighted by key, else the one in use, and none by the pointer', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    await click(button(), 0);
    await vi.waitFor(() => expect(highlighted()?.textContent).toBe('elle-kzn'));
    await closed();
    // Never what puts one right, which opens a browser.
    says({ 'elle-kzn': SSO, 'rozed-bot': CAN });
    await click(button(), 0);
    await vi.waitFor(() => expect(highlighted()?.textContent).toBe('rozed-bot'));
    await closed();
    await click(button());
    expect(highlighted()).toBeUndefined();
  });

  it('switches on a fresh `⏎` alone, not as the one that opened it is held', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    await click(button(), 0);
    await vi.waitFor(() => expect(highlighted()?.textContent).toBe('elle-kzn'));
    await enter(true);
    expect(menus.get('a')).toBeDefined();
    expect(main.switches).toEqual([]);
    await enter();
    expect(menus.get('a')).toBeUndefined();
    expect(main.switches).toEqual([{ id: 'a', login: 'elle-kzn' }]);
  });

  it('opens what puts an account right, and adds one', async () => {
    says({
      'rozed-bot': CAN,
      'elle-kzn': SSO,
      'mira-chen': { kind: 'cant', cause: { kind: 'signedOut', login: 'mira-chen' }, link: null },
    });
    header();
    await click(button());
    await click(row('Authorize on GitHub'));
    expect(main.opened).toEqual([SSO.link.url]);
    await click(button());
    await click(row('Sign in again'));
    expect(signIns.again).toBe(1);
    await click(button());
    await click(row('Add account…'));
    expect(runs).toHaveBeenCalledWith('accounts.addAccount', NO_TARGET);
    expect(main.switches).toEqual([]);
  });

  it('opens a tab that asks as the account chosen, from the button that asks', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN, 'mira-chen': CAN }, 'nobody');
    const choose = vi.fn<(login: string) => void>();
    header({ logins: ['rozed-bot', 'elle-kzn'], choose });
    const asks = document.createElement('button');
    document.body.append(asks);
    onTestFinished(() => asks.remove());
    const open = () =>
      act(async () => {
        askedFor('a', asks);
        await new Promise((settle) => setTimeout(settle, 0));
      });
    await open();
    expect(asks.getAttribute('aria-expanded')).toBe('true');
    await click(row('elle-kzn'));
    expect(choose).toHaveBeenCalledExactlyOnceWith('elle-kzn');
    expect(main.switches).toEqual([]);
    // One that can see it only since the tab asked is switched to.
    await open();
    await click(row('mira-chen'));
    expect(choose).toHaveBeenCalledOnce();
    expect(main.switches).toEqual([{ id: 'a', login: 'mira-chen' }]);
  });

  it('says why a switch came to nothing under the button that asks which account it opens with', async () => {
    const asks = document.createElement('div');
    asks.setAttribute('data-lo-accounts', '');
    const choose = asks.appendChild(document.createElement('button'));
    document.body.append(asks);
    onTestFinished(() => asks.remove());
    const placed = vi.spyOn(choose, 'getBoundingClientRect');
    draw(<Account id="a" owner="rozed-dev" repo="e2e" account={undefined} />);
    await act(() => switchTo('a', { owner: 'rozed-dev', repo: 'e2e' }, 'mira-chen'));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Couldn’t switch to mira-chen',
    );
    await vi.waitFor(() => expect(placed).toHaveBeenCalled());
  });

  it('takes no press while the repo is switched', async () => {
    says({ 'rozed-bot': CAN });
    header();
    act(() => switchesStore.setState(new Map([['rozed-dev/e2e', 'elle-kzn']]), true));
    expect(button().getAttribute('aria-busy')).toBe('true');
    await click(button());
    expect(menus.get('a')).toBeUndefined();
    act(() => switchesStore.setState(new Map(), true));
  });

  it('says under the button why a switch came to nothing, with the way on, until Esc', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    const focused = document.activeElement;
    await click(button());
    await click(row('elle-kzn'));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Couldn’t switch to elle-kzn Something is still sending as rozed-bot.',
    );
    expect(button().getAttribute('aria-label')).toBe('as rozed-bot');
    // It takes no focus.
    expect(document.activeElement).toBe(focused);
    await click(again());
    expect(main.switches).toHaveLength(2);
    const refused = refusals.get('a');
    expect(refused).toBeDefined();
    // Wherever focus is, ahead of what `Esc` does there, but in what it closes of its own, which it
    // closes too: a dialog, or a palette with a scope of its own inside it, as the file finder has.
    const stop = listen(window, registry);
    for (const [outer, inner] of [
      ['dialog', undefined],
      ['palette', 'finder'],
    ] as const) {
      const box = document.createElement('div');
      box.setAttribute('data-lo-scope', outer);
      const field = document.createElement('div');
      if (inner !== undefined) field.setAttribute('data-lo-scope', inner);
      field.tabIndex = -1;
      box.append(field);
      document.body.append(box);
      field.focus();
      const reached = vi.fn<() => void>();
      field.addEventListener('keydown', reached);
      esc(field);
      expect(reached).toHaveBeenCalledOnce();
      box.remove();
    }
    act(() => refusals.set('a', refused));
    esc(document.body);
    expect(refusals.get('a')).toBeUndefined();
    stop();
  });

  it('has the reason across what’s under the button, then the way on, then Details', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    main.answer = { kind: 'refused', cause: SSO.cause, link: SSO.link, details: 'HTTP 403' };
    header();
    await click(button());
    await click(row('elle-kzn'));
    const said = document.querySelector('[role="alert"]');
    expect(said?.textContent).toBe(
      'Couldn’t switch to elle-kzn rozed-dev requires single sign-on.',
    );
    // Red, as it failed, and its buttons under its words, on a row of their own.
    expect(said?.querySelector('.text-danger')).not.toBeNull();
    const buttons = said?.nextElementSibling?.querySelectorAll('button');
    expect([...(buttons ?? [])].map((each) => each.textContent)).toEqual([
      'Authorize on GitHub',
      'Details',
    ]);
    await click(buttons?.[0]);
    expect(main.opened).toEqual([SSO.link.url]);
    expect(refusals.get('a')).toBeUndefined();
  });

  it('says under the button why its menu didn’t open, and opens it once it can', async () => {
    vi.spyOn(console, 'error').mockReturnValue();
    main.unlisted = true;
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    button().focus();
    await click(button());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      unlistedWords(undefined).title,
    );
    expect(rows()).toEqual([]);
    await click(again());
    expect(refusals.get('a')).toBeDefined();
    expect(rows()).toEqual([]);
    main.unlisted = false;
    again()?.focus();
    await click(again());
    expect(refusals.get('a')).toBeUndefined();
    expect(row('elle-kzn')).toBeDefined();
    // By the pointer, with focus to go back where it was before "Try again" had it.
    const menu = menus.get('a');
    expect(menu?.keyed).toBe(false);
    expect(menu?.opener === button()).toBe(true);
    expect(menu?.from === button()).toBe(true);
    expect(main.switches).toEqual([]);
  });

  it('has the command open it by its key', async () => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    header();
    runs.mockRestore();
    expect(controlOf('tab.chooseAccount')).toMatchObject({ off: undefined, keys: ['g', 'a'] });
    await act(async () => {
      registry.run('tab.chooseAccount', NO_TARGET);
      await new Promise((settle) => setTimeout(settle, 0));
    });
    expect(menus.get('a')?.keyed).toBe(true);
    // Elsewhere there's no account to choose.
    showTabs({ tabs: [{ id: 'r', kind: 'recent' }], active: 'r' });
    expect(controlOf('tab.chooseAccount')?.off).toBe('No account to choose');
  });
});

describe('the account in a merge queue’s page, or a glossary’s', () => {
  const repo = { owner: 'rozed-dev', repo: 'e2e', login: 'rozed-bot' };
  const pages: readonly Extract<Tab, { kind: 'queue' | 'glossary' }>[] = [
    { id: 'a', kind: 'queue', ...repo, branch: 'main' },
    { id: 'a', kind: 'glossary', ...repo },
  ];

  it.each(pages)('opens its tab’s own menu by the key, which switches it: a $kind', async (tab) => {
    says({ 'rozed-bot': CAN, 'elle-kzn': CAN });
    showTabs({ tabs: [tab], active: 'a' });
    draw(<PageAccount tab={tab} />);
    runs.mockRestore();
    expect(button().getAttribute('aria-label')).toBe('as rozed-bot');
    expect(controlOf('tab.chooseAccount')?.off).toBeUndefined();
    await act(async () => {
      // As on a row of the queue's, which names no account.
      registry.run('tab.chooseAccount', { kind: 'row', row: 'queued-260' });
      await new Promise((settle) => setTimeout(settle, 0));
    });
    expect(menus.get('a')?.keyed).toBe(true);
    expect(menus.get('a')?.opener === button()).toBe(true);
    expect(document.body.textContent).toContain('Account for rozed-dev/e2e');
    await act(async () => {
      row('elle-kzn')?.click();
      await new Promise((settle) => setTimeout(settle, 0));
    });
    await vi.waitFor(() => expect(main.switches).toEqual([{ id: 'a', login: 'elle-kzn' }]));
    // While it's switched, the key has nothing to say, as its button.
    act(() => switchesStore.setState(new Map([['rozed-dev/e2e', 'elle-kzn']]), true));
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(controlOf('tab.chooseAccount')?.off).toBe('');
    act(() => switchesStore.setState(new Map(), true));
  });
});
