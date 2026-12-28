// The open box: what's in it, what main said of it, the rows it lists for that, and what `⏎` does.
// Main reads the links and looks them up, says which pull requests were opened lately as they change,
// so the box draws them at once, and searches GitHub; the window never reads the clipboard itself, and
// asks main for the pull request link on it, if there's one, as the box opens.

import { hasAddress } from '@lo/github';
import type { PullLink } from '@lo/review';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { announce } from '../../../window/commands/notices.tsx';
import { client } from '../../../window/ipc.ts';
import { addAccount, signIn, signInAgain } from '../../accounts/window/shared.ts';
import { layersIn, onLayers } from '../../stacks/window/shared.ts';
import { contract as tabs, headingIn, type Heading } from '../../tab/contract.ts';
import { activeTab, type Tab } from '../../tab/window/shared.ts';
import type { Found, FoundPull, Opened, Preview, Refusal } from '../contract.ts';
import { openedLinks, refreshRecent } from './actions.ts';
import { grown, groupsOf, knownPull, type Groups, type Listing, type Row } from './listing.ts';
import { main } from './main.ts';
import { issueLink, layerPulls, rowKey, rowLink, sharedNames } from './pulls.ts';
import { recentStore } from './rows.ts';
import { readTyped, type RepoName, type Typed } from './typed.ts';
import {
  blockedWords,
  isNotPull,
  ON_GITHUB,
  refusalReason,
  wayLabel,
  type BlockedWay,
} from './words.ts';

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

/**
 * What GitHub's search said of some words: the pull requests it found, by {@link rowKey}, and why it
 * couldn't for an account, if it couldn't; or that it's yet to answer.
 */
export type Search =
  'asked' | { readonly keys: ReadonlySet<string>; readonly failed: Found['failed'] };

export interface BoxState {
  readonly open: boolean;
  readonly text: string;
  /**
   * What the text is, as Lo read it when it was typed: the pull requests it learns of since change
   * nothing a row opens.
   */
  readonly typed: Typed;
  /**
   * Whether some of the text wasn't typed: words of it are searched for only as the reader has them
   * searched, and a number alone is looked up only as it opens, since it may be a code to sign in with.
   */
  readonly pasted: boolean;
  /** The tab on screen as the box opened. */
  readonly here: Tab | undefined;
  /** The pull request the clipboard links to, unless one opened from here already. */
  readonly clipboard: PullLink | undefined;
  /** What main said of each link the box looked up, by the link. */
  readonly looked: ReadonlyMap<string, Preview>;
  /** Every pull request GitHub's search found since the box opened, as they came. */
  readonly found: readonly FoundPull[];
  /** What it said of the words it was asked for, by the words. */
  readonly searches: ReadonlyMap<string, Search>;
  /** The rows listed: while the text stays, they're only added to, under those there. */
  readonly groups: Groups;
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
  typed: { kind: 'empty' },
  pasted: false,
  here: undefined,
  clipboard: undefined,
  looked: new Map(),
  found: [],
  searches: new Map(),
  groups: [],
  opening: false,
  error: undefined,
  highlighted: undefined,
};

export const boxStore = createStore<BoxState>()(() => closed);

/** How long typing has to pause before Lo looks up what's typed. */
export const LOOK_AFTER = 200;

let timer: ReturnType<typeof setTimeout> | undefined;

/** Stops what the box follows while it's open. */
let stops: (() => void)[] = [];

/** What `text` is, as Lo reads it with tab `here` on screen and the pull requests opened lately. */
function read(text: string, here: Tab | undefined): Typed {
  const repo: RepoName | undefined = here !== undefined && 'repo' in here ? here : undefined;
  return readTyped(text, repo, recentStore.getState().rows ?? []);
}

/** The pull requests the box knows. */
function known({ here, found }: BoxState): Pick<Listing, 'lately' | 'layers' | 'found'> {
  const layers = layerPulls(here, layersIn(here?.id ?? ''));
  return { lately: recentStore.getState().rows, layers, found };
}

/** The names of repositories the box knows more than one owner's of, as {@link sharedNames} has them. */
export function namesShared(state: BoxState): ReadonlySet<string> {
  const { here, found, groups } = state;
  const rows = groups.flatMap(({ items }) => items);
  return sharedNames([
    ...(here !== undefined && 'repo' in here ? [here] : []),
    ...(recentStore.getState().rows ?? []),
    ...found,
    ...rows.flatMap((row) => ('pull' in row ? [row.pull] : [])),
  ]);
}

