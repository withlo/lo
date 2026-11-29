/**
 * `install --repo`: writes a repository's copy of the overview skill, `lo-overview`, into a clone,
 * for its team to review and merge, so that everyone's coding agent writes an overview of each pull
 * request it opens or pushes to:
 *
 * - the skill, in `.claude/skills/lo-overview`, with its hook, `hook.mjs`;
 * - `.agents/skills/lo-overview`, a link to it, where Codex reads skills, unless `.agents/skills`
 *   and `.claude/skills` are the same folder;
 * - the hook in `.claude/settings.json` for Claude Code, and in `.codex/hooks.json` for Codex, with
 *   every other key of each file kept, and the skill allowed to start without asking
 *   (`Skill(lo-overview)`, with arguments or none) on Claude Code;
 * - `.github/workflows/lo-overview.yml`, the workflow that keeps forks' overviews and folds merged
 *   pull requests' definitions, unless `--no-workflow`;
 * - `.lo/overview.md` and `.lo/settings.json`, templates for the team's own, only where there's no
 *   file yet: from then on they're the team's.
 *
 * Run again, it writes the skill, the hook and the workflow again, replacing what it wrote before. A
 * hook's file that already holds the hook stays as it is, however it's laid out and whatever the
 * team's own hooks beside it, so a formatter's layout lasts. `--no-workflow` isn't remembered: a run
 * without it writes the workflow. Every file and folder is checked before anything is written, so a
 * refusal leaves the clone as it was. Nothing is written through a link, and a folder that's a link
 * is followed only to a folder in the clone, never git's own, and never for the workflow.
 */

import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  agentFolders,
  AGENTS,
  check,
  entryAt,
  INSTEAD,
  InstallError,
  installedIn,
  replace,
  writeSkill,
  type Agent,
} from './install.ts';
import { REPO_SKILL } from './skill.ts';
import { WORKFLOW_MARK, WORKFLOW_PATH, WORKFLOW_TEXT } from './workflow.ts';

/** `install --repo` can't write the skill into the clone: its message says why, and what to do. */
export class RepoError extends Error {
  override name = 'RepoError';
}

/** What `install --repo` did with one file or folder, by its path in the clone. */
export interface RepoChange {
  path: string;
  /** Written new, written again over what it wrote before, or left as it was. */
  state: 'written' | 'updated' | 'kept';
}

/** What `install --repo` did. */
export interface RepoInstalled {
  /** The clone's top folder. */
  root: string;
  /**
   * The skill's folder, its link for Codex, the hooks' files, the workflow and the templates, in that
   * order, with the link and the workflow only where they're written.
   */
  changes: RepoChange[];
  /** Whether Codex reads the skill where Claude Code does, through `.agents/skills` itself. */
  shared: boolean;
  /**
   * Whether it replaced another of Lo's commands in Codex's file, which each person approved by its
   * text: Codex runs it still, wherever a checked-out tree has it, until they approve the new one.
   */
  replaced: boolean;
  /**
   * A person's own copies of the skill under its old name, `lo-overview`, which run in place of the
   * clone's on Claude Code, and stop Codex picking either by name: each its folder, and the agent.
   */
  shadows: { agent: Agent; folder: string }[];
}

/** The skill's folder in a clone, by its path there. */
export const SKILL_FOLDER = '.claude/skills/lo-overview';

/**
 * The command Claude Code runs the hook with, from wherever in the clone it was started. It comes
 * from the checked-out tree's `.claude/settings.json`, so the tree says what runs whatever it is, and
 * it runs the tree's own copy.
 */
export const CLAUDE_COMMAND = `node "$CLAUDE_PROJECT_DIR/${SKILL_FOLDER}/hook.mjs"`;

