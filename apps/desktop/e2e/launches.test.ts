// Every copy of Lo a test starts has Chromium's stand-in for the system's keychain in its own
// arguments (`KEYCHAIN`, `./app.ts`), never only from Playwright, which adds it to some it starts
// and not to others. Read from the source, so a new launch is checked without a list to keep.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const folder = new URL('.', import.meta.url);
const files = readdirSync(fileURLToPath(folder)).filter(
  (name) => name.endsWith('.spec.ts') || name === 'app.ts',
);

/** What a test starts Lo with: the app's folder first, then the stand-in. */
const WITH_STAND_IN = /\[appFolder, \.\.\.KEYCHAIN\b/g;

/** The app's folder with no stand-in, but as a live run starts it, with the system's keychain. */
const WITHOUT = /(?<!liveArgs\(args \?\? )\[appFolder(?!, \.\.\.KEYCHAIN\b)/g;

/** A launch of Electron, by Playwright or not. */
const LAUNCH = /\belectron\.launch\(|\(electronBinary,/g;

describe('what a test starts Lo with', () => {
  it.each(files)('has the stand-in for the keychain in each launch of %s', (name) => {
    const text = readFileSync(new URL(name, folder), 'utf8');
    expect(text.match(WITHOUT) ?? []).toEqual([]);
    const launches = text.match(LAUNCH)?.length ?? 0;
    expect(text.match(WITH_STAND_IN)?.length ?? 0).toBeGreaterThanOrEqual(launches);
  });
});
