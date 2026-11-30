// What the overview's views read of a tab, re-rendering as it changes.

import { useEffect, useMemo, useState } from 'react';

import { layerOf, type PullState } from '../../tab/contract.ts';
import { pullOf, sendsOff, usePull, useTabState, type PullTab } from '../../tab/window/shared.ts';
import {
  definitionsOf,
  glossaryOf,
  waitingFor,
  type Definitions,
  type Subject,
} from './definitions.ts';
import { standingOf, type Standing } from './facts.ts';
import { ignoredKeys, ignoring, useIgnoredKeys } from './ignored.ts';
import { OFFLINE } from './says.ts';
import { repoOf } from './sections.ts';
import { stackChecked, stackStates, subjects, withLayersShown, type Showing } from './stack.ts';
import { standingNow } from './standing.ts';
import { checked, states } from './store.ts';
import { isOffline, terms, type RepoTerms } from './terms.ts';
import { withWaitingShown } from './waiting.ts';

/** What tab `tab`'s overview is now, from what main said and what the check found. */
export function useStanding(tab: string): Standing {
  const state = useTabState(states, tab);
  const result = useTabState(checked, tab);
  return useMemo(() => standingOf(state, result), [state, result]);
}

/**
 * What the overview of the stack tab `tab`'s layer is in is now, as {@link useStanding} says, with
 * its Layers section in its tree once it shows.
 */
export function useStackStanding(tab: string): Standing {
  const state = useTabState(stackStates, tab);
  const result = useTabState(stackChecked, tab);
  return useMemo(() => withLayersShown(standingOf(state, result)), [state, result]);
}

/** What tab `tab`'s Overview shows: its stack's overview only while the stack has one. */
export function useSubject(tab: string): Showing {
  const subject = useTabState(subjects, tab);
  const present = useTabState(stackStates, tab, (state) => (state?.overview ?? null) !== null);
  return subject === 'stack' && present ? 'stack' : 'pull';
}

/** Tab `tab`'s repository's definitions, as far as the window knows. */
export function useTerms(tab: string): RepoTerms {
  return useTabState(terms, tab);
}

/**
 * Why nothing can be written from tab `tab` for want of GitHub, in a dimmed control's few words: as
 * its header's chip says, or as its repository's definitions were last read offline. Nothing while
 * it's as usual.
 */
export function useOffline(tab: string): string | undefined {
  const pull = usePull(tab);
  const offline = useTabState(terms, tab, isOffline);
  return sendsOff(pull) ?? (offline ? OFFLINE : undefined);
}

/**
 * What the overview tab `tab`'s Overview shows is now, its own or its stack's, with the terms that
 * wait for the pull request on screen, or didn't join as it merged, in its Glossary section.
 */
export function useShownStanding(tab: PullTab, showing: Showing): Standing {
  const own = useStanding(tab.id);
  const stack = useStackStanding(tab.id);
  const standing = showing === 'stack' ? stack : own;
  const read = useTerms(tab.id);
  const state = usePull(tab.id)?.header?.state;
  const number = layerOf(tab);
  return useMemo(
    () => withWaitingShown(standing, waitingFor(read, { number, state })),
    [standing, read, number, state],
  );
}

/**
 * The definitions tab `tab`'s overview shows, `standing` ({@link useShownStanding}), once it shows:
 * which shows for each term, what it suggests, what waits, and whether the reader ignores it in the
 * tab's repo. None until the overview shows.
 */
export function useDefinitions(tab: PullTab, standing: Standing): Definitions | undefined {
  const read = useTerms(tab.id);
  const state = usePull(tab.id)?.header?.state;
  const ignored = useIgnoredKeys(repoOf(tab));
  const shown = standing.kind === 'shown' ? standing : undefined;
  const blocks = shown?.parsed.tree.blocks;
  const entries = shown?.parsed.glossary;
  const pr = shown?.header.pr;
  const layer = layerOf(tab);
  return useMemo(() => {
    if (!blocks || !entries) return undefined;
    const subject = subjectOf(pr, layer, state);
    return definitionsOf(glossaryOf(blocks), entries, read, subject, ignored);
  }, [blocks, entries, pr, layer, state, read, ignored]);
}

/**
 * As {@link useDefinitions}, read once, for the overview tab `tab`'s Overview shows now, its own or
 * its stack's: what a command on one of its terms acts on.
 */
export function definitionsNow(tab: PullTab): Definitions | undefined {
  const standing = standingNow(tab);
  if (standing.kind !== 'shown') return undefined;
  const ignored = ignoredKeys(ignoring.shownNow(), repoOf(tab));
  const { parsed, header } = standing;
  return definitionsOf(
    glossaryOf(parsed.tree.blocks),
    parsed.glossary,
    terms.get(tab.id),
    subjectOf(header.pr, layerOf(tab), pullOf(tab.id)?.header?.state),
    ignored,
  );
}

/**
 * What an overview is of: pull request `pr`, or with none, the stack `layer`, the pull request on
 * screen, is a layer of; with that pull request's state, once it's known.
 */
function subjectOf(pr: number | undefined, layer: number, state: PullState | undefined): Subject {
  return pr === undefined
    ? { kind: 'stack', number: layer, state }
    : { kind: 'pull', number: pr, state };
}

/** The time now, ticking every `every` milliseconds while `ticking`, for what counts or ages. */
export function useNow(ticking: boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [ticking, every]);
  return now;
}
