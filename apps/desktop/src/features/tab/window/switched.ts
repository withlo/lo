// Who each view of a pull request's tab acts as, as it's followed by what the window keeps for an
// account: as its repository is switched to another, what's the account's own goes, and comes back
// as the other's is read. The tab feature says so here; other features hear it through `shared.ts`.

import { sameLogin } from '@lo/github';

import type { PullView } from '../contract.ts';
import type { LeftBehind } from './accountWords.ts';

/** What a feature does as a view's repository is switched from account `from` to account `to`. */
export interface OnSwitch {
  /**
   * What `from` leaves behind in view `view`, before anything of it goes: at once, or as main says,
   * where the window doesn't keep it. Asked only where the switch was asked for here.
   */
  readonly left?: ((view: string, from: string) => Left) | undefined;
  /** What `from` leaves behind in repository `repo`, in none of its views alone. */
  readonly leftInRepo?: ((repo: RepoName, from: string) => Left) | undefined;
  /** Before the window knows `view` acts as `to`: what's `from`'s is kept, and goes. */
  readonly leave?: ((view: string, from: string, to: string) => void) | undefined;
  /** Once the window knows it. */
  readonly came?: ((view: string, to: string) => void) | undefined;
}

/** A repository, by the names on GitHub its tabs are opened with. */
interface RepoName {
  readonly owner: string;
  readonly repo: string;
}

/** What an account leaves behind, as one feature counts it. */
export type Left = LeftBehind | Promise<LeftBehind>;

const listeners = new Set<OnSwitch>();

/** The account each view acted as last, signed out for now or not. */
const actedAs = new Map<string, string>();

/** Hears each view whose repository is switched, until the function it returns is called. */
export function onSwitch(listener: OnSwitch): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Takes what main said of a view with `take`, hearing of a switch around it: what's the old
 * account's goes before, in the same frame as the new one's name comes.
 */
export function switching(view: PullView, take: () => void): void {
  const from = actedAs.get(view.id);
  const to = view.acting?.kind === 'account' ? view.acting.login : undefined;
  if (to !== undefined) actedAs.set(view.id, to);
  if (from === undefined || to === undefined || sameLogin(from, to)) {
    take();
    return;
  }
  const all = [...listeners];
  noteLeft({
    view: view.id,
    from,
    to,
    left: () => all.flatMap((each) => safely(() => each.left?.(view.id, from)) ?? []),
  });
  for (const each of all) safely(() => each.leave?.(view.id, from, to));
  take();
  for (const each of all) safely(() => each.came?.(view.id, to));
}

/** Runs `run`, one feature's part: one that fails never keeps the account from the others. */
function safely<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    console.error('Lo couldn’t follow a switch of account:', error);
    return undefined;
  }
}

/** What `from` leaves behind in repository `repo`, in none of its views alone, as it's switched. */
export function leftInRepo(repo: RepoName, from: string): readonly Left[] {
  return [...listeners].flatMap((each) => safely(() => each.leftInRepo?.(repo, from)) ?? []);
}

/** Forgets the views that closed: all but those in `open`. */
export function forgetClosed(open: ReadonlySet<string>): void {
  for (const id of actedAs.keys()) if (!open.has(id)) actedAs.delete(id);
}

/** A view's switch. */
export interface ViewSwitch {
  readonly view: string;
  readonly from: string;
  readonly to: string;
  /** What the account it acted as leaves behind there, counted as it's asked, before anything goes. */
  readonly left: () => readonly Left[];
}

let noteLeft: (switched: ViewSwitch) => void = () => undefined;

/** Hears each view's switch, before anything of the account it acted as goes. */
export function followLeft(listener: (switched: ViewSwitch) => void): void {
  noteLeft = listener;
}
