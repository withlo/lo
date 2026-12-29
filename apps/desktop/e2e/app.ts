import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

import { onOwnDisplay } from '@lo/testing/display';
import {
  gitProgram,
  MERGE_PULLS,
  STACK_PULLS,
  writeMergeRemote,
  writeStackRemote,
} from '@lo/testing/git';
import { fakeServer, readReport, type Scenario, type Seen } from '@lo/testing/lsp';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import { onItsOwnTurn } from '@lo/testing/turns';
import {
  _electron as electron,
  expect,
  test as base,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';

import { liveArgs, liveDataFolder } from './live.ts';

/**
 * How long the window holds back what a tab shows first: three times the real bound, so a busy
 * machine is never late enough to race it, and no longer, since a test that leaves the overview
 * before it's drawn is waiting on the bound to let it go. A test of what the window does by the
 * bound keeps this one too, and checks against it: Lo knowing what a tab shows can take a busy CI
 * runner most of the real one. Only a test of the real bound itself, such as Lo giving up at it,
 * asks for it, with `test.use({ holdLimit: HOLD_LIMIT })`.
 */
export const HELD_LONG = 3_000;

/** How long Lo's window has to draw its first frame before the test fails for it. */
const DRAW_LIMIT = 60_000;

/**
 * How long a wait for Lo's window to draw has, once it has drawn its first frame: far longer than
 * frames take, so a frame that never comes fails as that, saying what waited for it.
 */
const FRAME_LIMIT = 10_000;

// Every copy of Lo a spec starts, through `startLo` or by itself, since each spec imports this.
const launchElectron = electron.launch.bind(electron);
electron.launch = async (options) => onItsOwnTurn(await launchElectron(options));

/** The app's folder. Electron starts the built main process its `package.json` names. */
export const appFolder = fileURLToPath(new URL('..', import.meta.url));

/** The Electron binary: what the `electron` package exports to Node. */
export const electronBinary = binary(createRequire(import.meta.url)('electron'));

function binary(path: unknown): string {
  if (typeof path !== 'string') throw new Error('The electron package gave no path to its binary.');
  return path;
}

/**
 * Chromium's stand-ins for the system's keychain, so tests never touch a real one: the Mac's
 * stand-in keychain, and Linux's fallback store. Lo takes either only in a test run. Every test
 * starts Lo with its system's own. Playwright's preload adds both as well, but only to an Electron
 * it finds itself, never to one a launch names (`executablePath`) or the test starts without it,
 * and a live run takes them off (`live`).
 */
export const KEYCHAIN =
  process.platform === 'darwin' ? ['--use-mock-keychain'] : ['--password-store=basic'];

/** Find…'s key: `⌘F`, and on Linux, where Ctrl+F is Vim's page down, Ctrl+Shift+F. */
export const FIND = process.platform === 'darwin' ? 'Meta+KeyF' : 'Control+Shift+KeyF';

/** A port on this machine nothing listens on: a GitHub that can't be reached. */
export async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string') throw new Error('the server had no port');
  return address.port;
}

/** Keeps each menu main pops up, as Linux's app menu is, rather than showing it on the desktop. */
export async function keepMenus(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Menu }) => {
    Reflect.set(globalThis, 'keptMenus', 0);
    Reflect.set(Menu.prototype, 'popup', function popup(this: Electron.Menu) {
      Reflect.set(globalThis, 'keptMenu', this);
      Reflect.set(globalThis, 'keptMenus', Number(Reflect.get(globalThis, 'keptMenus')) + 1);
    });
  });
}

/** On Linux, opens the app menu with `F10`, and waits for main to have popped it up. */
async function popUp(app: ElectronApplication, page: Page): Promise<void> {
  const count = () => app.evaluate(() => Number(Reflect.get(globalThis, 'keptMenus')));
  const before = await count();
  await page.keyboard.press('F10');
  await expect.poll(count).toBeGreaterThan(before);
}

/**
 * Whether the app menu's item for command `id` is checked as it shows now, or with `enabled`,
 * whether it can be chosen; null with no such item. On macOS it's the menu bar's, and on Linux the
 * menu `F10` opens, which `keepMenus` keeps.
 */
export async function barItem(
  app: ElectronApplication,
  page: Page,
  id: string,
  state: 'checked' | 'enabled' = 'checked',
): Promise<boolean | null> {
  if (process.platform !== 'darwin') await popUp(app, page);
  return app.evaluate(
    ({ Menu }, asked) => {
      const menu: unknown = asked.mac
        ? Menu.getApplicationMenu()
        : Reflect.get(globalThis, 'keptMenu');
      const item = menu instanceof Menu ? menu.getMenuItemById(asked.id) : null;
      return item ? item[asked.state] : null;
    },
    { id, state, mac: process.platform === 'darwin' },
  );
}

