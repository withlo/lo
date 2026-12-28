// The open box: what's in it, what main said of it, and what `⏎` does. Main reads the links and
// looks them up, says which pull requests were opened lately, and searches GitHub; the window never
// reads the clipboard itself, and asks main for the pull request link on it, if there's one, as the
// box opens.

import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { announce } from '../../../window/commands/notices.tsx';
import { client } from '../../../window/ipc.ts';
import { addAccount, signIn, signInAgain } from '../../accounts/window/shared.ts';
import { layersIn } from '../../stacks/window/shared.ts';
import { contract as tabs } from '../../tab/contract.ts';
import { activeTab } from '../../tab/window/shared.ts';
import type { Found, FoundPull, Opened, Preview, Refusal } from '../contract.ts';
import { loadRecent, openedLinks } from './actions.ts';
import { knownPull, type Row, type Searched } from './listing.ts';
import { main } from './main.ts';
import { layerPulls, rowKey, rowLink } from './pulls.ts';
import { recentStore } from './rows.ts';
import { readTyped, type RepoName, type Typed } from './typed.ts';
import { blockedWords, isNotPull, refusalReason, type BlockedWay } from './words.ts';

/**
 * Something the box was asked to do that failed, said under its field as an error: what failed, why
 * when that changes what the reader does, and main's own words behind Details. `retry` says `⏎`
 * looks the link up again.
 */
export interface BoxError {
  readonly title: string;
  readonly reason?: string | undefined;
  readonly details?: string | undefined;
  readonly retry?: boolean | undefined;
}

export interface BoxState {
  readonly open: boolean;
  readonly text: string;
  /** Whether main has said what the box opens with: the clipboard's link, and what's recent. */
  readonly ready: boolean;
  /** The pull request link on the clipboard, unless one opened from here already. */
  readonly clipboard: string | undefined;
  /** What main said of each link the box looked up, by the link. */
  readonly looked: ReadonlyMap<string, Preview>;
  /** Every pull request GitHub's search found since the box opened, as they came. */
  readonly found: readonly FoundPull[];
  /** What it said of the words last searched for, and why it couldn't, if it couldn't. */
  readonly searched: (Searched & Pick<Found, 'failed'>) | undefined;
  /** Whether main is opening a link, which another `⏎` doesn't open again. */
  readonly opening: boolean;
  /** Why the last try to open didn't, or to look the link up failed. */
  readonly error: BoxError | undefined;
  /** The row the keys are on, by its id. */
  readonly highlighted: string | undefined;
}

const closed: BoxState = {
  open: false,
  text: '',
  ready: false,
  clipboard: undefined,
  looked: new Map(),
  found: [],
  searched: undefined,
  opening: false,
  error: undefined,
  highlighted: undefined,
};

export const boxStore = createStore<BoxState>()(() => closed);

/** How long typing has to pause before Lo looks up what's typed. */
export const LOOK_AFTER = 200;

let timer: ReturnType<typeof setTimeout> | undefined;

/** The repository of the tab on screen, if it's of one. */
function repoOnScreen(): RepoName | undefined {
  const tab = activeTab();
  return tab !== undefined && 'repo' in tab ? { owner: tab.owner, repo: tab.repo } : undefined;
}

/** What's typed in the box, as Lo reads it with the tab on screen and the pull requests it knows. */
export function typedNow(state: BoxState = boxStore.getState()): Typed {
  return readTyped(state.text, repoOnScreen(), recentStore.getState().rows ?? []);
}

/**
 * Whether GitHub's search is asked for `words`: not for a letter, which is only the start, nor with a
 * link among them, which main never sends it.
 */
function searchable(words: string): boolean {
  return !words.includes('://') && (words.match(/[\p{L}\p{N}]/gu)?.length ?? 0) > 1;
}

/** Whether GitHub's search is yet to say what it finds for `typed`. */
export function searching(typed: Typed, { searched }: BoxState): boolean {
  return typed.kind === 'words' && searchable(typed.words) && searched?.words !== typed.words;
}

/** Looks up what's typed: a link main reads, a pull request Lo doesn't know, or words, on GitHub. */
function lookUp(): void {
  clearTimeout(timer);
  timer = undefined;
  const typed = typedNow();
  switch (typed.kind) {
    case 'empty':
      return;
    case 'pull':
    case 'link':
      look(typed);
      return;
    case 'words':
      if (searchable(typed.words)) search(typed.words);
      return;
    default:
      typed satisfies never;
  }
}

