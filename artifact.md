---
format: 1
pr: 404
commit: 7c91098d9f381d9c317ce763c78cecf33d14a189
---

## tl;dr

On a merged pull request, the line at the overview's top could count terms as not joined that the
page never showed. Those terms are now rows of the Glossary section and underlined in the text,
tagged "Not joined yet", and `i` opens "Add to glossary…", which adds one to the
[glossary](term:glossary) now. Lo says a term didn't join only once it has read the glossary late
enough after the merge. The other changes are in the dialog that adds and edits a term, the note on
an unreadable glossary, a tag's icon gap, and the merge queue's columns.

## How it works

### When Lo says a term didn't join

Someone can add a term from a pull request, to join the [glossary](term:glossary) as it merges. Until
then `terms.json` keeps it as a [waiting term](<term:waiting term>). The
[`fold` step](code:.github/workflows/lo-overview.yml#L70-L80) of a workflow moves it after the merge,
so a waiting term read just after the merge says nothing yet.

`TabStore` therefore wants the definitions read again: as it finds the pull request merged, a minute
later, and 5 minutes later. Only a read since the last of those says what didn't join. For one that
GitHub says merged over an hour before, any read does. The reads are the ones the overview's own
reads already ask for, every 30 s while the tab is on screen, so there's no new request path.

`mergedAt` is the REST view's `merged_at`, in
[`summaryMergedAt()`](code:apps/desktop/src/features/tab/main/reads.ts#L47-L51). The GraphQL details
don't ask for it.

:::walkthrough From the merge to the write
:::step apps/desktop/src/features/overview/main/terms.ts#L859-L865
`#wanted()` lists when the definitions are wanted read. `found` is when this tab first had the pull
request as merged, by this computer's clock. `at` is GitHub's.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L564-L575
`#due()` makes a read due when the last one came before the latest wanted time. GitHub's
`x-poll-interval` and a failure's wait still hold it back.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L891-L904
`state()` names the pull request as `merged` once a read since the last wanted time went through.
Definitions kept from an earlier session never do.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L165-L198
In the window, `isLate()` asks for that `merged`. Until it's there, `waitingFor()` gives the terms as
they waited before the merge. After it, `notJoined()` leaves out those the glossary has with the same
definition.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L247-L258
Each that's left gets the kind `late`. The rows, the underlines and the line's count come from the
same list.
:::
:::step apps/desktop/src/features/overview/window/edit.ts#L142-L149
Saved, the edit names the pull request in `late`, so it's sent as `{ pull, join: 'now' }`, whether
the glossary has the term or not.
:::
:::step apps/desktop/src/features/overview/background/index.ts#L202-L230
`joinNow()` takes the entry out of `waiting` and adds it. Where the glossary has the term by then,
`overOwn()` edits that term and drops the waiting one in the same write.
:::
:::

What shows depends on the pull request, on what has been read, and on the glossary:

| Pull request                      | Glossary lacks the term                        | Glossary has another definition                              | Glossary has the same one    |
| --------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ | ---------------------------- |
| Open or draft                     | "Joins at merge", as before                    | "Suggestion", as before                                      | The glossary's               |
| Merged, not known yet             | "Joins at merge", and it can't be changed      | "Suggestion", and `i` edits the glossary's alone             | The glossary's               |
| Merged, known                     | "Not joined yet", counted, "Add to glossary…"  | "Not joined yet", counted, the glossary's under it, `i` edits that | The glossary's, not counted |
| Merged, with definitions kept from before | No waiting term                        | The glossary's                                               | The glossary's               |
| Closed                            | No waiting term                                | The glossary's                                               | The glossary's               |

### Rows that come late

Terms can come, or turn `late`, while the overview is on screen. In the text,
[`OverviewText`](code:packages/desktop/ui/src/overview/OverviewText.tsx#L13-L35) now keys each part by
where it starts, so a mention found before another doesn't take its element, its focus or a click on
it.

### The dialog

Saving with a field empty marked it with a red border, which the description says the focus ring
covered. Once Save has been tried, each empty field now says "Enter a term" or "Enter a definition"
under it, until it holds something.
[`shownNotes()`](code:apps/desktop/src/features/overview/window/edit.ts#L1039-L1072) and the reason
Save is dimmed come from one list, `lackedIn()`. Each such note is a
[`role="alert"`](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L206-L217).

A definition past its length says
["Too long to preview"](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L383-L386) in
place of "Nothing to preview". A form with an invisible character is
[named](code:apps/desktop/src/features/overview/window/edit.ts#L1010-L1012), as in "“accounts” has an
invisible character".

### The other fixes

- **One note on an unreadable glossary.** An open pull request drew two warnings for one cause. The
  [`Reason`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L563-L575) of the one left
  now ends "Terms that join at merge aren’t shown."
- **A tag's icon** is 4 px from its words, up from 2, in
  [`Tag`](code:packages/desktop/ui/src/Tag.tsx#L4-L5). That's every tag with an icon, such as the
  revision picker's "Overview" and "Last opened".
- **The merge queue's columns** narrow under a 48rem table, up from 45rem, in
  [`queue-columns`](code:packages/desktop/ui/src/styles.css#L1022-L1035). The description says the
  pull request's column had 154 px just over the old step, and has 202 px at the new one.

## Where to look

- **The three times.**
  [`JOINS_SOON`, `JOINS_WITHIN` and `MERGED_LONG`](code:apps/desktop/src/features/overview/main/terms.ts#L53-L66)
  are a minute, 5 minutes and an hour. A workflow that takes over 5 minutes leaves the row saying it
  didn't join until a later read. `MERGED_LONG` compares this computer's clock with GitHub's, so a
  clock an hour ahead skips the wait.
- **The wait starts over with the tab.** `#found` is kept by the tab's `TabStore`. A tab closed and
  opened again within an hour of the merge waits 5 minutes more.
- **What a merged row says meanwhile.** Until it's known, a merged pull request's row keeps
  ["Joins the glossary when #404 merges"](code:apps/desktop/src/features/overview/window/says.ts#L257-L260),
  and the line at the top "1 term joins at merge". The author's agent says it rejected hiding the
  rows, so that a row doesn't go and come back.
- **Rows move by themselves.** An earlier revision held new rows until the reader's next key, click
  or scroll. This one draws them at once, as an open pull request's are. A script
  the author's agent ran shortly before this commit printed that the Glossary section's rows moved as
  late terms came, and that what was above them didn't.
  `AGENTS.md` says ["What comes by itself never moves what's on screen"](code:AGENTS.md#L90-L91).
- **`overOwn()` isn't only for merged pull requests.**
  [`editIn()`](code:apps/desktop/src/features/overview/background/index.ts#L202-L206) tries it for
  every `now` that `joinNow()` answers `changed` or `same`. On an open pull request, a waiting term
  saved to join now with what the glossary already has is now dropped, where it used to stay.
- **A late term the glossary defines another way** goes only by an edit of the glossary's. Save is
  dimmed with "Nothing changed" until something is, as
  [a test pins](code:apps/desktop/src/features/overview/window/edit.test.ts#L894-L907), and a late row
  can't be deleted.
- **A late term the glossary has as another term's form** isn't dropped by an edit of that term,
  which the author's agent leaves open. Both
  [`openOn()`](code:apps/desktop/src/features/overview/window/edit.ts#L650-L651) and `overOwn()` look
  for the waiting entry by the glossary term's key.
- **Late terms that link each other.** A late term's links are checked against the glossary alone,
  since [`ownerOf`](code:apps/desktop/src/features/overview/window/edit.ts#L997-L1009) counts waiting
  terms only for an edit that joins at merge. One that links another late term says "No term
  matches", so that one has to be added first.
- **Only the window keeps an unknown term from being added.**
  [`waitingIn()`](code:apps/desktop/src/features/overview/window/edit.ts#L477-L487) gives nothing until
  it's known. In main,
  [`waitingFor()`](code:apps/desktop/src/features/overview/main/edits.ts#L508-L524) asks GitHub for
  the pull request's state only when a term is to wait, so a `now` write rests on `base`.
- **The `late` cache.**
  [`notJoined()`](code:apps/desktop/src/features/overview/window/definitions.ts#L158-L180) caches by
  the waiting list alone, though its answer depends on the glossary too. That holds while each file
  read makes new lists, as
  [`readNow()`](code:apps/desktop/src/features/overview/window/terms.ts#L311-L324) does.
- **A stack's overview** takes the merged state only for the layer on screen, in
  [`DefinitionsLine`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L475-L479).

## How it was checked

- **The pull request's checks on this commit:** `format`, `commitlint`, `pr-title`, `symlinks`,
  `shellcheck`, `swift`, `oldest-git`, `cask-style`, `changes`, `license/cla` and one of the two
  `overview` checks passed. The other `overview` check was skipped. `check` and the four `app` checks
  hadn't finished when this was written.
- **The author's agent ran**, just before it made this commit,
  `pnpm nx affected -t lint typecheck test build --base=origin/main`, which exited 0, with
  `pnpm nx sync:check`, `pnpm format:check`, `pnpm check:boundaries`, `pnpm check:generated` and
  `pnpm check:symlinks`, which all passed.
- **Playwright, by the author's agent:** two cases of
  [reading.spec.ts](code:apps/desktop/e2e/reading.spec.ts) passed on this commit's code, with one
  worker: the one that shows the definitions, and the one that adds terms. On an earlier revision it
  ran eight of its glossary and definitions cases with two workers. Seven passed. "ignores a term
  from its menu" failed once, then passed alone.
- **In the app, by the author's agent**, from throwaway scripts that aren't in the pull request. One
  printed the late rows of a pull request merged long ago, and another the "Joins at merge" rows of
  one merged just now. Their last runs ended in failures, each with a request the recording couldn't
  answer.
- **New unit tests** cover when the definitions are read and what they then say, in
  [terms.test.ts](code:apps/desktop/src/features/overview/main/terms.test.ts#L326-L403), and focus and
  clicks as rows come, in
  [arrives.test.tsx](code:apps/desktop/src/features/overview/window/arrives.test.tsx). The author's
  agent ran the second without the `OverviewText` change, and its case about a click and focus failed.
  Others cover which terms are `late`, the row, adding one, `overOwn()`, the notes on empty fields
  and the queue's step.
- **Not run:** the author's agent says none of it was run against GitHub.

## Glossary

- **glossary**: the repository's definitions of its terms, which Lo reads from `terms.json` at
  `refs/lo/terms`. An overview shows them for each term they hold.
- **waiting term**: a term someone added from a pull request, kept in `terms.json` under that pull
  request's number until the merge moves it into the glossary.
