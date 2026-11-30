/**
 * The skill's hook, `hook.mjs`: which commands it answers, how it finds the pull request, the
 * switches that turn it off, and one writer per pull request, with its one follow-up. It's run as
 * Claude Code and Codex run it, too: as a script, given its input on standard input, with `gh` a
 * script of the test's own.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, platform } from 'node:os';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  actionsIn,
  answerFor,
  callerOf,
  branchOf,
  clearStale,
  commandsIn,
  CURRENT,
  failedOrIdle,
  giveBack,
  hook,
  keepLock,
  lastPullIn,
  LOCK_MS,
  cloneLink,
  lockFolder,
  lockFolders,
  offBy,
  personalSettings,
  programAt,
  pullOf,
  readCaller,
  readJsonc,
  takeLock,
  textOf,
  tmpLockFolder,
} from '@lo/skill/hook.mjs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { git, gitBytes } from '@lo/testing/git';

import { repositoryOf, scratch } from './support.ts';

/** The hook, as Claude Code and Codex run it. */
const HOOK = fileURLToPath(import.meta.resolve('@lo/skill/hook.mjs'));

let root: ReturnType<typeof scratch>;
let made = 0;

beforeAll(() => {
  root = scratch('hook');
});

afterAll(() => root.remove());

/** A new empty folder in the test's own. */
function fresh(name = 'case'): string {
  const dir = join(root.dir, `${name}-${made++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * What `actionsIn` makes of `command` in `/work`, with each branch by name, `*` for the current, and
 * the remote or `--head` it names.
 */
function pushed(command: string): string[] {
  return actionsIn(command, '/work').map((action) =>
    action.kind === 'create'
      ? `create${action.head === undefined ? '' : ` ${action.head}`} in ${action.dir}`
      : `push ${action.branches.map((branch) => (branch === CURRENT ? '*' : branch)).join(',')}${action.remote === undefined ? '' : ` to ${action.remote}`} in ${action.dir}`,
  );
}

describe('the commands it answers', () => {
  test('splits a command as a shell does, quotes and all', () => {
    expect(commandsIn(`git commit -m "a && git push" && git push 'origin' 2>&1 | tail -3`)).toEqual(
      [
        ['git', 'commit', '-m', 'a && git push'],
        ['git', 'push', 'origin'],
        ['tail', '-3'],
      ],
    );
    expect(commandsIn('echo "$(git push)" `git push`; # git push\nls')).toEqual([
      ['echo', '$(git push)', '`git push`'],
      ['ls'],
    ]);
    expect(commandsIn('a\\\n b > out.txt; (cd x && y)')).toEqual([['a', 'b'], ['cd', 'x'], ['y']]);
    expect(commandsIn('cat <<EOF > x\nrm -rf /\nEOF\nls')).toEqual([['cat'], ['ls']]);
  });

  test('takes in every push of a branch, wherever it runs', () => {
    expect(pushed('git push')).toEqual(['push * in /work']);
    expect(pushed('git push -u origin HEAD')).toEqual(['push * to origin in /work']);
    expect(pushed('git push origin work +other refs/heads/a:refs/heads/b')).toEqual([
      'push work,other,b to origin in /work',
    ]);
    expect(pushed('git push --force-with-lease fork @')).toEqual(['push * to fork in /work']);
    expect(pushed('git push -o ci.skip origin work')).toEqual(['push work to origin in /work']);
    // The repository, as `--repo` names it, and so the branch checked out.
    expect(pushed('git push --repo origin')).toEqual(['push * in /work']);
    expect(pushed('git push origin -- --odd')).toEqual(['push --odd to origin in /work']);
    expect(pushed('git push --all origin')).toEqual(['push * to origin in /work']);
    expect(pushed('git -C sub -c push.default=current --no-pager push')).toEqual([
      'push * in /work/sub',
    ]);
    expect(pushed('cd /elsewhere && GIT_TRACE=1 env -i git push && cd .. && git push')).toEqual([
      'push * in /elsewhere',
      'push * in /',
    ]);
    expect(pushed('/usr/bin/git push')).toEqual(['push * in /work']);
  });

  test('runs each where the shell would, and leaves out one it can’t tell', () => {
    const home = homedir();
    expect(pushed('git -C ~/x push')).toEqual([`push * in ${join(home, 'x')}`]);
    expect(pushed('git -C~/x push')).toEqual([`push * in ${join(home, 'x')}`]);
    expect(pushed('cd ~ && git push')).toEqual([`push * in ${home}`]);
    expect(pushed('cd -P /a && git push')).toEqual(['push * in /a']);
    // A subshell's `cd` ends with it.
    expect(pushed('(cd sub && git push) && git push')).toEqual([
      'push * in /work/sub',
      'push * in /work',
    ]);
    expect(pushed('(cd /a; (cd b; git push); git push); git push')).toEqual([
      'push * in /a/b',
      'push * in /a',
      'push * in /work',
    ]);
    // A folder named by a variable, a pattern or `-`, or relative to one of those.
    for (const command of [
      'git -C "$R" push',
      'cd $R && git push',
      'cd "$(git rev-parse --show-toplevel)" && git push',
      'cd - && git push',
      'cd sub* && git push',
      'cd ~other && git push',
      'cd $R && cd sub && git push',
      'git --git-dir=/x/.git push',
      'git --work-tree /x push',
    ]) {
      expect({ command, actions: pushed(command) }).toEqual({ command, actions: [] });
    }
    // Until a folder the shell would know again.
    expect(pushed('cd $R && cd /b && git push')).toEqual(['push * in /b']);
    expect(pushed('cd $R; gh pr create; cd /b; gh pr create')).toEqual(['create in /b']);
  });

  test('reads no here-document as commands', () => {
    expect(pushed("cat > notes.md <<'EOF'\ngit push\nEOF\ngit push")).toEqual(['push * in /work']);
    expect(pushed('cat <<-END\n\tgit push origin work\n\tEND\nls')).toEqual([]);
    expect(pushed('git commit -F - <<EOF && git push\nFix\ngit push nope\nEOF')).toEqual([
      'push * in /work',
    ]);
    // A here-string is a word, not a here-document.
    expect(pushed('cat <<< hi\ngit push')).toEqual(['push * in /work']);
  });

  test('takes in opening a pull request, but not a dry run or one in the browser', () => {
    expect(pushed('gh pr create --fill')).toEqual(['create in /work']);
    expect(pushed('git push -u origin work && gh pr new --draft')).toEqual([
      'push work to origin in /work',
      'create in /work',
    ]);
    expect(pushed('gh pr create --head me:feat --fill')).toEqual(['create me:feat in /work']);
    expect(pushed('gh pr create -H feat')).toEqual(['create feat in /work']);
    expect(pushed('gh pr create --head=feat')).toEqual(['create feat in /work']);
    expect(pushed('gh pr create --dry-run')).toEqual([]);
    expect(pushed('gh pr create --web')).toEqual([]);
    expect(pushed('gh pr view 5')).toEqual([]);
  });

  test('leaves out a push of the overview’s own refs, a dry run, a deletion, and tags', () => {
    // The writer's own push, which would otherwise start another writer for ever.
    expect(pushed("git push 'https://github.com/o/r.git' 'abc:refs/lo/pr/5'")).toEqual([]);
    expect(pushed('git push origin HEAD:refs/lo/stack/3 HEAD:refs/lo/terms')).toEqual([]);
    expect(pushed('git push origin HEAD:refs/lo/pr/5 work')).toEqual([
      'push work to origin in /work',
    ]);
    for (const command of [
      'git push --dry-run',
      'git push -nu origin work',
      'git push --delete origin work',
      'git push -d origin work',
      'git push origin :work',
      'git push origin ^work',
      'git push --tags',
      'git push origin refs/tags/v1',
      'echo git push',
      "echo 'git push'",
      'git pushx',
      'git log --grep push',
    ]) {
      expect({ command, actions: pushed(command) }).toEqual({ command, actions: [] });
    }
  });

  test('reads each refspec for the branch it pushes to', () => {
    expect(branchOf('work')).toBe('work');
    expect(branchOf('+a:b')).toBe('b');
    expect(branchOf('HEAD')).toBe(CURRENT);
    expect(branchOf('HEAD:refs/heads/x')).toBe('x');
    expect(branchOf(':')).toBe(CURRENT);
    expect(branchOf(':gone')).toBeUndefined();
    expect(branchOf('a:refs/lo/pr/1')).toBeUndefined();
    expect(branchOf('a:refs/pull/1/head')).toBeUndefined();
  });
});

describe('what the call printed', () => {
  test('is text, as Claude Code, Codex and MCP tools give it', () => {
    expect(textOf({ stdout: 'out', stderr: 'err', interrupted: false })).toBe('out\nerr');
    expect(textOf('Exit code: 0\nOutput:\nhi')).toBe('Exit code: 0\nOutput:\nhi');
    expect(textOf([{ type: 'text', text: 'x' }])).toBe('[{"type":"text","text":"x"}]');
    expect(textOf(undefined)).toBe('');
  });

  test('says when a push failed, was refused or changed nothing', () => {
    expect(failedOrIdle('To ../r.git\n   a..b  work -> work')).toBe(false);
    expect(failedOrIdle('Everything up-to-date\n')).toBe(true);
    expect(
      failedOrIdle('Exit code: 0\nWall time: 0.2 seconds\nOutput:\nEverything up-to-date'),
    ).toBe(true);
    expect(failedOrIdle('Exit code: 1\nOutput:\nfatal: no upstream')).toBe(true);
    expect(failedOrIdle('Process exited with code 128')).toBe(true);
    expect(failedOrIdle(' ! [rejected]        work -> work (fetch first)')).toBe(true);
    expect(failedOrIdle('error: failed to push some refs')).toBe(true);
  });

  test('takes a pull request’s link only as GitHub writes it', () => {
    expect(pullOf('https://github.com/withlo/lo/pull/12')).toEqual({
      owner: 'withlo',
      repo: 'lo',
      number: 12,
      url: 'https://github.com/withlo/lo/pull/12',
    });
    for (const link of [
      'https://github.com/withlo/lo/pull/12/files',
      'https://github.com/withlo/lo/pull/0',
      'https://github.com/-x/lo/pull/1',
      'https://github.com/x/../pull/1',
      'http://github.com/withlo/lo/pull/1',
      'https://github.com.evil/withlo/lo/pull/1',
      ' https://github.com/withlo/lo/pull/1',
      'https://github.com/withlo/lo/pull/1\nmore',
    ]) {
      expect({ link, pull: pullOf(link) }).toEqual({ link, pull: undefined });
    }
    expect(lastPullIn('Warning: 1 change\nhttps://github.com/a/b/pull/3\n')?.number).toBe(3);
    expect(lastPullIn('https://github.com/a/b/pull/new/work')).toBeUndefined();
  });
});

describe('the switches', () => {
  test('read Lo’s settings files, comments and all', () => {
    expect(readJsonc('// x\n{ "a": 1, /* y */ "b": [1, 2,], }\n')).toEqual({ a: 1, b: [1, 2] });
    expect(readJsonc('﻿{ "s": "// not a comment, /* nor this */", }')).toEqual({
      s: '// not a comment, /* nor this */',
    });
    expect(readJsonc('{ "a": 1 /* open')).toBeUndefined();
    expect(readJsonc('{ "a": }')).toBeUndefined();
  });

  test('turn it off when either file says false, and nothing else does', () => {
    const top = fresh('switches');
    git(top, 'init', '-q');
    git(top, 'remote', 'add', 'origin', 'https://github.com/acme/demo.git');
    const pull = { ...pullOf('https://github.com/acme/demo/pull/7')!, base: 'main' };
    const home = fresh('home');
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, 'xdg') };
    const person = personalSettings(env);
    expect(person).toBe(
      platform() === 'darwin'
        ? join(home, '.config', 'lo', 'settings.json')
        : join(home, 'xdg', 'lo', 'settings.json'),
    );
    mkdirSync(join(person, '..'), { recursive: true });
    expect(offBy(pull, top, env, none)).toBeUndefined();
    for (const text of [
      '{ "overview.auto": "false" }',
      '{ "overview.auto": true }',
      'not JSON',
      '[]',
      '',
    ]) {
      fetched(top, 'main', text);
      expect({ text, off: offBy(pull, top, env, unasked) }).toEqual({ text, off: undefined });
    }
    fetched(top, 'main', '// The team\'s.\n{\n  "overview.auto": false, // Off for now.\n}\n');
    expect(offBy(pull, top, env, unasked)).toBe('repository');
    // The last of a key given twice is the one, as for Lo.
    fetched(top, 'main', '{ "overview.auto": false, "overview.auto": true }');
    expect(offBy(pull, top, env, unasked)).toBeUndefined();
    writeFileSync(person, '{ "overview.auto": false }');
    expect(offBy(pull, top, env, unasked)).toBe('person');
    expect(offBy(pull, fresh('none'), env, unasked)).toBe('person');
    // A person's file too large, or a pipe, is read as saying nothing, and never waited on.
    const large = `{ "overview.auto": false, "x": "${'x'.repeat(1024 * 1024)}" }`;
    writeFileSync(person, large);
    expect(offBy(pull, top, env, unasked)).toBeUndefined();
    rmSync(person);
    expect(spawnSync('mkfifo', [person]).status).toBe(0);
    expect(offBy(pull, top, env, unasked)).toBeUndefined();
    // The team's is one it can't tell.
    fetched(top, 'main', large);
    expect(offBy(pull, top, env, () => undefined)).toBe('unknown');
  });

  test('read the team’s file from the branch merged into, as it was fetched, never the tree', () => {
    const off = '{ "overview.auto": false }';
    const on = '{ "overview.auto": true }';
    const env = { HOME: fresh('home') };
    const pull = pullOf('https://github.com/acme/demo/pull/7')!;
    const top = realClone();
    mkdirSync(join(top, '.lo'));
    const tree = (text: string) => {
      writeFileSync(join(top, '.lo', 'settings.json'), text);
      git(top, 'add', '-f', '.lo');
      git(top, 'commit', '-q', '--allow-empty', '-m', 'Settings');
    };
    // The branch checked out has its own, in the tree, the index and its commits.
    tree(off);
    expect(offBy({ ...pull, base: 'main' }, top, env, none)).toBeUndefined();
    tree(on);
    fetched(top, 'main', off);
    expect(offBy({ ...pull, base: 'main' }, top, env, unasked)).toBe('repository');
    // Another branch's is its own, and one with no file says nothing.
    fetched(top, 'layer', on);
    expect(offBy({ ...pull, base: 'layer' }, top, env, unasked)).toBeUndefined();
    fetched(top, 'bare', undefined);
    expect(offBy({ ...pull, base: 'bare' }, top, env, unasked)).toBeUndefined();
    // The remote that's the pull request's repository is the one, whatever its name.
    const fork = pullOf('https://github.com/me/demo/pull/1')!;
    fetched(top, 'main', on, 'fork');
    expect(offBy({ ...fork, base: 'main' }, top, env, unasked)).toBeUndefined();
  });

  test('read the team’s file through the branch’s own links, and no other', () => {
    const top = realClone();
    const pull = { ...pullOf('https://github.com/acme/demo/pull/7')!, base: 'main' };
    const env = { HOME: fresh('home') };
    const off = '{ "overview.auto": false }';
    const out = fresh('out');
    writeFileSync(join(out, 'settings.json'), '{}');
    const links: [string, Entries, ReturnType<typeof offBy>][] = [
      [
        'its folder',
        { '.lo': linkTo('team/lo'), team: { lo: { 'settings.json': off } } },
        'repository',
      ],
      [
        'it',
        { '.lo': { 'settings.json': linkTo('../team.json') }, 'team.json': off },
        'repository',
      ],
      ['out of the repository', { '.lo': linkTo(out) }, 'unknown'],
      ['above it', { '.lo': { 'settings.json': linkTo('../../team.json') } }, 'unknown'],
      ['nowhere', { '.lo': { 'settings.json': linkTo('gone.json') } }, 'unknown'],
      ['to itself', { '.lo': linkTo('.lo') }, 'unknown'],
    ];
    for (const [name, entries, why] of links) {
      git(top, 'update-ref', 'refs/remotes/origin/main', commitOf(top, entries));
      expect({ name, off: offBy(pull, top, env, () => undefined) }).toEqual({ name, off: why });
    }
  });

  test('ask for the team’s file where the clone can’t say, and are off where no one can', () => {
    const off = '{ "overview.auto": false }';
    const env = { HOME: fresh('home') };
    const acme = pullOf('https://github.com/acme/demo/pull/7')!;
    const cases: [string, string | undefined, (top: string) => void][] = [
      // However the clone's default branch has it, as another may be merged into.
      ['no branch known', undefined, () => undefined],
      ['a branch that wasn’t fetched', 'gone', () => undefined],
      ['one named as a path', '../../heads/work', () => undefined],
      [
        'an SSH alias',
        'main',
        (top) => git(top, 'remote', 'set-url', 'origin', 'git@work:acme/demo.git'),
      ],
      [
        'an address git rewrites',
        'main',
        (top) => {
          git(top, 'config', 'url.https://github.com/.insteadOf', 'hub:');
          git(top, 'remote', 'set-url', 'origin', 'hub:acme/demo');
        },
      ],
      [
        'the name the repository had',
        'main',
        (top) => git(top, 'remote', 'set-url', 'origin', 'https://github.com/acme/was.git'),
      ],
      ['no remote', 'main', (top) => git(top, 'config', '--remove-section', 'remote.origin')],
      [
        'a tag and a branch of the remote’s whole name',
        'gone',
        (top) => {
          for (const kind of ['tags', 'heads']) {
            const ref = `refs/${kind}/refs/remotes/origin/gone`;
            git(top, 'update-ref', ref, 'refs/remotes/origin/main');
          }
        },
      ],
      [
        'a partial clone that left the file out',
        'part',
        (top) => {
          git(top, 'config', 'remote.origin.promisor', 'true');
          git(top, 'config', 'remote.origin.partialclonefilter', 'blob:none');
          const blob = git(top, 'rev-parse', 'refs/remotes/origin/part:.lo/settings.json').trim();
          rmSync(join(top, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
        },
      ],
    ];
    for (const [name, base, set] of cases) {
      const top = realClone();
      fetched(top, 'main', '{ "overview.auto": true }');
      fetched(top, 'part', '{ "overview.auto": true, "part": 1 }');
      git(top, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
      set(top);
      const pull = base === undefined ? acme : { ...acme, base };
      const asked: unknown[] = [];
      const saying = (settings: ReturnType<typeof none> | undefined) =>
        offBy(pull, top, env, (each) => {
          asked.push(each);
          return settings;
        });
      expect({ name, off: saying({ text: off }) }).toEqual({ name, off: 'repository' });
      expect({ name, off: saying({ text: '{}' }) }).toEqual({ name, off: undefined });
      expect({ name, off: saying({ text: undefined }) }).toEqual({ name, off: undefined });
      expect({ name, off: saying(undefined) }).toEqual({ name, off: 'unknown' });
      expect(asked).toEqual([pull, pull, pull, pull]);
    }
    // A partial clone that has the file reads it.
    const top = realClone();
    fetched(top, 'main', off);
    git(top, 'config', 'remote.origin.promisor', 'true');
    expect(offBy({ ...acme, base: 'main' }, top, env, unasked)).toBe('repository');
  });

  test('take each opened pull request’s base from the call that opened it', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = realClone();
    fetched(top, 'main', '{}');
    fetched(top, 'layer', '{ "overview.auto": false }');
    git(top, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    let number = 20;
    let team: ReturnType<typeof none> | undefined = none();
    const opened = (command: string) =>
      answer(
        claudeInput(command, top, `https://github.com/acme/demo/pull/${number++}\n`),
        env,
        {},
        () => team,
      ) !== undefined;
    expect(opened('gh pr create --fill --base main')).toBe(true);
    // With none named, GitHub has it.
    expect(opened('gh pr create --fill')).toBe(true);
    team = { text: '{ "overview.auto": false }' };
    expect(opened('gh pr create --fill')).toBe(false);
    team = undefined;
    expect(opened('gh pr create --fill')).toBe(false);
    for (const base of ['--base layer', '--base=layer', '-B layer', '-Blayer']) {
      expect({ base, opened: opened(`gh pr create --fill ${base}`) }).toEqual({
        base,
        opened: false,
      });
    }
    const mcp = (base: string) =>
      answer(
        {
          ...claudeInput('', top),
          tool_name: 'mcp__github__create_pull_request',
          tool_input: { owner: 'acme', repo: 'demo', base },
          tool_response: [{ type: 'text', text: `https://github.com/acme/demo/pull/${number++}` }],
        },
        env,
      ) !== undefined;
    expect(mcp('main')).toBe(true);
    expect(mcp('layer')).toBe(false);
  });
});

