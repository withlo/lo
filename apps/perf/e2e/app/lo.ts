// Starting the built app on the made GitHub, as the bench measures it: the production bundle run
// unpackaged, on a data folder of its own.

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { gitProgram } from '@lo/testing/git';
import { onItsOwnTurn } from '@lo/testing/turns';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import electronPackage from 'electron';

/** The app's folder. Electron starts the built main process its `package.json` names. */
export const appFolder = fileURLToPath(new URL('../../../desktop', import.meta.url));

/** The Electron binary: from Node, its package is the path to it, whatever its types say. */
export const electronBinary = ((path: unknown): string => {
  if (typeof path !== 'string') throw new Error('The electron package gave no path to its binary.');
  return path;
})(electronPackage);

/** A stand-in token, never a real one: the made GitHub takes any. */
const TOKEN = 'gho_FAKE_BENCH_ACCOUNT';

/**
 * What Electron starts with: Chromium's stand-in for the Mac's keychain, and a window that goes on
 * drawing while another covers it, since a bench shares its screen.
 */
export const SWITCHES = [
  '--use-mock-keychain',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  // GitHub takes any number of requests over one connection. Over the made GitHub's, Chromium sends
  // one at a time, and opens six at most.
  '--ignore-connections-limit=127.0.0.1',
];

export interface Setup {
  /** The app's data folder, kept from one start to the next to measure what it knew. */
  readonly data: string;
  /** Where the made GitHub is. */
  readonly origin: string;
  /** Where the app's git fetches from. */
  readonly remote: string;
  /** How long each of git's fetches waits before it starts, in milliseconds. */
  readonly fetchDelay: number;
  readonly settings?: Readonly<Record<string, unknown>> | undefined;
}

/** `text`, quoted for a shell script. */
const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** Writes what the app starts with into its data folder, and returns its environment. */
export function environment(setup: Setup): Record<string, string> {
  const { data } = setup;
  mkdirSync(join(data, 'config'), { recursive: true });
  const tokenFile = join(data, 'token');
  writeFileSync(tokenFile, `${TOKEN}\n`);
  writeFileSync(join(data, 'config', 'settings.json'), JSON.stringify(setup.settings ?? {}));
  // Git over a file address answers at once, where GitHub takes a few round trips to.
  const program = join(data, 'git');
  writeFileSync(
    program,
    [
      '#!/bin/sh',
      'for each in "$@"; do',
      `  if [ "$each" = fetch ]; then sleep ${setup.fetchDelay / 1000}; break; fi`,
      'done',
      `exec ${quoted(gitProgram())} "$@"`,
      '',
    ].join('\n'),
  );
  chmodSync(program, 0o755);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.startsWith('LO_')) env[name] = value;
  }
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  return {
    ...env,
    LO_USER_DATA_DIR: data,
    LO_GITHUB: setup.origin,
    LO_TEST_TOKEN_FILE: tokenFile,
    LO_GIT_REMOTE: `file://${setup.remote}`,
    LO_GIT: program,
    // Never the gh on PATH, nor the system's browser or editor.
    LO_GH: 'none',
    LO_BROWSER: '/usr/bin/true',
    LO_KEYMAP_EDITOR: '/usr/bin/true',
  };
}

declare global {
  interface Window {
    /** What the app's preload gives its page, as far as the bench asks it. */
    lo: { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown }> };
  }
}

export interface Lo {
  readonly app: ElectronApplication;
  readonly page: Page;
  close(): Promise<void>;
}

/** Starts Lo, and waits for its window to have loaded and its account to be there. */
export async function startLo(setup: Setup, switches: readonly string[] = []): Promise<Lo> {
  const app = onItsOwnTurn(
    await electron.launch({
      executablePath: electronBinary,
      args: [...SWITCHES, ...switches, appFolder],
      env: environment(setup),
      chromiumSandbox: true,
      timeout: 60_000,
    }),
  );
  const page = await app.firstWindow();
  await page.waitForLoadState('load');
  // Its account is there once GitHub has said whose the token is.
  for (;;) {
    const reply = await page.evaluate(() => window.lo.invoke('accounts.list'));
    if (JSON.stringify(reply).includes('"login"')) break;
    await page.waitForTimeout(20);
  }
  return { app, page, close: () => app.close() };
}
