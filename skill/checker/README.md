# @withlo/overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/withlo/lo/81e9d8bf6c3c2ceca0af1064b4c4be3425401718/brand/banner/banner-dark.svg">
  <img alt="Lo" src="https://raw.githubusercontent.com/withlo/lo/81e9d8bf6c3c2ceca0af1064b4c4be3425401718/brand/banner/banner-light.svg" width="100%">
</picture>

[Lo](https://github.com/withlo/lo) is a fast, keyboard-first desktop app for reviewing GitHub pull
requests, built for people who read far more code than they write.

This package is Lo's overview skill for coding agents, such as Claude Code and Codex, and its
checker. The skill teaches an agent to write an overview of a pull request, the explanation Lo shows
reviewers beside the diff, then check it and push it to `refs/lo/pr/<n>`. Lo shows the overview to
everyone who opens the pull request in Lo.

## Use

### In a repository

Install the skill into a clone, and commit what it writes in a pull request:

```sh
npx @withlo/overview install --repo
```

npm refuses to run in a folder whose `package.json` names another package manager under
`devEngines`, with `EBADDEVENGINES`. Run it from another folder then, naming the clone:
`npx @withlo/overview install --repo <folder>`.

From then on, everyone's coding agent writes or updates the overview of each pull request it opens
or pushes to, in the background, as it goes on with its work. `install --repo [<folder>]` writes:

- the skill, `lo-overview`, in `.claude/skills/lo-overview`, and a link to it in
  `.agents/skills/lo-overview`, where Codex reads skills, unless `.agents/skills` is a link to
  `.claude/skills`;
- its hook in `.claude/settings.json` for Claude Code, and in `.codex/hooks.json` for Codex, with
  every other key of each file kept. After `git push`, `gh pr create` or an MCP tool that opens a
  pull request, the hook finds the pull request and asks the agent to start the skill for it, once
  at a time;
- `Skill(lo-overview)` in `.claude/settings.json`'s allowed rules, so that Claude Code starts it
  without asking;
- `.github/workflows/lo-overview.yml`, the repository's workflow (below), unless you pass
  `--no-workflow`, which isn't remembered: pass it each time, since a run without it writes the
  workflow;
- `.lo/overview.md` and `.lo/settings.json`, templates for the team's instructions and settings,
  only where there's no file yet.

Run again, it updates what it wrote, and leaves the rest: a hook's file that has the hook already
stays as you or a formatter laid it out, and a file at the workflow's path that Lo didn't write is
refused, as is a link there or at a folder above it. On Codex, each person approves the hook once,
in `/hooks`, and again when its command changes, which the install then says.

`"overview.auto": false` turns it off: in the repository's `.lo/settings.json` for everyone, or in
your own `~/.config/lo/settings.json` (Linux: `$XDG_CONFIG_HOME/lo/settings.json`) for you alone,
which Lo's Settings › Pull requests sets too. The repository's is read from the branch a pull
request merges into, as the clone last fetched it, or as GitHub has it when the clone can't say.
When neither can, nothing starts. A pull request's own copy changes nothing until it merges.

#### What the hook trusts

The hook runs as you, outside your agent's sandbox.

- **On Codex,** it's the hook on the repository's default branch, as the clone last fetched it: the
  branch of `origin` that `origin/HEAD` points to. The checked-out tree's copy never runs, so a pull
  request you check out can't change it. Its command looks for `node`, `git` and `gh` from outside
  the clone, and leaves out the folders of your `PATH` that are in it, or in a checkout it's in, as
  a worktree in its clone is. The command you approve in `/hooks` does this, and stays the same from
  one version to the next. It trusts whoever can push to that branch, the clone's own git folder,
  and the rest of the environment you started Codex in: it drops `NODE_OPTIONS`, and git's variables
  but `GIT_CONFIG_*`.
  - A pull request's own `node`, `git` or `gh` can still run where your `PATH` has a folder of
    another checkout, such as a worktree elsewhere or the clone it's of; a program that's a link to
    a file in the clone; a folder reached by a link through one in the clone, which can lead
    anywhere; or, in a clone in your home folder, a folder of the home folder's own, when that's a
    clone too. On Windows, it can where your `PATH` names a folder of the clone's in full.
  - Where there's no `origin/HEAD`, or no hook there, nothing runs.
    `git remote set-head origin --auto` sets it. Run that again once the default branch is renamed:
    until you do, it's the branch with the old name, and whoever makes one by that name chooses the
    hook.
  - On a disk that ignores case, as a Mac's and Windows' do, git can fetch a branch named `Main`
    over `origin/main`, so there it trusts whoever can push any branch to `origin`.
  - Where a version manager has them only for the clone's folder, nothing runs.
  - In a clone of a fork, it's the fork's default branch.
  - Before 0.1.14, the command ran the checked-out tree's hook. Once you've installed over one of
    those, have everyone who uses Codex in the repository approve the new command. Until they do,
    they've approved the old one, so a pull request that puts it back runs its own hook.
- **On Claude Code,** it's the hook in the checked-out tree. Claude Code reads the command from the
  tree's `.claude/settings.json`, so a pull request that changes that file, or the hook, changes
  what runs once you check it out. No command Lo could write there prevents that. Before you run
  Claude Code on a pull request you don't trust, read what it changes in `.claude`.

On both, the skill's own instructions are the checked-out tree's.

### For yourself

Install your own copy of the skill, `lo-explain`, which runs only when you ask:

```sh
npx @withlo/overview install
```

With no options, it installs for each of Claude Code and Codex that's set up on your computer.
`--claude` or `--codex` installs for one, and `--dir <folder>` installs in a skills folder of your
own. It replaces a copy an older version installed under the name `lo-overview`, which a
repository's copy has now.

Then ask your agent to write a Lo overview for a pull request, such as
`Write a Lo overview of https://github.com/<owner>/<repo>/pull/<n>`.

### The checker's other commands

The skill runs the checker's other commands itself, by the exact version it was installed with:
`check` checks an overview as Lo would, against the code at the commit it describes, and its
glossary against the repository's definitions at `refs/lo/terms`, when it has them. `commit` checks
it, then writes it as a commit to push to the pull request's ref, or the stack's.
`transcript --out <folder> --caller <agent>` copies the transcript of the agent that pushed, in
Claude Code or Codex, as text the skill reads: the hook names the agent and the call it pushed with,
and only a transcript that holds that call is copied, so a subagent's push never gives the writer
its session's conversation. It copies none when it can't tell. `start <link>` and `done <link>` mark
the pull request's overview as being written, in the git folder of the clone `--repo` names or in
`/tmp`, so the hook starts no other writer for it meanwhile, and say whether a push came in that
it's to write the overview again for. `lo-overview --help` lists every command and option
(`npx @withlo/overview --help` runs it).

## The repository's workflow

A repository's `.github/workflows/lo-overview.yml` runs one more command, `catch-up`, on GitHub,
each time something lands on the default branch. For the pull requests there's something to do for,
it:

- updates the repository's definitions, at `refs/lo/terms`. When a pull request has merged, the
  terms people added in Lo to wait for it are added, and each change its overview marks `(changed)`
  is suggested, for a person to accept or dismiss in Lo. When one closed without merging, the terms
  that waited for it are dropped. Nothing an overview holds is added or changed by itself;
- copies the overview of a pull request from a fork, and the stack overview it names, to
  `refs/lo/kept/pr/<n>` and `refs/lo/kept/stack/<id>` in the repository, so it outlives the fork.

What a run misses, the next one catches up: waiting terms however old, and every other pull request
updated since the last run began, or in the last 90 days the first time. A run begins with nothing
more after 6 minutes. It writes what it leaves to `refs/lo/left` in the repository, and the next one
goes on from there, so a first run with a lot to do takes several, or a few by hand. Four things to
know:

- What merges into another branch, is merged by a workflow with its own token, or lands with
  `[skip ci]` in its commit's message waits for the next push to the default branch, or for you to
  run the workflow by hand.
- When a fork is deleted after its pull request closed without merging, and before the next push to
  the default branch, what wasn't copied of its overview yet is lost.
- The first run to begin more than an hour after a pull request merged is the last to look for its
  overview. For one pushed after that, run the workflow by hand with the pull request's number.
- All there is to do for one pull request's fork has a minute together. When a fork takes longer, or
  can't be read, as when GitHub limits fetches for a while, the run's log says so, and the next runs
  try it again, three times at least and for a day, then not until the pull request is updated. One
  that's still open and took more than its minute waits for that at once.

The workflow's token can write the repository's contents, and read its pull requests. A fork can
neither change the workflow's file nor start it. The workflow never checks out a pull request or
runs its code: it fetches git data alone, into empty repositories of its own, and checks what it
fetched as Lo checks an overview before it pushes anything.

### If your repository has the workflow from 0.1.19 or before

Update it: run `npx @withlo/overview install --repo` in a clone again, and merge what it changes.
The first runs catch up what the old one missed in the last 90 days, and every term that waits.

The old workflow runs on `pull_request_target`, which since December 2026 GitHub doesn't run in
public repositories
[unless a policy allows it](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).
There, each of its runs fails as it starts, so no waiting term is added, and no fork's overview is
copied. In a private repository it still runs.

## Needs

- Node 20 or later.
- `git`, and `gh` signed in to GitHub.
- Push access to the pull request's repository, or to its fork when it comes from one, to push an
  overview.

## Links

- [Lo](https://github.com/withlo/lo)
- [The overview format](https://github.com/withlo/lo/blob/main/skill/references/format.md)

## License

[MIT](https://github.com/withlo/lo/blob/main/skill/checker/LICENSE)
