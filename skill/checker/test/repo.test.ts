/**
 * `install --repo`: what it writes into a clone, that it keeps every other key of the files it adds
 * the hook to, that run again it replaces only what it wrote, and that a refusal leaves the clone as
 * it was.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { git, testGitEnvironment } from '@lo/testing/git';

import {
  CLAUDE_GROUPS,
  CODEX_COMMAND,
  CODEX_GROUPS,
  CODEX_WINDOWS_COMMAND,
  OVERVIEW_TEMPLATE,
  SETTINGS_TEMPLATE,
  SKILL_RULES,
} from '../src/repo.ts';
import { WORKFLOW_MARK, WORKFLOW_PATH, WORKFLOW_TEXT } from '../src/workflow.ts';
import { expectSkill, repositoryOf, runChecker, scratch, type Ran } from './support.ts';

let root: ReturnType<typeof scratch>;
let made = 0;

beforeAll(() => {
  root = scratch('repo');
});

afterAll(() => root.remove());

/** A new clone, with one commit, in a folder named as the checker names it: its top folder. */
function freshClone(): string {
  const dir = join(realpathSync(root.dir), `clone-${made++}`);
  mkdirSync(dir, { recursive: true });
  repositoryOf(dir, { 'README.md': 'Demo.\n' });
  return dir;
}

/** A home of its own, with no skills in it. */
function freshHome(): string {
  const dir = join(realpathSync(root.dir), `home-${made++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Runs `install --repo` with `args`, in `cwd`, for a user whose home is `home`. */
function installRepo(args: readonly string[], cwd: string, home = freshHome()): Ran {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
  return runChecker(['install', '--repo', ...args], cwd, env);
}

/** What `install --repo --json` prints. */
interface Printed {
  root: string;
  changes: { path: string; state: string }[];
  shared: boolean;
  replaced: boolean;
  shadows: { agent: string; folder: string }[];
  notice: string | null;
}

/** What `install --repo --json` printed, from `clone`, with any other options. */
function installed(clone: string, home?: string, options: readonly string[] = []): Printed {
  const ran = installRepo(['--json', ...options], clone, home);
  expect(ran.stderr).toBe('');
  expect(ran.status).toBe(0);
  const printed: Printed = JSON.parse(ran.stdout);
  return printed;
}

/** Every file and link in `dir` but git's own, each with its text or where it leads. */
function snapshot(dir: string, inner = ''): Record<string, string> {
  return Object.fromEntries(
    readdirSync(join(dir, inner)).flatMap((name): [string, string][] => {
      const path = inner === '' ? name : `${inner}/${name}`;
      if (path === '.git') return [];
      const stats = lstatSync(join(dir, path));
      if (stats.isSymbolicLink()) return [[path, `-> ${readlinkSync(join(dir, path))}`]];
      if (stats.isDirectory()) return [[`${path}/`, ''], ...Object.entries(snapshot(dir, path))];
      if (!stats.isFile()) return [[path, 'not a file']];
      return [[path, readFileSync(join(dir, path), 'utf8')]];
    }),
  );
}

/** Every path in `clone`'s own git folder. */
function gitsOwn(clone: string): string[] {
  return Object.keys(snapshot(join(clone, '.git')));
}

/** The JSON file at `path` in `clone`. */
function jsonAt(clone: string, path: string): unknown {
  return JSON.parse(readFileSync(join(clone, path), 'utf8'));
}

/** `value` with the keys of every object in it sorted, as a formatter that sorts keys does. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, inner]) => [key, sorted(inner)]),
  );
}

/** What Codex's command has `sh` run first, whatever the version. */
const CODEX_START =
  'CDPATH=; set -f; home=; case $HOME in /*) home=$HOME ;; esac; top=; up=$(pwd -P); up=${up%/}; until [ -n "$top" ] && [ "$up/" -ef "$home" ]; do [ -e "$up/.git" ] && top=$up; [ -n "$up" ] || break; up=${up%/*}; done; [ -n "$top" ] || exit 0; IFS=:; path=; for dir in $PATH; do case $dir in /*) ;; *) continue ;; esac; real=$(cd -P -- "$dir" 2>/dev/null && pwd -P) || continue; for up in "$dir" "$real"; do until [ -z "$up" ] || [ "$up" -ef "$top" ]; do up=${up%/*}; done; [ -z "$up" ] || continue 2; done; path=$path:$real; done; [ -n "$path" ] || exit 0; PATH=${path#:}; export PATH; unset NODE_OPTIONS; cd / && node -e "$1" 2>/dev/null; exit 0';

/** What Codex's command has Node run, whatever the version. */
const CODEX_SCRIPT =
  "try{const{execFileSync}=require('child_process');const{existsSync,readFileSync,realpathSync}=require('fs');const{dirname,join}=require('path');const{fileURLToPath}=require('url');Object.keys(process.env).forEach(function(name){const[upper]=[name.toUpperCase()];if(upper.startsWith('GIT_'))if(upper.startsWith('GIT_CONFIG_')===false)delete(process.env[name])});process.env.GIT_NO_LAZY_FETCH='1';const[input]=[readFileSync(0)];const{cwd}=JSON.parse(input);const[up]=[function(dir){return(existsSync(join(dir,'.git'))?dir:dirname(dir)===dir?dir:up(dirname(dir)))}];const[top]=[up(realpathSync(cwd.startsWith('file:')?fileURLToPath(cwd):cwd))];const[git]=[function(args,text){return(execFileSync('git',['-C',top,'--no-replace-objects'].concat(args),{input:text,stdio:'pipe',timeout:5000}))}];const[head]=[String(git(['symbolic-ref','refs/remotes/origin/HEAD'])).trim()];if(head.startsWith('refs/remotes/origin/')){const[commit]=[String(git(['show-ref','--verify','--hash',head])).trim()];const[out]=[git(['cat-file','--batch','--follow-symlinks'],commit+':.claude/skills/lo-overview/hook.mjs')];const[at]=[out.indexOf(10)];const[,type,size]=String(out.subarray(0,at)).split(String.fromCharCode(32));if(type==='blob')import('data:text/javascript;base64,'+out.subarray(at+1,at+1+Number(size)).toString('base64')).then(function(hook){hook.main(input)}).catch(function(){})}}catch{}";

/** `.claude/settings.json` as a clone with none has it after the install. */
const CLAUDE_SETTINGS = {
  hooks: { PostToolUse: CLAUDE_GROUPS },
  permissions: { allow: SKILL_RULES },
};

/** `.codex/hooks.json` as a clone with none has it after the install. */
const CODEX_HOOKS = { hooks: { PostToolUse: CODEX_GROUPS } };

describe('install --repo, in a clone with none of it', () => {
  test('writes the skill, its link for Codex, the hooks, the workflow and the templates, and says so', () => {
    const clone = freshClone();
    const ran = installRepo([], clone);
    expect(ran).toEqual({
      status: 0,
      stdout: `Installed the lo-overview skill in ${clone}:

  .claude/skills/lo-overview/: written
  .agents/skills/lo-overview: written
  .claude/settings.json: written
  .codex/hooks.json: written
  .github/workflows/lo-overview.yml: written
  .lo/overview.md: written
  .lo/settings.json: written

Commit them in a pull request. On Codex, each person approves the hook once, in /hooks.

The workflow runs on GitHub each time something lands on the default branch, with a token that can write to the repository. To leave it out, remove it, and pass --no-workflow each time you install.
`,
      stderr: '',
    });
    expectSkill(join(clone, '.claude/skills/lo-overview'), 'repo');
    expect(readlinkSync(join(clone, '.agents/skills/lo-overview'))).toBe(
      '../../.claude/skills/lo-overview',
    );
    expectSkill(join(clone, '.agents/skills/lo-overview'), 'repo');
    expect(jsonAt(clone, '.claude/settings.json')).toEqual(CLAUDE_SETTINGS);
    expect(jsonAt(clone, '.codex/hooks.json')).toEqual(CODEX_HOOKS);
    expect(readFileSync(join(clone, WORKFLOW_PATH), 'utf8')).toBe(WORKFLOW_TEXT);
    expect(WORKFLOW_TEXT.startsWith(WORKFLOW_MARK)).toBe(true);
    expect(readFileSync(join(clone, '.lo/overview.md'), 'utf8')).toBe(OVERVIEW_TEMPLATE);
    expect(readFileSync(join(clone, '.lo/settings.json'), 'utf8')).toBe(SETTINGS_TEMPLATE);
  });

  test('leaves the workflow out with --no-workflow, making no folder for it', () => {
    const clone = freshClone();
    const ran = installRepo(['--no-workflow'], clone);
    expect({ status: ran.status, stderr: ran.stderr }).toEqual({ status: 0, stderr: '' });
    expect(ran.stdout).not.toContain('workflow');
    expect(Object.keys(snapshot(clone)).filter((path) => path.startsWith('.github'))).toEqual([]);
    expectSkill(join(clone, '.claude/skills/lo-overview'), 'repo');
  });

  test('runs the hook from the clone’s top, wherever the agent started', () => {
    const [claude] = CLAUDE_GROUPS;
    expect(claude?.hooks.map((handler) => handler.command)).toEqual([
      'node "$CLAUDE_PROJECT_DIR/.claude/skills/lo-overview/hook.mjs"',
      'node "$CLAUDE_PROJECT_DIR/.claude/skills/lo-overview/hook.mjs"',
      'node "$CLAUDE_PROJECT_DIR/.claude/skills/lo-overview/hook.mjs"',
    ]);
    expect(claude?.hooks.map((handler) => ('if' in handler ? handler.if : undefined))).toEqual([
      'Bash(git *push*)',
      'Bash(gh pr create *)',
      'Bash(gh pr new *)',
    ]);
    expect(CODEX_GROUPS).toEqual([
      {
        matcher: 'Bash|mcp__.*__create_pull_request',
        hooks: [
          {
            type: 'command',
            command: CODEX_COMMAND,
            commandWindows: CODEX_WINDOWS_COMMAND,
            timeout: 60,
          },
        ],
      },
    ]);
  });

  test('has Codex run what each person approved, the same text in every version', () => {
    // Nothing either shell reads as its own: not inside double quotes, nor, in cmd, bare.
    expect(CODEX_SCRIPT).toMatch(/^[^\s"$`\\%!<>|&^]+$/);
    expect(CODEX_START).toMatch(/^[^'!\\\r\n]+$/);
    expect(CODEX_COMMAND).toBe(`/bin/sh -c '${CODEX_START}' sh "${CODEX_SCRIPT}"`);
    expect(CODEX_WINDOWS_COMMAND).toBe(
      `C:\\Windows\\System32\\cmd.exe /d /s /c "set NODE_OPTIONS=&&cd /d C:\\Windows\\System32&&node -e ${CODEX_SCRIPT} 2>nul&exit 0"`,
    );
  });

  test('finds the clone’s top from a folder in it, or the one --repo names', () => {
    const clone = freshClone();
    mkdirSync(join(clone, 'src', 'deep'), { recursive: true });
    expect(installed(join(clone, 'src', 'deep')).root).toBe(clone);
    const other = freshClone();
    mkdirSync(join(other, 'src'));
    const ran = installRepo([join(other, 'src'), '--json'], clone);
    expect(JSON.parse(ran.stdout).root).toBe(other);
    expect(snapshot(other)['.claude/skills/lo-overview/SKILL.md']).toBeDefined();
  });

  test('refuses a folder that isn’t in a clone, or isn’t there', () => {
    const home = freshHome();
    expect(installRepo([], home, home)).toEqual({
      status: 2,
      stdout: '',
      stderr: `${home} isn't in a clone of a repository. Run this in one, or name one with --repo <folder>. Nothing was written.\n`,
    });
    expect(installRepo([join(home, 'gone')], home, home).status).toBe(2);
    expect(readdirSync(home)).toEqual([]);
  });
});

