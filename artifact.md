---
format: 1
pr: 396
stack: 399
commit: 7ddeb618bf8f52bffef18d4d91ef676cc0d75c26
---

## tl;dr

[Main](term:main) can now switch the account that every open tab of a repo acts as, which until now was
chosen once, as the repo's first pull request opened. It also refuses to send anything as an account other
than the one the window showed. One write is exempt: after a push, auto-merge that approve and ship
turned on is turned off as the account that turned it on. Nothing in the window switches yet: the
next layer of the stack adds the button.

## How it works

A switch is for the whole repo: its pull requests' tabs, their stacks' layers, its merge queues and
its glossary. A send that's under way refuses a switch, and a switch refuses new sends:

:::figure figures/send-and-switch.svg
What the window asks to send is under way from the moment its tab is found to act as the account it
names. At its turn, a write that isn't part of one is asked about again.

- [tab-sends](code:apps/desktop/src/features/tab/main/sends.ts#L29-L41)
- [began](code:packages/core/github/src/sends.ts#L74-L91)
- [check](code:packages/core/github/src/poll/poller.ts#L1831-L1840)
- [repo-as](code:packages/core/github/src/accounts.ts#L560-L572)
- [under-way](code:packages/core/github/src/sends.ts#L113-L120)
- [pause](code:packages/core/github/src/sends.ts#L122-L136)
- [act-as](code:apps/desktop/src/features/tab/main/index.ts#L310-L320)
:::

### A switch

:::walkthrough One switch, from the request to the tabs
:::step apps/desktop/src/features/tab/main/switch.ts#L113-L124
`switchAccount` names a tab and a login. The account in use changes nothing. Anything under way in
the repo refuses the switch, and the answer names the account it's sent as.
:::
:::step apps/desktop/src/features/tab/main/switch.ts#L126-L136
GitHub is asked whether the account can see the repo, in that account's own queue. If it can't,
nothing changes, and the answer holds the cause and GitHub's link to fix it.
:::
:::step apps/desktop/src/features/tab/main/switch.ts#L138-L151
What began while GitHub was asked refuses the switch too. No `await` comes between that check and
`pause()`, which refuses new sends until the tabs have changed. The account is remembered for the
repo before any tab is told.
:::
:::step apps/desktop/src/features/tab/main/tabs.ts#L471-L490
The list of tabs changes first, in one write. Where a queue's or a glossary's tab becomes the same
as another, one stays: the one on screen, else the first.
:::
:::step apps/desktop/src/features/tab/main/pull.ts#L439-L475
Each view of a pull request keeps its header, its head and its local copy, and drops its viewed
marks. `#turn` goes up, so a read begun as the old account takes nothing in. A view on screen is
read at once, and any other as it's next shown.
:::
:::

### A send

Each request from the window that writes to GitHub now has an `as`, the login the window drew.
[`TabSends`](code:apps/desktop/src/features/tab/main/sends.ts#L22-L52) refuses it as `account` unless
the tab acts as that login. A comment or a review refused this way is kept as a draft of the account
that wrote it ([`keeping()`](code:apps/desktop/src/features/comments/main/writer.ts#L453-L470)). A
plan to merge, approve and ship, change a queue or convert to a GitHub stack holds its login and
compares it right before it sends, as in
[`#tabHolds()`](code:apps/desktop/src/features/merge/main/merging.ts#L1345-L1360).

`Sends` counts what the window asks for, each [run](term:run), and each of the
[pollers'](term:poller) writes and uploads, until it's over. Every poller has it as its `guard`, and
asks it [as a write is asked for](code:packages/core/github/src/poll/poller.ts#L1779-L1790) and again
at [its turn](code:packages/core/github/src/poll/poller.ts#L1831-L1840). It passes a write that's part
of something counted by `begin()`. It refuses any other whose account no tab of the repo acts as, as
when the repo's one tab closed and another opened as someone else:

:::code packages/core/github/src/sends.ts#L80-L111
:::

### What stays on screen

A view keeps what the old account read until the new one's read answers, without what was the old
account's own:

- **Threads and timeline** lose the account's pending review and what it could do to comments
  ([threads](code:apps/desktop/src/features/comments/main/threads.ts#L173-L186),
  [timeline](code:apps/desktop/src/features/timeline/main/follow.ts#L101-L114)).
- **The stack's tree** loses its viewed counts and its offers. It's replaced once the new account has
  read the stack, its merged layers too, or that
  [read failed](code:apps/desktop/src/features/stacks/main/finder.ts#L636-L645).
- **Revisions** keep the comparison on screen and lose "last seen here" and the account's last review
  ([`#switchTo()`](code:apps/desktop/src/features/revisions/main/pull.ts#L465-L491)).
- **Drafts** are saved for the account that wrote them. `acted` lists the accounts a view acted as
  while open, so a save that comes late
  [finds its account](code:apps/desktop/src/features/comments/main/writer.ts#L1451-L1465).

The view's `reading` says all this is still the old account's read. The window doesn't use it in this
layer.

### New tabs

A pull request opens as the first of these that can see its repo: the account the repo's open tabs
act as, the account chosen in the open box, the one remembered for the repo, the one a Recent row was
saved with. With none of them, Lo decides as before.
[`accountOfTabs()`](code:apps/desktop/src/features/tab/service.ts#L190-L206) gives the
first, and [`choose()`](code:apps/desktop/src/features/open/main/link.ts#L169-L209) the rest. The
request that remembered a choice before the pull request opened, `accounts.choose`, is gone: `open`
takes `remember`, and main remembers the account
[only if the pull request opens as it](code:apps/desktop/src/features/open/main/link.ts#L294-L313).

### Auto-merge after a push, and lost merges

The [auto-merge watch](<term:auto-merge watch>) turns auto-merge off as the account that turned it
on, since another can lack the right to.
[`turnOffWatched()`](code:apps/desktop/src/features/merge/main/merging.ts#L886-L939) begins it as
`offScreen`, the exemption in `Sends.begin()` above. A switch also leaves no tab reading the pull
request as that account, so the watch
[reads it itself](code:apps/desktop/src/features/merge/main/watch.ts#L403-L454) unless that account's
poller has it on screen. It asks for the pull request's node ID before it reads what it decides by,
so nothing is waited for between that read and turning auto-merge off.

Once GitHub refuses the account at two timed reads in a row, the watch
[stops until Lo starts again](code:apps/desktop/src/features/merge/main/watch.ts#L456-L482) and says
"Can’t watch auto-merge". A read brought by a push doesn't count as one. The watch's banners go at
different times:

| The banner               | Goes as another watch starts, or as                                               |
| ------------------------ | --------------------------------------------------------------------------------- |
| "Can’t watch auto-merge" | a tab shows the pull request merged or closed                                     |
| About a push             | a read finds auto-merge off, and the pull request open and out of the merge queue |

A banner about a push stays as the pull request merges or closes, and is
[reworded in the past](code:apps/desktop/src/features/merge/window/shipWords.ts#L645-L690). Dismissing
"Can’t watch" keeps its reason in `merge_shipped`, so a restart doesn't repeat it.

A merge whose answer was lost is now
[read again as the account that sent it](code:apps/desktop/src/features/merge/main/merging.ts#L1997-L2098),
whether or not a tab of that account's shows it, so after a switch it no longer holds up the pull
request's other merges.

## Where to look

- **With no tab of the repo open, a write goes.**
  [`#checkShown()`](code:packages/core/github/src/sends.ts#L100-L111) refuses a login only when some
  tab of the repo acts as another. After the last one closes, a write that waits still goes.
  [`actingIn()`](code:apps/desktop/src/features/tab/main/index.ts#L139-L148) matches a repo's
  name exactly, while a switch follows every name the tabs know. So a write under a name no tab has
  counts as a repo with no tabs.
- **The exemption is by account and repo, not by write.** While auto-merge is being turned off as an
  account, [`check()`](code:packages/core/github/src/sends.ts#L93-L98) lets every write as that
  account to that repo through. `begin()`, which the window's requests go through, still refuses.
- **Remembered, then changed.** When
  [`actAs()`](code:apps/desktop/src/features/tab/main/switch.ts#L145-L151) throws, as when the list of
  tabs can't be written, no tab changes, but the repo's remembered account already has. The tests
  cover a failure to remember, and none covers a switch whose tabs can't be written.
- **Giving up on a lost merge.** After two refused reads,
  [`giveUp()`](code:apps/desktop/src/features/merge/main/merging.ts#L2018-L2026) gives the
  [merge turn](<term:merge turn>) back without knowing how the merge ended, so another account's merge
  can go. A signed-out account counts as refused here, and doesn't for the watch. The two reads are
  10 seconds apart for a merge and
  [5 for a queue change](code:apps/desktop/src/features/queue/main/acts.ts#L763-L769), against 2
  minutes for the watch. [`REFUSALS`](code:apps/desktop/src/features/merge/service.ts#L11-L16) is one
  constant for all three.
- **What "Lo turned it off" rests on.** The description says the watch says so only where GitHub's
  answer does. After a lost answer, it also says so
  [once a read finds auto-merge off](code:apps/desktop/src/features/merge/main/watch.ts#L542-L549),
  whoever turned it off.
- **A chain stops after a switch.** A [chain](term:chain)
  [doesn't hold its account](code:apps/desktop/src/features/merge/main/merging.ts#L1906-L1927) while
  it waits for its bottom layer to merge, which can take hours. Switched meanwhile, Lo moves none of
  the layers above once it merges, and the run says "This tab’s account has changed."
- **A Recent row can open as another account.** Its saved account now comes after the one the repo's
  tabs act as and the one
  [remembered for the repo](code:apps/desktop/src/features/open/main/link.ts#L187-L192). Before, it
  came first.

## How it was checked

CI's checks on this commit passed. One `overview` job was skipped.

The author's agent ran these on this commit, and each exited 0:
`pnpm nx affected -t lint typecheck test build --base=origin/main`, `pnpm nx sync:check`,
`pnpm format:check`, `pnpm check:boundaries`, `pnpm check:generated` and `pnpm check:symlinks`.

It also ran app specs, on the stack's top layer and not on this commit alone: those for accounts,
stacks, the merge queue and approve and ship (24 passed), and the glossary's (3 passed). This pull
request changes no app spec.

The author's agent says it broke guards and rules of the watch on purpose, one at a time, and a test
failed for each. In the runs the transcript shows, two breaks failed no test. The first, in how a
dismissed merge is forgotten, failed one once `merging.test.ts` was changed. The second dropped `run`
from what [the tab's `pull.ts`](code:apps/desktop/src/features/tab/main/pull.ts) gives `LocalCopy`, a
line that's on `main` too, and no later run of it is shown.

The new tests are in [switch.test.ts](code:apps/desktop/src/features/tab/main/switch.test.ts),
[sends.test.ts](code:packages/core/github/src/sends.test.ts),
[tabs.test.ts](code:apps/desktop/src/features/tab/main/tabs.test.ts),
[watch.test.ts](code:apps/desktop/src/features/merge/main/watch.test.ts),
[merging.test.ts](code:apps/desktop/src/features/merge/main/merging.test.ts) and
[link.test.ts](code:apps/desktop/src/features/open/main/link.test.ts), with others beside the code
they test.

## Glossary

- **auto-merge watch**: `ShipWatch`, which follows auto-merge that approve and ship turned on, and
  turns it off after a push that would merge with your approval.
- **chain**: a stack that can't be a GitHub stack, which Lo merges a layer at a time: the bottom layer
  merges, then Lo moves the base branches of the layers on it.
- **main**: Electron's main process, the only part of the app that holds tokens and talks to GitHub.
- **merge turn**: a merge write's place on a pull request. Until it's given back, no other merge write
  to that pull request goes.
- **poller**: `Poller`, which holds one account's request queue, reads pull requests on a timer, and
  sends the account's writes and uploads.
- **run**: several writes confirmed as one thing, such as approve and ship, a chain's merge or a
  conversion to a GitHub stack.
