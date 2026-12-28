// What a test runs in an Electron app's main process (Playwright's `app.evaluate`) goes through
// Node's inspector, which runs it as soon as it comes, even in the middle of another function.
// Node's queue of timers doesn't expect that: when what's run sets or clears one, as resizing Lo's
// window does, while main is setting or clearing another, the queue can be left holding a list of
// timers it should have dropped. Main then spins once that list comes due, or throws from inside
// Node. A packaged Lo has no inspector, so this happens to tests alone.
//
// Closing the app the way Playwright does is one of these: it runs `app.quit()` as it comes. What
// main then asks of a later turn, to go on quitting, can be lost, and a Lo closed as it starts stays
// open for good.

/** An Electron app as Playwright starts it, or as much of it as this needs. */
interface App {
  evaluate(run: typeof later, asked: Asked): Promise<unknown>;
  evaluateHandle(run: typeof later, asked: Asked): Promise<unknown>;
  once(event: 'close', listener: () => void): unknown;
  close(): Promise<void>;
}

/** A function to run in main, as text, and what it's given. */
type Asked = [run: string, given: unknown];

/**
 * Has what's run in `app`'s main process, and its closing, wait for a turn of its own, when none of
 * main's functions is under way.
 */
export function onItsOwnTurn<T extends App>(app: T): T {
  const evaluate: App['evaluate'] = app.evaluate.bind(app);
  const evaluateHandle: App['evaluateHandle'] = app.evaluateHandle.bind(app);
  const closed = new Promise<void>((resolve) => void app.once('close', resolve));
  return Object.assign(app, {
    evaluate: (run: unknown, given?: unknown) => evaluate(later, [String(run), given]),
    evaluateHandle: (run: unknown, given?: unknown) => evaluateHandle(later, [String(run), given]),
    close: async () => {
      // An app that has gone, or goes before it can answer, has nothing left to ask.
      evaluate(later, [String(quit), undefined]).catch(() => undefined);
      await closed;
    },
  });
}

/** Runs in main, as a test closes the app. */
function quit({ app }: { app: { quit(): void } }): void {
  app.quit();
}

/** Runs in main, on its next turn, what a test asked to run there. Nothing here is in scope there. */
async function later(electron: unknown, [run, given]: Asked): Promise<unknown> {
  await new Promise((resolve) => setImmediate(resolve));
  // Playwright sends a function as its text too.
  // oxlint-disable-next-line typescript/no-implied-eval
  const asked: unknown = new Function(`return (${run})`)();
  return typeof asked === 'function' ? asked(electron, given) : asked;
}
