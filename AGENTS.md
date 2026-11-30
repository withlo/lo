# Working on Lo

## This file

- It holds only rules, as short bullets.
- Never list features, files or folders here, and never describe how something works. That belongs
  in the code and in `docs/`.
- Before you add a bullet, see whether the code, a test or a doc can say it instead.
- There is no `CLAUDE.md`, in any folder: one would stop Claude Code from reading this file.

## The product

- Build what [`docs/design.md`](docs/design.md) says. When a change alters what Lo does, update it
  in the same pull request.
- Lo is read-only. It never edits a repo's files or pushes to a branch, and it writes to GitHub only
  to review, to merge and to form stacks.
- The one ref Lo writes is a repo's definition store: through GitHub's API, as the signed-in
  account, fast-forward only.
- No AI inside Lo: it calls no model and runs no agent.
- No backend and no telemetry. Lo talks only to GitHub and to language servers' official download
  sources.
- Never run a repo's code: no dependency installs, no build steps, no scripts in anything Lo shows.
- Every action has a key and a visible control.
- Text a person reads says "Lo", with a capital L, even mid-sentence. Lowercase `lo` is only for
  names that are code.

## Security

- Everything from a repo, a pull request, GitHub, a language server or another app is untrusted.
  Check it, and limit its size, how much of it there is and how long it may take.
- Parse untrusted code, Markdown and overviews in the background process, which gets no token, no
  files and no network.
- Never put HTML from outside Lo in the page. Draw it from a sanitized tree.
- Draw names, titles and branches from GitHub as text, without their direction controls.
- In the app, only main holds tokens, talks to GitHub and starts programs.
- A token goes only to GitHub, checked at every redirect. It's never in a log, an error, an
  argument, an unencrypted file or the window.
- The window is sandboxed. Loosen what it may load, reach or ask for only for a stated reason, with
  a test that shows the new limit.
- Main checks every message from the window, and reads no path on disk that the window names.
- Main plans a merge, or any other change of several steps. The window only confirms the plan's key.
- What the window must not decide, such as trust, is asked in main's native dialog, never in one the
  window draws.
- Start a program by its absolute path with an argument list, never through a shell, in an
  environment built from nothing.
- Nothing in a checkout may choose a program, or load code into one.
- Language servers aren't sandboxed. Run one only on a pull request the reader trusts, and check
  that again right before it starts or moves.
- Pin everything Lo downloads and runs by its hash. Pin by hand, checked against its publisher, and
  never in CI.
- After changing how a language server starts or what it's told, run `pnpm nx run lsp:live`. CI
  doesn't.
- Switches and variables made for tests do nothing in a packaged build.

## Data

- Send each write to GitHub at most once, and one at a time to a pull request. Settle a lost answer
  by reading, never by sending again.
- Right before a write, check that what it changes is still what the reader confirmed.
- Never lose what the reader typed: keep it until GitHub has it.
- A request to GitHub takes its turn in its account's queue. Go around it only for a stated reason.
- Never edit a migration that's on `main`, since Lo won't start on a database it ran on. Add one.
- Delete only what Lo made, and never through a link.
- When Lo keeps data in a new place, add that to the Homebrew cask's `zap`.
- Git's paths are bytes: not always UTF-8, and not always short.

## Code

- Core packages run anywhere: no Node, no Electron, no git, and no imports but other core packages.
- MIT-licensed packages import only MIT-licensed ones. Nothing imports an app, and only tests import
  test helpers.
- To share code across a boundary, move it to the right side. Never loosen a check, or turn one off
  in place, to get past it.
- Keep no list of features in the app. Each one registers what it adds, and others import only its
  shared files.
- Main says what happened as a kind and its data, and the window writes the words.
- What main pushes to the window isn't in order with its replies. Never let a late value undo what a
  newer reply said.
- In a `switch`'s `default`, return a safe answer when the value can come from outside Lo, such as
  from GitHub. Otherwise throw, naming the value.
- Name a package `@lo/<name>`: one short word, without hyphens, unless clarity needs two.
- Never edit a generated file. Change its source, run `pnpm nx run-many -t codegen`, and commit both
  together.

## Interface

- The interface follows [`design/`](design/README.md). Find and read the part for what you're
  changing before you change it.
- Read [`brand/README.md`](brand/README.md) before you use the mark or the brand's colors.
- What comes by itself never moves what's on screen, takes focus, or takes keys typed for something
  else.
- Only a fresh press confirms what sends, deletes or trusts: never a held or repeated key.
- Make screenshot baselines on Linux only.

## Tests

- Test the behavior you change: in a unit test where you can, through the app only for what needs
  it. Keep logic out of modules that call Electron.
- Tests never reach another machine, the system's keychain, browser or editor, or a real language
  server.
- Pin a sentence once, in the test of the module that words it. Elsewhere, take it from that module,
  or match the kind of message and one key word.
- A git test's time goes to starting git. Build what a file's tests share once for the file.
- Drive the window only once it has drawn. Wait for a frame only in a way that fails saying what it
  waited for.

## Before you push

- Run `pnpm install` in every new clone and worktree. It also sets up the git hooks.
- Run these checks, which CI runs too:

  ```sh
  pnpm nx affected -t lint typecheck test build
  pnpm nx sync:check
  pnpm format:check
  pnpm check:boundaries
  pnpm check:generated
  pnpm check:symlinks
  ```

## Git

- All changes land through squash-merged pull requests. Never commit to or push `main`.
- Commits and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/). The PR
  title becomes the commit on `main`.
- A PR says what changed, why, and how it was tested. Write it with the `pr-writing` skill.
- Docs describe the product and how it works.
- Commit through the git hooks. Update a branch by merging `origin/main`, and never rewrite a pushed
  branch's history.
- No AI attribution in commits or PRs.
- A PR merges only once everyone who wrote its commits has signed [`CLA.md`](CLA.md).
- Repository settings, rulesets, version tags and releases are the maintainers'
  ([`docs/releasing.md`](docs/releasing.md)).
- Merging a new version of the overview checker publishes it.

## Secrets

- Never print, log or commit tokens, passwords or two-factor secrets. Read them into the process or
  environment that needs them without echoing them.
