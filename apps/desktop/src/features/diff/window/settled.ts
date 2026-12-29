// Whether a view's diff may be drawn yet, as far as its review threads go. Between lines, a thread
// that comes on a line on screen waits for the line to leave the screen, so a view's first draw waits
// a moment for its threads, so those on its first screen come with it. Only the first: a tab drawn
// anew as it comes back on screen never waits, nor does one whose threads show beside their lines.
// The middle says it waits only once the wait has gone on long enough to see.

import { LOADING_DELAY_MS } from '@lo/ui';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { tabState, useTabState, waitLeft } from '../../tab/window/shared.ts';
import { onThreads, threader, WAIT_FOR_THREADS } from './threads.ts';

/**
 * Whether each view's diff has been drawn once, or has waited its turn: from then on it never waits
 * for its threads again, though its tab is drawn anew each time it comes back on screen. `wait` is
 * from when its files were first ready until when it's drawn without its threads.
 */
const firstDraws = tabState<{
  readonly wait?: { readonly since: number; readonly until: number };
  readonly done: boolean;
}>(() => ({ done: false }));

/**
 * Whether view `tab`'s diff may be drawn, as far as its threads go. Only its first draw waits: until
 * its threads' first read ends, with an answer or why there's none, or until that has had
 * {@link WAIT_FOR_THREADS} since the view came on screen, whichever is first ({@link waitLeft}): of a
 * large pull request it takes GitHub several seconds, and the files have often taken as long by then.
 * Threads that come later, on lines on screen, wait for their lines to leave the screen, so nothing
 * the reader is looking at moves: a bounded wait, once a view, rather than lines moving with no
 * input.
 */
export function useThreadsSettled(tab: string, ready: boolean): boolean {
  const done = useTabState(firstDraws, tab, (value) => value.done);
  const subscribe = useCallback((listener: () => void) => onThreads(tab, listener), [tab]);
  const known = useSyncExternalStore(subscribe, () => done || (threader()?.settled(tab) ?? true));
  useEffect(() => {
    if (done || !ready) return undefined;
    const finish = () => firstDraws.update(tab, (now) => ({ ...now, done: true }));
    if (known) {
      finish();
      return undefined;
    }
    let { wait } = firstDraws.get(tab);
    if (!wait) {
      const since = Date.now();
      wait = { since, until: since + waitLeft(tab, WAIT_FOR_THREADS) };
      firstDraws.set(tab, { wait, done: false });
    }
    const timer = setTimeout(finish, Math.max(0, wait.until - Date.now()));
    return () => clearTimeout(timer);
  }, [tab, ready, known, done]);
  return done || known;
}

/**
 * Whether the middle says view `tab` waits for its threads: only while its first draw waits for
 * their first read, and only once it has waited {@link LOADING_DELAY_MS}, so a wait that ends
 * sooner draws nothing in the meantime. `settled` is what {@link useThreadsSettled} says. A view
 * whose threads are settled, as on each switch back to its tab, never says it.
 */
export function useSaysWaiting(tab: string, settled: boolean): boolean {
  const since = useTabState(firstDraws, tab, (value) => value.wait?.since);
  const [said, setSaid] = useState<string>();
  useEffect(() => {
    if (settled || since === undefined) return undefined;
    const timer = setTimeout(
      () => setSaid(tab),
      Math.max(0, since + LOADING_DELAY_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [tab, settled, since]);
  return !settled && said === tab;
}
