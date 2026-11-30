import { describe, expect, it } from 'vitest';

import { GithubError } from './errors.ts';
import { RepoRef } from './refs.ts';
import { Sends } from './sends.ts';

const E2E = new RepoRef('rozed-dev', 'e2e');
const OTHER = new RepoRef('rozed-dev', 'playground');

/** The kind of GitHub error `run` throws, or nothing. */
function refused(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GithubError ? error.detail.kind : String(error);
  }
}

describe('what’s being sent', () => {
  it('is under way from when it’s asked for until it’s over, however often that’s said', () => {
    const sends = new Sends('Not as this account.');
    let heard = 0;
    sends.onChange(() => (heard += 1));
    expect(sends.underWay([E2E])).toBeUndefined();
    const first = sends.began('rozed-bot', [E2E]);
    const second = sends.began('rozed-bot', [new RepoRef('Rozed-Dev', 'E2E')]);
    expect(sends.underWay([OTHER, E2E])).toBe('rozed-bot');
    expect(sends.underWay([OTHER])).toBeUndefined();
    first();
    first();
    expect(sends.underWay([E2E])).toBe('rozed-bot');
    second();
    expect(sends.underWay([E2E])).toBeUndefined();
    const run = sends.begin('rozed-bot', E2E);
    expect(sends.underWay([E2E])).toBe('rozed-bot');
    run();
    expect(sends.underWay([E2E])).toBeUndefined();
    expect(heard).toBeGreaterThan(0);
  });

  it('never begins while its repository’s account is being switched, and goes on elsewhere', () => {
    const sends = new Sends('Not as this account.');
    const resume = sends.pause([E2E]);
    const again = sends.pause([E2E]);
    expect(refused(() => sends.begin('rozed-bot', E2E))).toBe('notSent');
    expect(refused(() => sends.began('rozed-bot', [OTHER, E2E]))).toBe('notSent');
    expect(sends.underWay([OTHER, E2E])).toBeUndefined();
    sends.began('rozed-bot', [OTHER])();
    resume();
    resume();
    expect(refused(() => sends.begin('rozed-bot', E2E))).toBe('notSent');
    again();
    expect(refused(() => sends.begin('rozed-bot', E2E))).toBeUndefined();
  });

  it('goes only as an account its repository’s tabs act as, unless it’s part of a run', () => {
    const sends = new Sends('Not as this account.');
    let acting: readonly string[] = ['Elle-KZN'];
    const stop = sends.follow((repo) => (repo.equals(E2E) ? acting : []));
    expect(refused(() => sends.began('elle-kzn', [E2E]))).toBeUndefined();
    expect(refused(() => sends.began('rozed-bot', [E2E]))).toBe('notSent');
    // Elsewhere no tab is open, so no account is on screen.
    expect(refused(() => sends.began('rozed-bot', [OTHER]))).toBeUndefined();
    expect(refused(() => sends.began('rozed-bot', [OTHER, E2E]))).toBe('notSent');

    // Asked again as it goes.
    acting = ['rozed-bot'];
    expect(refused(() => sends.check('rozed-bot', [E2E]))).toBeUndefined();
    acting = ['elle-kzn'];
    expect(refused(() => sends.check('rozed-bot', [E2E]))).toBe('notSent');
    // As many as act as it.
    acting = ['elle-kzn', 'rozed-bot'];
    expect(refused(() => sends.check('rozed-bot', [E2E]))).toBeUndefined();

    const run = sends.begin('rozed-bot', E2E);
    expect(refused(() => sends.began('rozed-bot', [E2E]))).toBeUndefined();
    run();
    acting = ['elle-kzn'];
    expect(refused(() => sends.begin('rozed-bot', E2E))).toBe('notSent');
    // What undoes what it did, such as the auto-merge watch, goes as it whoever is on screen.
    const undoing = sends.begin('rozed-bot', E2E, { offScreen: true });
    expect(refused(() => sends.check('rozed-bot', [E2E]))).toBeUndefined();
    // Nothing else begins as it meanwhile, and its account can't be switched.
    expect(refused(() => sends.begin('rozed-bot', E2E))).toBe('notSent');
    expect(sends.underWay([E2E])).toBe('rozed-bot');
    undoing();
    expect(refused(() => sends.check('rozed-bot', [E2E]))).toBe('notSent');

    stop();
    expect(refused(() => sends.check('rozed-bot', [E2E]))).toBeUndefined();
  });
});