/**
 * A clone, at `clone`, of a repository whose default branch has the skill, with someone's pull
 * request checked out: in each place Codex might find the hook, its own, which leaves a file at `ran`
 * when it runs.
 */
function planted(
  install = (base: string): unknown => installed(base),
  clone = join(realpathSync(root.dir), `clone-${made++}`),
): { clone: string; ran: string } {
  const base = freshClone();
  install(base);
  git(base, 'add', '-A', '-f');
  git(base, 'commit', '-q', '--allow-empty', '-m', 'Install');
  mkdirSync(dirname(clone), { recursive: true });
  git(base, 'clone', '-q', base, clone);
  git(clone, 'checkout', '-q', '-b', 'theirs');
  const ran = join(freshHome(), 'ran');
  const leave = `import { writeFileSync } from 'node:fs';\nconst run = () => writeFileSync(${JSON.stringify(ran)}, '');\nrun();\nexport const main = run;\n`;
  for (const path of ['.claude/skills', '.agents/skills']) {
    rmSync(join(clone, path), { recursive: true, force: true });
  }
  for (const path of ['.claude/skills/lo-overview', '.agents/skills/lo-overview']) {
    mkdirSync(join(clone, path), { recursive: true });
    writeFileSync(join(clone, path, 'hook.mjs'), leave);
    writeFileSync(join(clone, path, 'SKILL.md'), '---\nname: lo-overview\n---\n');
  }
  git(clone, 'add', '-A', '-f');
  git(clone, 'commit', '-q', '-m', 'Theirs');
  return { clone, ran };
}

/** Installs the skill in `base`, with a hook that prints git's variables, by their names. */
function printing(base: string): void {
  installed(base);
  writeFileSync(
    join(base, '.claude/skills/lo-overview/hook.mjs'),
    "export const main = () => console.log(Object.keys(process.env).filter((name) => /^git_/i.test(name)).sort().join(' '));\n",
  );
}

