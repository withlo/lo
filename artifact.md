---
format: 1
pr: 400
stack: 395
commit: 5ba7a5cb82a502014e9c4e591594c4495d56390b
---

## tl;dr

People with push access can now add terms to a repo's [glossary](term:glossary) from Lo: one only
the overview defines, text selected in its prose, or a new name in the Glossary tab. Until now
nothing in Lo added one. On an open pull request a new term is a [waiting term](<term:waiting term>)
by default, which joins the glossary as the pull request merges, and which its row edits, deletes or
makes join now. Lo also refuses to put text in the glossary that shows nothing, because the dialog
starts from an overview's definition, which anyone who can open a pull request can write.

## How it works

### What each command opens

One dialog adds a term and edits one. Its title is "Add to glossary" or "Edit term", by where the
term is as it opens (`held` in [`EditOpen`](code:apps/desktop/src/features/overview/window/edit.ts#L136-L183)).

| Command          | Key   | On                                                                         | Opens                                       |
| ---------------- | ----- | -------------------------------------------------------------------------- | ------------------------------------------- |
| Add to glossary… | `i`   | A term only the overview defines: its card, its menu, its row expanded     | Add, with the overview's definition         |
| Define…          | `D`   | Text selected in an overview's prose, and the selection's right-click menu | Add, with the words, or Edit if it's a term |
| New term…        | `I`   | The Glossary tab: its head, its status bar, its empty states               | Add, with no name yet                       |
| Edit term…       | `i`   | A waiting term                                                             | Edit, with when it joins                    |
| Delete term…     | `d d` | A waiting term's row in the overview                                       | Delete                                      |

A new term, or a waiting one, has "Joins the glossary" under its fields while the pull request is
open: `When #80 merges` or `Now`. In the Glossary tab, and on a merged or closed pull request, it's
always now. A word that the overview also has in lower case
[is named in lower case](code:apps/desktop/src/features/overview/window/define.ts#L174-L180).

:::figure figures/joining.svg
How a term gets into the glossary, and how one that waits leaves. The blue steps are a person's, new
in Lo. The grey ones are the overview workflow's, which has done them since #391.

- [new](code:apps/desktop/src/features/overview/window/edit.ts#L529-L544)
- [waiting](<term:waiting term>)
- [held](term:glossary)
:::

### What a write does

`editTerm` and `deleteTerm` gained `waits`: the pull request a term waits for, and for an edit,
whether it joins at `merge` or `now`. It's null for the glossary's own terms, which are edited as
before. The author's agent says it rejected separate calls for adding, which would repeat the same
checks and the same settling of a lost answer.

:::walkthrough Adding a term from an overview
:::step apps/desktop/src/features/overview/window/edit.ts#L1074-L1093
The window names the edit. A new term that joins now has no `waits`: it's added as it would be from
the Glossary tab. A waiting term that joins now keeps its pull request in `waits`.
:::
:::step apps/desktop/src/features/overview/main/index.ts#L87-L115
Main refuses a `waits` for any pull request but the one the tab shows, and any at all from a Glossary
tab.
:::
:::step apps/desktop/src/features/overview/main/index.ts#L407-L412
The write goes as `as`, the account the dialog was drawn with, or not at all, as edits have since
#396. The same holds for a delete.
:::
:::step apps/desktop/src/features/overview/main/edits.ts#L234-L245
In the account's turn of writes, main asks for push access, then for a term that waits, whether
[its pull request is open](code:packages/core/github/src/terms.ts#L65-L93). A draft counts as open.
Both are asked again at each try, before the store is read.
:::
:::step apps/desktop/src/features/overview/background/index.ts#L191-L207
The background process makes the change in `terms.json`: among the glossary's own terms, or among
those that wait.
:::
:::step packages/core/artifact/src/edits.ts#L369-L413
`editWaiting()` adds or replaces the waiting term. It isn't written over one that changed, or that
someone added meanwhile: that one comes back as theirs. An edit of the other forms alone leaves the
definition as whoever's it was.
:::
:::step packages/core/artifact/src/edits.ts#L420-L443
`joinNow()` takes the term from those that wait and adds it to the glossary, in one commit. One that
waits no longer, as its pull request merged, is edited in the glossary.
:::
:::step apps/desktop/src/features/overview/main/edits.ts#L280-L319
The commit goes on the one that was read, or on none for a repo's first term, and the ref moves from
that commit only. With none, the move makes `refs/lo/terms` only while there's none.
:::
:::step apps/desktop/src/features/overview/window/edit.ts#L1180-L1194
A term changed or added by someone else turns the dialog into an edit of theirs, with "Save mine".
The draft stays under the account, the repo and the name the dialog opened on, until GitHub has it.
:::
:::

A repo with no `refs/lo/terms` can now take a term, so Lo
[asks for push access there too](code:apps/desktop/src/features/overview/main/terms.ts#L568-L583).
Four recorded fixtures gained GitHub's answer to that query. The one in
[`app_merge_stack`](code:testing/fixtures/github/app_merge_stack/136-POST-graphql-TermsAccess.json) is a
copy of `app_stack`'s, which is for the same repository.

Two people's first terms are two commits with no commit in common, and GitHub answers 404 to
comparing them. [`holds()`](code:packages/core/github/src/terms.ts#L244-L273) now reads that as the
write not being there. Without that, a lost answer stays "Add not confirmed" however often it's
checked again.

### Text that shows nothing

[`hidesText()`](code:packages/core/artifact/src/findings.ts#L189-L211) finds the control and
formatting characters that were refused before, and now two more kinds:

- **`IGNORABLE`** is any character Unicode says to leave undrawn by default, such as a
  [variation selector](<term:variation selector>). An emoji's own U+FE0F is allowed.
- **`BLANK`** lists six characters that are drawn as nothing, though they're neither that nor white
  space: U+2800, the braille blank, U+FFFC, the object replacement character, and four from Egyptian
  hieroglyphs, the Khitan small script and musical notation. Without the list, a term named "lease"
  with U+2800 after it could be added beside "lease".

[`hidesDefinition()`](code:packages/core/artifact/src/definitions.ts#L104-L111) also reads a
definition as Markdown, because an entity such as `&#xE0041;` hides one too.

| Where                                                                                                                  | What's refused                                          |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [Adding and editing](code:packages/core/artifact/src/edits.ts#L471-L489), waiting or not                               | A new term's name, a definition or another form         |
| [The dialog](code:apps/desktop/src/features/overview/background/index.ts#L112-L147)                                    | The same, as a note under its field that dims Save      |
| [Accept suggestion](code:packages/core/artifact/src/changes.ts#L67-L72)                                                | A suggestion whose definition holds it                  |
| [The checker](code:packages/core/artifact/src/reading.ts#L1233-L1242), at 0.1.17, and its `fold`, which the overview workflow runs | A definition marked `(changed)`, which isn't suggested  |

A `terms.json` that holds such text already still reads. The author's agent says it rejected refusing
it there, which would make all of a repo's definitions unreadable. It also rejected removing the
characters, which would write what no one wrote.

Marks piled on one letter show, but read as one character. So
[`charactersIn()`](code:apps/desktop/src/features/overview/window/edit.ts#L307-L326) counts each code
point past a character's fourth toward a definition's 400.

### Text selected, as a target

Text selected in an overview is a [target](term:target) of its own kind,
[`SelectionTarget`](code:packages/desktop/ui/src/commands/targets.ts#L146-L160), over the block or
term a key there acts on. `terms.define` takes the selection. Every other command takes what it's
over, through [`fit()`](code:packages/desktop/ui/src/commands/targets.ts#L258-L269) and
[`isOn()`](code:packages/desktop/ui/src/commands/targets.ts#L278-L286).

[`selectedIn()`](code:apps/desktop/src/features/overview/window/define.ts#L80-L103) reads the words
where they're within one paragraph, each line break as a space, and otherwise says why no term can
be made of them. The author's agent says it rejected a selection read by the command as it runs, with
no target, since a key and the menu have to act on the same text.

### What a refused Save shows

Pressing Save or Add while it's dimmed now calls the new
[`onRefused`](code:packages/desktop/ui/src/Dialog.tsx#L384-L393) of `Dialog`. The term's dialog uses
it to [mark the fields in the way and focus the first](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L473-L480).
Edit term does this now too.

## Where to look

- **A pull request that merges mid-write.** [`#attempt()`](code:apps/desktop/src/features/overview/main/edits.ts#L239-L247)
  asks whether the pull request is open, then reads, builds and moves the ref. One that merges in
  between leaves its term waiting after the [overview workflow](<term:overview workflow>) has run. The
  overview's top line then says the term hasn't joined, until the workflow runs again for that pull
  request. The description says so too.
- **What counts as showing nothing.** [`IGNORABLE`](code:packages/core/artifact/src/findings.ts#L194-L195)
  takes in characters some text needs: U+FE0E, which asks for an emoji drawn as text, the
  [variation selectors](<term:variation selector>) Mongolian is written with, and those that pick a
  form of a Chinese or Japanese character. A name or a definition that holds one can't be saved. The
  tests allow only an emoji's U+FE0F and a keycap's.
- **`BLANK` is a list.** [It names six characters](code:packages/core/artifact/src/findings.ts#L197-L202),
  and nothing checks how a font draws any other. The author's agent says that in Chromium
  on macOS, U+2800 and U+FFFC drew no pixels, and the other four drew as a missing glyph, since no
  font there had them. Script joiners such as U+2D7F and U+1107F drew pixels there, and stay allowed.
- **Terms that hold such text already.** An edit of only the other forms of one
  [is refused](code:packages/core/artifact/src/edits.test.ts#L774-L785) until its definition is
  rewritten. A waiting term whose name holds it can't join now, and the dialog can't rename a term;
  no test covers that one. The merge adds it as it is, since
  [`addWaiting()`](code:packages/core/artifact/src/edits.ts#L211-L248) doesn't look. The author's agent
  says that's meant: past Lo, only someone with push access writes one, by hand.
- **This repo's workflow runs the checker at 0.1.15.** Merging publishes 0.1.17, and the pull request
  leaves [the workflow's version](code:.github/workflows/lo-overview.yml#L80) as it is. Until that moves
  to 0.1.17, a definition marked `(changed)` that holds such text still becomes a suggestion here, which Lo then
  refuses to accept.
- **`holds()` goes by GitHub's words.** [`isUnrelated()`](code:packages/core/github/src/terms.ts#L266-L273)
  takes a 404 that starts "No common ancestor" as the answer. With other words, a lost first write
  stays "not confirmed", and nothing is sent again. [The test](code:packages/core/github/test/terms.test.ts#L137-L144)
  has the sentence from GitHub, written in by hand, not from a recorded fixture.
- **Logins with an underscore.** [`LOGIN`](code:packages/core/artifact/src/store.ts#L641-L654) allows
  none, and the logins of GitHub's managed users have one, so each add of theirs is refused. The
  author's agent leaves this open: reading such a login changes the format, and the checkers at 0.1.15
  and 0.1.16 would refuse a whole `terms.json` that holds one.
- **The dialog is stricter than the store about a waiting term's other forms.**
  [`editNotes()`](code:apps/desktop/src/features/overview/window/edit.ts#L959-L978) looks a form up in
  the glossary first. [`waitingRefusal()`](code:packages/core/artifact/src/edits.ts#L513-L529) looks
  among the terms that wait first. So where a glossary term has taken a form of a waiting term since,
  the dialog dims Save on any edit of it at merge, until that form is removed. The store takes that
  edit, and [its test](code:packages/core/artifact/src/edits.test.ts#L928-L930) says so.
  `edit.test.ts` has no such case.
- **A definition that links to another of the overview's own terms.** Add to glossary… starts from the
  overview's definition. A link in it to a term that's neither in the glossary nor waiting
  [dims Add](code:apps/desktop/src/features/overview/window/edit.ts#L963-L971) with "No term
  matches". The reader adds the linked term first, or removes the link.
- **Names that wait elsewhere aren't checked.** A term that waits is checked against the glossary and
  the others that wait for the same pull request. The store checks one that joins now against the
  glossary alone, and
  [the dialog](code:apps/desktop/src/features/overview/window/edit.ts#L930-L938) also refuses a name
  that waits for its pull request. A clash with a term that waits for another pull request becomes a
  [suggestion](term:suggestion) as that one merges. The author's agent says this is meant.
- **"Now" isn't held to the pull request's state.** Only `join: 'merge'` and a delete ask whether it's
  open ([`waitingFor()`](code:apps/desktop/src/features/overview/main/edits.ts#L508-L524)). A waiting
  term can join now after its pull request merged or closed, and
  [a test](code:apps/desktop/src/features/overview/main/edits.test.ts#L880-L899) covers the merged case.
- **Every command's target can now be a selection.** Text selected in an overview goes through `fit()`
  and `isOn()` for each key. [A test](code:packages/desktop/ui/src/commands/targets.test.ts#L136) covers
  a selection over a term. A comment in
  [`onSelected()`](code:apps/desktop/src/features/overview/window/define.ts#L105-L123) says a right-click
  on macOS selects the word it's on, so there, a right-click on any plain word of the prose opens
  "Selection actions", with Define… first and the block's commands under it.
- **Focus and keys around rows and Delete term.** The Glossary section now draws
  [one list](code:packages/desktop/ui/src/overview/Glossary.tsx#L147-L148) of the marked terms and the
  rest, so a row keeps its element as its term starts to wait.
  [`Listed`](code:packages/desktop/ui/src/overview/Glossary.tsx#L175-L194) hands focus on as a row goes
  for good, and the delete dialog's new `landing` does where the dialog had the focus. While that
  dialog is open, [every repeated key](code:apps/desktop/src/features/overview/window/DeleteTerm.tsx#L96-L106)
  in the window does nothing, so a held `⏎` deletes nothing.

## How it was checked

- **The pull request's checks on this commit:** `cask-style`, `changes`, `commitlint`, `format`,
  `license/cla`, `oldest-git`, one `overview` job, `pr-title`, `shellcheck`, `swift` and `symlinks`
  passed, and a second `overview` job was skipped. `check` and the four `app` jobs hadn't finished
  when this was written.
- **The checks on `fdf40c14`,** which the previous version of this overview described: all passed,
  after the author's agent ran `check` again. Its first run failed on an uncaught `write EPIPE` in
  `testing:test`, whose 119 tests passed. The agent says the error is in `testing/src/git/http.ts`,
  which the pull request leaves alone. Since then, the branch gained `BLANK`, its tests and its example
  in `format.md`, and took in `main` (#401 and #402).
- **The author's agent's run of every affected project:** `pnpm nx affected -t lint typecheck test
  build` against `main` failed once, on `artifact:lint`, over the order of the characters in `BLANK`.
  With the order as it is here, the agent says it exited 0, and its search of the log shows no failed
  task.
- **The tests of `BLANK`:** the author's agent took the list out of `hidesText()` and ran
  `packages/core/artifact` and the overview's tests in the app. Five tests failed, in
  `edits.test.ts`, `glossary.test.ts`, `background/index.test.ts` and `window/edit.test.ts`.
- **The other checks,** `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and
  `check:symlinks`, exited 0, run by the author's agent on the code as it is here.
- **`reading.spec.ts`, `account.spec.ts` and `stacked.spec.ts` on macOS:** 33 passed, run by the
  author's agent on the code as it is here. So did the 9 of `ui`'s `terms.spec.ts` and
  `overview.spec.ts`.
- **A write that names another account:** the unit test in `main/edits.test.ts` begins a send as
  `TabSends` does, without `TabSends` itself.
  [A step of `account.spec.ts`](code:apps/desktop/e2e/account.spec.ts#L372-L395) asks main for each of
  the three writes from a Glossary tab.
- **A throwaway spec** of 14 tests, which drove the dialogs over recorded fixtures in both themes,
  passed at `38e81431`. The spec isn't in the pull request. Three of its tests, of the Glossary tab and
  its empty state, passed again on the app's code at `fdf40c14`.
- **Against GitHub itself:** the author's agent says no write was tried. Whether a pull request is
  open is read from a recorded answer in the tests, `terms_pulls_e2e`.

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
- **variation selector**: a Unicode character that shows nothing by itself and picks a form of the
  character before it, such as U+FE0F, which draws an emoji in color.
- **waiting term**: a term someone added from a pull request. It joins the glossary as the pull
  request merges, and until then only that pull request's readers see it.