/** What a branch with no settings file says. */
const none = (): { text: string | undefined } => ({ text: undefined });

/** Where GitHub isn't to be asked. */
const unasked = (): never => {
  throw new Error('Asked GitHub.');
};

/** A link in a commit, to `to`. */
const linkTo = (to: string) => ({ link: to });

/** A commit's folder: what it holds, by name, each a file's text, a link, or a folder. */
interface Entries {
  [name: string]: string | { link: string } | Entries;
}

/** The commit in the clone at `top` that holds `entries`. */
function commitOf(top: string, entries: Entries): string {
  const written = (input: string, ...args: string[]) =>
    gitBytes(top, args, input).toString('utf8').trim();
  const blob = (text: string) => written(text, 'hash-object', '-w', '--stdin');
  const tree = (folder: Entries): string => {
    const lines = Object.entries(folder).map(([name, entry]) => {
      if (typeof entry === 'string') return `100644 blob ${blob(entry)}\t${name}\n`;
      if (typeof entry.link === 'string') return `120000 blob ${blob(entry.link)}\t${name}\n`;
      return `040000 tree ${tree(entry)}\t${name}\n`;
    });
    return written(lines.join(''), 'mktree');
  };
  return git(top, 'commit-tree', '-m', 'Commit', tree(entries)).trim();
}

