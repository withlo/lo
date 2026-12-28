// What keeps the process within its memory cap: memory outside the JavaScript heap, as WebAssembly's
// is, can't be capped any other way. It's looked at while a job runs, so an idle process, and main,
// wake for nothing.

import type { Execute } from './host.ts';

/** How often the memory is looked at while a job runs, in milliseconds. */
const LOOK_EVERY = 1000;

export interface Capped {
  /** The most the process may use, in bytes. */
  readonly cap: number;
  /** How much it uses now, in bytes. */
  readonly used: () => number;
  /** It used `bytes`, past the cap. */
  readonly past: (bytes: number) => void;
}

/** `execute`, with the process's memory looked at for as long as it runs jobs. */
export function capped(execute: Execute, { cap, used, past }: Capped): Execute {
  let running = 0;
  let watch: ReturnType<typeof setInterval> | undefined;
  const look = () => {
    const bytes = used();
    if (bytes > cap) past(bytes);
    // Once more after the last job ended, for what it left behind.
    if (running > 0) return;
    clearInterval(watch);
    watch = undefined;
  };
  return (...job) => {
    running += 1;
    watch ??= setInterval(look, LOOK_EVERY);
    return execute(...job).finally(() => {
      running -= 1;
    });
  };
}
