---
format: 1
pr: 400
stack: 395
commit: 38e81431112dadbcb0480d88537c27f4d5aa1133
---

## tl;dr

People with push access can now add terms to a repo's [glossary](term:glossary) from Lo: one only
the overview defines, text selected in its prose, or a new name in the Glossary tab. Until now
nothing in Lo added one. On an open pull request a new term is a [waiting term](<term:waiting term>)
by default, which joins the glossary as the pull request merges, or it joins now. A waiting term is
edited, deleted or made to join now from its row in the overview.

## How it works

### What each command opens

One dialog adds a term and edits one. Its title is "Add to glossary" or "Edit term", by where the
term is as it opens (`held` in [`EditOpen`](code:apps/desktop/src/features/overview/window/edit.ts#L136-L183)).

| Command           | Key   | On                                                                             | Opens                                     |
| ----------------- | ----- | ------------------------------------------------------------------------------ | ----------------------------------------- |
| Add to glossary…  | `i`   | A term only the overview defines: its card, its menu, its row expanded          | Add, with the overview's definition       |
| Define…           | `D`   | Text selected in an overview's prose, and the selection's right-click menu      | Add, with the words, or Edit if it's a term |
| New term…         | `I`   | The Glossary tab: its head, its status bar, its empty states                    | Add, with no name yet                     |
| Edit term…        | `i`   | A waiting term                                                                  | Edit, with when it joins                  |
| Delete term…      | `d d` | A waiting term's row in the overview                                            | Delete                                    |

A new term, or a waiting one, has "Joins the glossary" under its fields while the pull request is
open: `When #80 merges` or `Now`. In the Glossary tab, and on a merged or closed pull request, it's
always now. A word that the overview also has in lower case
[is named in lower case](code:apps/desktop/src/features/overview/window/define.ts#L164-L170).

:::figure figures/joining.svg
How a term gets into the glossary, and how one that waits leaves. The blue steps are a person's, new
in Lo. The grey ones are the overview workflow's, which has done them since #391.

- [new](code:apps/desktop/src/features/overview/window/edit.ts#L482-L497)
- [waiting](<term:waiting term>)
- [held](term:glossary)
:::

### What a write does

`editTerm` and `deleteTerm` gained `waits`: the pull request a term waits for, and for an edit,
whether it joins at `merge` or `now`. It's null for the glossary's own terms, which are edited as
before. The author's agent says it rejected separate calls for adding, which would repeat the same
checks and the same settling of a lost answer.

:::walkthrough Adding a term from an overview
:::step apps/desktop/src/features/overview/window/edit.ts#L1001-L1020
The window names the edit. A new term that joins now has no `waits`: it's added as it would be from
the Glossary tab. A waiting term that joins now keeps its pull request in `waits`.
:::
:::step apps/desktop/src/features/overview/main/index.ts#L87-L115
Main refuses a `waits` for any pull request but the one the tab shows, and any at all from a Glossary
tab.
:::
:::step apps/desktop/src/features/overview/main/edits.ts#L232-L245
In the account's turn of writes, main asks for push access, then for a term that waits, whether
[its pull request is open](code:packages/core/github/src/terms.ts#L65-L93). A draft counts as open.
Both are asked again at each try, before the store is read.
:::
:::step apps/desktop/src/features/overview/background/index.ts#L186-L202
The background process makes the change in `terms.json`: among the glossary's own terms, or among
those that wait.
:::
:::step packages/core/artifact/src/edits.ts#L365-L407
`editWaiting()` adds or replaces the waiting term. It isn't written over one that changed, or that
someone added meanwhile: that one comes back as theirs. An edit of the other forms alone leaves the
definition as whoever's it was.
:::
:::step packages/core/artifact/src/edits.ts#L414-L437
`joinNow()` takes the term from those that wait and adds it to the glossary, in one commit. One that
waits no longer, as its pull request merged, is edited in the glossary.
:::
:::step apps/desktop/src/features/overview/main/edits.ts#L278-L315
The commit goes on the one that was read, or on none for a repo's first term, and the ref moves from
that commit only. With none, the move makes `refs/lo/terms` only while there's none.
:::
:::step apps/desktop/src/features/overview/window/edit.ts#L1107-L1121
A term changed or added by someone else turns the dialog into an edit of theirs, with "Save mine".
The draft stays under the name the dialog opened on, until GitHub has it.
:::
:::

A repo with no `refs/lo/terms` can now take a term, so Lo
[asks for push access there too](code:apps/desktop/src/features/overview/main/terms.ts#L506-L516).
Three recorded fixtures gained GitHub's answer to that query.

### Text selected, as a target

Text selected in an overview is a [target](term:target) of its own kind,
[`SelectionTarget`](code:packages/desktop/ui/src/commands/targets.ts#L146-L160), over the block or
term a key there acts on. `terms.define` takes the selection. Every other command takes what it's
over, through [`fit()`](code:packages/desktop/ui/src/commands/targets.ts#L258-L269) and
[`isOn()`](code:packages/desktop/ui/src/commands/targets.ts#L278-L286).

[`selectedIn()`](code:apps/desktop/src/features/overview/window/define.ts#L70-L93) reads the words
where they're within one paragraph, and otherwise says why no term can be made of them. The author's
agent says it rejected a selection read by the command as it runs, with no target, since a key and
the menu have to act on the same text.

### What a refused Save shows

Pressing Save or Add while it's dimmed now calls the new
[`onRefused`](code:packages/desktop/ui/src/Dialog.tsx#L384-L393) of `Dialog`. The term's dialog uses
it to [mark the fields in the way and focus the first](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L473-L480).
Edit term does this now too.

## Where to look

- **A pull request that merges mid-write.** [`#attempt()`](code:apps/desktop/src/features/overview/main/edits.ts#L237-L243)
  asks whether the pull request is open, then reads, builds and moves the ref. One that merges in
  between leaves its term waiting after the [overview workflow](<term:overview workflow>) has run. The
  overview's top line then says the term hasn't joined, until the workflow runs again for that pull
  request. The description says so too.
- **The dialog is stricter than the store about a waiting term's other forms.**
  [`editNotes()`](code:apps/desktop/src/features/overview/window/edit.ts#L889-L905) looks a form up in
  the glossary first. [`waitingRefusal()`](code:packages/core/artifact/src/edits.ts#L487-L503) looks
  among the terms that wait first. So where a glossary term has taken a form of a waiting term since,
  the dialog dims Save on any edit of it at merge, until that form is removed. The store takes that
  edit, and [its test](code:packages/core/artifact/src/edits.test.ts#L861-L863) says so.
  `edit.test.ts` has no such case.
- **A definition that links to another of the overview's own terms.** Add to glossary… starts from the
  overview's definition. A link in it to a term that's neither in the glossary nor waiting
  [dims Add](code:apps/desktop/src/features/overview/window/edit.ts#L895-L901) with "No term
  matches". The reader adds the linked term first, or removes the link.
- **Names that wait elsewhere aren't checked.** A term that waits is checked against the glossary and
  the others that wait for the same pull request. The store checks one that joins now against the
  glossary alone, and
  [the dialog](code:apps/desktop/src/features/overview/window/edit.ts#L862-L870) also refuses a name
  that waits for its pull request. A clash with a term that waits for another pull request becomes a [suggestion](term:suggestion) as that one merges. The
  author's agent says this is meant.
- **"Now" isn't held to the pull request's state.** Only `join: 'merge'` and a delete ask whether it's
  open ([`waitingFor()`](code:apps/desktop/src/features/overview/main/edits.ts#L506-L522)). A waiting
  term can join now after its pull request merged or closed, and
  [a test](code:apps/desktop/src/features/overview/main/edits.test.ts#L822-L843) covers the merged case.
- **Every command's target can now be a selection.** Text selected in an overview goes through `fit()`
  and `isOn()` for each key. [A test](code:packages/desktop/ui/src/commands/targets.test.ts#L136) covers
  a selection over a term. A comment in
  [`onSelected()`](code:apps/desktop/src/features/overview/window/define.ts#L95-L113) says a right-click
  on macOS selects the word it's on, so there, a right-click on any plain word of the prose opens
  "Selection actions", with Define… first and the block's commands under it.
- **Focus as rows come and go.** The Glossary section now draws
  [one list](code:packages/desktop/ui/src/overview/Glossary.tsx#L147-L148) of the marked terms and the
  rest, so a row keeps its element as its term starts to wait.
  [`Listed`](code:packages/desktop/ui/src/overview/Glossary.tsx#L175-L194) hands focus on as a row goes
  for good, and the delete dialog's new `landing` does where the dialog had the focus.

## How it was checked

- **The pull request's checks on this commit:** `app (2)` to `app (4)`, `cask-style`, `changes`,
  `commitlint`, `format`, `license/cla`, `oldest-git`, one `overview` job, `pr-title`, `shellcheck`,
  `swift` and `symlinks` passed, and a second `overview` job was skipped. `check` and `app (1)` hadn't
  finished when this was written.
- **The author's agent's run of every affected project:** `pnpm nx affected -t lint typecheck test
  build` against #395 first failed, only in the lint of `artifact`, `ui` and `desktop`. Once the lint was fixed and #395 merged in, it passed, for 15 projects. The last commit
  came after that run. It changes assertions in `reading.spec.ts` and a comment in `edits.ts`.
- **The other checks,** `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and
  `check:symlinks`, passed before the first commit.
- **`reading.spec.ts` on macOS:** the last whole run, before the last commit, had 25 tests pass and 2
  fail. One failure was an assertion of the old text "Not in the glossary", which the last commit
  updates. The other, a focus assertion in the test that ignores a term, passed when run again
  unchanged, and the last commit makes it wait for the menu. Both tests then passed. The new test for
  adding terms passed in that run. The whole file wasn't run again after. The description says it
  passed.
- **`ui`'s `terms.spec.ts` and `overview.spec.ts`:** 9 passed, after the last edits.
- **A throwaway spec** of 14 tests, which drove the dialogs over recorded fixtures in both themes,
  passed at this commit. It isn't in the pull request. The author's agent says no write was tried
  against GitHub itself. Whether a pull request is open is read from a recorded answer in the tests,
  `terms_pulls_e2e`.

## Glossary

- **glossary**: the repo's definitions of its terms, which read the same in every overview. They're
  kept in `terms.json` at `refs/lo/terms`.
- **overview workflow**: `.github/workflows/lo-overview.yml`, which runs as a pull request closes. It
  adds the terms that waited for one that merged to the glossary, and drops those of one that closed
  without merging.
- **suggestion**: another definition of a term of the glossary, made as a pull request merges, from
  its overview or from a waiting term. Someone accepts or dismisses it in Lo.
- **target**: what a key or a menu acts on, such as a term, a block or the text selected. A command
  says which kinds it takes.
- **waiting term**: a term someone added from a pull request. It joins the glossary as the pull
  request merges, and until then only that pull request's readers see it.
