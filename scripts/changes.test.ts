import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, test } from 'vitest';

const script = join(dirname(fileURLToPath(import.meta.url)), 'changes.sh');

let repo: string;
let base: string;

/** Runs git in the repository with `args`, with none of the user's settings: what it printed. */
function git(...args: string[]): string {
  return gitWith({}, ...args);
}

/** The same, with `env`. */
function gitWith(env: NodeJS.ProcessEnv, ...args: string[]): string {
  const ran = spawnSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...env,
      GIT_CONFIG_GLOBAL: devNull,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Lo test',
      GIT_AUTHOR_EMAIL: 'test@lo.invalid',
      GIT_COMMITTER_NAME: 'Lo test',
      GIT_COMMITTER_EMAIL: 'test@lo.invalid',
    },
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${ran.stderr}`);
  return ran.stdout.trim();
}

/** Writes `text` to the file `path` in the repository. */
function write(path: string, text = 'changed\n'): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

/** The commit of a change, made by `make`, to the commit `from`. */
function committed(make: () => void, from = base): string {
  git('checkout', '-q', '--detach', from);
  make();
  git('add', '-A');
  git('commit', '-q', '-m', 'Change');
  return git('rev-parse', 'HEAD');
}

/** What changes.sh prints for a change, made by `make`, to the commit `from`. */
function changes(make: () => void, from = base): string {
  return printed(from, committed(make, from));
}

/** What changes.sh prints for the changes between the commits `from` and `head`. */
function printed(from: string, head: string): string {
  const ran = spawnSync('sh', [script, from, head], { cwd: repo, encoding: 'utf8' });
  expect(ran.status).toBe(0);
  return ran.stdout.trim();
}

/**
 * What changes.sh prints for a commit, to the commit `from`, that adds `path` as a file, or a link,
 * in place of anything there. It's made without the disk, which may ignore case.
 */
function added(path: string, mode: '100644' | '120000' = '100644', from = base): string {
  const env = { GIT_INDEX_FILE: join(repo, '.git', 'added') };
  const blob = git('rev-parse', `${base}:docs/design.md`);
  gitWith(env, 'read-tree', from);
  gitWith(env, 'update-index', '--add', '--replace', '--cacheinfo', `${mode},${blob},${path}`);
  const head = git('commit-tree', '-p', from, '-m', 'Add', gitWith(env, 'write-tree'));
  return printed(from, head);
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'lo-changes-'));
  git('init', '-q');
  write('.claude/settings.json', '{}\n');
  write('.claude/skills/lo-overview/hook.mjs', 'hook\n');
  write('.claude/skills/pr-writing/SKILL.md', 'skill\n');
  write('.agents/skills/pr-writing/SKILL.md', 'skill\n');
  write('design/figures.md', 'figures\n');
  write('docs/design.md', 'design\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'Base');
  base = git('rev-parse', 'HEAD');
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

test('docs and the agent files that run nothing skip the checks', () => {
  for (const path of [
    'docs/design.md',
    'README.md',
    '.claude/skills/pr-writing/SKILL.md',
    '.claude/skills/lo-overview-notes/SKILL.md',
  ]) {
    expect({ path, changes: changes(() => write(path)) }).toEqual({ path, changes: 'check=false' });
  }
});

test('the overview skill and the files that name the hooks agents run have every check', () => {
  for (const path of [
    '.claude/skills/lo-overview/hook.mjs',
    '.claude/skills/lo-overview/SKILL.md',
    '.claude/skills/lo-overview/references/format.md',
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.codex/hooks.json',
    'src/a.ts',
  ]) {
    const change = changes(() => {
      write('docs/design.md');
      write(path);
    });
    expect({ path, changes: change }).toEqual({ path, changes: 'check=true' });
  }
});

test('the skill moved away, removed, or made a link has them too', () => {
  const folder = '.claude/skills/lo-overview';
  expect(changes(() => git('mv', `${folder}/hook.mjs`, 'docs/hook.md'))).toBe('check=true');
  expect(changes(() => git('rm', '-q', '-r', folder))).toBe('check=true');
  const without = committed(() => git('rm', '-q', '-r', folder));
  expect(changes(() => symlinkSync('pr-writing', join(repo, folder)), without)).toBe('check=true');
});

test('the same files in another case, which a disk may take for them, have them too', () => {
  for (const path of [
    '.claude/Settings.json',
    '.Claude/settings.json',
    '.claude/Skills/lo-overview/hook.mjs',
    '.claude/skills/LO-overview/hook.mjs',
    '.claude/skills/lo-overview/Hook.mjs',
    '.claude/SKILLS',
    '.agents/skills/Lo-Overview/SKILL.md',
    'design/Figures.md',
    // Letters that a disk may take for an s and a k.
    '.claude/\u017Fettings.json',
    '.claude/s\u212Aills/lo-overview/hook.mjs',
  ]) {
    expect({ path, changes: added(path) }).toEqual({ path, changes: 'check=true' });
  }
});

test('a link in place of one, or of a folder of theirs, has them too', () => {
  // From a commit with no file of theirs for the link to remove.
  const without = committed(() =>
    git('rm', '-q', '-r', '.claude/skills/lo-overview', '.claude/settings.json'),
  );
  for (const path of [
    '.claude',
    '.claude/skills',
    '.claude/skills/lo-overview',
    '.claude/settings.json',
    '.agents',
    '.agents/skills',
    '.agents/skills/lo-overview',
    '.codex',
    'docs/.agents',
    'docs/.claude',
    'docs/.codex',
  ]) {
    expect({ path, changes: added(path, '120000', without) }).toEqual({
      path,
      changes: 'check=true',
    });
  }
  // Another skill's runs nothing on its own.
  expect(added('.claude/skills/pr-writing', '120000', without)).toBe('check=false');
});

test('the same files in any folder have them too', () => {
  for (const path of [
    'docs/.codex/hooks.json',
    'docs/.claude/settings.json',
    'docs/.claude/settings.local.json',
    'docs/a/b/.claude/skills/lo-overview/hook.mjs',
    'docs/.agents/skills/lo-overview/SKILL.md',
    'brand/.codex/config.toml',
    '.claude/skills/pr-writing/.claude/settings.json',
    '.agents/.codex/hooks.json',
    'docs/.Claude/Settings.json',
  ]) {
    expect({ path, changes: added(path) }).toEqual({ path, changes: 'check=true' });
  }
  for (const path of ['docs/claude/settings.json', 'docs/x.codex/hooks.json', 'docs/agents.md']) {
    expect({ path, changes: added(path) }).toEqual({ path, changes: 'check=false' });
  }
});
