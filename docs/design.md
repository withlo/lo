# Lo design

## 1. Overview and scope

Lo (as in "lo and behold") is a desktop app for reviewing GitHub pull requests. It's for people who
read far more code than they write, such as someone reviewing the PRs their coding agents open. It
talks to GitHub directly and has no backend of its own.

### Where it beats GitHub's web UI

- **Overviews.** A PR can carry an overview: an explanation a coding agent wrote, with definitions,
  diagrams and walkthroughs tied to the real code. Lo opens it before the diff.
- **The whole repo.** The file tree shows changed files among their unchanged neighbors.
- **Stacks.** Any chain of PRs is a stack: native GitHub stacks, chains of base branches, and PRs
  that contain another PR's commits. Stacks show as a tree, you review them layer by layer, and a
  GitHub stack merges in one request, where other chains merge a layer at a time.
- **Diffs.** Side by side by default, with moved-code detection and rebase-aware "changes since my
  last review".
- **Code.** Syntax-based navigation everywhere, plus types, hovers and exact references from
  language servers on repos you trust.
- **Merging.** Approve and merge on one key, a clear "why can't this merge" panel, and full merge
  queue support.

### Principles

- **Read-only.** Lo never edits files, and never pushes to a branch. It writes to GitHub only to
  review and merge: comments and their attachments, reviews, viewed marks, merges, queue and
  auto-merge changes, and changing a PR's base branch to form a stack or to merge a chain. The one
  exception is a repo's definition store: a change to a term in Lo is a commit to `refs/lo/terms`,
  written through GitHub's API as the signed-in account, fast-forward only, and never to a branch or
  to any other ref.
- **No AI inside Lo.** Lo calls no model and runs no agent. It displays what agents write elsewhere.
- **No backend, no telemetry.** Lo talks only to GitHub and to language servers' official download
  sources. Updates come from GitHub Releases.
- **Never runs a repo's code.** No dependency installs or build steps. Language servers run only on
  repos you trust, and overviews contain no scripts.
- **Keyboard first.** Every action has a key.

### Scope

- **v1:** everything above, plus several GitHub accounts, opening PRs from links, comments and
  reviews, and the full conversation timeline.
- **Later:** a syntax-aware diff view, agent-written widgets in overviews, a web viewer for
  overviews, a cross-repo inbox, reactions, @-mention autocomplete, a browser extension, dependency
  types, GitHub Enterprise, Windows and a mobile app.
