// Whether anyone is at the computer, as Lo follows it with a stand-in for Electron: asked every so
// often while Lo is in front, and heard from Lo's own windows once nobody is.

import type { Presence } from '@lo/github';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const system = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  /** For how many seconds nobody has touched the computer. */
  const untouched = { for: 0 };
  return {
    untouched,
    app: new EventEmitter(),
    powerMonitor: Object.assign(new EventEmitter(), { getSystemIdleTime: () => untouched.for }),
    webContents: new EventEmitter(),
  };
});

vi.mock('electron', () => {
  const window = {
    webContents: system.webContents,
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
  };
  const windows = { getFocusedWindow: () => window, getAllWindows: () => [window] };
  return { app: system.app, powerMonitor: system.powerMonitor, BrowserWindow: windows };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  system.untouched.for = 0;
});

afterEach(() => {
  for (const each of [system.app, system.powerMonitor, system.webContents]) {
    each.removeAllListeners();
  }
  vi.useRealTimers();
});

/** Follows where Lo is, in front to begin with, saying each place it's in as it changes. */
async function followed(): Promise<Presence[]> {
  const { watchPresence } = await import('./screen.ts');
  const heard: Presence[] = [];
  watchPresence((presence) => heard.push(presence));
  return heard;
}

test('lo is in front of nobody once nobody touched the computer for two minutes, until someone does', async () => {
  // Nobody has for an hour, as when another app opened it.
  system.untouched.for = 3600;
  const heard = await followed();
  await vi.advanceTimersByTimeAsync(119_000);
  expect(heard).toEqual(['front']);
  await vi.advanceTimersByTimeAsync(1000);
  expect(heard).toEqual(['front', 'shown']);
  // Heard at once, not the next time the computer is asked.
  system.webContents.emit('input-event');
  expect(heard).toEqual(['front', 'shown', 'front']);
  // While someone's there, nothing listens for each thing they do.
  expect(system.webContents.listenerCount('input-event')).toBe(0);
  // Someone who works in it goes on being there.
  system.untouched.for = 5;
  await vi.advanceTimersByTimeAsync(600_000);
  expect(heard).toHaveLength(3);
  // Back from another app, to a computer used just now.
  system.untouched.for = 3600;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(heard.at(-1)).toBe('shown');
  system.untouched.for = 0;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(heard.at(-1)).toBe('front');
});

test('the computer is asked only while lo is in front', async () => {
  const heard = await followed();
  expect(vi.getTimerCount()).toBe(1);
  system.app.emit('browser-window-blur');
  expect([heard.at(-1), vi.getTimerCount()]).toEqual(['shown', 0]);
  system.app.emit('browser-window-focus');
  expect([heard.at(-1), vi.getTimerCount()]).toEqual(['front', 1]);
  system.powerMonitor.emit('lock-screen');
  expect([heard.at(-1), vi.getTimerCount()]).toEqual(['away', 0]);
  system.powerMonitor.emit('unlock-screen');
  expect([heard.at(-1), vi.getTimerCount()]).toEqual(['front', 1]);
});