/** What the box lists for `state`. */
function listing(state: BoxState): Listing {
  const { here, typed, pasted, clipboard, error } = state;
  const search = searchNow(state);
  const answered = search === 'asked' ? undefined : search;
  const failed = answered !== undefined && answered.failed !== null;
  return {
    ...known(state),
    typed,
    clipboard,
    preview: currentPreview(state),
    unasked: error?.retry === true ? 'failed' : numberPasted(state) ? 'pasted' : undefined,
    keys: answered?.keys,
    offer:
      typed.kind === 'words' && searchable(typed.words)
        ? pasted
          ? 'always'
          : failed
            ? 'underRows'
            : undefined
        : undefined,
    onScreen: here?.kind === 'pull' ? rowKey(here) : undefined,
  };
}

/**
 * Changes the box, and lists its rows for that: those there stay where they are, with more under
 * them, unless it lists them `anew`, as for another text.
 */
function update(change: Partial<BoxState>, anew = false): void {
  const state = { ...boxStore.getState(), ...change };
  const now = groupsOf(listing(state));
  boxStore.setState({ ...change, groups: anew ? now : grown(state.groups, now) });
}

/**
 * Whether GitHub's search can be asked for `words`: not for a letter, which is only the start, nor
 * with an address among them, which main never sends it.
 */
function searchable(words: string): boolean {
  return (words.match(/[\p{L}\p{N}]/gu)?.length ?? 0) > 1 && !hasAddress(words);
}

/** What GitHub's search said of the words typed, or that it's asked: nothing until it is. */
export function searchNow({ typed, searches }: BoxState): Search | undefined {
  return typed.kind === 'words' ? searches.get(typed.words) : undefined;
}

/** Whether GitHub's search is yet to say what it finds for the words typed, asked or about to be. */
export function searching(state: BoxState): boolean {
  const { typed, pasted } = state;
  const search = searchNow(state);
  if (search !== undefined) return search === 'asked';
  return typed.kind === 'words' && !pasted && searchable(typed.words);
}

/** Whether the text is a number alone, some of it pasted. */
function numberPasted({ typed, pasted }: BoxState): boolean {
  return pasted && typed.kind === 'pull' && typed.bare;
}

/** Looks up what's typed: a link main reads, a pull request Lo doesn't know, or words, on GitHub. */
function lookUp(): void {
  clearTimeout(timer);
  timer = undefined;
  const state = boxStore.getState();
  const { typed } = state;
  switch (typed.kind) {
    case 'empty':
      return;
    case 'pull':
      if (!isKnown(typed) && !numberPasted(state)) look(typed.link);
      return;
    case 'link':
      look(typed.link);
      return;
    case 'words': {
      const search = searchNow(state);
      // Not again for words it has answered for, unless it couldn't.
      const due = search === undefined || (search !== 'asked' && search.failed !== null);
      if (due && !state.pasted && searchable(typed.words)) searchFor(typed.words);
      return;
    }
    default:
      typed satisfies never;
  }
}

/** Whether the box knows the pull request `typed` names without asking main. */
function isKnown(typed: Extract<Typed, { kind: 'pull' }>): boolean {
  return knownPull(rowKey(typed.pull), known(boxStore.getState())) !== undefined;
}

/** Asks main what `link` is, once. */
function look(link: string): void {
  if (boxStore.getState().looked.has(link)) return;
  main()
    .look({ text: link })
    .then(
      (preview) => {
        const { open, looked } = boxStore.getState();
        if (open) update({ looked: new Map(looked).set(link, preview) });
      },
      (error: unknown) => {
        console.error("Lo couldn't look the link up:", error);
        const { open, typed: now } = boxStore.getState();
        if (open && 'link' in now && now.link === link) {
          update({
            error: { title: 'Couldn’t check the link', details: said(error), retry: true },
          });
        }
      },
    );
}

/** Asks GitHub's search for pull requests with `words` in their titles. */
function searchFor(words: string): void {
  update({ searches: new Map(boxStore.getState().searches).set(words, 'asked') });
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
      const had = new Set(state.found.map(rowKey));
      update({
        found: [...state.found, ...pulls.filter((pull) => !had.has(rowKey(pull)))],
        searches: new Map(state.searches).set(words, { keys: new Set(pulls.map(rowKey)), failed }),
      });
    })
    .catch((error: unknown) => console.error("Lo couldn't list what GitHub found:", error));
}

/**
 * Opens the box with `text` in it, or empty, listing the pull requests Lo knows at once, and the one
 * the clipboard links to, if it does, as soon as main says so.
 */