- **Never:** editing code, applying suggestions (that's a commit), a Lo backend.

### Platforms and license

v1 ships for the Mac as a signed, notarized download, a DMG and a zip each for Apple silicon
(`arm64`) and for Intel (`x64`), and a Homebrew cask, with Linux builds published as a preview in
deb and rpm packages, each for `x64` and `arm64`. The Linux packages are unsigned and Lo doesn't
install its own updates there. It skips the Mac App Store, whose rules forbid downloading and
running code, which language servers need.

The app is open source under GPL-3.0. The overview skill and the artifact format are MIT, so teams
can copy them into their repos and other tools can read artifacts. Lo shows its license where
GPL-3.0 asks an interface to: the system's About panel names its copyright, says it has no warranty
and may be redistributed under the license, and says where the source is. "Open licenses" opens
`licenses.txt`, which holds Lo's own license and the license of every package and file Lo bundles,
and says where Electron's and Chromium's are, installed beside it. The build fails on a bundled
package with no license, or one GPL-3.0 can't carry.

## 2. Architecture

Lo is an Electron app written in TypeScript. Its interface is built with React, styled with Tailwind
CSS and bundled with Vite, and every code view is a CodeMirror 6 editor: the diff, the whole-file
view, the peek and the comment box.

### Packages

The repo is a pnpm workspace, and a package's folder says where it runs. The core packages, in
`packages/core/`, hold Lo's logic and run anywhere, so a mobile app or a web viewer can reuse them
later. They follow four rules:

- they make network calls with `fetch`;
- storage and secrets are passed in by whatever runs them;
- they never touch git, the file system, child processes, Node or Electron;
- they depend only on other core packages.

The desktop packages, in `packages/desktop/`, run only in the desktop app. The app itself is in
`apps/desktop/`, and the overview skill and its checker are in `skill/`. A check in CI enforces
these rules.

| Package    | Does                                                                                                       | Runs                        |
| ---------- | ---------------------------------------------------------------------------------------------------------- | --------------------------- |
| `github`   | Sign-in and renewal, accounts, Lo's own `fetch` client for GraphQL and REST, rate limits, polling          | Anywhere                    |
| `review`   | The PR model: revisions, comparisons, viewed marks, threads, the pending review, merge rules, review order | Anywhere                    |
| `stacks`   | Finding stacks, the stack tree, turning chains into GitHub stacks                                          | Anywhere                    |
| `diff`     | Line and word diffs, and moved-code detection                                                              | Anywhere                    |
| `markdown` | GitHub's Markdown and HTML, turned into a sanitized tree (MIT)                                             | Anywhere                    |
| `artifact` | The artifact format: its parser and checks (MIT)                                                           | Anywhere                    |
| `checker`  | The checker's command line, published to npm (MIT)                                                         | Node                        |
| `git`      | Partial clones, fetching PR commits and artifact refs, checkouts                                           | Desktop, main process       |
| `syntax`   | Highlighting, and the syntax index's tags and ranking, built with tree-sitter                              | Desktop, background or main |
| `lsp`      | Downloading language servers and their toolchains, and starting, feeding and stopping the servers          | Desktop, main process       |
| `ui`       | Lo's React components and CodeMirror extensions                                                            | Desktop, window             |
| `desktop`  | The Electron app: processes, windows, menus, settings, updates                                             | Desktop                     |

The overview skill uses `checker`, which lives beside it.

### Styling

Tailwind CSS styles everything React renders, on a theme generated from Lo's design tokens with
Tailwind's own colors and sizes switched off, so only Lo's tokens exist. Plain CSS covers what
Tailwind can't reach: the token variables and themes, CodeMirror's theme and decorations, and the
overview's article. Menus, dialogs, popovers, tooltips, tabs and the palette's list come from Base
UI. The design system's rules, tokens and plain CSS are in `design/`.

### Languages

Highlighting and the syntax index both use tree-sitter grammars compiled to WebAssembly, parsed in
the background process. One set of grammars covers highlighting, navigation and, later, the
syntax-aware diff. A small bridge turns tree-sitter's output into CodeMirror highlighting.

### Processes

- **Main process.** It holds the GitHub tokens, makes every GitHub call and owns the database and
  the syntax index's store. It starts git and language servers as child processes and speaks the
  protocol with the servers itself.
- **Window.** It draws the interface in a sandbox with no access to Node or the file system. It asks
  the main process for data through a small, typed set of messages, and it never sees a token. When
  it crashes, the main process loads it again ("A window that stops", section 13).
- **Background process.** Parsing and highlighting, the syntax index, diffs and moved-code
  detection, and Markdown and artifact parsing run in one background process, each job with a time
  limit. The main process measures its memory while it works, and restarts it when that passes a
  cap, so a hostile file can't freeze Lo or exhaust its memory. It gets no tokens: the main process
  reads git and hands it file contents, and the window gets its results directly. Main sends it work
  of its own too, for the syntax index's parsing, in a queue behind the window's: those jobs run one
  at a time, so the index never slows what you asked for.

### Untrusted content

Everything a PR contains is untrusted: code, Markdown, images and artifacts.

- **Scripts.** The window loads only Lo's own files, and a content security policy blocks every
  other script.
- **Markdown** is sanitized before it's shown, and so is an overview's SVG figure, which is drawn in
  the page.
- **An SVG among a post's images,** as most badges are, is shown only as an image, where it runs no
  script, loads nothing and takes no click. A file of a few hundred bytes can still hang a window
  for good, so the window never gets the file: main reads it, and writes a new one when it's as
  plain as a badge. That's filled shapes, words, thin solid lines, gradients along a line, clips
  that are rectangles, and small pictures, all within one limit on how much is drawn. A file with
  anything else isn't shown, since what's left without it might say something else. Only a blurred
  copy of words is left out, when the same words follow in the same place, as shields.io draws a
  shadow: the words are drawn anyway.
- **Images** load only through the main process, and only from GitHub's image hosts. Main adds the
  account's token only for an attachment's address on github.com, which needs it in private repos;
  the signed and proxied addresses GitHub renders need none. An address GitHub signed never leaves
  main: the window knows an attachment by its lasting address. An image fetched as one account is
  shown only to tabs acting as that account: its address in the window names the account, since the
  window shows again what it has loaded without asking main. Main keeps avatars and attachments as
  files, 128 MB at most, so they show at once the next time and while GitHub is silent, and checks
  each again whenever it reads one. Each attachment is kept for the account that fetched it, and
  goes as you remove that account from Lo. Main measures each image too: how big one is drawn before
  it's there is what main last measured at that image's own address, never what the window or a post
  says of it, so nobody's comment can change the size of someone else's image.
- **Videos** attached to GitHub come the same way, under the same rules, on a scheme of their own:
  what the window may load as an image it can't load as a video, nor the other way round. Main hands
  over an MP4, MOV or WebM, by its first bytes, of 100 MB at most, a part at a time as it's played.
  Nothing in the window can read an image, a video's file or a picture a video draws. Filling the
  screen with a video is the one permission the window has, and only Lo's own page.
- **Links** open only `https` addresses, in your default browser. In a comment or an overview, an
  `http` one opens over `https` when it's on a public name with no port. Any other, such as
  `http://localhost:3000`, is copied for you to open. Each link shows where it goes before you
  follow it, unless its words are that address. A right-click on one, or `Menu` or `⇧F10`, opens its
  page in the browser, a pull request's too, which a click opens in Lo, or copies the address as it
  was written. The window can't navigate away or open new windows.

### Local data

- **Database.** A SQLite file holds cached PR data, how big the images in comments are, "last seen"
  revisions, the account to use per owner, recent PRs, unsent comment text and the repos Lo has
  offered to trust once.
- **Settings file.** `settings.json` in `~/.config/lo/` holds the settings, among them which repos
  and PRs you trust to run language servers. The window shows that list but can't write it: only the
  main process does. It adds an entry only once its own dialog says "Trust", and the window can ask
  it to take one out.
- **Tokens** are encrypted with a key kept in the system keychain, and stored in the database, one
  per account. On Linux that's a keyring, such as GNOME Keyring or KWallet: when none answers, Lo
  asks for one rather than keep a token as good as unencrypted.
- **Repo copies.** Each repo gets a bare partial clone in Lo's cache folder. On a Mac that's the
  folder macOS keeps for the user's caches outside the home folder (`/var/folders/…/C/Lo`), so no
  settings a tool reads from the folders above its own, such as `~/.cargo/config.toml`, reach the
  language servers Lo runs there. The servers and toolchains Lo downloads, and the syntax index's
  store, are in that folder too.
- **Images and comments.** Avatars, the images attached to comments and the HTML GitHub rendered for
  posts are in Lo's cache folder too, for you alone to read, in folders of each account that fetched
  them. Their names are hashes. Removing an account deletes its folders, and what isn't used for a
  month goes too.

### Per-system code

The keychain, link handling, menus and key modifiers sit behind small interfaces, with a Mac and a
Linux implementation of each.

### Updates

Lo checks the releases of `withlo/lo` on GitHub, and nothing else: 30 s after its window is up,
every 6 hours, and whenever it's asked, from Settings, the command palette, the app menu or the
overview's "Get a newer Lo". The `updates.check` setting turns off the timed checks only. Only a
packaged Lo that carries an `app-update.yml`, which only a release build writes, checks, so a build
run from source and a zip made from a branch never do, and no id of the copy goes with a check. Lo
offers a version only if it's newer than itself, and a release is never offered a prerelease.

The offer is a toast that waits until it's acted on and never takes focus. It shows the first line
of the release's notes as plain text, and "What's new" opens the release's page, whose address Lo
builds from the version, never from the feed. How a copy takes a newer version is decided from where
it runs, as it starts and again for each offer:

- **Lo installs it,** on a Mac, from an Applications folder it can write. Nothing downloads until
  you press "Update". The release's zip has its SHA-512 checked against `latest-mac.yml`, then goes
  to Squirrel.Mac, which installs it only if it's signed by the running Lo's team and bundle ID. It
  installs when Lo quits, or when you press "Restart to update", which quits Lo as any quit does, so
  each feature stops first.
- **Homebrew updates it,** where Lo is in an Applications folder and Homebrew keeps a `lo` cask
  (`/opt/homebrew/Caskroom/lo` or `/usr/local/Caskroom/lo` exists). Lo never replaces such a copy,
  which would leave Homebrew's record of it wrong. The toast gives
  `brew upgrade --cask withlo/tap/lo`, with a "Copy" button, and "What's new" and "Hide".
- **Lo moves first,** on a Mac, from the disk image, a translocated download or any folder but an
  Applications one. "Move Lo to Applications" moves it there and starts it from there, asking before
  it replaces a Lo that's already there.
- **Lo tells you and links the release page,** on Linux, and on a Mac where Lo can't write its own
  folder. "Download update" opens the page, and you install the new package or app yourself: Lo
  never runs a package manager.

### Build order

The core packages and the app's shell don't depend on the code view, so they can be built first. The
diff view is proven before anything else is built on CodeMirror: it must hold up on a large real PR,
with review threads on both sides, hundreds of files in one scroll and Vim keys. If CodeMirror can't
hold up there, the diff falls back to a read-only renderer, and CodeMirror stays for comment boxes
and the whole-file view.

## 3. GitHub, git and accounts

### Sign-in

- **Accounts.** Each account signs in through GitHub's device flow: Lo shows a code and opens
  GitHub's sign-in page. Lo can also import accounts from the `gh` CLI.
- **Renewal.** Tokens expire, and Lo renews them by itself. If GitHub refuses a renewal, that
  account is signed out and the others keep working.
- **Scopes.** Lo asks for `repo` (read and review private repos, and merge), `read:org` (team review
  requests and code owner teams) and `workflow` (GitHub refuses to merge a PR that changes
  `.github/workflows` without it).
- **Which account.** A PR opens with the account that can see its repo. If several can, Lo asks once
  per owner and remembers the answer. While tabs of the repo are open, its next PR opens with the
  account they act as, as long as that one can see it. Opening never waits to find out: the tab
  opens at once as the account Lo's own memory names (the open tabs' one, the one remembered for the
  repo, the one that opened the PR last, the owner's, or the only one there is), and asks GitHub
  which can see it only when that one can't, or when there's none to name. With no account, a public
  PR is read signed out. Once one that can see it is added, from that tab or anywhere else, every
  tab read signed out goes on as it, with what's on screen in place. Where two tabs ask, and the
  second is answered otherwise than the first, it asks again, of the first's account. "as
  rozed-bot", at the end of a PR's header, or of a merge queue's or a glossary's title, changes it
  for the whole repo: every open tab of it, its merge queue and its glossary. It's there on a page
  that can't be read too. Lo remembers that for the repo, over its owner's answer. Drafts stay with
  the account that wrote them, and nothing is sent as an account other than the one shown, but for
  one thing: auto-merge turned on with your approval is turned off again after a push as the account
  that turned it on.
- **Blocked by an org.** If an organization blocks third-party apps, Lo shows GitHub's link to
  request approval.

### GitHub API

- **GraphQL** covers PRs, files, reviews, threads, viewed marks, the timeline, stack membership and
  the merge queue.
- **REST** covers the Stacks API, async merges, a branch's rules, commit comparisons, repo trees and
  refs.
- **Client.** Lo makes both through its own small client on `fetch`, typed from GitHub's published
  REST description and GraphQL schema, with one client per account.
- **Requests at once.** What the reader waits on goes first, and at once. Each account has a queue
  that keeps up to 16 requests under way: one write, and 15 reads. That's room for all that a PR of
  a few hundred files asks for as it opens or refreshes, so no page of its files waits a round trip
  for the stack or the threads. GraphQL answers seven of the reads at most, as GitHub limits its
  servers' time. Writes go one at a time, at least a second apart, as GitHub asks, and never wait
  for a read. Of the reads, those the reader is looking for go first, among them the check of the PR
  on screen and what their own comment or merge changed; then the rest of what the tab on screen
  shows, while fewer than four are under way; then, one at a time, what nobody waits for, such as
  the other tabs' polls and stacks. So ten tabs that refresh together ask for no more at once than
  one does. A stack that a merge or a change to it needs is one the reader waits for, and one the
  tab on screen doesn't know yet, or refreshes, comes with the rest of the tab. A read moves up or
  down as its tab is shown or hidden, but one a press waits for, such as a merge's, keeps its place
  wherever the reader goes. One several parts of Lo ask for at once is asked once, and a closed
  tab's are cancelled. Review threads, which GitHub takes longest over, come 50 a page where Lo
  knows there are more, several pages at once. A read that has waited half a minute goes next,
  whatever else waits, once GraphQL's time allows it.
- **A new PR's files.** The first time you open a PR on its diff, Lo asks for the first 100 of its
  files beside the PR itself, and uses them where they're of the head GitHub then gives: the diff
  comes a round trip sooner. Where they aren't, that request was for nothing, and Lo asks again:
  after a push in between, and for a PR that only deletes files or changes none, whose files name no
  head. It's for nothing too where the PR isn't there or you leave it meanwhile, and for a layer
  whose diff starts at the layer below. So it isn't done without an account, for a PR Lo has saved,
  or while GitHub has Lo wait or go slowly.
- **A push's files.** `⌘R` on a diff asks for all the PR's files again beside the PR itself, by the
  ETags GitHub gave them, where Lo has read them from GitHub since it started. With no push, GitHub
  answers that they're as they were, and none of it counts against the rate limit. With one, the
  diff comes a round trip sooner, unless the push adds a page. It takes the requests it would have
  taken anyway, and a few for nothing where the push takes pages away, or only the base changed. A
  push can land between any two answers, so Lo uses only the pages whose files name the head GitHub
  gives, and asks for the others again. A page with only deleted files names none, so once it's in
  Lo asks GitHub which head the PR is at, and drops the list if that's another. While GitHub has a
  newer head than the diff's, the diff waits for the local copy, or for you to load the push. Past
  ten pages, 1,000 files, Lo waits for the head first.
- **GitHub's limits.** The queue keeps to them: 100 requests at once, and 60 seconds of GraphQL's
  own time in a minute. Once GraphQL has taken 20 seconds of the last minute, its reads that nobody
  waits for hold off, at 40 so do those of the rest of the tab, and at 60 its reads go one at a
  time, while writes and REST reads go on. A read nobody waits for that has waited half a minute may
  start past 20 seconds, but never past 40, with each request under way counted for the 10 seconds
  it may take, so none of them takes it to 60. Everything goes one at a time for 10 minutes after
  GitHub asks Lo to slow down. A request GitHub never answers counts for 10 seconds, the most it
  gives one. When GitHub asks for two waits at once, the longer one holds, and when Lo says it tries
  again at a time, it does.
- **Reads and writes.** A comment, reply, edit, resolve, delete or review is done when GitHub
  answers it: the answer says what the PR holds now, and every view shows that before anything is
  read back. It's still read back, since it may have changed again on GitHub before Lo's next check.
  Each write names what it changes, down to the thread or comment. What a read sent before the write
  finished says of that never replaces what's on screen, but everything else it brings does, so a
  push or someone else's reply shows as soon while you mark files or comment. The read is then made
  again: at once the first time, and if writes overtake it again, after twice as long as it took, so
  quick replies don't have GitHub read a large PR's threads without end. A PR's head never goes back
  to the one before a push, a merged PR never goes back to open, and what's read is as old as its
  request, not its answer.
- **Polling.** The open PR is checked every 10 seconds while Lo is in front, and every 20 while it's
  on screen behind another window, as beside a browser, or in front of nobody, once the computer
  goes untouched for 2 minutes; its merge queue every 20 seconds. Each poll asks first whether
  anything changed, and reads again only what that changed: a comment or a CI job that ends reads
  none of the details, which are its title, branches and state, and its files with your viewed
  marks. As a PR opens, its timeline, its threads and whether it can merge are read beside its first
  check, not after it, and show as they come. Where the timeline is on screen, so is GitHub's HTML
  of the description, unless some was kept, so it draws with the rest. Each is then held to that
  check, and to those of the 20 seconds after it: where one says something else than the read does,
  or dates a change to when the read went or later, by GitHub's clock, it's read again. What puts it
  right takes its place without being said to be new. While no check comes in, they're read again as
  they get old, like the details, and by `⌘R`. REST calls use ETags, so unchanged answers don't
  count against the rate limit. Between its checks Lo asks only that, by the ETag GitHub gave the PR
  last: every 3 seconds in front, and every 10 behind. A comment, a push, a new title, a merge or a
  close moves that, and has the PR checked at once, so it shows within seconds of GitHub having it.
  One it doesn't answer within 10 seconds is dropped, and the next check asks the same. A CI job
  that ends rarely moves what that asks, so while any of the head's check runs are going, Lo asks
  beside it how many have finished. That's free too until another does, which has the PR checked at
  once. A commit status, as Jenkins or Prow posts, waits for the next check. Once GitHub says that a
  PR changed, there or while its tab was behind or closed, its timeline is read beside the check,
  not after it, and held to that as a first read is. Where one of GitHub's servers is behind the
  check, what it would take away stays, and is read once more 5 seconds later. Auto-merge that Lo
  turned off stays off for 5 seconds too, while a server still has it on: a read from then on is
  believed. A line comment that's only edited, or a file marked viewed on github.com, moves nothing
  GitHub says of the PR, so the details are read again as Lo comes back in front after a minute or
  more away, and every 5 minutes: each shows then. Nor does GitHub say when it has gone over your
  marks for a push, so they're read once more about 20 seconds after one. A PR in another tab is
  asked about every 30 seconds. Once that finds a change, Lo reads again what the change touched, so
  the PR is up to date when you come back to it, if it has been on screen since Lo started. It does
  that 5 seconds later, since not all of GitHub's servers have a change at once, one request at a
  time over all the tabs, and only while nothing on screen waits. A read that fails there isn't
  tried again until the PR changes again or you come back to it. While less than half of the hour's
  limit is left, or once Lo has been out of front for 3 minutes, tabs behind are only asked about,
  and what changed is read after that. A merge GitHub is running for you is asked about after half a
  second, then each time a quarter as long again has gone by, half a second at least and 10 at most,
  for 10 minutes. A repo's stacks are checked every 2 minutes while one of its PRs is on screen and
  for 10 minutes after, and otherwise once one is shown again. Everything slows to every 5 minutes
  while Lo is off screen: minimized, hidden or behind a locked screen.
- **Rate limit.** Lo tracks how much of the limit is left, slows polling when it runs low and tells
  you when it does.
- **Refresh.** `⌘R`, or `F5`, reads the tab on screen again at once, whatever the interval: a PR's
  details and checks, then what its view on screen shows, then the rest of what the tab shows, its
  stack included; a merge queue's tab reads its queue, and a glossary's tab its repo's definitions.
  A push it finds goes on screen at the reader's file and line, unless a comment box is open or
  they've done anything since: then it waits in its banner. With the merge panel open on a revision
  that isn't the newest, it shows the newest, as the panel's "Show r5" does. A base branch that
  changed so the diff starts elsewhere is offered the same way: "The base branch changed", with
  "Show latest". Its requests wait for the rate limit as polls do, and the tab's mark in the strip
  turns until they're in, and for 400 ms at least, so a quick answer still shows it. One that can't
  reach GitHub says so in the header as it fails. Lo's own polls wait 25 s to, so a blip says
  nothing.

### The local copy

- **What it fetches.** Each repo gets a bare partial clone. Lo fetches PR heads
  (`refs/pull/<n>/head`, including PRs from forks) and base branches as it needs them, and nothing
  when the clone has the head and base GitHub names. It keeps every revision it has fetched under
  its own refs, so force-pushed commits survive.
- **What it works out once.** Which files changed between two commits, which of them were renamed
  and which `.gitattributes` calls generated never change, so Lo keeps what git said of them in the
  clone, and a pull request you've read shows its diff sooner after a restart. An answer that isn't
  as Lo wrote it, or that another git gave, is asked for again. Past 16 MiB in a clone, those unread
  for the longest go.
- **Overviews don't come through it.** Lo reads each PR's artifact ref (`refs/lo/pr/<n>`) through
  GitHub's REST API, with or without git: it watches the ref with ETags, then reads the tree of the
  commit it holds, by the commit's ID, the artifact's files by their IDs, and the commit, for who
  wrote it, and keeps them so an overview shows at once, offline too, and before a tab opened again
  knows which account it acts as. The text alone it asks for by its path in the commit, beside the
  tree, and uses only if it's the file the tree names; else it reads it by its ID. As a tab opens,
  these reads go ahead of polls, one after another: the ref, the tree with the text, the first
  figures it names and the commit. The code an overview shows comes from the local copy.
- **The repo's definitions come the same way.** Lo watches `refs/lo/terms` in the base repo with
  ETags, and for a commit it hasn't read, reads the top of its tree and `terms.json` by its ID,
  never one larger than the store may be. It reads them for a tab with an overview to show, after
  the overview's read, so the overview never waits for them: as the tab is shown, if they weren't
  read in the last 30 s, and every 5 minutes while it's on screen, never sooner than GitHub asks of
  polls (`x-poll-interval`, 5 minutes for a ref). As the PR merges, where a term waits for it as
  they were last read, it reads them by themselves, three times at most, behind the account's other
  requests (section 8): those follow the merge, not an interval, so that wait doesn't hold them, and
  the next poll counts from them. Where none waits, the poll is all there is. A glossary's tab,
  which shows nothing else, reads its repo's as its account, ahead of reads in the background: as
  it's shown, if they weren't read in the last 30 s, then every 5 minutes, checked every 30 s, while
  it's in front and Lo is. While a check fails because GitHub gave no answer, returned an error of
  its own or reached its rate limit, the tab keeps the terms GitHub gave the account. Refused, as
  signed out or unable to see the repo, it says why in their place until a check goes through,
  whatever the next failure is, after a restart too. Terms kept from before Lo started, or before
  the repo's account was switched, are listed only where GitHub gave them to the account itself and
  hasn't refused it since: until its first check, and offline. What another account read, or
  changed, is never listed to one GitHub hasn't given it to. One read serves every tab of the repo
  that acts as the same account, and a read that began before a change Lo wrote never puts back what
  that change replaced. What's read is kept for 30 days after its last read, up to 16 MiB of files
  in all. With them, or where the repo has none yet, Lo asks once whether the account has push
  access (`viewerPermission` `WRITE`, `MAINTAIN` or `ADMIN`), which a change to a term needs.
- **A change to a term is written through the API too.** In one turn of the account's writes, Lo
  asks again for push access, reads the ref and `terms.json` afresh, makes the change in the
  background process, and writes a tree holding `terms.json` alone and a commit of it on the one the
  ref holds. It moves the ref with GraphQL's `updateRefs`, from that commit only and only by a
  fast-forward: GitHub's REST API moves a ref under `refs/lo/` that isn't a fast-forward, and can't
  be told which commit it should still hold. A repo's first definitions make the ref, only while
  there's none. A term is added to wait for a PR, or one that waits is changed, only while the PR is
  open, which Lo asks right before. One change to a repo's definitions is written at a time. When
  the ref moved meanwhile, Lo reads it again and makes the change again, three times at most, but
  never over a term that changed since the change started: that comes back to whoever made it. A
  move whose answer was lost is settled by reading the ref, never by sending it again.
- **Sign-in.** Git signs in with the account's token, and your git config is never touched.
- **Checkouts.** Trusted repos get a checkout at the PR head for language servers. The old side is
  read straight from git.
- **A PR read before** opens on what Lo saved of it, without waiting for GitHub or for a fetch of
  another tab's: its header, timeline and threads as GitHub last gave them, and its files and diff
  from the copy, at the revision GitHub last named. After a restart, offline, or while GitHub is
  slow to answer, it can be read all the same. What GitHub then says changes in place, and a push Lo
  hadn't seen waits in its banner once the diff is drawn, as one made while you read does. Loading
  it shows what changed since you last looked, as opening there does. Where the PR's base has moved,
  the files and their diff change together, once you've done nothing for a second: never while you
  type, select, or have a dialog or a menu open. A comment sent before then goes on its line as
  GitHub has it now. The base GitHub names is the newest push's: an older one on screen goes on
  starting where it did until the newer one is loaded.
- **Before the copy is ready.** Lo shows GitHub's own diff, builds the file tree from GitHub's API
  and shows the overview. A stack's layer shows GitHub's comparison with the layer below instead,
  which lists 300 files at most. When GitHub can't compare them, the layer shows its own pull
  request's files, and the status bar says the layers below are included. Whole-file context,
  navigation and rebase-aware comparison turn on when the copy arrives, with progress shown.
- **Cleanup.** Settings shows how much space the cache uses and can clear it. Repos unused for 30
  days are removed, with their checkouts and what their language servers keep. The cache also has a
  size cap, 10 GB by default and changeable in Settings, which counts all of it but the toolchains
  language servers use and the comments and images Lo keeps, which have caps of their own. Past it,
  checkouts and what language servers keep go first, least recently used first, since Lo gets them
  back without a fetch, then the least recently used copies, each only while the cache is still
  over. Nothing of a repo that's open or that a language server runs on goes, and its checkouts and
  what its language servers keep don't count toward removing anything else.

### When git is missing

If git isn't installed or is too old, Lo says so when it starts, with how to install it and a "Check
again" button that finds git without restarting Lo. Until then, PRs open with GitHub's diff, the
file tree and the overview, and nothing that needs the local copy.

## 4. Stacks

### What makes a stack

PR B sits on PR A when any of these is true. When more than one is, the first in the list wins.

1. **GitHub stack.** GitHub says they're adjacent layers of a native stack.
2. **Base branch.** B's base branch is A's head branch.
3. **Shared commits.** B contains A's latest commit. If B contains several open PRs' commits, its
   parent is the nearest one: the PR whose latest commit is closest to B's.

A base branch with no PR, such as `feature-x`, is the stack's root, just like `main`. A PR can have
several children, so a stack is a tree, with children in the order they were opened.

### Finding stacks

When you open a PR, Lo reads what's around it, not the repo's whole list, which in a large repo
takes GitHub ten seconds and more. It asks for the PRs onto the PR's branch and from its base
branch, those that share its commits, its GitHub stack's other layers and the merged ones it was on.
Then it asks the same of those, all at once, a step at a time until nothing new turns up. A PR in no
stack takes two requests, however large the repo is.

Who else holds a commit takes GitHub longest, a third of a second for each in a large repo, so
nothing waits for it. The stack of the PR on screen shows as soon as its branches give it, and Lo
asks for its commits first and alone. A merge takes the commits of the PR and of every layer below
it, so for those Lo asks about every commit, up to the 200 GitHub lists, and reads every page of who
holds one. What GitHub leaves out or fails to answer it's asked for again at once. After that it's
not known, which Lo never takes for "nobody": the tree says some PRs may not be shown, and the merge
panel that the merge may include other PRs' commits (section 11).

As Lo polls, it asks GitHub for the repo's PRs that changed last and for its GitHub stacks, both
free while nothing changed, and reads again only what did, as far as it's around its tabs. A push to
a tab's own PR has that done at once, whether or not GitHub lists it yet. When more changed than
that list holds, as while the computer slept, everything is read again. Neither shows a push
straight to a branch no PR comes from, a branch that becomes protected without a ruleset, or a
change GitHub lists over a minute late. So while Lo is on screen, the stack in front is also read
whole every ten minutes: its nearest 50 layers, what's on their branches, and who holds the 100
latest commits a merge would take. For another tab, that waits until it's in front.

Finding stacks takes a tenth of an hour's rate limit for one repo at most, and a fifth for all of an
account's. Past that, Lo still reads the PR on screen, its links and its commits, and what's nearest
it is read before the rest. What the limit leaves out counts as not known, and never stops a merge.

Everything the PR sits on and everything on it is read. The rest of the tree, the PRs on those same
lower layers, is read further out up to 30 of them, and who holds the commits of all but the PR and
what's below it up to 200 commits. An unprotected `develop` with a release PR open can hold
hundreds.

### After a merge

A stack keeps its layers once they merge or close: its tree and its overview show from any of them,
in a tab opened afterwards as in one that was open. Merging, converting and where a diff starts go
by the open PRs alone. Lo adds the layers that landed from what GitHub keeps of the PR on screen:

- **GitHub stacks.** Every layer, open, merged and closed, in GitHub's order, whatever became of
  their branches.
- **Chains.** Each PR's timeline keeps the branches it was on. A layer sat on the PR whose head
  branch it was on while that PR was open. A branch it left before that PR was over doesn't count,
  so one picked by mistake joins nothing. Below a layer, Lo follows its branches' PRs down; above,
  it looks through the repo's PRs that were open when the layer merged or closed, up to 300, a page
  at a time, so a write or a refresh that's due waits for one page at most. Past that, or any other
  limit on how far it looks, a note says layers may be missing.
- **Shared commits.** A layer sits on one that landed while it holds that PR's latest commit.
  Rebased since, it doesn't, and nothing else tells them apart from two PRs: they have no tree.
- **An open layer over a closed one.** One still on the closed PR's branch, which GitHub never
  moved, shows no sign of a stack, so Lo doesn't look for one: its own tab has no tree unless its
  overview names the stack. The closed layers' tabs have it in theirs.

Lo reads this for a PR that merged or closed, and for an open one whose stack shows signs of a layer
that landed, as the account the tab acts as. Its open layers show meanwhile. A stack whose layers
have all merged or closed isn't read again, and a merged PR waits for none of it. A stack's overview
shows even when no other layer can be found: the PR's own overview names it, so the tree's section
has its row, the one layer, and why there are no others.

### Layer diffs

- **One layer.** Each layer is compared against the layer below it, not the stack's root, using the
  local copy of the repo. Until the copy is ready, the diff is GitHub's comparison of the two
  commits. A layer on its base branch, such as a GitHub stack's, already starts there, so its diff
  is GitHub's own, unless it was pushed before the layer below: GitHub's then shows both layers'
  changes, and Lo's only its own.
- **Several layers.** Any run of layers, each sitting on the one before, can be viewed as one diff,
  from where its bottom layer's changes start to its top layer's head, and so can the stack from its
  bottom up to any layer. A layer rebased, or updated from its base branch, since one below it
  landed has other PRs' changes between them, so no run holds both: the stack then goes down to the
  lowest layer its top still holds. Of a layer with 20 commits or more, Lo reads the newest 20, so
  it can't tell and takes it to hold the layer below: if it was rebased, a run of both may show
  other PRs' changes. A run is chosen in the stack tree, and opens on its diff in a view of its own,
  with a bar that names its layers and goes back to the layer it was chosen from, as `Esc` does. The
  tab names its top layer, as the heading does, since a run's diff ends at its head. A run marks no
  file viewed, compares no revisions and has no overview, since each of those is a layer's own. It
  isn't restored after a restart. When GitHub can't compare a run from where its bottom layer
  starts, the bar says only the top layer's pull request shows, and that the local copy's diff
  replaces it once it's ready, without the run's branches and file count, which describe the run.
- **After a merge.** When a lower layer is squash-merged, the layer above is compared against the
  merged layer's last commit. Changes that already landed stay hidden, and the layer is marked
  "needs rebase." A layer that needs a rebase shows its stack even when it's the only layer left.
- **A layer read before** starts where it did when you last had it on screen. Once GitHub has said
  which base it's on, where the layer starts is worked out again with that, as if nothing were
  drawn, and the diff changes once, for both. Until Lo knows the stack as GitHub has it now, reading
  the repo's PRs around it again if it must, the diff stays as it is, whichever answers first. That
  includes who else holds the layer's commits, open or merged, so a layer never opens on the changes
  of one squash-merged a while ago, and one whose commits GitHub doesn't say enough of keeps its own
  start. A newer push starts where the head before it did until the stack says otherwise.
- **Found late.** When Lo knows the stack before the diff is drawn, the diff starts at the right
  place. When it learns where a layer starts only after the diff is on screen, the diff stays as it
  is, and a banner offers the change: "#4821's diff includes #4819's changes" with "Show only
  #4821's". The button reloads the diff from there, as loading a newer push does. The banner goes
  once the diff on screen starts where it offers, or once it's dismissed: for that layer, or for all
  stacks, which Settings › Pull requests turns back on.

### The stack tree

The tree sits at the top of the left panel, above the files, whenever the PR on screen is in a
stack, and only then. A PR alone shows its stack of one when it needs a rebase, to say why, and when
Lo couldn't read all that's around it, to say that some PRs may not be shown. While a stack is read
again, its tree stays as it was. A tree found once the files are drawn comes above them with the
panel's scroll held, for a PR that merged or closed, so no file moves. So do the stack overview's
row, and layers that landed, where they come late in a tree. Opening the stack overview, or stepping
to another layer, brings its row into view where it isn't. While a GitHub stack's layers are read,
rows hold their place, and while merged PRs are looked up, or once reading again a stack from a
while ago has taken a second, a ring in its head says so. Its head says how many layers there are
and how they were found: "GitHub stack · 4 layers" when every layer is in one GitHub stack, "Branch
stack · 4 layers" when none is, and "Stack · 4 layers" otherwise. Once layers have merged or closed
it counts them: "2 of 4 merged", "4 layers · 1 closed", or "4 merged". GitHub stacks can't branch,
so a tree that branches can hold a GitHub stack along one path and other layers off it, with a note
under the rows for each GitHub stack in it, naming its layers: "#4790, #4797 and #4803 are a GitHub
stack." Each layer shows its title, number, author, review state, the state of its checks, its place
in the merge queue, any "needs rebase" mark, whether it has an overview, how many of its files
you've viewed (for the layer on screen, of the files its diff shows), and how many of its review
threads are unresolved (for the layer on screen, as its threads panel counts them, and for the
others, of the first 100 threads GitHub lists, with a plus when there are more). One that merged or
closed shows only its title, number, author, when it did, and whether it has an overview, and its
title is set back while another layer is open. The tree scrolls when the stack is longer than its
share of the panel, and keeps the layer on screen, or the one the keyboard moved to, in view as they
change and as the space around the tree does, unless you've scrolled the tree yourself since: then
it stays where you left it until another layer is shown. `]s` and `[s` walk the tree from top to
bottom, finishing one branch before starting the next, and stop at either end. Showing a layer isn't
a jump, so `⌃o` doesn't go back to the one before. A link to any layer opens the whole stack in one
tab, at that layer, and each layer keeps its own place. One shown for the first time has the title
and state its row has until GitHub gives them.

When the stack has an overview, its row comes first in the tree, above the base branch. Showing it,
from the row, with `g s`, or from the line on each layer's overview that says the layer is part of a
stack, puts the stack's overview in the Overview view in place of the layer's own, as a place in the
tab's history; the header, the diff and the timeline stay the layer's. After its tl;dr, Lo adds
**Layers**: each layer as the tree draws it, with its overview's tl;dr, else the first line of its
description that isn't a heading. While the layers or their overviews are read, their place is held,
so nothing under them moves. Signed out, Layers says to sign in to see the stack. Its code blocks
show the whole stack's change, and go to all its layers as one diff. Showing a layer shows its own
overview again. All of it works once the layers have merged, from the commits they merged at.

### Turning chains into GitHub stacks

"Make this a GitHub stack" lists what will change and asks before doing anything:

1. Any PR found through shared commits gets its base branch pointed at the head branch of the PR
   below it.
2. Lo creates the stack through the Stacks API, from the bottom PR to the top.

GitHub stacks can't branch, so for a tree Lo converts the path through the layer you're on. The
option isn't offered when a PR comes from a fork, when GitHub's Stacks API isn't there for the repo
(it answers 404; github.com has no setting that turns stacks on), or when a PR is already in a merge
queue. The tree offers it in a line over its rows, and the merge panel in a box under its methods,
for a chain it merges only once it's a GitHub stack. Either can be dismissed for that stack, or for
all stacks, which Settings › Pull requests turns back on, and a dismissal in one place takes both;
`gS` and the layer's menu still convert it. Dismissing the offer to convert a branch stack leaves
the offer to add layers to the GitHub stack below them, which the stack may come to need.

## 5. The file tree

The left panel shows the repo's files as a tree, at the commit on screen. Its edge drags to widen or
narrow it, between 220 and 480 px, and `>` and `<` do the same while it has focus, a step at a time;
a double-click on the edge, or `=`, puts it back to 300 px. `Esc` during a drag puts back the width
it had. Let go near the window's side, the edge closes the panel. `⌘\` or the button at the start of
the header's cluster opens and closes it. Whether it's open, and its width, are the window's, the
same in every tab, and kept when Lo restarts.

### What it shows

- **The whole repo.** Folders that contain changes start open, and the rest start closed. A closed
  folder shows how many changed files it holds. One you open or close stays as you left it, for as
  long as the tab is open. The tree is first drawn once Lo knows what changed, so no folder opens by
  itself, and while the next one is read, as after a push, the last one goes on.
- **Changed files** carry their marks: added, modified, deleted or renamed, plus viewed state and
  comment counts.
  - A deleted file appears where it used to be.
  - A renamed file appears at its new path and names its old one.
  - Generated files and lockfiles are marked as generated.
- **Unchanged neighbors** are dimmed.
- **Compact folders.** A chain of folders with one child each, such as `src/api/handlers`, shows on
  one line.
- **Changed only.** One key filters the tree down to changed files, still as a tree.

### Modes

- **Tree and review order.** The tree is the default. One key switches to review order: a flat list
  with each source file followed by its tests (matched by name, such as `foo.ts` and `foo.test.ts`,
  `foo_test.go` or `test_foo.py`), then config (JSON, YAML and TOML files, dotfiles and `.github/`),
  then generated files. The diff scrolls in the order the panel shows.
- **Comparing two revisions.** The tree highlights only the files that changed between them.
- **Stacks.** The tree shows the changes of the layer on screen, or of every layer in view when
  several are shown as one diff.

### Using it

- **Changed files.** Selecting one scrolls the diff to it, focus staying in the tree, and `→` or `l`
  goes on to its code. The tree follows the diff and highlights the file the keys act on: the
  cursor's while its line is on screen, or else the one at the top, which the header pinned there
  names too.
- **Unchanged files.** Selecting one opens it read-only in the whole-file view, and `⌃o` returns to
  where you were.
- **Finding files.** `⌘P` finds any file in the repo, with changed files listed first.

### Where it comes from

The tree is read from the local copy, or from GitHub's API until the copy is ready. In very large
repos, a folder's contents load when it's opened, and those of the folders that start open come with
the tree.

What changed takes no download once the copy has the commits, but for one thing: telling a renamed
file from one deleted and another added takes what's in them. Where that takes GitHub longer than
three seconds, or fails, the tree shows both files, and the one renamed file once it's known.

## 6. Diffs

### The diff view

Each file is a CodeMirror side-by-side diff, and all files sit in one scroll, in the order the left
panel shows. Lo computes the diff itself, so the same view shows GitHub's diff, the local diff,
rebase-aware comparisons and moved code. Both sides stay aligned, including around review threads.

- **Layout.** Side by side by default, where each side has room for about 45 characters of code: in
  a diff 900 px wide. A narrower one draws inline, where two sides would wrap every few words, and
  keeps the layout chosen for when it's wide enough again. `gi` switches between the two, and in a
  diff under 900 px it asks for side by side there too, which Lo keeps for every diff that narrow,
  across restarts, until you ask for inline, with `gi` in one or as the setting. A panel that opens
  beside the diff can take it under 900 px, and closing it brings the two sides back. As the layout
  changes, by `gi` or with the width, the cursor's line stays where it is, or the line at the top of
  the screen where the cursor is off it, or the line a comment box you're writing in is under. By
  either end of the diff it's as near to there as the scroll goes, and back there as the layout
  changes back. A thread or a comment box that's open stays open, with focus where it was. While you
  drag a panel's edge or the window's, the diff turns inline once, and back only as the drag ends.
  `⇥` and `⇧⇥` switch sides. The seam between the sides drags to share the width between them, and
  `>`, `<` and `=` widen, narrow and even the side the cursor is on. The share is the window's, kept
  for every diff and across restarts. Each side keeps at least 240 px or a quarter of the diff, and
  a diff 480 px wide splits evenly. A narrower one is always inline, and Side by side and Inline
  both refuse, saying to widen the window first: the menu dims them and the palette leaves them out.
  As the sides change width, the first row under the file's header stays where it is, and the rows
  stay level.
- **Drawn from its first files.** The diff shows once the files of its first screen are in: those
  you come back to or asked for, or else the first. The rest show their headers, with "Reading
  file…" under them, and fill in from where you are outward, while the comment box you're writing
  in, or else what's at the top of the screen, stays where it is. A file that comes to show from
  where you left off keeps its whole diff, and says so, until the lines from there are in. Moved
  code found after it's drawn is labelled once it's off screen, or as you move.
- **While the next one loads.** Another push or comparison takes a moment to work out. Until it's
  ready, the diff on screen and the file tree go on as they were, marked as at work: you can move,
  comment and approve, and everything goes by the revision you see. Its files still on their way
  come in after the next one's first, and a large one as you ask for it: one Lo can no longer read,
  as after a force-push, says why, with "Show r5" beside "Try again". Then the next takes their
  place all at once, in its colors, where you are by then. If the file you're in is gone, that's the
  file at its new path, or else what's at the top of the screen, or the next file left. The end of
  the diff comes no higher up the screen than it was: with files gone from under you, what you're at
  moves down, and the screen is as full as before. A comment box open goes on in it, with every
  letter you type, and stays where it is on the screen while you write in it. What you selected is
  selected in it, and what you opened and closed is as you left it: files, unchanged lines, threads
  between lines, and a thread's popover, focus and all. A definition or a reference found in the
  code on screen opens there, and the next goes on waiting; one found in another revision opens at
  the same code. Code beside a reading view follows to the same code where the diff on screen has
  it, stays where it is otherwise, and brings the next one in no sooner. A file shown whole goes on
  too, until it's read at the push, and then changes in place: what you're reading stays where it is
  on the screen, and the cursor and what you selected are on the same lines. Going to a line of the
  push shows the same code in the file on screen, where it has that, and once the push is in, the
  line itself, unless you've pressed a key, clicked or scrolled since.
- **What the next one waits for.** Nothing you're at is taken from under you. What you selected goes
  on in the next one where that has the same lines, as the file's changes say, never on others that
  only say the same, and otherwise the next one waits. A comment you're writing on lines it doesn't
  have holds it until you close the comment, or GitHub has it: one GitHub doesn't take is in its box
  again, on its lines. So does an open box with nothing in it yet, once its file has changed at all,
  on those lines or on others. Lines you select that aren't all in it as they are hold it until
  nothing is selected, so `c` and `⌘C` take what you picked, wherever you scroll meanwhile. More
  than 500 lines always do, and so do lines over several files with the diff inline. A word, or
  anything within one line, holds it only while you can see it, and so do words you select in a
  thread. A thread you open in its popover that it doesn't have, definitions and an overview note
  hold it until you close them, and the lines of the file you're in while they're on their way. What
  you had selected or open before you asked for the next one doesn't hold it, so it comes as you
  ask. Comparing two revisions, a push goes on from the one before the same way. Another comparison
  takes on nothing, so what you select or open meanwhile holds it. The note over the diff says which
  once it's more than a moment, "r5 waits for your comment", "r5 waits for your selection", "r5
  waits for the open thread", "r5 waits for the open definitions", "r5 waits for the open overview
  note", or, if they're slow, "r5 waits for this file’s lines", with "Show r5", which `⌘R` does too.
  A click on what you selected or opened, in the note, goes back to it. "Show r5" anywhere else
  shows it as well, and so does going to a thread or a place that only the next one has: the comment
  is kept as a draft. A press, a drag, an input method's word half written, a shortcut half typed,
  and a dialog, a menu or a popover that's open hold it too, always, unless "Show r5" is pressed in
  that dialog: it comes as they end, and the note says "r5 is ready" meanwhile. What you choose in a
  menu or the command palette acts on the diff you chose it in. What a key held down or the wheel
  moves holds it for a second at most. A file shown whole waits only for a selection the push
  changes, definitions, a press or a drag, and what's open over it, and says so in its bar.
- **Going to what's on its way.** A jump to the next change, thread or note stops at the header of a
  file still on its way, so it passes nothing you haven't seen. The same key there waits, and goes
  on to the file's first, or its last going back, once the file is in. A jump to a line or a thread
  in such a file goes on to it the same way. A search that has found nothing says how many files are
  still to come, and goes to its first match as that comes. It says there are none only once every
  file is in. Doing anything else, in the diff or beside it, drops the wait.
- **Changes.** Changed words are highlighted within changed lines.
- **Context.** Unchanged code is collapsed and expands in place: 20 lines at a time from the end you
  click, or the one the cursor is nearer, or all of it. The code at that end stays where it is on
  screen. From a change, the keys act on the unchanged code around it. One key shows the whole file.
  Collapsed code opens only when you ask: a line at the top of the screen that a new push or the
  local copy's diff would collapse stays drawn, that line alone. In a file on screen that still
  shows GitHub's diff, it opens and copies as soon as the local copy's diff has come. Selecting from
  or to collapsed code takes all its lines.
- **Selecting and copying.** One selection shows at a time, in the code or the comment box used
  last, so it's clear what `⌘C` takes: it ends as you go to the diff's other side, another code
  block or a comment box, or press on other text, as a thread's. Find, the command palette and menus
  leave it. Only code is selected and copied, never what's between it, as a file's header or a
  thread. Collapsed lines are code: a selection that reaches into them takes them all, and their row
  is marked. Where some of the lines aren't loaded, as those GitHub's diff leaves out or a large
  file's, the copy goes without them and the status bar says how many: "Copied without 20 lines that
  aren't loaded". `yy` does the same, and with Vim keys on, so does whatever Vim yanks in code, by
  `yw`, `y$`, `y/` and a search, or `y` in visual mode, which copies at once: it's in Vim's register
  as well. In a comment box, Vim's registers are its own, and what's deleted is never copied. With
  nothing selected, `⌘C` copies the cursor's line, or on a file's header its path. A blank line by
  itself is copied as its line break.
- **On a file's header.** The cursor there is a dot at the header's left end, and a ring around the
  header too once a key has moved it there. It's on the header too in a file closed around it, so a
  key there acts on the file, not on a line you can't see, and it's back on its line once the file
  opens again.
- **Jumps.** A jump lands where what it goes to can be read. A file's header goes to the top of the
  screen. A change, a thread, a match or a definition goes a quarter of the way down, unless all of
  it is on screen already, with a few lines under it: then nothing scrolls. Where there's no further
  to go that way, the cursor stays and a note says so: "No more changes below", or "No more changes
  in open files" where a file that way is closed or not drawn.
- **The cursor out of sight.** Scrolling leaves the cursor where it was, and no key acts on what you
  can't see, whatever else at the cursor you can. One on a file, as `e`, `za`, `gf` or `yp`, takes
  the one the file tree marks: the cursor's while its line is on screen, and otherwise the one at
  the top. One on a line, as `c`, `s` or `yy`, or on a thread, as `r` or `x`, brings it back first,
  and the next press acts. Where nothing moves for that, the same press acts. In sight means some of
  it can be seen: not under the header pinned at the top, nor behind anything over it. A popover
  over the line closes, keeping what's written in it. A key on a row of a list, in the stack's tree,
  the file tree, the threads panel, the timeline, the merge queue, a glossary or Recent, brings the
  row back the same way, and one that moves goes on from it wherever it is.
- **Whitespace.** Whitespace changes are shown, and a key hides them.
- **Renames.** A renamed file shows as a rename, with any changes to its contents.
- **Generated files.** Files the repo's `.gitattributes` marks `linguist-generated`, and common
  lockfiles (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `go.sum`, `uv.lock`,
  `poetry.lock`, `Gemfile.lock` and others), start collapsed.
- **Binary files.** Images show before and after, side by side. Other binary files just say "binary
  file changed."
- **Very large files.** Files with more than 5,000 changed lines start collapsed and load on a key,
  or as you go to a thread in one or open a draft there. One you loaded loads in the next push too.

### Moved code

A block of at least 3 non-blank lines that's deleted in one place and added in another shows as a
move, within a file or across files in the PR. Changes in indentation don't count. Both ends link to
each other ("moved from `api/user.ts:40`"), and only edits inside the block are highlighted.

### Overview markers

Lines the overview explains carry a marker beside them, in a lane of their own last before the new
code; the old side has none, since an overview explains new lines. Its note opens as a thread does,
by the same setting: over the code, in the threads' popover, beside lines, or as a card under its
last line between them. The pointer resting on the marker's ball previews it, and a click, `⏎` on
its lines or `] o` opens it. It shows the explanation with its code, emphasis and lists drawn as the
overview draws them, cut at 600 characters, and "Show in overview" (`g o`), which goes to that point
in the overview.

## 7. Revisions and viewed files

### Revisions

Each push to a PR's branch is a revision, numbered r1, r2 and so on, taken from the PR's timeline of
pushed commits and force-pushes. A revision's base is where its head branched off the base branch:
for the latest, where GitHub's own diff starts, so both number the old side's lines alike.

- **Picker.** Compare any two revisions, each named by the first line of its commit. Two markers
  show where you left off: "your last review" (the commit your latest review was made on) and "last
  seen here" (the newest revision on screen when you last left the PR, saved on this computer only).
- **Default.** A PR's tab opens on what it compared as Lo quit, unless there's a push since that you
  haven't seen, or Lo couldn't make that comparison twice in a row. Otherwise Lo compares the more
  recent of those two markers with the latest revision. With neither marker, or with nothing changed
  since it, it shows the full diff, and where the latest is the one you reviewed, the header says
  "nothing new since your review".
- **The note.** Over a diff of part of the PR, one line says what it compares and what to know of
  it: "r3 → r5 · since last opened", that it compares across a rebase, why a comparison failed, or
  one that came too late to be shown first. The full diff has none, since the PR's header says what
  it is, so its code gets the room, but while a newer push is ready and waits. Lines on screen stay
  where they are as the note comes and goes.
- **Tree.** When comparing two revisions, the tree highlights only the files that changed between
  them.
- **Overview.** The picker marks the revision the overview was written for.
- **Links to a line or a file** (`yl`, `gx`) go to the revision on screen, which numbers them as you
  see them: the PR's changes on GitHub, up to that revision or between the two compared. GitHub
  shows those only while the PR has their commits, so after a force-push the link is to the file at
  its commit. A line of an older revision replayed onto a newer base is no commit's, so it has none.

### Rebase-aware comparison

When the base moved between two revisions, Lo replays the older revision's changes onto the newer
base in its local copy (`git merge-tree`). It then compares the result with the newer revision, so
only the author's changes show. If the replay conflicts, Lo falls back to a plain comparison and
says so. The same applies to a stacked layer when the layer below it gets a new push.

### Viewed marks

- **GitHub's marks.** Lo reads and sets GitHub's own per-file viewed marks, so they match the web UI
  and other computers. Each PR in a stack has its own marks.
- **The count.** "Viewed" counts the files of the PR, or of the layer's own diff when it starts
  above the PR's base, and comparing revisions doesn't change it: files that only changed between
  two revisions aren't in it. A layer's own files are good for the head and start they were listed
  at: after a push or a new start, GitHub's count shows until they're listed again.
- **At the newest revision only.** GitHub marks a file as of the PR's newest push, so Lo marks one
  only while that's on screen. In a PR that has just opened on what Lo saved, it asks GitHub which
  push is the newest before it marks, and takes the mark back, saying why, if there's a newer one.
- **A mark that doesn't go** is taken back, and the file's header says why until you mark the file
  again. When GitHub's answer was lost, that goes as soon as GitHub's own marks show the mark went.
- **Changed since viewed.** When a push changes a viewed file, GitHub resets it to "changed since
  viewed." Lo remembers, on this computer, the revision at which you marked each file viewed, and
  opens the file to what changed since then. For a file marked viewed elsewhere, it shows what
  changed since your last review instead.
- **Keys.** `e` marks a file viewed and moves to the next unviewed file. Pressing it again on a
  viewed file clears the mark. A count marks that many and clears none: `3e` marks three files
  viewed, from this one on. After the last file there's nowhere to move on to, so one press too many
  does nothing, rather than taking back the mark it just made: `e` within a second of that mark,
  where the mark came within a second of the one before. A click on the file's viewed ball always
  clears its mark, as does `e` after a mark that wasn't one of such a run, as in a PR of one file.
  `]e` goes to the next unviewed file and marks nothing, past one to come back to, and `[e` the
  other way, both round the end, as `e` does.
- **Once they're all viewed,** a line under the diff says so, "All 7 files viewed", or "All 3 files
  in r3 → r5 viewed" where it compares revisions, with what's next as buttons: "Approve…", unless
  you've approved the revision on screen, "Submit review…" and "Merge panel". One you can't use, as
  "Approve…" on your own PR, isn't there. The line goes as soon as a file isn't viewed. Where GitHub
  listed only some of a large PR's files, it waits for the local copy, which has them all.

## 8. Overviews

An overview is an explanation of a PR, written by a coding agent and shown in Lo. The file the agent
writes is called an artifact.

### Who writes one

- **Any coding agent with push access,** using the overview skill. It can be the agent that opened
  the PR, or one you asked to explain someone else's.
- **Never Lo.** When a PR has no overview, Lo offers a prompt to copy into an agent.
- **Shown with every overview:** who pushed it, when, and the commit it describes.

### Where it lives

- **In a ref, not a branch:** `refs/lo/pr/<number>` in the PR's repo. A ref outside `refs/heads`
  never shows in GitHub's branch list, isn't cloned by default and isn't subject to branch rules. It
  holds `artifact.md` and a `figures/` folder.
- **One per PR.** Each rewrite is a new commit on the ref and replaces the last for everyone. Lo
  shows the latest.
- **Forks.** Lo looks in the base repo, then the PR's fork, then, for a PR from a fork, the base
  repo's copy of the fork's overview (`refs/lo/kept/pr/<n>`), which outlives the fork, and labels an
  overview that came from the fork or the copy.
- **Closed PRs.** Lo's cache never drops a closed PR's overview to make room, and doesn't count its
  files toward its cap. Once GitHub has none anywhere, Lo shows the one it kept, labelled a saved
  copy.
- **Stacks.** Each layer has its own, and a stack can have one more, for the whole stack, at
  `refs/lo/stack/<number>`: the GitHub stack's number, or a branch stack's bottom layer's. Each
  layer's overview names it in its header. Lo shows the one the layer on screen names, else the one
  the lowest layer that names one does.

### The format

`artifact.md` is Markdown with a short header (the format version, the PR and the commit it
describes) and these blocks:

| Block          | The agent writes                                                              | Lo shows                                                         |
| -------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Term           | A term, defined in the glossary or in the repo's definitions                  | A hover definition on every use                                  |
| Code           | A file and a line range                                                       | The real code at that commit, as a diff, with its review threads |
| Figure         | An SVG or image file, with parts optionally linked to code, terms or sections | The figure, sanitized, with clickable parts                      |
| Walkthrough    | Ordered steps, each with text and a code range                                | A stepper with a code view that follows                          |
| Tabs and folds | Titled content                                                                | Tabs and collapsed sections                                      |
| Glossary       | Each term and its definition                                                  | A list at the end                                                |

- **Behavior belongs to Lo.** The agent supplies content, and Lo's own components make it respond.
  An artifact holds no scripts.
- **Figures** are SVG, PNG, JPEG, GIF or WebP files in `figures/`. SVGs use Lo's named colors, so
  they follow light and dark.
- **Illustrations.** A plain fenced code block is shown labeled as an illustration, not real code.
- **Images and videos attached to GitHub** show in the text, as they do in a comment.
- **Never shown:** raw HTML, and images or videos from other servers, which would reveal the
  reader's address.
- **Size.** Lo refuses an artifact over 50 MB in total.
- **Versions.** If an artifact uses a newer format than Lo knows, Lo says it needs an update.

### What an overview contains

With no customization, an overview has five parts:

1. **tl;dr.** What the PR does and why. Always required.
2. **How it works.** Prose and code blocks, with a walkthrough or figure where the change has a flow
   worth drawing.
3. **Where to look.** The risky parts and judgment calls, each linked to its code.
4. **How it was checked.** The tests and manual checks behind the change.
5. **Glossary.** Every defined term.

A repo's or a user's instructions can drop, add or reorder everything except the tl;dr.

### Terms in an overview

- **Whose definition.** The repo's, for every term its definitions hold, by any of the names they
  give it. Else the overview's own, and while Lo has none or can't read them, that for every term.
- **What's underlined.** The terms the overview links to, and those Lo finds in its text as it's
  drawn: the repo's, those that wait for the PR, and those that didn't join as it merged. Lo looks
  for whole words, in any case, by a term or its other forms, the longest first, and underlines the
  first mention in each section, but not where the overview links the term. It doesn't look in code,
  links, headings, figures or a table's head. Both look the same, and `⏎` goes to the term's row in
  the overview's glossary, or with none there, in the repo's. Nothing Lo finds is stored.
- **Terms that wait for a PR.** Someone can add a term from a PR, to join the repo's definitions as
  it merges. Until then everyone who reads the PR in Lo sees it: underlined, and with the glossary's
  terms, under the tag "Joins at merge". It wins over the overview's own definition of the term. In
  a stack, the layer on screen's show. A closed PR shows none.
- **Terms that didn't join.** Where the workflow didn't move them as the PR merged, a merged PR
  still shows those that waited, under the tag "Not joined yet", and the line at the overview's top
  counts them. Whoever can push adds one now ("Add to glossary…"), as it is or edited. Where the
  repo has the term by then, with another definition, that shows under it, and it's edited there;
  with the same one, there's nothing left to join. The edit that settles it drops what waited, while
  that's as the reader saw it, and otherwise asks about it again. Where another term has the name as
  one of its other forms, the term it edits is that one: with the form removed there, it's added. Lo
  says one didn't join only from a read of the definitions 5 minutes after the merge, both by
  GitHub's clock, time for the workflow to run: while the tab is on screen and, as last read, a term
  waits for the PR, it reads them as it finds the PR merged, a minute later and at those 5 minutes;
  as it's shown again, where it missed one; and for one merged before that, or that no term waits
  for, as usual. Until then, those that still wait as last read are under the tag "May have joined",
  the line at the overview's top says as much, and they can't be changed, as Lo doesn't know yet
  whether they joined. Kept from before, as offline, they don't show.
- **A workflow that's missing or out of date.** Where terms didn't join, and only for whoever can
  push, Lo reads the repo's [workflow](#the-workflow) on its default branch each time it reads the
  definitions. Where there's none, or one from an older version of the skill than Lo carries, a note
  over those terms says so, with the command that writes it to copy, by the version Lo carries:
  `npx @withlo/overview install --repo`. Lo says nothing of a workflow the team wrote for itself, or
  one it can't read, and changes nothing in the repo.
- **Adding a term.** Whoever can push adds one the overview defines ("Add to glossary…"), or the
  text selected in its prose ("Define…"): to join as the PR merges, the default on an open one, or
  now. The glossary's tab adds one now ("New term…"). Lo adds none that the repo's definitions, or
  those that wait with it, already have by any name. Nor does it write, or accept as a suggestion,
  text that no one would see all of: a name, another form or a definition that holds an invisible
  character. Marks piled on one character count toward a definition's length. One that waits is
  edited, deleted or made to join now from its row, until the PR merges or closes.
- **Suggestions.** A term the overview marks changed shows the overview's definition, tagged
  "Suggestion", over the repo's. So does one that waits for the PR, once the repo has it with
  another definition. On an open PR it's while the two differ; on a merged one, while the repo's
  definitions still hold the suggestion. A stack's overview suggests nothing. Any term can have
  suggestions, and whoever can push accepts or dismisses each.
- **Ignored terms** (`overview.ignored`) are plain text, in the text and in the glossary.

### Links between the overview and the code

- **Code blocks are real code.** Lo fills each one in from the repo at the overview's commit, so it
  can't misquote the PR. A block may point at changed lines, unchanged lines, or a file the PR
  doesn't touch.
- **Threads on a block.** A code block shows the review threads on its lines at the overview's
  commit as the diff shows its own (section 10): beside its lines, each a mark in the thread lane
  that opens over the code in a popover, or between lines, under the line each is on, as Settings
  says. The popover is the overview's, over its blocks, so no block cuts it off, and there's one:
  one opened in a block closes another's, and while one is pinned, no mark previews. The pointer
  resting on a mark previews it, and a click or `⏎` on its line pins it, its card drawn ahead as the
  cursor comes to the line. Its keys are the diff popover's, but `]t` and `[t`, which move between
  the diff's threads, say to go to the diff first. An out-of-date overview's blocks show only the
  threads on that commit's lines. `c` on a block, or on lines of its code, writes a comment on them,
  in the same box as the diff's, where its threads show: beside lines in the popover, under their
  last line, and between lines under them. Its lines change there as in the diff, within the lines
  the block shows, and where the comment goes follows them. Beside lines, Reply and Edit in a
  block's popover, by key, button or menu, write there too, in its thread, with the same held send,
  and a box closed with words in it is a mark beside its lines, or the dot on its thread's, as in
  the diff (section 10), between lines too. A box opened on a block is the block's: one open for the
  same comment in the diff comes to the block, and while it's in the diff, the block's popover still
  offers Reply and shows the comment. Between lines, or where the block can't draw the box, Reply
  and Edit from a block write in the diff while it's on screen, as with the code beside, and
  otherwise say to go to the diff first and open nothing. An edit opens nothing if the reader moved
  on while its text was read, and keeps no draft. A new comment is an ordinary review comment on
  those lines at the head, where they're there unchanged and in the diff. Otherwise it goes on the
  file when the PR changes or deletes it, and on the PR itself when it doesn't touch the file. The
  box says where the comment goes and why: GitHub takes line comments only in the diff, the lines
  changed after the overview's revision, or Lo can't tell where they are now. It goes where the box
  said as it was sent: where Lo finds only then that it would go elsewhere, nothing is sent, and the
  box says where it goes now. Once sent, a comment that won't show under the block says where it
  went. A comment on the PR itself is posted at once, since it joins no review. A draft keeps the
  block it was written from, and is there after a restart too, while the overview still has that
  block; otherwise it opens where it would have without one, in the diff for lines and files, and in
  the timeline's box for the PR. A draft opens in one box only, and an open box keeps its draft,
  whatever the overview does. When the diff is drawn again without your asking, as once the local
  copy's files replace GitHub's, a box open there comes back as it was, in the same mode with the
  same caret and undo history, on its line. Where the diff drawn anew doesn't show that line, as in
  a file closed as viewed, it goes under its file's header, still a comment on the line; only where
  the diff has neither does the draft open under its block, if the overview has it. A draft of yours
  that the diff on screen has no place for, whether its box was open or not, is a kept draft: the
  status bar counts them ("2 kept drafts"), and opens their list, where each is ("retry.ts · line 41
  · r2"). A row opens its draft there, on the revision it was written on, with `⌃o` to come back.
  Once its line is in the diff again, it's on it, and out of the count. Focus comes back only to a
  box that had it, and only if you've done nothing since. Threads that arrive, grow or go while a
  block is on screen move nothing you're reading.
- **From the block to the code.** Following a block jumps to the diff at that spot, or to the
  whole-file view when the code is outside the diff. `⌃o` returns to the same place in the overview.
  With code beside, the diff on the right goes there and the line Lands, nothing switches, and
  following focus from block to block takes the diff along to each block's code.
- **From the code to the overview.** In the diff, lines the overview explains carry a marker
  (section 6).

### In the PR tab

The overview is a third view in the middle of the tab, beside the diff and the timeline. When a PR
has one, it opens first. Without one, the PR opens on its timeline, where its description is first,
or signed out, where the timeline only asks you to sign in, on its diff.

- **Lo remembers which,** so a PR you've read opens on the right view in its first frame.
- **For any other, it asks GitHub first.** The tab waits as any tab does while it opens: it shows
  nothing of an overview, and no view is chosen in the header unless you choose one. Choose
  Overview, and the wait says it's fetching one. With the code beside, the diff is chosen once it's
  there, and what's waiting beside it isn't. Once GitHub says there's an overview, the tab waits for
  it as its skeleton, however long it takes to come. If GitHub has given the PR but says nothing of
  an overview for a second, the tab opens without one.
- **One that comes later is never switched to,** since you're reading by then: its segment in the
  view switch lights up until you've seen it.

A setting makes the timeline or the diff open first instead, and another turns overviews off: then
there's no Overview view, no overview anywhere else in Lo, and Lo reads none.

It appears as soon as its text arrives, and its code blocks fill in as the code loads. A block on
screen, with more under it, whose code comes taller than the room it kept, keeps that room, so
nothing you're reading moves: the rest is cut off above "Show whole block", between two lines, never
through one. It shows whole when you press that, when your cursor or focus goes into the part cut
off, and when a thread or a comment box opens on a line there, first, so it opens under its line. A
comment box you open, type in or close anywhere in a block changes its height as in the diff: the
lines under it move, and none is cut off. Every block and link can be reached and opened from the
keyboard.

### When the PR moves on

- **An out-of-date overview stays visible.** A banner says, for example, "Written for r3. The PR is
  at r5", links to the r3-to-r5 comparison, and offers the prompt to copy so an agent can update it.
- **Code blocks keep showing the code at the overview's commit,** since that's what the text
  describes. A block whose lines have changed since is flagged.

### The overview skill

The skill teaches a coding agent to write an artifact. It lives in Lo's repo and installs into
Claude Code and Codex, in two copies that differ only in when they start:

- **A repo's, `lo-overview`.** `npx @withlo/overview install --repo` writes it into a clone, for the
  team to merge, with a hook for each agent and, unless `--no-workflow`,
  [the workflow](#the-workflow). After the agent pushes to a PR or opens one, the hook asks it to
  start the skill, which writes the overview in the background while the agent goes on. One writer
  runs per PR: a push while it writes is taken in by one more pass once it's done. Codex's hook runs
  as the default branch has it, as last fetched, never as the checked-out tree does, which may be
  anyone's PR, and looks for its programs outside the tree. Claude Code's runs as the tree has it,
  since the tree's settings name it.
- **A person's own, `lo-explain`.** `npx @withlo/overview install`, or Settings › Integrations,
  installs it. It runs only when asked, as for someone else's PR.
- **Off.** `"overview.auto": false` turns the repo's copy off: in `.lo/settings.json` for the team,
  read from the branch the PR merges into, as last fetched, else as GitHub has it, or in a person's
  own settings file, which Settings › Pull requests sets, for them alone. Where the team's can't be
  read, nothing starts.

It tells the agent to:

1. **Work in a clone of its own,** which borrows the objects of the clone it starts in and commits
   with its name and email address, and fetch into refs of its own there, never into the clone
   someone else works in.
2. **Read the PR:** its diff, description and commits, and, when the agent that wrote the PR started
   it, the handoff file that agent wrote and a copy of its transcript. A subagent shares its
   session's id, so the hook names the agent that pushed and its call, and the copy is of the one
   transcript that holds that call: a subagent's own, never its session's. When that can't be told,
   when the agent began as a copy of another conversation whose lines don't say so, or for a Codex
   subagent, there's no copy.
3. **Read the instructions** for this repo, from its default branch so no PR changes its own, and
   for this user, if there are any, and the repo's definitions at `refs/lo/terms`.
4. **Start from the existing artifact** when the PR already has one, since the new one replaces it
   for everyone.
5. **Write `artifact.md` and its figures,** then read them again against the skill's writing rules.
6. **Run the checker** and fix what it reports.
7. **Push to `refs/lo/pr/<number>`,** in the PR's repo, or in the fork when the agent can't push to
   the repo. The agent pushes with its own git credentials, and Lo takes no part.
8. **Write the stack's overview,** at `refs/lo/stack/<number>`, when the PR is a layer of a stack
   that has none, or when the PR changes what the stack is for.

### The checker

The checker is a command-line tool, published as an npm package and run with `npx`. It's built from
the same parser Lo uses, so an artifact that passes will render. It checks that:

- the format is valid and its version is known;
- every code reference points at a real file and line range at the commit the artifact describes;
- every term used is defined in the glossary;
- every figure exists, is a supported type and contains no scripts;
- the artifact is under the size cap.

### The workflow

A repository with the skill installed has a workflow, `.github/workflows/lo-overview.yml`, unless
each install passed `--no-workflow`. It runs the checker's `catch-up` on GitHub each time something
lands on the default branch, by the skill's version, for every PR there's something to do for. A
fork can neither change its file nor start it, so its token, which can write, is never within a
fork's reach, and it never checks out or runs a PR's code: it fetches git data alone, into empty
repositories, as data. It doesn't run on `pull_request_target`, which GitHub blocks in public repos.

- **What it looks at.** First each PR that a term waits for, however long ago it ended. Then those
  the runs before it left, and those updated since the last one began, less an hour, or in the last
  90 days the first time. What merges into another branch waits for the next push to the default
  one.
- **What it leaves.** It begins with no other PR after 6 minutes, and writes what's left, or went
  wrong, to `refs/lo/left` in the base repo, which only it writes, for the next run. Each run does
  the repo's own first, then the fork's that has waited longest, so every one is done in the end,
  whatever forks do, then a PR from each fork in turn, merged ones before open ones. Between them it
  tries again what went wrong, the repo's own and then each fork's in turn, so that holds back no
  other. What the last run may have done already, in the hour before it began, goes last.
- **What fails it.** GitHub or the base repo failing for a PR, at the run's end, the first time. A
  fork that can't be read or takes over a minute for one PR is said in the log, and fails nothing.
  GitHub may refuse to have forks read for a while, so the next runs try it again, and give it up
  until the PR is updated only after three tries and a day. An open PR whose fork took over a minute
  waits for that at once.
- **Forks' overviews.** For a PR from a fork, it copies the fork's overview, and the stack overview
  it names, to `refs/lo/kept/pr/<number>` and `refs/lo/kept/stack/<id>` in the base repo, when it's
  one Lo shows. A copy only moves forward. Lo reads it when the base repo and the fork have none.
- **Definitions.** It updates the repo's definitions, `refs/lo/terms`, for PRs that ended. They're
  people's: no overview adds a term to them, or changes one.
  - When a PR merged, the terms people added to wait for it join them. One they have by then, with
    another definition, becomes a suggestion on it; with the same one, nothing changes. When a PR
    closed without merging, its waiting terms are dropped. They wait in `terms.json`, by the PR's
    number, in the base repo whatever repo the PR comes from.
  - Then each term a merged PR's overview marks changed gets a suggestion, for someone to accept or
    dismiss, once per PR. It's by the account GitHub maps the overview's commit to. A fork's commit
    can give anyone's address, so for an overview from a fork, that account counts only when it
    opened the PR; otherwise the suggestion is by the commit's git name, marked not verified. A fork
    can change its overview until the workflow copies it, and can still only suggest. A stack's
    overview suggests nothing.

### Customization

- **Two files.** `.lo/overview.md`, committed to the repo, holds the team's conventions.
  `~/.config/lo/overview.md` holds your own preferences, and applies when the agent runs on your
  machine.
- **Plain instructions.** Both are Markdown that the agent reads, for example "write for someone new
  to billing" or "always draw a sequence diagram for API changes".
- **Required and Defaults.** The repo's file has two headings. `## Required` holds what every
  overview follows, and `## Defaults` what your own file may change. Text under neither counts as
  Defaults.
- **Precedence.** The repo's Required first, then your own file, then the repo's Defaults, then the
  skill's defaults: its writing rules (`skill/references/writing.md`) and its five sections. The
  tl;dr is always required, and always first.
- **Definitions** come from the repo's definitions at `refs/lo/terms`, never from these files, so a
  term reads the same in every overview. A term they don't have is the overview's own.
- **Appearance** isn't customized here. Overviews follow the reader's Lo theme.

## 9. Code features

### Syntax-based, on every repo

Highlighting, a file outline, and go-to-definition and find-references by name across the whole
repo. The right side of a diff navigates the new commit, and the left side the old one.

- **Index.** Lo builds a symbol index from tree-sitter tag queries, reading files from its local
  copy. The first index of a repo downloads its files at that commit, and later commits reuse most
  of them. It needs no trust, since reading a file runs nothing.
- **How it answers.** The index answers inside the app, for both sides of the diff, the peek and the
  whole-file view.
- **Name collisions.** When a name matches several definitions, the peek lists them all: same file
  first, then same directory, then a matching import.

### Language servers, on trusted repos

- **What they add.** Type hovers, inline type hints (off by default, toggled with a key), exact
  definitions and references, and the file's outline.
- **How they run.** The main process starts each one as a child process on a checkout of the PR head
  and speaks the protocol with it. The window asks main, which answers from the server or, when the
  server can't, from the syntax index. They serve the new side only. The old side keeps syntax-based
  navigation.
- **How many.** One server runs per repo and language, on the head on screen, and it moves when
  another head of the repo comes on screen. Each is held to 4 GB, and at most four run, holding 8 GB
  in all: past either, the one used longest ago that isn't on screen stops. One on screen is never
  stopped for another, so past four on screen the rest wait in line, and the first starts as soon as
  one stops, fails or is refused. "Restart" starts one if there's room, and otherwise puts it first
  in line.
- **Precedence.** Language server answers win, each labelled with its language's name, such as
  "TypeScript". Syntax-based answers fill in while a language server starts up, or when it can't
  answer, and say why.
- **Dependencies.** Dependencies are never installed, so a symbol from one shows its import and
  nothing more.

### Languages

- **Grammars** for highlighting and syntax-based navigation ship inside Lo: TypeScript, JavaScript,
  Python, Rust, Go, Swift, Kotlin, Terraform, Ruby, Java, C#, PHP and Elixir, plus common config and
  markup formats.
- **Language servers** come from a fixed list built into Lo, one per language: TypeScript and
  JavaScript (vtsls), Python (Pyright), PHP (php-lsp), Go (gopls), Terraform (terraform-ls), Rust
  (rust-analyzer), Java (Eclipse JDT LS), C# (Roslyn's server) and Swift (SourceKit-LSP). Each but
  Swift's on macOS is downloaded on first use, only for trusted repos, from its project's own
  release: npm, NuGet, GitHub releases, releases.hashicorp.com and download.eclipse.org. The Go team
  publishes no gopls binary, so Lo fetches its source from the Go module proxy and builds it,
  offline. Every file is pinned by its hash. vtsls and Pyright run on a Node that Lo downloads for
  them from nodejs.org. On macOS, Swift's server is Apple's: Lo downloads none, and runs the copy in
  the developer folder that `xcode-select -p` names, which comes with the Command Line Tools or
  Xcode. Without either, Swift's status item says to install the Command Line Tools. On Linux,
  Swift's server comes in the Swift toolchain Lo downloads.
- **Toolchains.** The toolchains servers need are Lo's own too: Go, Rust, a Temurin JDK, the .NET
  SDK and, on Linux, Swift, one version each, pinned and downloaded like the servers on first use of
  their language, from each project's own site: dl.google.com, static.rust-lang.org, Adoptium's
  releases on GitHub, builds.dotnet.microsoft.com and download.swift.org. Apart from SourceKit-LSP
  on macOS, which comes with Apple's tools, servers never use the machine's, nor a version a repo
  asks for. Settings lists them with their sizes, and removes them; on macOS it lists Apple's Swift
  too, with nothing to remove.
- **Swift on Linux.** swift.org builds Swift for each Linux distribution, against its libraries, so
  Lo pins one for each it gives install instructions for: Ubuntu 22.04, 24.04 and 26.04, Debian 12
  and 13, Fedora 41, whose build later Fedoras take too, with libxml2's older library from Fedora
  45, and Red Hat Enterprise Linux 9, for x64 and arm64. `/etc/os-release` says which a system
  takes, and distributions built on those, such as Linux Mint or Rocky Linux, take the one they
  name. Each needs the distribution's packages that swift.org lists; with any missing, Swift's
  status item says which, and the command that installs them, and Lo downloads nothing until they're
  there. Lo installs nothing on the system itself. A Linux none of them fits has no Swift server.
- **Hardening.** Lo picks each server's program, its arguments and its environment, and nothing in a
  checkout supplies a program: a server starts as its own program, never through a shell. Its
  environment is built from nothing, so none of Lo's secrets or your settings reach it, and its home
  is a folder of its own in Lo's cache, so it reads none of the settings files in yours. Its proxy
  variables point nowhere, so a program that honours them reaches no host. That isn't a sandbox:
  Node's `fetch`, for one, ignores them.
- **Still steered.** Files in a checkout can still steer a server. A `tsconfig.json` can load a
  `tsserver` plugin that's already in a `node_modules` above Lo's install, which on Linux includes
  `~/node_modules`. A `pyrightconfig.json` can name a virtual environment and extra paths for
  Pyright to read, and a `.php-lsp.json` folders of stubs. A `go.mod` or a Terraform module can lead
  a server to files outside the checkout. No server is sandboxed: it reads what you can, and Lo
  never opens a place outside the checkout that an answer names. The lsp package's README lists
  each.
- **Refusals.** A checkout that holds files a server's tools would act on gets no server for that
  language: the status bar says it's refused, its details say why, and the syntax index answers. It
  holds no room, and Restart isn't offered, since the checkout is the same; Lo looks again once
  another head of the repo is on screen. For Rust that's a `rust-analyzer.toml`, or a Cargo config
  that sets an environment or unstable options, includes another file or sits above the checkout;
  for Go, a `go.work` above the checkout or one that names folders outside it; for C#, a
  `global.json` that names folders to find an SDK in, or an MSBuild or NuGet settings file, such as
  `Directory.Build.props`, above the checkout; for Java, Eclipse's `.settings` folder at the root;
  and for Swift, a `buildServer.json`, a `.bsp` or a `.sourcekit-lsp` anywhere in the checkout. Lo
  looks as soon as a server is wanted, so one refused never waits in line. A look that fails, as a
  read error may, refuses nothing: the server fails, and Restart looks again.
- **Homes.** Each repo and language has a home in Lo's cache, where its server keeps what it writes,
  but for a cache Roslyn keeps in its install. The cache's size cap counts homes, and a repo's go
  with its clone.
- **Java and C#.** Neither server reads the repo's build. Java's source folders come from the files'
  own packages, and Roslyn gets a project of Lo's own that lists the checkout's `.cs` files. So a
  type from a dependency has no definition.
- **Swift.** SourceKit-LSP is told of no workspace, so it reads no build or settings of the repo:
  each file is read alone, with the macOS SDK, or on Linux, the system's headers. A use of what
  another file declares isn't resolved, and it can't find references, so `gr` answers from the
  syntax index.
- **Without a server.** Kotlin and Ruby have none and answer from the syntax index, as does any
  other language that has a grammar but no server, and Swift on a Linux none of swift.org's builds
  fits.

### Trust

Language servers are large programs that read a checkout's code and settings files. Lo limits what
they can run, but they aren't sandboxed: a checkout can still steer them in the ways listed under
Languages, and hostile content could use a bug in one. So they run only when the repo is trusted and
the PR's branch lives in that repo. A PR from a fork is someone else's code, even in a repo you
trust.

- **Untrusted repo.** The status bar's Language servers item reads "Language servers off", and its
  details say what they're off for, with "Trust repo…". It opens by itself once per repo, at the
  first `g d` there. Trusting opens a dialog of Lo's own that names the repo, with "Cancel" as its
  default.
- **PR from a fork.** The item offers to trust that one PR instead, and its later pushes are trusted
  too.
- **Where it's kept.** Trust is in the settings file, by the repo's name and GitHub's ID for it, so
  a name that comes to belong to another repo isn't trusted. Only the main process writes it.
- **Settings.** Settings lists trusted repos and PRs, and you can remove any of them. Removing one
  stops the servers it alone trusted and removes their checkouts.

### Navigating

- **Peek.** `gd` opens the definition in a peek under the line. One key opens the full file, read
  only, in the same tab, and `⌃o` brings you back to the diff.
- **Into the diff.** If the definition is in a file the PR changes, Lo jumps to that spot in the
  diff instead of the plain file.
- **Other keys.** `gr` lists references in a panel, the right one, beside the threads. `K` shows the
  type hover, `gh` turns inline type hints on or off and `gO` opens the file's outline. In moved
  code, `gm` goes to the other end. `⌃o` and `⌃i` go back and forward, comparing again the revisions
  a place in the diff was in.

## 10. Comments, reviews and the timeline

### Comments

- **Where.** `c` comments on the current line, or on the lines selected, by `⇧↓` or, with Vim keys
  on, `v`, on either side of the diff. By the mouse, a click on a line's number, or on the `+` the
  pointer brings beside it, comments on it, a drag from there on the lines it crosses, Shift with
  the click on the lines from the cursor's, and a right-click inside lines selected on those lines.
  `c` on a file's header, selected or not, or on its row in the file tree, leaves a file-level
  comment, its box under the header, in the header's popover beside lines. GitHub takes line
  comments only on lines in the PR's diff, so on any other line Lo says so at once, and `⏎` then
  comments on the file instead. The box opens at once and the next key goes in it, before Lo has
  asked which lines take a comment: if it finds that these don't, the box says so and offers the
  file, the text kept. On lines whose last comment is still being sent, `c` opens another box.
  Otherwise it opens the draft kept on that line, or, where a comment there goes on the file or the
  PR itself, the newest draft kept for it. Text a box opened with is no draft, since nobody wrote
  it: closed with just that, an edit or a suggested change leaves no mark, and nothing is kept,
  though the comment changed on GitHub or a push moved the lines meanwhile. It's yours once you've
  changed it, or sent a suggestion as it is. Comments can also be written on an overview's code
  blocks (section 8), by the mouse as in the diff.
- **In the diff.** A thread is its mark beside the code, and opens over the code in a popover under
  its last line: the pointer resting on the mark previews it, and a click, `⏎` on its line or `]t`
  pins it. A reply's, an edit's and a new comment's box open in the popover too, so no line moves
  for a thread or a box. Settings › Pull requests › Threads and overview notes, or the View menu,
  puts threads between lines instead, as on GitHub: each under its line, and a file's under its
  header, unresolved ones open and resolved ones collapsed, `za` opening or collapsing one. A file's
  header and its row in the file tree count its threads.
- **Marks beside the code.** Each side has a thread lane between its line numbers and its code. A
  thread's mark there is a bubble beside its last line, amber while it's unresolved or holds your
  pending comments, grey once it's resolved or out of date, with a bracket up the lane to its first
  line. Several threads on a line share one bubble. A file's threads have theirs in its header's
  row. A click on a bubble pins its popover, or between lines collapses or expands its thread, as
  `za` does. A comment you haven't sent, its box closed, has a bubble of its own beside its line, or
  is the dot on the one a thread has there, and a click on either, or `⏎` on the line, opens its box
  again: beside lines in the thread's popover, with the thread. Its line shows among collapsed ones.
  A file that shows none of its lines, as one closed, says in its header which are on them ("Draft ·
  line 6", "2 drafts"), and a click there opens the file at the first, its box open. The lane is as
  wide empty as full, so no mark coming or going moves a line. A thread's line shows among collapsed
  ones too, but one that comes there while you read opens nothing on screen: the collapsed lines'
  row counts it, or says "New thread" with threads between lines, and a click on the row, `]t` or
  the thread's row in the panel opens them there.
- **Threads.** You can reply, resolve and unresolve from the thread's buttons, and edit or delete
  your own comments from each one's `⋯`, which shows on the comment under the pointer or the
  keyboard. The thread's own `⋯`, at its head, shows the same way on the card under the pointer or
  the keyboard. A right-click on the thread, or on one of your comments, opens the same menu, and
  the keys do all of it. A key acts on the thread `]t` landed on, or the only thread on screen on
  the cursor's line, or under the file's header; where there's more than one, Lo says to pick one
  with `]t`. `r` opens a reply box in the thread's card in its popover beside lines, or right after
  the card between lines, whose buttons add the reply to your pending review or post it at once. `x`
  resolves the thread, or unresolves it, where GitHub lets you. From its line, beside lines, it
  opens the thread first, and the status bar says "Press `x` again to resolve". `i` opens a box with
  your newest comment's text, and saving it replaces the comment on GitHub. `dd` asks first, showing
  the comment's first line that isn't a quote, whether it leaves your pending review and whether its
  thread goes with it: `⌘⏎` deletes it and `Esc` leaves it. Lo changes only your own comments, even
  where GitHub would let you change someone else's: theirs are for GitHub's page, which `gx` in the
  popover opens at the comment you're on, and whose link `yl` there copies. On a comment that isn't
  yours, or a thread with none of yours, the menu dims Edit and Delete, with why, and the keys say
  the same. In the popover, the keys for a line or its file act on those it's open at: `c` comments
  there again, `s` suggests, `e` marks the file viewed and goes to the next one, and `]f` and `]e`
  go on from there. A file shown whole draws no threads: `⏎` on a line with one goes to it in the
  diff, and the thread's other keys say to show it first. Between lines, a reply box and a comment
  box on the same line can both be open; beside lines the popover holds one box at a time, and the
  one open closes as another opens, keeping its draft.
- **Edits and deletes.** An edit keeps the text it started from with its draft, through a restart.
  GitHub's edit doesn't check what it replaces, so before saving Lo reads the comment again, and
  saves only if GitHub's text is still the one the edit started from. If it was edited elsewhere
  meanwhile, Lo keeps your text in the box to copy, and saves nothing. A delete likewise reads the
  comment first, and goes only if it's still as the question showed it. Resolving, edits and deletes
  are writes like any comment: one at a time to a PR, never while GitHub has asked Lo to hold off,
  and refused offline. What your own write changes in a thread shows at once, without moving the
  line you're on.
- **Writing.** The comment box is a CodeMirror editor with Markdown highlighting, Vim keys and a
  preview toggle. Its head says where the comment goes and which account it's from, and its foot has
  Vim's mode and the buttons that send: `⌘⏎` presses the filled one, and `⌥⏎` the other. A comment
  you send on lines or a file, or in a thread, is the comment it is from the press: in its thread,
  the threads panel and every count, in your pending review where it goes in it, with a small ring
  where its time will be once GitHub takes more than a moment. Its box closes at once, and focus
  goes back to its line, so the next key acts on the code. Beside lines the popover shows its thread
  until you leave the line. Nothing can be done to a comment until GitHub has it. A box you're
  writing in stays where it is as comments and code come and go above it, and keeps focus until you
  take it elsewhere: scrolled out of sight, it's back on screen at the next letter. If a comment
  isn't sent, it goes, and its box opens again with its text and why. Focus comes back to the box
  only if you've done nothing since, and if the box is out of sight, a toast says so and shows it.
  One sent before Lo has read the PR waits for that. One write to a PR goes at a time, so a second
  comment waits for the first's answer, and joins the review that says is pending. When GitHub's
  answer is lost, the comment is settled by the first read that shows it. If none has after a while,
  Lo reads your comments to find out whether it posted, after a restart too, and until it knows, the
  comment can't be sent again. Lo never sends it again by itself. The same goes for a lost answer to
  an edit, a resolve or a delete: Lo reads the comment or the thread again after a while to see
  whether it went. If three looks can't tell, it says so and offers to check again. Meanwhile an
  edit or a resolve says "Checking…". A comment you deleted stays gone until the first look finds it
  still there: then it's back in its place, and says "Checking…" too. When someone pushes as a
  comment on lines goes into your pending review, GitHub puts it on the new push, so Lo deletes it
  again and keeps your text. If the delete's answer is lost, the text stays until Lo reads that the
  comment is still there. A comment on lines is sent only where they're the lines it was written on.
  When you load a newer push, or the base branch changes under the same commits, Lo looks at the
  file on each side the comment is on, and where that differs or Lo can't tell, it sends nothing,
  keeps the text and says why. Its "Show latest" starts the diff from the new base, where a draft on
  the old side is on its lines, and one whose lines are gone says so and offers the file. The window
  says which diff each of those lines was chosen in, so a draft first saved after the diff came to
  start elsewhere is on its lines too. A comment that GitHub puts on a later revision than the one
  it was written on, as it does with one on a whole file that joins your pending review, is labeled
  with that revision: "On r5". One on a removed line, sent as the base branch changed, is labeled
  "May be on another line", unless it's the same line in the new base.
- **Suggestions.** `s` opens the comment box with the selected lines in a `suggestion` block, ready
  to edit. It works on the new side only, because GitHub can only apply suggestions there. Applying
  them happens on GitHub. A thread shows a suggested change as the diff shows a change: the lines it
  replaces over the lines it suggests.
- **Outdated threads.** A thread whose line has since changed appears where it was written when you
  view that revision, and is labeled outdated elsewhere. A push you haven't loaded moves no thread
  on screen: each stays where it is on the revision you see.
- **A thread's lines in words.** Its popover, the threads panel, the timeline and the submit dialog
  number a thread's lines as the diff on screen does. A thread that diff doesn't show, or any thread
  with no diff on screen, has GitHub's numbers, with the revision they're on where the diff shows
  another: "Line 4 · r4".
- **Attachments.** Drag, paste or pick (`⌘⇧A`) files (PNG, JPEG, GIF, WebP, SVG, MP4, MOV or WebM),
  up to 10 on their way into a box at a time, into any comment box, including the review summary.
  Each goes in at the cursor as a placeholder, and Lo uploads it the way `gh --attach` does, one at
  a time, with its progress and Cancel, then puts its Markdown in the placeholder's place. A video
  gets a paragraph of its own, since GitHub plays one nowhere else. If you took the placeholder out
  meanwhile, its row says so and offers Insert. Lo takes a photo's location and other metadata out
  first, and says what it took; a GIF, SVG or WebM goes as it is, and Lo says it couldn't remove its
  metadata. While files are in a box, it warns that uploads stay reachable by link even if the
  comment is deleted. A comment you send meanwhile says "Uploading…" and goes once those still in
  its text are in, or is back in its box as soon as one doesn't attach; its Edit takes it back
  sooner. Submitting your review waits for it, and so does approving and merging. If its tab or the
  window closes, Lo quits or its repo's account is switched first, it stays a draft, and a toast
  says so, there or as the next window opens: one for each PR, with how many. A placeholder whose
  upload didn't finish, as when Lo quit, goes, and the box names the file. Images and GIFs can be up
  to 10 MB, and videos 10 MB on free plans or 100 MB on paid ones. Uploading needs write access to
  the repo. Where you don't have it, Attach is off and its tooltip says why, the box says so once
  you drop or paste a file, and an image's web address pasted or dropped goes in as an image. If
  GitHub won't take Lo's sign-in for uploads, Lo uses `gh`'s sign-in for that one upload, read from
  gh each time and never kept, and without gh it takes web addresses only. An upload is never sent
  again by itself. There's no built-in GIF search.

### Reviews

- **Pending review.** Comments collect into a pending review by default. It's stored on GitHub, so
  it survives quitting Lo and shows as pending on the web. `C` posts one comment right away instead.
  While you have one, GitHub posts nothing else from you, so a comment sent right away (`C`, `⌥⏎`)
  joins it, and Lo says so: "Added to your pending review", even when GitHub's answer was lost and a
  later read finds the comment in the review.
- **Submitting.** `A` approves, and `⌘⏎` reviews. Both open the submit dialog under the header's
  button for them, "Approve…" or "Submit review…": `A` on Approve, and `⌘⏎` always on Comment, so
  words typed in haste never approve. It has the revision, the verdict, a summary box, your pending
  comments, and the account you're acting as where you have more than one. The verdicts are Approve,
  Comment and Request changes. `⇥` is the next one, from the summary too, so a stray `⇥` from
  Comment never lands on Approve, and the main button is named for the one chosen. While something
  went wrong that has a button, `⇧⇥` goes from the summary to that button, and `⇥` back. On your own
  PRs only Comment can be chosen, since GitHub allows nothing else there. The dialog is there whole
  in the next frame, from what Lo has already, and the revision it names stays on screen: a newer
  one GitHub answers with meanwhile is offered as any push is. As a PR opens, the place of
  "Approve…", here and under the diff, stays empty until Lo knows whether you've approved the
  revision, so it's never offered first and then taken back.
- **After the press.** The dialog closes at once, and the header says your verdict in Approve…'s
  place, "You approved r5", with a ring once GitHub takes more than a moment. The review goes at the
  revision that was on screen, though you load another, leave the tab or close it, and with a newer
  one on screen by then, the header says so too: "You approved r5. r6 is new". A press made before
  Lo has read your pending review, or the summary it keeps, goes as well. If there turns out to be
  nothing to send, or a summary you hadn't seen, the dialog comes back and says so. A second
  approval of the same revision, with nothing to go with it, doesn't go: the header still says "You
  approved r5", and the dialog stays for a summary, with "You already approved this revision".
  Submitting your pending review publishes every comment in it, so right before, Lo reads which it
  holds: with one the dialog hadn't listed, as one you wrote on github.com, nothing goes, and the
  dialog comes back with your summary, to list that one too. Where GitHub leaves one out of what it
  gives, so Lo can't list it, the dialog says so, with "Submit it on GitHub", and so does the merge
  panel for an approval that goes before a merge. A review that hasn't left within 30 seconds of the
  press, sleep included, never goes, and that's said then: one that landed hours later would be a
  surprise. A pull request's tabs share one summary. If it fails, the header says so and opens the
  dialog again, your summary in it, with why, until GitHub shows that verdict as yours, as when you
  give it on github.com. Away from that header, or once its tab closes or its repo's account is
  switched with GitHub's answer lost, a toast says how it went. If the window closes while a review
  is on its way, the next one shows it so, and says if it didn't go, or if Lo can't tell: in the
  header, or in a toast where that isn't on screen.
- **What stands after a comment.** It gives no verdict and takes none back. Where a verdict of yours
  stands on the revision on screen, the header goes on saying that, and a toast says "Commented on
  #4821". Elsewhere it says "You commented on r5", which makes way for "Approve…" after 4 seconds.
  Changes you request count from the press (section 11).
- **A comment Lo still looks for.** A review goes with no comment its dialog didn't count, and the
  dialog counts none that wasn't sent, or that Lo can't tell of. It says so under its list: "1
  comment wasn't sent, so it's left out.", and of an edit, "1 edit wasn't saved, so the old text
  goes." Either is said until it's sent or discarded, after a restart too. One Lo couldn't tell of
  is in it again once a read shows it there, whatever you've added to it since. While Lo looks for a
  comment in it whose answer was lost, or an edit of one, the review waits. The dialog says that
  before you press: the comment's row ends in "Checking…", and under the list is "1 comment isn't
  confirmed yet. The review waits for it." After the press the header says "Checking… then approves
  r5". Once the comment is found, the review goes by itself, on the revision it was pressed on. If
  the comment wasn't sent, or Lo can't tell, the review doesn't go either, and the dialog comes back
  with why, "1 comment wasn't sent.", and with "Show comment", which opens that where you wrote it.
  If you've gone on to something else, a toast says it instead. The delete of a pending comment
  holds a review the same way, so one you deleted is never published unseen: "1 delete isn't
  confirmed yet", and if it didn't go, "1 comment you deleted is still in your pending review."
  `Esc` in the dialog, opened again, or its Cancel, takes any review back until the moment it
  leaves. The header has "Approve…" again, and the status bar says "Cancelled your approval"; if it
  had left, a toast says so. A click outside leaves it be. Deleting or editing a comment in one that
  waits takes it back too: that goes at once, the header says "Couldn't approve r5", and its tooltip
  and the dialog say why: "You deleted a comment in it." What you write meanwhile goes after it, and
  says "After your review". The repo's account can't be switched until it has gone. It has 30
  seconds from the answer it waited for, and two minutes in all. Quitting takes it back too, and Lo
  says so when it next starts. Approve and merge doesn't wait: it's dimmed meanwhile, with "1
  comment isn't confirmed yet".
- **Shown everywhere.** From the press the review's comments are posted, nothing counts them as
  pending, and the review is in the timeline, with a ring where its time goes while GitHub takes
  more than a moment. What goes with it is what was pending at the press: a comment sent since is on
  its own, or starts your next review. If it didn't go, they're pending again, and it's gone from
  the timeline.
- **Quitting.** What you pressed goes: the window closes at once, Lo stops polling, and it waits up
  to 5 seconds for the comments, reviews and merges under way. A review that still didn't go is said
  when Lo next starts, in its pull request's header, "Couldn't approve r5", with your summary in the
  dialog and why, and in a toast where that isn't on screen. A comment that didn't is there as its
  draft. A resolve or a delete that GitHub doesn't show by then is said in a toast, "Couldn't
  resolve the thread on rozed-dev/e2e#94", with why, or "Resolve not confirmed" where someone may
  have taken it back. Its "Show thread" opens the pull request at the thread, whose card says so too
  and offers to try again. Lo keeps each until it's said. If only the window closed, the next one
  says it.
- **Once merged or closed.** A merged or closed PR takes everything an open one does, as GitHub
  does, whether or not its branch is still there: comments, replies, resolves, viewed marks, a
  pending review, and a review of each kind, Approve and Request changes from anyone but its author.
  So Submit review… and the timeline's comment box stay, and only what merges, Approve and merge…
  among it, is dimmed, saying the PR is merged or closed.
- **Approve and merge.** `⌘⇧⏎`, described in section 11.

### Threads panel

The right panel. `⌘⇧\` or the toggle in the tab's header opens and closes it for the whole window.
The key puts focus in its list, unless something is being typed, and a click on the toggle leaves
focus in the view. Opening or closing it leaves the line at the top of the diff where it is. The
toggle counts the unresolved threads. Its edge sizes it as the left panel's does, between 280 and
560 px, 340 by default.

A thread's keys work on its row there, and on its line in the timeline, as they do on the thread
itself, and a right-click on the row has them in a menu. `x` and `dd` leave you where you are. In
the panel a thread you put the keyboard on, by a key or a click, stays listed once it's resolved, so
the next `x` is on it too. It goes as you leave it: for another thread, with `j` or `k` that has
nowhere to go, or as focus leaves the list, though not for a menu, the palette or `dd`'s question,
which give it back. `dd` says which comment goes, as the row may show another's words.

What's written, a reply, an edit or another comment on the thread's line, is written in the diff,
which goes to the thread first, as `⏎` does, and compares its revision first where the diff on
screen doesn't show it. The box is open from the press, so no word is lost on the way. If the diff
isn't there within 300 ms, the box shows at the foot of the middle view, its head saying where it's
going: "Going to retry.ts · line 41 · r1…". Nothing is sent from there. In the frame the thread is
on screen the box goes under it as it is, with its cursor and focus and no fade, but never in the
middle of a word from an input method. Where the diff draws none of the file's lines, as in one too
large to load, it goes under the file's header.

If Lo knows at the press that the diff can't show the thread, as while the local copy is still being
fetched, it says so and opens nothing. If that turns out later, or the diff takes 8 seconds, the box
says so and stays, what you typed saved as a draft, or closes if you typed nothing. So it does where
an edit is refused as it starts, whose words are kept as a draft reply. `Esc`, a click elsewhere, or
another view, tab or account closes it too, and what you typed is a kept draft.

The window keeps its layout, each panel open or not and its width, from tab to tab and when Lo
restarts, and opens where it was, as big, maximized or full screen if it was, or on the display that
holds most of its top where part of it would be off every display, no bigger than that display; on a
display that's gone, it opens at 1280×800. Reset layout, in the View menu and the palette, puts the
panels back as they first were. A window too narrow for a panel beside a view at its minimum (340
px) puts it away, the threads panel first, but never the one asked for last before the other, and
brings it back when there's room. A panel's button shows what's drawn: one put away reads unpressed,
and pressing it asks for it, so the other gives way. One that can't fit at all is dimmed: "Widen the
window first". A panel, or the code beside a view, comes whole in the frame that makes room for it,
and one view takes another's place in one frame, once it's laid out. Focus in a panel that closes or
is put away goes back to the view that had it last.

Code beside, `o` or the header's button between the view switch and the threads panel's, shows two
views: the overview or the timeline on the left, and the diff, always inline, on the right, two
sheets with a gap between them that drags as the panels' edges do. It's part of the window's layout,
kept for every tab and across restarts; `Esc` doesn't close it, and `o` again does. The view
switch's thumb spans both views on screen; `` ` `` steps the reading view, and `\` goes to the other
view. A link to code shows it in the diff on the right, its line Landing, and gives the code focus;
`⌃o` goes back to where the link was. Focus moving from block to block in the overview, or from
review to review and thread to thread on the timeline, takes the diff along, leaving focus where it
is. `⏎` on the timeline leaves it there too, and shows even a thread the diff on screen doesn't, as
the threads panel does. Under 480 px, the timeline's markers are smaller, so its cards keep the
room. However narrow it is, it never scrolls sideways: a row's words wrap beside its date, which
stays on their first line, or goes under them where they'd have less room than a name takes. A
thread's line under a review stays one line. Its words are cut to a few letters first. Then who
wrote the last reply goes, then "replies", "Out of date" and "Resolved" for their marks, then its
lines. Then the file's name is cut, at its start so its end shows, and last its words go. The lines
of one review leave out the same: as much as the one with the least room must. What a line leaves
out is in a tooltip, and a screen reader still hears it.

It lists the threads of the view on screen, so each layer of a stack shows its own. A run of layers
has none of its own, and the panel says to show one of its layers. Threads are grouped by file in
the file tree's order, from the first they're drawn, and a file the pull request no longer changes
is where the tree would have it. A file's own threads come first, then the rest by line. Each row
shows who started the thread, where it is, its replies, whether it's resolved, and the opening of
its first comment as plain words, with none of its Markdown, as a collapsed thread in the diff does.
Outdated threads are labeled with the revision and line they were written on. It lists the
unresolved threads at first, and `f` steps to all threads, then to yours: the ones you started or
replied in. Each PR keeps its own filter, layer by layer, also when Lo restarts.

`j` and `k` move through it, and `x` resolves or unresolves the thread the keyboard is on. `⏎` or a
click shows the thread in the diff, opened, where a jump lands, and focus stays in the panel; with
code beside, its line Lands. It's a jump, so `⌃o` goes back. A thread the diff on screen doesn't
show, such as an outdated one, shows in the whole diff of the revision it's on, which Lo compares
first, saying so: "Showing r1 for this thread", with Back. `⌃o` then goes back to the comparison
before and the place in it, and `⌃i` comes forward again. The last move wins: a comparison still
coming is called off, with what Lo said of it, when the diff on screen shows the next thread asked
for, or when `⌃o` or `⌃i` goes elsewhere first. Where that revision can't be compared, what Lo said
goes, and the note over the diff says why it isn't on screen: "Couldn’t compare base → r1". A box
opened to reply there says the same. A file-level thread shows its file's header. In the diff, `]t`
and `[t` jump between the threads the panel lists, as its filter says, a stop for each, a file's
threads under its header included. The thread landed on is ringed, the panel goes to it, and the
status bar says which it is: "Unresolved thread 4 of 31". A closed file opens for a thread in it.
After the diff's last, `]t` goes on to those the diff doesn't show, such as outdated ones, as `⏎` on
them in the panel does, and `[t` from the first of them comes back to the diff it left. One you
scrolled away from as its revision loaded is the next. Both go on from the last thread they went to,
there or still loading, while you stay in its file and revision, so moving about to read one doesn't
lose the place: by lines, by scrolling, or by `{`, `}`, `%` and the keys for the lines on screen.
After a click in the code, a search, `G`, going into another file, or another jump, they go on from
the cursor. Beyond the diff, where they go by the panel's list, only that other jump loses the
place, so each outdated thread still comes, wherever you click to read one. Another jump is a
change, a file, a note, a definition or a thread from the panel, and `⌃o` and `⌃i`. Where `]t` can't
get to some, it says how many: "3 more unresolved threads in the panel".

### Timeline

The PR's full GitHub timeline: the description, comments, reviews, pushes and force-pushes, CI
results, labels, assignments, review requests, cross-references, merges, queue events and
deployments. A merge shows once, as GitHub's page shows it: without the close, or the pull request
leaving the merge queue, that GitHub records with it. Markdown is rendered, GIFs play, and images
and videos load through the main process as the tab's account, so attachments in private repos show.
Lo keeps how GitHub rendered each post, for the account that read it, so one you've seen looks that
way at once the next time, and offline. A video plays in its place once you play it, and `⏎` shows
it large. Code has GitHub's colors, a `diff` block looks like one, each block has a Copy, and a
permalink to code shows its lines, and goes to them in the diff where the diff is at its commit and
has the file, or else to GitHub. The PR's title, description, labels, reviewers and draft status are
read-only in Lo. Beside each reviewer is their verdict, which a comment of theirs since leaves as it
was, as on GitHub's page.

It's the third middle view, after the overview and the diff. Lo reads it from GitHub as the PR's tab
comes on screen, and keeps it current from then on: at once while it's on screen, or while the tab
finds out whether there's an overview to open on, and otherwise once what's on screen is in. A long
one shows its newest events while the older ones are read. `j` and `k` move between its events, the
one you're on with a dot at its left, and a ring around it once a key has moved you there. `⇥` goes
through the links and buttons of the one you're on, `Esc` goes back to the list, `gx` opens it on
GitHub, and `yl` copies its link. What an event's buttons do is also in its menu, from a right-click
or the `⋯` that shows on the event under the pointer or the keyboard. A tab acting as nobody asks
you to sign in to see it, and a run of a stack's layers has none of its own.

What changes on GitHub while you read the timeline shows as it comes where that moves nothing on
screen. Anything else, such as a comment above the comment box you're looking at, is held, and a
button at the end of the events, or at the foot of the view while that end is further down, says so:
"1 new comment". Pressing it, or `]n`, shows it and goes there, and so does `j` on the last event;
in the comment box, your focus and text stay as they are. An event that came out of sight is said
the same way until it's been on screen, and so is a reply in a thread under a review, "1 new reply",
whose line changes in place as it comes. What's there when you first come to it isn't new. An edit
or a deletion held is "1 changed event". What you did yourself, in Lo or on GitHub, is never said to
be new, and shows as it comes. Whatever comes, what you were reading stays where it is.

- **What someone does at once.** The labels one person adds and removes within ten minutes, with
  nothing between, are one event that says them all, and so are the people they assign and those
  they ask for a review. Teams your account can't see are counted. Their force-pushes with nothing
  between are one event too, which compares the revision before the first with the last's, by its
  "Compare" or `⏎`, and `za` or its chevron lists each with its own comparison. The commits a
  force-push brought are in its event.
- **Reviews.** A review says which revision it was on. GitHub moves an approval to the commit that
  brings the branch up to date, and Lo still says the revision there was when it was given. One
  dismissed since says what it said, and that it was dismissed.
- **A review's threads.** Under a review is a line for each thread it left a comment in, by file, in
  the order the file tree lists files of those names, or review order while that's on, so it's the
  same from the first frame and whatever a push changes: the file and line, the opening of what the
  review said there, how many replies came once someone answered and who wrote the last, and whether
  it's resolved. Each is a line high from the first frame, so nothing moves as the threads are read.
  `j` and `k` stop at each. `⏎` or a click shows it in the diff, with `⌃o` back: with code beside,
  the keyboard stays on the timeline, and otherwise the diff takes its place, and the keyboard. `r`
  replies to it there, and `x` resolves or unresolves it, as the line says it would. `i` and `dd`
  edit and delete the comment the line shows, where that's yours. While they're read, or one is
  being resolved, a key on it says so. Past six, the first unresolved ones show, then a line that
  says how many more there are and how many of those are unresolved, which `⏎`, `za` or a click
  opens. Resolving one while you're there leaves it where it is: the six are chosen again when you
  next come to the timeline. A review newer than the threads Lo has read says how many comments it
  left, with Show in diff, until its lines come. If the threads can't be read, the review says so
  once, with Try again, and if only some can, its last line says how many of its comments are
  missing: "Can’t show 2 more comments". Once those are read, the keyboard on that line goes to the
  first of them, and code beside stays where it is.
- **When, who and where.** An event says how long ago it was, with its day and time in a tooltip, as
  a comment in a thread does. A post edited since says so, and when in its tooltip. A bot's name has
  a "Bot" tag beside it. A commit is a link to its page on GitHub, and what mentions the PR a link
  to where it does, which opens in Lo when that's a PR.
- **The comment box.** A comment box at the bottom, beside your avatar, comments on the PR itself.
  `c` puts focus in it, before the timeline is read too: the box opens at once, and the events come
  in above it. `⌘⏎` or its Send button posts it at once, since it joins no review: it's the last
  event from the press, and the box is empty for the next one, with your focus. If it isn't sent,
  its text comes back to the box, or, where you're writing another by then, a toast says so and
  shows it. It's the same box as in the diff, with its draft kept through a restart, offline and
  pauses handled the same way, and the same care when GitHub's answer is lost: Lo reads the timeline
  to find out whether it posted, and never posts it again by itself. `Esc` gives focus back to the
  list and keeps the draft. While your comment on the PR is on an overview's code block, open there
  or a mark beside its lines, the box says so, and `c` brings it here. While Lo is still checking
  the overview for that block, the box says that instead. A draft the box shows stays in it while
  it's open, with your focus, whatever the overview does. It goes back to its block, if the overview
  has it, only once the timeline goes, as after a restart. Of several drafts, the box shows the
  newest once the one in it goes.
- **Your comments.** Your own comments on the PR say so and have Edit and Delete in their menu, from
  a right-click or their `⋯`. `i` on one opens a box with its text in its card, and `dd` asks first,
  as a review comment's delete does. Each reads the comment again first and goes only if GitHub
  still has it as it was, as in the diff. Lo changes only your own comments, never a review or the
  description.

## 11. Merging and the merge queue

### Merge status

Every PR tab shows a one-line merge status in its header, such as "Ready to merge · Squash into
main", "Can’t merge yet · Review required · 1 check running" or "Queued, 3rd · about 12 min". A
click on it, or `m`, opens the merge panel, which hangs from it with its main button where you
clicked. When a PR can't merge, the panel lists why, a row for each reason, starting with what
waiting won't fix: missing approvals (including which code owners), changes requested, required
checks that failed, are running or haven't reported (each linked to its run), unresolved
conversations, conflicts, an out-of-date branch, draft status, and other rules on the branch. `j`
and `k` move between the rows, `gx` opens the page of the one you're on, or the PR's where it has
none, and `]t` goes to the next unresolved conversation, whether or not one blocks the merge.

Changes requested keep a PR from merging only where a rule on the base requires a pull request, even
one that asks for no approval. Where Lo sees every rule and none does, auto-merge merges past them,
and the status says "Changes requested · auto-merge is on". The merge queue merges past them
whatever the rules, since GitHub looks at reviews only as a PR joins: "Queued, 2nd · changes
requested". Lo turns neither off by itself. The submit dialog says before the press on "Request
changes" that it can still merge, and that the merge panel is where to stop that.

A merge you sent shows there from the press: "Merging…", then "Merged into main", with "Open #4822"
beside it for the PR above it in its stack. Once GitHub says that it merged, the PR's state and its
tab say so at the same moment. A PR that merged or closed before you came to its tab has no merge
status, since its state, first in the header, says so. A queue entry is "Queued" and auto-merge
"Auto-merge is on" at once, with a ring while GitHub takes a while. Only one that waits in line for
another write is "Adding to merge queue…" or "Turning on auto-merge…" until it leaves. One that
didn't go stays, "Couldn't merge" with why, until you've opened the panel, which says it in the same
words, and closed it.

Lo pieces this together from several API calls, for the view on screen only: a tab that isn't shown
reads nothing, and a tab acting as nobody, or showing a run of layers, has no status. If GitHub
reports a block Lo can't explain, the panel says "GitHub says no, and not why" and links to the PR
on GitHub. Lo doesn't check every rule on the base branch, signed commits among them. When GitHub
blocks a PR, the panel names the ones it sees, such as "Commits must be signed", as rules Lo doesn't
check, since one may be the reason. A read that may be missing something, or that failed, says so
and how old it is, and a PR that looks ready reads "Lo may not see everything" beside it.

### Merging

- **One surface.** The panel is where you merge: its one lit button does what comes next for this
  PR, "Merge #4821", "Add to merge queue" or "Turn on auto-merge", and names it. Over it, one line
  says what goes where, and as whom: "r5 into `main` as rozed-bot". Beside it is the verdict; under
  it, what else goes with the press: the method, every layer that merges or moves, and what
  auto-merge waits for. So a merge is `m ⌘⏎`, or two clicks in one place. The button stays where it
  is as facts come in, and the panel only grows downward. It's busy only while Lo is reading
  something, and dimmed it says why, and what to do about it: "Showing r3. r5 is newest", with "Show
  r5", or `⌘R`, which loads it as the tab's banner does, and the button then merges it. A press
  closes the panel once the merge is on its way, and the header says how it goes.
- **Said once.** The panel's title and its button never disagree. While the button checks, or does
  what was pressed, the title says that and not "Ready to merge", from the same moment. Once a press
  didn't go, the title is how it ended, "Not merged" or "Couldn't merge", and one box under it says
  why.
- **What Lo couldn't read.** Where Lo couldn't find out what else the merge would take, the title is
  "Couldn't check the stack", one box says why, with "Open on GitHub", and the button is "Try
  again", so `⌘⏎` reads it again. That sends nothing: once it's read, the merge waits for a press of
  its own.
- **Method.** Only the methods the repo allows are offered, and `⇥` and `⇧⇥` step through them. Lo
  remembers the last one GitHub took in each repo. A squash commit's title and message start from
  what GitHub would write, and `i` edits them. Lo sends only text you typed, so an empty field
  leaves GitHub's own. What you typed is a draft, kept for the PR and the account through a restart
  until the PR merges. Auto-merge uses GitHub's text, as the panel says where you typed your own.
- **Queue.** If the base branch requires a merge queue, the button is "Add to merge queue", and the
  queue's own settings decide the method and message. The panel reads the queue as it opens ("4
  ahead, about 18 min"). Once the PR is in it, the status and the panel give its place, the panel's
  "Merge queue" button does what `gq` does, and "Remove from merge queue…", or `dd`, takes it out,
  as in the queue's own tab, once confirmed. When a PR leaves the queue without merging, a banner
  says why ("#4821 left the merge queue: test (node 20) failed with its group."), and the panel
  links the failed checks. Where Lo can't tell why, it says so.
- **Auto-merge.** While only waits stand in the way (checks running, an approval to come, GitHub
  still checking), or a block Lo may not see all of, the main button turns on auto-merge. GitHub
  then merges the PR, or adds it to the queue, once they clear. The panel says what GitHub waits
  for, and warns when a push before then would merge too, as when the base branch keeps approvals
  through a push. Once you've approved the revision on screen, Lo watches for that push (see "The
  watch" under "Approve and merge"), and the panel says so. It goes only for a PR alone or a GitHub
  stack's bottom layer: for a stack's upper layers, whose merge would take the layers below, and for
  any layer of a chain, Lo refuses and says why. `a` in the panel turns it on too, or off when it's
  on, and leaves the panel open. If nothing blocks the merge by the time it's sent, GitHub refuses
  auto-merge, and the panel offers the merge itself in its place.
- **Admin override.** "Bypass rules…" merges past the base branch's rules. It's offered only to an
  account GitHub lets bypass them, for a PR that rules block rather than a draft or conflicts, that
  isn't queued, and that sits alone or as a GitHub stack's bottom layer, as for auto-merge. It has
  no key: the button gives way to a field, under a list of what would be skipped, and the main
  button goes only once you type the PR's number. The number is for the list you typed it under:
  once that changes, the field is empty again and what's new in the list is marked. While the field
  is there, `a` turns nothing on.
- **Pressed while Lo is still reading.** `⌘⏎`, or a click on the button, is for what the panel shows
  as you make it. Made too early, it's held, with all the panel said, and never lost: the header
  says "Checking… then merges into main". What it waits for is then read ahead of everything nobody
  waits on. Once Lo has read the rest, the merge goes if that's all there is to it. If there's more,
  such as a layer that would move, or another account, branch, revision or method, nothing goes: the
  header says "Not merged" and why, and the panel waits for another press. After 15 seconds nothing
  goes either: "Couldn't check it in time." A PR has one press held at a time, and a merge past the
  rules is never held.
- **Taking it back.** For as long as something of a press hasn't left, held or on its way, the panel
  says Cancel, and that, or `Esc`, stops it. Closing the panel by a click elsewhere, or switching
  tabs, doesn't, and the panel opened again still can. From the moment the last of it has left, the
  button says Close. Only main knows when that is, so the window goes by what main says of each
  press. The status bar says "Cancelled the merge of #4821", or "Didn't turn on auto-merge for
  #4821". Where a chain's bottom layer had moved onto the base first, that stays, and a toast says
  both: "#4821's base branch is now main." A Cancel pressed just as the merge leaves comes too late:
  "Couldn't cancel the merge of #4821". Where Lo can't tell whether it did, the toast adds "It may
  still go." Turning auto-merge off merges nothing, so nothing stops it.
- **Whose commits it takes.** GitHub can take seconds to say which other PRs hold a commit, so the
  panel and its button don't wait for that, and only the press does, held the same way. What Lo knew
  before a push, to the PR or to a layer below that merges with it, says nothing of the new commits,
  so a press waits again until those are read. Where GitHub doesn't say, or not within ten seconds,
  the panel adds "May include commits from other open pull requests Lo couldn’t read". A press held
  until then isn't sent, since you hadn't seen that. The next one is, and nothing about it blocks
  the merge.
- **Soon after the press, or not at all.** Whatever a press sends that merges goes within 30 seconds
  of it, by the clock, held or not: the merge, the queue entry or auto-merge, a merge in
  auto-merge's place, and what follows an approval or a chain layer's move. So nothing merges as a
  computer that slept wakes, or long after you went on. Past that nothing goes: the header says so,
  with "It took too long.", and the panel waits for another press. The layers a chain's merge leaves
  to move still do, once it went.
- **Before it's sent.** As you press, Lo checks what it has read, and waits for no other read: you
  still act as the account, and it's signed in, what it read of the PR is whole and at the head on
  screen, nothing else is merging it, no conversion to a GitHub stack is running on its path, and Lo
  is online and not asked to hold off. If anything the panel named has changed, nothing goes: the
  panel says what, and waits for another press. A merge takes with it only the layers the panel
  named, and auto-merge and a merge past the rules go only for a PR alone or a GitHub stack's bottom
  layer.
- **As it's sent.** What changed on GitHub since, the merge itself finds. It carries the head on
  screen, so GitHub refuses any other, and it refuses rules that aren't met, for admins too. But
  GitHub merges into whatever the base branch is by then, and takes any layer that joined below, and
  says neither. So right before each merge, in the same turn, Lo reads the PR's base branch and its
  GitHub stack, and unless it goes into the default branch, whether a PR is open from that branch.
  If either isn't what the panel named, or the base branch is now another open PR's, it sends
  nothing and says so. A long-lived branch, such as a `develop` with its release PR open, takes
  merges all the same, but only while GitHub still says its rules protect it. An admin override also
  reads the rules in that turn, since GitHub then checks none of them. All it goes by is as new as
  the base branch by then: what Lo can't tell of it, such as whether the PR holds a commit just
  pushed there, counts as a rule not met. If it would skip anything the panel didn't list, or no
  longer skips something it did, nothing goes and the panel asks again with the new list. Lo never
  merges through GitHub's older `PUT /pulls/{number}/merge`, which lets an admin past rules that
  aren't met, without asking, where a branch protection exempts admins, nor through GraphQL's
  `mergePullRequest`, untried there. The GitHub client refuses to send either, and
  `lo/no-older-merge` says so where one is written.
- **Changes you requested.** GitHub merges past them where no rule requires a pull request, so Lo
  holds the merge itself, from the press on "Request changes": the panel says what it will once
  GitHub shows them, and offers no merge, queue entry or auto-merge. While Lo can't tell whether
  GitHub has them, they count. Once they didn't go, were cancelled or were dismissed, the offer is
  back. A merge pressed before them that hasn't left doesn't go, a stack's with a layer you
  requested them on included: "Not merged", with "You requested changes." One that has left goes on.
  A merge past the rules can still name them. Approving in Lo takes their place at once, and
  approving elsewhere within half a minute, since a read may still show an approval from before
  them. Another account's count once GitHub shows them.
- **Sending.** One merge write goes to a PR at a time, across tabs and accounts: a merge, a queue
  entry, auto-merge, a removal from the queue, and an approval with what follows it take turns. A
  merge goes on whatever tab is on screen. On its own tab the header says how it goes, and the
  panel, opened again, how far it has got. Whenever that status isn't on screen, as with another
  tab, a run of layers or nobody signed in, a toast says how it ended, with "Open #4821" for one
  that needs you. A merge whose answer was lost is "Merge not confirmed", and the panel's button is
  "Check again", which only looks. Once the account that sent it is removed, nothing can look: it
  says "The account was removed.", with nothing to check, and goes as the panel closes.
- **Quitting.** A merge you confirmed right before you quit gets the wait a comment does (section
  8), and so do a queue entry and auto-merge turned on or off. What Lo doesn't know by then, or no
  window was open to say, it says when it next starts, in a toast, or on the PR's tab if that's on
  screen: "Merged #4821", "Merged #4820 only" for a stack that landed in part, "Couldn't merge
  #4821" with why, or "Merge not confirmed". It looks at GitHub first, by the ID GitHub gave the
  merge, or by reading the PR, and never sends the merge again. While GitHub can't be reached, it's
  "Merge not confirmed". A press it still held is "#4821 not merged", since it wasn't sent before Lo
  quit, and isn't sent after. A chain's layers above don't move once Lo has quit: those GitHub
  didn't move itself are named, "#4822 wasn't moved onto main", with "Move #4822".
- **Branches.** Lo never deletes branches. The repo's own auto-delete setting applies.
- **Out-of-date branches.** Lo shows that a branch is out of date but doesn't offer GitHub's "Update
  branch," because that adds a commit to the PR. The author or agent updates it.

### Approve and merge

`⌘⇧⏎` opens the merge panel on approving first, and so does its "Approve and merge…" button, there
whenever your approval is what's missing. The panel then lists each step: "Approve r5.", with your
summary and pending comments, which go with it, then what follows, "Merge #4821 into main.", its
entry in the queue, or "Merge #4821 into main once ci passes.", which is auto-merge. Where your
approval is all the merge needs, the title is "Needs approval", and else it's the merge status's.
`⌘⏎` does all of it, and the panel closes. The header says "Approving…" until GitHub has taken the
approval, and then what a merge, a queue entry or auto-merge says. While the panel is on that, `a`
turns nothing on. With nothing of yours to approve, on your own PR or one you already approved, the
panel is the plain one.

- **What it goes for.** What would be left once you've approved: only that, and what waiting clears.
  Where something else is in the way (conflicts, failed checks, changes someone else requested), the
  button is dimmed and the panel says what, and `A` still approves alone. You approve only the
  revision on screen, so it merges only a PR alone, the bottom layer of a GitHub stack, or a chain's
  bottom layer that sits on the root already. Where a merge would take others along, the panel says
  which, and leaves the merge to a press of its own.
- **Running it.** The approval goes at the press, for the revision on screen, and the rest right
  after GitHub's answer, through the checks the merge panel's go through. A merge waits a moment for
  GitHub to count your approval, since GitHub would refuse it otherwise. If auto-merge can't be
  turned on because nothing blocks the PR any more, Lo merges it, as you asked. Your approval stays,
  whatever comes of the rest: "Couldn't merge", with "Approved." before why. A press made while Lo
  is still reading where the PR sits, or whose commits it takes, is held as a merge's is, once the
  panel has listed what it approves. If it never goes, nothing was approved: "Not approved", with
  why.
- **How long the rest has.** The approval and the rest share the press's 30 seconds. Past that the
  header says "Not merged", with "Approved. It took too long.", and the merge waits for a press of
  its own.
- **Taking it back.** Cancel stops it as it does any press, from the merge panel and from the review
  dialog. Opened on it, that says what it's at, "Approving…", then "Approved. Merging…", and stays
  past GitHub's answer to the approval until the rest is over: with Cancel until that has left, and
  then Close. Cancel works as well while Lo has yet to read the PR, and while it looks for an
  approval whose answer was lost. Once the approval has left, nothing follows it, however GitHub
  answers: no merge, no queue entry, no auto-merge and no merge in its place. One toast says both,
  "Cancelled the merge of #4821", with "Your approval had already gone." If Lo quits before GitHub
  answers, its next start says nothing of the merge, and only how the approval went, once it knows.
- **Never twice.** From the moment GitHub has taken your approval, Lo counts it, though what it
  reads may not show it for a while: the panel offers what's left, a merge or auto-merge. Nothing
  approves that revision again until GitHub says your approval was dismissed, after a restart too.
  What the merge needs leaves a dismissed review out, as it does one GitHub doesn't show yet, so
  where your approval isn't there 30 seconds on, Lo asks GitHub for your reviews, which say which it
  is. Only an approval with a summary or comments to go with it goes again, and approve and merge
  goes on to the merge.
- **Beside another review.** While a review you submitted is on its way, or Lo can't tell whether
  GitHub has it, nothing approves beside it. The button is dimmed with why, "Your approval is still
  being submitted", and lights up again by itself once that review is in, was refused or was taken
  back. A press that was held as you submitted it doesn't go: "Not merged", with why, until then.
- **An approval Lo can't tell of.** Its answer lost, Lo reads your reviews, and sends nothing more
  until it knows. If they don't show it 30 seconds on, GitHub didn't take it: "Couldn't approve".
  Where Lo can't read them for a minute, the header says "Approval not confirmed", and "Check again"
  only looks, and nothing in the panel approves. If it finds your approval, the merge still waits
  for a press of its own.
- **Quitting.** Lo waits for it as for a merge, and says once, when it next starts, what didn't go:
  "#4821 not approved" for an approval it never sent, "Couldn't approve #4821" with why for one
  GitHub refused, or "Approved #4821, but couldn't merge it". An approval whose answer was lost it
  looks for first, as it does any review's.
- **The watch.** GitHub keeps auto-merge on after a push, and unless the base branch wants a new
  approval, the push merges with your approval. So Lo watches the auto-merge it turned on for a
  revision you had approved, by the same press or before it, as with `A`. Where Lo can't keep the
  watch, as on a full disk, it doesn't turn auto-merge on, and says why. The watch survives a
  restart, and reads the PR every 2 minutes, or 5 while Lo isn't in front, whether or not a tab
  shows it. On a push that would merge with your approval, Lo turns auto-merge off and says so in a
  banner on the PR's tab, or in a toast while another tab is on screen: "Lo turned off auto-merge:
  mira-chen pushed r4 2 min ago after you approved r3." The banner offers the merge panel. The watch
  ends when the PR merges or closes, when auto-merge stops being the one Lo turned on, when GitHub
  refused to turn it on, and when the base branch wants a new approval after a push, so a push can't
  merge with yours. It also ends, and Lo says so, once GitHub refuses the PR to the account that
  turned it on at two of those reads in a row. Lo tries again after a restart, and once you
  dismissed the banner, says the same again only after it could watch in between. That banner also
  goes when the PR merges or closes; one about a push stays, put in the past, since it may be the
  only word of a push that merged with your approval. Any of them goes once another watch of the PR
  starts, and once auto-merge reads as off with the PR open and not in the queue.

### Stacks

Merging a layer of a GitHub stack merges the open layers below it with it. The panel's button says
"Merge 3 layers", or adds them to the queue. The panel lists every layer with its title, its review
and its checks, names each at the head GitHub's Stacks API gave, and says the layers above stay open
and move onto the base branch. A layer you requested changes on says so in the warning color, from
the press: "You requested changes · checks passed". It merges all the same where no rule stops it,
since you saw it. If changes were requested on a layer since the panel showed it, yours or not, the
press asks again. Lo submits it through the async merge API, and the panel, opened while it runs,
shows each layer's state. GitHub checks the branch's rules as the merge runs, and its docs disagree
on whether a stack merge is all or nothing, so Lo promises neither. If GitHub stops partway, Lo says
which layers landed ("Merged #232 only."), that none did ("Nothing merged."), or that it can't tell.

Other chains are offered "Make this a GitHub stack" first (section 4), and nothing merges until it
is one. When that isn't possible, the panel lists why, and Lo merges one layer at a time, from the
bottom PR's own tab. It moves the bottom PR's base to the root branch if it isn't there, merges it,
then points each layer on it at the root branch. After a squash or a rebase it marks each "needs
rebase," and after a merge commit, which keeps the layers' commits, it doesn't. The panel lists
every move, and the header says "Merged · moving #4822 onto main" while they go, and still opens the
panel, which shows how far they've got. Lo makes the moves only while it's open, once GitHub says
the PR merged. After a queue entry it reads the PR until it merges, for up to 6 hours, or until it
leaves the queue, and after a lost answer for up to 15 minutes from the last one. If a later read
shows that it merged after all, the layers stay where they are until you choose "Move #4822". Each
move reads the base branch first, and doesn't move one someone else moved. The first move that fails
stops the rest and says what moved, and Lo puts nothing back. A layer above the bottom is refused,
naming the layer to merge first, and so is a bottom layer that needs a rebase.

Lo merges a PR only once it knows where it sits, from the stack list (section 4) and, for a GitHub
stack, GitHub's own answer. It works that out with the merge status, and again as the stacks, the
stack's layers or the PR's base branch change, so the panel says it as it opens. Where it sits is as
old as that list: a minute past the time between two, as in a tab nobody looked at for a while, or
while GitHub can't be reached, Lo reads the list again before a merge goes by it. It does so once
the PR is on screen, and tries again after 10 seconds, and later each time, when GitHub won't give
it. With the rate limit nearly used up, it does so only as you press. While Lo is still finding out,
the main button says "Checking…". Where it can't tell, the panel says why.

### The merge queue

- **Opening it.** `gq` opens the merge queue of the branch the PR on screen merges into, in a tab of
  its own, read as the account that PR's tab acts as, or says that the branch has none. There's one
  per repo and account: `gq` from a PR into another branch moves it there, and it comes back after a
  restart.
- **What it shows.** The page's head names the account, the repo and branch, and the queue's
  settings when your account can read them ("Squash · groups of up to 5 · next merge in about 6
  min"). With more than one branch that has a queue, among those the repo's 100 newest open PRs go
  into, it has a switch between them, with how many entries each holds. `⇥` and `⇧⇥` switch branches
  while it's drawn. Below it, every entry with its position, title, author, state ("Checks running",
  "Waiting", "Will be removed"), time in the queue and estimated time to merge. The entries GitHub
  is testing together at the front are boxed as one group, "Testing together · 3 PRs", your PRs are
  marked, and a stack's layers are named. Past 100 entries, a note links to the rest on GitHub. A
  branch with no queue says so. What can be done to an entry, as removing it, is in its menu, from a
  right-click or the `⋯` that shows on the row under the pointer or the keyboard, each with its key;
  the status bar lists only moving between entries and opening one.
- **Waiting to join.** The open PRs into the branch with auto-merge on that aren't in the queue yet,
  from the 100 most recently updated, each with what it waits for ("when approved").
- **Removals.** "Left the queue" lists up to 20 PRs per branch that Lo saw leave while it was
  running, latest first, each with why (merged, failed checks, a conflict, a timeout, or someone
  removed it) and a link to the failing check. Where GitHub leaves part of why out, the row says so.
- **Reading.** Lo reads the queue every 20 seconds while its tab is on screen, those waiting to join
  and the other branches every 2 minutes, and nothing while it isn't, and the status bar says how
  long ago. While the last read failed, what's on screen stays and an item in the status bar says
  why, or, where GitHub gave no answer, the head's chip does. When GitHub leaves part of the queue
  out, the tab says Lo may not see every entry rather than call the queue empty.
- **Remove.** `dd`, as for a delete, takes the entry out, here or from the PR's own merge panel. An
  entry taken out loses its place, so Lo asks first: the confirmation names the account, the branch,
  the PR and its place, and the layers above it in its GitHub stack that leave with it. For a layer
  above the bottom, Lo asks you to take out the bottom layer instead, since GitHub takes a stack out
  from there.
- **To the front.** `J` is for the repo's admins only, since GitHub allows no one else. The entry
  leaves the queue and joins again at the front, so GitHub tests it, and the entries tested with it,
  again from the start. It isn't offered for the entry already at the front, or for a layer of a
  GitHub stack with other open layers. If GitHub takes the entry out and won't add it back, Lo says
  it's out.
- **Auto-merge.** `a` turns it off at once for a PR waiting to join, without asking. For one that
  left the queue and is still open, it opens the PR's tab with its merge panel, whose main button
  turns auto-merge on. For an entry already queued, it says so.
- **Checked as you confirm.** `dd` and `J` ask at once, from a read of the queue no older than 40
  seconds and the stacks as its tab has them. A stack that would refuse one is read again first,
  since the layer below may have merged. As you confirm, Lo reads the queue again unless the last
  read is that recent. It drops the question if the entry left, got a newer push or the tab changed
  branch, asks again if the layers that leave with it changed, and refuses `J` once the account is
  no longer an admin. The write reads the entry's stack itself, right before it goes: one that isn't
  what the question named sends nothing, and asks again from the stack as it is. A change takes its
  PR's turn among merge writes, so it never races a merge.
- **When GitHub's answer is lost.** The dialog says the change isn't confirmed, and "Check again"
  reads the queue. An entry no longer in it was removed only where GitHub says so: Lo says "Merged
  #264" for one that merged, and "#264 left the merge queue" where it can't tell why.
- **Quitting.** What you confirmed right before you quit, or auto-merge turned off, gets the wait a
  merge does. What didn't go by then, or may not have, Lo says in a toast when it next starts, with
  "Open #264", and never sends it again.

## 12. Keyboard, windows and opening links

### Keys

Single keys, Vim-style, and the arrow keys. With Vim keys on, which they aren't at first, code and
comment boxes take the rest of Vim's too, from CodeMirror's Vim package. Nothing in a diff is
editable, so Vim's insert mode exists only in comment boxes. Every key can be remapped in the keymap
file, `~/.config/lo/keymap`. `?` shows every key.

| What            | Keys                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move            | `j`/`k` line, `gg`/`G` top and bottom, and with Vim keys on, `w`/`b` word                                                                                                                                                                                                                                                                                             |
| Jump            | `]c`/`[c` change, `]f`/`[f` file, `]e`/`[e` unviewed file, `]t`/`[t` thread, `]s`/`[s` stack layer, `gm` the other end of moved code                                                                                                                                                                                                                                  |
| Act             | `c` comment, `C` comment right away, `s` suggest, `e` mark viewed, `⇥`/`⇧⇥` switch side, `⇧↓`/`⇧↑` select lines, or with Vim keys on, `v`                                                                                                                                                                                                                             |
| Threads         | In the diff, a thread's popover, the threads panel and the timeline: `r` reply, `x` resolve or unresolve, `i` edit your comment, `dd` delete your comment                                                                                                                                                                                                             |
| Code            | `gd` definition, `gr` references, `K` type hover, `gh` inline type hints, `gO` outline, `⌃o`/`⌃i` back and forward                                                                                                                                                                                                                                                    |
| Peek            | `j`/`k` pick an answer, `⏎` go to it, `gr` the references of the same name, `Esc` close it                                                                                                                                                                                                                                                                            |
| References      | In the references panel, which `gr` opens: `j`/`k` move, `⏎` go there, `Esc` back to the threads, or close the panel                                                                                                                                                                                                                                                  |
| Copy and open   | `yy` the line, `yl` a link to it, or to a comment or an event you're on, `yp` the file's path, `gf` the whole file, `gx` on GitHub: what you're on, or the PR itself where nothing smaller has focus                                                                                                                                                                  |
| Review          | `A` approve, `⌘⏎` submit review, in its dialog `⇥`/`⇧⇥` next and previous verdict, `m` merge panel, `⌘⇧⏎` approve and merge, `gq` the merge queue, `gS` make this a GitHub stack                                                                                                                                                                                      |
| Find            | `⌘L` open PR (`⌘T` and `⌘O` too on macOS), `⌘P` files, `⌘⇧P` command palette (`⌘K` too), `⌘F` text in the view on screen, `⏎`/`⇧⏎` next and previous match in its bar, `/` and `n`/`N` the same outside it                                                                                                                                                            |
| View            | `g1` overview, `g2` diff, `g3` timeline, `` ` `` the next of the three, `~` previous, `o` code beside, `\` the other view, `gv` compare revisions, `>`/`<` widen and narrow what has focus, `=` reset its width                                                                                                                                                       |
| Files           | `-` go to the file tree at the file on screen, and `-` again up to the stack tree. In the tree: `t` tree or review order, `f` changed files only, `l`/`h` (or `→`/`←`) open and close a folder, `l` on a file go to its code, `zR`/`zM` open and close all, `⏎` show the file, `e` mark viewed, `Esc` back                                                            |
| Overview        | `]b`/`[b` next and previous block, `⏎` follow a block to its code, `c` comment on a block's lines, `⇥` next part of a figure, `←`/`→` walkthrough step or tab, `ya` copy a prompt for an agent                                                                                                                                                                        |
| Terms           | `i` edit a term, or add one to the glossary, `D` define the text selected in an overview, `a`/`x` accept and dismiss a suggestion, `dd` delete. In the glossary's tab, `I` new term                                                                                                                                                                                   |
| Timeline        | `j`/`k` move between events, `]n` the next new one, `⇥` through its links and buttons, `Esc` back to the list, `⏎` show a review's thread in the diff or compare a force-push, `r` reply, `x` resolve, `za` expand a review of many threads, or force-pushes one after another, `gx` open it on GitHub, `c` comment on the PR, `i`/`dd` edit or delete your comment   |
| Panels          | `⌘\` left panel, `⌘⇧\` threads panel. In the threads panel: `j`/`k` move, `⏎` show the thread in the diff, a thread's own keys, `f` unresolved, all or yours. In the stack tree: `j`/`k` move, `⏎` show the layer, `gx` open it on GitHub, `Esc` back, `v` choose a run of layers, `j`/`k` to grow it, `⏎` to view it as one diff                                     |
| Diff view       | `gi` inline or side by side, `gw` hide or show whitespace, `zo`/`zc` expand (20 lines at a time) and collapse unchanged code, `zO` all of it, `zR` the whole file, `za` open or close a collapsed file, as `⏎` on its header does, or between lines the thread at the cursor                                                                                          |
| Comment box     | `⌘⏎` send as the filled button says (Add to review after `c`, Send now after `C`, Send in the timeline), `⌥⏎` send the other way, `⇥`/`⇧⇥` or `⌘]`/`⌘[` indent and outdent, `⌘⇧V` write or preview, `⌘⇧A` attach files, `Esc` leave insert mode, `Esc Esc` close and keep the draft                                                                                   |
| Merge panel     | `⌘⏎` merge, add to the merge queue or turn on auto-merge, `a` turn auto-merge on or off, `⇥`/`⇧⇥` next and previous method, `i` edit the commit's title and message, `j`/`k` move between reasons, `gx` open the reason's page, or the PR's, `dd` take a queued PR out of its queue, `]t` next unresolved conversation, `Esc` close, or back from the commit's fields |
| Merge queue     | `j`/`k` move, `⏎` open the PR, `dd` remove, `J` to the front (admins), `a` turn auto-merge off, or on for a PR that left the queue, `⇥`/`⇧⇥` next and previous branch, `gx` open on GitHub                                                                                                                                                                            |
| Revision picker | `j`/`k` move, `Space` set an end, `⏎` compare                                                                                                                                                                                                                                                                                                                         |
| Palettes        | `⏎` open or run, `⌥⏎` the other way: the whole file in the file finder, an action's key in the command palette, `⇥` changed files only in the file finder                                                                                                                                                                                                             |
| Tabs and window | `⌘1`–`⌘9` a tab, `⌘⇧]`/`⌘⇧[` or `⌃⇥`/`⌃⇧⇥` next and previous tab, `⌘W` close the tab, `⌘⇧T` reopen the last one closed, `⌘,` settings, `?` every key, `Menu` or `⇧F10` the right-click menu of what has focus, `g ,` open the keymap file                                                                                                                             |

In code views, `m` and `gq` take the place of Vim's own keys in normal mode: Lo's code is read-only,
so marks and formatting have no use there. The merge panel and the merge queue aren't code views, so
`i`, `⇥`, `dd` and the rest mean what their rows say.

**`⌘⏎` sends what's in front:** a comment, a review, a merge, whatever the one lit button says, from
anywhere in what holds it. In a pull request's tab with nothing in front, it opens your review. In
every dialog it presses the main button and `Esc` leaves. Only a fresh press sends, never a held
key, and only what was on screen as it was pressed: one made while a dialog still checks waits for
the check, and goes only if nothing it showed has changed. It's never lost in silence. `Esc` and
Cancel take it back until it's sent, a click elsewhere or another tab doesn't, and one that can't go
says why. The merge panel's, which main holds, is the pattern. The shared dialog does its half for
any other: it passes on every press as it was drawn (`keeps`), and says how it was left (`by`, in
`onOpenChange`). Pressed twice in a moment it counts once, so a doubled `⌘⏎` never sends what the
first one opened, as a double click doesn't; opened by another key, as with `A ⌘⏎` or `m ⌘⏎`, it
goes as fast as you type it. A panel that opens under the pointer, as the merge panel and Submit
review do, takes no click in its first 350 ms, and never a double click, however slow. One that
opens by itself, as Submit review does for a review that didn't go, takes no `⌘⏎` then either. Plain
`⏎` opens, goes to or picks something, and never sends.

Copying is always `y` plus a letter; there's no single-key `y` but Vim's own, in visual mode. `⌃o`
returns from anywhere a key took you: from the code back to the overview block, from a definition or
the other end of moved code back to the diff.

The command palette lists the commands for what you're in first, the ones you've run from it most at
the top, then the five others you've run most, then the rest by group. Once you type, the best match
is first.

`gh` turns inline type hints on for the whole window only when the code on screen gets some back;
otherwise it says why, as on a repo Lo runs no language server for, and leaves them off. Once
they're on, each view shows its server's hints where it has them and none, quietly, where it
doesn't, and `gh` again turns them off everywhere.

A key that can't act says why in the status bar, such as "No more changes", "Go to a line first" or
"Nowhere to go back to", and the next press takes that away. Only `>` and `<` held down stop at the
limit in silence, and `Esc` with nothing to close. Where the key would have opened something to type
in, as `c` opens a comment box, the letters typed on at once were meant for that, so they run no
commands: each that comes within 400 ms of the one before, or of the reason. The reason is still
there when you look up, until the next key or click. A key pressed after a look acts as always, and
so does any that types nothing, as `Esc`. The key you asked with always acts: again, in a word or
not, `c` opens the box or says why it can't. It's the same where the key only brought its line back
on screen: once you type on, the status bar says "Press `c` again to comment".

Two keys typed one after another are one shortcut, however long the pause between them. Where
they're none, neither does anything, so `]x` never resolves a thread, nor `ge` marks a file viewed,
and the status bar says where they work, as "`]f` works in the diff" from the timeline, or "`]x`
isn't a shortcut". In code with Vim keys on, Vim gets both instead, and none of Lo's commands does.
With them off, one of the diff's keys pressed in a file shown whole, or in an overview's code, says
where it works too: "`e` works in the diff".

A count typed before a key repeats it, as in Vim, for `e`, `yy`, `]s` and `[s`, and `j` and `k` in
the file tree: `3e` marks three files viewed, and `2yy` copies two lines as they show. A count
before any other key in the code goes to Vim with it, and `Esc` drops one. The status bar shows the
keys typed so far of a command still to come, as Vim does. In the file tree, the threads panel and
the timeline, `gg`, `G`, `PgUp` and `PgDn` move as in the overview, the row the keyboard is on with
them. `⏎` opens or closes a folder in the tree, and a file on its header in the diff. In the stack
tree, `+` goes back down to the files.

**On Linux,** Ctrl takes the place of `⌘` in every key above, and the app shows each platform its
own. Vim's `⌃` keys keep their meanings, so two keys differ from what that rule would give, on both
systems: `⌘L` opens a PR, because `⌘O` would become Ctrl+O, which is `⌃o` (back), and `⌘T` Ctrl+T,
which indents a line in a comment box; and `⌥⏎` is a palette's other way, because `⌃⏎` would be the
same as `⌘⏎`, which only sends. `⌃⇥` and `⌃⇧⇥` also switch tabs on both systems. In a comment box in
insert mode, Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A and Ctrl+Z keep their usual editing meanings, and Ctrl+W
deletes the previous word, as in Vim, instead of closing the tab. Every action that has a key is
also in a right-click menu where one makes sense.

### Finding text

`⌘F` opens a find bar at the top right of the view on screen, whichever it is: the overview, the
diff, a whole file or the timeline. It searches as you type, whatever the case, marks every match,
and says which one you're at, "3 of 12". `⏎` and `⇧⏎` go to the next match and the one before, round
the ends, and each lands as a jump does, clear of the bar. The bar is over the view and moves none
of it.

- **What it counts** is what the view shows. In a diff that's both sides, a line that didn't change
  counted once, and the same in either layout. In an overview it's every tab of a block, and going
  to a match in one that isn't shown shows it.
- **What's collapsed** is said apart, "5 more collapsed": unchanged code, closed files and closed
  folds in Markdown. `⌘⏎` opens what has a match in it: of unchanged code, three lines around each,
  or the whole of a run with matches all over it.
- **What it can't look in** it says too: "2 files still to come", "1 file too large", "Older events
  not read", "1 section collapsed". A figure's caption is searched, and the words drawn in it
  aren't, nor the code of a walkthrough's other steps: "2 steps’ code, 1 figure not searched". It's
  never cut. Where there's no room for it whole it's "3 parts not searched", "Not all searched" if
  they can't be counted, or "More still to come" while any is. While some of the view is on its way
  it's "No matches so far", not "No matches", and the first match takes you there as its file comes,
  unless you've done something else since. A diff's bar finds code, and not the comments on it or
  the files' names, so there it's "No matches in code".
- **However much there is,** it's searched from where you are on, a few milliseconds at a time, so
  typing waits for nothing, and every match is counted. `⏎`, `⇧⏎` or `⌘⏎` pressed before it's done
  goes where it would have, as soon as that's known. Until a view that comes back has been searched,
  the bar says nothing of it.
- **Where it starts.** On the text selected in the view, if it's within a line, or on what you
  searched for last in the tab. The first match is the first from where you are, and where you were
  goes in the tab's history, so `⌃o` comes back from a search.
- **With no match** for what you've typed, or nothing typed, the view goes back to where the search
  began: the cursor, the scroll, and a tab a match had shown. Take back the wrong letter, and you're
  at the match again.
- **Closing it.** `Esc` closes it from the bar or from the view, with the cursor, or the keyboard's
  row or block, at the match you were at. Closed with none, focus goes back where it was, a comment
  box or the file tree. Left open, it's there again as its view comes back.
- **Without `⌘F`,** `/` opens the bar, and `n` and `N` go on with the last search, from anywhere in
  the tab but a field: the files, the threads panel, the timeline, the overview and code. With Vim
  keys on, they're Vim's own in code, and `⌘F` opens the bar all the same.

### Window

One window, with a tab per PR. A whole stack lives in one tab. Opening a link to a PR that's already
open switches to its tab, at that layer. Drag a tab along the strip to move it, or move the tab on
screen a place with `⌃⇧PgUp` and `⌃⇧PgDn`; nothing else changes their order. `⌘1` to `⌘8` show the
tab at that place in the strip as it's drawn, past those it shows the one at that place in the
order, and `⌘9` the last. A right-click on a tab, or on its PR's header, copies the PR's link or its
branch's name, opens it on GitHub, and closes the tab, the others, or those of merged PRs. A stack's
tab isn't one of those, as its other layers may be open.

The tabs come back in their order after a restart, each PR where you left it, layer by layer: the
view on screen; the line at the top of the diff, or of a file shown whole, and your cursor's; the
tree beside it, with the folders you opened and closed, its filter, its place and the file it marks;
which threads the panel lists; your place in the overview and on the timeline; the sections you
folded; and the revisions you compared. An overview you haven't read opens at its top, and a push
you haven't seen shows what changed since you last looked. A line a push has moved is found again by
short hashes of it and the lines around it, so none of the code is kept. In a post or a block of an
overview, your place is by the paragraph, item or picture at the top of the screen, so the same
words are there though a picture above them is another height by then. A run of layers isn't kept.

`⌘⇧T` opens the tab closed last again, where it was in the strip, at the layer it showed and where
you were in it, or shows that layer in the tab whose stack has it, and then the one closed before
it.

- **Header.** The PR's title, number and author, the account you're acting as, whose menu changes
  it, the merge status and the revision picker.
- **Left.** The stack tree, with the file tree below it.
- **Middle.** The overview, the diff or the timeline. `g1`, `g2` and `g3` go to each, as the switch
  in the header says under the pointer: one on screen already takes the keyboard, from a panel or
  the view beside it. `` ` `` cycles between them. With code beside, the overview or the timeline
  sits on the left and the diff, inline, on the right.
- **Right.** The threads panel, or the references `gr` lists, one at a time.

Each panel opens and closes with a key. With no PR open, Lo shows the PRs you opened recently,
across all accounts, each with its state, its author and, while it's open, how many of its files
you've viewed.

On first launch, Lo shows a welcome: six steps, walked with "Continue", "Back" and "Skip", by mouse
or with `⏎` and `⇧⏎`. It opens by itself until it's finished or an account is signed in, and
"Welcome to Lo" in the Help menu, the command palette and Settings opens it again.

1. **An account.** The Lo mark, which unmelds once, and a headline on what Lo is for. "Sign in with
   GitHub…" (`⏎`) starts GitHub's device flow, and "Import from GitHub CLI" is there when `gh` is
   found. When Git is missing or too old, a notice says how to install it, with a "Check again"
   button that finds Git without restarting Lo.
2. **The look.** The theme, the diff's layout and how threads show in code, each a row of cards with
   a small drawing of what it does. A card changes the setting as it's pressed, and Continue changes
   nothing.
3. **Keys.** Standard keys or Vim keys for code and comment boxes, and a short diff to try `j`, `k`
   and `c` on. Nothing typed there is sent.
4. **Overviews.** Two lines on what an overview is and who writes it, the top of one drawn at its
   real size, and two rows: whether there are overviews, and which view a pull request opens on,
   each as Settings has it. Focus starts on Continue, so `⏎` goes on.
5. **Set-up.** One row each, with its own button: installing the `lo` command, sending pull request
   links from other apps to Lo, and installing the overview skill while there are overviews. Sending
   links opens a dialog with ready-made rules for Finicky, Velja and Choosy to copy, and a link to
   the docs. Lo registers as a link handler when it's installed, so the row registers nothing.
6. **A pull request.** A field for a link, which opens public pull requests without an account, and
   a sample pull request of Lo's own, which says it has an overview while there are overviews.

### Settings

Settings live in a file in `~/.config/lo/` and in a Settings screen. They cover accounts, trusted
repos and PRs, the theme, the cache, the toolchains language servers use, which view a PR opens on
(its overview, its timeline or its diff), and whether there are overviews at all.

### Opening links

- **`⌘L`** (and `⌘T` and `⌘O` on macOS) opens a box that finds a PR. Before anything's typed, it
  lists the one the clipboard links to, those opened lately and the rest of the stack on screen.
  What you type filters them, by title, repo, number and author, and GitHub's search adds the PRs
  whose titles have those words: in the repos you've opened PRs of lately, and wherever you wrote,
  were asked to review or took part in one. `80` or `#80` is a PR of the repo on screen, and
  `e2e#80`, `owner/repo#80` and a link name any. `⏎` opens the PR's tab at once, however it was
  found: nothing is asked of GitHub first, and the tab fills in as GitHub answers, or says why it
  can't be read. Until then it shows the title and state its row had, here and in the list of recent
  PRs. They may be old, so GitHub's take their place, and only GitHub's say what you can do with it.
- **What it found nothing in.** "No pull requests match “retry”", or, where GitHub wasn't asked, as
  with nobody signed in or a single letter typed, "No recent pull requests match “r”".
- **What the box lists stays.** The clipboard's PR is first from the box's first frame, or isn't
  there: the box has focus from the press, and shows once the clipboard has been read, 100 ms later
  at most. So `⏎` opens what was highlighted as the box came, even pressed before it did. For as
  long as the text is the same, a row never goes, moves or opens something else, and what comes
  later goes under those there: what GitHub finds, or the rest of the stack. A PR that can't be
  opened keeps its row, which says why, and `⏎` on it only says so again: what helps, such as "Add
  account…" or "Open on GitHub", has rows of its own under it. One that two accounts can see opens
  as the one its repo's open tabs act as, or else the one that opened it last, with a row for the
  other account under it, whose choice Lo remembers. With more than one account signed in, each row
  names the one it opens as, where Lo can tell.
- **What GitHub hears.** Words you type go to its search as you pause, as each account you're signed
  in to. Words you paste don't: they filter what Lo knows, and a last row, "Search GitHub for
  “retry”", sends them. A PR you type or paste by its link or its repo's name is looked up as you
  pause, and so is a number you type. A number you paste may be a code to sign in with, so it's
  looked up only as `⏎` opens it, and so is the clipboard's link, whose row has the title only where
  Lo knows it already. A text with an address in it, with its scheme or without, is never searched
  for, and of the clipboard Lo reads only the PR its link names.
- **Link routers.** Lo registers as an app that can open web links, without becoming the default
  browser, so Finicky, Velja or Choosy can send PR links to it. Lo's docs include ready-made rules.
  Any link Lo can't show goes back to the default browser.
- **`lo://` and the CLI.** `lo://github.com/<owner>/<repo>/pull/<n>` opens a PR. "Install
  command-line tool" in the app menu adds `lo <url>`.
- **What counts as a PR link.** `github.com/<owner>/<repo>/pull/<n>`, plus its `/files`, `/commits`
  and `/checks` pages. Links to a file, a line, a commit or a comment open at that spot.

## 13. Errors and edge cases

### Acting on what you saw

- **Reviews** are recorded against the commit you were looking at, so GitHub shows exactly what you
  approved.
- **Merges** also carry the commit you were looking at. If someone pushed after it, GitHub refuses
  the merge, and "Show r6" loads the new revision, as the tab's banner does, ready to merge. GitHub
  doesn't check the branch, so Lo does, right before it sends the merge.
- **Approve and merge** approves the commit you were looking at, and merges that one or nothing.

### GitHub

- **Offline.** Cached PRs open with "Offline" in the header, whose details say when the data was
  last checked. You can still write comments: they're kept on this computer as drafts, and you post
  them yourself once you're back online. Nothing posts by itself. Reviewing, merging and changing
  the repo's terms are off until then.
- **Checks that keep failing.** When GitHub has answered every check of a PR with an error for a
  minute, the header says so where it would say "Offline": "GitHub error", with why, when the data
  was last checked, and "Try again". What's on screen stays, and works as before. It goes with the
  first check that comes in.
- **A write that gets no answer.** Lo says it didn't go only where its connection never opened, or
  Lo held it back. Once it has started on an open connection, GitHub may have done it, whatever
  broke then, as when the network changes under it. So Lo looks before it says how it went, as it
  does when GitHub answers with an error that doesn't refuse it. A comment, review, edit, resolve or
  delete that Lo finds there went. One it doesn't find counts as never having gone only 30 seconds
  after the answer was lost, or after a restart, since what GitHub shows can lag behind what it
  took. Once GitHub says it has a write, Lo says it went, though saving that on this computer fails.
- **A proxy that asks Lo to sign in.** Behind a proxy that signs you in with Kerberos, reads work.
  Writes, such as comments, reviews and merges, stop before anything is sent. They say the proxy
  asked Lo to sign in. Writes go over Node's HTTP stack, which can't sign in to a proxy. Lo can't
  sign in to a proxy that needs NTLM or a password, for reads or writes.
- **Unsent text.** Text in comment boxes is saved on this computer until it's posted: within a
  second of being typed, and at once as its box, its tab or the window closes, so none of them loses
  it, nor a restart. The box that was open is open again wherever a tab comes back to your place in
  it, as after a restart or with "Reopen closed tab". It has focus if you were writing in it, and
  the letters you type until it's there go into it; a click, the wheel or a chord before then leaves
  it unfocused. Other drafts are marks on their lines. A box says when its draft was saved, with a
  button to discard it. When a tab closes with drafts in it, a toast says they're saved ("Saved
  draft on #41", "Saved 2 drafts on #41"), or that Lo couldn't save one, and its "Open draft" opens
  the PR again as the same account, with the draft that was open on screen and focused. A file still
  uploading as the tab closes goes into the draft as it stands once it's uploaded, in the PR's next
  tab too. Only the tab a draft was last written in changes it, so an older one never brings back
  what was sent or discarded. A comment sent just before its tab closes, or before another comes on
  screen, still goes. If it fails, doesn't go in time or can't be confirmed after that, the toast
  names the PR.
- **Rate limit used up.** The header says so, and its details say when it resets. Polling pauses
  until then, and so does writing, as it does for a minute when GitHub turns a comment away as sent
  too fast. A comment, review or merge asked for meanwhile isn't sent, and says when it can be. A
  change to a stack's base branches waits, and goes once the pause is over.
- **Signed out.** If an account's token is revoked, that account's tabs say so in the header, whose
  details ask you to sign in again. Other accounts keep working.
- **Single sign-on.** If an org requires SSO approval for the token, Lo shows GitHub's link to grant
  it.
- **PR state changes.** When a PR is closed, merged or reopened while it's open in Lo, the tab
  updates and the actions change to match.

### A window that stops

Your tabs, your place in each, your drafts and everything you sent are the main process's, so they
outlive the window.

- **It crashes.** It's back by itself, with the same tabs, view and line, and every draft in its
  box. A line says so: "Lo’s window crashed and reloaded". What you sent before it went, such as a
  comment or a merge, goes to GitHub all the same, once. A review or merge that then doesn't go is
  said once in the window that's back.
- **It goes as you write.** The box you were in is open again with focus, the cursor at the end of
  its text, so you go on typing: a comment's, the timeline's or a review's summary. Letters are
  commands anywhere else, so until it's there none of them runs one, and what you type goes into the
  box. Nothing sends in its first 350 ms back, since its last words may not have been saved. If it
  can't come back, as with its line gone, letters run commands again once you've stopped typing for
  a second or clicked. The same goes for a window reloaded as it hung.
- **It hangs.** Lo asks whether to reload it, in the system's own dialog, and takes the question
  back if it answers. It never reloads it by itself, since it may only be slow.
- **It stops again on the same PR within a minute.** That PR comes back without its posts' pictures
  and videos, each a link instead, and a banner says so, with "Show pictures". After a third time,
  the tab says why it isn't drawn, with "Try again". Other tabs are as they were.
- **It keeps crashing.** From the fourth time in a row, Lo asks before it loads the window again.

What's lost is what the window alone had: the last second of typing, a term being edited, and a
merge message being written.

### The local copy

- **First open.** The diff appears straight away from GitHub's API. Whole-file context, navigation
  and rebase-aware comparison turn on when the local copy is ready, with progress shown.
- **Fetch fails.** Those features stay off, the local copy's status bar item says why, and Lo
  retries.
- **Disk full.** The local copy's item offers to clear the cache.
- **Missing revisions.** A force-pushed revision that GitHub no longer has, and that Lo never
  fetched, is shown as "no longer available."

### Stacks

- **Busy stacks.** Lo reads up to 1,000 open PRs around the ones in its tabs. A note says some of
  the stack may not be shown when there are more, when its lower layers hold more PRs than Lo
  follows, when GitHub didn't say who else holds a layer's commits, or when finding stacks has taken
  its share of the hour's rate limit.
- **The layer below is gone.** When GitHub no longer has the commit a layer starts at, the layer is
  compared with its base branch, and its stack says why.
- **Merged layers can't be looked up.** The stack keeps the layers it has, and says so with "Try
  again". One whose search stopped at its limit says layers may be missing.
- **Rebased apart.** When GitHub rebased a layer as the one below it merged, the two can't be one
  diff, and a run over both says so. Each still has its own.
- **Conversion fails partway.** Lo lists what it changed and offers to put the base branches back.
- **Async merge fails.** Branch rules are checked when the merge runs, so a failure can arrive late.
  Lo shows GitHub's reason, and which layers went in, if any did, since GitHub's docs disagree on
  whether a stack merge is all or nothing.

### Merging

- **A lost answer.** When Lo can't tell whether a merge, queue entry, auto-merge change or removal
  went, it says so ("Lo can’t tell whether #4821 merged."), and reads the PR or the queue again to
  find out. No other merge write goes to that PR until a read made since shows how it ended. "Ask
  GitHub again" is that read, and Lo never sends the write again by itself. Where GitHub no longer
  shows the PR to the account that sent it, or that account was signed out or removed, Lo asks no
  more and says why, and the next merge as another account reads the PR first. A merge GitHub took
  ends whether or not Lo is open, and after a restart the PR's own read shows how.
- **Too much to read.** With over 1,000 checks on a head, or over 1,000 open PRs in the stack, Lo
  can't tell what it needs to merge safely. It says so and sends you to GitHub.
- **A push after approval.** When Lo can't turn auto-merge off after one, its banner says so and
  that the push would merge with your approval. When it can't tell whether the push would, it says
  that and reads again.
- **What Lo doesn't show.** It doesn't name the files a conflict is in, and for auto-merge it says
  who turned it on and with which method, but not when. It names the rules it doesn't check without
  checking them.

### Overviews

- **An artifact that can't be read.** If it's invalid, too large or in a newer format, the overview
  view says why, and the PR opens on its timeline.
- **A broken code reference.** If a block's file or lines don't exist at the overview's commit, that
  block says so and the rest of the overview shows.
- **A broken figure.** A figure that's missing or fails sanitizing is left out, with a note in its
  place.
- **A missing commit.** If the overview's commit was force-pushed away and Lo never fetched it, the
  text still shows, and its code blocks say the code is no longer available.
- **Fetch fails.** The PR opens on its timeline, and Lo retries.

### The file tree

Until the tree can load, the panel shows only the PR's changed files.

### Hostile files

A file that's too costly to parse is shown without highlighting and left out of the syntax index.
Each job in the background process stops at a time limit, and the process restarts past a memory
cap.

### Language servers

If one fails to download, crashes or hangs, syntax-based navigation carries on, the status bar shows
the problem, and a button restarts it. A repo's language servers stop when its last tab closes, and
a server stops once its PR hasn't been on screen for 10 minutes.

## 14. Testing

- **Logic.** Unit tests cover the packages that make decisions, each fed from fixtures: stacks,
  revisions, moved-code detection, review order, PR links, why a PR can't merge, and every outcome
  of approving and merging at once.
- **Git.** Tests build real repos in temporary folders and script commits, rebases, force-pushes and
  squash merges. They check rebase-aware comparison, fetching PR refs into a partial clone, and that
  fetched revisions survive a force-push.
- **GitHub API.** GraphQL queries are checked against GitHub's published schema and generate
  TypeScript types, so a change on GitHub's side fails the build rather than the app. Responses
  recorded from a real test repo are replayed by a fake server, so tests run offline and fast.
- **Artifacts.** One set of example artifacts, valid and invalid, is run through both Lo and the
  checker, so the two can't disagree.
- **The app.** Playwright drives the real app against replayed responses, checks what each key does
  and compares screenshots. It also checks that every default key maps to an action and that `?`
  lists them all.
- **Hostile input.** Oversized files, deeply nested Markdown, and SVGs and artifacts carrying
  scripts are part of the fixtures.
- **End to end.** Scripted scenarios in a public test repo, driven by a bot account, cover stacks, a
  merge queue, force-pushes and fork PRs. They run nightly and on demand. A proxy records every host
  Lo contacts, and the run fails on any host other than GitHub and the language-server download
  sources.
- **CI.** Tests, linting and type checks run on Linux for every PR and again in the merge queue. A
  Mac runner builds, signs and notarizes release builds.
- **Performance.** Time to the first diff and scrolling smoothness are measured on a large fixture
  PR, against budgets set once the diff view exists.

## 15. Decisions and trade-offs

| Decision                                                                         | Rejected                                                           | Why                                                                                                                                                                           | Cost we accept                                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Electron and TypeScript                                                          | A native toolkit; a Rust backend behind a web view; forking an IDE | Overviews are web content, tests can drive the real app, and one language can be shared with a mobile app                                                                     | A larger download and more memory than a native app                                |
| CodeMirror 6 for every code view                                                 | Monaco; a read-only diff renderer                                  | Many editors on one page stay cheap, it's styled with plain CSS, it works on phones and it has a real text cursor                                                             | Lo builds thread alignment, the many-file scroll, the peek and the references list |
| tree-sitter for highlighting                                                     | CodeMirror's own grammars                                          | One set of grammars covers highlighting, navigation and the later syntax-aware diff                                                                                           | A bridge between tree-sitter and CodeMirror                                        |
| Logic in core packages that run anywhere                                         | Logic inside the app                                               | A mobile app can reuse it                                                                                                                                                     | Those packages can't touch git, files, processes, Node or Electron                 |
| Overviews are structured documents Lo renders                                    | Sandboxed HTML pages                                               | They follow Lo's design, never run scripts and tell Lo every code reference                                                                                                   | Layout is limited to Lo's blocks, with no agent-written widgets in v1              |
| Overviews live in a hidden ref per PR                                            | One shared branch; a PR comment; a Lo backend                      | No size limit, nothing visible on GitHub, no races between agents, no server                                                                                                  | They can't be read on github.com, and writing one needs push access                |
| One overview per PR                                                              | One per writer                                                     | One explanation to read, with no picker                                                                                                                                       | A new one replaces the last for everyone                                           |
| Code in overviews by reference                                                   | Code written into the artifact                                     | An overview can't misquote the PR                                                                                                                                             | A block needs the code loaded before it shows                                      |
| Lo never writes an overview                                                      | An action that runs a local agent                                  | Lo calls no model                                                                                                                                                             | One copy and paste to get an overview                                              |
| The whole repo in the file tree                                                  | A list of changed files                                            | Changed files are seen in context                                                                                                                                             | More to load in large repos                                                        |
| Language servers in v1                                                           | Syntax-based navigation only in v1                                 | Types and exact references are what GitHub can't show                                                                                                                         | Each server needs its own download and start-up handling                           |
| A fixed list of language servers, each from its project's own source             | An extension store                                                 | Official sources only: npm, NuGet, GitHub, HashiCorp, Eclipse, Go's module proxy, nodejs.org, each toolchain's own site and Apple's tools, with every download pinned by hash | New languages arrive only with Lo releases                                         |
| The syntax-aware diff comes later                                                | In v1                                                              | Its algorithm must be written from scratch                                                                                                                                    | v1 has moved-code detection only                                                   |
| Git is optional                                                                  | Git is required                                                    | A PR is useful from GitHub's API alone                                                                                                                                        | Two ways to load a PR                                                              |
| Mac release, Linux preview as deb and rpm                                        | Mac only; both as full releases                                    | The tests already run on Linux                                                                                                                                                | The Linux build is unpolished in v1                                                |
| GPL-3.0 app, MIT skill and format                                                | Permissive everywhere; a source-available license                  | Nobody can ship a closed rebrand, and the format stays easy to adopt                                                                                                          | Contributors sign an agreement so the license can change later                     |
| OAuth app                                                                        | GitHub App                                                         | A GitHub App can't comment, approve or merge where it isn't installed, which rules out most open-source repos                                                                 | Broad `repo` scope, and orgs that restrict apps must approve Lo                    |
| No backend, polling                                                              | A server receiving webhooks                                        | Nothing to run, pay for or trust                                                                                                                                              | Up to 15–30 seconds of lag, and a rate limit to budget                             |
| A local partial clone                                                            | GitHub's API alone                                                 | Whole-file context, navigation, rebase-aware comparison and language servers all need one                                                                                     | git is required, and repos take disk space                                         |
| Three stack rules, including shared commits                                      | Base-branch chains only                                            | Catches agents branching off another branch but targeting `main`, and stacks from forks                                                                                       | More data per repo, and the nearest-parent rule can guess wrong                    |
| Convert chains to GitHub stacks to merge them                                    | Merging one layer at a time                                        | A GitHub stack merges in one request, including through the queue                                                                                                             | It changes PR base branches for everyone, on a feature in preview                  |
| Language servers only for trusted repos and same-repo PRs                        | Language servers everywhere                                        | Servers are large programs that read a repo's code and settings with no sandbox, and a checkout can still steer them                                                          | One click per repo, and PRs from forks get syntax-based navigation only            |
| No dependency types                                                              | Installing dependencies                                            | Every repo installs differently, and Lo never runs a repo's code                                                                                                              | Symbols from dependencies show their import only                                   |
| Attachments uploaded the way `gh --attach` does                                  | No attachments                                                     | You want GIFs in reviews                                                                                                                                                      | The upload endpoint is undocumented and needs write access                         |
| Comments collect into a pending review                                           | Posting each one right away                                        | Agents act on each comment as it lands                                                                                                                                        | One extra key to post a single comment                                             |
| Read-only: no "Update branch," applying suggestions, PR edits or branch deletion | Matching GitHub's web UI                                           | Lo changes nothing but reviews, comments and merges                                                                                                                           | Those actions stay on GitHub                                                       |
| Several accounts in v1                                                           | One account                                                        | You work across several GitHub accounts                                                                                                                                       | Choosing an account for each owner, plus account names shown everywhere            |
| Signed download and Homebrew                                                     | Mac App Store                                                      | App Store rules forbid downloading and running code                                                                                                                           | No App Store discovery or updates                                                  |
