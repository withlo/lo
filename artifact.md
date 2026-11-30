---
format: 1
pr: 401
commit: a3d0cee9e21b04ae4d73516e41bfb9f0500e4453
---

## tl;dr

If [main](term:main) refuses to save a comment box that a switch of account closes, its text now comes
back when the repo is switched back. Before, what was typed since the last save was lost. If main
can't list a tab's accounts, the account button now says so, where it did nothing. If a switch can't
write the list of tabs, the repo's [remembered account](<term:remembered account>) is put back as it
was.

## How it works

### Text main refuses to save

A switch closes the repo's comment boxes, and each box saves its text as a [draft](term:draft) of the
account that wrote it. When main refused that save, the window only logged it. The window now keeps
the text in memory, in [`unsaved`](code:apps/desktop/src/features/comments/window/boxes.ts#L685-L686),
asks main again every 5 seconds, and puts the text back in its box when the account returns.

To know whether main has its text, a `Box` now counts its saves.
[`asksSave()`](code:apps/desktop/src/features/comments/window/boxes.ts#L558-L570) takes the answer of
the last one only, and keeps whether main refused it.
[`dropSave()`](code:apps/desktop/src/features/comments/window/boxes.ts#L581-L587), which a send or a
discard calls, clears that. So a comment GitHub took isn't saved again as a draft.

:::walkthrough A refused save, from the switch to the switch back
:::step apps/desktop/src/features/comments/window/boxes.ts#L3268-L3288
`leaveBoxes()` adds each box it closes to `switchedAway`, then calls `saveNow()`.
[`saveNow()`](code:apps/desktop/src/features/comments/window/boxes.ts#L545-L556) now runs for a
refused save too, so one refused before the switch is tried again here.
:::
:::step apps/desktop/src/features/comments/window/boxes.ts#L660-L674
Main refuses. If that was the box's last save, and nothing was dropped since, the text of a box in
`switchedAway` goes to `keepUnsaved()`.
:::
:::step apps/desktop/src/features/comments/window/boxes.ts#L694-L709
`keepUnsaved()` stores the text with the account that wrote it. It skips blank text, and a tab that
has closed.
:::
:::step apps/desktop/src/features/comments/window/boxes.ts#L735-L751
Every 5 seconds, and as the window goes, `saveUnsaved()` asks main again as that account.
[`Writer.#wrote`](code:apps/desktop/src/features/comments/main/writer.ts#L1455-L1465) already takes a
draft of any account the tab has acted as. What main saves is removed from `unsaved`.
:::
:::step apps/desktop/src/features/comments/window/boxes.ts#L715-L725
When the repo is switched back,
[`takeDrafts()`](code:apps/desktop/src/features/comments/window/boxes.ts#L1422-L1429) calls
`takeUnsaved()` before it reads main's drafts. Only text of the account the tab acts as comes back.
:::
:::step apps/desktop/src/features/comments/window/boxes.ts#L3114-L3133
`putBack()` makes the box again, or adds the text after what's in the box already there. It then
saves it in a moment, so main's older draft doesn't overwrite it. `undiscard()` used to hold this
code, and now calls it. A box put back after a switch takes no focus.
:::
:::

### The account menu

When main can't list a tab's accounts, `openAccounts()` opens the menu with those main last said, as
before. With none, it returned and showed nothing. It now calls `sayFailed()`, which is `sayRefused()`
renamed, with what "Try again" does passed in. The message comes from
[`unlistedWords()`](code:apps/desktop/src/features/tab/window/accountWords.ts#L204-L213): "Couldn’t
list your accounts", with main's words behind Details.

:::code apps/desktop/src/features/tab/window/accounts.ts#L99-L121
:::

`SwitchRefused.login` is `undefined` for this failure, and
[`Account`](code:apps/desktop/src/features/tab/window/Account.tsx#L74-L81) then runs `openAgain()` for
"Try again" where a refused switch runs `switchTo()`.
[`openAgain()`](code:apps/desktop/src/features/tab/window/accounts.ts#L147-L156) waits a microtask, so
the popover has given focus back before `openAccounts()` notes where focus is. The popover's content
now calls `notePress`, so a menu opened by the pointer isn't taken for one opened by a key.

### The remembered account

`Switcher.switch()` still remembers the account first and changes the tabs second. It now reads what
was remembered before. If `tabs.actAs()` throws, it writes that back and throws the same error.

:::code apps/desktop/src/features/tab/main/switch.ts#L154-L167
:::

Sends in the repo stay paused until the write back is done, since `resume()` runs in the outer
`finally`. No tab has changed by then:
[`commit()`](code:apps/desktop/src/features/tab/main/tabs.ts#L190-L195) writes every tab in one
transaction before it changes any.

"Before" can be nothing, when the repo follows its owner's account. So `rememberAccountForRepo()` and
`setRepoAccount()` now take `undefined`, which
[deletes the repo's row](code:apps/desktop/src/features/accounts/main/rows.ts#L100-L106) and leaves its
owner's.

:::fold Why the account is still remembered first
The author's agent says it rejected remembering last: if that write failed, the tabs would already act
as the new account, with nothing to undo it. It also rejected writing back the account the tabs act as
when none was remembered, since the repo would then stop following its owner's account.
:::

## Where to look

- **Kept text is in the window's memory only.**
  [`keepBoxesOf()`](code:apps/desktop/src/features/comments/window/boxes.ts#L3297-L3319) drops it when
  the tab closes. As the window goes,
  [`saveAll()`](code:apps/desktop/src/features/comments/window/boxes.ts#L3248-L3252) asks main once
  more, and text main refuses then is lost. The description says closing the tab loses it, as for any
  box main won't save.
- **The window shows nothing about a refused save.** The refusal is logged, and the retries log
  nothing. The toast after a switch counts the box as a draft that stays with its account, from
  [`draftsIn()`](code:apps/desktop/src/features/comments/window/boxes.ts#L3254-L3259). Main doesn't
  have that draft's latest text.
- **`Box.saving` changed for every box, switch or not.** It's now true after a refused save. So
  `takeDrafts()` [keeps such a box](code:apps/desktop/src/features/comments/window/boxes.ts#L1462) when
  main has no draft of it, and
  [`takeRow()`](code:apps/desktop/src/features/comments/window/boxes.ts#L1514-L1521) doesn't overwrite
  its text. No test covers either after a refusal.
- **A refusal that comes after the switch back can repeat text.** Where main has an older draft, its
  box holds that by then. [`keepUnsaved()`](code:apps/desktop/src/features/comments/window/boxes.ts#L703-L707)
  has `putBack()` add the kept text after it, so what both hold is there twice. No test covers this
  branch.
- **The write back can fail too.**
  [`#putBack()`](code:apps/desktop/src/features/tab/main/switch.ts#L184-L192) then logs it, and the new
  account stays remembered though no tab acts as it. The reader is told why the tabs couldn't be
  written.

## How it was checked

- Of the checks on this commit, `format`, `commitlint`, `pr-title`, `symlinks`, `overview`,
  `oldest-git`, `changes`, `swift`, `shellcheck`, `cask-style` and `license/cla` pass. `check`, which
  runs the tests, and the four `app` jobs had not finished when this was written.
- The author's agent ran `pnpm nx affected --base=origin/main -t lint typecheck test build` before it
  committed. All 44 tasks succeeded, 40 of them from the cache. An earlier run failed on lint, which
  it fixed.
- It ran `pnpm nx sync:check`, `pnpm format:check`, `pnpm check:boundaries`, `pnpm check:generated` and
  `pnpm check:symlinks`. They passed, `format:check` after one file was formatted.
- It built the app and ran `account.spec.ts`: 3 passed. A spec it didn't commit had main refuse
  `tab.accountsFor` and `comments.draft`. Its two tests of a refused save failed at first: beside the
  lines, a draft comes back as a mark, not an open box. They passed once the spec opened the box.
- It ran new tests with part of the fix removed. Tests failed without `switchedAway`, without
  `saveNow()` taking a refused save, and without `dropSave()` clearing one. The agent says each new
  test failed that way, and the rest of that output wasn't seen for this overview.
- The author's agent says it looked at the new popover in the dark theme only.

New tests cover
[refused saves](code:apps/desktop/src/features/comments/window/boxes.test.ts#L780-L910),
[the switch](code:apps/desktop/src/features/tab/main/switch.test.ts#L297-L333), the menu
([opening](code:apps/desktop/src/features/tab/window/accounts.test.ts#L406-L432),
[its button](code:apps/desktop/src/features/tab/window/Account.test.tsx#L316-L341) and
[its words](code:apps/desktop/src/features/tab/window/accountWords.test.ts#L234-L241)), and forgetting
a repo's account ([rows](code:apps/desktop/src/features/accounts/main/rows.test.ts#L60-L62),
[accounts](code:packages/core/github/src/accounts.test.ts#L1477-L1479)).

## Glossary

- **main**: Electron's main process, which holds Lo's database, with its drafts, tabs and accounts. The
  window asks it for each save.
- **draft**: the text of a comment that isn't on GitHub, which main keeps by account, pull request and
  place in it.
- **remembered account**: the account kept for a repo, which Lo opens it with while no tab of it is
  open. It wins over the one kept for the repo's owner.