/** Clicks the app menu's item for command `id`, as a click or as its key does it. */
export async function clickBarItem(
  app: ElectronApplication,
  page: Page,
  id: string,
  byKey = false,
): Promise<void> {
  if (process.platform !== 'darwin') await popUp(app, page);
  await app.evaluate(
    ({ BrowserWindow, Menu }, asked) => {
      const window = BrowserWindow.getAllWindows()[0];
      const menu: unknown = asked.mac
        ? Menu.getApplicationMenu()
        : Reflect.get(globalThis, 'keptMenu');
      const event = {
        triggeredByAccelerator: asked.byKey,
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      };
      if (menu instanceof Menu) {
        menu.getMenuItemById(asked.id)?.click(event, window, window?.webContents);
      }
    },
    { id, mac: process.platform === 'darwin', byKey },
  );
}

/**
 * The middle of the window while no pull request or Settings is open: the Recent list, where keys
 * go back to with `Esc`.
 */
export function middleOf(page: Page) {
  return page.getByRole('listbox', { name: 'Recent pull requests' });
}

/** The data folder a test's copy of Lo starts on: empty, and the test's own. */
export function dataFolder(): string {
  return base.info().outputPath('data');
}

/** Where an unpackaged Lo with this data folder reads its keymap file. */
export function keymapPath(data: string): string {
  return join(data, 'config', 'keymap');
}

/** Where an unpackaged Lo with this data folder keeps the settings file, beside the keymap file. */
export function settingsPath(data: string): string {
  return join(data, 'config', 'settings.json');
}

/**
 * Where an unpackaged Lo with this data folder keeps its cache: `lo-cache`, never `cache`, which a
 * Mac's disk takes for Chromium's own `Cache` beside it.
 */
export function cachePath(data: string): string {
  return join(data, 'lo-cache');
}

/**
 * The program a test's Lo opens the keymap and settings files with, in place of the system's text
 * editor, so no test starts an editor on a desktop other work shares. It adds the path it's given
 * to `opened`, beside it in the data folder.
 */
function editorPath(data: string): string {
  return join(data, 'editor');
}

