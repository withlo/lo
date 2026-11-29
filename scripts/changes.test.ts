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
  const ran = spawnSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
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
  const head = committed(make, from);
  const ran = spawnSync('sh', [script, from, head], { cwd: repo, encoding: 'utf8' });
  expect(ran.status).toBe(0);
  return ran.stdout.trim();
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'lo-changes-'));
  git('init', '-q');
  write('.claude/settings.json', '{}\n');
  write('.claude/skills/lo-overview/hook.mjs', 'hook\n');
  write('.claude/skills/pr-writing/SKILL.md', 'skill\n');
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