/**
 * Makes `branch` of the remote `remote`, in the clone at `top`, one that's been fetched: a commit
 * holding `settings` as `.lo/settings.json`, or nothing, at its remote-tracking ref.
 */
function fetched(top: string, branch: string, settings?: string, remote = 'origin'): void {
  const entries: Entries = settings === undefined ? {} : { '.lo': { 'settings.json': settings } };
  git(top, 'update-ref', `refs/remotes/${remote}/${branch}`, commitOf(top, entries));
}

describe('the programs it runs', () => {
  test('are found on the path, and on Windows never in the folder it runs in', () => {
    const env = { PATH: '/usr/bin' };
    expect(programAt('gh', env, 'linux')).toBe('gh');
    expect(programAt('git', env, 'darwin')).toBe('git');
    // Nothing on a path with no such file, or whose folders aren't whole paths.
    const dir = fresh('path');
    writeFileSync(join(dir, 'git.exe'), '');
    writeFileSync(join(dir, 'C:\\bin\\gh.exe'), '');
    const here = process.cwd();
    process.chdir(dir);
    try {
      for (const path of ['', '.', 'bin;.;', 'C:bin']) {
        expect({ path, at: programAt('git', { Path: path }, 'win32') }).toEqual({
          path,
          at: undefined,
        });
      }
      // Stands in for the folder `C:\bin`, which only Windows has.
      expect(programAt('gh', { Path: '.;"C:\\bin"' }, 'win32')).toBe(
        win32.join('C:\\bin', 'gh.exe'),
      );
      expect(programAt('git', { Path: '.;C:\\bin' }, 'win32')).toBeUndefined();
    } finally {
      process.chdir(here);
    }
  });
});

