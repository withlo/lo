---
format: 1
pr: 402
commit: fb2c165027cc60bc4f075645cb6cef262f3ae03d
---

## tl;dr

Text in the merge queue, the stack's rows and head, and the account switcher was cut off or out of
place, mostly in narrow windows and panels, and now fits. Opened by key, the account switcher
highlights an account to switch to, and a held `⏎` or Space chooses nothing in any menu. Opening a
stack overview, or stepping to a layer, brings the stack's section into sight. Picking Overview while a
tab opens draws no skeleton until an overview is known to exist.

## How it works

### The account switcher

Opened by key, the menu highlighted its first row that could be chosen. When the first account was
dimmed, that was the "Authorize on GitHub" row under it, which opens a browser. `firstOf()` now picks
the first account that can be switched to, else the one in use, and never a command. Only
[the account menu](code:apps/desktop/src/features/tab/window/accountWords.ts#L115-L122) sets `chosen`
on its rows, so other menus still highlight their first row that can be chosen.

:::code packages/desktop/ui/src/ContextMenu.tsx#L284-L300
:::

Because `⏎` in the opened menu now switches accounts, the `⏎` that opened it must not carry on and
choose a row. `dropRepeat()` is on every row of every `ContextMenu`, so a repeated `⏎` or Space
chooses nothing in any of them.

A row with `room` keeps a second line for a reason that comes later. Its label now sits in the middle
of that room when it opened with no reason. A row that opened with a reason keeps its label on the
first line after the reason goes, because what comes by itself never moves what's on screen. `opened`
records which of the two it was:

:::code packages/desktop/ui/src/ContextMenu.tsx#L312-L320
:::

The popover that says why a switch was refused held a `Problem` with `layout="inline"`. It's now
[`layout="details"`](code:apps/desktop/src/features/tab/window/Account.tsx#L168-L204), in a popover laid
out as a status item's details are: the reason has a line of its own, above the buttons. Since #401, on
`main`, the same popover also says why the menu couldn't open, so that message has the new layout too.

### The stack's section, out of sight

Opening the stack overview, or stepping to a layer, now ends the hold on a stack above the files. Such
a stack came once the files were drawn, and is held out of sight so that no file moves. Before, it
stayed there when the reader did either.

:::walkthrough A layer is stepped to
:::step apps/desktop/src/features/tab/window/shared.ts#L530-L537
The stack's box comes late, so `holdAbove()` scrolls the left panel past it. `above` keeps the
function that ends the hold.
:::
:::step apps/desktop/src/features/stacks/window/Stack.tsx#L523-L533
The effect acts on two changes: `overviewShown` from `false` to `true`, and another `drawn` layer. A
row that only comes takes `overviewShown` from `undefined` to `true`, so it does nothing.
:::
:::step apps/desktop/src/features/stacks/window/Stack.tsx#L360-L371
In a new layer's view, `useShownLayer()` returns the previous layer for one frame, so `drawn` changes
on the next.
:::
:::step apps/desktop/src/features/tab/window/heldAbove.ts#L105-L112
`inSight()` compares the row with the left panel's top and bottom. A row between them leaves the hold
as it is.
:::
:::step apps/desktop/src/features/tab/window/shared.ts#L575-L577
When the row is out of sight, this ends the hold.
[`end()`](code:apps/desktop/src/features/tab/window/heldAbove.ts#L80-L91) scrolls the panel to its top.
:::
:::

### Overview, picked while the tab opens

While a tab finds out whether a pull request has an overview, picking Overview drew the overview's
skeleton, then "No overview yet". With `picked`, `Body` passes no skeleton, so the tab's own wait goes
on over "Fetching overview…":

:::code apps/desktop/src/features/overview/window/Overview.tsx#L158-L172
:::

`picked` is true only until the overview has been
[seen](code:apps/desktop/src/features/overview/window/Overview.tsx#L247). The stack's overview keeps
its skeleton, and so does a tab that opened on another view.

### Narrow places

Under 45rem, `queue-columns` gives the state and the two times less, through a
[container query](<term:container query>). The [table](code:packages/desktop/ui/src/QueueTable.tsx#L605)
and its [skeleton](code:packages/desktop/ui/src/QueueTable.tsx#L542) are each the container, so nothing
moves as the rows replace the skeleton. The columns, in pixels:

| Column       | Wide     | Under 45rem |
| ------------ | -------- | ----------- |
| Place        | 44       | 44          |
| Pull request | the rest | the rest    |
| State        | 150      | 112         |
| In queue     | 96       | 64          |
| Merges       | 96       | 88          |
| End          | 96       | 96          |

- **The queue's author** takes [`min-w-cut`](code:packages/desktop/ui/src/styles.css#L1211-L1215): up to
  48 px of its name stays.
- **Pictures** in the queue and the stack tree are `xs`, 16 px, where they were 20. Both sizes
  [load the same image](code:apps/desktop/src/window/images.ts#L32-L36). The
  [held row](code:packages/desktop/ui/src/styles.css#L1566-L1568) of the stack's skeleton is 16 px too.
- **The stack's head** gives up "· 2 closed" whole, after the stack's kind.
  [`countText()`](code:packages/desktop/ui/src/StackTree.tsx#L207-L226) returns it as a second part, and
  [`HEAD_STEPS`](code:packages/desktop/ui/src/StackTree.tsx#L228-L233) has a last step, `closed`. It's
  marked `data-heard`, so a screen reader still hears it.
- **"Checking stack…"** has the head's inset, past
  [the rows' own](code:packages/desktop/ui/src/StackTree.tsx#L719-L722).

## Where to look

- **A held key in every menu.** `dropRepeat()` calls `preventDefault()` and relies on
  [Base UI](<term:Base UI>) to act on that. In version 1.9.0, its `useButton` runs the row's
  `onKeyDown` first and sends no click once `defaultPrevented` is set, for both `⏎` and Space. A
  version of Base UI that orders these otherwise would bring the held key back.
  [`ContextMenu`'s test](code:packages/desktop/ui/src/ContextMenu.test.tsx#L352-L370) and
  [the account switcher's](code:apps/desktop/src/features/tab/window/Account.test.tsx#L238-L249) would
  fail then.
- **The merge with #401.** `main` had wrapped the refusal's `Problem` in a `div` with
  `className="contents"` and `onClickCapture={notePress}`. The last commit, a merge, keeps that wrapper
  with the new [`layout` and `tone`](code:apps/desktop/src/features/tab/window/Account.tsx#L182-L202)
  inside it. Only `Account.tsx` and `Account.test.tsx` had conflicts, and the test file keeps
  [both sides' tests](code:apps/desktop/src/features/tab/window/Account.test.tsx#L354-L401).
- **The hold ends whole.** `end()` gives the stack its room at the top of the panel, so the files
  beside it move down. The author's agent says it rejected scrolling only as far as the row, since that
  leaves the section's head cut off.
- **The frame between.** In the walkthrough above, the hold starts as the stack is drawn and ends as
  `drawn` changes, after an animation frame.
  [The test](code:apps/desktop/src/features/stacks/window/Stack.test.tsx#L432-L441) runs in jsdom,
  which paints nothing. No test covers what shows between the two.
- **Two scrollers.** `inSight()` judges a row by the left panel alone, while the tree may scroll
  inside it. [`useKeptInView()`](code:packages/desktop/ui/src/StackTree.tsx#L526-L588) brings the row
  into the tree's view. Its effects are in a child, so React runs them before `Stack`'s.
- **`opened` is written while rendering.** [`Row`](code:packages/desktop/ui/src/ContextMenu.tsx#L315-L319)
  sets a ref during render, when `shown` changes.
- **The step at 45rem.** 45rem is 720 px of the table's own width. By the columns above, with 12 px
  between them and at each end, the pull request has 154 px in a table 720 px wide and 184 px in one
  672 px wide. So from 720 to 749 px it's narrower than at 672 px.
- **"Merges" is narrower.** The previous overview, of `6f4a8c88`, says the author's agent measured
  "about 1 h 20 min" at 103 px. The column was 96 px before, and is 88 px in a narrow table.
- **Known and left.** The description says "rozed-bot" beside "Merged 51 min ago", in a panel 300 px
  wide, is still 0.13 px short and ends in "…".

## How it was checked

- **The pull request's checks on this commit.** 17 passed, and one, a second `overview` job, was skipped.
- **The author's agent says** that before its first push it ran lint, typecheck, unit tests and build of
  every affected project, and the format, sync, boundary, generated-file and symlink checks, and that they
  passed.
- **It also says** Playwright's `account`, `stacked`, `stacks`, `menus` and `queue` specs passed, and the
  reading spec's tests of a pull request opening. The first run of `account` failed on its own typing
  of two letters in a row, and the step now uses `Home`.
- **After it merged `main`,** it says it ran lint and typecheck of the app and the kit, the unit tests of
  the tab's window, the account switch and the accounts feature, the `account` spec, and the format, sync,
  boundary, generated-file and symlink checks, and that they passed.
- **It says** it looked at shots before and after, light and dark, in windows 720 and 1,200 px wide and
  with the panel at 220 and 300 px, before `main` was merged.
- **The previous overview, of `6f4a8c88`, reports** a measurement of the queue in a window 720 px wide,
  by a spec that isn't in the pull request. The pull request's column went from 106 to 184 px, and at
  1,200 px the columns were the same before and after.
- **This overview's writer** ran none of it, and read the code of Base UI 1.9.0's `useButton` for the claim
  above.

## Glossary

- **Base UI**: the React library Lo's menus, dialogs and popovers are built on. Lo has version 1.9.0.
- **container query**: CSS that applies by the width of an element around it, its container, rather
  than the window's. `@container` marks one.
