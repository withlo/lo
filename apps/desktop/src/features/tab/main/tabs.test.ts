import { RepoRef } from '@lo/github';
import { describe, expect, it } from 'vitest';

import { openDatabase, type Database } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { PLACE_LIMIT, type Tab, type Tabs } from '../contract.ts';
import { createTabs, RECENT, type TabList } from './tabs.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/tab/'), sql]),
);

/** A database with the tab feature's tables. */
function database(): Database {
  const opened = openDatabase(':memory:');
  migrate(opened, migrations);
  return opened;
}

/** The tabs on `database`, with ids `t1`, `t2`… and what they said each time they changed. */
function tabsOn(on: Database) {
  const heard: Tabs[] = [];
  let made = 0;
  const tabs = createTabs({
    database: on,
    changed: (value) => heard.push(value),
    newId: () => `t${++made}`,
    log: () => {},
  });
  return { tabs, heard };
}

const fd = { kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212 } as const;
const bat = { kind: 'pull', owner: 'sharkdp', repo: 'bat', number: 7 } as const;
const lo = { kind: 'pull', owner: 'withlo', repo: 'lo', number: 1 } as const;

/**
 * A tab as a short name: `fd#2212`, `settings`, `recent`, `fd queue main as tess` or `fd glossary
 * as tess`.
 */
function nameOf(tab: Tab): string {
  if (tab.kind === 'pull') return `${tab.repo}#${tab.number}`;
  if (tab.kind === 'queue') return `${tab.repo} queue ${tab.branch} as ${tab.login}`;
  if (tab.kind === 'glossary') return `${tab.repo} glossary as ${tab.login}`;
  return tab.kind;
}

/** fd's merge queues for `branch`, as `login` reads them. */
function queue(branch: string, login = 'tess') {
  return { kind: 'queue', owner: 'sharkdp', repo: 'fd', branch, login } as const;
}

/** fd's glossary, as `login` reads it. */
function glossary(login = 'tess') {
  return { kind: 'glossary', owner: 'sharkdp', repo: 'fd', login } as const;
}

/** Each tab's short name, the one on screen starred. */
function names({ tabs, active }: Tabs): string[] {
  return tabs.map((tab) => (tab.id === active ? `*${nameOf(tab)}` : nameOf(tab)));
}

/** A list with `fd`, `bat` and `lo` open, in that order, and `lo` on screen. */
function three(on = database()): { tabs: TabList; heard: Tabs[] } {
  const made = tabsOn(on);
  for (const opening of [fd, bat, lo]) made.tabs.open(opening);
  made.heard.length = 0;
  return made;
}

describe('the tabs', () => {
  it('are Recent pull requests alone while nothing is open', () => {
    const { tabs } = tabsOn(database());
    expect(tabs.list()).toEqual({ tabs: [RECENT], active: 'recent' });
  });

  it('open a pull request at the end of the strip and show it, in Recent’s place', () => {
    const { tabs, heard } = tabsOn(database());
    expect(tabs.open(fd)).toBe('t1');
    expect(tabs.list()).toEqual({
      tabs: [{ id: 't1', kind: 'pull', owner: 'sharkdp', repo: 'fd', number: 2212 }],
      active: 't1',
    });
    expect(tabs.open(bat)).toBe('t2');
    expect(names(tabs.list())).toEqual(['fd#2212', '*bat#7']);
    // Each change was heard once, as it was written.
    expect(heard.map(names)).toEqual([['*fd#2212'], ['fd#2212', '*bat#7']]);
  });

  it('show the tab a pull request is open in, by any case of its name, rather than open another', () => {
    const { tabs, heard } = tabsOn(database());
    tabs.open(fd);
    tabs.open(bat);
    expect(tabs.open({ ...fd, owner: 'SharkDP', repo: 'FD' })).toBe('t1');
    expect(names(tabs.list())).toEqual(['*fd#2212', 'bat#7']);
    // Asked for the tab on screen, nothing changes, and nothing is said.
    heard.length = 0;
    expect(tabs.open(fd)).toBe('t1');
    expect(heard).toEqual([]);
  });

  it('open Settings once', () => {
    const { tabs } = tabsOn(database());
    expect(tabs.open({ kind: 'settings' })).toBe('t1');
    tabs.open(fd);
    expect(tabs.open({ kind: 'settings' })).toBe('t1');
    expect(names(tabs.list())).toEqual(['*settings', 'fd#2212']);
  });
});

describe('closing a tab', () => {
  it('goes back through the tabs still open, the one shown last first', () => {
    const { tabs } = three();
    tabs.select({ position: 1 });
    tabs.open({ kind: 'settings' });
    tabs.close();
    expect(names(tabs.list())).toEqual(['*fd#2212', 'bat#7', 'lo#1']);
    // One closed meanwhile is passed over.
    tabs.close('t3');
    tabs.close();
    expect(names(tabs.list())).toEqual(['*bat#7']);
  });

  it('shows the one after it, or before it at the end, with none shown since Lo started', () => {
    const file = database();
    const before = three(file).tabs;
    before.select({ position: 2 });
    const { tabs } = tabsOn(file);
    tabs.close();
    expect(names(tabs.list())).toEqual(['fd#2212', '*lo#1']);
    const again = tabsOn(file).tabs;
    again.close();
    expect(names(again.list())).toEqual(['*fd#2212']);
  });

  it('keeps the tab on screen when another closes', () => {
    const { tabs } = three();
    tabs.close('t1');
    expect(names(tabs.list())).toEqual(['bat#7', '*lo#1']);
  });

  it('brings Recent back once nothing is open, and leaves it there', () => {
    const { tabs, heard } = tabsOn(database());
    tabs.open(fd);
    tabs.close();
    expect(tabs.list()).toEqual({ tabs: [RECENT], active: 'recent', closed: true });
    heard.length = 0;
    tabs.close();
    tabs.close('recent');
    expect(tabs.list()).toEqual({ tabs: [RECENT], active: 'recent', closed: true });
    expect(heard).toEqual([]);
  });

  it('of a tab that isn’t open changes nothing', () => {
    const { tabs, heard } = three();
    tabs.close('gone');
    expect(heard).toEqual([]);
  });

  it('closes several in one change, to be reopened one by one, each where it was', () => {
    const { tabs, heard } = three();
    tabs.open({ kind: 'settings' });
    tabs.select({ id: 't2' });
    heard.length = 0;
    // One that isn't open is passed over.
    tabs.close('t4', 'gone', 't1', 't2');
    expect(heard.map(names)).toEqual([['*lo#1']]);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['*bat#7', 'lo#1']);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['*fd#2212', 'bat#7', 'lo#1']);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['fd#2212', 'bat#7', 'lo#1', '*settings']);
  });

  it('closes several and shows the one shown last of those left, or Recent with none', () => {
    const { tabs, heard } = three();
    tabs.open({ kind: 'settings' });
    tabs.select({ id: 't2' });
    tabs.select({ id: 't4' });
    heard.length = 0;
    tabs.close('t4', 't2');
    expect(heard.map(names)).toEqual([['fd#2212', '*lo#1']]);
    tabs.close('t1', 't3');
    expect(tabs.list()).toEqual({ tabs: [RECENT], active: 'recent', closed: true });
  });
});

