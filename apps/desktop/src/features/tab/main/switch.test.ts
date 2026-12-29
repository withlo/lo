import { GithubError, RepoRef, Sends, type GithubErrorDetail, type Poller } from '@lo/github';
import { describe, expect, it } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { ACCOUNT_CHANGED, type AccountState } from '../../accounts/service.ts';
import type { TabAccounts } from '../contract.ts';
import { TabSends } from './sends.ts';
import { CHECKED_FOR, Switcher } from './switch.ts';
import { createTabs } from './tabs.ts';

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/tab/'), sql]),
);

const E2E = new RepoRef('rozed-dev', 'e2e');
const pull = (number: number) =>
  ({ kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number }) as const;

const OFFLINE: GithubErrorDetail = { kind: 'network', failure: 'offline', message: 'offline' };
const HIDDEN: GithubErrorDetail = { kind: 'notFound', message: 'Not Found' };
const SSO: GithubErrorDetail = {
  kind: 'ssoRequired',
  message: 'Resource protected by organization SAML enforcement.',
  url: 'https://github.com/orgs/rozed-dev/sso?authorization_request=X',
};

const done = () => Promise.resolve();

/**
 * Three pull requests' tabs of rozed-dev/e2e as rozed-bot, the last on screen, and one of another
 * repository, with three accounts, two of which can see it: elle-kzn, and the stand-in for GitHub
 * answering as `answers` say.
 */
