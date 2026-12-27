// Starting the app as a person does, with no driver holding it up: the binary runs by itself, and
// the bench asks the page afterwards when each part of it was painted, which Chromium keeps.

import { spawn } from 'node:child_process';

import { chromium } from '@playwright/test';

import { appFolder, electronBinary, environment, type Setup, SWITCHES } from './lo.ts';

/** How long after starting the app each part was painted, in milliseconds. */
export interface Launched {
  /** The page began loading: main had started by then, and opened its window. */
  readonly page: number;
  /** The first text or picture in the window. */
  readonly first: number | undefined;
  /** The pull request's title, and the first text larger than it: what the tab shows. */
  readonly title: number | undefined;
  readonly readable: number | undefined;
}

/** How long the app has to paint all it starts with. */
const SETTLED = 4000;

/** Starts the app on `setup`'s data, reads when it painted what, and quits it. */
export async function timeLaunch(setup: Setup): Promise<Launched> {
  const env = environment(setup);
  const started = Date.now();
  const child = spawn(electronBinary, [...SWITCHES, '--remote-debugging-port=0', appFolder], {
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    const address = await new Promise<string>((resolve, reject) => {
      let said = '';
      child.stderr.on('data', (chunk: Buffer) => {
        said += chunk.toString('utf8');
        const found = /DevTools listening on (ws:\S+)/.exec(said)?.[1];
        if (found) resolve(found);
      });
      child.once('exit', () => reject(new Error(`Lo quit as it started: ${said}`)));
    });
    await new Promise((resolve) => setTimeout(resolve, SETTLED));
    const browser = await chromium.connectOverCDP(address);
    try {
      const page = browser.contexts()[0]?.pages()[0];
      if (!page) throw new Error('Lo opened no window.');
      return await page.evaluate(async (from) => {
        const painted = await new Promise<PerformanceEntry[]>((resolve) => {
          new PerformanceObserver((list) => resolve(list.getEntries())).observe({
            type: 'largest-contentful-paint',
            buffered: true,
          });
          setTimeout(() => resolve([]), 1000);
        });
        const at = (entry: PerformanceEntry | undefined) =>
          entry && performance.timeOrigin + entry.startTime - from;
        const titled = painted.findIndex((entry) => {
          const element: unknown = Reflect.get(entry, 'element');
          return element instanceof Element && element.tagName === 'H1';
        });
        return {
          page: performance.timeOrigin - from,
          first: at(performance.getEntriesByName('first-contentful-paint')[0]),
          title: titled < 0 ? undefined : at(painted[titled]),
          readable: titled < 0 ? undefined : at(painted[titled + 1]),
        };
      }, started);
    } finally {
      await browser.close();
    }
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
}