/** Writes the program that stands in for the system's editor. */
function writeEditor(data: string): void {
  const log = join(data, 'opened').replaceAll("'", `'\\''`);
  mkdirSync(data, { recursive: true });
  writeFileSync(editorPath(data), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${log}'\n`);
  chmodSync(editorPath(data), 0o755);
}

/**
 * The program a test's Lo opens web pages with, in place of the system's browser, so no test opens
 * a browser. It adds the address it's given to `browsed`, beside it in the data folder.
 */
function browserPath(data: string): string {
  return join(data, 'browser');
}

/** Writes the program that stands in for the system's browser. */
function writeBrowser(data: string): void {
  const log = join(data, 'browsed').replaceAll("'", `'\\''`);
  mkdirSync(data, { recursive: true });
  writeFileSync(browserPath(data), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${log}'\n`);
  chmodSync(browserPath(data), 0o755);
}

/** The pages Lo has opened in this test, in order, as the stand-in browser got them. */
export function browsed(): string[] {
  try {
    return readFileSync(join(dataFolder(), 'browsed'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The paths Lo has opened the keymap or settings file by in this test, in order, as the editor got
 * them.
 */
export function opened(): string[] {
  try {
    return readFileSync(join(dataFolder(), 'opened'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The environment Lo starts with: this one, without anything that would point it at a dev server
 * or run Electron as plain Node, and with the test's data folder.
 */
export function appEnvironment(data: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  env.LO_USER_DATA_DIR = data;
  env.LO_KEYMAP_EDITOR = editorPath(data);
  env.LO_BROWSER = browserPath(data);
  // Never the gh on PATH, which holds the tokens of whoever runs the tests; a test brings its own.
  env.LO_GH = 'none';
  env.LO_HOLD_LIMIT_MS = String(HELD_LONG);
  // Every move is off, so no test waits on a popup fading or a height settling, and none meets a
  // popup that's still leaving. A run that's there to watch Lo move sets `LO_MOTION=system` itself.
  env.LO_MOTION ??= 'reduce';
  return env;
}

type LaunchOptions = NonNullable<Parameters<typeof electron.launch>[0]>;

/**
 * How a test has Lo move: every move off (`reduce`), as `undefined` leaves them too; or every move
 * on (`on`), with Lo's Reduce motion setting off (`motion.reduce`), so the system's Reduce Motion
 * doesn't turn them off, and the page taking the system as asking for no less motion. A window that
 * still matches `prefers-reduced-motion: reduce`, or whose moves aren't on, fails the test.
 */
export type Motion = 'reduce' | 'on' | undefined;

/** What a copy of Lo starts with, from a test's options, as the `app` fixture starts it. */
export interface Start {
  launch: LaunchOptions;
  keymap: string | undefined;
  settings: string | undefined;
  holdLimit: number;
  motion: Motion;
  readEvery: number | undefined;
}

/** The settings file `settings` says, with Lo's Reduce motion setting off where moves are `on`. */
function settingsFor(settings: string | undefined, motion: Motion): string | undefined {
  if (motion !== 'on') return settings;
  const values: unknown = settings === undefined ? {} : JSON.parse(settings);
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new Error(`A test with Lo's moves on needs its settings as a JSON object: ${settings}`);
  }
  return JSON.stringify({ ...values, 'motion.reduce': 'off' });
}

/**
 * Starts a copy of Lo on data folder `data`, as `start` says: with the stand-ins for the text
 * editor, the browser and, unless `start.launch` has arguments of its own, the keychain, the keymap
 * and settings files the test gives, and its options in Lo's environment, `start.launch`'s own
 * last. A live run (`live`) keeps to its own folder, and has the system's keychain.
 */
export async function startLo(
  start: Start,
  data: string,
  live = false,
): Promise<ElectronApplication> {
  const { env, args, ...options } = start.launch;
  writeEditor(data);
  writeBrowser(data);
  if (start.keymap !== undefined) {
    mkdirSync(join(data, 'config'), { recursive: true });
    writeFileSync(keymapPath(data), start.keymap);
  }
  const settings = settingsFor(start.settings, start.motion);
  if (settings !== undefined) {
    mkdirSync(join(data, 'config'), { recursive: true });
    writeFileSync(settingsPath(data), settings);
  }
  return electron.launch({
    args: live ? liveArgs(args ?? [appFolder]) : (args ?? [appFolder, ...KEYCHAIN]),
    env: {
      ...appEnvironment(data),
      LO_HOLD_LIMIT_MS: String(start.holdLimit),
      ...(start.motion === undefined
        ? {}
        : { LO_MOTION: start.motion === 'on' ? 'system' : 'reduce' }),
      ...(start.readEvery === undefined ? {} : { LO_POLL_MS: String(start.readEvery) }),
      ...env,
      // A live run's data stays in its own folder, whatever else it's started with.
      ...(live ? { LO_USER_DATA_DIR: data } : {}),
    },
    // Playwright turns the sandbox off on Linux unless asked; Lo must run with it.
    chromiumSandbox: true,
    ...options,
  });
}

interface Fixtures {
  /** What the keymap file says when Lo starts, or `undefined` for no file. */
  keymap: string | undefined;
  /** What the settings file says when Lo starts, or `undefined` for no file. */
  settings: string | undefined;
  /** Extra options for starting Lo, for tests that need it started differently. Its `env` adds to Lo's. */
  launch: LaunchOptions;
  /**
   * How Lo moves: `reduce`, every move off, as the suite runs unless a run asks otherwise
   * (`appEnvironment`), or `on`, the moves a reader has by default, whatever the system says (see
   * {@link Motion}). A few of the tests that what's on screen holds still run with them on, so what
   * most readers see is tested too.
   */
  motion: Motion;
  /**
   * How often, in milliseconds, Lo reads the pull request on screen, the place of one in a merge
   * queue and the queue's tab (`LO_POLL_MS`), in place of every 10 s and 20 s, for a test that
   * waits for GitHub's recorded answers to change; or `undefined` for Lo's own pace.
   */
  readEvery: number | undefined;
  /**
   * How long, in milliseconds, the window holds back what a tab shows first: {@link HELD_LONG},
   * unless a test is about the real bound itself, which it asks for with `HOLD_LIMIT`.
   */
  holdLimit: number;
  /**
   * Whether CI records a trace of the window, kept when the test fails: not for a test that times
   * the page's frames, which recording slows.
   */
  traced: boolean;
  /**
   * Whether Lo runs live, for a run on GitHub itself that no test in the suite makes: with the
   * system's keychain rather than Chromium's stand-in for it, and its data in the folder
   * `LO_USER_DATA_DIR` names, which the run must set, apart from the folders of any Lo someone uses
   * (`liveDataFolder`). `live.config.ts` turns it on for the `*.live.ts` specs, one at a time.
   * `testing/README.md` says how.
   */
  live: boolean;
  /** Lo, started on the test's own empty data folder, or a live run's, with Chromium's sandbox on. */
  app: ElectronApplication;
  /** Lo's window, once its page has loaded and the window has drawn. */
  page: Page;
}

interface WorkerFixtures {
  /**
   * On Linux, the name of the worker's own X display (`@lo/testing/display`), which every copy of
   * Lo it starts runs on: the worker's `DISPLAY`, which `appEnvironment` passes on. Elsewhere,
   * where Lo's windows are the system's, `undefined`.
   */
  display: string | undefined;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  display: [
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use, workerInfo) => onOwnDisplay(workerInfo.parallelIndex, use),
    { scope: 'worker', auto: true },
  ],
  launch: [{}, { option: true }],
  motion: [undefined, { option: true }],
  readEvery: [undefined, { option: true }],
  holdLimit: [HELD_LONG, { option: true }],
  traced: [true, { option: true }],
  keymap: [undefined, { option: true }],
  settings: [undefined, { option: true }],
  live: [false, { option: true }],
  app: async (
    { launch, keymap, settings, traced, holdLimit, live, motion, readEvery },
    use,
    testInfo,
  ) => {
    if (live && testInfo.config.workers > 1) {
      // Each copy would start on the one folder, and Lo quits a second copy started on it.
      throw new Error('A live run starts one Lo at a time: run it with `nx run desktop:live`.');
    }
    const data = live
      ? liveDataFolder({ platform: process.platform, home: homedir(), env: process.env })
      : dataFolder();
    const app = await startLo(
      { launch, keymap, settings, holdLimit, motion, readEvery },
      data,
      live,
    );
    // In CI, a trace of the window, kept beside the test's results when it fails, which CI keeps:
    // what was on screen and asked for, for a failure that won't happen again on demand. A test that
    // closed Lo itself has no window left to trace.
    const tracing = process.env.CI && traced ? app.context().tracing : undefined;
    await tracing?.start({ screenshots: true, snapshots: true });
    await use(app);
    if (tracing) {
      const failed = testInfo.status !== testInfo.expectedStatus;
      await tracing
        .stop(failed ? { path: testInfo.outputPath('trace.zip') } : undefined)
        .catch((error: unknown) => {
          if (failed) console.error("The test's trace couldn't be kept:", error);
        });
    }
    await app.close();
  },
  page: [
    async ({ app, motion }, use) => {
      await use(await loadedAndDrawn(app, motion));
    },
    // Time of its own, so a late first frame never uses up the test's, and more of it than the
    // first frame has, so a window that never draws fails as that.
    { scope: 'test', timeout: DRAW_LIMIT + 30_000 },
  ],
});

export { expect };

/**
 * Lo's window, from a copy of Lo a test started itself, once its page has loaded and the window
 * has drawn, as the `page` fixture gives it. The wait has time of its own: the test's time grows by
 * however long it took. A test that sets its own time with `test.setTimeout` does so before it
 * starts Lo, as each one does, since a later call would set it afresh and take that back.
 */
export async function drawnWindow(app: ElectronApplication, motion?: Motion): Promise<Page> {
  const info = base.info();
  const timeout = info.timeout;
  const from = performance.now();
  // Zero is no limit at all, which a wait can't add to.
  if (timeout > 0) info.setTimeout(timeout + DRAW_LIMIT + 30_000);
  const page = await loadedAndDrawn(app, motion);
  if (timeout > 0) info.setTimeout(timeout + Math.ceil(performance.now() - from));
  return page;
}

/**
 * Lo's window, once its page has loaded and the window has drawn. The page loads, runs and takes
 * keys before the window can draw: its frames come once Electron's GPU process has started, which
 * in CI, with copies of Lo and of the perf suite starting at once, has taken up to half a minute.
 * Until then nothing that waits on a frame happens, such as a closed dialog leaving or a click
 * finding its target still, so a test takes a window only once it has drawn.
 */
async function loadedAndDrawn(app: ElectronApplication, motion?: Motion): Promise<Page> {
  const page = await app.firstWindow();
  await page.waitForLoadState('load');
  await base.step(
    "Lo's window draws its first frame",
    async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          page.evaluate(
            () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
          ),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`Lo's window loaded but drew no frame in ${DRAW_LIMIT / 1000} s.`));
            }, DRAW_LIMIT);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    { box: true },
  );
  if (process.platform === 'linux') await focused(app);
  if (motion === 'on') await movesOn(page);
  return page;
}

/**
 * Has the page take the system as asking for no less motion, then waits for Lo's Reduce motion
 * setting, off, to keep every move on, and fails if the page still matches
 * `prefers-reduced-motion: reduce`: a test that's there to watch Lo move would pass having watched
 * nothing move.
 */
async function movesOn(page: Page): Promise<void> {
  await base.step("Lo's moves are on", async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const reduced = await page.evaluate(
      () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    expect(reduced, 'The window matches prefers-reduced-motion: reduce.').toBe(false);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-lo-motion')), {
        message: 'Lo’s Reduce motion setting, off, didn’t turn every move on.',
      })
      .toBe('full');
  });
}

/**
 * Waits for one of Lo's windows to have focus, as it has on Linux from when it opens, on its
 * worker's display (`@lo/testing/display`), and fails if none does within 5 s. Without focus, Lo
 * is in the background and reads GitHub every few minutes, not every 20 s: a test waiting on a
 * read would time out long after, for a cause it doesn't say.
 */
async function focused(app: ElectronApplication): Promise<void> {
  await base.step(
    "Lo's window has focus",
    async () => {
      await expect
        .poll(
          () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow() !== null),
          {
            message:
              "No window of Lo's has focus, so Lo reads GitHub as it does in the background. On Linux, its window should have it on the worker's own display (@lo/testing/display).",
            timeout: 5_000,
          },
        )
        .toBe(true);
    },
    { box: true },
  );
}