describe('reopening a closed tab', () => {
  it('brings the last one closed back at its place, and then the one before it', () => {
    const { tabs, heard } = three();
    tabs.describe('t2', { title: 'Theme the pager', state: 'draft' });
    tabs.close('t2');
    tabs.close('t1');
    expect(tabs.list().closed).toBe(true);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['*fd#2212', 'lo#1']);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['fd#2212', '*bat#7', 'lo#1']);
    // With what GitHub said of it, by an id of its own, and nothing left to reopen.
    expect(tabs.list().tabs[1]).toEqual({
      ...bat,
      id: 't5',
      title: 'Theme the pager',
      state: 'draft',
    });
    expect(tabs.list().closed).toBeUndefined();
    heard.length = 0;
    tabs.reopen();
    expect(heard).toEqual([]);
  });

  it('passes over one that’s open again, by any name', () => {
    const { tabs } = three();
    tabs.remember('t1', { repository: 'sharkdp/fd-find' });
    tabs.close('t2');
    tabs.close('t1');
    tabs.open({ ...fd, repo: 'fd-find' });
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['lo#1', '*bat#7', 'fd-find#2212']);
    expect(tabs.list().closed).toBeUndefined();
  });

  it('is at the layer it showed, without its stack or a run, which are found again', () => {
    const { tabs } = three();
    tabs.setLayers('t1', { layers: [2212, 2213], root: 'main' });
    tabs.layer('t1', 2213);
    tabs.openRun('t1:2213', { layers: [2212, 2213], start: 'a'.repeat(40) });
    tabs.close('t1');
    tabs.reopen();
    expect(tabs.list().tabs[0]).toEqual({ ...fd, id: 't4', layer: 2213, layers: [2213] });
  });

  it('comes back in the tab whose stack has its layer, at that layer, and no other', () => {
    const { tabs, heard } = three();
    tabs.layer('t1', 2213);
    tabs.close('t1');
    tabs.open({ ...fd, number: 2214 });
    tabs.setLayers('t4', { layers: [2212, 2213, 2214], root: 'main' });
    tabs.close('t2');
    tabs.reopen();
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['bat#7', 'lo#1', '*fd#2214']);
    expect(tabs.list().tabs[2]).toMatchObject({ id: 't4', layer: 2213 });
    expect(tabs.list().closed).toBeUndefined();
    heard.length = 0;
    tabs.reopen();
    expect(heard).toEqual([]);
  });

  it('passes over one whose layer is on screen, for the one closed before it', () => {
    const { tabs } = three();
    tabs.close('t2');
    tabs.close('t1');
    tabs.open({ ...fd, number: 2214 });
    tabs.setLayers('t4', { layers: [2212, 2214], root: 'main' });
    tabs.layer('t4', 2212);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['lo#1', '*bat#7', 'fd#2214']);
    expect(tabs.list().closed).toBeUndefined();
  });

  it('leaves out every tab a removed account had', () => {
    const { tabs, heard } = tabsOn(database());
    tabs.open(bat, { login: 'Ada' });
    tabs.open(queue('main', 'ada'));
    tabs.open(queue('main', 'tess'));
    tabs.close('t1');
    tabs.close('t2');
    tabs.close('t3');
    tabs.forgetAccount('ada');
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['*fd queue main as tess']);
    expect(tabs.list().closed).toBeUndefined();
    // With none left to reopen, the strip hears so.
    tabs.close();
    heard.length = 0;
    tabs.forgetAccount('elle');
    expect(heard).toEqual([]);
    tabs.forgetAccount('Tess');
    expect(heard.map(({ closed }) => closed)).toEqual([undefined]);
  });

  it('acts as the account its repository’s open tabs act as by then', () => {
    const { tabs } = tabsOn(database());
    tabs.open(fd, { login: 'ada' });
    tabs.open({ ...fd, number: 1 }, { login: 'ada' });
    tabs.open(queue('main', 'ada'));
    tabs.close('t1');
    tabs.close('t3');
    tabs.actAs('tess', [new RepoRef('sharkdp', 'fd')]);
    tabs.reopen();
    expect(names(tabs.list())).toEqual(['fd#1', '*fd queue main as tess']);
    tabs.reopen();
    expect(tabs.kept(tabs.list().active).login).toBe('tess');
  });

  it('keeps the last 25', () => {
    const { tabs } = tabsOn(database());
    for (let number = 1; number <= 27; number++) {
      tabs.open({ ...fd, number });
      tabs.close();
    }
    for (let count = 0; count < 30; count++) tabs.reopen();
    expect(tabs.list().tabs).toHaveLength(25);
  });
});

describe('showing a tab', () => {
  it('by its id, its place from 1, or the last', () => {
    const { tabs } = three();
    tabs.select({ id: 't2' });
    expect(names(tabs.list())).toEqual(['fd#2212', '*bat#7', 'lo#1']);
    tabs.select({ position: 1 });
    expect(names(tabs.list())).toEqual(['*fd#2212', 'bat#7', 'lo#1']);
    tabs.select({ last: true });
    expect(names(tabs.list())).toEqual(['fd#2212', 'bat#7', '*lo#1']);
  });

  it('steps to the next and previous, round the ends', () => {
    const { tabs } = three();
    tabs.select({ step: 1 });
    expect(tabs.list().active).toBe('t1');
    tabs.select({ step: -1 });
    expect(tabs.list().active).toBe('t3');
    tabs.select({ step: -1 });
    expect(tabs.list().active).toBe('t2');
  });

  it('steps round the ends of the tabs the strip shows, while others are folded', () => {
    const { tabs } = three();
    const strip = ['t1', 't2'];
    tabs.select({ position: 2 });
    tabs.select({ step: 1, strip });
    expect(tabs.list().active).toBe('t1');
    tabs.select({ step: -1, strip });
    expect(tabs.list().active).toBe('t2');
    // From a tab folded away, to the first or the last shown.
    tabs.select({ last: true });
    tabs.select({ step: 1, strip });
    expect(tabs.list().active).toBe('t1');
    tabs.select({ last: true });
    tabs.select({ step: -1, strip });
    expect(tabs.list().active).toBe('t2');
  });

  it('of no tab, or the one on screen, changes nothing', () => {
    const { tabs, heard } = three();
    tabs.select({ position: 4 });
    tabs.select({ id: 'gone' });
    tabs.select({ id: 't3' });
    tabs.select({ last: true });
    expect(heard).toEqual([]);
    // Recent alone stays on screen whatever's asked.
    const alone = tabsOn(database());
    alone.tabs.select({ step: 1 });
    alone.tabs.select({ position: 1 });
    expect(alone.tabs.list().active).toBe('recent');
    expect(alone.heard).toEqual([]);
  });
});

