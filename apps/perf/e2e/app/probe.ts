// The app bench's readings inside the page, installed with `page.evaluate(installProbe)`. What's on
// screen is read right after each frame is painted, in a message sent from the frame's animation
// callback, so a time here is when a person could have seen it. Every time is in milliseconds since
// the Unix epoch, as the made GitHub's are, so the two can be laid side by side.
//
// `installProbe` runs in the page, so it uses nothing from outside itself.

/** What's on screen, by name: a test of the page, as the source of an expression. */
export const SEEN = {
  tab: `[...document.querySelectorAll('[data-lo-strip] [role=tab][aria-selected=true]')].some((each) => /#\\d/.test(each.textContent))`,
  title: `[...document.querySelectorAll('[data-lo-pull] h1')].some(shown)`,
  timeline: `[...document.querySelectorAll('[data-lo-post]')].some(shown)`,
  diff: `[...document.querySelectorAll('.lo-diffview .cm-line')].filter(shown).length > 5`,
  files: `[...document.querySelectorAll('[data-lo-scope=tree] [role=treeitem]')].some(shown)`,
  recent: `[...document.querySelectorAll('[role=listbox][aria-label="Recent pull requests"]')].some(shown)`,
  palette: `[...document.querySelectorAll('[role=dialog] [role=option], [role=dialog] [role=listbox] > *')].some(shown)`,
  dialog: `[...document.querySelectorAll('[role=dialog]')].some(shown)`,
  anything: `true`,
  noDialog: `![...document.querySelectorAll('[role=dialog]')].some(shown)`,
  menu: `[...document.querySelectorAll('[role=menuitem]')].some(shown)`,
  box: `[...document.querySelectorAll('.lo-diffview [contenteditable=true], [data-lo-scope=box]')].some((each) => shown(each) && each.contains(document.activeElement))`,
  merge: `[...document.querySelectorAll('header button[aria-description="Merge panel"]')].some((each) => shown(each) && !each.textContent.includes('Checking'))`,
} as const;
export type Sight = keyof typeof SEEN;

/** When anything on screen first changed after a press, and when what was asked for was there. */
export interface Answered {
  readonly first: number | null;
  readonly done: number | null;
}

/** A stretch of the window's main thread that ran over 50 ms. */
export interface LongTask {
  readonly start: number;
  readonly duration: number;
  /** The script that took longest in it, where Chromium says. */
  readonly script: string;
}

export interface Probe {
  /** When `source`, an expression as {@link SEEN}'s, is first true, or null after `limit` ms. */
  seen(source: string, limit: number): Promise<number | null>;
  /**
   * Waits for what a press about to be made does: when the page first changed, and when `source`
   * was true. The app keeps a press it takes from any later listener, so whoever makes it says when.
   */
  answer(source: string, limit: number): Promise<Answered>;
  /** Waits until nothing on the page has changed for a tenth of a second, a second at most. */
  calm(): Promise<void>;
  /** The long tasks since `since`. */
  longTasks(since: number): LongTask[];
  /** How long each frame took over the next `ms`. */
  frames(ms: number): Promise<number[]>;
}

declare global {
  interface Window {
    loBench?: Probe;
  }
}

export function installProbe(): void {
  if (window.loBench) return;
  // The page has only this function's own source, so nothing it calls can move out of it.
  // oxlint-disable unicorn/consistent-function-scoping
  const epoch = (time: number) => performance.timeOrigin + time;
  const shown = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) {
      return false;
    }
    return element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  // The bench's own expressions, which the page's policy keeps from being compiled as text: each
  // is compiled by whoever drives the page, and called here by its source.
  const tests = new Map<string, (shown: (element: Element) => boolean) => boolean>();
  Reflect.set(window, 'loBenchTests', tests);

  const painted = new MessageChannel();
  const waiting = new Set<() => boolean>();
  let looping = false;
  painted.port1.addEventListener('message', () => {
    for (const each of waiting) if (each()) waiting.delete(each);
    if (waiting.size > 0) requestAnimationFrame(frame);
    else looping = false;
  });
  painted.port1.start();
  const frame = () => painted.port2.postMessage(null);
  const eachFrame = (test: () => boolean) => {
    waiting.add(test);
    if (looping) return;
    looping = true;
    requestAnimationFrame(frame);
  };
  const now = () => epoch(performance.now());
  const testOf = (source: string) => {
    const test = tests.get(source);
    if (!test) throw new Error(`The bench has no test ${source}.`);
    return () => test(shown);
  };

  const long: LongTask[] = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const scripts: unknown = Reflect.get(entry, 'scripts');
      const longest = (Array.isArray(scripts) ? scripts : [])
        .map((each: unknown) => Object(each))
        .toSorted((a, b) => Number(b.duration) - Number(a.duration))[0];
      long.push({
        start: epoch(entry.startTime),
        duration: Number(Reflect.get(entry, 'blockingDuration')) + 50,
        script: longest
          ? `${longest.invoker} ${longest.sourceFunctionName} (${Math.round(longest.duration)} ms)`
          : '',
      });
    }
  }).observe({ type: 'long-animation-frame', buffered: true });

  const watched = { subtree: true, childList: true, attributes: true, characterData: true };
  window.loBench = {
    seen: (source, limit) =>
      new Promise((resolve) => {
        const test = testOf(source);
        const until = now() + limit;
        eachFrame(() => {
          const found = test();
          if (!found && now() < until) return false;
          resolve(found ? now() : null);
          return true;
        });
      }),
    answer: (source, limit) =>
      new Promise((resolve) => {
        const test = testOf(source);
        let first: number | null = null;
        let changed = false;
        const change = () => {
          changed = true;
        };
        const observer = new MutationObserver(change);
        observer.observe(document.documentElement, watched);
        document.addEventListener('scroll', change, true);
        document.addEventListener('selectionchange', change, true);
        const until = now() + limit;
        eachFrame(() => {
          if (changed) first ??= now();
          const done = changed && test();
          if (!done && now() < until) return false;
          observer.disconnect();
          document.removeEventListener('scroll', change, true);
          document.removeEventListener('selectionchange', change, true);
          resolve({ first, done: done ? now() : null });
          return true;
        });
      }),
    calm: () =>
      new Promise((resolve) => {
        const until = now() + 1000;
        let last = now();
        const observer = new MutationObserver(() => {
          last = now();
        });
        observer.observe(document.documentElement, watched);
        eachFrame(() => {
          if (now() - last < 100 && now() < until) return false;
          observer.disconnect();
          resolve();
          return true;
        });
      }),
    longTasks: (since) => long.filter((each) => each.start + each.duration > since),
    frames: (ms) =>
      new Promise((resolve) => {
        const times: number[] = [];
        let last: number | undefined;
        const from = performance.now();
        const next = (time: number) => {
          if (last !== undefined) times.push(time - last);
          last = time;
          if (performance.now() - from < ms) requestAnimationFrame(next);
          else resolve(times);
        };
        requestAnimationFrame(next);
      }),
  };
}

/** The probe with every test of {@link SEEN} compiled, and `more`, as a script to evaluate. */
export function probeSource(more: readonly string[] = []): string {
  const tests = [...Object.values(SEEN), ...more]
    .map((source) => `loBenchTests.set(${JSON.stringify(source)}, (shown) => ${source});`)
    .join('\n');
  return `(${installProbe.toString()})();\n${tests}`;
}