declare global {
  interface Window {
    /** How many times the page has been resized since `sizeWindow` last asked, and when last. */
    loSized?: { resizes: number; last: number };
  }
}

/**
 * Sets the window's size, as the reader would, and waits until the page has taken it: its last
 * resize was 100 ms ago, and two frames have drawn since. A window that was that size already sends
 * no resize, which is waited for half a second. Fails if that takes `FRAME_LIMIT`.
 */
export async function sizeWindow(
  app: ElectronApplication,
  width: number,
  height: number,
): Promise<void> {
  const page = await app.firstWindow();
  // Listening before the window moves, so no resize is missed.
  await page.evaluate(() => {
    const sized = window.loSized ?? { resizes: 0, last: 0 };
    sized.resizes = 0;
    if (!window.loSized) {
      window.addEventListener('resize', () => {
        sized.resizes += 1;
        sized.last = performance.now();
      });
    }
    window.loSized = sized;
  });
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height),
    { width, height },
  );
  await page.evaluate(
    (size) =>
      new Promise<void>((resolve, reject) => {
        const from = performance.now();
        let drawing = false;
        const timer = setTimeout(() => {
          const missed = drawing ? 'no frame came' : 'it was still resizing';
          reject(
            new Error(
              `Waiting for Lo’s window to take its size, ${size.width}×${size.height}, ${missed} in ${size.limit / 1000} s.`,
            ),
          );
        }, size.limit);
        const check = () => {
          const now = performance.now();
          const sized = window.loSized;
          const still = sized && sized.resizes > 0 ? now - sized.last >= 100 : now - from >= 500;
          if (!still) {
            setTimeout(check, 25);
            return;
          }
          drawing = true;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer);
              resolve();
            }),
          );
        };
        check();
      }),
    { width, height, limit: FRAME_LIMIT },
  );
}

