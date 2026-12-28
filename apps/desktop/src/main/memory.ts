// Main's watch over the background process's memory. Memory outside the JavaScript heap, as
// WebAssembly's is, can't be capped any other way, and a process that hangs can't stop itself, so
// main measures it: every second while it works, as it says itself, and once more after. While it
// says nothing it's measured now and then all the same, for one that hung before it could say so.

import { pastCap } from './restarts.ts';

/** How long until it's measured again while it works, and while it doesn't, in milliseconds. */
const WORKING = 1000;
const QUIET = 30_000;

export interface Watched {
  /** The most memory it may use, in bytes. */
  readonly cap: number;
  /** How much it uses now, in kilobytes as Electron reports it, if it runs. */
  readonly used: () => number | undefined;
  /** It uses `kilobytes`, past the cap. */
  readonly past: (kilobytes: number) => void;
}

/** Watches one process after another, of which only the last to start runs. */
export function memoryWatch({ cap, used, past }: Watched) {
  let working = false;
  let wait = QUIET;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const measure = () => {
    const now = used();
    if (now !== undefined && pastCap(now, cap)) past(now);
    measureIn(working ? WORKING : QUIET);
  };

  const measureIn = (time: number) => {
    clearTimeout(timer);
    wait = time;
    timer = setTimeout(measure, time);
  };

  return {
    /** A process started, with nothing to do yet. */
    started(): void {
      working = false;
      measureIn(QUIET);
    },
    /** The process said `message`: that it's at work or done ({@link Working}), if it says that. */
    heard(message: unknown): void {
      if (timer === undefined || (message !== 'busy' && message !== 'idle')) return;
      working = message === 'busy';
      if (working && wait !== WORKING) measureIn(WORKING);
    },
    /** The process stopped. */
    stopped(): void {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