/** Whether the box knows the pull request `typed` names without asking main. */
function isKnown(typed: Extract<Typed, { kind: 'pull' }>): boolean {
  const { found } = boxStore.getState();
  const lately = recentStore.getState().rows;
  const tab = activeTab();
  const layers = layerPulls(tab, layersIn(tab?.id ?? ''));
  return knownPull(rowKey(typed.pull), { lately, layers, found }) !== undefined;
}

/** Asks main what the link of `typed` is, once, unless the box knows it. */
function look(typed: Extract<Typed, { kind: 'pull' | 'link' }>): void {
  const { link } = typed;
  if (boxStore.getState().looked.has(link) || (typed.kind === 'pull' && isKnown(typed))) return;
  main()
    .look({ text: link })
    .then(
      (preview) => {
        const { open, looked } = boxStore.getState();
        if (open) boxStore.setState({ looked: new Map(looked).set(link, preview) });
      },
      (error: unknown) => {
        console.error("Lo couldn't look the link up:", error);
        const now = typedNow();
        if ('link' in now && now.link === link) {
          boxStore.setState({
            error: { title: 'Couldn’t check the link', details: said(error), retry: true },
          });
        }
      },
    );
}

/** Asks GitHub's search for pull requests with `words` in their titles. */
function search(words: string): void {
  main()
    .search({ text: words })
    .catch((error: unknown): Found => {
      console.error("Lo couldn't search GitHub:", error);
      const details = said(error);
      const failed = { cause: { kind: 'unknown' }, ...(details ? { details } : {}) } as const;
      return { pulls: [], failed };
    })
    .then(({ pulls, failed }) => {
      const state = boxStore.getState();
      if (!state.open) return;
      // After those found before, which stay where they are.
      const had = new Set(state.found.map(rowKey));
      const found = [...state.found, ...pulls.filter((pull) => !had.has(rowKey(pull)))];
      const now = typedNow(state);
      const current = now.kind === 'words' && now.words === words;
      const keys = new Set(pulls.map(rowKey));
      boxStore.setState({ found, ...(current ? { searched: { words, keys, failed } } : {}) });
    })
    .catch((error: unknown) => console.error("Lo couldn't list what GitHub found:", error));
}

/**
 * Opens the box with `text` in it, or empty, listing the pull request the clipboard links to, if it
 * does, and those opened lately, once main has said both.
 */
export function openBox(text = ''): void {
  clearTimeout(timer);
  boxStore.setState({ ...closed, open: true, text });
  const link = main()
    .clipboard()
    .catch((error: unknown) => {
      console.error("Lo couldn't read the clipboard:", error);
      return null;
    });
  void Promise.all([link, loadRecent()]).then(([copied]) => {
    if (!boxStore.getState().open) return;
    // One opened from here is among the recent ones, and no longer what the reader has in hand.
    const clipboard = copied === null || openedLinks.has(copied) ? undefined : copied;
    boxStore.setState({ ready: true, clipboard });
    const offered = clipboardNow();
    if (offered?.kind === 'pull') look(offered);
  });
  lookUp();
}

/** The pull request the clipboard links to, as what's typed is read, while the box offers one. */
export function clipboardNow({ clipboard } = boxStore.getState()): Typed | undefined {
  return clipboard === undefined ? undefined : readTyped(clipboard, undefined, []);
}

export function closeBox(): void {
  clearTimeout(timer);
  boxStore.setState({ open: false });
}

/** Clears what the box held, once it has closed. */
export function boxClosed(): void {
  if (!boxStore.getState().open) boxStore.setState(closed);
}

/** What's typed changed: Lo looks it up once typing pauses. */
export function typeText(text: string): void {
  boxStore.setState({ text, error: undefined });
  clearTimeout(timer);
  timer = setTimeout(lookUp, LOOK_AFTER);
}

/** The keys or the pointer moved to row `id`, or to none. */
export function highlight(id: string | undefined): void {
  if (boxStore.getState().highlighted !== id) boxStore.setState({ highlighted: id });
}

/** What main said of the link in the box, or of the pull request named there, if it's said. */
export function currentPreview(state: BoxState = boxStore.getState()): Preview | undefined {
  const typed = typedNow(state);
  return 'link' in typed ? state.looked.get(typed.link) : undefined;
}

/** What main said went wrong, as it came, for Details. */
function said(error: unknown): string | undefined {
  if (error instanceof IpcError) return error.message;
  return error instanceof Error ? error.message : undefined;
}

/**
 * What opening a link did, as the window says it: a refusal carries its reason in words, for a
 * field that says why under itself, with code between backticks; empty where the title says it.
 */
export type OpenedHere =
  | Exclude<Opened, { kind: 'refused' }>
  | { readonly kind: 'refused'; readonly why: Refusal; readonly message: string };