/**
 * The script Codex's command has Node run, with the hook's input on standard input. It finds the
 * clone's top from the input's `cwd`: the nearest folder up holding `.git`, as Codex does, which a
 * tree can't plant, where git would take a bare repository the tree holds for one. There, it reads
 * the branch `refs/remotes/origin/HEAD` points to, and the hook's text in that branch's commit,
 * through any links in the commit, such as `.claude/skills` to `.agents/skills`. It names refs whole,
 * so a tag or a branch can't stand in for one, and `origin/HEAD` has to point to one of origin's,
 * since an origin's branch named `HEAD` is fetched to that very name where nothing holds it. Nothing
 * is fetched. Then it imports the text and calls its `main` with the input. Whatever's missing or
 * fails, it does nothing.
 *
 * First it drops git's own variables, such as `GIT_DIR`, which name another repository or its
 * programs, for itself and the hook. It keeps `GIT_CONFIG_*`, since a repository another user owns,
 * as in a container, may be one git reads only by a `safe.directory` there.
 *
 * A shell reads it inside double quotes, and `cmd` bare, so it has none of what either reads as its
 * own: no space or line break, and none of `"`, `$`, `` ` ``, `\`, `%`, `!`, `<`, `>`, `|`, `&` and
 * `^`. That's why each `const` takes its value from a list: `const[x]` needs no space.
 */
const CODEX_SCRIPT = [
  'try{',
  "const{execFileSync}=require('child_process');",
  "const{existsSync,readFileSync,realpathSync}=require('fs');",
  "const{dirname,join}=require('path');",
  "const{fileURLToPath}=require('url');",
  "Object.keys(process.env).forEach(function(name){const[upper]=[name.toUpperCase()];if(upper.startsWith('GIT_'))if(upper.startsWith('GIT_CONFIG_')===false)delete(process.env[name])});",
  "process.env.GIT_NO_LAZY_FETCH='1';",
  'const[input]=[readFileSync(0)];',
  'const{cwd}=JSON.parse(input);',
  "const[up]=[function(dir){return(existsSync(join(dir,'.git'))?dir:dirname(dir)===dir?dir:up(dirname(dir)))}];",
  "const[top]=[up(realpathSync(cwd.startsWith('file:')?fileURLToPath(cwd):cwd))];",
  "const[git]=[function(args,text){return(execFileSync('git',['-C',top,'--no-replace-objects'].concat(args),{input:text,stdio:'pipe',timeout:5000}))}];",
  "const[head]=[String(git(['symbolic-ref','refs/remotes/origin/HEAD'])).trim()];",
  "if(head.startsWith('refs/remotes/origin/')){",
  "const[commit]=[String(git(['show-ref','--verify','--hash',head])).trim()];",
  `const[out]=[git(['cat-file','--batch','--follow-symlinks'],commit+':${SKILL_FOLDER}/hook.mjs')];`,
  'const[at]=[out.indexOf(10)];',
  'const[,type,size]=String(out.subarray(0,at)).split(String.fromCharCode(32));',
  "if(type==='blob')import('data:text/javascript;base64,'+out.subarray(at+1,at+1+Number(size)).toString('base64'))",
  '.then(function(hook){hook.main(input)}).catch(function(){})',
  '}}catch{}',
].join('');

/**
 * The script `sh` runs first, in the folder Codex's session started in, so that nothing is looked up
 * from the clone: a version manager's `node`, such as mise's, runs what the folder it's run in names,
 * and the path may have folders of the clone's, as `npx` and direnv add, or by a relative name. It
 * leaves out of the path the folders that aren't named whole, and those in the clone, by name or by
 * where they lead, whatever the disk makes of case. Then it drops `NODE_OPTIONS`, which may name a
 * file to load, leaves the clone, and has Node run the script it's given. Outside a clone, it does
 * nothing; and it's quiet whatever happens, as without Node.
 *
 * The clone may be in another's checked-out tree, as a worktree or a submodule is, and the path have
 * folders of that one's: so it leaves out those in the outermost. A home folder that's a clone isn't
 * that, unless it's the session's, since most of what a person runs is in it. Where everything is in
 * a clone, at the disk's root, it does nothing. A `HOME` that isn't a whole path is none.
 *
 * It can't tell a folder of the clone's in another worktree, elsewhere; a program that's a link to
 * one of the clone's; or a folder reached by a link through one of the clone's that leads out.
 */