/** A repository of its own, whose git folder keeps its locks. */
function lockingRepo(): string {
  const dir = fresh('repo');
  git(dir, 'init', '-q');
  return dir;
}

/** The folder of locks in the repository at `dir`. */
function locksIn(dir: string): string {
  return join(realpathSync(dir), '.git', 'lo-overview');
}

/** A temporary folder of the test's own for the person's folder of locks there. */
function tmpEnv(): { LO_OVERVIEW_TMP: string } {
  return { LO_OVERVIEW_TMP: fresh('tmp') };
}

/** What's in `folder`, if it's there, in order. */
function inFolder(folder: string): string[] {
  return existsSync(folder) ? readdirSync(folder).toSorted() : [];
}

describe('one writer per pull request', () => {
  const pull = pullOf('https://github.com/Acme/Demo/pull/7')!;

  test('takes the lock, holds it with one follow-up, and gives it back', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    expect(takeLock(pull, { dir, env, call: 'a' })).toBe('taken');
    // The same call again, as one that pushes and opens a pull request runs the hook twice.
    expect(takeLock(pull, { dir, env, call: 'a' })).toBe('same');
    expect(takeLock(pull, { dir, env, call: 'b' })).toBe('held');
    expect(takeLock(pull, { dir, env, call: 'c' })).toBe('held');
    // Case is the same pull request on GitHub.
    expect(takeLock(pullOf('https://github.com/acme/demo/pull/7')!, { dir, env })).toBe('held');
    // One follow-up, however many pushes came.
    expect(giveBack(pull, { dir, env })).toBe('again');
    expect(takeLock(pull, { dir, env, call: 'd' })).toBe('held');
    expect(giveBack(pull, { dir, env })).toBe('again');
    expect(giveBack(pull, { dir, env })).toBe('done');
    expect(takeLock(pull, { dir, env, call: 'e' })).toBe('taken');
    // Another pull request has a lock of its own.
    expect(takeLock(pullOf('https://github.com/acme/demo/pull/8')!, { dir, env })).toBe('taken');
  });

  test('lapses a lock no writer kept within its time, follow-up and all', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    expect(takeLock(pull, { dir, env })).toBe('taken');
    expect(takeLock(pull, { dir, env })).toBe('held');
    const later = Date.now() + LOCK_MS + 1000;
    expect(takeLock(pull, { dir, env, now: later })).toBe('taken');
    // The follow-up went with it.
    expect(giveBack(pull, { dir, env })).toBe('done');
    // A writer that starts keeps it, as one does.
    expect(keepLock(pull, { dir, env })).toBe('kept');
    expect(takeLock(pull, { dir, env })).toBe('held');
  });

  test('keeps them in the repository’s git folder, which its worktrees share, whatever TMPDIR says', () => {
    const dir = lockingRepo();
    const tmp = tmpEnv();
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'Start');
    const tree = join(fresh('worktrees'), 'tree');
    git(dir, 'worktree', 'add', '-q', tree);
    mkdirSync(join(tree, 'deep'));
    expect(lockFolder(dir)).toBe(locksIn(dir));
    expect(lockFolder(join(tree, 'deep'), { TMPDIR: fresh('tmpdir') })).toBe(locksIn(dir));
    // A sandboxed command's TMPDIR is another, which the hook never sees: the lock is the same.
    expect(takeLock(pull, { dir: tree, env: { ...tmp, TMPDIR: fresh('sandboxed') } })).toBe(
      'taken',
    );
    expect(takeLock(pull, { dir, env: { ...tmp, TMPDIR: fresh('hook') } })).toBe('held');
    expect(giveBack(pull, { dir: tree, env: tmp })).toBe('again');
    expect(inFolder(locksIn(dir))).toEqual(['acme.demo.7.lock']);
  });

  test('takes it in /tmp for Codex, whose sandbox lets its commands write there and no git folder', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    const tmp = tmpLockFolder(env);
    expect(tmp).toBe(join(env.LO_OVERVIEW_TMP, `lo-overview-${process.getuid?.() ?? ''}`));
    expect(takeLock(pull, { dir, env, host: 'codex' })).toBe('taken');
    expect(inFolder(tmp)).toEqual(['acme.demo.7.lock']);
    expect(inFolder(locksIn(dir))).toEqual([]);
    // Held wherever it is: a push from Claude Code meanwhile is told so, and leaves its follow-up
    // beside it.
    expect(takeLock(pull, { dir, env, host: 'claude' })).toBe('held');
    expect(inFolder(tmp)).toEqual(['acme.demo.7.again', 'acme.demo.7.lock']);
    expect(lockFolders(dir, env)).toEqual([locksIn(dir), tmp]);
    expect(lockFolders(dir, env, { first: 'tmp' })).toEqual([tmp, locksIn(dir)]);
  });

  test.skipIf(process.getuid?.() === 0)(
    'lets a writer that can’t write the git folder keep, and give back, the lock in /tmp',
    () => {
      const dir = lockingRepo();
      const env = tmpEnv();
      expect(takeLock(pull, { dir, env, host: 'codex' })).toBe('taken');
      expect(takeLock(pull, { dir, env, host: 'codex' })).toBe('held');
      // As in Codex's sandbox, whose commands can't write a git folder.
      const gitFolder = locksIn(dir);
      chmodSync(gitFolder, 0o500);
      try {
        expect(keepLock(pull, { dir, env })).toBe('kept');
        expect(giveBack(pull, { dir, env })).toBe('again');
        expect(giveBack(pull, { dir, env })).toBe('done');
        // With none to keep, it takes one where it can write.
        expect(keepLock(pull, { dir, env })).toBe('kept');
        expect(inFolder(tmpLockFolder(env))).toEqual(['acme.demo.7.lock']);
      } finally {
        chmodSync(gitFolder, 0o700);
      }
    },
  );

  test('keeps locks only in folders of the person’s own, and says when it couldn’t', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    const folder = lockFolder(dir)!;
    chmodSync(folder, 0o777);
    expect(lockFolder(dir)).toBeUndefined();
    // Only /tmp's is left.
    expect(lockFolders(dir, env)).toEqual([tmpLockFolder(env)]);
    chmodSync(tmpLockFolder(env), 0o777);
    expect(takeLock(pull, { dir, env })).toBe('unlocked');
    expect(keepLock(pull, { dir, env })).toBe('failed');

    const linked = lockingRepo();
    symlinkSync(fresh('target'), join(linked, '.git', 'lo-overview'));
    expect(lockFolder(linked)).toBeUndefined();
    // Outside any repository there's no git folder, so done can't tell what's left in one.
    const nowhere = fresh('nowhere');
    expect(lockFolder(nowhere)).toBeUndefined();
    expect(giveBack(pull, { dir: nowhere, env: tmpEnv() })).toBe('failed');
  });

  test.skipIf(process.getuid?.() === 0)(
    'says it couldn’t give the lock back when its follow-up can’t be taken',
    () => {
      const dir = lockingRepo();
      const env = tmpEnv();
      expect(takeLock(pull, { dir, env })).toBe('taken');
      expect(takeLock(pull, { dir, env })).toBe('held');
      const folder = lockFolder(dir)!;
      chmodSync(folder, 0o500);
      try {
        expect(giveBack(pull, { dir, env })).toBe('failed');
      } finally {
        chmodSync(folder, 0o700);
      }
      // The follow-up is still there for the writer.
      expect(giveBack(pull, { dir, env })).toBe('again');
    },
  );

  test('takes the lock itself when the writer gave it back as the follow-up was recorded', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    const folder = lockFolder(dir)!;
    expect(takeLock(pull, { dir, env })).toBe('taken');
    // The writer's `done` looked for a follow-up, found none, and takes the lock away just after.
    const gone = () => rmSync(join(folder, 'acme.demo.7.lock'));
    expect(takeLock(pull, { dir, env, meanwhile: gone })).toBe('taken');
    expect(readdirSync(folder)).toEqual(['acme.demo.7.lock']);
  });

  test('hands the writer a follow-up recorded as it gave the lock back', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    const folder = lockFolder(dir)!;
    expect(takeLock(pull, { dir, env })).toBe('taken');
    // The hook saw the lock held, and records its follow-up as the lock goes.
    const recorded = () => writeFileSync(join(folder, 'acme.demo.7.again'), `${pull.url}\n`);
    expect(giveBack(pull, { dir, env, meanwhile: recorded })).toBe('again');
    expect(takeLock(pull, { dir, env })).toBe('held');
    expect(giveBack(pull, { dir, env })).toBe('again');
    expect(giveBack(pull, { dir, env })).toBe('done');
  });

  test('drops a follow-up no writer is left to take, as a new writer reads it all', () => {
    const dir = lockingRepo();
    const env = tmpEnv();
    const folder = lockFolder(dir)!;
    writeFileSync(join(folder, 'acme.demo.7.again'), `${pull.url}\n`);
    expect(takeLock(pull, { dir, env })).toBe('taken');
    expect(giveBack(pull, { dir, env })).toBe('done');
  });

  test('moves a lapsed lock aside before it removes it, and puts back one taken meanwhile', () => {
    const folder = lockFolder(lockingRepo())!;
    const lock = join(folder, 'acme.demo.7.lock');
    const again = join(folder, 'acme.demo.7.again');
    writeFileSync(lock, '{}\n');
    writeFileSync(again, 'x\n');
    // Looked at as lapsed, but taken again by the time it's moved: it stands, follow-up and all.
    clearStale(lock, again, Date.now());
    expect(readdirSync(folder).toSorted()).toEqual(['acme.demo.7.again', 'acme.demo.7.lock']);
    // Lapsed: both go, and nothing's left beside them.
    clearStale(lock, again, Date.now() + LOCK_MS + 1000);
    expect(readdirSync(folder)).toEqual([]);
  });
});

