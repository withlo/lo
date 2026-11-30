---
format: 1
pr: 393
commit: 4c4f16b9e9258f18984d056bea0a942a06d5f9d2
---

## tl;dr

The Glossary's and a merge queue's tabs are now drawn as a [`Page`](term:Page): no header and no
[sheet](term:sheet), with the title, the account and the controls in a head over one column. Both had
a pull request's two-row header around a single row, and their status bars repeated the account it
named. The Glossary now keeps listing its terms through GitHub's 5xx errors and the rate limit, once
GitHub has given them to the account. The queue's head no longer changes height by itself while its
table is on screen.

## How it works

### One layout for both tabs

:::figure figures/page.svg
The Glossary's tab before and after. The head, outlined in blue, stays in place while the body
scrolls. The status bar names no account, and its red item shows only while the last check failed.

- [head](code:packages/desktop/ui/src/Page.tsx#L54-L82)
- [body](code:packages/desktop/ui/src/Page.tsx#L83-L94)
- [status](code:packages/desktop/ui/src/Page.tsx#L114-L134)
:::

[`Page`](code:packages/desktop/ui/src/Page.tsx#L41-L97) draws the head whatever the body shows. A tab
that can't be read still names its repo and its account. The column is 856 px at most. The head and
the body both keep room for a scrollbar through `gutter-stable` and
[`page-inset`](code:packages/desktop/ui/src/styles.css#L857-L863), so they line up whether one shows
or not. While the body is read, skeletons fill a window 1000 px tall. The Glossary has
[20 rows](code:apps/desktop/src/features/overview/window/GlossaryTab.tsx#L242-L266) of them in place
of eight, and the queue [16](code:packages/desktop/ui/src/QueueTable.tsx#L532-L564) in place of the
centred mark.

[`PageStatus`](code:packages/desktop/ui/src/Page.tsx#L109-L134) starts the status bar with
"Checked 4 min ago". While the last check failed, one red item follows it. When GitHub gave no
answer, the head's connection chip says so instead. The Glossary tells the two apart by
[`failed.kind`](code:apps/desktop/src/features/overview/window/GlossaryTab.tsx#L600-L616). The queue
goes by [`failed.cause`](code:apps/desktop/src/features/queue/window/QueueTabView.tsx#L573-L585),
which main sets through
[`unansweredWhy()`](code:apps/desktop/src/features/queue/main/causes.ts#L100-L109). Neither shows
while the body is that same problem.

### Which terms an account sees

Before, a Glossary listed nothing after any failed check, except offline. It now goes by `readable`,
which main keeps for each account and repository:

| What GitHub answered the account                            | `readable` | What the Glossary lists                                 |
| ----------------------------------------------------------- | ---------- | ------------------------------------------------------- |
| Its read went through                                       | `true`     | The terms, through later failures                       |
| No answer, the rate limit or a 5xx                          | unchanged  | What `readable` already allows                          |
| Anything else, such as 401, 403, 404, 451 or single sign-on | `false`    | Nothing, until a read of its own goes through           |
| Nothing yet                                                 | `null`     | The kept copy, until a check fails, or offline          |

The kept copy comes from [`KeptStores`](term:KeptStores), which holds one for each repository,
whichever account read it. `readable` is what stops a refused account from seeing another's.

:::walkthrough From a failed read to the list
:::step apps/desktop/src/features/overview/main/problems.ts#L85-L94
`saysNothing()` sorts the failure. No answer, the rate limit and a 5xx say nothing of what the account
may read. Everything else counts as a refusal.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L473-L499
A read of the account's own that goes through sets `readable` to true, and one refused sets it to
false.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L417-L427
A pull request's tab that acts as the same account passes on its refusals too, even while the
definitions are being read.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L341-L369
An edit updates what each account following the definitions has. It clears the last problem only for
the account that made it and for those whose `readable` is true.
:::
:::step apps/desktop/src/features/overview/window/terms.ts#L80-L92
`listable()` decides what the tab lists. An account refused while its read is under way has no problem
to show yet: the tab lists nothing and shows skeletons.
:::
:::

### The branch switch's row

Which branches have a queue is known only once the account's open pull requests and rulesets are
read. The [`Poller`](term:Poller) reads them only for a pull request's tab that acts as the account.
While they're still to come, main says `branchesKnown` is false, and the queue's head holds an empty
row for the switch. Once the body shows what was read, the row comes or goes only as the body shows
something else:

:::code apps/desktop/src/features/queue/window/QueueTabView.tsx#L403-L413
:::

`sourceFor()` moved out of `index.ts` into
[`source.ts`](code:apps/desktop/src/features/queue/main/source.ts#L24-L93). It now listens to the
`Poller`, so main tells the tab about new branches
[as soon as they're read](code:apps/desktop/src/features/queue/main/watch.ts#L480-L500), without a
read of the queue. The branches stay known after the `Poller` no longer has them, as when the account
is removed.

### Smaller changes

- **Try again:** in a Glossary that had been read,
  [`readTermsAgain()`](code:apps/desktop/src/features/overview/window/terms.ts#L150-L173) returned
  without reading anything after a failed check. It now asks main to read.
- **Reasons:** `/` and Next suggestion take
  [their reason](code:apps/desktop/src/features/overview/window/glossaries.ts#L318-L324) from why
  nothing is listed. Before, they said "Reading glossary…" with overviews off or after a failure.
- **Long branches:** [`branchShown()`](code:packages/desktop/ui/src/middle.ts#L22-L28), taken from
  `StackTree`, cuts a name past 30 characters in its middle, in the queue's facts and switch.

## Where to look

- **A refusal is forgotten when nothing follows the definitions.** When the last tab of the account
  and repository closes, [`follow()`](code:apps/desktop/src/features/overview/main/terms.ts#L306-L315)
  drops the entry. The next one
  [starts from the kept copy](code:apps/desktop/src/features/overview/main/terms.ts#L445-L459) with
  `readable` null. A refused account that reopens the tab lists that copy until its read answers,
  and for as long as GitHub gives no answer. A restart does the same. Both were so before this change
  too. The author's agent names the limit for reopening the tab, or switching accounts and back.
  [`docs/design.md`](code:docs/design.md#L265-L267) says a refused account sees no terms until a check
  goes through. Its one exception is for terms kept from before Lo started, offline.
- **Another account's edit, before this account's first answer.**
  [`wrote()`](code:apps/desktop/src/features/overview/main/terms.ts#L352-L362) replaces `found` in
  every entry. One whose `readable` is null and which has no problem then lists the other account's
  terms until its own read answers. The new test's unanswered account has hit the rate limit, so it
  doesn't cover this.
- **Every other failure counts as a refusal.**
  [`saysNothing()`](code:apps/desktop/src/features/overview/main/problems.ts#L90-L94) excuses only
  three kinds. A `terms.json` that doesn't match its ID
  [throws `Unexpected`](code:apps/desktop/src/features/overview/main/terms.ts#L663-L674), which takes
  a list already on screen away. It did before too, but then a next read without an answer brought
  the list back. Now only a read that goes through does.
- **`readable` covers the Glossary's tab alone.** A pull request's overview still takes the terms
  [whenever they're read](code:apps/desktop/src/features/overview/window/definitions.ts#L152), and
  [`changeable()`](code:apps/desktop/src/features/overview/window/edit.ts#L250-L253) checks
  `listable()` only for a Glossary.
- **`⇥` with no switch on screen.** When a second branch becomes known while a one-branch queue's
  table is on screen, the row stays out.
  [`canStepBranch()`](code:apps/desktop/src/features/queue/window/actions.ts#L176-L188) allows `⇥`
  by then, and neither the head nor the
  [status bar's hints](code:apps/desktop/src/features/queue/window/QueueTabView.tsx#L473-L478) show
  it. Pressing it changes the branch, which brings the row. The other way round, an empty row stays
  over a one-branch queue whose branches became known after its table was drawn.
- **Why a queue's check failed, behind a click.** The problem over the table, with its countdown and
  Try now, is gone. The red item or the chip opens them.
- **Changes outside the two tabs.** A pull request's header draws its chip's details with
  [`ConnectionDetails`](code:apps/desktop/src/features/tab/window/Notes.tsx#L315-L322). The
  description says this removes a gap at their foot.
  [`Input`](code:packages/desktop/ui/src/Input.tsx#L4-L8) has a disabled style.
- **Skeletons before it's known there's a list.** The merge of #389 brought
  [a rule](code:design/README.md#L455-L457): show skeletons only once what they stand for is known to
  come. Its example is a view that may give way to another, which neither page does. But a repository
  with no definitions goes from 20 skeleton rows to
  ["No glossary yet"](code:apps/desktop/src/features/overview/window/GlossaryTab.tsx#L658-L663), and a
  branch with no queue from 16 to
  [its empty state](code:apps/desktop/src/features/queue/window/QueueTabView.tsx#L328-L338). Before,
  the Glossary drew eight rows there, and the queue the centred mark.
- **The last two commits.** One merges #389. Its one conflict was in
  [`design/README.md`](code:design/README.md#L445-L457): #389's rule is kept whole, and
  `QueueTableSkeleton` stays in the list above it. The other rewords the `control` of
  [Next and Previous branch](code:apps/desktop/src/features/queue/keys.ts#L95-L109) and of
  [Next suggestion](code:apps/desktop/src/features/glossary/keys.ts#L117-L124), with three comments,
  because neither tab has a header now.

## How it was checked

- When this was written, 11 checks on this commit had passed, `format` among them. `check` and
  `app (1)` to `app (4)` were still running. On `8f38efe0`, the commit before the merge of #389, the
  author's agent saw every check pass.
- The author's agent ran `pnpm nx affected -t lint typecheck test build` on this commit, which passed
  for 6 projects. It also ran `nx sync:check`, `format:check`, `check:boundaries`,
  `check:generated` and `check:symlinks`, which passed.
- It ran Playwright's `queue.spec`, `queueact.spec` and `queued.spec` on this commit, and all 6 tests
  passed. `reading.spec`'s 3 glossary tests passed too. It says it didn't run the rest of the
  desktop's Playwright tests.
- It drove the merge queue on `8f38efe0`, and not since. In the runs the transcript shows, the head was
  120 px throughout, and the table's top 166.5 px once it was drawn. It says moves were off.
- The Glossary was last measured on an earlier revision, the description says, before the last change
  to what a refused account lists while it's read again. The description also says the switch
  arriving in its held row is covered by unit tests only.
- On an earlier revision, the agent broke 12 of the new rules one at a time, and a test failed for
  each, as the transcript shows.
- Nothing was run for this overview.

## Glossary

- **KeptStores**: main's database copy of each repository's definitions, the `terms.json` at
  `refs/lo/terms`. There's one for each repository, whichever account read it.
- **Page**: the component both tabs are drawn with, a head that doesn't scroll over a body that does.
- **Poller**: what reads GitHub for one account in main. It keeps each watched repository's open pull
  requests and branch rulesets, and says when they change.
- **sheet**: the ground a pull request's view is drawn on, with round top corners, set into the
  lighter chrome of the window.