const CODEX_START = [
  'CDPATH=; set -f; home=; case $HOME in /*) home=$HOME ;; esac',
  'top=; up=$(pwd -P); up=${up%/}',
  'until [ -n "$top" ] && [ "$up/" -ef "$home" ]; do [ -e "$up/.git" ] && top=$up',
  '[ -n "$up" ] || break; up=${up%/*}; done',
  '[ -n "$top" ] || exit 0',
  'IFS=:; path=',
  'for dir in $PATH; do case $dir in /*) ;; *) continue ;; esac',
  'real=$(cd -P -- "$dir" 2>/dev/null && pwd -P) || continue',
  'for up in "$dir" "$real"; do until [ -z "$up" ] || [ "$up" -ef "$top" ]; do up=${up%/*}; done',
  '[ -z "$up" ] || continue 2; done',
  'path=$path:$real; done',
  '[ -n "$path" ] || exit 0',
  'PATH=${path#:}; export PATH; unset NODE_OPTIONS',
  'cd / && node -e "$1" 2>/dev/null',
  'exit 0',
].join('; ');

/**
 * The command Codex runs the hook with, outside its sandbox, after every Bash call, in the folder
 * its session started in, which may be one in the clone. Codex asks each person to trust it once, by
 * the command's text alone, and asks again when that changes: so it stays the same in every version,
 * and runs the hook as the remote's default branch has it, as the clone last fetched it, never the
 * checked-out tree's, which may be anyone's pull request.
 *
 * It's the same for every shell Codex runs it through, the person's: `zsh -c` and the like.
 */
export const CODEX_COMMAND = `/bin/sh -c '${CODEX_START}' sh "${CODEX_SCRIPT}"`;

/**
 * The same on Windows, where Codex runs it through PowerShell or `cmd`. `cmd` looks for a program in
 * its folder before the path, so it's `cmd` by its whole name, which starts Node from the system's
 * own folder. A folder of the clone's that the path names whole is looked in, as it isn't on others.
 */
export const CODEX_WINDOWS_COMMAND = `C:\\Windows\\System32\\cmd.exe /d /s /c "set NODE_OPTIONS=&&cd /d C:\\Windows\\System32&&node -e ${CODEX_SCRIPT} 2>nul&exit 0"`;

/**
 * How long Claude Code and Codex give the hook, in seconds: it asks `gh` for a pushed branch's pull
 * request, three at most, and for settings the clone can't say, 45 s in all.
 */
const TIMEOUT = 60;

/**
 * What lets Claude Code start the skill without asking, which an automatic run needs: with no
 * arguments, and with any, which a rule of the name alone doesn't take in.
 */
export const SKILL_RULES = [`Skill(${REPO_SKILL.name})`, `Skill(${REPO_SKILL.name} *)`];

/**
 * The hook's groups in `.claude/settings.json`'s `PostToolUse`. Each Bash handler's `if` names the
 * commands it's for, so Node starts only for those: `git *push*` takes in `git -C <folder> push`
 * and options before `push`. A command that does both runs the hook twice, and it answers once.
 */
export const CLAUDE_GROUPS = [
  {
    matcher: 'Bash',
    hooks: ['Bash(git *push*)', 'Bash(gh pr create *)', 'Bash(gh pr new *)'].map((rule) => ({
      type: 'command',
      if: rule,
      command: CLAUDE_COMMAND,
      timeout: TIMEOUT,
    })),
  },
  {
    matcher: 'mcp__.*__create_pull_request',
    hooks: [{ type: 'command', command: CLAUDE_COMMAND, timeout: TIMEOUT }],
  },
];

/** The hook's group in `.codex/hooks.json`'s `PostToolUse`: one, so it's trusted once. */
export const CODEX_GROUPS = [
  {
    matcher: 'Bash|mcp__.*__create_pull_request',
    hooks: [
      {
        type: 'command',
        command: CODEX_COMMAND,
        commandWindows: CODEX_WINDOWS_COMMAND,
        timeout: TIMEOUT,
      },
    ],
  },
];