/** A clone in a folder of its own that installed the skill. */
function clone(): string {
  const top = fresh('clone');
  git(top, 'init', '-q');
  mkdirSync(join(top, '.claude', 'skills', 'lo-overview'), { recursive: true });
  writeFileSync(
    join(top, '.claude', 'skills', 'lo-overview', 'SKILL.md'),
    '---\nname: lo-overview\n---\n',
  );
  return top;
}

/** What Claude Code gives the hook after a Bash call that ran `command` in `cwd`. */
function claudeInput(command: string, cwd: string, stdout = 'To o\n   a..b  work -> work'): object {
  return {
    session_id: 's',
    transcript_path: '/x/s.jsonl',
    cwd,
    permission_mode: 'default',
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: { command, description: 'Push' },
    tool_response: { stdout, stderr: '', interrupted: false, isImage: false },
    tool_use_id: `toolu_${made++}`,
  };
}

/**
 * The hook's answer to `input`, as JSON, with branches' pull requests found in `found`, and GitHub
 * asked for settings with `ask`: it has none.
 */
function answer(
  input: object,
  env: NodeJS.ProcessEnv,
  found: Record<string, string> = {},
  ask: () => ReturnType<typeof none> | undefined = none,
) {
  const said = hook(input, {
    env,
    find: (_dir, { branch }) => pullOf(found[branch === CURRENT ? '*' : branch]),
    ask,
  });
  return said === undefined ? undefined : JSON.parse(said).hookSpecificOutput;
}

