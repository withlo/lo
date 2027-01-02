// @vitest-environment jsdom
// The open box as drawn: its rows, what it says without any, and its buttons, each of which goes
// with what it acted on while the field keeps focus, so typing and `⏎` go on working in it.

import { act } from 'react';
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
import { installBridge } from '../../../window/test/bridge.ts';
import type * as AccountsShared from '../../accounts/window/shared.ts';
import type { FoundPull, Preview, RecentPull } from '../contract.ts';
import { boxClosed, closeBox, openBox } from './box.ts';
import open from './index.ts';
import { OpenBox } from './OpenBox.tsx';
import { recentStore } from './rows.ts';

/** The accounts signed in, as many as a test says. */
const accounts = vi.hoisted(() => ({ list: [] as { login: string }[] }));
vi.mock('../../accounts/window/shared.ts', async (original) => ({
  ...(await original<typeof AccountsShared>()),
  useAccounts: () => accounts.list,
  useSignedIn: () => (accounts.list.length > 0 ? 'signedIn' : 'none'),
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const ISSUE = 'https://github.com/rozed-dev/e2e/issues/12';
const issue: Preview = { kind: 'web', url: ISSUE, github: true, page: 'issue', secure: true };

/** Pull request `number` of rozed-dev/e2e, as GitHub's search finds it. */
function found(number: number, title: string): FoundPull {
  const by = { author: 'octocat', login: 'rozed-bot' };
  return { owner: 'rozed-dev', repo: 'e2e', number, title, state: 'merged', ...by };
}

const lately: RecentPull = {
  ...found(80, 'Retry with backoff'),
  state: 'open',
  viewed: { viewed: 2, files: 7 },
  openedAt: 0,
};

/** What the window's bridge answers, which each test sets: the feature's client keeps one bridge. */
const answers: Record<string, (input: unknown) => unknown> = {};
installBridge(answers);

// Base UI moves focus on the next animation frame, which never comes here.
let frame: MockInstance<typeof window.requestAnimationFrame> | undefined;

beforeEach(() => {
  frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
  createRegistry(open.commands, 'mac');
  answers['open.clipboard'] = () => null;
  answers['open.refreshRecent'] = () => undefined;
  recentStore.setState({ rows: [lately] });
});

afterEach(() => {
  act(() => {
    closeBox();
    boxClosed();
    recentStore.setState({ rows: undefined });
  });
  frame?.mockRestore();
  for (const channel of Object.keys(answers)) Reflect.deleteProperty(answers, channel);
  accounts.list = [];
  document.body.replaceChildren();
});

/** Lets the bridge's answers, and what waits on them, run. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  });
}

/** The box, open on `text`, as the window draws it, until the test ends. */
async function render(text: string): Promise<HTMLInputElement> {
  const page = document.createElement('div');
  page.id = 'root';
  document.body.append(page);
  const root = createRoot(page);
  onTestFinished(() => act(() => root.unmount()));
  act(() => root.render(<OpenBox />));
  act(() => openBox(text));
  await settle();
  const field = document.querySelector('[data-lo-scope="palette"] input');
  if (!(field instanceof HTMLInputElement)) throw new Error('No field in the box.');
  return field;
}

/** Pastes `text` over all of `field`, as an input has it: its own value first, and then its event. */
function paste(field: HTMLInputElement, text: string): void {
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', text, field);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
  });
}

/** Presses the button named `label` in the box, as a click that gives it focus first. */
async function press(label: string): Promise<void> {
  const button = [...document.querySelectorAll('[data-lo-scope="palette"] button')].find((each) =>
    each.textContent.startsWith(label),
  );
  if (!(button instanceof HTMLButtonElement)) throw new Error(`No button "${label}".`);
  button.focus();
  expect(document.activeElement).toBe(button);
  act(() => button.click());
  await settle();
}

/** The one opened lately's row. */
const LATELY = 'e2e #80Retry with backoffoctocat2 / 7';

/** What failed, as the box says it. */
function said(): string | null | undefined {
  return document.querySelector('[role="alert"]')?.textContent;
}

/** What each row of the box says. */
function rows(): (string | null)[] {
  return [...document.querySelectorAll('[role="option"]')].map((row) => row.textContent);
}

/** The box, whether it shows or not. */
function popup(): Element | null {
  return document.querySelector('[data-lo-scope="palette"]');
}

/** How many of the box and the scrim behind it don't show yet. */
function unseen(): number {
  return document.querySelectorAll('[data-unseen]').length;
}

describe('the open box as it opens', () => {
  it('has focus from the press, and shows once it has its first rows, the first one highlighted', async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    answers['open.clipboard'] = () => promise;
    answers['open.open'] = () => ({ kind: 'tab', id: 't1' });
    const field = await render('');
    expect(document.activeElement).toBe(field);
    expect(unseen()).toBe(2);
    expect(rows()).toEqual([]);
    resolve('https://github.com/rozed-dev/e2e/pull/78');
    await settle();
    expect(unseen()).toBe(0);
    expect(rows()).toEqual(['e2e #78From clipboard', LATELY]);
    expect(popup()?.querySelector('[data-highlighted]')?.textContent).toBe('e2e #78From clipboard');
    expect(popup()?.textContent).toContain('Open #78');
  });

  it('shows at once as it’s typed in', async () => {
    answers['open.clipboard'] = () => new Promise(() => {});
    const field = await render('');
    act(() => {
      Reflect.set(HTMLInputElement.prototype, 'value', 'retry', field);
      field.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'y' }),
      );
    });
    expect(unseen()).toBe(0);
    expect(rows()).toEqual([LATELY]);
  });
});

