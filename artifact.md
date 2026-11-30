---
format: 1
pr: 397
stack: 399
commit: b0e3d0b96a5243a700f8da5b1b35bbf14893b5be
---

## tl;dr

A repo's account can now be changed. Until now it was fixed once one was chosen. The header's "as
rozed-bot" is a button that opens a menu of the signed-in accounts, also by `g a`, File › Choose
account… and the palette, and choosing one switches every open tab of the repo. What is the old
account's alone goes as the name changes, its drafts stay with it, and what sends is dimmed until the
tab is read as the new account.

## How it works

The switch is [main](term:main)'s, in
[`Switcher.switch()`](code:apps/desktop/src/features/tab/main/switch.ts#L113-L154) from the layer
below. This layer asks for it, and follows it in each [view](term:view) of the repo:

:::walkthrough One switch, from the menu to the toast
:::step apps/desktop/src/features/tab/window/accounts.ts#L94-L110
A press of the button, or `g a`, asks main which accounts the tab may act as. The menu opens once main
answers, with the rows as they are then.
:::
:::step apps/desktop/src/features/tab/window/accountWords.ts#L101-L130
The menu keeps the rows it opened with, and only what each says changes. An account that can't be
used is dimmed with why, and what fixes it is the row under it.
:::
:::step apps/desktop/src/features/tab/window/accounts.ts#L255-L286
`switchTo()` keeps one switch per repo in `switchesStore`, which turns the ring in the button of every
tab of the repo. Main answers that the switch was made, or why it wasn't.
:::
:::step apps/desktop/src/features/tab/window/switched.ts#L51-L69
Main pushes each view again with its new account. `switching()` counts what stays, has each feature
let go of what was the old account's (`leave`), takes the view, then tells each feature it's in
(`came`). It's all synchronous, so it lands in one frame.
:::
:::step apps/desktop/src/features/comments/window/index.ts#L433-L450
The comments feature's part. It closes the boxes with their text saved, drops what the cards say of
changes the old account asked for, and closes an open question to delete a comment.
:::
:::step apps/desktop/src/features/tab/window/banners.ts#L296-L309
Until GitHub answers as the new account, main marks the view as `reading`. For every send from a
pull request's view, `sendsOff()` turns that into why it's off: "Reading as elle-kzn…". The merge
queue's tab has [its own](code:apps/desktop/src/features/queue/window/acting.ts#L394-L400).
:::
:::step apps/desktop/src/features/tab/window/accounts.ts#L207-L227
Main's answer can come before the views it pushes, so `switchTo()` waits for them, a second at most.
Then the toast says what stayed, with "Switch back".
:::
:::

### What each feature lets go of

Each feature registers `onSwitch`, or for a merge queue's tab, `onTabSwitch`, through the tab
feature's [`shared.ts`](code:apps/desktop/src/features/tab/window/shared.ts#L615-L621):

| Feature | As the repo is switched | Counted in the toast |
| --- | --- | --- |
| comments | [Boxes close](code:apps/desktop/src/features/comments/window/boxes.ts#L3143-L3168), their text kept as drafts. [Changes asked for](code:apps/desktop/src/features/comments/window/acts.ts#L196-L209) and the [delete question](code:apps/desktop/src/features/comments/window/acts.ts#L1042-L1045) go. | [Drafts](code:apps/desktop/src/features/comments/window/boxes.ts#L3136-L3141) and a pending review |
| review | [The dialog closes](code:apps/desktop/src/features/review/window/actions.ts#L267-L275), its summary kept. | The summary, as [main keeps it](code:apps/desktop/src/features/review/main/submitter.ts#L423-L431), also one not opened since Lo started |
| merge | [The merge dialog](code:apps/desktop/src/features/merge/window/merging.ts#L583-L596) and [the ship dialog](code:apps/desktop/src/features/merge/window/shipping.ts#L276-L287) close, and a plan not confirmed is forgotten. | Nothing |
| stacks | [A plan to convert](code:apps/desktop/src/features/stacks/window/actions.ts#L67-L77) is forgotten. A conversion that ran stays, to say how far it went. | Nothing |
| overview | [Edit term](code:apps/desktop/src/features/overview/window/edit.ts#L500-L503) and [Unlock term](code:apps/desktop/src/features/overview/window/changes.ts#L271-L274) close in a pull request's views, the edit kept as a draft. | [Terms changed and not saved](code:apps/desktop/src/features/overview/window/edit.ts#L156-L170), once for the repo |
| revisions | [Viewed marks GitHub didn't take](code:apps/desktop/src/features/revisions/window/viewed.ts#L113-L121) go. | Nothing |
| queue | [The dialog and the problems under rows](code:apps/desktop/src/features/queue/window/acting.ts#L909-L918) go. | Nothing |

### What comes late

What main pushes isn't in order with its replies, so one account's drafts or changes can come while
the view acts as the other:

- **The list of changes names its account.** Main now puts `login`
  [on it](code:apps/desktop/src/features/comments/main/writer.ts#L659-L667). Without it, an empty list
  for the new account would say that a delete of the old one's, its answer lost, had gone.
- **Another account's list waits.** [`takeDrafts()`](code:apps/desktop/src/features/comments/window/boxes.ts#L1306-L1315)
  and [`takeActs()`](code:apps/desktop/src/features/comments/window/acts.ts#L292-L298) keep it in
  `early`, and take it as the view comes to act as that account.
- **An answer to the old account's change touches no card.** A failure is
  [said in a toast](code:apps/desktop/src/features/comments/window/acts.ts#L773-L780), with no "Try
  again".

### The button and its menu

- **The button** is [`AccountButton`](code:packages/desktop/ui/src/AccountButton.tsx#L45-L104). The
  header's first row [gives up](code:packages/desktop/ui/src/PRHeader.tsx#L175-L183) its "as" after the
  merge status's detail, and last its name, which leaves the account's picture.
- **The menu** is [`ContextMenu`](code:packages/desktop/ui/src/ContextMenu.tsx#L283-L355), which gains a
  caption, radio rows (`chosen`), pictures, and a second line held for a reason that may come (`room`).
- **Why a switch was refused** shows in
  [a popover under the button](code:apps/desktop/src/features/tab/window/Account.tsx#L135-L193). Where
  no such button is on screen, [`sayRefused()`](code:apps/desktop/src/features/tab/window/accounts.ts#L229-L248)
  says it in a toast.
- **A pull request the account can't see** offers "Choose account…" in place of adding one, when
  [another account may see it](code:apps/desktop/src/features/tab/window/Notes.tsx#L188-L209).

## Where to look

- **What the reader typed.** [`leaveBoxes()`](code:apps/desktop/src/features/comments/window/boxes.ts#L3149-L3168)
  saves each box's text not saved yet, as
  [the account the box was written as](code:apps/desktop/src/features/comments/window/boxes.ts#L638-L644),
  then clears the view's boxes. A save main refuses is only logged, so what was typed since the last
  save goes with its box.
- **A feature that fails to let go.** [`safely()`](code:apps/desktop/src/features/tab/window/switched.ts#L71-L79)
  logs a feature's error and goes on with the switch, so what that feature kept of the old account's
  stays on screen. No check makes a new feature register `onSwitch`.
- **The one-second wait.** [`heardOf()`](code:apps/desktop/src/features/tab/window/accounts.ts#L204-L227)
  gives up after `HEARD_WITHIN`. A view pushed later isn't counted, and when none came in time there's
  no toast, so no "Switch back". The
  [test](code:apps/desktop/src/features/tab/window/accounts.test.ts#L145-L151) checks only that the
  wait ends.
- **A menu that doesn't open.** When `accountsFor` fails and main never answered for that tab,
  [`openAccounts()`](code:apps/desktop/src/features/tab/window/accounts.ts#L99-L107) logs it and
  returns, so the press shows nothing. No test has it fail.
- **A row that goes out of date.** An account that stops being usable while the menu is open stays
  [one to choose](code:apps/desktop/src/features/tab/window/accountWords.ts#L96-L100) when its row
  opened with one line. Main then refuses it, and the popover says why.
- **The same row, remembered two ways.** In a tab that asks which account it opens with,
  [choosing one it offers](code:apps/desktop/src/features/tab/window/Account.tsx#L120-L126) runs
  `choose`, which main remembers for the repo's owner. Any other account runs `switchTo()`, which main
  remembers for the repo.
- **`Esc` while the popover shows.** The popover takes no focus, so it
  [takes `Esc` ahead of the view](code:apps/desktop/src/features/tab/window/Account.tsx#L148-L157),
  except in a menu, a dialog, the palette or a comment box.
- **Every menu's rows.** `ContextMenu`'s rows are now a `Row` of their own, and a section with a
  `chosen` row is a radio group. Every menu Lo's window draws goes through it.
- **The glossary's tab.** A term's dialog open there isn't closed on a switch, since in this layer only
  the queue [hears `onTabSwitch`](code:apps/desktop/src/features/queue/window/index.ts#L89). Main
  refuses [a delete it sends](code:apps/desktop/src/features/overview/main/index.ts#L414-L421) as the
  old account. The description of #398, the layer above, says that layer closes it.

## How it was checked

- **CI:** every check that ran on this commit passes. The four `app` jobs run the Playwright specs on
  Linux, the new [`account.spec.ts`](code:apps/desktop/e2e/account.spec.ts) among them.
- **This commit, by the author's agent:** it ran `pnpm nx affected -t lint typecheck test build`,
  `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks`. All
  passed.
- **An earlier commit of this branch, by the author's agent:** it ran the app's specs on macOS. 272
  passed, 6 were skipped and 2 failed, in [`keys.spec.ts`](code:apps/desktop/e2e/keys.spec.ts#L34) and
  [`tabs.spec.ts`](code:apps/desktop/e2e/tabs.spec.ts#L443), each over a `⌘R` item in the macOS menu.
  The agent says both come from the `main` branch. They weren't run there for this overview.
- **The layer above, by the author's agent:** on #398's branch, whose copy of `account.spec.ts` holds
  more, it ran that spec on macOS with the specs for stacks, the queue and approve and ship. All 24
  tests passed.
- **The description** says the new spec passed on macOS, with the specs that comment, review, merge,
  queue, mark viewed, edit terms, convert a stack and open pull requests.
- **New unit tests** cover the order of a switch
  ([`switched.test.ts`](code:apps/desktop/src/features/tab/window/switched.test.ts)), what it leaves
  and how that's said ([`accounts.test.ts`](code:apps/desktop/src/features/tab/window/accounts.test.ts)),
  the menu's words ([`accountWords.test.ts`](code:apps/desktop/src/features/tab/window/accountWords.test.ts)),
  and each feature's part, in its own tests.

## Glossary

- **main**: Lo's main process, in Electron's sense. It holds the accounts' tokens and talks to GitHub,
  and the window asks it for what it needs.
- **view**: a pull request, a layer of its stack, or a run of layers, as a tab shows it, each with an
  id of its own.
