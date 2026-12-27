// Opening a pull request's tab again from a draft written in it, once it has closed. Nothing here
// calls Electron.

import { sameLogin } from '@lo/github';

import type { TabService, Written } from '../../tab/service.ts';

/**
 * Opens `pull` in a tab again as `login`, who wrote a draft there, unless its repository's open tabs
 * act as another account by now, which this one then does too. The view that shows it.
 */
export function openAgain(
  tabs: Pick<TabService, 'acting' | 'open'>,
  { login, pull }: Written,
): string {
  const { owner, name } = pull.repo;
  const acting = tabs.acting(pull.repo);
  const theirs = acting.length === 0 || acting.some((each) => sameLogin(each, login));
  return tabs.open(
    { kind: 'pull', owner, repo: name, number: pull.number },
    theirs ? { login } : undefined,
  );
}