/** `.lo/overview.md` as the template writes it. */
export const OVERVIEW_TEMPLATE = `<!--
How coding agents write Lo overviews of this repository's pull requests, read from its default
branch before each one.

- Under "Required": what every overview follows. A writer's own instructions, in
  ~/.config/lo/overview.md, can't change it.
- Under "Defaults": what a writer's own instructions may change. Text under neither heading counts
  as Defaults.

Anything this file leaves out follows Lo's defaults, which come with the overview skill.
-->

## Required

## Defaults
`;

/** `.lo/settings.json` as the template writes it. */
export const SETTINGS_TEMPLATE = `// Lo's settings for this repository: JSON, with comments.
{
  // Coding agents write or update the overview of each pull request they open or push to, with
  // the lo-overview skill. false turns that off for this repository, once it's on the branch a pull
  // request merges into; a person turns it off for themselves in Lo's own settings file.
  "overview.auto": true
}
`;

/** The most of a hook's file read. */
const JSON_LIMIT = 1024 * 1024;

/** What a file of the hook's says it was written by: the hook, wherever it is. */
const OURS = `${REPO_SKILL.name}/hook.mjs`;

/** A file `install --repo` writes whole, as it'll be. */
interface Planned {
  path: string;
  text: string;
  state: RepoChange['state'];
}

/**
 * Writes a repository's copy of the skill into the clone `from` is in, with the workflow unless
 * `workflow` is false, and says what it did. Throws with why, writing nothing, when it can't.
 */
export function installRepo(
  from: string,
  env: NodeJS.ProcessEnv,
  { workflow: wanted = true }: { workflow?: boolean } = {},
): RepoInstalled {
  const root = reading(from, () => topOf(from));
  const {
    skills,
    folder,
    skillState,
    agents,
    shared,
    link,
    linkState,
    hooks,
    replaced,
    workflow,
    templates,
  } = reading(root, () => planIn(root, wanted));

  // Past the checks, only the file system can fail, or something changing the clone meanwhile.
  try {
    writeSkill(skills, folder, REPO_SKILL);
    if (linkState === 'written') {
      mkdirSync(agents, { recursive: true });
      symlinkSync(relative(realpathSync(agents), realpathSync(folder)), link, 'dir');
    }
    for (const { path, text, state } of [...hooks, ...workflow]) {
      if (state === 'kept') continue;
      mkdirSync(dirname(path), { recursive: true });
      replace(path, text, REPO_SKILL.name);
    }
    for (const { path, text, state } of templates) {
      if (state === 'kept') continue;
      mkdirSync(dirname(path), { recursive: true });
      writeNew(path, text);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new RepoError(
      `Lo couldn't write the skill into ${root}: ${detail} Install it again once that's fixed.`,
    );
  }
  const at = (path: string) => relative(root, path).split(sep).join('/');
  return {
    root,
    changes: [
      { path: `${SKILL_FOLDER}/`, state: skillState },
      ...(linkState === undefined ? [] : [{ path: at(link), state: linkState }]),
      ...[...hooks, ...workflow, ...templates].map(({ path, state }) => ({
        path: at(path),
        state,
      })),
    ],
    shared,
    replaced,
    shadows: AGENTS.flatMap((agent) => {
      const own = agentFolders(agent, env).skills;
      return installedIn(own, REPO_SKILL.name)
        ? [{ agent, folder: join(own, REPO_SKILL.name) }]
        : [];
    }),
  };
}

/**
 * Runs `work`, which reads `place` and writes nothing, saying what the file system refused, such as
 * a file it can't open, as the installer's own refusal.
 */
function reading<T>(place: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof RepoError || !(error instanceof Error && 'code' in error)) throw error;
    throw new RepoError(
      `Lo couldn't read ${place} to install the skill in it: ${error.message}. Fix that, and install the skill again. ${NOTHING}`,
    );
  }
}

