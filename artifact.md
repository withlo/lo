---
format: 1
pr: 394
commit: 8950fff0c3a262a1780564b3501855ac63c9b68a
---

## tl;dr

A stack's tree and its [stack overview](<term:stack overview>) now show from any of its layers, open, merged or closed, in a tab opened long after. Before, Lo found stacks only among open pull requests, so a layer left the tree as it merged, and the tree and the overview went once every layer had. Lo now reads what GitHub keeps of a merged or closed layer's stack and puts those layers among the open ones. Merging, converting to a [GitHub stack](<term:GitHub stack>) and where an open layer's diff starts still go by the open pull requests alone.

## How it works

Lo already had the [forest](term:forest), the stacks among a repository's open pull requests. This adds a second source, a `StackRecord`, which is what GitHub keeps of one stack. [`wholeStack()`](code:packages/core/stacks/src/landed.ts#L431-L503) joins the two for the tree, the overview and [runs](term:run). Nothing else reads the second source.

:::figure figures/sources.svg
The forest still decides merging, converting and where a layer's diff starts. The tree, the stack overview and runs now come from both sources. Blue is what this pull request adds or changes.

- [open](code:apps/desktop/src/features/stacks/main/finder.ts#L960-L999)
- [record](code:packages/core/stacks/src/landed.ts#L236-L389)
- [whole](code:apps/desktop/src/features/stacks/main/view.ts#L236-L257)
- [unchanged](code:apps/desktop/src/features/stacks/main/finder.ts#L343-L371)
- [tree](code:apps/desktop/src/features/stacks/main/view.ts#L306-L401)
- [runs](code:apps/desktop/src/features/stacks/main/runs.ts#L185-L205)
:::

About two thirds of the added lines are recorded answers in `testing/fixtures` and generated GraphQL types. The logic to read first is [`landed.ts`](code:packages/core/stacks/src/landed.ts), [`stack-record.ts`](code:packages/core/github/src/stack-record.ts), and `finder.ts`, `view.ts` and `runs.ts` in `apps/desktop/src/features/stacks/main`.

### From a tab to its tree

:::walkthrough A merged layer's tab, from opening to its tree
:::step apps/desktop/src/features/stacks/main/finder.ts#L819-L844
`#wantsRecord()` says whether the tab needs a read. A merged or closed pull request always does. An open one does only on a sign that a layer below or above it merged or closed, such as a GitHub stack with fewer open layers than positions, or a move off a branch nothing open comes from.
:::
:::step apps/desktop/src/features/stacks/main/finder.ts#L891-L914
The tab's account reads it once and keeps it. When GitHub has named the stack as the tab opened, or a feature asked, the read is at `foreground`. Otherwise it's at `next`, behind what the tab shows.
:::
:::step packages/core/github/src/stack-record.ts#L245-L261
`ownRecord()` reads the pull request and the GitHub stack it's in, 25 layers a page and 100 at most. For a GitHub stack that's everything, in GitHub's order.
:::
:::step packages/core/stacks/src/landed.ts#L319-L340
Otherwise it's a [chain](term:chain), followed both ways. Down: the pull requests from each branch a layer is on, or was on, as its timeline says. [Trunks](term:trunk) are left out.
:::
:::step packages/core/stacks/src/landed.ts#L352-L382
Up: the pull requests on a layer's branch, and a search for those open as the layer merged or closed, 25 a page. The loop repeats for each layer found, until none is new or a limit is reached: 300 pull requests searched, 20 branches, 100 layers or 60 requests.
:::
:::step apps/desktop/src/features/stacks/main/finder.ts#L782-L812
`#landed()` merges the reads of a repository's tabs, so a layer shown for the first time has its tree at once. A newer complete read of the stack takes out what an older one had and it doesn't.
:::
:::step packages/core/stacks/src/landed.ts#L449-L464
In `wholeStack()`, an open layer sits where the forest has it, or on a merged or closed layer between it and that. A merged or closed layer sits where its record has it. One neither source has any more stays where it was shown.
:::
:::step apps/desktop/src/features/stacks/main/view.ts#L161-L175
`viewOf()` decides what the tab shows: the place of a stack GitHub has named, the tree, or no stack. `none` carries `lone`, the one layer and why no other shows, for a pull request whose overview names a stack.
:::
:::

A read of a stack whose every layer has been merged or closed for an hour is [`settled`](code:packages/core/stacks/src/landed.ts#L70-L78), a new hook on a poller's reads. The poller's 5-minute refresh [leaves it](code:packages/core/github/src/poll/poller.ts#L2378-L2384). A push, a merge, a close, a retarget or a reopening still has it read again.

### What sits on what

[`recordedLinks()`](code:packages/core/stacks/src/landed.ts#L131-L210) tries three rules in turn: position in a GitHub stack, then branches, then shared commits. The branch rule has the most cases. A layer links to the pull request from a branch it was on, if the two were open at the same time. A branch it left counts only once the pull request from it was over, so a base picked by mistake and changed joins nothing.

:::code packages/core/stacks/src/landed.ts#L159-L187
:::

### One diff over merged layers

A run is one commit range, so it can't show two layers when the upper was rebased after the lower one merged. [`holds()`](code:packages/core/stacks/src/landed.ts#L510-L515) says whether the upper layer still has, or sits on, one of the lower's commits. [`updatesAlong()`](code:packages/core/stacks/src/landed.ts#L522-L533) finds a layer updated from its base branch, whose diff would show other pull requests' changes. Both use `roots`, the parents of a layer's commits that aren't its own.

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

- **A GitHub stack's size is known as the tab opens,** from `stack.size` in the REST answer. [`StackSkeleton`](code:packages/desktop/ui/src/StackTree.tsx#L700-L760) holds that many rows.
- **A chain found after the files are drawn** comes above them. [`holdAbove()`](code:apps/desktop/src/features/tab/window/heldAbove.ts#L63-L102) makes the panel's content taller by its height and scrolls by as much in the same frame.
- **Rows that come late at the top of a tree** come inside the tree's own scroller, in [`holdRows()`](code:apps/desktop/src/features/tab/window/heldAbove.ts#L118-L159), so its head and the files stay.
- **The overview's line** on a merged layer comes with the overview's scroll held, by [`holdUnder()`](code:packages/desktop/ui/src/overview/hold.ts#L293-L304).

A hold ends once the reader scrolls to the top, or something there takes focus or a key. A press ends it only once it's a click.

:::fold Alternatives the author's agent says it rejected
It says it rejected two things. Growing the panel for rows that come late in a tree slid the head out of sight. A note under the rows for "Checking merged pull requests…" moved the files, so a ring in the head says it now.
:::

### The stack overview

The stack overview a layer offers is now the one its own overview names, [whether or not the tree is known](code:apps/desktop/src/features/overview/window/stack.ts#L420-L433). When no tree is found for the layer, the window [asks main to look](code:apps/desktop/src/features/overview/window/stack.ts#L442). With no other layer found, the tree keeps the stack overview's row, the one layer and why.

## Where to look

- **Which pull requests join, in [`onBranch`](code:packages/core/stacks/src/landed.ts#L159-L173).** Times of two events count as one within `TOGETHER`, a minute. A wrong rule here draws an unrelated pull request as a layer.
- **Shared commits, in [`byCommits`](code:packages/core/stacks/src/landed.ts#L138-L141).** It looks at merged pull requests only. [`docs/design.md`](code:docs/design.md#L337-L338) says "one that landed", and its section counts closed layers as landed.
- **A layer with 20 commits or more, in [`holds()`](code:packages/core/stacks/src/landed.ts#L510-L515).** Lo reads 20 commits of a layer. One with as many is taken to hold the layer below, and its `roots` aren't known. If such a layer was rebased after the one below merged, one diff shows other pull requests' changes.
- **What a long search holds up, in [the rest of a read](code:packages/core/github/src/poll/poller.ts#L2613-L2616).** After its first request a chain's read goes on beside the poll loop. While its priority isn't `background`, polls that are due, but not forced or waited on, wait for it. A merged pull request in no stack is searched at `next`, up to 60 requests. The description says a page of the search takes 2 to 2.5 seconds in a large repository.
- **The search itself, in [`openAs()`](code:packages/core/github/src/stack-record.ts#L395-L400).** Its text holds only GitHub's own name for the repository and times to the second, with 5 seconds' slack. Branch names go in as GraphQL variables. The code says GitHub's search takes a while to say what changed, which is why [`SETTLES_AFTER`](code:packages/core/stacks/src/landed.ts#L37-L41) is an hour.
- **A read going over older ones, in [`#landed()`](code:apps/desktop/src/features/stacks/main/finder.ts#L789-L805).** An older read's layer goes when a newer complete read of the tab's stack shares another layer with it and lacks this one.
- **The scroll holds, in [`useHeldAbove()`](code:apps/desktop/src/features/tab/window/shared.ts#L500-L562).** They set inline heights and `scrollTop` from layout effects and a `ResizeObserver`, and their ending puts them back. The unit tests give jsdom made-up sizes. The end-to-end tests this pull request changes don't check where things stay.
- **A new message from the window, [`look`](code:apps/desktop/src/features/stacks/contract.ts#L439-L444).** With `again` it makes the account read the stack and the layers' state again. Only an overview from the base repository can name a stack, as [`namedBy()`](code:apps/desktop/src/features/overview/window/stack.ts#L408-L412) says, so a fork's overview never starts a look.
- **A known limit.** An open layer still on a closed layer's branch shows no tree in its own tab, unless its overview names the stack. [`docs/design.md`](code:docs/design.md#L339-L341) says so.
- **Open, by the author's agent.** File rows move 2 px, at about the time "0 / 1 viewed" arrives in the files' head. It says the cause wasn't looked into. Its recording of #325 and #326 shows the first file's row go from 464 to 466 px while the stack's section stays at 280 px tall.

## How it was checked

- **The pull request's checks on this commit.** Those that had finished as this was written pass, `app (2)`, `app (3)`, `format` and `oldest-git` among them. `check`, `app (1)` and `app (4)` were still running.
- **On this commit, the author's agent ran** `pnpm nx affected -t lint typecheck test build`, which passed for 15 projects, and `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks`, which passed.
- **On this commit, it ran** Playwright on `stacks`, `stacked`, `convert` and `merge-stacks` specs: 17 passed. It says the rest of the desktop specs weren't run on it. An earlier run on the branch passed 102 tests and failed one, the macOS menu list in [`tabs.spec.ts`](code:apps/desktop/e2e/tabs.spec.ts#L443-L447), which CI skips and this pull request doesn't change.
- **On this commit, it drove the built app** against rozed-dev/e2e. In #325 and #326 the stack's section stayed 280 px tall as its rows came. In #327's menu, "Show layers 3–4" showed `c.ts` and `d.ts`.
- **Taking out the last fixes.** It ran the tests with each taken out. Of 14, no test failed for two, and one couldn't be taken out. After it changed the tests, and how it took that one out, tests failed for those three.
- **Added tests.** [`landed-github.test.ts`](code:packages/core/stacks/test/landed-github.test.ts) reads recorded stacks, merged whole, in part and closed. [`landed-read.test.ts`](code:packages/core/stacks/test/landed-read.test.ts) covers the limits. [`runs.test.ts`](code:apps/desktop/src/features/stacks/main/runs.test.ts#L127-L165) compares `heldFrom()` with a plain check over 400 made-up stacks.
- **The description says** the app was also driven by hand against a test repository's stacks: merged whole, in part, closed, and one whose other layers can't be found.

I ran none of the pull request's code.

## Glossary

- **chain**: a stack whose layers are linked by their base branches, with no GitHub stack.
- **forest**: the stacks `findStacks()` finds among a repository's open pull requests, with their layers.
- **GitHub stack**: a stack GitHub keeps itself, with a number and its pull requests in order.
- **run**: layers of a stack, each on the one before, shown as one diff.
- **stack overview**: an overview of a whole stack, at `refs/lo/stack/<number>` in its repository.
- **trunk**: a long-lived branch that is never a layer, such as the default branch or a protected one.