/**
 * Sends the keys a test presses next to the diff on screen: focus goes to its newer side, or to the
 * inline diff, and its cursor stays where it was. A click in the middle of a diff side by side
 * would land on the newer side's line numbers, where a click comments on the line.
 */
export async function keysToDiff(page: Page): Promise<void> {
  await page.locator('.lo-diffview .cm-editor:visible').last().locator('.cm-content').focus();
}

/**
 * `⌘⏎` pressed again, right after itself: once a moment has passed, longer than Lo takes a second
 * press for the first one doubled, which sends nothing.
 */
export async function sendAgain(page: Page): Promise<void> {
  await page.waitForTimeout(400);
  await page.keyboard.press('ControlOrMeta+Enter');
}

/** Kills the page in Lo's window, and waits for it to load again, which nothing here asks for. */
export async function crash(app: ElectronApplication): Promise<void> {
  const now = () =>
    app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents;
      const pid = contents.getOSProcessId();
      return { pid, crashed: contents.isCrashed(), loading: contents.isLoading() };
    });
  const { pid } = await now();
  process.kill(pid, 'SIGKILL');
  await expect
    .poll(
      async () => {
        const { pid: running, ...rest } = await now();
        return { ...rest, another: running !== pid };
      },
      { timeout: 20_000 },
    )
    .toEqual({ crashed: false, loading: false, another: true });
}

/**
 * What `ask` gives in the page Lo's window has now, asked through main: Playwright doesn't know the
 * page a crash brings back.
 */
export function inWindow(app: ElectronApplication, ask: () => unknown): Promise<unknown> {
  return app.evaluate(async ({ BrowserWindow }, code) => {
    const answer: unknown =
      await BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(code);
    return answer;
  }, `(${ask.toString()})()`);
}

/** The banner over a pull request's tab, while it has one: what a test waits for, or for none of. */
export function tabBanners(page: Page): Locator {
  return page.locator('[data-lo-banners] > *');
}

/**
 * Puts a row `height` pixels tall where the tab's banner goes, over its view, as a banner coming
 * does to what's under it: for a test of what stays where as one comes and goes, since no banner of
 * Lo's comes or goes on cue. Gives what takes it away again, as the banner going.
 */
export async function rowOver(page: Page, height = 34): Promise<() => Promise<void>> {
  await page.evaluate((tall) => {
    const row = document.createElement('div');
    row.dataset.loTestRow = '';
    row.style.height = `${tall}px`;
    const shown = [...document.querySelectorAll<HTMLElement>('[data-lo-banners]')].find(
      (each) => each.offsetParent !== null,
    );
    shown?.prepend(row);
  }, height);
  return async () => {
    await page.evaluate(() => document.querySelector('[data-lo-test-row]')?.remove());
  };
}

/**
 * A settings file that opens a pull request on its diff, overview or not, for tests of the diff and
 * what's beside it, which would otherwise find the overview first, or the timeline, which their
 * cassettes don't answer for, where there's none.
 */
export const DIFF_FIRST = '{ "tab.open": "diff" }\n';

/**
 * `DIFF_FIRST` with review threads between lines, each in the flow under its line as GitHub draws
 * it, for tests of how threads and comment boxes draw there: Lo starts with them beside lines.
 */
export const DIFF_FIRST_BETWEEN = '{ "tab.open": "diff", "comments.threads": "between" }\n';

/**
 * `DIFF_FIRST` with Vim keys on, for tests of Vim's modes and motions in the code, which Lo starts
 * without.
 */
export const DIFF_FIRST_VIM = '{ "tab.open": "diff", "editor.vim": true }\n';

/** A settings file that turns Vim keys on, and nothing else. */
export const VIM_KEYS = '{ "editor.vim": true }\n';

/** A stand-in token, never a real one: the `user` cassette answers for it as rozed-bot. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that knows only who that is. While no
 * account is signed in, the welcome screen covers the Recent list, so a test that needs Recent as
 * the window's middle, for keys and menus that work wherever focus is, starts like this.
 */
