---
format: 1
pr: 398
stack: 399
commit: f0cd178647b6d35bafadbe91396c22aa12503d2e
---

## tl;dr

A repo's account can now be changed from its merge queue's and its glossary's tabs, with the button a
pull request's header has. The button stays on a page that can't be read, such as one GitHub hides from
the account. A glossary's tab now lists a repo's [kept definitions](<term:kept definitions>) only to an
account that GitHub gave them to and hasn't refused since.

## How it works

### The button

`PageAccount` draws the header's own `Account` component at the end of a page's title, in
[the merge queue's tab](code:apps/desktop/src/features/queue/window/QueueTabView.tsx#L607) and
[the glossary's](code:apps/desktop/src/features/overview/window/GlossaryTab.tsx#L638):

:::code apps/desktop/src/features/tab/window/shared.ts#L791-L798
:::

The menu, the ring while it works and the reason a switch was refused come with it, from the layer
below. [`Page`](code:packages/desktop/ui/src/Page.tsx#L52-L62) draws its head whatever its body shows,
so the button is there when the body says why it can't be read.

- **The key, the File menu and the palette.**
  [`choosable()`](code:apps/desktop/src/features/tab/window/Notes.tsx#L215-L228) now takes any tab. In
  either page the command runs unless the repo is being switched.
- **On a row of the queue,** the command's target is that row.
  [`chooseAccount()`](code:apps/desktop/src/features/tab/window/Notes.tsx#L230-L244) reads a row as an
  account only in a pull request's tab, so in the queue it opens the menu.

### Who is listed the kept definitions

Kept definitions used to name no account, so every account's glossary listed them until its own read
failed. [A migration](code:apps/desktop/src/features/overview/migrations/003-readers.sql) adds
`readers`, the accounts GitHub gave them to. [Main](term:main) says in `readable` whether they're the
account's, and the tab lists by it:

| `readable` | When | What the glossary lists |
| --- | --- | --- |
| `true` | The account's own read went through, and none has been refused since | The terms, through a failure that isn't a refusal |
| `null` | Kept, the account is one of their `readers`, and GitHub hasn't answered it yet | The terms until a read fails, and while offline |
| `false` | GitHub refused the account, or gave them to others alone | Nothing until the account's own read goes through |

:::walkthrough Where readers come from and where they go
:::step apps/desktop/src/features/overview/main/terms.ts#L328-L334
A tab that opens, or is switched, starts from what's kept. An account that isn't one of its `readers`
starts at `false`.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L540-L566
The account's own read sets `true` as it goes through. A failure that says something of what the account
may read calls `#refused()`.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L657-L669
A read that finds what's kept unchanged adds its account to the `readers`.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L204-L241
A read that finds something newer replaces the row. The earlier `readers` stay only when what's kept is
the same.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L399-L436
An edit's result goes to its account and to each account that's at `true`. One that GitHub hasn't
answered yet drops from `null` to `false`. It's out of the `readers` too once the definitions differ.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L689-L697
A refusal takes the account out of the `readers`, so it's listed nothing after a restart, or a switch
away and back, either.
:::
:::step apps/desktop/src/features/overview/window/terms.ts#L80-L94
The window reads `readable` and `problem` here, and draws no list where this says no.
:::
:::step apps/desktop/src/features/overview/window/glossaries.ts#L137-L163
"No glossary yet", and what's wrong with the definitions, wait for the same answer, because they too
would say what another account read.
:::
:::

### A glossary on screen as its repo is switched

[Main already read it at once](code:apps/desktop/src/features/overview/main/glossaries.ts#L70-L74) as
the new account. This layer changes what the window does meanwhile:

- **Changes are refused** with
  ["Reading as elle-kzn…"](code:apps/desktop/src/features/overview/window/edit.ts#L291-L294) while the
  list is as kept, until GitHub answers.
- **What's open closes.** [`leaveTerms()`](code:apps/desktop/src/features/overview/window/index.ts#L123-L131)
  closes Edit, Unlock and Delete term, and takes failures off the rows. An edit is kept as its account's
  draft. Delete term
  [stays while it's deleting](code:apps/desktop/src/features/overview/window/remove.ts#L145-L155).
- **A check that ends after the switch** says what it found
  [in a toast](code:apps/desktop/src/features/overview/window/changes.ts#L525-L545), because the row is
  now the new account's.
- **Focus** on a list that goes moves
  [to the page](code:apps/desktop/src/features/overview/window/GlossaryTab.tsx#L558-L565), and back to
  the list as it's drawn again.

### The toast for what stays behind

`switchTo()` counted a repo's changed terms only as a pull request's view was switched. With only its
merge queue or glossary open, nothing was counted.

- **The pages count too.** [`followPages()`](code:apps/desktop/src/features/tab/window/store.ts#L64-L76)
  says each page's switch, and
  [`count()`](code:apps/desktop/src/features/tab/window/accounts.ts#L164-L198) adds what's the repo's
  once for each old account.
- **One toast for each old account.** A repo's tabs act as several once one account is removed, as a page
  still names it. [The toast](code:apps/desktop/src/features/tab/window/accounts.ts#L301-L312) has no
  "Switch back" to an account that isn't in the list main gave for the tab.

### The queue's branch keys

`⇥` and `⇧⇥` step branches only while the switch of branches is drawn. It isn't drawn for branches that
come while the queue is on screen without its row, because the table would move. The keys stepped to them
all the same.
[`setSwitch()`](code:apps/desktop/src/features/queue/window/actions.ts#L172-L194) names the tab whose
switch is drawn, and
[the view sets it](code:apps/desktop/src/features/queue/window/QueueTabView.tsx#L574-L582).

## Where to look

- **The window withholds the list.** Main says what it found and gives the file's bytes
  [whatever `readable` is](code:apps/desktop/src/features/overview/main/terms.ts#L836-L845). Only
  [`given()`](code:apps/desktop/src/features/overview/window/terms.ts#L86-L89) keeps the terms from being
  drawn. [`termHere()`](code:apps/desktop/src/features/overview/window/here.ts#L41-L56) and
  [`termIn()`](code:apps/desktop/src/features/overview/window/changes.ts#L132-L140) read a glossary tab's
  terms without it. Their targets come from the list's rows.
- **A pull request's tab isn't held to it.** It still shows a repo's kept definitions to any account. The
  description's reason is that the tab has been read as its account itself.
- **What counts as a refusal is now saved.**
  [`saysNothing()`](code:apps/desktop/src/features/overview/main/problems.ts#L85-L94) excepts only no
  answer, a rate limit and a 5xx. Any other failure, such as a `terms.json` that doesn't hash to its ID,
  now takes the account out of the `readers` across restarts, until a read goes through.
- **An edit by one account takes the list from another.** In
  [`wrote()`](code:apps/desktop/src/features/overview/main/terms.ts#L410-L431), an account that could list
  the earlier terms offline, and that GitHub hasn't answered since Lo started, lists nothing until its
  next read. The description names this case.
- **The first read after an update.** Definitions kept by an earlier version have no `readers`, so a
  glossary opened offline then says "Can’t show the glossary".
- **Readers are logins.** They're
  [named by `askerOf()`](code:apps/desktop/src/features/overview/main/fetch.ts#L132-L136). A refused read,
  newer definitions or a cleared cache takes one out. Removing the account from Lo doesn't, so signing in
  again as the same login lists the kept terms until its first check.
- **The wait for the pages.** [`heardOf()`](code:apps/desktop/src/features/tab/window/accounts.ts#L230-L257)
  now waits for the pages' tabs too, still one second at most. A page that main says later isn't counted
  in the toast.

## How it was checked

- **CI on this commit:** every check that ran passes, and one `overview` job was skipped. The four `app`
  jobs run the Playwright specs on Linux.
- **One failure on the way:** on the commit before, `app (1)` failed in
  [the new test](code:apps/desktop/e2e/account.spec.ts#L372-L388), which pressed `ControlOrMeta+r` to
  refresh. This commit presses `F5` there, and changes nothing else.
- **The author's agent, on the commit before:** it ran `pnpm nx affected -t lint typecheck test build`,
  `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks`, and all
  passed. On macOS it ran the specs for the account, stacks, the merge queue and approve and ship, whose
  24 tests passed, and the three glossary tests in
  [`reading.spec.ts`](code:apps/desktop/e2e/reading.spec.ts), which passed.
- **The author's agent, on earlier commits:** it broke the rules of who may read kept definitions, the
  focus, the count and the branch keys on purpose, one at a time. A test failed for each that its
  transcript shows for this layer.
- **New unit tests:**
  [whom what's kept is given to](code:apps/desktop/src/features/overview/main/terms.test.ts#L560-L628),
  [and an edit's result](code:apps/desktop/src/features/overview/main/terms.test.ts#L630-L664),
  [a switch away and back](code:apps/desktop/src/features/overview/main/glossaries.test.ts#L151-L177),
  [what the toast counts](code:apps/desktop/src/features/tab/window/accounts.test.ts#L194-L266) and
  [the menu in both pages](code:apps/desktop/src/features/tab/window/Account.test.tsx#L331).

Nothing was run for this overview.

## Glossary

- **main**: Lo's main process, in Electron's sense. It holds the accounts' tokens, talks to GitHub and
  keeps Lo's database. The window asks it for what it needs.
- **kept definitions**: the copy of a repo's definitions, the `terms.json` at `refs/lo/terms`, that Lo
  saves as it reads them. It's shown at once the next time, and offline.
