---
format: 1
pr: 394
commit: 8253e5bf5399acee31ff99b8bef3bb6c8796f1db
---

## tl;dr

A stack's tree and its [stack overview](<term:stack overview>) now show from any of its layers, open, merged or closed, in a tab opened long after. Before, Lo found stacks only among open pull requests, so a layer left the tree as it merged, and the tree and the overview went once every layer had. Lo now reads what GitHub keeps of a merged or closed layer's stack and puts those layers among the open ones. Merging, converting to a [GitHub stack](<term:GitHub stack>) and where an open layer's diff starts still go by the open pull requests alone.

## How it works

Lo already had the [forest](term:forest), the stacks among a repository's open pull requests. This adds a second source, a `StackRecord`, which is what GitHub keeps of one stack. [`wholeStack()`](code:packages/core/stacks/src/landed.ts#L432-L504) joins the two for the tree, the overview and [runs](term:run). Merging and converting still read the forest alone.

:::figure figures/sources.svg
The forest still decides merging, converting and where a layer's diff starts. The tree, the stack overview and runs now come from both sources. Blue is what this pull request adds or changes.

- [open](code:apps/desktop/src/features/stacks/main/finder.ts#L961-L1000)
- [record](code:packages/core/stacks/src/landed.ts#L237-L390)
- [whole](code:apps/desktop/src/features/stacks/main/view.ts#L236-L257)
- [unchanged](code:apps/desktop/src/features/stacks/main/finder.ts#L343-L371)
- [tree](code:apps/desktop/src/features/stacks/main/view.ts#L306-L401)
- [runs](code:apps/desktop/src/features/stacks/main/runs.ts#L185-L205)
:::

Of the 18,131 added lines, 11,220 are recorded answers in `testing/fixtures` and generated GraphQL types. The logic to read first is [`landed.ts`](code:packages/core/stacks/src/landed.ts), [`stack-record.ts`](code:packages/core/github/src/stack-record.ts), and `finder.ts`, `view.ts` and `runs.ts` in `apps/desktop/src/features/stacks/main`.

### From a tab to its tree

:::walkthrough A merged layer's tab, from opening to its tree
:::step apps/desktop/src/features/stacks/main/finder.ts#L819-L844
`#wantsRecord()` says whether the tab needs a read. A merged or closed pull request always does. An open one does only on a sign that a layer below or above it merged or closed, such as a GitHub stack with fewer open layers than positions, or a move off a branch nothing open comes from.
:::
:::step apps/desktop/src/features/stacks/main/finder.ts#L891-L915
The tab's account reads it once and keeps it. When GitHub has named the stack as the tab opened, or a feature asked, the first request is at `foreground`. Otherwise it's at `next`, behind what the tab shows. Every later request is in the background.
:::
:::step packages/core/stacks/src/landed.ts#L246-L256
`asks()` counts each request after the first, up to 60, and calls `aside` before it.
:::
:::step packages/core/github/src/stack-record.ts#L245-L261
`ownRecord()` reads the pull request and the GitHub stack it's in, 25 layers a page and 100 at most. For a GitHub stack that's everything, in GitHub's order.
:::
:::step packages/core/stacks/src/landed.ts#L320-L341
Otherwise it's a [chain](term:chain), followed both ways. Down: the pull requests from each branch a layer is on, or was on, as its timeline says. [Trunks](term:trunk) are left out.
:::
:::step packages/core/stacks/src/landed.ts#L353-L383
Up: the pull requests on a layer's branch, and a search for those open as the layer merged or closed, 25 a page. The loop repeats for each layer found, until none is new or a limit is reached: 300 pull requests searched, 20 branches, 100 layers or 60 requests.
:::
:::step apps/desktop/src/features/stacks/main/finder.ts#L782-L812
`#landed()` merges the reads of a repository's tabs, so a layer shown for the first time has its tree at once. A newer complete read of the stack takes out what an older one had and it doesn't.
:::
:::step packages/core/stacks/src/landed.ts#L450-L465
In `wholeStack()`, an open layer sits where the forest has it, or on a merged or closed layer between it and that. A merged or closed layer sits where its record has it. One neither source has any more stays where it was shown.
:::
:::step apps/desktop/src/features/stacks/main/view.ts#L161-L175
`viewOf()` decides what the tab shows: the place of a stack GitHub has named, the tree, or no stack. `none` carries `lone`, the one layer and why no other shows, for a pull request whose overview names a stack.
:::
:::

A read of a stack whose every layer has been merged or closed for an hour is [`settled`](code:packages/core/stacks/src/landed.ts#L70-L78), a new hook on a poller's reads. The poller's 5-minute refresh [leaves it](code:packages/core/github/src/poll/poller.ts#L2387-L2393). A push, a merge, a close, a retarget or a reopening still has it read again.

### What a search holds up

A chain's search can take 60 requests, and the description says a page takes 2 to 2.5 seconds in a large repository. So [`GoAside`](code:packages/core/github/src/poll/poller.ts#L422-L427) now takes how the rest of a read goes on. At `next`, as a timeline's older pages still do, polls that are due wait for all of it. At `background`, as a stack's read does, they don't:

:::code packages/core/github/src/poll/poller.ts#L2731-L2757
:::

Each background request uses the `last` gate. It takes its turn with the polls in the order they came. It gives way to a read someone waits on, and waits behind a pull request's files someone wants soon. A waiting write goes first, as before. So a write or a poll that's due waits for one page of the search at most.

### What sits on what

[`recordedLinks()`](code:packages/core/stacks/src/landed.ts#L131-L210) tries three rules in turn: position in a GitHub stack, then branches, then shared commits. The branch rule has the most cases. A layer links to the pull request from a branch it was on, if the two were open at the same time. A branch it left counts only once the pull request from it was over, so a base picked by mistake and changed joins nothing.

:::code packages/core/stacks/src/landed.ts#L159-L187
:::

### One diff over merged layers

A run is one commit range, so it can't show two layers when the upper was rebased after the lower one merged. [`holds()`](code:packages/core/stacks/src/landed.ts#L512-L517) says whether the upper layer still has, or sits on, one of the lower's commits. [`updatesAlong()`](code:packages/core/stacks/src/landed.ts#L525-L536) finds a layer updated from its base branch, whose diff would show other pull requests' changes. Both use `roots`, the parents of a layer's commits that aren't its own.

Each row now has `from`, the lowest layer one diff up to it can start at. [`heldFrom()`](code:apps/desktop/src/features/stacks/main/runs.ts#L125-L164) finds it for every row in one pass. The stack's own diff, "Show layers 3–4" and the stack overview's code all start there, and say they start at the stack's root branch when they do.

:::tabs
:::tab GitHub stack, part merged
In the recorded stack #324 to #327, the two lowest merged and GitHub rebased the others. Rows 324 and 325 start at 324, and rows 326 and 327 at 326. Asked for 324 to 327, `runOf()` answers "#326 no longer holds #325’s commits, so one diff can’t show both".
:::
:::tab Chain, merge commits
In the recorded chain #330 to #332, GitHub lists none of #330's commits on #331, since #330 merged with a merge commit. #331's `roots` hold #330's head, so one diff shows all three.
:::
:::

A run starts at `from` itself, below the base branch of its top layer, so [the local copy](code:apps/desktop/src/features/tab/main/local.ts#L550-L559) takes the merge base of the head and `from` directly for a run.

### Keeping the screen still

Nothing already drawn moves as a stack comes late:

- **A GitHub stack's size is known as the tab opens,** from `stack.size` in the REST answer. [`StackSkeleton`](code:packages/desktop/ui/src/StackTree.tsx#L700-L761) holds that many rows, up to 100.
- **A chain found after the files are drawn** comes above them. [`holdAbove()`](code:apps/desktop/src/features/tab/window/heldAbove.ts#L63-L102) makes the panel's content taller by its height and scrolls by as much in the same frame.
- **Rows that come late at the top of a tree** come inside the tree's own scroller, in [`holdRows()`](code:apps/desktop/src/features/tab/window/heldAbove.ts#L118-L159), so its head and the files stay.
- **The overview's line** on a merged or closed layer comes with the overview's scroll held, by [`holdUnder()`](code:packages/desktop/ui/src/overview/hold.ts#L293-L304).

A hold ends once the reader scrolls to the top, or something there takes focus or a key. A press ends it only once it's a click.

:::fold Alternatives the author's agent says it rejected
It says it rejected two things. Growing the panel for rows that come late in a tree slid the head out of sight. A note under the rows for "Checking merged pull requests…" moved the files, so a ring in the head says it now.
:::

### The stack overview

The stack overview a layer offers is now the one its own overview names, [whether or not the tree is known](code:apps/desktop/src/features/overview/window/stack.ts#L420-L433). When no tree is found for the layer, the window [asks main to look](code:apps/desktop/src/features/overview/window/stack.ts#L442). With no other layer found, the tree keeps the stack overview's row, the one layer and why.

## Where to look

- **Which pull requests join, in [`onBranch`](code:packages/core/stacks/src/landed.ts#L159-L173).** Times of two events count as one within `TOGETHER`, a minute. A wrong rule here draws an unrelated pull request as a layer.
- **What waits for what, in [`#run()`](code:packages/core/github/src/poll/poller.ts#L2731-L2757).** Once a read is in the background, `priority()` answers `background`, so [`#asideWanted()`](code:packages/core/github/src/poll/poller.ts#L2711-L2715) leaves it out. Nothing in the poll loop waits for it, which is why it may wait for what leads. [The comment](code:packages/core/github/src/poll/poller.ts#L2613-L2621) in `#nextStep()` gives the argument that no two reads wait on each other.
- **A large GitHub stack.** [`asks()`](code:packages/core/stacks/src/landed.ts#L246-L255) also goes aside before the second page of a GitHub stack's layers, so a stack of more than 25 layers has only its first page at the tab's priority. `readStackRecord()` answers once it has them all, so the tab's skeleton rows wait for background requests.
- **Shared commits, in [`byCommits`](code:packages/core/stacks/src/landed.ts#L138-L141).** It looks at merged pull requests only. [`docs/design.md`](code:docs/design.md#L337-L338) says "one that landed", and its section counts closed layers as landed.
- **A layer with 20 commits or more, in [`holds()`](code:packages/core/stacks/src/landed.ts#L512-L517).** Lo reads the newest 20 commits of a layer. One with as many is taken to hold the layer below, and its `roots` aren't known. If such a layer was rebased after the one below merged, one diff shows other pull requests' changes. [`docs/design.md`](code:docs/design.md#L359-L361) says so.
- **The search itself, in [`openAs()`](code:packages/core/github/src/stack-record.ts#L395-L400).** Its text holds only GitHub's own name for the repository and times to the second, with 5 seconds' slack. Branch names go in as GraphQL variables. The code says GitHub's search takes a while to say what changed, which is why [`SETTLES_AFTER`](code:packages/core/stacks/src/landed.ts#L37-L41) is an hour.
- **A read going over older ones, in [`#landed()`](code:apps/desktop/src/features/stacks/main/finder.ts#L789-L805).** An older read's layer goes when a newer complete read of the tab's stack shares another layer with it and lacks this one.
- **The scroll holds, in [`useHeldAbove()`](code:apps/desktop/src/features/tab/window/shared.ts#L500-L562).** They set inline heights and `scrollTop` from layout effects and a `ResizeObserver`, and their ending puts them back. The unit tests give jsdom made-up sizes. The end-to-end tests this pull request changes don't check where things stay.
- **A new message from the window, [`look`](code:apps/desktop/src/features/stacks/contract.ts#L439-L444).** With `again` it makes the account read the stack and the layers' state again. Only an overview from the base repository can name a stack, as [`namedBy()`](code:apps/desktop/src/features/overview/window/stack.ts#L408-L412) says, so a fork's overview never starts a look.
- **A known limit.** An open layer still on a closed layer's branch shows no tree in its own tab, unless its overview names the stack. [`docs/design.md`](code:docs/design.md#L339-L341) says so.
- **Open, by the author's agent.** It says file rows move 2 px, at about the time "0 / 1 viewed" arrives in the files' head, while the stack's section stays. It says the cause wasn't looked into.

## How it was checked

- **The pull request's checks on this commit pass,** `check`, `oldest-git` and the four `app` jobs, which split the Playwright tests between them on Linux, among them.
- **The author's agent says** that on this commit's files `pnpm nx affected -t lint typecheck test build` passed for 15 projects, and `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks` passed. It says it ran Playwright on the `stacks`, `stacked`, `convert`, `merge-stacks` and `timeline` specs, and 18 passed. It ran no other desktop specs locally.
- **It also says** the [test that a due poll goes between a search's pages](code:packages/core/github/test/polling-reads.test.ts#L1050-L1101) failed before the search went to the background. It took out four parts of that change in turn, and a test failed for each.
- **In the app, on the commit before this one,** it says it drove a GitHub stack with two of four layers merged, in a test repository, from a merged layer and an open one. The section kept its skeleton's height, and its head, rows and files stayed as the stack overview's row and the ring came. The branches a run says it starts at were checked by unit tests only.
- **The search's priority** was checked by unit tests only. The agent says the app wasn't driven against GitHub again for it.
- **The last overview, of 8950fff0, reports** one failure in an earlier local run: the macOS menu list in [`tabs.spec.ts`](code:apps/desktop/e2e/tabs.spec.ts#L443-L447). CI skips that test, and this pull request doesn't change it.
- **Added tests.** [`landed-github.test.ts`](code:packages/core/stacks/test/landed-github.test.ts) reads recorded stacks, merged whole, in part and closed. [`landed-read.test.ts`](code:packages/core/stacks/test/landed-read.test.ts) covers the limits and which requests go aside. [`runs.test.ts`](code:apps/desktop/src/features/stacks/main/runs.test.ts#L127-L165) compares `heldFrom()` with a plain check over 400 made-up stacks.
- **The description says** the app was also driven by hand against a test repository's stacks: merged whole, in part, closed, and one whose other layers can't be found.

I ran none of the pull request's code.

## Glossary

- **chain**: a stack whose layers are linked by their base branches, with no GitHub stack.
- **forest**: the stacks `findStacks()` finds among a repository's open pull requests, with their layers.
- **GitHub stack**: a stack GitHub keeps itself, with a number and its pull requests in order.
- **run**: layers of a stack, each on the one before, shown as one diff.
- **stack overview**: an overview of a whole stack, at `refs/lo/stack/<number>` in its repository.
- **trunk**: a long-lived branch that is never a layer, such as the default branch or a protected one.
