---
format: 1
pr: 389
commit: b5f35f022830f31f1201b247ba4922bba7bfc43e
---

## tl;dr

A pull request's tab that opens on the overview now shows nothing of the overview until Lo knows
there's one to show. Before, a pull request with no overview opened on the overview's loading
skeleton, with Overview chosen in the [view switch](<term:view switch>), and then moved to the
timeline. Now the tab waits as any opening tab does, and Overview isn't chosen meanwhile. Picking
Overview during the wait shows it as it is, and the tab stays there.

## How it works

A tab that Settings opens on the overview finds out whether there's one to show, for one second
(`HOLD_LIMIT`) at most. What it draws depends on how far it has come:

| How far the tab has come | Its middle | The view switch |
| --- | --- | --- |
| Lo doesn't know yet | Nothing for 300 ms, then Lo's mark over "Opening pull request…" | Overview in its place, not chosen |
| There's an overview, and its code is still coming | The overview's skeleton, once the 300 ms are up | Overview chosen |
| There's none to show, or the second is up | The timeline | Timeline chosen |
| The reader picked Overview during the wait | The overview as it is, its skeleton while it's fetched | Overview chosen |

### A view says whether the tab stays

A [middle view](<term:middle view>) can now say, in its registration, that a tab which opened on it
hasn't chosen yet whether to stay. The tab asks through `Choosing` and knows nothing about
overviews:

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
The overview's view draws [`MiddlePlaceholder`](term:MiddlePlaceholder). It used to pass it an
`OverviewSkeleton`, which is what showed before Lo knew.
:::
:::step apps/desktop/src/features/overview/window/Overview.tsx#L87-L119
Once Lo knows there's none to show, or the second is up, `decided` is `timeline`. `showInstead` puts
the timeline in the overview's place, and `handing` is set.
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
when the second is up. A click on the segment also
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
listened to neither. So `PullRequestTab` now
[calls `menuStale()`](code:apps/desktop/src/features/tab/window/PullRequestTab.tsx#L223-L226) as
either changes.

### `SegmentedControl` with one or none chosen

- **One segment in `current`** used to be ignored. Now
  [it counts](code:packages/desktop/ui/src/SegmentedControl.tsx#L131-L133): the segment is
  `aria-current`, and a click on it calls `onChange`. So a click on Diff during the wait, with the
  code beside, gives the diff focus. One on Overview beside a whole file, which did nothing before,
  gives the overview focus.
- **With none chosen,** an arrow key steps
  [from the segment with focus](code:packages/desktop/ui/src/SegmentedControl.tsx#L174-L188). Either
  arrow used to choose the first segment. With focus on Overview during the wait, `→` goes to Diff
  and `←` to Timeline.

## Where to look

- **Settings has a control with none chosen too.**
  [`OpenOnChoice`](code:apps/desktop/src/features/tab/window/OpenOn.tsx#L41-L65) chooses neither
  Timeline nor Diff while overviews are off and the setting still says Overview. Focus goes to
  Timeline first. An arrow key used to choose Timeline there. Now either arrow chooses Diff, and
  Timeline takes a click or `Space`. This comes from reading the code. It wasn't run, and no test
  covers it.
- **`showMiddle()` now counts as the reader's pick.** The callers read for this overview all start
  from something the reader did: a key, a click, or a
  [toast's "Show thread"](code:apps/desktop/src/features/comments/window/boxes.ts#L2502-L2516). One
  that showed the overview by itself would keep the tab from going to the timeline.
- **`choosing.now()` is only right for a tab that opened on the overview.** `openings` starts with
  `on` undefined, so `now()` is true for a tab that opened on the diff.
  [`isChoosing()`](code:apps/desktop/src/features/tab/window/shared.ts#L228-L230) and
  [`PullRequestTab`](code:apps/desktop/src/features/tab/window/PullRequestTab.tsx#L216-L217) check
  `openedOn` first. Any new caller has to as well.
- **`picked` covers only a pick during the wait.** After the tab has gone to the timeline by itself,
  a reader can pick Overview, find there's none, and go on to the diff. `⌃o` then goes back to the
  timeline, because [`seen`](code:apps/desktop/src/features/overview/window/Overview.tsx#L257-L262)
  and `picked` are both false. The author's agent says it left that as it is on `main`.
- **`⌃o` to the overview's place during the wait counts as a pick,** so the overview's skeleton
  shows. The author's agent lists that as a decision.
- **`` ` `` during the wait goes to Diff,** since it steps from the overview's place though no
  segment is chosen. The author's agent says it kept that on purpose.
- **An answer just after 300 ms shows the mark briefly.** The author's agent leaves open whether to
  hold the mark back longer here.

## How it was checked

Nothing was run for this overview.

- **Checks on this commit:** all pass: `check`, which lints, type-checks, tests and builds, `app (1)`
  to `app (4)`, the app's tests on Linux, and the short checks.
- **Before the push,** the author's agent ran the checks in `AGENTS.md`'s "Before you push" on this
  commit, and all passed.
- **In the app, before `main` was merged in,** it ran `reading.spec.ts` on macOS, where all 26 tests
  passed. It ran `pull.spec.ts` on the version before the arrow keys' fix, and all 11 passed. Since
  the merge, only this commit's checks run them.
- **What fails without the change:** the author's agent took out one part at a time and ran the unit
  test for it, and each failed: the arrow keys' step, the call to `menuStale()`, `choosing` on
  `ViewSwitch`, and `picked`. The description says two tests in `reading.spec.ts` fail with the
  source reverted.
- **`⌃o`:** on the version before the arrow keys' fix, the author's agent drove the app. It picked
  Overview about 400 ms after opening a pull request with no overview, opened a file, and pressed
  `⌃o`. The tab went back to Overview.
- **On earlier versions only:** the description says it watched tabs open frame by frame, in dark
  and light, before the app menu followed the views on screen. The author's agent ran `tabs.spec.ts`,
  where one macOS-only test failed: its list of menu items lacks Refresh. The description says CI
  skips that test, and the author's agent says it wasn't run without the change.
- **The app menu in the app:** a check for it in `reading.spec.ts` passed with and without the
  call to `menuStale()`, in the author's agent's runs on macOS, so it isn't in the pull request. The
  unit test in [PullRequestTab.test.tsx](code:apps/desktop/src/features/tab/window/PullRequestTab.test.tsx#L67-L102)
  covers that the menu is told.
- **Not checked by hand,** the author's agent says: a live GitHub, Linux and a screen reader. It says
  it didn't try the arrow keys' fix in the app.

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
- [SegmentedControl.test.tsx](code:packages/desktop/ui/src/SegmentedControl.test.tsx#L106-L141) has
  the click on the one segment in `current`, and the arrow keys with none chosen.
- [reading.spec.ts](code:apps/desktop/e2e/reading.spec.ts#L2586-L2612) looks at each frame until the
  timeline is on screen, now for the overview's skeleton and a chosen segment too.

## Glossary

- **middle view**: one of the views in the middle of a pull request's tab: its overview, its diff,
  its timeline or a whole file. One is on screen at a time, or two with the
  [code beside](<term:code beside>).
- **view switch**: the segmented control in the header of a pull request's tab. It lists the
  [middle views](<term:middle view>) that have a label, and marks those on screen.
- **code beside**: a layout of a pull request's tab with two [middle views](<term:middle view>) on
  screen: one to read, such as the overview or the timeline, on the left, and code on the right.
- **MiddlePlaceholder**: the component a [middle view](<term:middle view>) draws while it has nothing
  to show yet: nothing for the first 300 ms, then Lo's mark over a line that names the wait, or a
  skeleton the view gives it. The wait carries on from one view to the next.
