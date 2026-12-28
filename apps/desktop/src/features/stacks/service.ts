// What the stacks feature offers the others in main: a repository's stacks as an account's poller
// lists the open pull requests around its tabs', with how fresh and whole that list is; whether a
// conversion to a GitHub stack is changing its base branches; and a way to hold conversions back
// while Lo merges pull requests on their path, since stacks can't ask the feature that merges.

import type { RepoRef } from '@lo/github';
import type { Facts, Plan, Reason, Stacks } from '@lo/stacks';

import { defineService } from '../../main/services.ts';

/** Whether who else holds a pull request's commits is known ({@link Forest.commits}). */
export type CommitsKnown = 'read' | 'reading' | 'unread';

/** A pull request, at the commit GitHub says it's at. */
export interface LayerAt {
  readonly number: number;
  readonly head: string;
}

/** The stacks of a repository's tabs, as an account's poller lists the open pull requests around them. */
export interface Forest {
  /**
   * The stacks found among those pull requests, with the merged ones they link through. Their `gaps`
   * say what the reads left out, which keeps every plan from being made.
   */
  readonly stacks: Stacks;
  /**
   * The repository's trunks among the branches its open and merged pull requests use: its default
   * branch, and those its protection rules and rulesets cover. A stack sitting on one sits on a
   * long-lived branch, never on a merged pull request's.
   */
  readonly trunks: readonly string[];
  /** The repository's default branch, one of its trunks: nothing for an empty repository. */
  readonly defaultBranch: string | undefined;
  /**
   * When GitHub last confirmed the list of open pull requests the stacks were found among, in
   * milliseconds since the Unix epoch, as GitHub gave it, before the rulesets and merged pull
   * requests read after it: a list read again unchanged confirms it.
   */
  readonly listedAt: number;
  /** The time between those lists now, in milliseconds. */
  readonly listEvery: number;
  /**
   * Whether Lo reads them again by itself now: not while the rate limit is very low, when it reads one
   * only for a merge someone pressed.
   */
  readonly listing: boolean;
  /**
   * Whether the list holds every one around the tabs' pull requests: false over 1,000, when some
   * are left out and a layer above one of them may sit on its branch as a root.
   */
  readonly whole: boolean;
  /**
   * Whether the list was read around pull request `number`, so its stack is known: not yet for one
   * whose tab just opened, and never for one no tab of the account shows a stack with.
   */
  covers(number: number): boolean;
  /**
   * Whether Lo knows every open pull request that shares commits with `pull`, or with a layer below
   * it, which its merge takes too: `read`, `reading` while GitHub is still being asked, or `unread`
   * once it gave no full answer, so there may be one that isn't in the stack. It's `reading` too from
   * a push to `pull`, or to one of `below`, the layers GitHub says merge with it, until the stacks
   * have it.
   */
  commits(pull: LayerAt, below?: readonly LayerAt[]): CommitsKnown;
  /**
   * What `@lo/stacks`' `planConversion` says of making the chain through layer `number` a GitHub
   * stack, given `facts`, which only GitHub knows: its plan, or every reason there's none.
   */
  conversion(number: number, facts: Facts): ForestConversion;
}

/** What {@link Forest.conversion} says. */
export type ForestConversion =
  | {
      readonly kind: 'plan';
      readonly plan: Plan;
      /**
       * What the offer to make it a GitHub stack says: "These PRs share commits but aren't a
       * GitHub stack. As one, they'd merge together."
       */
      readonly offer: string;
    }
  | {
      readonly kind: 'notOffered';
      readonly reasons: readonly Reason[];
      /**
       * Each reason as a sentence, as making a GitHub stack words it. Branch names in them are
       * GitHub's text.
       */
      readonly words: readonly string[];
    };

/**
 * A conversion in a repository, while it changes base branches: `running` while it sends its
 * changes, `rollback` while it puts base branches back, each waiting out a pause GitHub asked for
 * included. `prs` are the pull requests on its plan's path, bottom to top.
 */
export interface Converting {
  readonly kind: 'running' | 'rollback';
  readonly prs: readonly number[];
}

/**
 * Which of `prs`, pull requests in `repo`, Lo is merging now, so their base branches mustn't change
 * under the merge: none, or those numbers.
 */
export type ConversionHold = (repo: RepoRef, prs: readonly number[]) => readonly number[];

/** Each repository's stacks and conversions, for the features that merge. */
export interface ForestService {
  /**
   * The stacks in `repo` of `login`'s tabs, as its poller lists the open pull requests around them
   * now, worked out from the list and rulesets as they are when asked, so asking again once the
   * poller changes gives the new ones. Nothing until both have been read, and nothing for an account
   * no tab acts as.
   */
  forest(repo: RepoRef, login: string): Forest | undefined;
  /**
   * The conversion in `repo` that's sending changes or putting base branches back, if there is one.
   * One that failed or stopped holds nothing back while it waits for the reader to put base
   * branches back.
   */
  converting(repo: RepoRef): Converting | undefined;
  /**
   * Holds back conversions while `check` names any pull request on their path: planning one is
   * refused, and so are confirming one and putting base branches back. Returns a function that
   * stops it.
   */
  holdConversions(check: ConversionHold): () => void;
}

export const forest = defineService<ForestService>('stacks.forest');