describe('the hook', () => {
  const link = 'https://github.com/acme/demo/pull/7';

  test('asks Claude Code to start the skill in the background, once per writer', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const input = { ...claudeInput('git push', top), tool_use_id: 'toolu_01' };
    const first = answer(input, env, { '*': link });
    expect(first.hookEventName).toBe('PostToolUse');
    expect(first.additionalContext).toContain(`write the overview of ${link} for this push`);
    expect(first.additionalContext).toContain('`mktemp -d`');
    expect(first.additionalContext).toContain(
      `Start the lo-overview skill with the arguments \`${link} <folder>/handoff.md ${cloneLink(top)} main:toolu_01\`. It runs in the background`,
    );
    // Short: the brief is the handoff file's.
    expect(first.additionalContext.length).toBeLessThan(1000);
    const second = answer(claudeInput('git push origin work', top), env, { work: link });
    expect(second.additionalContext).toBe(
      `Lo: the overview of ${link} is being written, and will be updated for this push once that's done. Don't start the lo-overview skill for it now.`,
    );
  });

  test('asks Codex to start it with spawn_agent, from what Codex gives it', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const said = answer(
      {
        session_id: 's',
        turn_id: 't',
        transcript_path: '/x/rollout.jsonl',
        cwd: `file://${top}`,
        hook_event_name: 'PostToolUse',
        model: 'gpt',
        tool_name: 'Bash',
        tool_input: { command: ['/bin/zsh', '-lc', 'git push -u origin work'] },
        tool_response: 'Exit code: 0\nOutput:\nTo o\n * [new branch]      work -> work\n',
        tool_use_id: 'call_1',
      },
      env,
      { work: link },
    );
    expect(said.additionalContext).toContain('Start a subagent with spawn_agent');
    expect(said.additionalContext).toContain(
      `\`${link} <folder>/handoff.md ${cloneLink(top)} main:call_1\``,
    );
    // Codex's writer keeps its lock in /tmp, as Codex's sandbox lets its commands write there.
    expect(readdirSync(tmpLockFolder(env))).toEqual(['acme.demo.7.lock']);
    // A failed command, which Codex gives the hook too, starts nothing.
    expect(
      answer(
        {
          ...claudeInput('git push', top),
          turn_id: 't',
          tool_response: 'Exit code: 1\nOutput:\nfatal: x',
        },
        { HOME: env.HOME, ...tmpEnv() },
        { '*': link },
      ),
    ).toBeUndefined();
  });

  test('finds an opened pull request from what was printed, or what Claude Code read of it', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const created = answer(
      claudeInput(
        'gh pr create --fill',
        top,
        'Creating pull request\nhttps://github.com/acme/demo/pull/9\n',
      ),
      env,
    );
    expect(created.additionalContext).toContain('https://github.com/acme/demo/pull/9');
    const read = {
      ...claudeInput('gh pr create --fill', top, ''),
      tool_response: {
        stdout: '',
        gitOperation: { pr: { url: 'https://github.com/acme/demo/pull/10' } },
      },
    };
    expect(answer(read, env).additionalContext).toContain('/pull/10 ');
    // An MCP tool's answer, in its own shape.
    const mcp = {
      ...claudeInput('', top),
      tool_name: 'mcp__github__create_pull_request',
      tool_input: { owner: 'acme', repo: 'demo' },
      tool_response: [
        { type: 'text', text: '{"number":11,"html_url":"https://github.com/acme/demo/pull/11"}' },
      ],
    };
    expect(answer(mcp, env).additionalContext).toContain('/pull/11 ');
  });

  test('answers once for a command that pushes and opens the same pull request', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const input = claudeInput('git push -u origin work && gh pr create --fill', top, `${link}\n`);
    // Claude Code runs it once for each of the hook's rules the command matches.
    expect(answer(input, env, { work: link }).additionalContext).toContain(
      'Start the lo-overview skill',
    );
    expect(answer(input, env, { work: link })).toBeUndefined();
  });

  test('says nothing when it’s off, the push changed nothing, or there’s no open pull request', () => {
    const home = fresh('home');
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, '.config'), ...tmpEnv() };
    const top = clone();
    for (const team of [{ text: '{ "overview.auto": false }' }, undefined]) {
      expect(answer(claudeInput('git push', top), env, { '*': link }, () => team)).toBeUndefined();
    }
    expect(
      answer(claudeInput('git push', top, 'Everything up-to-date'), env, { '*': link }),
    ).toBeUndefined();
    expect(answer(claudeInput('git push', top), env)).toBeUndefined();
    expect(answer(claudeInput('ls', top), env, { '*': link })).toBeUndefined();
    expect(
      answer({ ...claudeInput('git push', top), hook_event_name: 'PreToolUse' }, env, {
        '*': link,
      }),
    ).toBeUndefined();
    for (const input of [null, [], 'x', {}]) expect(hook(input, { env })).toBeUndefined();
    mkdirSync(join(home, '.config', 'lo'), { recursive: true });
    writeFileSync(join(home, '.config', 'lo', 'settings.json'), '{ "overview.auto": false }');
    expect(answer(claudeInput('git push', top), env, { '*': link })).toBeUndefined();
    // Nothing was locked, so nothing waits.
    const locks = join(top, '.git', 'lo-overview');
    expect(existsSync(locks) ? readdirSync(locks) : []).toEqual([]);
  });

  test('says nothing for a clone that never installed the skill, or a folder it can’t tell', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const other = fresh('other');
    mkdirSync(join(other, '.git'));
    expect(answer(claudeInput('git push', other), env, { '*': link })).toBeUndefined();
    expect(answer(claudeInput(`git -C '${other}' push`, top), env, { '*': link })).toBeUndefined();
    expect(answer(claudeInput('cd "$R" && git push', top), env, { '*': link })).toBeUndefined();
    expect(answer(claudeInput('git push', join(top, 'gone')), env, { '*': link })).toBeUndefined();
    const mcp = {
      ...claudeInput('', other),
      tool_name: 'mcp__github__create_pull_request',
      tool_response: [{ type: 'text', text: link }],
    };
    expect(answer(mcp, env)).toBeUndefined();
    // From the clone's own folder, a push in the other doesn't count, and its own does.
    expect(
      answer(claudeInput(`git -C '${other}' push && git push`, top), env, { '*': link })
        .additionalContext,
    ).toContain(link);
  });

  test('says nothing yet for a push that runs in the background', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const input = {
      ...claudeInput('git push', clone(), ''),
      tool_input: { command: 'git push', run_in_background: true },
      tool_response: { backgroundTaskId: 'b1', stdout: '', stderr: '' },
    };
    expect(answer(input, env, { '*': link })).toBeUndefined();
  });

  test('takes an opened pull request’s printed link only when it’s the one printed', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const printed =
      'https://github.com/acme/demo/pull/9\n{"url":"https://github.com/acme/demo/pull/3"}\n';
    // Codex gives all a command printed, so the second link could be anything's.
    const input = {
      ...claudeInput('gh pr create --fill && gh pr view 3 --json url', top),
      turn_id: 't',
      tool_response: `Exit code: 0\nOutput:\n${printed}`,
    };
    expect(answer(input, env, { '*': link }).additionalContext).toContain(`${link} for this push`);
    expect(answer(input, env)).toBeUndefined();
  });

  test('asks gh about three branches at most, however many a push names', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const asked: string[] = [];
    const said = hook(claudeInput('git push origin a b c d e', clone()), {
      env,
      find: (_dir, { branch }) => {
        asked.push(String(branch));
        return undefined;
      },
    });
    expect(said).toBeUndefined();
    expect(asked).toEqual(['a', 'b', 'c']);
  });

  test('looks for the branch named, on the remote pushed to, or the head gh pr create names', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const targets: unknown[] = [];
    const find = (_dir: string, target: unknown) => {
      targets.push(target);
      return undefined;
    };
    hook(claudeInput('git push fork feat', top), { env, find });
    hook(claudeInput('gh pr create --head me:feat', top, ''), { env, find });
    hook(claudeInput('gh pr create', top, ''), { env, find });
    expect(targets).toEqual([
      { branch: 'feat', remote: 'fork' },
      { branch: 'feat', owner: 'me' },
      { branch: CURRENT },
    ]);
  });

  test('says how to start each pull request’s writer, and that the others are being written', () => {
    const one = pullOf(link)!;
    const two = pullOf('https://github.com/acme/demo/pull/8')!;
    const said = answerFor(
      [
        { pull: one, top: '/work/one', lock: 'held' },
        { pull: two, top: '/work/two', lock: 'taken' },
      ],
      'claude',
      'main:toolu_01',
    );
    expect(said.split('\n')).toHaveLength(4);
    expect(said).toContain(`${link} is being written`);
    expect(said).toContain(`write the overview of ${two.url}`);
    expect(said).toContain(`\`${two.url} <folder>/handoff.md file:///work/two main:toolu_01\``);
  });

  test('names who pushed, the session’s own agent or its subagent, and the call', () => {
    const top = clone();
    const input = { ...claudeInput('git push', top), tool_use_id: 'toolu_01' };
    const callers: [object, string | undefined][] = [
      [{}, 'main:toolu_01'],
      [{ agent_id: 'a0123456789abcdef', agent_type: 'x' }, 'a0123456789abcdef:toolu_01'],
      [{ agent_id: 'areader-b-0123456789abcdef' }, 'areader-b-0123456789abcdef:toolu_01'],
      // Never the session's own agent where it names another it can't: Codex's, or none it knows.
      [{ agent_id: '019ac5e1-2b3c-7d4e-8f90-a1b2c3d4e5f6' }, undefined],
      [{ agent_id: '../a0123456789abcdef' }, undefined],
      [{ agent_id: 'main' }, undefined],
      [{ agent_id: '' }, undefined],
      [{ agent_id: null }, undefined],
      [{ tool_use_id: undefined }, undefined],
      [{ tool_use_id: 'toolu_01 file:///x' }, undefined],
      [{ tool_use_id: '$(x)' }, undefined],
    ];
    for (const [more, caller] of callers) {
      expect([more, callerOf({ ...input, ...more })]).toEqual([more, caller]);
      const said = answer(
        { ...input, ...more },
        { HOME: fresh('home'), ...tmpEnv() },
        { '*': link },
      );
      const args = [link, '<folder>/handoff.md', cloneLink(top), ...(caller ? [caller] : [])];
      expect(said.additionalContext).toContain(`\`${args.join(' ')}\``);
      rmSync(locksIn(top), { recursive: true });
    }
    expect(readCaller('a0123456789abcdef:toolu_01')).toEqual({
      agent: 'a0123456789abcdef',
      call: 'toolu_01',
    });
    expect(readCaller('main:toolu_01')).toEqual({ agent: undefined, call: 'toolu_01' });
  });

  test('names the clone the push came from, whose lock it took, for the writer to keep', () => {
    const env = { HOME: fresh('home'), ...tmpEnv() };
    const top = clone();
    const other = clone();
    const said = answer(claudeInput(`cd '${other}' && git push`, top), env, { '*': link });
    expect(said.additionalContext).toContain(
      `\`${link} <folder>/handoff.md ${cloneLink(other)} main:toolu_`,
    );
    expect(inFolder(locksIn(other))).toEqual(['acme.demo.7.lock']);
    expect(inFolder(locksIn(top))).toEqual([]);
  });

  test('names a clone whose path holds a space or a quote by a link that holds neither', () => {
    for (const name of ["it's here", 'a b', 'x$(y)`z`']) {
      const top = join(fresh('odd'), name);
      mkdirSync(top);
      const named = cloneLink(top);
      expect(named).toMatch(/^file:\/\/\/[^\s'"$`()]+$/);
      expect(fileURLToPath(named)).toBe(top);
    }
  });
});