/**
 * Checks everything `installRepo` writes in the clone `root`, with the workflow when it's `wanted`,
 * and says what it'll be. Writes nothing.
 */
function planIn(root: string, wanted: boolean) {
  for (const folder of [
    '.claude',
    '.claude/skills',
    '.agents',
    '.agents/skills',
    '.codex',
    '.lo',
  ]) {
    checkFolder(root, folder);
  }
  if (wanted) {
    checkWorkflowFolder(root, '.github');
    checkWorkflowFolder(root, '.github/workflows');
  }
  const skills = join(root, '.claude', 'skills');
  const folder = checkSkill(join(root, SKILL_FOLDER));
  const skillState: RepoChange['state'] = !entryAt(folder)
    ? 'written'
    : REPO_SKILL.files.every(({ path, text }) => sameText(join(folder, path), text))
      ? 'kept'
      : 'updated';
  const agents = join(root, '.agents', 'skills');
  const shared = sameFolder(agents, skills);
  const link = join(agents, REPO_SKILL.name);
  const linkState = shared ? undefined : planLink(link, folder);
  let replaced = false;
  const hooks = [
    planJson(join(root, '.claude', 'settings.json'), (value, path) => withClaude(value, path)),
    planJson(join(root, '.codex', 'hooks.json'), (value, path) => {
      replaced = hasOther(value, path, CODEX_GROUPS);
      return withHooks(value, path, CODEX_GROUPS);
    }),
  ];
  const workflow = wanted ? [planWorkflow(join(root, WORKFLOW_PATH))] : [];
  const templates = [
    { path: join(root, '.lo', 'overview.md'), text: OVERVIEW_TEMPLATE },
    { path: join(root, '.lo', 'settings.json'), text: SETTINGS_TEMPLATE },
  ].map(({ path, text }): Planned => ({ path, text, state: entryAt(path) ? 'kept' : 'written' }));
  return {
    skills,
    folder,
    skillState,
    agents,
    shared,
    link,
    linkState,
    hooks,
    replaced,
    workflow,
    templates,
  };
}

/** Checks the skill can go in its folder, `folder`, as a person's install does. */
function checkSkill(folder: string): string {
  try {
    return check(folder, REPO_SKILL);
  } catch (error) {
    if (!(error instanceof InstallError)) throw error;
    throw new RepoError(
      `${error.message.replace(INSTEAD, 'Remove it, and install the skill again.')} ${NOTHING}`,
    );
  }
}

/** Whether the file at `path` holds `text`, as checked as the skill's own: not a link. */
function sameText(path: string, text: string): boolean {
  try {
    return entryAt(path)?.isFile() === true && readText(path) === text;
  } catch {
    return false;
  }
}

/** What a refusal ends with: nothing was written. */
const NOTHING = 'Nothing was written.';

/**
 * The top folder of the clone `from` is in: the nearest folder up from it holding `.git`, as a
 * folder, or as the file a worktree has. Throws when there's none.
 */
function topOf(from: string): string {
  const start = resolve(from);
  if (!statSync(start, { throwIfNoEntry: false })?.isDirectory()) {
    throw new RepoError(`There's no folder at ${start} to install the skill in. ${NOTHING}`);
  }
  for (let at = realpathSync(start); ; at = dirname(at)) {
    if (entryAt(join(at, '.git'))) return at;
    if (dirname(at) === at) break;
  }
  throw new RepoError(
    `${start} isn't in a clone of a repository. Run this in one, or name one with --repo <folder>. ${NOTHING}`,
  );
}

/**
 * Throws unless what's at `inner`, a folder's path in the clone `root`, is a folder, a link to a
 * folder in the clone but not in git's own, or nothing yet.
 */