export function openBox(text = ''): void {
  stop();
  const here = activeTab();
  update({ ...closed, open: true, text, here, typed: read(text, here) }, true);
  stops = [
    recentStore.subscribe((now, was) => {
      if (now.rows !== was.rows) update({});
    }),
    onLayers(() => update({})),
    askClipboard(),
  ];
  void refreshRecent();
  lookUp();
}

/**
 * Asks main for the pull request the clipboard links to. Its row goes first, where main answers
 * within the frame after the box's first, before anything could be pressed on what that one drew; and
 * under the others from then on. GitHub is asked nothing about it before it opens. Returns a function
 * that stops waiting for it.
 */
function askClipboard(): () => void {
  let stopped = false;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(settle);
  });
  const waiting: Waiting = { pressed: undefined };
  waitingFor = waiting;
  /** Whether its row may still go first. */
  const early = (): boolean => waitingFor === waiting;
  function settle(): void {
    if (!early()) return;
    cancelAnimationFrame(frame);
    waitingFor = undefined;
    waiting.pressed?.();
  }
  main()
    .clipboard()
    .catch((error: unknown) => {
      console.error("Lo couldn't read the clipboard:", error);
      return null;
    })
    .then((link) => {
      if (stopped) return;
      // One opened from here is among the recent ones, and no longer what the reader has in hand.
      const copied =
        link === null || openedLinks.has(link) ? undefined : readTyped(link, undefined, []);
      if (copied?.kind === 'pull') {
        const { typed, highlighted } = boxStore.getState();
        const onFirst = highlighted === undefined || highlighted === firstRow()?.id;
        update({ clipboard: copied.pull }, early() && typed.kind === 'empty' && onFirst);
      }
      settle();
    })
    .catch((error: unknown) => console.error("Lo couldn't offer the clipboard's link:", error));
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    if (early()) waitingFor = undefined;
  };
}

/** `⏎` pressed on the first row, or with none, before the clipboard's could go first. */
interface Waiting {
  pressed: (() => void) | undefined;
}

/** The wait for the clipboard's row, while it may still go first. */
let waitingFor: Waiting | undefined;

/** The first row listed, if there's any. */
function firstRow(): Row | undefined {
  return boxStore.getState().groups[0]?.items[0];
}

/**
 * Whether `⏎` on `row`, the first, or with none, waits for the clipboard's row, which may still go
 * before it: a frame at most, and then it opens the row that's first.
 */
function waits(row: Row | undefined): boolean {
  if (waitingFor === undefined || boxStore.getState().typed.kind !== 'empty') return false;
  if (row?.id !== firstRow()?.id) return false;
  waitingFor.pressed = () => {
    const first = firstRow();
    if (first && boxStore.getState().open) openListed(first);
  };
  return true;
}

/** Stops what's about to be asked, and what the box follows. */
function stop(): void {
  clearTimeout(timer);
  timer = undefined;
  for (const each of stops.splice(0)) each();
}

export function closeBox(): void {
  stop();
  boxStore.setState({ open: false });
}

/** Clears what the box held, once it has closed. */
export function boxClosed(): void {
  if (!boxStore.getState().open) boxStore.setState(closed);
}

/**
 * What's typed changed to `text`, by the input's own `event`: Lo looks it up once typing pauses, but
 * for words, or a number alone, that weren't all typed.
 */
export function typeText(text: string, event?: Event): void {
  const { here, pasted } = boxStore.getState();
  update(
    {
      text,
      typed: read(text, here),
      pasted: text !== '' && !typedAll(text, pasted, event),
      error: undefined,
    },
    true,
  );
  clearTimeout(timer);
  timer = setTimeout(lookUp, LOOK_AFTER);
}

/** How an input says its text was typed, letter by letter, or some of it taken out. */
const TYPED = /^(?:insertText|delete)/;

/**
 * Whether all of `text` was typed, once `event` made it that, where some of what was there was
 * `pasted` or not. What an input method or a dead key composed was typed, and comes as it ends.
 * Anything that isn't known to be typing isn't: a paste, a drop, or an undo that may have brought one
 * back.
 */
function typedAll(text: string, pasted: boolean, event: Event | undefined): boolean {
  if (!event) return true;
  const typed =
    event instanceof CompositionEvent ||
    (event instanceof InputEvent && TYPED.test(event.inputType));
  // What's typed over all of it leaves nothing of what was pasted.
  return typed && (!pasted || text === event.data);
}