/** What the hook asks `gh pr view` for. */
const FIELDS = 'url,state,baseRefName,headRefName,headRepositoryOwner';

/**
 * A `gh` that answers `gh pr view` as GitHub would for a clone of acme/demo, by gh's own rule: a
 * branch by its name alone is a pull request's from acme/demo itself, and `<owner>:<branch>` is
 * one's from a fork, never one from acme/demo. The branch checked out, `work`, is #7's head, `next`
 * is #9's, and `me`'s fork's `feat` is #8's; each in `state`, into `main`. Asked about `7` or
 * `topic`, it answers with #7, as gh might. Asked for a base branch's settings, it prints `settings`,
 * as GitHub's answer, and exits with its status. What it was asked goes in `asked`, after the folder
 * it ran in and the git folder it was given.
 */
function fakeGh(state = 'OPEN', settings: Answer = NONE): { bin: string; asked: string } {
  const bin = fresh('bin');
  const asked = join(bin, 'asked');
  const [status, printed] = settings;
  writeFileSync(
    join(bin, 'settings'),
    typeof printed === 'string' ? printed : JSON.stringify(printed),
  );
  const view = (number: number, head: string, owner: string) =>
    `'{"url":"https://github.com/acme/demo/pull/${number}","state":"${state}","baseRefName":"main","headRefName":"${head}","headRepositoryOwner":{"login":"${owner}"}}'`;
  writeFileSync(
    join(bin, 'gh'),
    [
      '#!/bin/sh',
      `printf '%s|%s|%s\\n' "$(pwd -P)" "$GIT_DIR" "$*" >> '${asked}'`,
      'case "$*" in',
      `  'api graphql '*) cat '${join(bin, 'settings')}'; exit ${status} ;;`,
      `  'pr view --json ${FIELDS}') echo ${view(7, 'work', 'acme')} ;;`,
      `  *' -- work') echo ${view(7, 'work', 'acme')} ;;`,
      `  *' -- next') echo ${view(9, 'next', 'acme')} ;;`,
      `  *' -- me:feat') echo ${view(8, 'feat', 'me')} ;;`,
      // gh reads a number as a pull request's, and may find one by another name.
      `  *' -- 7') echo ${view(7, 'work', 'acme')} ;;`,
      `  *' -- topic') echo ${view(7, 'work', 'acme')} ;;`,
      '  *) echo "no pull requests found" >&2; exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'gh'), 0o755);
  return { bin, asked };
}

/** What `gh api graphql` exits with, and prints: GitHub's answer, or text that isn't one. */
type Answer = [status: number, printed: object | string];

/** GitHub's answer: what it found, and each thing it didn't. */
interface Said {
  data: object;
  errors: { type: string; path: string[]; message: string }[];
}

/**
 * GitHub's answer that a pull request's base branch has `folder` as `.lo` and `file` as its settings,
 * with an error for each that isn't there.
 */
function saidOf(folder: object | null, file: object | null): Said {
  const path = ['repository', 'pullRequest', 'baseRef', 'target'];
  const errors = Object.entries({ folder, file })
    .filter(([, entry]) => entry === null)
    .map(([name]) => ({ type: 'NOT_FOUND', path: [...path, name], message: 'Could not resolve' }));
  return {
    data: { repository: { pullRequest: { baseRef: { target: { folder, file } } } } },
    errors,
  };
}

/** That answer through gh, which fails with its errors. */
function settingsSaid(folder: object | null, file: object | null): Answer {
  const { data, errors } = saidOf(folder, file);
  return errors.length === 0 ? [0, { data }] : [1, { data, errors }];
}

/** A base branch with no `.lo`. */
const NONE = settingsSaid(null, null);

/** `NONE`, its errors changed by `change`. */
function noneWith(change: (errors: Said['errors']) => object[]): Answer {
  const { data, errors } = saidOf(null, null);
  return [1, { data, errors: change(errors) }];
}

/** A `.lo` that's a folder, as GitHub says it. */
const FOLDER = { mode: 0o040000, type: 'tree' };

/** A settings file with `text`, as GitHub says it. */
const fileSaid = (text: string | null, rest: object = {}) => ({
  mode: 0o100644,
  object: { text, isTruncated: false },
  ...rest,
});

/** A real clone of acme/demo, with `work` checked out and `me`'s fork as a remote. */
function realClone(): string {
  const top = clone();
  rmSync(join(top, '.git'), { recursive: true });
  repositoryOf(top, { 'a.txt': 'a\n' });
  git(top, 'checkout', '-q', '-b', 'work');
  git(top, 'remote', 'add', 'origin', 'https://github.com/acme/demo.git');
  git(top, 'remote', 'add', 'fork', 'git@github.com:me/demo.git');
  return top;
}

/** Runs the hook with `input` on its standard input, with `bin` first on the path. */
function run(input: string, bin: string, env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [HOOK], {
    input,
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: fresh('home'), ...tmpEnv(), ...env },
  });
}

/** Gives back every lock the clone at `top` keeps, as each writer would. */
function unlock(top: string): void {
  rmSync(join(top, '.git', 'lo-overview'), { recursive: true, force: true });
}

/** The pull request the hook asks the agent to write the overview of, if any. */
function answered(ran: ReturnType<typeof run>): string | undefined {
  expect(ran.status).toBe(0);
  expect(ran.stderr).toBe('');
  if (ran.stdout === '') return undefined;
  const said: string = JSON.parse(ran.stdout).hookSpecificOutput.additionalContext;
  return /write the overview of (\S+) for this push/.exec(said)?.[1];
}

/** What `gh` was asked, one line for each time: the folder it ran in, its git folder, and that. */
function askings(asked: string): string[][] {
  return readFileSync(asked, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split('|'));
}

/** What `gh` was asked to view, one line for each time. */
function views(asked: string): string[] {
  return askings(asked)
    .map(([, , args = '']) => args)
    .filter((args) => args.startsWith('pr view'))
    .map((args) => args.replace(`pr view --json ${FIELDS}`, 'view'));
}