function checkFolder(root: string, inner: string): void {
  const path = join(root, inner);
  const found = entryAt(path);
  if (found === undefined) return;
  if (found.isSymbolicLink()) {
    let real: string | undefined;
    try {
      real = realpathSync(path);
    } catch {
      real = undefined;
    }
    if (real !== undefined && statSync(real).isDirectory() && isIn(root, real)) {
      if (!isInGit(root, real)) return;
      throw new RepoError(
        `${path} is a link that leads into git's own folder, and Lo doesn't write there. Make it a folder, or remove it. ${NOTHING}`,
      );
    }
    // A link to a folder the install makes, such as `.agents/skills` to `.claude/skills` before
    // there's one, which leads there once it's made.
    const target = linkTarget(path);
    const made = [join(root, '.claude'), join(root, '.claude', 'skills')];
    if (real === undefined && target !== undefined && made.includes(target) && !entryAt(target))
      return;
    throw new RepoError(
      `${path} is a link that doesn't lead to a folder in the clone, and Lo doesn't write through it. Make it a folder, or remove it. ${NOTHING}`,
    );
  }
  if (!found.isDirectory()) {
    throw new RepoError(`${path} isn't a folder, so the skill can't go there. ${NOTHING}`);
  }
}

/**
 * Throws unless what's at `inner`, a folder on the workflow's path in the clone `root`, is a folder
 * itself or nothing yet: no link, even to a folder in the clone.
 */
function checkWorkflowFolder(root: string, inner: string): void {
  const path = join(root, inner);
  if (entryAt(path)?.isSymbolicLink() === true) {
    throw new RepoError(
      `${path} is a link, and Lo doesn't write the workflow through links, since one could lead anywhere. Make it a folder, and install the skill again, or leave the workflow out with --no-workflow. ${NOTHING}`,
    );
  }
  checkFolder(root, inner);
}

/** Whether `path`, a real path in the clone `root`, is in a `.git`, in whatever case it's written. */
function isInGit(root: string, path: string): boolean {
  return relative(realpathSync(root), path)
    .split(sep)
    .some((part) => part.toLowerCase() === '.git');
}

/** Whether `path`, a real path, is the clone `root` or in it. */
function isIn(root: string, path: string): boolean {
  const top = realpathSync(root);
  return path === top || path.startsWith(top + sep);
}

/** Where the link at `path` leads, resolved from its folder, or `undefined` when it isn't a link. */
function linkTarget(path: string): string | undefined {
  if (entryAt(path)?.isSymbolicLink() !== true) return undefined;
  return resolve(dirname(path), readlinkSync(path));
}