describe('moving a tab', () => {
  it('puts it at its new place, or at the end past it', () => {
    const { tabs } = three();
    tabs.move('t3', 0);
    expect(names(tabs.list())).toEqual(['*lo#1', 'fd#2212', 'bat#7']);
    tabs.move('t3', 99);
    expect(names(tabs.list())).toEqual(['fd#2212', 'bat#7', '*lo#1']);
    tabs.move('t1', 1);
    expect(names(tabs.list())).toEqual(['bat#7', 'fd#2212', '*lo#1']);
  });

  it('changes nothing for a tab that isn’t open, or one already there', () => {
    const { tabs, heard } = three();
    expect(tabs.move('gone', 0)).toBeUndefined();
    expect(tabs.move('t2', 1)).toEqual({ id: 't2', place: 1 });
    expect(heard).toEqual([]);
  });

  it('says where the tab is now', () => {
    const { tabs } = three();
    expect(tabs.move('t1', 99)).toEqual({ id: 't1', place: 2 });
    expect(tabs.move('t1', 0)).toEqual({ id: 't1', place: 0 });
  });

  it('goes among the tabs the strip shows, where one from further along keeps its own place', () => {
    const { tabs } = tabsOn(database());
    for (const number of [1, 2, 3, 4, 5, 6]) tabs.open({ ...fd, number });
    // With room for three, the strip shows the sixth in its last place.
    expect(tabs.move('t2', 0, ['t1', 't2', 't6'])).toEqual({ id: 't2', place: 0 });
    expect(names(tabs.list())).toEqual(['fd#2', 'fd#1', 'fd#3', 'fd#4', 'fd#5', '*fd#6']);
    // Dragged past it, the order is what the strip shows.
    expect(tabs.move('t2', 2, ['t2', 't1', 't6'])).toEqual({ id: 't2', place: 2 });
    expect(names(tabs.list())).toEqual(['fd#1', '*fd#6', 'fd#2', 'fd#3', 'fd#4', 'fd#5']);
    // And so it is once it's the one dragged.
    expect(tabs.move('t5', 1, ['t1', 't6', 't5'])).toEqual({ id: 't5', place: 1 });
    expect(names(tabs.list())).toEqual(['fd#1', 'fd#5', '*fd#6', 'fd#2', 'fd#3', 'fd#4']);
  });

  it('steps the tab on screen, or another, one place along, but not round the ends', () => {
    const { tabs, heard } = three();
    expect(tabs.step(undefined, -1)).toEqual({ id: 't3', place: 1 });
    expect(names(tabs.list())).toEqual(['fd#2212', '*lo#1', 'bat#7']);
    // As main has it, so two quick steps take it two places.
    expect(tabs.step(undefined, -1)).toEqual({ id: 't3', place: 0 });
    expect(names(tabs.list())).toEqual(['*lo#1', 'fd#2212', 'bat#7']);
    expect(heard).toHaveLength(2);
    // At the start of the strip, it stays.
    expect(tabs.step(undefined, -1)).toEqual({ id: 't3', place: 0 });
    expect(heard).toHaveLength(2);
    expect(tabs.step('t1', 1)).toEqual({ id: 't1', place: 2 });
    expect(names(tabs.list())).toEqual(['*lo#1', 'bat#7', 'fd#2212']);
    expect(tabs.step('t1', 1)).toEqual({ id: 't1', place: 2 });
    expect(heard).toHaveLength(3);
    // The one on screen stays on screen.
    expect(tabs.list().active).toBe('t3');
  });

  it('steps no further than the tabs the strip shows', () => {
    const { tabs, heard } = three();
    expect(tabs.step('t1', 1, ['t1', 't2'])).toEqual({ id: 't1', place: 1 });
    expect(names(tabs.list())).toEqual(['bat#7', 'fd#2212', '*lo#1']);
    expect(tabs.step('t1', 1, ['t2', 't1'])).toEqual({ id: 't1', place: 1 });
    expect(heard).toHaveLength(1);
    // One from further along that it shows last keeps its place, until it steps back among them.
    expect(tabs.step('t3', 1, ['t2', 't3'])).toEqual({ id: 't3', place: 2 });
    expect(heard).toHaveLength(1);
    expect(tabs.step('t3', -1, ['t2', 't3'])).toEqual({ id: 't3', place: 0 });
    expect(names(tabs.list())).toEqual(['*lo#1', 'bat#7', 'fd#2212']);
  });

  it('steps nothing while only Recent is open, or for a tab that isn’t', () => {
    const alone = tabsOn(database());
    expect(alone.tabs.step(undefined, 1)).toBeUndefined();
    expect(alone.tabs.step('recent', -1)).toBeUndefined();
    const { tabs, heard } = three();
    expect(tabs.step('gone', 1)).toBeUndefined();
    expect(heard).toEqual([]);
  });
});

describe('what GitHub says of a pull request', () => {
  it('shows in its tab, and changes nothing when it’s the same', () => {
    const { tabs, heard } = three();
    tabs.describe('t1', { title: 'Honor explicit use-jemalloc requests', state: 'open' });
    expect(tabs.list().tabs[0]).toEqual({
      id: 't1',
      kind: 'pull',
      owner: 'sharkdp',
      repo: 'fd',
      number: 2212,
      title: 'Honor explicit use-jemalloc requests',
      state: 'open',
    });
    tabs.describe('t1', { title: 'Honor explicit use-jemalloc requests', state: 'open' });
    tabs.describe('gone', { title: 'x', state: 'open' });
    expect(heard).toHaveLength(1);
  });
});

describe('what a list said of a pull request opened from it', () => {
  const as = { login: 'rozed-bot' };
  const listed = { title: 'Honor jemalloc requests', state: 'open' } as const;

  it('shows in its tab from the first, until GitHub says otherwise, and not what Lo saved before', () => {
    const { tabs, heard } = tabsOn(database());
    tabs.open(fd, as, listed);
    expect(heard.map(({ tabs: [first] }) => first)).toEqual([{ ...fd, id: 't1', ...listed }]);
    tabs.describe('t1', { title: 'Honor jemalloc', state: 'draft', saved: true });
    // The same from GitHub draws nothing again.
    tabs.describe('t1', listed);
    expect(heard).toHaveLength(1);
    const now = { title: 'Honor explicit jemalloc requests', state: 'merged' } as const;
    tabs.describe('t1', now);
    expect(tabs.list().tabs[0]).toMatchObject(now);
    // Opened again from a list that's behind, it stays as GitHub said.
    tabs.open(bat);
    tabs.open(fd, as, listed);
    expect(tabs.list().tabs[0]).toMatchObject(now);
  });

  it('shows for a layer of a stack as its tab first shows it, and not in place of what GitHub said', () => {
    const { tabs } = tabsOn(database());
    const below = { ...fd, number: 2211 };
    tabs.open(fd);
    tabs.setLayers('t1', { layers: [2211, 2212], root: 'main' });
    expect(tabs.open(below, as, listed)).toBe('t1:2211');
    expect(tabs.list().tabs[0]).toMatchObject({ layer: 2211, ...listed });
    tabs.describe('t1:2211', { title: 'Honor jemalloc', state: 'draft', saved: true });
    expect(tabs.list().tabs[0]).toMatchObject(listed);
    const now = { title: 'Honor explicit jemalloc requests', state: 'merged' } as const;
    tabs.describe('t1:2211', now);
    tabs.open(fd);
    tabs.open(below, as, listed);
    expect(tabs.list().tabs[0]).toMatchObject({ layer: 2211, ...now });
  });

  it('shows as the stack’s keys come to a layer never shown, and not once anything’s been said of it', () => {
    const { tabs } = tabsOn(database());
    tabs.open(fd, as, listed);
    const above = { title: 'Honor jemalloc in tests', state: 'draft' } as const;
    expect(tabs.layer('t1', 2213, above)).toBe('t1:2213');
    expect(tabs.list().tabs[0]).toMatchObject({ layer: 2213, ...above });
    // Back at the first, and up again: each has what it had.
    tabs.layer('t1:2213', 2212, above);
    expect(tabs.list().tabs[0]).toMatchObject(listed);
    const now = { title: 'Honor jemalloc in tests', state: 'open' } as const;
    tabs.describe('t1:2213', now);
    tabs.layer('t1', 2213, above);
    expect(tabs.list().tabs[0]).toMatchObject({ layer: 2213, ...now });
    // With nothing known of it, its title comes from GitHub.
    tabs.layer('t1', 2214);
    expect(tabs.list().tabs[0]).not.toHaveProperty('title');
  });

  it('gives way to GitHub’s answer though that’s what Lo had saved', () => {
    const { tabs } = tabsOn(database());
    tabs.open(fd, as, listed);
    const merged = { title: 'Honor jemalloc requests', state: 'merged' } as const;
    tabs.describe('t1', { ...merged, saved: true });
    expect(tabs.list().tabs[0]).toMatchObject(listed);
    tabs.describe('t1', merged);
    expect(tabs.list().tabs[0]).toMatchObject(merged);
  });

  it('is nothing for one opened by a link alone, which shows what Lo saved, then what GitHub says', () => {
    const { tabs } = tabsOn(database());
    tabs.open(fd, as);
    expect(tabs.list().tabs).toEqual([{ ...fd, id: 't1' }]);
    tabs.describe('t1', { ...listed, saved: true });
    expect(tabs.list().tabs).toEqual([{ ...fd, id: 't1', ...listed }]);
    tabs.describe('t1', { ...listed, state: 'closed' });
    expect(tabs.list().tabs[0]).toMatchObject({ state: 'closed' });
  });
});

