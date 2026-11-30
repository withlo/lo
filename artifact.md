---
format: 1
pr: 404
commit: 7667a0fa8982a73e0e10033ed14573a465a8889a
---

## tl;dr

On a merged pull request, the line at the overview's top could count terms as not joined that the
page never showed. Those terms are now rows of the Glossary section and underlined in the text,
tagged "Not joined yet", and `i` opens "Add to glossary…", which adds one to the
[glossary](term:glossary) now. The other changes are in the dialog that adds and edits a term, the
note on an unreadable glossary, a tag's icon gap, and the merge queue's columns.

## How it works

### Terms that didn't join

Someone can add a term from a pull request, to join the [glossary](term:glossary) as it merges. Until
then `terms.json` keeps it as a [waiting term](<term:waiting term>). If the workflow didn't move it
as the pull request merged, the entry is still there, and the overview now shows it. Closed pull
requests still show none.

[`waitingFor()`](code:apps/desktop/src/features/overview/window/definitions.ts#L177-L185) now answers
for a merged pull request too. What shows depends on the pull request's state, and on whether the
glossary has the term by then:

| Pull request  | Glossary lacks the term                             | Glossary has another definition                        | Glossary has the same definition |
| ------------- | --------------------------------------------------- | ------------------------------------------------------ | -------------------------------- |
| Open or draft | "Joins at merge", as before                         | "Suggestion", as before                                | The glossary's                   |
| Merged        | "Not joined yet", counted, with "Add to glossary…"  | "Not joined yet", counted, the glossary's under it     | The glossary's, not counted      |
| Closed        | No waiting term                                     | The glossary's                                         | The glossary's                   |

The new kind of shown term is `late`. The line at the overview's top counts `waits.length` of the
list that's shown, so the two agree.

:::walkthrough One term that didn't join, from the store to the write
:::step apps/desktop/src/features/overview/window/definitions.ts#L156-L185
On a merged pull request, `waitingFor()` keeps the waiting terms that `notJoined()` finds the
glossary lacks, or holds with another definition. Definitions are compared with
[`sameDefinition()`](code:apps/desktop/src/features/overview/window/definitions.ts#L426-L432), which
ignores runs of spaces.
:::
:::step apps/desktop/src/features/overview/window/hooks.ts#L68-L83
`useShownStanding()` passes that list through
[`useLate()`](code:apps/desktop/src/features/overview/window/late.ts#L23-L46). On an overview already
seen, new rows wait for the reader's next key, click or scroll, so nothing moves by itself. Before
it's seen, they show at once.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L236-L247
`definitionsOf()` gives each one the kind `late`, with the waiting definition showing.
[`withWaitingShown()`](code:apps/desktop/src/features/overview/window/waiting.ts#L70-L76) puts the
list on the standing, so the rows, the underlines and the line at the top all use the same one.
:::
:::step apps/desktop/src/features/overview/window/edit.ts#L1126-L1135
`i` opens Add to glossary, as `held: 'late'`. It sends `waits: { pull, join: 'now' }`, with the
waiting entry as `base` and the tab's account. The dialog has no choice of when, and Add works with
nothing changed.
:::
:::step packages/core/artifact/src/edits.ts#L420-L443
The existing `joinNow()` takes the entry out of `waiting` and adds it to the glossary. An unchanged
definition keeps who wrote it and when. Nothing in main changed.
:::
:::

Where the glossary has another definition by then, `i` on the row edits the glossary's, since
[`heldIn()`](code:apps/desktop/src/features/overview/window/edit.ts#L487-L495) looks there first. The
row shows the glossary's definition under the late one.

### The dialog

Saving with a field empty marked it with a red border, which the description says the focus ring
covered. Once Save has been tried, each empty field now says "Enter a term" or "Enter a definition" under it, until it
holds something. The [notes](code:apps/desktop/src/features/overview/window/edit.ts#L1024-L1056) and
the reason Save is dimmed come from one list, `lackedIn()`.

A definition past its length says
["Too long to preview"](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L383-L386) in
place of "Nothing to preview". A form with an invisible character is named, as in "“accounts” has an
invisible character".

### The other fixes

- **One note on an unreadable glossary.** An open pull request drew two warnings for one cause. The
  [`Reason`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L563-L575) of the one left
  now ends "Terms that join at merge aren’t shown."
- **A tag's icon** is 4 px from its words, up from 2, in
  [`Tag`](code:packages/desktop/ui/src/Tag.tsx#L4-L5).
- **The merge queue's columns** narrow under a 48rem table, up from 45rem, in
  [`queue-columns`](code:packages/desktop/ui/src/styles.css#L1022-L1035). In the author's
  agent's measurements, the pull request's column had 154 px in a 720 px table. It now has 232 px
  there, and 202 px at the new step.

## Where to look

- **When held rows appear.**
  [`useLate()`](code:apps/desktop/src/features/overview/window/late.ts#L23-L46) reads from the DOM
  whether the overview is seen, sets its own state while rendering, and calls `flushSync` from a
  capture listener. It listens for `KEY_EVENT`, `click`, `wheel` and `touchmove`. A scrollbar drag
  isn't among them.
- **A reader who only reads.** The author's agent leaves this open: someone who opens a merged pull
  request and presses nothing sees neither the rows nor the count, if the definitions arrive after
  the overview is seen.
- **The held list and the commands.**
  [`standingNow()`](code:apps/desktop/src/features/overview/window/standing.ts#L17-L25) never holds
  rows back, so a command sees a term the view doesn't show yet. A key draws the rows first, since
  `KEY_EVENT` reaches the listener before the command runs.
- **The `late` cache.**
  [`notJoined()`](code:apps/desktop/src/features/overview/window/definitions.ts#L156-L170) caches by
  the waiting list alone, though its answer also depends on the glossary. That holds while each read
  of `terms.json` makes new lists, as
  [`readNow()`](code:apps/desktop/src/features/overview/window/terms.ts#L308-L321) does.
- **No delete on a late term.**
  [`waitsIn()`](code:apps/desktop/src/features/overview/window/edit.ts#L522-L525) leaves it out,
  since main refuses a delete once the
  [pull request isn't open](code:apps/desktop/src/features/overview/main/edits.ts#L239-L245). One
  nobody wants stays listed until someone adds it, or the glossary gets the same definition.
- **Adding skips the open check.**
  [`waitingFor()` in main](code:apps/desktop/src/features/overview/main/edits.ts#L508-L524) asks
  GitHub for the pull request's state only when a term is to wait. A `now` write goes ahead whatever
  became of the pull request, so it rests on `base`, which `joinNow()` checks.
- **A stack's overview** takes the merged state only to count these terms for the pull request on
  screen, in
  [`DefinitionsLine`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L468-L479). Its
  other counts are zero, as a stack's overview suggests nothing and counts nothing joined.
- **The shared tag gap** changes every tag with an icon, such as the revision picker's "Overview" and
  "Last opened".

## How it was checked

- **The pull request's checks on this commit:** `format`, `commitlint`, `pr-title`, `symlinks`,
  `shellcheck`, `swift`, `oldest-git`, `cask-style`, `changes`, `license/cla` and one of the two
  `overview` checks passed. The other `overview` check was skipped. `app (1)`, `app (2)` and
  `app (4)` passed too. `check` and `app (3)` hadn't finished when this was written.
- **The author's agent ran**, on this commit, `pnpm nx affected -t lint typecheck test build
  --base=origin/main`, which exited 0, with `pnpm nx sync:check`, `pnpm format:check`,
  `pnpm check:boundaries`, `pnpm check:generated` and `pnpm check:symlinks`, which all passed.
- **Playwright, by the author's agent:** two cases of
  [reading.spec.ts](code:apps/desktop/e2e/reading.spec.ts) passed on this commit, with one worker.
  Before the merge of `main`, it ran eight of its glossary and definitions cases with two workers.
  Seven passed. "ignores a term from its menu" failed at a `toBeFocused` check, then passed alone.
- **Screenshots and measurements, by the author's agent**, from throwaway scripts that aren't in the
  pull request. One printed that nothing moved as terms came to a seen overview, and that the rows
  came after a scroll. Six of the 18 cases in the last run of those scripts failed, and the
  transcript doesn't say why. In an earlier run, the five that failed had a request the recording
  couldn't answer. The queue's columns were measured at windows from 720 to 840 px wide.
- **New and changed unit tests** cover which terms are `late`, the row's tag, note and byline, adding
  one, held rows in [late.test.tsx](code:apps/desktop/src/features/overview/window/late.test.tsx), the
  notes on empty fields, "Too long to preview", and the queue's step.
- **Not run:** the author's agent says the write of a late term wasn't run against GitHub. The
  description says it uses the write that already joined one now.

## Glossary

- **glossary**: the repository's definitions of its terms, which Lo reads from `terms.json` at
  `refs/lo/terms`. An overview shows them for each term they hold.
- **waiting term**: a term someone added from a pull request, kept in `terms.json` under that pull
  request's number until the merge moves it into the glossary.