describe('the hook, run as a script', () => {
  test('asks gh for the open pull request of the branch checked out, by what gh reads of it', () => {
    const { bin, asked } = fakeGh();
    const top = realClone();
    for (const command of ['git push', 'git push -u origin work', 'git push origin HEAD']) {
      expect(answered(run(JSON.stringify(claudeInput(command, top)), bin))).toBe(
        'https://github.com/acme/demo/pull/7',
      );
      unlock(top);
    }
    expect(views(asked)).toEqual(['view', 'view', 'view']);
  });

  test('asks for another branch by its name when it went to the repository gh looks in', () => {
    const { bin, asked } = fakeGh();
    const top = realClone();
    expect(answered(run(JSON.stringify(claudeInput('git push origin local:next', top)), bin))).toBe(
      'https://github.com/acme/demo/pull/9',
    );
    expect(views(asked)).toEqual(['view -- next']);
  });

  test('asks for a fork’s branch by the fork’s owner, as gh matches only so', () => {
    const { bin, asked } = fakeGh();
    const top = realClone();
    expect(answered(run(JSON.stringify(claudeInput('git push fork feat', top)), bin))).toBe(
      'https://github.com/acme/demo/pull/8',
    );
    // A pull request opened from the fork, by its owner, and one from acme/demo's own branch.
    unlock(top);
    const created = claudeInput('gh pr create --head me:feat --fill', top, '');
    expect(answered(run(JSON.stringify(created), bin))).toBe('https://github.com/acme/demo/pull/8');
    unlock(top);
    const own = claudeInput('gh pr create --head acme:next --fill', top, '');
    expect(answered(run(JSON.stringify(own), bin))).toBe('https://github.com/acme/demo/pull/9');
    expect(views(asked)).toEqual(['view -- me:feat', 'view -- me:feat', 'view -- next']);
  });

  test('looks where gh would: GH_REPO, then the default set, then upstream before origin', () => {
    const { bin, asked } = fakeGh();
    const top = realClone();
    const push = JSON.stringify(claudeInput('git push origin local:next', top));
    // acme/demo is the fork when me/demo is the repository gh looks in.
    run(push, bin, { GH_REPO: 'me/demo' });
    unlock(top);
    git(top, 'config', 'remote.fork.gh-resolved', 'base');
    run(push, bin);
    unlock(top);
    git(top, 'config', '--unset', 'remote.fork.gh-resolved');
    git(top, 'remote', 'add', 'upstream', 'https://github.com/me/demo');
    run(push, bin);
    expect(views(asked)).toEqual(['view -- acme:next', 'view -- acme:next', 'view -- acme:next']);
  });

  test('takes no pull request whose head isn’t the branch pushed', () => {
    const { bin, asked } = fakeGh();
    const top = realClone();
    // A branch named `7`, which gh would read as #7: never asked about by its name alone.
    expect(
      answered(run(JSON.stringify(claudeInput('git push origin 7', top)), bin)),
    ).toBeUndefined();
    expect(existsSync(asked)).toBe(false);
    // One gh finds by another name, #7 for `topic`, isn't taken.
    expect(
      answered(run(JSON.stringify(claudeInput('git push origin work:topic', top)), bin)),
    ).toBeUndefined();
    expect(views(asked)).toEqual(['view -- topic']);
  });

  test('says nothing where the branch gh says it merges into has turned it off', () => {
    const { bin } = fakeGh();
    const top = realClone();
    const push = JSON.stringify(claudeInput('git push', top));
    fetched(top, 'other', '{ "overview.auto": false }');
    git(top, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/other');
    fetched(top, 'main', '{ "overview.auto": false }');
    expect(answered(run(push, bin))).toBeUndefined();
    fetched(top, 'main', '{}');
    expect(answered(run(push, bin))).toBe('https://github.com/acme/demo/pull/7');
  });

  test('asks gh for the settings of the branch merged into, where the clone hasn’t it', () => {
    const { bin, asked } = fakeGh();
    const top = realClone();
    const push = JSON.stringify(claudeInput('git push', top));
    expect(answered(run(push, bin))).toBe('https://github.com/acme/demo/pull/7');
    const [, settings] = askings(asked).map(([, , args = '']) => args);
    expect(settings).toMatch(/^api graphql --hostname github\.com -f query=query\(/);
    expect(settings).toMatch(/ -f owner=acme -f repo=demo -F number=7$/);
    expect(askings(asked)).toHaveLength(2);
    // Not where it has.
    unlock(top);
    fetched(top, 'main', '{}');
    expect(answered(run(push, bin))).toBe('https://github.com/acme/demo/pull/7');
    expect(askings(asked)).toHaveLength(3);
  });

  test('starts nothing where GitHub says they’re off, or can’t say', () => {
    const top = realClone();
    const push = JSON.stringify(claudeInput('git push', top));
    const off = '{ "overview.auto": false }';
    const cases: [string, boolean, Answer][] = [
      ['no folder', true, NONE],
      ['no file', true, settingsSaid(FOLDER, null)],
      ['on', true, settingsSaid(FOLDER, fileSaid('{ "overview.auto": true }'))],
      ['not JSON', true, settingsSaid(FOLDER, fileSaid('off'))],
      ['off', false, settingsSaid(FOLDER, fileSaid(off))],
      ['a link', false, settingsSaid(FOLDER, fileSaid('../x.json', { mode: 0o120000 }))],
      ['a linked folder', false, settingsSaid({ mode: 0o120000, type: 'blob' }, null)],
      [
        'cut short',
        false,
        settingsSaid(FOLDER, fileSaid('{}', { object: { text: '{}', isTruncated: true } })),
      ],
      ['not text', false, settingsSaid(FOLDER, fileSaid(null))],
      ['a folder', false, settingsSaid(FOLDER, { mode: 0o040000, object: {} })],
      ['no pull request', false, [1, { data: { repository: { pullRequest: null } }, errors: [] }]],
      ['no branch', false, [0, { data: { repository: { pullRequest: { baseRef: null } } } }]],
      [
        'no commit',
        false,
        [0, { data: { repository: { pullRequest: { baseRef: { target: {} } } } } }],
      ],
      ['nulls with no reason', false, [0, { data: saidOf(null, null).data }]],
      ['a null with no reason', false, [0, { data: saidOf(FOLDER, null).data }]],
      [
        'another error',
        false,
        noneWith((errors) => [...errors, { type: 'FORBIDDEN', path: ['repository'] }]),
      ],
      [
        'nulls for another reason',
        false,
        noneWith((errors) => errors.map((each) => ({ ...each, type: 'TIMEOUT' }))),
      ],
      ['not signed in', false, [4, 'To get started with GitHub CLI, please run: gh auth login']],
      ['nothing', false, [0, '']],
      ['null', false, [0, 'null']],
    ];
    for (const [name, starts, settings] of cases) {
      const { bin } = fakeGh('OPEN', settings);
      expect({ name, answer: answered(run(push, bin)) }).toEqual({
        name,
        answer: starts ? 'https://github.com/acme/demo/pull/7' : undefined,
      });
      unlock(top);
    }
  });

  test('runs git and gh outside the tree, gh given the clone’s git folder', () => {
    const { bin, asked } = fakeGh();
    const ran = join(bin, 'ran');
    const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(bin, 'git'), `#!/bin/sh\npwd -P >> '${ran}'\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const top = realClone();
    const tree = join(fresh('tree'), 'tree');
    git(top, 'worktree', 'add', '-q', '--detach', tree);
    git(tree, 'checkout', '-q', '-b', 'next');
    mkdirSync(join(tree, '.claude', 'skills', 'lo-overview'), { recursive: true });
    writeFileSync(join(tree, '.claude', 'skills', 'lo-overview', 'SKILL.md'), '---\n---\n');
    mkdirSync(join(top, 'src'));
    git(top, 'checkout', '-q', 'work');
    const start = (command: string, cwd: string) =>
      spawnSync(process.execPath, [HOOK], {
        cwd,
        input: JSON.stringify(claudeInput(command, cwd)),
        encoding: 'utf8',
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: fresh('home'), ...tmpEnv() },
      });
    expect(answered(start('git push', join(top, 'src')))).toBe(
      'https://github.com/acme/demo/pull/7',
    );
    start('git push', tree);
    const own = join(realpathSync(top), '.git');
    expect(askings(asked).map(([cwd, dir]) => [cwd, dir])).toEqual([
      ['/', own],
      ['/', ''],
      ['/', join(own, 'worktrees', 'tree')],
    ]);
    expect(new Set(readFileSync(ran, 'utf8').trim().split('\n'))).toEqual(new Set(['/']));
  });

  test('says nothing for a closed pull request, a branch that reads as an option, or bad input', () => {
    const { bin, asked } = fakeGh('MERGED');
    const top = realClone();
    for (const input of [
      JSON.stringify(claudeInput('git push', top)),
      JSON.stringify(claudeInput('git push origin -- -web', top)),
      'not JSON',
      '',
    ]) {
      const { status, stdout, stderr } = run(input, bin);
      expect({ input, status, stdout, stderr }).toEqual({
        input,
        status: 0,
        stdout: '',
        stderr: '',
      });
    }
    // `-web` was never handed to gh.
    expect(views(asked)).toEqual(['view']);
  });
});