describe('what a pull request’s tab keeps for main', () => {
  it('is its account and its repository’s name, kept quietly, and never sent to the window', () => {
    const on = database();
    const { tabs, heard } = tabsOn(on);
    tabs.open(fd);
    heard.length = 0;
    expect(tabs.kept('t1')).toEqual({ login: undefined, repository: undefined });

    tabs.remember('t1', { login: 'rozed-bot', repository: 'sharkdp/fd' });

    expect(tabs.kept('t1')).toEqual({ login: 'rozed-bot', repository: 'sharkdp/fd' });
    expect(heard).toEqual([]);
    expect(JSON.stringify(tabs.list())).not.toContain('rozed-bot');
    // It comes back with the tab, and goes with `null`.
    const after = tabsOn(on).tabs;
    expect(after.kept('t1')).toEqual({ login: 'rozed-bot', repository: 'sharkdp/fd' });
    expect(JSON.stringify(after.list())).not.toContain('rozed-bot');
    after.remember('t1', { login: null });
    expect(tabsOn(on).tabs.kept('t1')).toEqual({ login: undefined, repository: 'sharkdp/fd' });
    // A tab that isn't a pull request's keeps nothing.
    const settings = tabsOn(database()).tabs;
    settings.open({ kind: 'settings' });
    settings.remember('t1', { login: 'rozed-bot' });
    expect(settings.kept('t1')).toEqual({});
  });

  it('is the account a pull request’s tab opened as, when it was given, and only for a new tab', () => {
    const on = database();
    const { tabs, heard } = tabsOn(on);
    expect(tabs.open(fd, { login: 'rozed-bot' })).toBe('t1');
    expect(tabs.kept('t1')).toEqual({ login: 'rozed-bot', repository: undefined });
    expect(JSON.stringify(heard)).not.toContain('rozed-bot');
    expect(tabsOn(on).tabs.kept('t1')).toEqual({ login: 'rozed-bot', repository: undefined });
    // A tab already open keeps the account it has.
    expect(tabs.open(fd, { login: 'someone-else' })).toBe('t1');
    expect(tabs.kept('t1')).toEqual({ login: 'rozed-bot', repository: undefined });
    tabs.open(bat);
    expect(tabs.kept('t2')).toEqual({ login: undefined, repository: undefined });
  });

  it('finds the tab by its repository’s name now, after a rename, as well as by its link', () => {
    const { tabs } = tabsOn(database());
    const id = tabs.open({ kind: 'pull', owner: 'sharkdp', repo: 'fd-old', number: 2212 });
    tabs.remember(id, { repository: 'sharkdp/fd' });
    expect(tabs.open(fd)).toBe(id);
    expect(tabs.open({ ...fd, owner: 'SharkDP', repo: 'FD' })).toBe(id);
    expect(tabs.open({ ...fd, repo: 'fd-old' })).toBe(id);
    expect(tabs.list().tabs).toHaveLength(1);
  });

  it('is read back as carefully as any outside value', () => {
    const on = database();
    on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, active, login, repository) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
    ).run('fd', 0, 'pull', 'sharkdp', 'fd', 2212, 'not a login!', '../../etc');
    const tabs = createTabs({ database: on, changed: () => {}, log: () => {} });
    expect(tabs.kept('fd')).toEqual({ login: undefined, repository: undefined });
    expect(names(tabs.list())).toEqual(['*fd#2212']);
  });
});

describe('restoring the tabs', () => {
  it('brings back every tab in its order, with what GitHub said, and the one on screen', () => {
    const on = database();
    const before = tabsOn(on).tabs;
    for (const opening of [fd, { kind: 'settings' } as const, bat, lo]) before.open(opening);
    before.move('t4', 1);
    before.step('t4', -1);
    before.describe('t1', { title: 'Honor explicit use-jemalloc requests', state: 'merged' });
    before.select({ position: 3 });
    before.close('t3');

    const after = tabsOn(on).tabs;
    // But for what was closed, which only the Lo it was closed in opens again.
    expect({ ...after.list(), closed: true }).toEqual(before.list());
    expect(names(after.list())).toEqual(['lo#1', 'fd#2212', '*settings']);
    // Opening again finds what came back.
    expect(after.open({ kind: 'settings' })).toBe('t2');
  });

  it('leaves out a row it can’t read, and shows the first tab when none was on screen', () => {
    const on = database();
    const insert = on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, active) VALUES (?, ?, ?, ?, ?, ?, 0)',
    );
    // A repository GitHub can't have, which names no folder Lo would make.
    insert.run('bad', 0, 'pull', 'sharkdp', '..', 1);
    insert.run('good', 1, 'pull', 'sharkdp', 'fd', 2212);
    const logged: string[] = [];
    const tabs = createTabs({ database: on, changed: () => {}, log: (line) => logged.push(line) });
    expect(names(tabs.list())).toEqual(['*fd#2212']);
    expect(logged).toEqual(["Lo left out a tab it couldn't read back (bad)."]);
  });

  it('keeps one tab for Settings and for each pull request, on screen if any of them was', () => {
    const on = database();
    const insert = on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    insert.run('s1', 0, 'settings', null, null, null, 0);
    insert.run('fd', 1, 'pull', 'sharkdp', 'fd', 2212, 0);
    insert.run('s2', 2, 'settings', null, null, null, 0);
    insert.run('FD', 3, 'pull', 'SharkDP', 'FD', 2212, 1);
    insert.run('bat', 4, 'pull', 'sharkdp', 'bat', 7, 0);
    const logged: string[] = [];
    const tabs = createTabs({ database: on, changed: () => {}, log: (line) => logged.push(line) });
    expect(tabs.list().tabs.map(({ id }) => id)).toEqual(['s1', 'fd', 'bat']);
    expect(tabs.list().active).toBe('fd');
    expect(logged).toEqual([
      'Lo left out a second tab for what s1 shows (s2).',
      'Lo left out a second tab for what fd shows (FD).',
    ]);
  });

  it('changes nothing when the change can’t be written', () => {
    const on = database();
    const { tabs, heard } = tabsOn(on);
    tabs.open(fd);
    heard.length = 0;
    on.exec('DROP TABLE tab_tabs');
    expect(() => tabs.open(bat)).toThrow('no such table: tab_tabs');
    expect(names(tabs.list())).toEqual(['*fd#2212']);
    expect(heard).toEqual([]);
  });
});