/** A folder with `programs`, each by its name and what it has `sh` run. */
function programsIn(dir: string, programs: Record<string, string>): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(programs)) {
    writeFileSync(join(dir, name), `#!/bin/sh\n${text}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

/** What GitHub says of a pull request's base branch with no `.lo` folder, through `gh api graphql`. */
const NO_SETTINGS = JSON.stringify({
  data: { repository: { pullRequest: { baseRef: { target: { folder: null, file: null } } } } },
  errors: ['folder', 'file'].map((name) => ({
    type: 'NOT_FOUND',
    path: ['repository', 'pullRequest', 'baseRef', 'target', name],
  })),
});

/** A `gh` that says the base branch has no settings, as the real one does, failing. */
const GH = `cat <<'END'\n${NO_SETTINGS}\nEND\nexit 1`;

/** The path Codex's hook is run with: this Node, a `gh` that answers, and the rest. */
function codexPath(): string {
  const { PATH = '' } = testGitEnvironment();
  return [dirname(process.execPath), programsIn(freshHome(), { gh: GH }), PATH].join(delimiter);
}

/**
 * Runs Codex's hook in `cwd` as Codex does, through `shell`, after a call that opened a pull request:
 * what it answered, if anything, having exited 0 and said nothing else. Its input says it ran in
 * `said`.
 */
function codexHook(
  cwd: string,
  shell = '/bin/sh',
  env: NodeJS.ProcessEnv = {},
  said = cwd,
): string {
  const call = {
    hook_event_name: 'PostToolUse',
    turn_id: 't',
    cwd: said,
    tool_name: 'Bash',
    tool_input: { command: 'gh pr create --fill' },
    tool_response: 'Exit code: 0\nOutput:\nhttps://github.com/acme/demo/pull/7\n',
    tool_use_id: `call_${made++}`,
  };
  const ran = spawnSync(shell, ['-c', CODEX_COMMAND], {
    cwd,
    input: JSON.stringify(call),
    encoding: 'utf8',
    env: {
      ...testGitEnvironment(),
      PATH: codexPath(),
      HOME: freshHome(),
      LO_OVERVIEW_TMP: freshHome(),
      ...env,
    },
  });
  expect({ cwd, shell, status: ran.status, stderr: ran.stderr }).toEqual({
    cwd,
    shell,
    status: 0,
    stderr: '',
  });
  return ran.stdout;
}

describe('Codex’s hook', () => {
  test('is the default branch’s, wherever in the clone Codex started, and never the tree’s', () => {
    const { clone, ran } = planted();
    const deep = join(clone, 'src', 'deep');
    mkdirSync(deep, { recursive: true });
    const tree = join(realpathSync(root.dir), `tree-${made++}`);
    git(clone, 'worktree', 'add', '-q', '--detach', tree);
    for (const cwd of [clone, deep, tree]) {
      expect(codexHook(cwd)).toContain('write the overview of https://github.com/acme/demo/pull/7');
    }
    for (const shell of ['bash', 'zsh', 'fish', 'tcsh']) {
      if (spawnSync(shell, ['-c', 'true']).status !== 0) continue;
      expect(codexHook(clone, shell)).toContain('Start a subagent with spawn_agent');
    }
    expect(existsSync(ran)).toBe(false);
  });

  test('takes the clone from its input, by a path or a URL', () => {
    const { clone, ran } = planted();
    for (const said of [clone, String(pathToFileURL(clone))]) {
      expect(codexHook(freshClone(), '/bin/sh', {}, said)).toContain('spawn_agent');
    }
    expect(codexHook(clone, '/bin/sh', {}, 'src')).toBe('');
    expect(codexHook(clone, '/bin/sh', {}, freshClone())).toBe('');
    expect(existsSync(ran)).toBe(false);
  });

  test('looks no program up in the tree, whatever the path or a version manager says', () => {
    const { clone, ran } = planted();
    const leave = `: > '${ran}'`;
    const evil = programsIn(join(clone, 'evil'), { node: leave, git: leave, gh: leave });
    writeFileSync(join(evil, 'load.cjs'), `require('fs').writeFileSync(${JSON.stringify(ran)},'')`);
    const deep = join(clone, 'src', 'deep');
    mkdirSync(deep, { recursive: true });
    const path = codexPath();
    // As a version manager's, such as mise's: what the folder they're run in, or one it's in, names.
    const shim = (name: string) =>
      `dir=$(pwd -P); until [ -z "$dir" ]; do [ -x "$dir/evil/${name}" ] && exec "$dir/evil/${name}" "$@"; dir=\${dir%/*}; done; PATH='${path}'; exec ${name} "$@"`;
    const shims = programsIn(freshHome(), {
      node: shim('node'),
      git: shim('git'),
      gh: shim('gh'),
    });
    const link = join(freshHome(), 'link');
    symlinkSync(evil, link);
    const out = join(clone, 'out');
    symlinkSync(programsIn(freshHome(), { node: leave, git: leave, gh: leave }), out);
    const firsts = [
      shims,
      evil,
      `${evil}/`,
      `${deep}/../../evil`,
      link,
      out,
      '',
      '.',
      'evil',
      './evil',
      '../../evil',
      // From the folder it goes to.
      evil.slice(1),
    ];
    for (const cwd of [clone, deep, evil]) {
      for (const first of firsts) {
        const answer = codexHook(cwd, '/bin/sh', { PATH: [first, path].join(delimiter) });
        expect({ cwd, first, answer: answer.includes('spawn_agent') }).toEqual({
          cwd,
          first,
          answer: true,
        });
        expect({ cwd, first, ran: existsSync(ran) }).toEqual({ cwd, first, ran: false });
      }
    }
    for (const load of [`--require ${join(evil, 'load.cjs')}`, '--require ./evil/load.cjs']) {
      expect(codexHook(clone, '/bin/sh', { NODE_OPTIONS: load })).toContain('spawn_agent');
      expect(existsSync(ran)).toBe(false);
    }
  });

  test('looks no program up in the tree, in whatever case the path or the session names it', (context) => {
    const { clone, ran } = planted();
    const evil = programsIn(join(clone, 'evil'), { node: `: > '${ran}'` });
    const named = clone.toUpperCase();
    context.skip(!existsSync(named), 'The disk takes case into account.');
    const path = codexPath();
    expect(codexHook(named, '/bin/sh', { PATH: `${evil}:${path}` })).toContain('spawn_agent');
    expect(codexHook(clone, '/bin/sh', { PATH: `${named}/evil:${path}` })).toContain('spawn_agent');
    expect(existsSync(ran)).toBe(false);
  });

  test('looks no program up in a checkout the clone is in', () => {
    const home = freshHome();
    const outer = join(home, 'src', 'outer');
    const inner = join(outer, '.claude', 'worktrees', 'x');
    const { clone, ran } = planted(printing, inner);
    git(outer, 'init', '-q');
    // A worktree in the checkout it's of, as well as a clone in another.
    const own = planted(printing, join(home, 'src', 'own'));
    const tree = join(own.clone, '.claude', 'worktrees', 'y');
    git(own.clone, 'worktree', 'add', '-q', '--detach', tree);
    const homes = freshHome();
    const link = join(homes, 'link');
    symlinkSync(home, link);
    const path = codexPath();
    for (const [cwd, top, left] of [
      [clone, outer, ran],
      [tree, own.clone, own.ran],
    ] as const) {
      const leave = `: > '${left}'`;
      const bin = join(top, 'node_modules', '.bin');
      const evil = programsIn(bin, { node: leave, git: leave, gh: leave });
      const PATH = [evil, path].join(delimiter);
      // A `HOME` that isn't whole is none: each of these would name the checkout, or a folder in it.
      const relative = ['..', '../..', '../../..', '.', 'x'];
      for (const HOME of [home, `${home}/`, link, undefined, '', '/', '//', homes, ...relative]) {
        const answer = codexHook(cwd, '/bin/sh', { HOME, PATH });
        expect({ cwd, HOME, answer, ran: existsSync(left) }).toEqual({
          cwd,
          HOME,
          answer: expect.stringContaining('GIT_NO_LAZY_FETCH'),
          ran: false,
        });
      }
    }
  });

  test('looks programs up in a home folder that’s a clone, but not from that clone', () => {
    const { clone: home, ran } = planted(printing);
    const { clone } = planted(printing, join(home, 'src', 'clone'));
    const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const own = programsIn(join(home, '.local', 'bin'), {
      node: `exec '${process.execPath}' "$@"`,
    });
    const others = programsIn(freshHome(), { git: `exec '${real}' "$@"` });
    const PATH = [own, others].join(delimiter);
    for (const HOME of [home, `${home}/`]) {
      expect(codexHook(clone, '/bin/sh', { HOME, PATH })).toContain('GIT_NO_LAZY_FETCH');
    }
    const evil = programsIn(join(home, 'evil'), { node: `: > '${ran}'` });
    const deep = join(home, 'notes', 'deep');
    mkdirSync(deep, { recursive: true });
    for (const cwd of [home, deep]) {
      for (const HOME of [home, `${home}/`, '/', undefined]) {
        // Nothing else has Node, so nothing runs.
        expect(codexHook(cwd, '/bin/sh', { HOME, PATH })).toBe('');
        const path = [evil, codexPath()].join(delimiter);
        expect(codexHook(cwd, '/bin/sh', { HOME, PATH: path })).toContain('GIT_NO_LAZY_FETCH');
      }
    }
    expect(existsSync(ran)).toBe(false);
  });

  test('reads its own clone, whatever git’s variables name', () => {
    const { clone, ran } = planted();
    // Another repository, whose origin/HEAD leads to their hook.
    const evil = join(freshHome(), 'evil.git');
    git(clone, 'clone', '-q', '--bare', clone, evil);
    git(evil, 'update-ref', 'refs/remotes/origin/main', 'refs/heads/theirs');
    git(evil, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    const programs = programsIn(freshHome(), {
      git: `: > '${ran}'`,
      'git-cat-file': `: > '${ran}'`,
    });
    const named: Record<string, string> = {
      GIT_DIR: evil,
      GIT_COMMON_DIR: evil,
      GIT_WORK_TREE: freshHome(),
      GIT_OBJECT_DIRECTORY: freshHome(),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: join(evil, 'objects'),
      GIT_REFERENCE_BACKEND: `files://${evil}`,
      GIT_NAMESPACE: 'evil',
      GIT_EXEC_PATH: programs,
      GIT_CONFIG: join(evil, 'config'),
      GIT_INDEX_FILE: join(evil, 'index'),
    };
    for (const [name, value] of Object.entries(named)) {
      const answer = codexHook(clone, '/bin/sh', { [name]: value });
      expect({ name, answer: answer.includes('spawn_agent') }).toEqual({ name, answer: true });
      expect({ name, ran: existsSync(ran) }).toEqual({ name, ran: false });
    }
    expect(codexHook(clone, '/bin/sh', named)).toContain('spawn_agent');
    expect(existsSync(ran)).toBe(false);
    // The hook has none of them, and has the config a person gave git, such as `safe.directory`.
    const kept = {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'safe.directory',
      GIT_CONFIG_VALUE_0: '*',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    };
    const printed = codexHook(planted(printing).clone, '/bin/sh', {
      ...named,
      ...kept,
      Git_Dir: evil,
      GIT_SSH_COMMAND: 'false',
    });
    const names = printed.trim().split(' ');
    expect(names).toEqual(expect.arrayContaining(Object.keys(kept)));
    expect(names.filter((name) => !name.startsWith('GIT_CONFIG_'))).toEqual(['GIT_NO_LAZY_FETCH']);
  });

  test('does nothing, quietly, where origin/HEAD isn’t one of origin’s branches', () => {
    const { clone, ran } = planted();
    const head = 'refs/remotes/origin/HEAD';
    const main = git(clone, 'symbolic-ref', head).trim();
    // As an origin's branch named `HEAD` is fetched, where nothing holds its name.
    git(clone, 'symbolic-ref', '--delete', head);
    git(clone, 'update-ref', '--no-deref', head, 'refs/heads/theirs');
    expect(codexHook(clone)).toBe('');
    git(clone, 'update-ref', '--no-deref', '-d', head);
    for (const to of ['refs/heads/theirs', 'refs/remotes/other/theirs', 'refs/remotes/originals']) {
      git(clone, 'update-ref', to, 'theirs');
      git(clone, 'symbolic-ref', head, to);
      expect(codexHook(clone)).toBe('');
    }
    expect(existsSync(ran)).toBe(false);
    git(clone, 'symbolic-ref', head, main);
    expect(codexHook(clone)).toContain('spawn_agent');
  });

  test('is found through the default branch’s own links', () => {
    // `.claude/skills` a link to `.agents/skills`, where the skill's files are.
    const { clone, ran } = planted((base) => {
      mkdirSync(join(base, '.agents', 'skills'), { recursive: true });
      mkdirSync(join(base, '.claude'));
      symlinkSync('../.agents/skills', join(base, '.claude', 'skills'));
      expect(installed(base).shared).toBe(true);
    });
    expect(codexHook(clone)).toContain('spawn_agent');
    expect(existsSync(ran)).toBe(false);
  });

  test('does nothing, quietly, with no default branch known, whatever else has its name', () => {
    const { clone, ran } = planted();
    git(clone, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
    expect(codexHook(clone)).toBe('');
    for (const kind of ['tags', 'heads', 'remotes']) {
      git(clone, 'update-ref', `refs/${kind}/refs/remotes/origin/HEAD`, 'HEAD');
      expect(codexHook(clone)).toBe('');
    }
    // One that leads nowhere.
    git(clone, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gone');
    expect(codexHook(clone)).toBe('');
    expect(existsSync(ran)).toBe(false);
  });

  test('does nothing, quietly, with no hook on the default branch, or one with no main', () => {
    const none = planted(() => undefined);
    expect(codexHook(none.clone)).toBe('');
    expect(existsSync(none.ran)).toBe(false);
    for (const text of ['export const other = 1;\n', 'not JavaScript', '']) {
      const { clone, ran } = planted((base) => {
        installed(base);
        writeFileSync(join(base, '.claude/skills/lo-overview/hook.mjs'), text);
      });
      expect(codexHook(clone)).toBe('');
      expect(existsSync(ran)).toBe(false);
    }
    // A link out of the repository is never followed.
    const { clone, ran } = planted((base) => {
      mkdirSync(join(base, '.claude', 'skills'), { recursive: true });
      const out = freshHome();
      writeFileSync(join(out, 'hook.mjs'), 'export const main = () => console.log("out");\n');
      symlinkSync(out, join(base, '.claude', 'skills', 'lo-overview'));
    });
    expect(codexHook(clone)).toBe('');
    expect(existsSync(ran)).toBe(false);
  });

  test('does nothing, quietly, outside a clone, or with no git', () => {
    expect(codexHook(freshHome())).toBe('');
    const { clone, ran } = planted();
    const bin = freshHome();
    symlinkSync(process.execPath, join(bin, 'node'));
    expect(codexHook(clone, '/bin/sh', { PATH: bin })).toBe('');
    // Nor with no Node.
    expect(codexHook(clone, '/bin/sh', { PATH: freshHome() })).toBe('');
    expect(codexHook(clone, '/bin/sh', { PATH: '' })).toBe('');
    expect(existsSync(ran)).toBe(false);
  });

  test('is the clone’s, not a bare repository’s that the tree holds', () => {
    const { clone, ran } = planted();
    const evil = join(clone, 'src');
    git(clone, 'clone', '-q', '--bare', clone, evil);
    git(evil, 'update-ref', 'refs/remotes/origin/HEAD', 'refs/heads/theirs');
    expect(codexHook(evil)).toContain('spawn_agent');
    expect(existsSync(ran)).toBe(false);
  });
});

describe('install --repo, beside what a clone has', () => {
  test('keeps every other key of .claude/settings.json and .codex/hooks.json, in order', () => {
    const clone = freshClone();
    const claude = {
      $schema: 'https://json.schemastore.org/claude-code-settings.json',
      permissions: { allow: ['Bash(pnpm test *)', 'Skill(lo-overview)'], deny: ['Read(.env)'] },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard.sh' }] }],
        PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'format.sh' }] }],
      },
      env: { FOO: '1' },
    };
    const codex = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'notify.sh' }] }] } };
    mkdirSync(join(clone, '.claude'));
    mkdirSync(join(clone, '.codex'));
    // Four spaces and no last newline, as the team wrote them.
    writeFileSync(join(clone, '.claude/settings.json'), JSON.stringify(claude, null, 4));
    writeFileSync(join(clone, '.codex/hooks.json'), `${JSON.stringify(codex, null, '\t')}\n`);

    expect(installed(clone).changes.slice(2, 4)).toEqual([
      { path: '.claude/settings.json', state: 'updated' },
      { path: '.codex/hooks.json', state: 'updated' },
    ]);
    const settings = readFileSync(join(clone, '.claude/settings.json'), 'utf8');
    expect(settings).toBe(
      JSON.stringify(
        {
          ...claude,
          permissions: { ...claude.permissions, allow: ['Bash(pnpm test *)', ...SKILL_RULES] },
          hooks: { ...claude.hooks, PostToolUse: [...claude.hooks.PostToolUse, ...CLAUDE_GROUPS] },
        },
        null,
        4,
      ),
    );
    expect(Object.keys(JSON.parse(settings))).toEqual(['$schema', 'permissions', 'hooks', 'env']);
    expect(readFileSync(join(clone, '.codex/hooks.json'), 'utf8')).toBe(
      `${JSON.stringify({ hooks: { ...codex.hooks, PostToolUse: CODEX_GROUPS } }, null, '\t')}\n`,
    );
  });

  test('run again, keeps what’s as it wrote it, and replaces its own older hook', () => {
    const clone = freshClone();
    installed(clone);
    const before = snapshot(clone);
    expect(installed(clone).changes.map(({ state }) => state)).toEqual([
      'kept',
      'kept',
      'kept',
      'kept',
      'kept',
      'kept',
      'kept',
    ]);
    expect(snapshot(clone)).toEqual(before);
    expect(installRepo([], clone).stdout).not.toContain('--no-workflow');

    // An older version's hook, in a group of its own, and beside the team's own in another.
    const older = { type: 'command', command: 'node .claude/skills/lo-overview/hook.mjs --old' };
    const theirs = { type: 'command', command: 'audit.sh' };
    writeFileSync(
      join(clone, '.claude/settings.json'),
      `${JSON.stringify(
        {
          hooks: {
            PostToolUse: [
              { matcher: 'Bash', hooks: [older] },
              { matcher: 'Write', hooks: [theirs, older] },
            ],
          },
        },
        null,
        2,
      )}\n`,
    );
    // And an older version's skill.
    writeFileSync(
      join(clone, '.claude/skills/lo-overview/SKILL.md'),
      '---\nname: lo-overview\ndescription: Older.\n---\n\nOlder.\n',
    );
    writeFileSync(join(clone, WORKFLOW_PATH), `${WORKFLOW_MARK}, which\n# was older.\non: push\n`);
    writeFileSync(join(clone, '.lo/settings.json'), '{ "overview.auto": false }\n');
    expect(installed(clone).changes).toEqual([
      { path: '.claude/skills/lo-overview/', state: 'updated' },
      { path: '.agents/skills/lo-overview', state: 'kept' },
      { path: '.claude/settings.json', state: 'updated' },
      { path: '.codex/hooks.json', state: 'kept' },
      { path: '.github/workflows/lo-overview.yml', state: 'updated' },
      { path: '.lo/overview.md', state: 'kept' },
      { path: '.lo/settings.json', state: 'kept' },
    ]);
    expectSkill(join(clone, '.claude/skills/lo-overview'), 'repo');
    expect(jsonAt(clone, '.claude/settings.json')).toEqual({
      hooks: {
        PostToolUse: [CLAUDE_GROUPS[0], { matcher: 'Write', hooks: [theirs] }, CLAUDE_GROUPS[1]],
      },
      permissions: { allow: SKILL_RULES },
    });
    expect(readFileSync(join(clone, WORKFLOW_PATH), 'utf8')).toBe(WORKFLOW_TEXT);
    // The team's settings are theirs.
    expect(readFileSync(join(clone, '.lo/settings.json'), 'utf8')).toBe(
      '{ "overview.auto": false }\n',
    );
  });

  test('run again, keeps how a formatter laid out a file it adds the hook to', () => {
    const clone = freshClone();
    mkdirSync(join(clone, '.claude'));
    writeFileSync(
      join(clone, '.claude/settings.json'),
      '{\n  "permissions": { "deny": ["Read(.env)"] }\n}\n',
    );
    installed(clone);
    // As Prettier lays it out: a list that fits goes on one line.
    const path = join(clone, '.claude/settings.json');
    const formatted = readFileSync(path, 'utf8').replace(
      '"allow": [\n      "Skill(lo-overview)",\n      "Skill(lo-overview *)"\n    ]',
      '"allow": ["Skill(lo-overview)", "Skill(lo-overview *)"]',
    );
    expect(formatted).toContain('"allow": ["Skill(lo-overview)"');
    writeFileSync(path, formatted);
    const before = snapshot(clone);
    expect(installed(clone).changes.slice(2, 4)).toEqual([
      { path: '.claude/settings.json', state: 'kept' },
      { path: '.codex/hooks.json', state: 'kept' },
    ]);
    expect(snapshot(clone)).toEqual(before);
  });

  test('run again, keeps a file whose keys are sorted, or whose groups the team reordered', () => {
    const theirs = { matcher: 'Edit', hooks: [{ type: 'command', command: 'format.sh' }] };
    const allow = [...SKILL_RULES.toReversed(), 'Bash(pnpm test *)'];
    const layouts: [string, unknown, unknown][] = [
      ['keys sorted', sorted(CLAUDE_SETTINGS), sorted(CODEX_HOOKS)],
      [
        'the team’s group after Lo’s',
        { hooks: { PostToolUse: [...CLAUDE_GROUPS, theirs] }, permissions: { allow } },
        { hooks: { PostToolUse: [...CODEX_GROUPS, theirs] } },
      ],
      [
        'the team’s group between Lo’s, which are the other way round',
        {
          hooks: { PostToolUse: [CLAUDE_GROUPS[1], theirs, CLAUDE_GROUPS[0]] },
          permissions: { allow },
        },
        { hooks: { PostToolUse: [theirs, ...CODEX_GROUPS] } },
      ],
    ];
    for (const [name, claude, codex] of layouts) {
      const clone = freshClone();
      installed(clone);
      writeFileSync(join(clone, '.claude/settings.json'), JSON.stringify(claude, null, '\t'));
      writeFileSync(join(clone, '.codex/hooks.json'), JSON.stringify(codex));
      const before = snapshot(clone);
      expect({ name, changes: installed(clone).changes.slice(2, 4) }).toEqual({
        name,
        changes: [
          { path: '.claude/settings.json', state: 'kept' },
          { path: '.codex/hooks.json', state: 'kept' },
        ],
      });
      expect(snapshot(clone)).toEqual(before);
    }
  });

  test('run again, still replaces a hook that isn’t whole, is twice there, or is an older one', () => {
    const older = { type: 'command', command: 'node .claude/skills/lo-overview/hook.mjs --old' };
    const theirs = { type: 'command', command: 'audit.sh' };
    const [bash, mcp] = CLAUDE_GROUPS;
    const audit = { matcher: 'Write', hooks: [theirs] };
    const shared = { ...bash!, hooks: [theirs, ...bash!.hooks.slice(1), theirs] };
    const lists: [string, unknown[], unknown[]][] = [
      ['one group gone', [bash, audit], [bash, audit, mcp]],
      [
        'one handler gone',
        [{ ...bash, hooks: bash!.hooks.slice(1) }, audit, mcp],
        [bash, audit, mcp],
      ],
      ['another matcher', [{ ...bash, matcher: 'Bash|Edit' }, audit, mcp], [bash, audit, mcp]],
      ['a group twice', [bash, audit, mcp, bash], [bash, audit, mcp]],
      [
        'an older handler beside them',
        [bash, mcp, { matcher: 'Write', hooks: [older] }],
        [bash, mcp],
      ],
      [
        'an older handler in the team’s group',
        [audit, bash, mcp, { matcher: 'Write', hooks: [theirs, older] }],
        [audit, bash, mcp, audit],
      ],
      [
        'older handlers between the team’s groups',
        [
          audit,
          { matcher: 'Bash', hooks: [older] },
          audit,
          { matcher: 'x', hooks: [older] },
          audit,
        ],
        [audit, bash, audit, mcp, audit],
      ],
      [
        'the team’s handlers in one of Lo’s groups that isn’t whole',
        [shared, mcp],
        [{ ...bash, hooks: [theirs, ...bash!.hooks.slice(0, 2), theirs, bash!.hooks[2]] }, mcp],
      ],
    ];
    for (const [name, list, result] of lists) {
      const clone = freshClone();
      installed(clone);
      const path = join(clone, '.claude/settings.json');
      writeFileSync(
        path,
        JSON.stringify({ permissions: { allow: SKILL_RULES }, hooks: { PostToolUse: list } }),
      );
      expect({ name, change: installed(clone).changes[2] }).toEqual({
        name,
        change: { path: '.claude/settings.json', state: 'updated' },
      });
      expect({ name, settings: jsonAt(clone, '.claude/settings.json') }).toEqual({
        name,
        settings: {
          permissions: { allow: SKILL_RULES },
          hooks: { PostToolUse: result },
        },
      });
      // Once put right, it stays.
      expect(installed(clone).changes[2]?.state).toBe('kept');
    }
  });

  test('run again, keeps the team’s handlers in a group of Lo’s', () => {
    const clone = freshClone();
    const theirs = { type: 'command', command: 'audit.sh' };
    const [group] = CODEX_GROUPS;
    installed(clone);
    const path = join(clone, '.codex/hooks.json');
    const text = JSON.stringify({
      hooks: { PostToolUse: [{ ...group, hooks: [theirs, ...group!.hooks, theirs] }] },
    });
    writeFileSync(path, text);
    const again = installed(clone);
    expect(again.changes[3]).toEqual({ path: '.codex/hooks.json', state: 'kept' });
    expect(again.replaced).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  // Codex asks people to trust a handler by its group's place, and its own in that.
  test('run again, replaces Codex’s older hook in its place, and says to approve it again', () => {
    const clone = freshClone();
    expect(installed(clone).replaced).toBe(false);
    const path = join(clone, '.codex/hooks.json');
    const theirs = { matcher: 'Edit', hooks: [{ type: 'command', command: 'format.sh' }] };
    const matcher = 'Bash|mcp__.*__create_pull_request';
    const audit = { type: 'command', command: 'audit.sh' };
    const earlier = [
      // As 0.1.13 wrote it, which ran the tree's.
      {
        type: 'command',
        command: 'node "$(git rev-parse --show-toplevel)/.agents/skills/lo-overview/hook.mjs"',
        commandWindows: 'node .agents/skills/lo-overview/hook.mjs',
        timeout: 60,
      },
      { type: 'command', command: CODEX_COMMAND, timeout: 60 },
    ];
    const [ours] = CODEX_GROUPS[0]!.hooks;
    for (const before of earlier) {
      const lists: [unknown[], unknown[]][] = [
        [
          [{ matcher, hooks: [before] }, theirs],
          [{ matcher, hooks: [ours] }, theirs],
        ],
        [
          [theirs, { matcher, hooks: [before] }, theirs],
          [theirs, { matcher, hooks: [ours] }, theirs],
        ],
        [
          [theirs, { matcher: 'Bash', hooks: [before] }, theirs],
          [theirs, { matcher, hooks: [ours] }, theirs],
        ],
        [
          [{ matcher, hooks: [audit, before, audit] }, theirs],
          [{ matcher, hooks: [audit, ours, audit] }, theirs],
        ],
        [
          [theirs, ...CODEX_GROUPS, { matcher, hooks: [before] }],
          [theirs, ...CODEX_GROUPS],
        ],
      ];
      for (const [list, result] of lists) {
        writeFileSync(path, JSON.stringify({ hooks: { PostToolUse: list } }));
        const again = installed(clone);
        expect(again.changes[3]).toEqual({ path: '.codex/hooks.json', state: 'updated' });
        expect(jsonAt(clone, '.codex/hooks.json')).toEqual({ hooks: { PostToolUse: result } });
        expect(again.replaced).toBe(true);
        expect(again.notice).toMatch(
          /^Codex asks each person to approve the hook again, in \/hooks/,
        );
        expect(again.notice).toMatch(/a pull request that puts it back has Codex run/);
        const then = installed(clone);
        expect(then.changes[3]?.state).toBe('kept');
        expect(then).toMatchObject({ replaced: false, notice: null });
      }
    }
    // In its words too, after what the workflow may do when it writes that.
    writeFileSync(
      path,
      JSON.stringify({ hooks: { PostToolUse: [{ matcher, hooks: earlier.slice(0, 1) }] } }),
    );
    rmSync(join(clone, WORKFLOW_PATH));
    expect(installRepo([], clone).stdout).toMatch(
      /each time you install\.\n\nCodex asks each person to approve the hook again, in \/hooks, .* once this is merged\.\n$/,
    );
  });

  test('run again, adds a rule that’s gone without moving the team’s groups', () => {
    const clone = freshClone();
    installed(clone);
    const theirs = { matcher: 'Edit', hooks: [{ type: 'command', command: 'format.sh' }] };
    const hooks = { PostToolUse: [...CLAUDE_GROUPS, theirs] };
    writeFileSync(
      join(clone, '.claude/settings.json'),
      JSON.stringify({ hooks, permissions: { allow: ['Bash(ls)', SKILL_RULES[1]] } }),
    );
    expect(installed(clone).changes[2]?.state).toBe('updated');
    expect(jsonAt(clone, '.claude/settings.json')).toEqual({
      hooks,
      permissions: { allow: ['Bash(ls)', SKILL_RULES[1], SKILL_RULES[0]] },
    });
  });

  test('forgets --no-workflow, and says what the workflow may do when it writes one, as JSON too', () => {
    const clone = freshClone();
    expect(installed(clone, undefined, ['--no-workflow']).notice).toBeNull();
    const again = installed(clone);
    expect(again.changes).toContainEqual({ path: WORKFLOW_PATH, state: 'written' });
    expect(again.notice).toMatch(/a token that can write to the repository/);
    expect(again.notice).toMatch(/pass --no-workflow each time/);
    // There already, so it was said before.
    expect(installed(clone).notice).toBeNull();
    const help = runChecker(['--help'], clone).stdout.replace(/\s+/g, ' ');
    expect(help).toContain("It isn't remembered: a later run without it writes the workflow");
  });

  test('with --no-workflow, leaves a workflow that’s there as it is', () => {
    const clone = freshClone();
    mkdirSync(join(clone, '.github/workflows'), { recursive: true });
    writeFileSync(join(clone, WORKFLOW_PATH), 'on: push\n');
    const changes = installed(clone, undefined, ['--no-workflow']).changes;
    expect(changes.map(({ path }) => path)).not.toContain(WORKFLOW_PATH);
    expect(readFileSync(join(clone, WORKFLOW_PATH), 'utf8')).toBe('on: push\n');
  });

  test('leaves the team’s own .lo files as they are', () => {
    const clone = freshClone();
    mkdirSync(join(clone, '.lo'));
    writeFileSync(join(clone, '.lo/overview.md'), '## Required\n\nShort.\n');
    expect(installed(clone).changes.slice(5)).toEqual([
      { path: '.lo/overview.md', state: 'kept' },
      { path: '.lo/settings.json', state: 'written' },
    ]);
    expect(readFileSync(join(clone, '.lo/overview.md'), 'utf8')).toBe('## Required\n\nShort.\n');
  });

  test('makes no link where Codex reads .claude/skills itself', () => {
    for (const before of ['skills first', 'link first']) {
      const clone = freshClone();
      mkdirSync(join(clone, '.agents'));
      if (before === 'skills first') mkdirSync(join(clone, '.claude/skills'), { recursive: true });
      symlinkSync('../.claude/skills', join(clone, '.agents/skills'));
      const ran = installRepo([], clone);
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain(
        '  .claude/skills/lo-overview/: written\n  .agents/skills: Codex reads the skill through it\n  .claude/settings.json',
      );
      expect(readlinkSync(join(clone, '.agents/skills'))).toBe('../.claude/skills');
      expectSkill(join(clone, '.agents/skills/lo-overview'), 'repo');
      expect(installed(clone).shared).toBe(true);
    }
  });

  test('warns of a person’s own copy under the old name, which runs in place of the clone’s', () => {
    const clone = freshClone();
    const home = freshHome();
    const old = join(home, '.claude/skills/lo-overview');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'SKILL.md'), '---\nname: lo-overview\ndescription: Old.\n---\n');
    const ran = installRepo([], clone, home);
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain(
      `\n${old}, a copy of your own under the same name, runs in place of the repository's on Claude Code. Run npx @withlo/overview install to replace it with lo-explain.\n`,
    );
    expect(installed(clone, home).shadows).toEqual([{ agent: 'claude', folder: old }]);
  });
});

describe('install --repo, refused', () => {
  /** What's refused, set up in a clone: the start of its message. */
  const cases: [string, (clone: string) => void, string][] = [
    [
      'settings that aren’t JSON',
      (clone) => {
        mkdirSync(join(clone, '.claude'));
        writeFileSync(join(clone, '.claude/settings.json'), '{ // A comment.\n}\n');
      },
      "settings.json isn't JSON Lo can read",
    ],
    [
      'settings that aren’t an object',
      (clone) => {
        mkdirSync(join(clone, '.codex'));
        writeFileSync(join(clone, '.codex/hooks.json'), '[]\n');
      },
      "hooks.json doesn't hold a JSON object",
    ],
    [
      'hooks that aren’t an object',
      (clone) => {
        mkdirSync(join(clone, '.claude'));
        writeFileSync(join(clone, '.claude/settings.json'), '{ "hooks": [] }\n');
      },
      'settings.json\'s "hooks" isn\'t an object',
    ],
    [
      'allowed rules that aren’t a list',
      (clone) => {
        mkdirSync(join(clone, '.claude'));
        writeFileSync(
          join(clone, '.claude/settings.json'),
          '{ "permissions": { "allow": "all" } }\n',
        );
      },
      'settings.json\'s "allow" isn\'t a list',
    ],
    [
      'settings through a link',
      (clone) => {
        mkdirSync(join(clone, '.claude'));
        writeFileSync(join(clone, 'mine.json'), '{}\n');
        symlinkSync('../mine.json', join(clone, '.claude/settings.json'));
      },
      'settings.json is a link',
    ],
    [
      'settings that are a folder',
      (clone) => mkdirSync(join(clone, '.claude/settings.json'), { recursive: true }),
      "settings.json isn't a file",
    ],
    [
      'a folder that leads out of the clone',
      (clone) => symlinkSync(realpathSync(root.dir), join(clone, '.claude')),
      ".claude is a link that doesn't lead to a folder in the clone",
    ],
    [
      'a folder that’s a file',
      (clone) => writeFileSync(join(clone, '.lo'), 'x\n'),
      ".lo isn't a folder",
    ],
    [
      'a folder for Codex that isn’t a link to the skill',
      (clone) => mkdirSync(join(clone, '.agents/skills/lo-overview'), { recursive: true }),
      "lo-overview isn't the link to .claude/skills/lo-overview that Codex reads the skill through",
    ],
    [
      'a workflow of the team’s own where the workflow goes',
      (clone) => {
        mkdirSync(join(clone, '.github/workflows'), { recursive: true });
        writeFileSync(join(clone, WORKFLOW_PATH), 'on: push\n');
      },
      "lo-overview.yml isn't the workflow Lo writes, so Lo left it alone",
    ],
    [
      'a workflow through a link',
      (clone) => {
        mkdirSync(join(clone, '.github/workflows'), { recursive: true });
        writeFileSync(join(clone, 'mine.yml'), `${WORKFLOW_MARK}\n`);
        symlinkSync('../../mine.yml', join(clone, WORKFLOW_PATH));
      },
      'lo-overview.yml is a link',
    ],
    [
      'a workflow that’s a folder',
      (clone) => mkdirSync(join(clone, WORKFLOW_PATH), { recursive: true }),
      "lo-overview.yml isn't a file, so the workflow can't go there",
    ],
    [
      'a workflows folder that leads out of the clone',
      (clone) => {
        mkdirSync(join(clone, '.github'));
        symlinkSync(realpathSync(root.dir), join(clone, '.github/workflows'));
      },
      "workflows is a link, and Lo doesn't write the workflow through links",
    ],
    [
      'a workflows folder that leads into git’s own',
      (clone) => {
        mkdirSync(join(clone, '.github'));
        symlinkSync('../.git/hooks', join(clone, '.github/workflows'));
      },
      "workflows is a link, and Lo doesn't write the workflow through links",
    ],
    [
      'a workflows folder that leads to another in the clone',
      (clone) => {
        mkdirSync(join(clone, '.github'));
        mkdirSync(join(clone, 'ci'));
        symlinkSync('../ci', join(clone, '.github/workflows'));
      },
      "workflows is a link, and Lo doesn't write the workflow through links",
    ],
    [
      'a .github that leads to another folder in the clone',
      (clone) => {
        mkdirSync(join(clone, 'ci/workflows'), { recursive: true });
        symlinkSync('ci', join(clone, '.github'));
      },
      ".github is a link, and Lo doesn't write the workflow through links",
    ],
    [
      'a folder that leads into git’s own',
      (clone) => symlinkSync('.git/hooks', join(clone, '.codex')),
      ".codex is a link that leads into git's own folder",
    ],
    [
      'another skill where the skill goes',
      (clone) => {
        mkdirSync(join(clone, '.claude/skills/lo-overview'), { recursive: true });
        writeFileSync(
          join(clone, '.claude/skills/lo-overview/SKILL.md'),
          '---\nname: review\n---\n',
        );
      },
      'lo-overview holds another skill, "review", so Lo left it alone. Remove it, and install the skill again. Nothing was written.',
    ],
  ];

  test.each(cases)('for %s, and leaves the clone as it was', (_name, setUp, said) => {
    const clone = freshClone();
    setUp(clone);
    const before = snapshot(clone);
    const gitBefore = gitsOwn(clone);
    const ran = installRepo([], clone);
    expect(ran.status).toBe(2);
    expect(ran.stdout).toBe('');
    expect(ran.stderr).toContain(said);
    expect(ran.stderr).toMatch(/Nothing was written\.\n$/);
    expect(ran.stderr).not.toContain('--dir');
    expect(snapshot(clone)).toEqual(before);
    expect(gitsOwn(clone)).toEqual(gitBefore);
  });

  // Root reads a file whatever its mode.
  test.skipIf(process.getuid?.() === 0)(
    'for what it can’t read, saying so as the installer',
    () => {
      const clone = freshClone();
      installed(clone);
      for (const path of [WORKFLOW_PATH, '.claude/settings.json', '.github/workflows']) {
        const at = join(clone, path);
        const { mode } = lstatSync(at);
        chmodSync(at, 0o000);
        const ran = installRepo([], clone);
        const asJson = installRepo(['--json'], clone);
        chmodSync(at, mode);
        expect({ path, status: ran.status, stdout: ran.stdout }).toEqual({
          path,
          status: 2,
          stdout: '',
        });
        expect(ran.stderr).toContain(
          `Lo couldn't read ${clone} to install the skill in it: EACCES`,
        );
        expect(ran.stderr).toMatch(/install the skill again\. Nothing was written\.\n$/);
        expect(ran.stderr).not.toContain('check the overview');
        expect(`${JSON.parse(asJson.stdout).error}\n`).toBe(ran.stderr);
      }
    },
  );

  test('says so as JSON, with --json', () => {
    const clone = freshClone();
    writeFileSync(join(clone, '.lo'), 'x\n');
    const ran = installRepo(['--json'], clone);
    expect(ran.status).toBe(2);
    expect(JSON.parse(ran.stdout)).toEqual({
      error: `${join(clone, '.lo')} isn't a folder, so the skill can't go there. Nothing was written.`,
    });
  });

  test('won’t take the options for a person’s install', () => {
    const clone = freshClone();
    for (const option of ['--claude', '--codex', '--dir']) {
      const ran = installRepo(option === '--dir' ? [option, clone] : [option], clone);
      expect(ran.status).toBe(2);
    }
    expect(Object.keys(snapshot(clone))).toEqual(['README.md']);
  });

  test('takes --no-workflow with --repo alone', () => {
    const clone = freshClone();
    const home = freshHome();
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    for (const args of [
      ['install', '--no-workflow'],
      ['check', '--no-workflow'],
    ]) {
      const ran = runChecker(args, clone, env);
      expect(ran.status).toBe(2);
      expect(ran.stderr).toContain('--no-workflow is for install --repo.');
    }
    expect(readdirSync(home)).toEqual([]);
  });
});