export const signedIn = test.extend<{ github: ReplayServer }>({
  // Playwright reads a fixture's dependencies from its first parameter, which must be a pattern.
  // oxlint-disable-next-line no-empty-pattern
  github: async ({}, use) => {
    const server = await serveReplay('user');
    await use(server);
    await server.close();
  },
  launch: async ({ github }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: { LO_GITHUB: new URL(github.urls.api).origin, LO_TEST_TOKEN_FILE: tokenFile },
    });
  },
  // Lo adds the account as it starts: the window is ready once it has, and Recent is its middle.
  page: async ({ page }, use) => {
    await expect
      .poll(async () =>
        JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))),
      )
      .toContain('rozed-bot');
    await expect(middleOf(page)).toBeVisible();
    await use(page);
  },
});

/**
 * The pull requests of the stacks `testing/fixtures/stack.sh` makes in rozed-dev/e2e, by their
 * numbers: #A, #B, #C and #D, a stack that branches, found by base branch and shared commits; #E,
 * on #M, which was squash-merged; and #G1 and #G2, a GitHub stack.
 */
export const STACK = {
  a: STACK_PULLS.a.number,
  b: STACK_PULLS.b.number,
  c: STACK_PULLS.c.number,
  d: STACK_PULLS.d.number,
  m: STACK_PULLS.m.number,
  e: STACK_PULLS.e.number,
  g1: STACK_PULLS.g1.number,
  g2: STACK_PULLS.g2.number,
} as const;

/** `text`, quoted for a shell script. */
function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** What GitHub, or git's fetches, hold back in a test of the stacks, until the test lets go. */
export interface Held {
  /** Resolves once the test lets go. */
  released(): Promise<void>;
  /** Lets go: the requests held back are answered, and those to come aren't held. */
  release(): void;
}

/** A server in front of a replay server, and what closes it. */
export interface Front {
  /** Where Lo finds it. */
  origin: string;
  /** Closes it, a request it holds back going unanswered. */
  close(): Promise<void>;
}

/**
 * A server in front of the replay server at `origin`, passing each request on to it once the
 * promise `wait` returns for its path, its body and its token settles, or at once if it returns
 * none; one whose promise settles to a `Response` it answers with that itself.
 */
export async function frontOf(
  origin: string,
  wait: (url: string, body: string, token: string | undefined) => Promise<unknown> | undefined,
): Promise<Front> {
  const front = createHttpServer((incoming, outgoing) => {
    void (async () => {
      const body = await buffer(incoming);
      const token = incoming.headers.authorization?.replace(/^\S+ /, '');
      const own = await wait(incoming.url ?? '/', body.toString('utf8'), token);
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string' && name !== 'host') headers.set(name, value);
      }
      const method = incoming.method ?? 'GET';
      const response =
        own instanceof Response
          ? own
          : await fetch(`${origin}${incoming.url ?? '/'}`, {
              method,
              headers,
              body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(body),
              redirect: 'manual',
            });
      const out: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (!['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) {
          out[name] = value;
        }
      });
      outgoing.writeHead(response.status, out);
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => {
      // The test has ended, and the replay server with it: the request goes unanswered.
      outgoing.destroy();
    });
  });
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));
  const address = front.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      front.closeAllConnections();
      await new Promise((resolve) => front.close(resolve));
    },
  };
}

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `app_stack`, recorded
 * from the app on the stacks, or the cassette `cassette` names, and fetching from their repository,
 * built on this machine. With `account` false, Lo starts with no account.
 */