describe('a repository’s merge queues', () => {
  it('open in one tab for each repository and account, at the branch asked for', () => {
    const { tabs } = tabsOn(database());
    expect(tabs.open(queue('main'))).toBe('t1');
    tabs.open(fd);
    expect(tabs.open(queue('release/2.8'))).toBe('t1');
    expect(tabs.open({ ...queue('main', 'TESS'), owner: 'SharkDP' })).toBe('t1');
    expect(tabs.open(queue('main', 'ravi'))).toBe('t3');
    expect(names(tabs.list())).toEqual([
      'fd queue main as tess',
      'fd#2212',
      '*fd queue main as ravi',
    ]);
  });

  it('come back after a restart at the branch they showed, one tab for each', () => {
    const on = database();
    const before = tabsOn(on).tabs;
    before.open(queue('main'));
    before.open(fd);
    before.open(queue('release/2.8'));
    const after = tabsOn(on).tabs;
    expect(after.list()).toEqual(before.list());
    expect(names(after.list())).toEqual(['*fd queue release/2.8 as tess', 'fd#2212']);

    on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, active, login, branch) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    ).run('again', 5, 'queue', 'SHARKDP', 'fd', 'tess', 'main');
    const logged: string[] = [];
    const again = createTabs({ database: on, changed: () => {}, log: (line) => logged.push(line) });
    expect(names(again.list())).toEqual(['*fd queue release/2.8 as tess', 'fd#2212']);
    expect(logged).toEqual(['Lo left out a second tab for what t1 shows (again).']);
  });

  it('are read back as carefully as any outside value', () => {
    const on = database();
    const insert = on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, active, login, branch) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    );
    insert.run('branch', 0, 'queue', 'sharkdp', 'fd', 'tess', 'no..branch');
    insert.run('login', 1, 'queue', 'sharkdp', 'fd', 'not a login!', 'main');
    insert.run('repo', 2, 'queue', 'sharkdp', '..', 'tess', 'main');
    const logged: string[] = [];
    const tabs = createTabs({ database: on, changed: () => {}, log: (line) => logged.push(line) });
    expect(names(tabs.list())).toEqual(['*recent']);
    expect(logged).toHaveLength(3);
  });

  it('need their branch and account kept, and keep no pull request', () => {
    const on = database();
    const insert = (values: (string | number | null)[]) =>
      on
        .prepare(
          'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, login, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(...values);
    const refused = 'CHECK constraint failed';
    expect(() => insert(['a', 0, 'queue', 'sharkdp', 'fd', null, 'tess', null])).toThrow(refused);
    expect(() => insert(['b', 0, 'queue', 'sharkdp', 'fd', null, null, 'main'])).toThrow(refused);
    expect(() => insert(['c', 0, 'queue', 'sharkdp', 'fd', 1, 'tess', 'main'])).toThrow(refused);
    expect(() => insert(['d', 0, 'pull', 'sharkdp', 'fd', 1, null, 'main'])).toThrow(refused);
    expect(() => insert(['e', 0, 'settings', 'sharkdp', 'fd', null, null, null])).toThrow(refused);
  });
});

describe('a repository’s glossary', () => {
  it('opens in one tab for each repository and account, shown again when it’s open', () => {
    const { tabs } = tabsOn(database());
    expect(tabs.open(glossary())).toBe('t1');
    tabs.open(fd);
    expect(tabs.open({ ...glossary('TESS'), owner: 'SharkDP' })).toBe('t1');
    expect(tabs.list().active).toBe('t1');
    expect(tabs.open(glossary('ravi'))).toBe('t3');
    tabs.open(queue('main'));
    expect(names(tabs.list())).toEqual([
      'fd glossary as tess',
      'fd#2212',
      'fd glossary as ravi',
      '*fd queue main as tess',
    ]);
  });

  it('comes back after a restart, read back as carefully as any outside value', () => {
    const on = database();
    const before = tabsOn(on).tabs;
    before.open(fd);
    before.open(glossary());
    const after = tabsOn(on).tabs;
    expect(after.list()).toEqual(before.list());
    expect(names(after.list())).toEqual(['fd#2212', '*fd glossary as tess']);

    const insert = on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, active, login) VALUES (?, ?, ?, ?, ?, 0, ?)',
    );
    insert.run('login', 5, 'glossary', 'sharkdp', 'fd', 'not a login!');
    insert.run('repo', 6, 'glossary', 'sharkdp', '..', 'tess');
    const logged: string[] = [];
    const again = createTabs({ database: on, changed: () => {}, log: (line) => logged.push(line) });
    expect(names(again.list())).toEqual(['fd#2212', '*fd glossary as tess']);
    expect(logged).toHaveLength(2);
  });

  it('needs its account kept, and keeps no pull request or branch', () => {
    const on = database();
    const insert = (values: (string | number | null)[]) =>
      on
        .prepare(
          'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, login, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(...values);
    const refused = 'CHECK constraint failed';
    expect(() => insert(['a', 0, 'glossary', 'sharkdp', 'fd', null, null, null])).toThrow(refused);
    expect(() => insert(['b', 0, 'glossary', 'sharkdp', 'fd', 1, 'tess', null])).toThrow(refused);
    expect(() => insert(['c', 0, 'glossary', 'sharkdp', 'fd', null, 'tess', 'main'])).toThrow(
      refused,
    );
    expect(() => insert(['d', 0, 'glossary', null, null, null, 'tess', null])).toThrow(refused);
  });
});

describe('the migration that adds glossaries’ tabs', () => {
  it('keeps every tab kept before it as it was', () => {
    const before = Object.fromEntries(
      // Those before it, and none after.
      Object.entries(migrations).filter(([path]) => /\/00[1-5]-[^/]+\.sql$/.test(path)),
    );
    const on = openDatabase(':memory:');
    migrate(on, before);
    const insert = on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, title, state, active, login, repository, layer, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insert.run(
      'fd',
      0,
      'pull',
      'sharkdp',
      'fd',
      2212,
      'Honor jemalloc',
      'open',
      0,
      'tess',
      'sharkdp/fd',
      2213,
      null,
    );
    insert.run('s', 1, 'settings', null, null, null, null, null, 0, null, null, null, null);
    insert.run('q', 2, 'queue', 'sharkdp', 'fd', null, null, null, 1, 'tess', null, null, 'main');
    const rows = on.prepare('SELECT * FROM tab_tabs ORDER BY position').all();
    migrate(on, migrations);
    expect(on.prepare('SELECT * FROM tab_tabs ORDER BY position').all()).toEqual(rows);
  });
});

describe('the migration that adds merge queues’ tabs', () => {
  it('keeps every tab kept before it as it was', () => {
    const before = Object.fromEntries(
      // Those before it, and none after.
      Object.entries(migrations).filter(([path]) => /\/00[1-3]-[^/]+\.sql$/.test(path)),
    );
    const on = openDatabase(':memory:');
    migrate(on, before);
    const insert = on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, title, state, active, login, repository, layer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insert.run(
      'fd',
      0,
      'pull',
      'sharkdp',
      'fd',
      2212,
      'Honor jemalloc',
      'open',
      0,
      'tess',
      'sharkdp/fd',
      2213,
    );
    insert.run('s', 1, 'settings', null, null, null, null, null, 1, null, null, null);
    const rows = on.prepare('SELECT * FROM tab_tabs ORDER BY position').all();
    migrate(on, migrations);
    expect(on.prepare('SELECT * FROM tab_tabs ORDER BY position').all()).toEqual(
      rows.map((row) => ({ ...row, branch: null })),
    );
  });
});

/** Another pull request in fd's repository, as a layer of a stack would be. */
const layer = (number: number) => ({ ...fd, number });