function switching() {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  let made = 0;
  const list = createTabs({ database, changed: () => {}, newId: () => `t${++made}` });
  /** Has the list of tabs refuse to be written, as where the disk is full, or take it again. */
  const full = (is: boolean) =>
    database.exec(
      is
        ? "CREATE TRIGGER full BEFORE INSERT ON tab_tabs BEGIN SELECT RAISE(ABORT, 'disk full'); END"
        : 'DROP TRIGGER full',
    );
  const sends = new Sends(ACCOUNT_CHANGED);
  const signedOut = new Set<string>();
  const logins = ['rozed-bot', 'elle-kzn', 'tess'];
  /** Who each pull request's tab acts as, as its view has it. */
  const acts = new Map<string, string>();
  for (const number of [1, 2, 3]) acts.set(list.open(pull(number), { login: 'rozed-bot' }), '');
  const other = list.open({ ...pull(1), repo: 'playground' }, { login: 'rozed-bot' });
  list.select({ id: 't3' });
  for (const id of [...acts.keys(), other]) acts.set(id, 'rozed-bot');

  const answers = new Map<string, () => Promise<RepoRef>>();
  const asked: string[] = [];
  const remembered: string[] = [];
  /** The account remembered for each repository. */
  const kept = new Map<string, string>();
  let remember: () => Promise<void> = done;
  const listeners = new Set<() => void>();
  let reach: { cause: { kind: 'offline' } } | undefined;
  const pollerOf = (login: string) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are used.
    ({
      login,
      status: () => ({ offline: reach }),
      onChange: () => () => undefined,
    }) as unknown as Poller;
  const pollers = new Map(logins.map((login) => [login, pollerOf(login)]));
  const github = {
    sends,
    accounts: () =>
      Promise.resolve(
        logins.map((login): AccountState => ({
          account: { login, userId: 1, source: 'deviceFlow', scopes: [], addedAt: 0 },
          signedOut: signedOut.has(login) ? 'refused' : undefined,
          cantSave: false,
          needsKeyring: false,
        })),
      ),
    poller: (login: string) => {
      const found = pollers.get(login);
      return found ? Promise.resolve(found) : Promise.reject(new Error('no such account'));
    },
    repoAs: (login: string, repo: RepoRef) => {
      asked.push(`${login} ${repo.toString()}`);
      return (answers.get(login) ?? (() => Promise.resolve(repo)))();
    },
    remembered: (repo: RepoRef) => Promise.resolve({ repo: kept.get(repo.key) }),
    rememberAccountForRepo: async (repo: RepoRef, login: string | undefined) => {
      remembered.push(`${repo.toString()} ${login}`);
      await remember();
      if (login === undefined) kept.delete(repo.key);
      else kept.set(repo.key, login);
    },
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const subject = (id: string) => {
    const login = acts.get(id);
    const tab = list.list().tabs.find((each) => each.id === id);
    if (tab === undefined || tab.kind === 'settings' || tab.kind === 'recent') return undefined;
    return {
      login: tab.kind === 'pull' ? login : tab.login,
      repo: new RepoRef(tab.owner, tab.repo),
    };
  };
  sends.follow((repo) =>
    list
      .list()
      .tabs.filter((tab) => subject(tab.id)?.repo.equals(repo))
      .flatMap((tab) => subject(tab.id)?.login ?? []),
  );
  const told: string[] = [];
  const said: TabAccounts[] = [];
  let now = 1_000_000;
  const tabs = new TabSends({ sends, subject });
  const switcher = new Switcher({
    github,
    tabs: {
      subject,
      names: (id, also) => list.names(id, also),
      waiting: (repos) => tabs.waiting(repos),
      actAs(poller, names) {
        list.actAs(poller.login, names);
        for (const { id } of list.list().tabs) {
          const repo = subject(id)?.repo;
          if (!acts.has(id) || !repo || !names.some((name) => name.equals(repo))) continue;
          acts.set(id, poller.login);
          told.push(`${id} ${poller.login}`);
        }
      },
    },
    publish: (value) => said.push(value),
    log: () => {},
    now: () => now,
  });
  return {
    list,
    sends,
    tabs,
    acts,
    answers,
    asked,
    remembered,
    kept,
    told,
    said,
    switcher,
    signedOut,
    other,
    refuse: (login: string, detail: GithubErrorDetail) =>
      answers.set(login, () => Promise.reject(new GithubError(detail))),
    full,
    onRemember: (run: () => Promise<void>) => (remember = run),
    changed: () => {
      for (const listener of listeners) listener();
    },
    offline: (is: boolean) => (reach = is ? { cause: { kind: 'offline' } } : undefined),
    later: (ms: number) => (now += ms),
  };
}

/** Lets everything waiting run. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

const standings = (view: TabAccounts | undefined) =>
  Object.fromEntries((view?.accounts ?? []).map(({ login, standing }) => [login, standing.kind]));

describe('switching a repository’s account', () => {
  it('remembers it for the repository, then has each of its open tabs act as it, and no other', async () => {
    const t = switching();
    const queue = t.list.open({
      kind: 'queue',
      owner: 'rozed-dev',
      repo: 'e2e',
      branch: 'main',
      login: 'rozed-bot',
    });
    expect(await t.switcher.switch('t3', 'Elle-KZN')).toEqual({
      kind: 'switched',
      login: 'elle-kzn',
    });
    expect(t.remembered).toEqual(['rozed-dev/e2e elle-kzn']);
    expect(t.told).toEqual(['t1 elle-kzn', 't2 elle-kzn', 't3 elle-kzn']);
    expect(['t1', 't2', 't3'].map((id) => t.list.kept(id).login)).toEqual([
      'elle-kzn',
      'elle-kzn',
      'elle-kzn',
    ]);
    expect(t.list.kept(t.other).login).toBe('rozed-bot');
    expect(t.list.list().tabs.find(({ id }) => id === queue)).toMatchObject({ login: 'elle-kzn' });
    // From its merge queues', back.
    expect(await t.switcher.switch(queue, 'rozed-bot')).toMatchObject({ kind: 'switched' });
    expect(t.acts.get('t1')).toBe('rozed-bot');
  });

  it('changes nothing for the account in use, or one Lo doesn’t have', async () => {
    const t = switching();
    expect(await t.switcher.switch('t1', 'ROZED-BOT')).toEqual({
      kind: 'switched',
      login: 'rozed-bot',
    });
    await expect(t.switcher.switch('t1', 'stranger')).rejects.toMatchObject({ code: 'missing' });
    await expect(t.switcher.switch('gone', 'elle-kzn')).rejects.toMatchObject({ code: 'missing' });
    expect([t.asked, t.remembered, t.told]).toEqual([[], [], []]);
  });

  it('is refused with why while GitHub can’t be asked, or says the account can’t see it', async () => {
    const t = switching();
    for (const [detail, cause, link] of [
      [OFFLINE, { kind: 'offline' }, null],
      [HIDDEN, { kind: 'hidden', login: 'elle-kzn' }, null],
      [SSO, { kind: 'sso', org: 'rozed-dev' }, { label: 'Authorize on GitHub', url: SSO.url }],
      [
        { kind: 'unauthorized', message: 'Bad credentials' },
        { kind: 'signedOut', login: 'elle-kzn' },
        null,
      ],
    ] as const) {
      t.refuse('elle-kzn', detail);
      expect(await t.switcher.switch('t1', 'elle-kzn')).toMatchObject({
        kind: 'refused',
        cause,
        link,
      });
    }
    expect([t.remembered, t.told]).toEqual([[], []]);
    expect(t.acts.get('t1')).toBe('rozed-bot');
  });

  it('is refused while something is on its way there, from before it or begun while GitHub is asked', async () => {
    const t = switching();
    const over = t.tabs.begin('t2', 'rozed-bot');
    expect(await t.switcher.switch('t1', 'elle-kzn')).toEqual({
      kind: 'sending',
      login: 'rozed-bot',
    });
    expect(t.asked).toEqual([]);
    over();
    // A review that waits says which it is, for as long as it does.
    const review = Promise.withResolvers<undefined>();
    let waits: number | undefined = 94;
    const sent = t.tabs.sending(
      't2',
      'rozed-bot',
      () => review.promise,
      () => waits,
    );
    const waiting = { kind: 'sending', login: 'rozed-bot', review: 94 };
    expect(await t.switcher.switch('t1', 'elle-kzn')).toEqual(waiting);
    waits = undefined;
    expect(await t.switcher.switch('t1', 'elle-kzn')).toEqual({
      kind: 'sending',
      login: 'rozed-bot',
    });
    waits = 94;
    review.resolve(undefined);
    await sent;
    expect(t.tabs.waiting([E2E])).toBeUndefined();

    // As GitHub answers.
    const answer = Promise.withResolvers<RepoRef>();
    t.answers.set('elle-kzn', () => answer.promise);
    const switched = t.switcher.switch('t1', 'elle-kzn');
    await settled();
    const begun = t.sends.began('rozed-bot', [E2E]);
    answer.resolve(E2E);
    expect(await switched).toEqual({ kind: 'sending', login: 'rozed-bot' });
    begun();
    expect([t.remembered, t.told]).toEqual([[], []]);

    // Elsewhere, what's on its way stops nothing.
    const elsewhere = t.tabs.begin(t.other, 'rozed-bot');
    expect(await t.switcher.switch('t1', 'elle-kzn')).toMatchObject({ kind: 'switched' });
    elsewhere();
  });

  it('lets nothing be sent there from the moment it’s decided until every tab acts as it', async () => {
    const t = switching();
    const writing = Promise.withResolvers<void>();
    t.onRemember(() => writing.promise);
    const switched = t.switcher.switch('t1', 'elle-kzn');
    await settled();
    expect(t.remembered).toHaveLength(1);
    // Neither from a tab nor straight from a poller, as either account.
    expect(() => t.tabs.begin('t2', 'rozed-bot')).toThrow(ACCOUNT_CHANGED);
    expect(() => t.sends.began('rozed-bot', [E2E])).toThrow(ACCOUNT_CHANGED);
    expect(() => t.sends.began('elle-kzn', [E2E])).toThrow(ACCOUNT_CHANGED);
    writing.resolve();
    expect(await switched).toMatchObject({ kind: 'switched' });
    // What the window had drawn as the account before is refused, and what it draws now goes.
    expect(() => t.tabs.begin('t2', 'rozed-bot')).toThrow(ACCOUNT_CHANGED);
    expect(() => t.sends.began('rozed-bot', [E2E])).toThrow(ACCOUNT_CHANGED);
    t.tabs.begin('t2', 'elle-kzn')();
    t.sends.began('elle-kzn', [E2E])();
  });

  it('changes nothing when it can’t be remembered, and sends go on as they were', async () => {
    const t = switching();
    t.onRemember(() => Promise.reject(new Error('disk full')));
    await expect(t.switcher.switch('t1', 'elle-kzn')).rejects.toThrow('disk full');
    expect(t.told).toEqual([]);
    t.tabs.begin('t1', 'rozed-bot')();
  });

  it.each([
    ['the account', 'rozed-bot'],
    ['no account', undefined],
  ])('changes nothing when its tabs can’t be written, with %s remembered again', async (_, was) => {
    const t = switching();
    if (was !== undefined) t.kept.set(E2E.key, was);
    t.full(true);
    const back = Promise.withResolvers<void>();
    t.onRemember(() => (t.remembered.length === 1 ? done() : back.promise));
    const switched = t.switcher.switch('t1', 'elle-kzn');
    const failed = switched.catch(String);
    await settled();
    // Nothing is sent there until it's all as it was.
    expect(t.remembered).toEqual(['rozed-dev/e2e elle-kzn', `rozed-dev/e2e ${was}`]);
    expect(() => t.tabs.begin('t1', 'rozed-bot')).toThrow(ACCOUNT_CHANGED);
    back.resolve();
    expect(await failed).toContain('disk full');
    expect(t.kept.get(E2E.key)).toBe(was);
    expect(t.told).toEqual([]);
    expect(t.list.kept('t1').login).toBe('rozed-bot');
    t.tabs.begin('t1', 'rozed-bot')();
    expect(() => t.tabs.begin('t1', 'elle-kzn')).toThrow(ACCOUNT_CHANGED);

    t.full(false);
    expect(await t.switcher.switch('t1', 'elle-kzn')).toMatchObject({ kind: 'switched' });
    expect(t.kept.get(E2E.key)).toBe('elle-kzn');
  });

  it('says why its tabs can’t be written, though what was remembered can’t be put back', async () => {
    const t = switching();
    t.full(true);
    t.onRemember(() =>
      t.remembered.length === 1 ? done() : Promise.reject(new Error('still full')),
    );
    await expect(t.switcher.switch('t1', 'elle-kzn')).rejects.toThrow('disk full');
    t.tabs.begin('t1', 'rozed-bot')();
  });

  it('ends as the last one asked for when two are asked for at once', async () => {
    const t = switching();
    const first = t.switcher.switch('t1', 'elle-kzn');
    const second = t.switcher.switch('t2', 'tess');
    expect([await first, await second].map(({ kind }) => kind)).toEqual(['switched', 'switched']);
    expect(new Set([...t.acts].filter(([id]) => id !== t.other).map(([, login]) => login))).toEqual(
      new Set(['tess']),
    );
    expect(t.remembered.at(-1)).toBe('rozed-dev/e2e tess');
  });

  it('reaches a tab whose repository GitHub names otherwise, as after a rename', async () => {
    const t = switching();
    const renamed = new RepoRef('rozed-dev', 'end-to-end');
    const under = t.list.open({ ...pull(9), repo: 'end-to-end' }, { login: 'rozed-bot' });
    t.acts.set(under, 'rozed-bot');
    t.answers.set('elle-kzn', () => Promise.resolve(renamed));
    await t.switcher.switch('t1', 'elle-kzn');
    expect(t.acts.get(under)).toBe('elle-kzn');
    expect(t.remembered).toEqual(['rozed-dev/end-to-end elle-kzn']);
  });

  it('isn’t made for a tab closed while GitHub is asked', async () => {
    const t = switching();
    const answer = Promise.withResolvers<RepoRef>();
    t.answers.set('elle-kzn', () => answer.promise);
    const switched = t.switcher.switch('t1', 'elle-kzn');
    await settled();
    t.list.close('t1');
    answer.resolve(E2E);
    await expect(switched).rejects.toMatchObject({ code: 'missing' });
    expect(t.remembered).toEqual([]);
  });
});

describe('the accounts a tab may act as', () => {
  it('are every account in order, checked as they’re asked for and said as GitHub answers', async () => {
    const t = switching();
    const answering = Promise.withResolvers<void>();
    for (const login of ['rozed-bot', 'elle-kzn', 'tess']) {
      t.answers.set(login, async () => {
        await answering.promise;
        if (login === 'tess') throw new GithubError(HIDDEN);
        return E2E;
      });
    }
    const first = await t.switcher.accounts('t1');
    expect(first).toMatchObject({ id: 't1', owner: 'rozed-dev', repo: 'e2e', using: 'rozed-bot' });
    expect(standings(first)).toEqual({
      'rozed-bot': 'checking',
      'elle-kzn': 'checking',
      tess: 'checking',
    });
    answering.resolve();
    await settled();
    expect(standings(t.said.at(-1))).toEqual({
      'rozed-bot': 'can',
      'elle-kzn': 'can',
      tess: 'cant',
    });
    expect(t.said.at(-1)?.order).toBeGreaterThan(first?.order ?? Infinity);
    expect(t.said.at(-1)?.accounts[2]?.standing).toEqual({
      kind: 'cant',
      cause: { kind: 'hidden', login: 'tess' },
      link: null,
    });

    // Asked again within a minute, GitHub isn't.
    t.asked.length = 0;
    expect(standings(await t.switcher.accounts('t2'))).toEqual({
      'rozed-bot': 'can',
      'elle-kzn': 'can',
      tess: 'cant',
    });
    expect(t.asked).toEqual([]);
    // After it, GitHub is, with what it last said meanwhile.
    t.later(CHECKED_FOR);
    const again = Promise.withResolvers<RepoRef>();
    t.answers.set('tess', () => again.promise);
    expect(standings(await t.switcher.accounts('t1')).tess).toBe('cant');
    expect(t.asked).toHaveLength(3);
    again.resolve(E2E);
    await settled();
    expect(standings(t.said.at(-1)).tess).toBe('can');
  });

  it('asks again at once about one that may have been put right, as single sign-on', async () => {
    const t = switching();
    t.refuse('elle-kzn', SSO);
    await t.switcher.accounts('t1');
    await settled();
    const known = await t.switcher.accounts('t1');
    await settled();
    expect(known?.accounts[1]?.standing).toMatchObject({
      kind: 'cant',
      link: { label: 'Authorize on GitHub' },
    });
    t.asked.length = 0;
    t.answers.delete('elle-kzn');
    await t.switcher.accounts('t1');
    await settled();
    expect(t.asked).toEqual(['elle-kzn rozed-dev/e2e']);
    expect(standings(await t.switcher.accounts('t1'))['elle-kzn']).toBe('can');
  });

  it('says which is signed out, offline, or waits on what’s on its way, but the one in use stays', async () => {
    const t = switching();
    await t.switcher.accounts('t1');
    await settled();
    const over = t.tabs.begin('t1', 'rozed-bot');
    await settled();
    expect(t.said.at(-1)?.accounts.map(({ standing }) => standing)).toEqual([
      { kind: 'can' },
      { kind: 'sending', login: 'rozed-bot' },
      { kind: 'sending', login: 'rozed-bot' },
    ]);
    over();
    t.signedOut.add('tess');
    t.changed();
    await settled();
    expect(standings(t.said.at(-1))).toEqual({
      'rozed-bot': 'can',
      'elle-kzn': 'can',
      tess: 'cant',
    });
    t.offline(true);
    t.changed();
    await settled();
    expect(t.said.at(-1)?.accounts.map(({ standing }) => standing)).toEqual([
      { kind: 'can' },
      { kind: 'cant', cause: { kind: 'offline' }, link: null },
      { kind: 'cant', cause: { kind: 'signedOut', login: 'tess' }, link: null },
    ]);
  });

  it('are none of a tab that acts as nobody anywhere, such as Settings', async () => {
    const t = switching();
    const settings = t.list.open({ kind: 'settings' });
    expect(await t.switcher.accounts(settings)).toBeUndefined();
    expect(await t.switcher.accounts('gone')).toBeUndefined();
  });
});