export const onStacks = test.extend<{
  /** The cassette GitHub answers from. */
  cassette: string;
  /** Whether Lo starts with rozed-bot's account. */
  account: boolean;
  github: ReplayServer;
  remote: string;
  /** Whether Lo starts without git, so it has only what GitHub says. */
  noGit: boolean;
  /** Whether the remote is written only once the test says, so the local copy comes late. */
  lateRemote: boolean;
  /**
   * Whether GitHub holds back the repository's rulesets until the test lets go of them, so no
   * stack is known until then.
   */
  holdStacks: boolean;
  /**
   * Whether git's fetches wait until the test lets go of them, so the local copy, and an overview's
   * code with it, comes once the test says.
   */
  holdFetches: boolean;
  /** Lets go of what GitHub, or git's fetches, hold back. */
  held: Held;
  /** Where Lo finds GitHub: the replay server, or one in front of it that holds requests back. */
  githubOrigin: string;
  /** The git Lo runs: the one on this machine, or one whose fetches wait for the test. */
  git: string | undefined;
}>({
  // Its pull requests have no overview, and the cassette doesn't answer for their timelines.
  settings: DIFF_FIRST,
  cassette: ['app_stack', { option: true }],
  account: [true, { option: true }],
  noGit: [false, { option: true }],
  lateRemote: [false, { option: true }],
  holdStacks: [false, { option: true }],
  holdFetches: [false, { option: true }],
  github: async ({ cassette }, use) => {
    const server = await serveReplay(cassette);
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  held: async ({}, use) => {
    const waiting: (() => void)[] = [];
    let released = false;
    const held: Held = {
      released: () =>
        released ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve)),
      release() {
        released = true;
        for (const resolve of waiting.splice(0)) resolve();
      },
    };
    await use(held);
    // A request still held as the test ends finds the replay server gone.
    held.release();
  },
  githubOrigin: async ({ github, holdStacks, held }, use) => {
    const origin = new URL(github.urls.api).origin;
    if (!holdStacks) {
      await use(origin);
      return;
    }
    // Passes each request on to the replay server, holding the repository's rulesets back until the
    // test lets go of them: until they're read once, no stack is known.
    const front = await frontOf(origin, (url, body) =>
      url.endsWith('/graphql') && body.includes('TrunkRules') ? held.released() : undefined,
    );
    await use(front.origin);
    await front.close();
  },
  remote: async ({ lateRemote }, use) => {
    const folder = base.info().outputPath('remote');
    await use(lateRemote ? `file://${folder}` : writeStackRemote(folder));
  },
  git: async ({ noGit, holdFetches, held }, use) => {
    if (noGit) {
      await use('none');
      return;
    }
    if (!holdFetches) {
      await use(undefined);
      return;
    }
    // A git that runs this machine's, each fetch once a file the test writes as it lets go is there.
    const folder = base.info().outputPath('git');
    mkdirSync(folder, { recursive: true });
    const gate = join(folder, 'fetch');
    const program = join(folder, 'git');
    writeFileSync(
      program,
      [
        '#!/bin/sh',
        'for each in "$@"; do',
        '  if [ "$each" = fetch ]; then',
        `    while [ ! -e ${shellQuoted(gate)} ]; do sleep 0.1; done`,
        '    break',
        '  fi',
        'done',
        `exec ${shellQuoted(gitProgram())} "$@"`,
        '',
      ].join('\n'),
    );
    chmodSync(program, 0o755);
    // Let go as the test ends too, so no fetch waits on past it.
    void held.released().then(() => writeFileSync(gate, ''));
    await use(program);
  },
  launch: async ({ githubOrigin, remote, git, account }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: githubOrigin,
        ...(account ? { LO_TEST_TOKEN_FILE: tokenFile } : {}),
        LO_GIT_REMOTE: remote,
        ...(git === undefined ? {} : { LO_GIT: git }),
      },
    });
  },
});

/** The generation of `testing/fixtures/merge.sh`'s pull requests `app_merge` was recorded on. */
export const MERGE = MERGE_PULLS[6];

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `app_merge`, recorded
 * from the app on {@link MERGE}'s pull requests. It fetches from their repository, built on this
 * machine. With `account` false, Lo starts with no account.
 */
export const onMerge = test.extend<{
  /** Whether Lo starts with rozed-bot's account. */
  account: boolean;
  github: ReplayServer;
  remote: string;
}>({
  // Its pull requests have no overview, and the cassette doesn't answer for their timelines.
  settings: DIFF_FIRST,
  account: [true, { option: true }],
  // oxlint-disable-next-line no-empty-pattern
  github: async ({}, use) => {
    const server = await serveReplay('app_merge');
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
    const folder = mkdtempSync(join(tmpdir(), 'lo-merge-'));
    await use(writeMergeRemote(join(folder, 'remote'), 6));
    rmSync(folder, { recursive: true, force: true });
  },
  launch: async ({ github, remote, account }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: new URL(github.urls.api).origin,
        ...(account ? { LO_TEST_TOKEN_FILE: tokenFile } : {}),
        LO_GIT_REMOTE: remote,
      },
    });
  },
});

/** The generation of `testing/fixtures/merge.sh`'s pull requests `app_queue` was recorded on. */
export const QUEUE = MERGE_PULLS[4];

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `app_queue_polled`:
 * `app_queue`, recorded from the app on {@link QUEUE}'s pull requests, with GitHub's answer to
 * each overview ref read again, which Lo does as its window comes to the front. It fetches from
 * their repository, built on this machine. Its `launch` starts Lo again on the test's data folder,
 * for a test that restarts it.
 */
export const onQueue = test.extend<{ github: ReplayServer; remote: string }>({
  // Its pull requests have no overview, and the cassette doesn't answer for their timelines.
  settings: DIFF_FIRST,
  // oxlint-disable-next-line no-empty-pattern
  github: async ({}, use) => {
    const server = await serveReplay('app_queue_polled');
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
    const folder = mkdtempSync(join(tmpdir(), 'lo-queue-'));
    await use(writeMergeRemote(join(folder, 'remote'), 4));
    rmSync(folder, { recursive: true, force: true });
  },
  launch: async ({ github, remote }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: new URL(github.urls.api).origin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: remote,
      },
    });
  },
});

/** The generation of `testing/fixtures/merge.sh`'s pull requests `app_queued` was recorded on. */
export const QUEUED = MERGE_PULLS[6];