describe('the layers of a stack in a pull request’s tab', () => {
  it('show in its tab, each in a view of its own made the first time, by the tab’s id or a view’s', () => {
    const { tabs, heard } = three();
    expect(tabs.layer('t1', 2213)).toBe('t1:2213');
    expect(tabs.list().active).toBe('t1');
    expect(tabs.list().tabs[0]).toEqual({ ...fd, id: 't1', layer: 2213, layers: [2212, 2213] });
    // The tab's own pull request is its own layer, and its view stays.
    expect(tabs.layer('t1:2213', 2212)).toBe('t1');
    expect(tabs.list().tabs[0]).toEqual({ ...fd, id: 't1', layers: [2212, 2213] });
    expect(heard).toHaveLength(2);
    // The layer on screen again changes nothing.
    expect(tabs.layer('t1', 2212)).toBe('t1');
    expect(heard).toHaveLength(2);
    // Nothing for a tab that isn't a pull request's, or isn't open.
    tabs.open({ kind: 'settings' });
    expect(tabs.layer('t4', 1)).toBeUndefined();
    expect(tabs.layer('gone', 1)).toBeUndefined();
  });

  it('a link to a layer finds its stack’s tab and shows it at that layer', () => {
    const { tabs, heard } = three();
    tabs.setLayers('t1', { layers: [2212, 2213, 2214], root: 'main' });
    expect(heard.at(-1)?.tabs[0]).toMatchObject({ stack: { layers: [2212, 2213, 2214] } });
    expect(tabs.open({ ...layer(2214), owner: 'SharkDP' })).toBe('t1:2214');
    expect(tabs.list().active).toBe('t1');
    expect(tabs.list().tabs[0]).toMatchObject({ layer: 2214 });
    // The pull request the tab opened on brings it back to its own layer.
    expect(tabs.open(fd)).toBe('t1');
    expect(tabs.list().tabs[0]).not.toHaveProperty('layer');
    // A pull request outside the stack opens a tab of its own.
    expect(tabs.open(layer(2215))).toBe('t4');
    // Two tabs that turn out to hold one stack stay two: a link to the pull request a tab opened
    // on shows that tab.
    tabs.setLayers('t4', { layers: [2212, 2215], root: 'main' });
    expect(tabs.open(fd)).toBe('t1');
    expect(tabs.open(layer(2215))).toBe('t4');
    // Once the stack is gone, only the layers the tab has a view of are found in it.
    tabs.setLayers('t1:2214', undefined);
    expect(tabs.open(layer(2213))).toBe('t5');
    expect(tabs.open(layer(2214))).toBe('t1:2214');
  });

  it('show the layer on screen’s title and state in the strip', () => {
    const { tabs } = three();
    tabs.describe('t1', { title: 'Honor explicit use-jemalloc requests', state: 'open' });
    tabs.layer('t1', 2213);
    // Not yet said for the layer, so the strip waits for it.
    expect(tabs.list().tabs[0]).not.toHaveProperty('title');
    tabs.describe('t1:2213', { title: 'Add --jemalloc', state: 'draft' });
    expect(tabs.list().tabs[0]).toMatchObject({ title: 'Add --jemalloc', state: 'draft' });
    // What's said of a layer off screen shows once it's back.
    tabs.describe('t1', { title: 'Honor jemalloc requests', state: 'merged' });
    expect(tabs.list().tabs[0]).toMatchObject({ title: 'Add --jemalloc', state: 'draft' });
    tabs.layer('t1', 2212);
    expect(tabs.list().tabs[0]).toMatchObject({
      title: 'Honor jemalloc requests',
      state: 'merged',
    });
  });

  it('share their tab’s account and repository', () => {
    const { tabs } = three();
    tabs.layer('t1', 2213);
    tabs.remember('t1:2213', { login: 'rozed-bot', repository: 'sharkdp/fd' });
    expect(tabs.kept('t1')).toEqual({ login: 'rozed-bot', repository: 'sharkdp/fd' });
    expect(tabs.kept('t1:2213')).toEqual({ login: 'rozed-bot', repository: 'sharkdp/fd' });
  });

  it('come back at the layer on screen after a restart, with only its view, and its title', () => {
    const on = database();
    const before = tabsOn(on).tabs;
    before.open(fd);
    before.open(bat);
    before.layer('t1', 2213);
    before.describe('t1:2213', { title: 'Add --jemalloc', state: 'draft' });
    before.setLayers('t1', { layers: [2212, 2213], root: 'main' });

    const after = tabsOn(on).tabs;
    // The stack is found again as Lo starts, so it isn't kept.
    expect(after.list()).toEqual({
      tabs: [
        { ...fd, id: 't1', layer: 2213, layers: [2213], title: 'Add --jemalloc', state: 'draft' },
        { ...bat, id: 't2' },
      ],
      active: 't1',
    });
    after.layer('t1', 2212);
    expect(after.list().tabs[0]).toEqual({ ...fd, id: 't1', layers: [2213, 2212] });
    expect(tabsOn(on).tabs.list().tabs[0]).toEqual({ ...fd, id: 't1' });
  });

  it('come back at the tab’s own when the layer kept can’t be read', () => {
    const on = database();
    on.prepare(
      'INSERT INTO tab_tabs (id, position, kind, owner, repo, number, active, layer) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
    ).run('fd', 0, 'pull', 'sharkdp', 'fd', 2212, 2 ** 40);
    const tabs = createTabs({ database: on, changed: () => {}, log: () => {} });
    expect(tabs.list().tabs).toEqual([{ ...fd, id: 'fd' }]);
  });

  it('close with their tab, by its id or a view’s', () => {
    const { tabs } = three();
    tabs.layer('t1', 2213);
    tabs.close('t1:2213');
    expect(names(tabs.list())).toEqual(['bat#7', '*lo#1']);
    expect(tabs.layer('t1:2213', 2212)).toBeUndefined();
  });
});