describe('the open box’s rows', () => {
  it('are the pull requests Lo knows, and then those GitHub’s search finds for words', async () => {
    await render('');
    expect(rows()).toEqual([LATELY]);
    // Its icon says how it stands, and the foot what `⏎` does on it.
    expect(document.querySelector('[role="option"] [aria-label="Open"]')).not.toBeNull();
    expect(document.body.textContent).toContain('Open #80');

    answers['open.search'] = () => ({ pulls: [found(5, 'Retry on 502')], failed: null });
    act(() => openBox('retry'));
    expect(document.body.textContent).toContain('Searching GitHub…');
    await settle();
    expect(rows()).toEqual([LATELY, 'e2e #5Retry on 502octocat']);
    expect(document.body.textContent).toContain('On GitHub');
    expect(document.body.textContent).not.toContain('Searching GitHub…');
  });

  it('say that only the recent ones were looked at where GitHub wasn’t asked', async () => {
    answers['open.search'] = () => ({ pulls: [], failed: null });
    await render('parser');
    expect(document.body.textContent).toContain('No recent pull requests match “parser”');
    accounts.list = [{ login: 'rozed-bot' }];
    act(() => openBox('x'));
    await settle();
    expect(document.body.textContent).toContain('No recent pull requests match “x”');
  });

  it('give way to what happened when there are none: no match, or a search that failed', async () => {
    accounts.list = [{ login: 'rozed-bot' }];
    answers['open.search'] = () => ({ pulls: [], failed: null });
    await render('parser');
    expect(rows()).toEqual([]);
    expect(document.body.textContent).toContain('No pull requests match “parser”');

    answers['open.search'] = () => ({ pulls: [], failed: { cause: { kind: 'github' } } });
    act(() => openBox('lexer'));
    await settle();
    expect(said()).toContain('Couldn’t search GitHub');
    expect(document.body.textContent).not.toContain('No pull requests match');
  });

  it('stay as a search fails, which says why under them, with Try again', async () => {
    const resets = new Date(2026, 10, 11, 12, 34).getTime();
    let limited = true;
    answers['open.search'] = () =>
      limited
        ? { pulls: [], failed: { cause: { kind: 'rateLimit', resets } } }
        : { pulls: [found(5, 'Retry on 502')], failed: null };
    await render('retry');
    expect(rows()).toEqual([LATELY, 'Search GitHub for “retry”']);
    expect(said()).toContain('Couldn’t search GitHub');
    expect(said()).toMatch(/12:34/);
    limited = false;
    await press('Try again');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(rows()).toEqual([LATELY, 'Search GitHub for “retry”', 'e2e #5Retry on 502octocat']);
  });

  it('say whose a repository is where another’s has its name', async () => {
    answers['open.search'] = () => ({
      pulls: [{ ...found(5, 'Retry on 502'), owner: 'octocat' }],
      failed: null,
    });
    await render('retry');
    expect(rows()).toEqual([
      'rozed-dev/e2e #80Retry with backoffoctocat2 / 7',
      'octocat/e2e #5Retry on 502octocat',
    ]);
  });

  it('name the account each opens as with more than one signed in', async () => {
    accounts.list = [{ login: 'rozed-bot' }, { login: 'ada' }];
    answers['open.search'] = () => ({
      pulls: [{ ...found(5, 'Retry on 502'), login: 'ada' }],
      failed: null,
    });
    await render('retry');
    expect(rows()).toEqual([`${LATELY}rozed-bot`, 'e2e #5Retry on 502octocatada']);
  });

  it('draw no direction control a title or a login has', async () => {
    recentStore.setState({
      rows: [{ ...lately, title: 'Retry \u202Eko\u202C', author: 'a\u2066b' }],
    });
    await render('');
    expect(rows()).toEqual(['e2e #80Retry koab2 / 7']);
  });

  it('keep one for a number its repository lacks, which says so', async () => {
    const lacks = { kind: 'blocked', owner: 'rozed-dev', repo: 'e2e', number: 8 } as const;
    answers['open.look'] = (): Preview => ({ ...lacks, why: { kind: 'missing' } });
    await render('e2e#8');
    expect(rows()).toEqual(['e2e has no #8']);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('say of a number that’s an issue’s that it is, and what ⏎ does with it', async () => {
    const lacks = { kind: 'blocked', owner: 'rozed-dev', repo: 'e2e', number: 8 } as const;
    answers['open.look'] = (): Preview => ({ ...lacks, why: { kind: 'issue' } });
    await render('e2e#8');
    expect(rows()).toEqual(['e2e #8 is an issue']);
    expect(document.body.textContent).toContain('Open on GitHub');
    expect(said()).toBeUndefined();
  });

  it('have what helps with one that can’t be opened under it, and why under them all', async () => {
    const hidden = { kind: 'blocked', owner: 'rozed-dev', repo: 'e2e', number: 8 } as const;
    answers['open.look'] = (): Preview => ({ ...hidden, why: { kind: 'hidden', signedIn: true } });
    await render('e2e#8');
    expect(rows()).toEqual(['e2e #8Can’t open it', 'Add account…', 'Open on GitHub']);
    const why = 'It doesn’t exist, or none of your accounts can see it.';
    expect(said()).toContain(why);
    act(() => document.querySelector<HTMLElement>('[role="option"]')?.click());
    await settle();
    expect(said()).toContain(why);
    expect(rows()).toHaveLength(3);
  });

  it('say a number pasted opens, with no wait for what it is', async () => {
    paste(await render(''), '482913');
    expect(rows()).toEqual(['Open #482913e2e']);
    expect(document.querySelector('[role="option"] .skeleton')).toBeNull();
  });

  it('end with one that searches for what’s pasted, and say what that finds', async () => {
    answers['open.search'] = () => ({ pulls: [], failed: null });
    paste(await render(''), 'parser');
    expect(rows()).toEqual(['Search GitHub for “parser”']);
    act(() => document.querySelector<HTMLElement>('[role="option"]')?.click());
    await settle();
    expect(rows()).toEqual(['Search GitHub for “parser”']);
    expect(document.body.textContent).toContain('Nothing found on GitHub');
  });
});

describe('the open box’s buttons', () => {
  it('give the field focus back as the link note’s button goes', async () => {
    answers['open.look'] = () => issue;
    // Main's answer waits, so the box shows it opening, with the button gone.
    answers['open.open'] = () => new Promise(() => undefined);
    const field = await render(ISSUE);
    await press('Open on GitHub');
    expect(document.body.textContent).toContain('Opening link…');
    expect(document.body.textContent).not.toContain('Open on GitHub');
    expect(document.activeElement).toBe(field);
  });

  it('give the field focus back as Try again goes', async () => {
    let fails = true;
    answers['open.look'] = () => {
      if (fails) throw new Error('The bridge went away.');
      return issue;
    };
    const field = await render(ISSUE);
    expect(said()).toContain('Couldn’t check the link');
    // The alert is a live region of its own, in none that says the box's lines.
    expect(document.querySelector('[role="status"] [role="alert"]')).toBeNull();
    fails = false;
    await press('Try again');
    expect(document.body.textContent).not.toContain('Couldn’t check the link');
    expect(document.activeElement).toBe(field);
  });
});