/**
 * `test`, with Lo signed in as rozed-bot on a replay server that answers from `cassette`, recorded
 * from the app on {@link QUEUED}'s pull requests in `e4/queued`'s merge queue, with GitHub's
 * answer to each overview ref read again (`app_queued_polled` unless a test says), and fetching
 * from their repository, built on this machine.
 */
export const onQueued = test.extend<{ cassette: string; github: ReplayServer; remote: string }>({
  // Its pull requests have no overview, and the cassette doesn't answer for their timelines.
  settings: DIFF_FIRST,
  cassette: ['app_queued_polled', { option: true }],
  github: async ({ cassette }, use) => {
    const server = await serveReplay(cassette);
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  remote: async ({}, use) => {
    // `merge.sh` builds nothing inside a work tree, so not in the test's output folder.
    const folder = mkdtempSync(join(tmpdir(), 'lo-queued-'));
    await use(writeMergeRemote(join(folder, 'remote'), 6));
    rmSync(folder, { recursive: true, force: true });
  },
  launch: async ({ github, remote }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: new URL(github.urls.api).origin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: remote,
      },
    });
  },
});

/** The fake language server a test's Lo runs for TypeScript, in place of a real one. */
export interface TestServers {
  /** What Lo's environment needs to run it: where its manifest is. */
  readonly env: { readonly LO_TEST_SERVERS: string };
  /** What every copy of it Lo started has seen so far, in order. */
  seen(): Seen[];
  /** Kills every copy of it Lo started, with its group, once Lo is closed. */
  kill(): void;
}

/**
 * Writes, into `folder`, the manifest of test servers a build run from source reads from
 * `LO_TEST_SERVERS`: the fake server, named TypeScript, doing what `scenario` says. A packaged
 * build never reads one.
 */
export function testServers(folder: string, scenario: Omit<Scenario, 'report'>): TestServers {
  mkdirSync(folder, { recursive: true });
  const server = fakeServer(folder, scenario);
  const manifest = join(folder, 'servers.json');
  writeFileSync(
    manifest,
    JSON.stringify({
      servers: [
        {
          id: 'typescript',
          name: 'TypeScript',
          languages: { typescript: 'typescript', tsx: 'typescriptreact' },
          program: server.program,
          args: server.args,
        },
      ],
    }),
  );
  const seen = () => readReport(server.report);
  return {
    env: { LO_TEST_SERVERS: manifest },
    seen,
    kill: () => {
      for (const each of seen()) {
        if (each.event !== 'started') continue;
        try {
          process.kill(-each.pid, 'SIGKILL');
        } catch {
          // Gone already, as it should be once Lo has closed.
        }
      }
    },
  };
}

/**
 * Records what main is given for the clipboard instead of writing it, and returns what asks for all
 * of it so far. The clipboard is the system's, which the tests running beside this one use too, and
 * on a Mac someone works on it's theirs.
 */
export async function recordCopies(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ clipboard }) => {
    const written: string[] = [];
    Reflect.set(globalThis, 'written', written);
    clipboard.writeText = async (text: string) => {
      written.push(text);
    };
  });
  return () =>
    app.evaluate((): string[] => {
      const written: unknown = Reflect.get(globalThis, 'written');
      return Array.isArray(written) ? written.map(String) : [];
    });
}

/**
 * Answers main's native dialogs (`dialog.showMessageBox`) from now on with the button labelled
 * `button`, or with none at all for a label they lack, for a test, which can't press a native
 * dialog. What each dialog asked is kept, for {@link dialogsAsked}. Only a build run from source can
 * be reached this way: a packaged one takes no debugger.
 */
export async function answerDialogs(app: ElectronApplication, button: string): Promise<void> {
  await app.evaluate(({ dialog }, label) => {
    const kept: unknown = Reflect.get(globalThis, 'loDialogs');
    const asked: unknown[] = Array.isArray(kept) ? kept : [];
    Reflect.set(globalThis, 'loDialogs', asked);
    const answer = (...args: unknown[]) => {
      const options: unknown = args.at(-1);
      const read = (key: string): unknown =>
        typeof options === 'object' && options !== null ? Reflect.get(options, key) : undefined;
      const listed = read('buttons');
      const buttons = Array.isArray(listed) ? listed.map(String) : [];
      asked.push({
        message: read('message'),
        detail: read('detail'),
        buttons,
        defaultId: read('defaultId'),
        cancelId: read('cancelId'),
        // The id of the window it's attached to, which comes before the options.
        window: args.length > 1 ? Reflect.get(Object(args[0]), 'id') : undefined,
      });
      return Promise.resolve({ response: buttons.indexOf(label), checkboxChecked: false });
    };
    Reflect.set(dialog, 'showMessageBox', answer);
  }, button);
}

/**
 * What each dialog main asked since {@link answerDialogs} first answered them said: its `message`,
 * `detail`, `buttons`, `defaultId` and `cancelId`, and the id of the `window` it was attached to.
 */
export async function dialogsAsked(app: ElectronApplication): Promise<unknown[]> {
  return app.evaluate(() => {
    const kept: unknown = Reflect.get(globalThis, 'loDialogs');
    return Array.isArray(kept) ? kept.map((each: unknown) => each) : [];
  });
}