describe('a run of layers in a pull request’s tab', () => {
  const start = 'a'.repeat(40);

  it('shows in place of the layer it was chosen from, in a view of its own, and isn’t kept', () => {
    const on = database();
    const { tabs, heard } = tabsOn(on);
    tabs.open(fd);
    tabs.open(bat);
    tabs.describe('t1', { title: 'Honor jemalloc requests', state: 'open' });
    tabs.layer('t1', 2213);
    tabs.describe('t1:2213', { title: 'Add --jemalloc', state: 'draft' });
    heard.length = 0;
    expect(tabs.openRun('t1:2213', { layers: [2212, 2213, 2214], start })).toBe('t1:2212-2214');
    expect(tabs.list()).toEqual({
      tabs: [
        {
          ...fd,
          id: 't1',
          layer: 2213,
          layers: [2212, 2213],
          title: 'Add --jemalloc',
          state: 'draft',
          run: { layers: [2212, 2213, 2214], start, from: 2213 },
        },
        { ...bat, id: 't2' },
      ],
      active: 't1',
    });
    expect(heard).toHaveLength(1);
    // The run is a view of the top layer, which the strip doesn't show.
    tabs.describe('t1:2212-2214', { title: 'Log a plan’s limit', state: 'open' });
    expect(tabs.list().tabs[0]).toMatchObject({ title: 'Add --jemalloc' });
    // It shares the tab's account, and names the tab.
    tabs.remember('t1', { login: 'rozed-bot' });
    expect(tabs.kept('t1:2212-2214')).toEqual({ login: 'rozed-bot', repository: undefined });
    tabs.select({ id: 't2' });
    tabs.select({ id: 't1:2212-2214' });
    expect(tabs.list().active).toBe('t1');
    // After a restart, the tab comes back at the layer the run was chosen from.
    expect(tabsOn(on).tabs.list().tabs[0]).toEqual({
      ...fd,
      id: 't1',
      layer: 2213,
      layers: [2213],
      title: 'Add --jemalloc',
      state: 'draft',
    });
  });

  it('is left for any layer shown, or linked to, and goes back to where it was chosen from', () => {
    const { tabs } = three();
    tabs.describe('t1', { title: 'Honor jemalloc requests', state: 'open' });
    expect(tabs.openRun('t1', { layers: [2212, 2213], start })).toBe('t1:2212-2213');
    expect(tabs.list().tabs[0]).toMatchObject({ run: { from: 2212 } });
    // Back to the layer it was chosen from, as it was in the strip.
    expect(tabs.layer('t1:2212-2213', 2212)).toBe('t1');
    expect(tabs.list().tabs[0]).toEqual({
      ...fd,
      id: 't1',
      layers: [2212],
      title: 'Honor jemalloc requests',
      state: 'open',
    });
    // Another layer, from the run.
    tabs.openRun('t1', { layers: [2212, 2213], start });
    expect(tabs.layer('t1:2212-2213', 2213)).toBe('t1:2213');
    expect(tabs.list().tabs[0]).not.toHaveProperty('run');
    // A link to a layer of its stack.
    tabs.setLayers('t1', { layers: [2212, 2213, 2214], root: 'main' });
    tabs.openRun('t1:2213', { layers: [2212, 2213, 2214], start });
    expect(tabs.open(layer(2214))).toBe('t1:2214');
    expect(tabs.list().tabs[0]).not.toHaveProperty('run');
  });

  it('is replaced by another run, chosen from the same layer, and closes with its tab', () => {
    const { tabs, heard } = three();
    tabs.layer('t1', 2213);
    tabs.openRun('t1:2213', { layers: [2212, 2213], start });
    expect(tabs.openRun('t1:2212-2213', { layers: [2213, 2214], start })).toBe('t1:2213-2214');
    expect(tabs.list().tabs[0]).toMatchObject({
      layer: 2213,
      run: { layers: [2213, 2214], from: 2213 },
    });
    // The same run again changes nothing.
    heard.length = 0;
    expect(tabs.openRun('t1:2213-2214', { layers: [2213, 2214], start })).toBe('t1:2213-2214');
    expect(heard).toHaveLength(0);
    tabs.close('t1:2213-2214');
    expect(names(tabs.list())).toEqual(['bat#7', '*lo#1']);
    expect(tabs.openRun('t1', { layers: [2212, 2213], start })).toBeUndefined();
  });
});

describe('where the reader is in a pull request’s tab', () => {
  it('is kept for each of its views, and is back with the tabs after a restart, unless its tab was closed', () => {
    const on = database();
    const before = three(on).tabs;
    before.layer('t1', 2213);
    before.keepPlace('t1', 'overview', '1');
    before.keepPlace('t1', 'overview', '2');
    before.keepPlace('t1:2213', 'diff', '3');
    before.keepPlace('t2', 'timeline', '4');
    before.keepPlace('t2', 'views', '5');
    before.keepPlace('t2', 'timeline', undefined);
    expect(before.place('t1', 'overview')).toBe('2');
    expect(before.place('t1', 'diff')).toBeUndefined();

    const { tabs, heard } = tabsOn(on);
    expect(tabs.whole()).toEqual({
      ...tabs.list(),
      places: { t1: { overview: '2' }, 't1:2213': { diff: '3' }, t2: { views: '5' } },
    });
    expect(tabs.list()).not.toHaveProperty('places');
    expect(tabs.place('t1:2213', 'diff')).toBe('3');
    // Kept while the reader's at work, it's no change of the tabs.
    tabs.keepPlace('t3', 'diff', '6');
    expect(heard).toEqual([]);
    tabs.close('t1');
    expect(tabs.place('t1', 'overview')).toBeUndefined();
    expect(tabsOn(on).tabs.whole().places).toEqual({ t2: { views: '5' }, t3: { diff: '6' } });
  });

  it('goes out with the tabs once: as they’re asked for, then only as its view comes', () => {
    const on = database();
    const before = three(on).tabs;
    before.layer('t1', 2214);
    before.layer('t1', 2213);
    for (const id of ['t1:2213', 't1:2214', 't2']) before.keepPlace(id, 'diff', '1');

    const { tabs, heard } = tabsOn(on);
    // The layer that isn't on screen has no view yet.
    expect(tabs.whole().places).toEqual({ 't1:2213': { diff: '1' }, t2: { diff: '1' } });
    tabs.select({ id: 't2' });
    expect(heard.at(-1)).toEqual(tabs.list());
    tabs.layer('t1', 2214);
    expect(heard.at(-1)).toEqual({ ...tabs.list(), places: { 't1:2214': { diff: '1' } } });
    tabs.select({ id: 't2' });
    expect(heard.at(-1)).toEqual(tabs.list());
    // A window loaded again has none of them.
    const each = { diff: '1' };
    expect(tabs.whole().places).toEqual({ 't1:2213': each, 't1:2214': each, t2: each });
  });

  it('comes back with a closed tab, in each layer it had a view of', () => {
    const on = database();
    const { tabs, heard } = three(on);
    tabs.layer('t1', 2213);
    tabs.keepPlace('t1', 'diff', '1');
    tabs.keepPlace('t1:2213', 'overview', '2');
    tabs.close('t1');
    // Not in the open tabs', which it's no part of.
    expect(tabs.whole().places).toBeUndefined();
    tabs.reopen();
    expect(heard.at(-1)).toEqual({
      ...tabs.list(),
      places: { t4: { diff: '1' }, 't4:2213': { overview: '2' } },
    });
    // The window has both by now.
    tabs.layer('t4', 2212);
    expect(heard.at(-1)).toEqual(tabs.list());
    expect(tabsOn(on).tabs.place('t4', 'diff')).toBe('1');
  });

  it('comes back in the tab a closed one’s layer is shown in, but where that has one of its own', () => {
    const { tabs, heard } = three();
    tabs.layer('t1', 2213);
    tabs.keepPlace('t1', 'diff', '1');
    tabs.keepPlace('t1:2213', 'diff', '2');
    tabs.close('t1');
    tabs.open({ ...fd, number: 2214 });
    tabs.setLayers('t4', { layers: [2212, 2213, 2214], root: 'main' });
    tabs.layer('t4', 2212);
    tabs.keepPlace('t4:2212', 'diff', '3');
    tabs.reopen();
    expect(heard.at(-1)).toEqual({ ...tabs.list(), places: { 't4:2213': { diff: '2' } } });
    expect(tabs.place('t4:2212', 'diff')).toBe('3');
  });

  it('goes with a closed tab that can’t be reopened', () => {
    const on = database();
    const { tabs } = tabsOn(on);
    const kept = () => on.prepare('SELECT DISTINCT tab FROM tab_places ORDER BY tab').all();
    for (const [opening, login] of [
      [fd, 'tess'],
      [bat, 'ravi'],
      [lo, 'ravi'],
    ] as const) {
      const id = tabs.open(opening, { login });
      tabs.keepPlace(id, 'diff', '1');
    }
    tabs.close('t1');
    tabs.close('t2');
    expect(kept()).toEqual([{ tab: 't1' }, { tab: 't2' }, { tab: 't3' }]);
    // Its account's removed, then more tabs are closed after it than are kept, and Lo restarts.
    tabs.forgetAccount('tess');
    expect(kept()).toEqual([{ tab: 't2' }, { tab: 't3' }]);
    for (let number = 1; number <= 25; number++) {
      tabs.open({ ...fd, number });
      tabs.close();
    }
    expect(kept()).toEqual([{ tab: 't3' }]);
    tabs.close('t3');
    expect(kept()).toEqual([{ tab: 't3' }]);
    tabsOn(on);
    expect(kept()).toEqual([]);
  });

  it('is none for a run of layers, for a tab of another kind, or for one that isn’t open', () => {
    const on = database();
    const { tabs } = tabsOn(on);
    tabs.open(fd);
    tabs.open({ kind: 'settings' });
    const run = tabs.openRun('t1', { layers: [2212, 2213], start: 'a'.repeat(40) }) ?? '';
    for (const id of [run, 't2', 'gone']) {
      tabs.keepPlace(id, 'diff', '1');
      expect(tabs.place(id, 'diff')).toBeUndefined();
    }
    expect(tabsOn(on).tabs.whole().places).toBeUndefined();
  });

  it('goes as its tab’s account is removed, and is kept again once it acts as another', () => {
    const on = database();
    const { tabs } = tabsOn(on);
    const first = tabs.open(fd, { login: 'tess' });
    const other = tabs.open(bat, { login: 'ravi' });
    for (const id of [first, other]) tabs.keepPlace(id, 'diff', '1');
    tabs.forgetAccount('Tess');
    tabs.remember(first, { login: null });
    // What its view was drawn at goes with it too, as the window says it last.
    tabs.keepPlace(first, 'diff', '2');
    expect(tabs.place(first, 'diff')).toBeUndefined();
    expect(tabsOn(on).tabs.whole().places).toEqual({ [other]: { diff: '1' } });
    tabs.remember(first, { login: 'ravi' });
    tabs.keepPlace(first, 'diff', '3');
    expect(tabs.place(first, 'diff')).toBe('3');
  });

  it('is read back as carefully as any outside value', () => {
    const on = database();
    three(on);
    const put = on.prepare('INSERT INTO tab_places (tab, layer, part, place) VALUES (?, ?, ?, ?)');
    put.run('t1', 2212, 'diff', '1');
    // A part another version of Lo keeps, one too long to have been kept, and tabs that are gone.
    put.run('t1', 2212, 'another', '1');
    put.run('t1', 2212, 'timeline', 'x'.repeat(PLACE_LIMIT + 1));
    put.run('gone', 7, 'diff', '1');
    put.run('gone too', 7, 'another', '1');
    expect(tabsOn(on).tabs.whole().places).toEqual({ t1: { diff: '1' } });
    expect(on.prepare('SELECT part FROM tab_places ORDER BY part').all()).toEqual([
      { part: 'another' },
      { part: 'diff' },
      { part: 'timeline' },
    ]);
  });
});

