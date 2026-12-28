// The number typed to merge past the rules, which counts only under the list of rules it was typed
// under. Once that list changes, or what it's of, the field is empty again, and what's new in the list
// is marked. Nothing here draws or reads a store.

import type { Offer } from '../contract.ts';
import { saidOf, skipsOf } from './words.ts';

/** What a merge past the rules bypasses, as the panel lists it. */
export interface RulesList {
  /** What tells it from another: its lines, and which revision goes where, as whom. */
  readonly at: string;
  readonly skips: readonly string[];
}

/** What the panel holds of a merge past the rules, once "Bypass rules…" gave way to its field. */
export interface Bypass {
  /** The pull request's number, as far as it's typed. */
  readonly typed: string;
  /** The list it's typed under, or the one its field came up on. */
  readonly list: RulesList | undefined;
  /** What the list before that one had, once it has changed. */
  readonly before: readonly string[] | undefined;
}

/** What `offer`, of a merge past the rules, bypasses. */
export function listOf(offer: Offer | undefined): RulesList | undefined {
  const said = offer && saidOf(offer);
  if (!said) return undefined;
  const skips = skipsOf(said);
  return { at: JSON.stringify([offer.login, offer.base, offer.head, skips]), skips };
}

/** Whether `list` is another than the one `bypass` was typed under. */
export function changedList(bypass: Bypass, list: RulesList | undefined): boolean {
  return list !== undefined && bypass.list !== undefined && list.at !== bypass.list.at;
}

/** What's typed of `bypass` under `list`: nothing yet, once the list isn't the one it was typed under. */
export function typedUnder(bypass: Bypass, list: RulesList | undefined): string {
  return list !== undefined && list.at !== bypass.list?.at ? '' : bypass.typed;
}

/** `bypass` with `typed` in its field, under `list`. */
export function typeUnder(bypass: Bypass, list: RulesList | undefined, typed: string): Bypass {
  if (list === undefined || list.at === bypass.list?.at) return { ...bypass, typed };
  return { typed, list, before: bypass.list?.skips };
}

/** The lines of `list` the reader hasn't had before them in the one before it. */
export function newIn(bypass: Bypass, list: RulesList): readonly string[] {
  const before = changedList(bypass, list) ? bypass.list?.skips : bypass.before;
  return before === undefined ? [] : list.skips.filter((skip) => !before.includes(skip));
}