/** The real path of `path`, or `undefined` when there's nothing there. */
function realOf(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/**
 * Whether the folders `a` and `b` are the same one, as when `.agents/skills` is a link to
 * `.claude/skills`, before either is made.
 */
function sameFolder(a: string, b: string): boolean {
  if (linkTarget(a) === b || linkTarget(b) === a) return true;
  const [realA, realB] = [realOf(a), realOf(b)];
  return realA !== undefined && realA === realB;
}

/**
 * Whether the link for Codex at `link` is to be made or is there already, leading to the skill's
 * folder `folder`. Throws when something else is there.
 */
function planLink(link: string, folder: string): RepoChange['state'] {
  const found = entryAt(link);
  if (found === undefined) return 'written';
  const target = linkTarget(link);
  if (target !== undefined) {
    const real = realOf(target);
    if (target === folder || (real !== undefined && real === realOf(folder))) return 'kept';
  }
  throw new RepoError(
    `${link} isn't the link to ${SKILL_FOLDER} that Codex reads the skill through, so Lo left it alone. Remove it, and install the skill again. ${NOTHING}`,
  );
}

/**
 * The workflow at `path`, written new, or again over one the installer wrote. Throws when what's
 * there isn't one.
 */
function planWorkflow(path: string): Planned {
  const found = entryAt(path);
  if (found === undefined) return { path, text: WORKFLOW_TEXT, state: 'written' };
  if (found.isSymbolicLink()) {
    throw new RepoError(
      `${path} is a link, and Lo doesn't write through links, since one could lead anywhere. Make it a file, and install the skill again, or leave the workflow out with --no-workflow. ${NOTHING}`,
    );
  }
  if (!found.isFile()) {
    throw new RepoError(`${path} isn't a file, so the workflow can't go there. ${NOTHING}`);
  }
  const before = readText(path);
  if (!before.startsWith(WORKFLOW_MARK)) {
    throw new RepoError(
      `${path} isn't the workflow Lo writes, so Lo left it alone. Move it and install the skill again, or leave the workflow out with --no-workflow. ${NOTHING}`,
    );
  }
  return { path, text: WORKFLOW_TEXT, state: before === WORKFLOW_TEXT ? 'kept' : 'updated' };
}

/**
 * The file at `path` with the hook added by `edit`, or written new when it isn't there: kept, when
 * it holds the hook already, however it's laid out. Throws when what's there isn't a file, or isn't
 * JSON holding an object of the shape `edit` expects.
 */
function planJson(
  path: string,
  edit: (value: Record<string, unknown>, path: string) => Record<string, unknown>,
): Planned {
  const found = entryAt(path);
  if (found === undefined) {
    return { path, text: `${JSON.stringify(edit({}, path), null, 2)}\n`, state: 'written' };
  }
  if (found.isSymbolicLink()) {
    throw new RepoError(
      `${path} is a link, and Lo doesn't write through links, since one could lead anywhere. Make it a file, and install the skill again. ${NOTHING}`,
    );
  }
  const before = readText(path);
  let value: unknown;
  try {
    value = JSON.parse(before);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new RepoError(
      `${path} isn't JSON Lo can read (${detail}). Fix it, and install the skill again. ${NOTHING}`,
    );
  }
  if (!isObject(value)) {
    throw new RepoError(
      `${path} doesn't hold a JSON object. Fix it, and install the skill again. ${NOTHING}`,
    );
  }
  const edited = edit(value, path);
  // The hook is there already: the file's layout, the team's or a formatter's, is left alone.
  if (edited === value) return { path, text: before, state: 'kept' };
  const text = `${JSON.stringify(edited, null, indentOf(before))}${before.endsWith('\n') ? '\n' : ''}`;
  return { path, text, state: 'updated' };
}

/**
 * The text of the file at `path`, at most `JSON_LIMIT` bytes. It opens without waiting, so a pipe
 * there is no wait, and reads only a file.
 */
function readText(path: string): string {
  const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(file);
    if (!stats.isFile()) {
      throw new RepoError(`${path} isn't a file, so Lo can't add the hook to it. ${NOTHING}`);
    }
    if (stats.size > JSON_LIMIT) {
      throw new RepoError(`${path} is over 1 MB, more than Lo reads. ${NOTHING}`);
    }
    const bytes = Buffer.alloc(stats.size);
    let read = 0;
    while (read < bytes.length) {
      const got = readSync(file, bytes, read, bytes.length - read, read);
      if (got === 0) break;
      read += got;
    }
    return bytes.subarray(0, read).toString('utf8').replace(/^﻿/, '');
  } finally {
    closeSync(file);
  }
}

/** The indent the JSON `text` uses: its first indented line's, or two spaces. */
function indentOf(text: string): string | number {
  const found = /\n([ \t]+)\S/.exec(text);
  if (!found?.[1]) return 2;
  return found[1].startsWith('\t') ? '\t' : Math.min(found[1].length, 10);
}

/** Whether `value` is a JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** `value[key]`, an object, or an empty one when there's none. Throws when it's something else. */
function objectAt(
  value: Record<string, unknown>,
  key: string,
  path: string,
): Record<string, unknown> {
  const found = value[key];
  if (found === undefined) return {};
  if (isObject(found)) return found;
  throw new RepoError(`${path}'s "${key}" isn't an object, so Lo can't add to it. ${NOTHING}`);
}

/** `value[key]`, a list, or an empty one when there's none. Throws when it's something else. */
function listAt(value: Record<string, unknown>, key: string, path: string): unknown[] {
  const found = value[key];
  if (found === undefined) return [];
  if (Array.isArray(found)) return found;
  throw new RepoError(`${path}'s "${key}" isn't a list, so Lo can't add to it. ${NOTHING}`);
}

