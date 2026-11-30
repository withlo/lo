---
format: 1
pr: 389
commit: 9c0c733911717f0721a21f5270482f371955e751
---

## tl;dr

A pull request's tab that opens on the overview now shows nothing of the overview until Lo knows
there's one to show. Before, a pull request with no overview opened on the overview's loading
skeleton, with Overview chosen in the [view switch](<term:view switch>), and then moved to the
timeline. Now the tab draws [its own wait](<term:tab's wait>), and Overview isn't chosen meanwhile.
Picking Overview during the wait shows it as it is, and the tab stays there.

## How it works

A tab that Settings opens on the overview finds out whether there's one to show, for one second at
most: the [bound](term:bound). What it draws depends on how far it has come:

| How far the tab has come | Its middle | The view switch |
| --- | --- | --- |
| Lo doesn't know yet | Nothing for 300 ms, then Lo's mark over "Opening pull request…" | Overview in its place, not chosen |
| There's an overview, and its code is still coming | The overview's skeleton | Overview chosen |
| There's none to show, or the bound has passed | The timeline | Timeline chosen |
| The reader picked Overview during the wait | The overview as it is, its skeleton while it's fetched | Overview chosen |

### A view says it may not stay

A [middle view](<term:middle view>) can now say, in its registration, that a tab may open on it and
not stay. The tab asks through `Choosing` and knows nothing about overviews:

:::code apps/desktop/src/features/tab/window/panels.ts#L93-L106
:::

The overview answers from `openings`, its record of how each tab opened:

:::code apps/desktop/src/features/overview/window/opening.ts#L61-L70
:::

A run of a stack's layers shown as one diff has no overview to wait for, so it's never choosing.

:::walkthrough With no overview, from opening to the timeline
:::step apps/desktop/src/features/tab/window/PullRequestTab.tsx#L195-L217
The tab notes in `opening` what it opens on as it first renders, and asks that view's `choosing` in
the same render. So the switch never draws a thumb on Overview that it then takes away.
:::
:::step apps/desktop/src/features/tab/window/ViewSwitch.tsx#L48-L53
`inSwitch` leaves out the view that's `choosing`, so no segment is chosen. With the
[code beside](<term:code beside>), the diff is on screen too once it has something to draw, and its
segment is the one chosen.
:::
:::step apps/desktop/src/features/overview/window/Overview.tsx#L428-L437
The overview's view draws `MiddlePlaceholder`. It used to pass it an `OverviewSkeleton`, which is
what showed before Lo knew.
:::
:::step apps/desktop/src/features/overview/window/Overview.tsx#L87-L119
Once Lo knows there's none to show, or the bound has passed, `decided` is `timeline`. `showInstead`
puts the timeline in the overview's place, and `handing` is set.
:::
:::step apps/desktop/src/features/overview/window/Overview.tsx#L121-L133
Until the overview's view is off the screen, it goes on drawing the wait, and `choosing.now()` is
still true because `handing` is. Then `handing` is cleared.
:::
:::

### The reader picks Overview

Every way of asking for the overview, such as its segment, its command or `⌃o`, goes through
`showMiddle`. On a view already on screen it did nothing. Now it has the tab stay on one that's
still being chosen:

:::code apps/desktop/src/features/tab/window/shared.ts#L217-L230
:::

`stay` sets `chose`, so `useOpening` stops drawing the wait, and the tab doesn't go to the timeline
at the bound. A click on the segment also
[gives the view focus](code:apps/desktop/src/features/tab/window/ViewSwitch.tsx#L82-L88).

### Back to an overview picked during the wait

`⌃o` goes back to a place in the tab's history. When that place is the overview itself,
`overviewPlace()` sends it to the timeline if the tab went there by itself and never showed the
overview. A reader who picked Overview during the wait did see it, as "Fetching overview…" for
example, even if none came. So `stay` also sets `picked`, and the place is then the overview:

:::code apps/desktop/src/features/overview/window/opening.ts#L72-L80
:::

A reader who shows the diff during the wait and then the overview gets `picked` too, from
[an effect in `useOpening`](code:apps/desktop/src/features/overview/window/Overview.tsx#L96-L105).
`on` still becomes `timeline` in both cases, so Lo still
[offers](code:apps/desktop/src/features/overview/window/opening.ts#L82-L88) an overview that comes
later. The author's agent says that's why it didn't record `on: 'overview'` instead.

### Checks in the menu and the palette

A view's command isn't
[checked](code:apps/desktop/src/features/tab/window/shared.ts#L399-L403) while the tab is still
choosing it. What's checked depends on the views on screen and on `choosing`, and the app menu
listened to neither, so `PullRequestTab` now
[calls `menuStale()`](code:apps/desktop/src/features/tab/window/PullRequestTab.tsx#L223-L226) as
either changes.

### One segment in `current`

`SegmentedControl` ignored `current` when it held one segment. Now
[one counts](code:packages/desktop/ui/src/SegmentedControl.tsx#L131-L133): it's `aria-current`, and
a click on it calls `onChange`. So with the code beside, a click on Diff during the wait gives the
diff focus, though it's the only segment chosen. One on Overview beside a whole file, which did
nothing before, gives the overview focus. Only
[`ViewSwitch`](code:apps/desktop/src/features/tab/window/ViewSwitch.tsx#L81) passes `current`.

## Where to look

- **The design doc and the code beside.** [`docs/design.md`](code:docs/design.md#L642-L643) says no
  view is chosen in the header during the wait unless the reader chooses one. With the code beside,
  Diff is chosen while the overview's half waits, as the description says.
- **`picked` covers only a pick during the wait.** After the tab has gone to the timeline by itself,
  a reader can pick Overview, find there's none, and go on to the diff. `⌃o` back to the overview's
  place then shows the timeline, as it did before, because
  [`seen`](code:apps/desktop/src/features/overview/window/Overview.tsx#L257-L262) and `picked` are
  both false. This comes from reading the code. It wasn't run, and no test covers it.
- **`showMiddle()` now counts as the reader's pick.** The callers read for this overview all act on
  a key or a click. One that showed the overview by itself would keep the tab from going to the
  timeline.
- **`choosing.now()` is only right for a tab that opened on the overview.** `openings` starts with
  `on` undefined, so `now()` is true for a tab that opened on the diff.
  [`isChoosing()`](code:apps/desktop/src/features/tab/window/shared.ts#L228-L230) and
  [`PullRequestTab`](code:apps/desktop/src/features/tab/window/PullRequestTab.tsx#L216-L217) check
  `openedOn` first. Any new caller has to as well.
- **Keys during the wait.** `` ` `` goes to Diff, since it steps from the overview's place though no
  segment is chosen. The author's agent kept that on purpose. With focus in the switch and no
  segment chosen, [`←` and `→` both choose the first](code:packages/desktop/ui/src/SegmentedControl.tsx#L174-L184),
  Overview, so the tab stays there. Before, `→` went to Diff. That comes from reading the code, and
  no test covers it.
- **An answer just after 300 ms shows the mark briefly.** The author's agent leaves open whether to
  hold the mark back longer here.

## How it was checked

Nothing was run for this overview.

- **Checks on this commit:** all pass: `check`, which lints, type-checks, tests and builds,
  `app (1)` to `app (4)`, the app's tests on Linux, and the short checks.
- **The first commit's failure:** `app (3)` failed there on a new check that the app menu ticks
  Overview. This commit removes that check. The author's agent says it passed on macOS even without
  the menu change, since focus moving into the overview refreshes the menu anyway.
  [PullRequestTab.test.tsx](code:apps/desktop/src/features/tab/window/PullRequestTab.test.tsx#L67-L102)
  checks instead that the menu is told.
  [One test in the app](code:apps/desktop/e2e/reading.spec.ts#L956-L964) still checks the tick, after
  overviews are turned off and on again.
- **The author's agent says** the checks in `AGENTS.md`'s "Before you push" pass, but for lint, which
  asked for one function in the new unit test to move. With it moved, it says `desktop:lint`,
  `desktop:typecheck`, `pnpm format:check` and the overview's and the tab's unit tests pass. It
  says `reading.spec.ts` and `pull.spec.ts` passed on macOS before that move.
- **What fails without the change,** it says: two tests in `reading.spec.ts` with the first commit's
  source reverted, and the new unit tests without the part each is about.
- **In the app,** it says it picked Overview at about 400 ms, with no overview and an answer after
  1.8 s, opened a file, and pressed `⌃o`. The tab went back to Overview.
- **On an earlier version only:** it says it watched tabs open frame by frame in dark and light,
  before the app menu followed the views on screen. `tabs.spec.ts` passed but for a macOS-only test,
  whose list of menu items lacks Refresh. CI skips it, and it wasn't run without the change.
- **Not checked** by the author's agent, it says: a live GitHub, Linux, and a screen reader.

The tests the pull request adds or changes:

- [PullRequestTab.test.tsx](code:apps/desktop/src/features/tab/window/PullRequestTab.test.tsx) is
  new: in the whole tab, no segment is chosen and the command isn't checked until the tab has
  chosen.
- [ViewSwitch.test.tsx](code:apps/desktop/src/features/tab/window/ViewSwitch.test.tsx) is new: the
  segment isn't chosen, and a click on it has the tab stay.
- [shared.test.tsx](code:apps/desktop/src/features/tab/window/shared.test.tsx#L278-L304) has the
  command unchecked until the tab has chosen.
- [Overview.test.tsx](code:apps/desktop/src/features/overview/window/Overview.test.tsx#L382-L406)
  has the wait without a skeleton, then
  [a pick during the wait](code:apps/desktop/src/features/overview/window/Overview.test.tsx#L561-L579).
- [opening.test.ts](code:apps/desktop/src/features/overview/window/opening.test.ts#L71-L73) has
  history's place after a pick during the wait.
- [SegmentedControl.test.tsx](code:packages/desktop/ui/src/SegmentedControl.test.tsx#L106-L110) has
  the click on the one segment in `current`.
- [reading.spec.ts](code:apps/desktop/e2e/reading.spec.ts#L2585-L2611) looks at each frame until the
  timeline is on screen, now for the overview's skeleton and a chosen segment too.

## Glossary

- **Middle view** (new): One of the views in the middle of a pull request's tab: its overview, its
  diff, its timeline or a whole file. One is on screen at a time, or two with the
  [code beside](<term:code beside>).
- **View switch** (new): The segmented control in the header of a pull request's tab. It lists the
  [middle views](<term:middle view>) that have a label, and marks those on screen.
- **Code beside** (new): A layout of a pull request's tab with two [middle views](<term:middle view>)
  on screen: one to read, such as the overview or the timeline, on the left, and code on the right.
- **Tab's wait** (new): What a pull request's tab draws in its middle while it has nothing to show
  yet: nothing for the first 300 ms, then Lo's mark over a line that names the wait. Each view the
  tab goes through carries on the same wait.
- **Bound** (new): How long a tab that's opening holds back what it shows first, for something that
  may change it: `HOLD_LIMIT`, one second.
