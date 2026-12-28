import { expect, test } from 'vitest';

import { onItsOwnTurn } from './turns.ts';

/** Runs `run` as Playwright does in an Electron app: from its text, at once, with `asked`. */
function send(run: unknown, asked: unknown): Promise<unknown> {
  // oxlint-disable-next-line typescript/no-implied-eval
  return Promise.resolve(new Function(`return (${String(run)})`)()('electron', asked));
}

type Run = (run: (electron: string, given: string[]) => unknown, given: string[]) => unknown;

test('runs what a test asks for with what it gives it, once nothing else is running', async () => {
  const app: Record<'evaluate' | 'evaluateHandle', Run> = onItsOwnTurn({
    evaluate: send,
    evaluateHandle: send,
    once: () => undefined,
    close: () => Promise.resolve(),
  });
  const order: string[] = [];
  const ran = app.evaluate((electron, given) => given.push(`asked of ${electron}`), order);
  order.push('under way');
  expect(await ran).toBe(2);
  expect(order).toEqual(['under way', 'asked of electron']);
  expect(await app.evaluateHandle(async (_, given) => given.length, order)).toBe(2);
  const failing = app.evaluate(() => {
    throw new Error('it failed');
  }, order);
  await expect(failing).rejects.toThrow('it failed');
});

test('closes the app once nothing else is running, and only once however often it’s asked', async () => {
  const order: string[] = [];
  let gone: (() => void) | undefined;
  const main = {
    app: {
      quit: () => {
        order.push('quit');
        gone?.();
      },
    },
  };
  const app = onItsOwnTurn({
    evaluate: async (run: unknown, asked: unknown) => {
      if (order.includes('quit')) throw new Error('the app has closed');
      // oxlint-disable-next-line typescript/no-implied-eval
      return new Function(`return (${String(run)})`)()(main, asked);
    },
    evaluateHandle: send,
    once: (_event: 'close', listener: () => void) => (gone = listener),
    close: () => Promise.reject(new Error('closed in the middle of something else')),
  });
  const closing = app.close();
  order.push('under way');
  await closing;
  await app.close();
  expect(order).toEqual(['under way', 'quit']);
});