/** Whether `handler`, one of a group's hooks, runs the overview hook. */
function isOurs(handler: unknown): boolean {
  return isObject(handler) && typeof handler.command === 'string' && handler.command.includes(OURS);
}

/** The handlers of `group`, one of a hooks file's, or none when it isn't a group. */
function handlersOf(group: unknown): readonly unknown[] {
  return isObject(group) && Array.isArray(group.hooks) ? group.hooks : [];
}

/** One of the hook's groups in a hooks file. */
interface HookGroup {
  matcher: string;
  hooks: readonly object[];
}

/** Whether `value`, a hooks file's object, has a handler of the hook's that isn't one of `groups`'. */
function hasOther(
  value: Record<string, unknown>,
  path: string,
  groups: readonly HookGroup[],
): boolean {
  const ours = groups.flatMap(({ hooks }) => hooks);
  return listAt(objectAt(value, 'hooks', path), 'PostToolUse', path)
    .flatMap(handlersOf)
    .some((found) => isOurs(found) && !ours.some((each) => isDeepStrictEqual(each, found)));
}

/**
 * `value`, a hooks file's object, with `groups` among its `hooks.PostToolUse`, and no other handler
 * of the hook's: `value` itself when it's so already.
 *
 * Each of `groups` takes the place of one the hook has there: one with its matcher, which may hold a
 * team's handlers too, else one that's the hook's alone. One with no place comes last. Codex asks
 * people to trust a handler by its place, its group's and its own in that, so a team's keep theirs.
 */
function withHooks(
  value: Record<string, unknown>,
  path: string,
  groups: readonly HookGroup[],
): Record<string, unknown> {
  const hooks = objectAt(value, 'hooks', path);
  const list = listAt(hooks, 'PostToolUse', path);
  const placed = new Map<unknown, HookGroup>();
  const place = (group: HookGroup, fits: (found: unknown) => boolean) => {
    const found = list.find(
      (each) => !placed.has(each) && handlersOf(each).some(isOurs) && fits(each),
    );
    if (found !== undefined) placed.set(found, group);
    return found !== undefined;
  };
  const last = groups
    .filter((group) => !place(group, (found) => isObject(found) && found.matcher === group.matcher))
    .filter((group) => !place(group, (found) => handlersOf(found).every(isOurs)));
  const kept = list.flatMap((found) => {
    const handlers = handlersOf(found);
    if (!isObject(found) || !handlers.some(isOurs)) return [found];
    const { matcher, hooks: ours = [] } = placed.get(found) ?? {};
    const rest = [...ours];
    const held = handlers.flatMap((each) => (isOurs(each) ? rest.splice(0, 1) : [each]));
    const all = [...held, ...rest];
    if (all.length === 0) return [];
    return [{ ...found, ...(matcher === undefined ? {} : { matcher }), hooks: all }];
  });
  const result = [...kept, ...last];
  if (isDeepStrictEqual(result, list)) return value;
  return { ...value, hooks: { ...hooks, PostToolUse: result } };
}

/**
 * `.claude/settings.json`'s object, `value`, with the hook, and the skill allowed to start: `value`
 * itself when it has both.
 */
function withClaude(value: Record<string, unknown>, path: string): Record<string, unknown> {
  const hooked = withHooks(value, path, CLAUDE_GROUPS);
  const permissions = objectAt(hooked, 'permissions', path);
  const allow = listAt(permissions, 'allow', path);
  const missing = SKILL_RULES.filter((rule) => !allow.includes(rule));
  if (missing.length === 0) return hooked;
  return { ...hooked, permissions: { ...permissions, allow: [...allow, ...missing] } };
}

/** Writes `text` to a new file at `path`, never over one, nor through a link. */
function writeNew(path: string, text: string): void {
  const file = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
  try {
    writeFileSync(file, text);
  } finally {
    closeSync(file);
  }
}
