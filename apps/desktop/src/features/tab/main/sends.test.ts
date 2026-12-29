import { RepoRef, Sends } from '@lo/github';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import { TabSends, type TabSubject } from './sends.ts';

const E2E = new RepoRef('rozed-dev', 'e2e');

/** Who the tabs send as: one tab, `t1`, of E2E, as whoever `acts` says. */
function tabSends() {
  const sends = new Sends(ACCOUNT_CHANGED);
  const acts: { login: string | undefined } = { login: 'rozed-bot' };
  const subject = (id: string): TabSubject | undefined =>
    id === 't1' ? { login: acts.login, repo: E2E } : undefined;
  return { sends, acts, tabs: new TabSends({ sends, subject }) };
}

describe('what a tab sends', () => {
  it('goes while the tab acts as the account it was asked as, which can’t be switched meanwhile', async () => {
    const { sends, tabs } = tabSends();
    const answer = Promise.withResolvers<string>();
    const sent = tabs.sending('t1', 'Rozed-Bot', () => answer.promise);
    expect(sends.underWay([E2E])).toBe('rozed-bot');
    answer.resolve('done');
    expect(await sent).toBe('done');
    expect(sends.underWay([E2E])).toBeUndefined();

    // One that fails is over too.
    await expect(
      tabs.sending('t1', 'rozed-bot', () => Promise.reject(new Error('no'))),
    ).rejects.toThrow('no');
    expect(sends.underWay([E2E])).toBeUndefined();
  });

  it('says which pull request’s review waits in its repository, and in no other', async () => {
    const { tabs } = tabSends();
    const answer = Promise.withResolvers<undefined>();
    const sent = tabs.sending(
      't1',
      'rozed-bot',
      () => answer.promise,
      () => 94,
    );
    const other = new RepoRef('rozed-dev', 'playground');
    expect([tabs.waiting([other, E2E]), tabs.waiting([other])]).toEqual([94, undefined]);
    answer.resolve(undefined);
    await sent;
    expect(tabs.waiting([E2E])).toBeUndefined();
  });

  it('is refused, and never run, once the tab acts as another account, or as none', async () => {
    const { sends, acts, tabs } = tabSends();
    let ran = 0;
    const send = () => tabs.sending('t1', 'rozed-bot', () => (ran += 1));
    acts.login = 'elle-kzn';
    await expect(send()).rejects.toMatchObject({ code: 'account', message: ACCOUNT_CHANGED });
    acts.login = undefined;
    await expect(send()).rejects.toMatchObject({ code: 'account' });
    acts.login = 'rozed-bot';
    await expect(tabs.sending('t2', 'rozed-bot', () => (ran += 1))).rejects.toMatchObject({
      code: 'missing',
    });
    // While the switch is being written.
    const resume = sends.pause([E2E]);
    await expect(send()).rejects.toMatchObject({ code: 'account' });
    expect(ran).toBe(0);
    resume();
    await send();
    expect(ran).toBe(1);
  });
});