describe('a repository’s account', () => {
  it('is every open tab’s of it, by any name, written at once, and no other repository’s', () => {
    const on = database();
    const { tabs, heard } = tabsOn(on);
    const first = tabs.open(fd, { login: 'tess' });
    const second = tabs.open({ ...fd, owner: 'SharkDP', number: 9 });
    tabs.remember(second, { login: 'Ravi' });
    const other = tabs.open(bat, { login: 'tess' });
    const queues = tabs.open(queue('main'));
    const terms = tabs.open(glossary());
    heard.length = 0;

    const known = tabs.names(first);
    expect(known.map(String)).toEqual(['sharkdp/fd']);
    tabs.actAs('ravi', known);

    expect(tabs.kept(first).login).toBe('ravi');
    expect(tabs.kept(second).login).toBe('Ravi');
    expect(tabs.kept(other).login).toBe('tess');
    expect(heard).toHaveLength(1);
    const now = tabs.list();
    expect(now.tabs.map(nameOf)).toEqual([
      'fd#2212',
      'fd#9',
      'bat#7',
      'fd queue main as ravi',
      'fd glossary as ravi',
    ]);
    expect(now.tabs.map(({ id }) => id)).toEqual([first, second, other, queues, terms]);
    expect(now.active).toBe(terms);
    // As it was after a restart.
    const again = tabsOn(on).tabs;
    expect(again.kept(first).login).toBe('ravi');
    expect(again.list().tabs.map(nameOf)).toEqual(now.tabs.map(nameOf));

    // Nothing more to change: nobody hears.
    tabs.actAs('RAVI', known);
    expect(heard).toHaveLength(1);
  });

  it('is known by each name a tab gives it, those of a view included, and by none of Settings', () => {
    const { tabs } = tabsOn(database());
    const old = tabs.open({ ...fd, repo: 'find' });
    tabs.remember(old, { repository: 'sharkdp/fd' });
    const above = tabs.layer(old, 2213);
    const queues = tabs.open(queue('main'));
    const settings = tabs.open({ kind: 'settings' });
    const known = (id: string, also?: RepoRef[]) => tabs.names(id, also).map(String).toSorted();
    expect(known(above ?? '')).toEqual(['sharkdp/fd', 'sharkdp/find']);
    expect(known(queues)).toEqual(['sharkdp/fd', 'sharkdp/find']);
    expect(known(queues, [new RepoRef('sharkdp', 'fd-find')])).toEqual([
      'sharkdp/fd',
      'sharkdp/fd-find',
      'sharkdp/find',
    ]);
    expect(known(settings, [new RepoRef('sharkdp', 'fd')])).toEqual([]);
    expect(known('gone')).toEqual([]);
  });

  it('is whichever its pull requests’, merge queues’ and glossary’s tabs act as, by any name, the one’s on screen first, each once', () => {
    const { tabs } = tabsOn(database());
    const repo = new RepoRef('sharkdp', 'fd');
    expect(tabs.acting(repo)).toEqual([]);
    const old = tabs.open({ ...fd, repo: 'find' }, { login: 'tess' });
    expect(tabs.acting(repo)).toEqual([]);
    tabs.remember(old, { repository: 'sharkdp/fd' });
    expect(tabs.acting(repo)).toEqual(['tess']);
    expect(tabs.acting(new RepoRef('SharkDP', 'Find'))).toEqual(['tess']);
    const queues = tabs.open(queue('main', 'ravi'));
    tabs.open(glossary('Tess'));
    tabs.open({ kind: 'settings' });
    tabs.open(bat, { login: 'bea' });
    expect(tabs.acting(repo)).toEqual(['tess', 'ravi']);
    tabs.select({ id: queues });
    expect(tabs.acting(repo)).toEqual(['ravi', 'tess']);
    // One that hasn't an account yet acts as none.
    tabs.remember(old, { login: null });
    expect(tabs.acting(repo)).toEqual(['ravi', 'Tess']);
  });

  it('is none its next tab is opened as by itself: that’s as it’s asked', () => {
    const { tabs } = tabsOn(database());
    tabs.open(fd, { login: 'tess' });
    const login = (number: number, as?: { login: string }) =>
      tabs.kept(tabs.open({ ...fd, number }, as)).login;
    expect(login(9, { login: 'ravi' })).toBe('ravi');
    expect(login(10)).toBeUndefined();
  });

  it('makes one tab of two that turn out the same: the one on screen, else the first', () => {
    const { tabs } = tabsOn(database());
    const first = tabs.open(queue('main'));
    tabs.open(queue('next', 'ravi'));
    const tessTerms = tabs.open(glossary());
    const raviTerms = tabs.open(glossary('ravi'));
    tabs.actAs('ravi', tabs.names(first));
    expect(tabs.list().tabs.map(nameOf)).toEqual(['fd queue main as ravi', 'fd glossary as ravi']);
    // Its own was on screen, not the first.
    expect(tabs.list().tabs.map(({ id }) => id)).toEqual([first, raviTerms]);
    expect(tabs.list().active).toBe(raviTerms);
    expect(tabs.list().tabs.some(({ id }) => id === tessTerms)).toBe(false);
  });
});