/** The keys or the pointer moved to row `id`, or to none. */
export function highlight(id: string | undefined): void {
  if (boxStore.getState().highlighted !== id) boxStore.setState({ highlighted: id });
}

/** What main said of the link in the box, or of the pull request named there, if it's said. */
export function currentPreview(state: BoxState = boxStore.getState()): Preview | undefined {
  const { typed, looked } = state;
  return 'link' in typed ? looked.get(typed.link) : undefined;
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
 * why it didn't. Main opens a pull request in its tab at once, whatever GitHub does, showing
 * `heading`, what its row said of it, until GitHub answers, and hands any other web link to the
 * browser.
 */
export async function openText(
  text: string,
  chose?: { login: string; remember?: 'owner' | 'repo' },
  heading?: Heading,
): Promise<OpenedHere | undefined> {
  boxStore.setState({ opening: true, error: undefined });
  try {
    const done = await main().open({
      text,
      ...(chose === undefined ? {} : { chose }),
      ...(heading === undefined ? {} : { heading }),
    });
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
 * Does what `⏎` does on `row`. Its pull request opens as the account the row names, or the one main
 * chooses where it names none. A row for another account has main remember it for the pull request's
 * owner, or for its repository alone when the owner's repositories open with another. An issue opens
 * on GitHub. On one that can't be opened, it only says why again: what helps has rows of its own.
 */
export function openListed(row: Row): void {
  if (boxStore.getState().opening || waits(row)) return;
  switch (row.kind) {
    case 'search':
      searchAgain(row.words);
      return;
    case 'as': {
      const { pull, login, remember } = row;
      void openText(rowLink(pull), { login, remember }, headingIn(pull));
      return;
    }
    case 'way':
      takeWay(row.way);
      return;
    case 'pull': {
      const { pull, blocked } = row;
      if (blocked === undefined) {
        const chose = pull.login ? { login: pull.login } : undefined;
        void openText(rowLink(pull), chose, headingIn(pull));
        return;
      }
      if (blocked.why.kind === 'issue') {
        void openText(issueLink(pull));
        return;
      }
      const { title, reason } = blockedWords(blocked.why, blocked);
      boxStore.setState({ error: { title, reason, details: blocked.details } });
      return;
    }
    default:
      row satisfies never;
  }
}

/** What `⏎` does on `row`, unless it only says why it can't open. */
export function rowAction(row: Row): string | undefined {
  switch (row.kind) {
    case 'search':
      return 'Search GitHub';
    case 'as':
      return `Open as ${row.login}`;
    case 'way':
      return wayLabel(row.way);
    case 'pull':
      if (row.blocked?.why.kind === 'issue') return ON_GITHUB;
      // Its number, not a second "Open" beside the state's name.
      return row.blocked === undefined ? `Open #${row.pull.number}` : undefined;
    default:
      row satisfies never;
      return undefined;
  }
}

/** Has GitHub's search look for `words`, pasted or not, unless it's looking for them already. */
function searchAgain(words: string): void {
  if (boxStore.getState().searches.get(words) !== 'asked') searchFor(words);
}

/** What Try again does under the rows: looks the link up again, or has GitHub's search look again. */
export function tryAgain(): void {
  const { error, typed } = boxStore.getState();
  if (error?.retry === true) {
    update({ error: undefined });
    lookUp();
  } else if (typed.kind === 'words') searchAgain(typed.words);
}

/** `⏎` with no row to act on: what the box offers for what's in it. */
export function submit(): void {
  const state = boxStore.getState();
  if (state.opening || waits(undefined)) return;
  const { typed } = state;
  const search = searchNow(state);
  if (
    state.error?.retry === true ||
    (search !== undefined && search !== 'asked' && search.failed)
  ) {
    tryAgain();
    return;
  }
  if (!('link' in typed)) return;
  const preview = state.looked.get(typed.link);
  if (preview === undefined) {
    // Still looking it up: main reads it and opens it as it would.
    void openText(typed.link);
    return;
  }
  // Text that isn't a link does nothing, and a pull request has its row.
  if (preview.kind !== 'web') return;
  if (preview.secure) void openText(typed.link);
  else void copyLink(preview.url);
}

/** Does what `way` on says for the pull request named in the box, which it can't open. */
function takeWay(way: BlockedWay): void {
  const { typed, looked } = boxStore.getState();
  if (!('link' in typed)) return;
  const { link } = typed;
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
      // Looked up again from nothing, its rows too, so the wait shows while it goes.
      const others = new Map(looked);
      others.delete(link);
      update({ looked: others, error: undefined }, true);
      look(link);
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