/**
 * Opens `text`, as the account the reader `chose` if given, and closes the box once it has; or says
 * why it didn't. Main opens a pull request in its tab at once, whatever GitHub does, and hands any
 * other web link to the browser.
 */
export async function openText(
  text: string,
  chose?: { login: string; remember: 'owner' | 'repo' },
): Promise<OpenedHere | undefined> {
  boxStore.setState({ opening: true, error: undefined });
  try {
    const done = await main().open({ text, ...(chose === undefined ? {} : { chose }) });
    if (done.kind === 'refused') {
      const reason = refusalReason(done.why);
      const title = isNotPull(done.why) ? 'Not a pull request link' : 'Couldn’t open the link';
      boxStore.setState({ opening: false, error: { title, reason } });
      return { kind: 'refused', why: done.why, message: reason ?? '' };
    }
    if (done.kind === 'tab') openedLinks.add(text);
    boxStore.setState({ opening: false });
    closeBox();
    return done;
  } catch (error) {
    console.error("Lo couldn't open the link:", error);
    boxStore.setState({
      opening: false,
      error: { title: 'Couldn’t open the link', details: said(error) },
    });
    return undefined;
  }
}

/**
 * Opens `row`: its pull request, as the account main chooses, or as the row's own, which it then
 * remembers for the pull request's owner, or for its repository alone when the owner's repositories
 * open with another account.
 */
export function openListed(row: Row): void {
  if (boxStore.getState().opening) return;
  const chose = row.kind === 'as' ? { login: row.login, remember: row.remember } : undefined;
  void openText(rowLink(row.pull), chose);
}

/** What `⏎` does on `row`. */
export function rowAction(row: Row): string {
  // Its number, not a second "Open" beside the state's name.
  return row.kind === 'as' ? `Open as ${row.login}` : `Open #${row.pull.number}`;
}

/** `⏎` with no row to act on: what the box offers for what's in it. */
export function submit(): void {
  const state = boxStore.getState();
  if (state.opening) return;
  const typed = typedNow(state);
  if (state.error?.retry === true) {
    boxStore.setState({ error: undefined });
    lookUp();
    return;
  }
  if (typed.kind === 'words' && state.searched?.failed) {
    // Asked again from nothing, so the wait shows while it goes.
    boxStore.setState({ searched: undefined });
    lookUp();
    return;
  }
  if (!('link' in typed)) return;
  const preview = state.looked.get(typed.link);
  if (preview === undefined) {
    // Still looking it up: main reads it and opens it as it would.
    void openText(typed.link);
    return;
  }
  switch (preview.kind) {
    case 'empty':
    case 'invalid':
      return;
    case 'pull':
      void openText(typed.link);
      return;
    case 'web':
      if (preview.secure) void openText(typed.link);
      else void copyLink(preview.url);
      return;
    case 'blocked': {
      const { way } = blockedWords(preview.why, preview);
      if (way !== undefined) takeWay(way, typed.link);
      return;
    }
    default:
      preview satisfies never;
  }
}

/** Does what a way on for a pull request the box can't open, `link`, says. */
export function takeWay(way: BlockedWay, link: string): void {
  switch (way.kind) {
    case 'link':
      void openPage(way.url);
      return;
    case 'openAnyway':
      void openText(link);
      return;
    case 'signIn':
      closeBox();
      if (way.again) signInAgain();
      else signIn();
      return;
    case 'addAccount':
      closeBox();
      addAccount();
      return;
    case 'retry': {
      // Looked up again from nothing, so the wait shows while it goes.
      const looked = new Map(boxStore.getState().looked);
      looked.delete(link);
      boxStore.setState({ looked });
      lookUp();
      return;
    }
    default:
      throw new Error(`A way on Lo doesn’t know: ${JSON.stringify(way satisfies never)}`);
  }
}

/** Opens one of GitHub's pages for fixing what's wrong, such as asking for an approval. */
export async function openPage(url: string): Promise<void> {
  try {
    await client(tabs).openExternal({ url });
  } catch (error) {
    console.error("Lo couldn't open GitHub's page:", error);
    boxStore.setState({ error: { title: 'Couldn’t open GitHub’s page', details: said(error) } });
  }
}

/**
 * Copies a link Lo won't hand to the browser, for the person to open themselves, and closes the
 * box; or says why it couldn't.
 */
export async function copyLink(url: string): Promise<void> {
  try {
    await client(tabs).copy({ text: url });
    closeBox();
    announce('Copied link');
  } catch (error) {
    console.error("Lo couldn't copy the link:", error);
    boxStore.setState({ error: { title: 'Couldn’t copy the link', details: said(error) } });
  }
}
