---
format: 1
pr: 404
commit: d63a0d5755d19d9165e6301879f0a3a91c639d92
---

## tl;dr

On a merged pull request, the line at the overview's top could count terms as not joined that the
page never showed. Those terms are now rows of the Glossary section and underlined in the text,
tagged "Not joined yet", and `i` opens "Add to glossary…", which adds one to the
[glossary](term:glossary) now. Lo says a term didn't join only once it has read the glossary 5
minutes after the merge, both by GitHub's clock. The other changes are in the dialog that adds and
edits a term, the note on an unreadable glossary, a tag's icon gap, and the merge queue's columns.

## How it works

### When Lo says a term didn't join

Someone can add a term from a pull request, to join the [glossary](term:glossary) as it merges. Until
then `terms.json` keeps it as a [waiting term](<term:waiting term>). The
[`fold` step](code:.github/workflows/lo-overview.yml#L70-L80) of a workflow moves it after the merge,
so a waiting term read just after the merge says nothing yet.

`TabStore` compares two times, both GitHub's. One is `merged_at`, from the REST view, in
[`summaryMergedAt()`](code:apps/desktop/src/features/tab/main/reads.ts#L47-L51). The other is what
GitHub's clock said as it answered the last read of `refs/lo/terms`. When the second is 5 minutes
past the first, that read says what didn't join. Until GitHub has said both, Lo says nothing.

This computer's clock only decides when to read: as Lo finds the pull request merged, a minute later,
and once the 5 minutes have passed. The definitions have no timer of their own. Those reads come with
the overview's own, so there's no new request path.

:::walkthrough From the merge to the write
:::step apps/desktop/src/features/overview/main/terms.ts#L623-L636
Each read notes `toldAt`, GitHub's time as it answered for the ref: this computer's time plus
[`githubAhead()`](code:packages/core/github/src/client.ts#L363-L370), from the last answer's `Date`.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L872-L894
`#isSettled()` compares `toldAt` with `merged_at`. Until it holds, `#wanted()` lists when the
definitions are wanted read, with 5 s of room for GitHub's whole seconds.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L577-L588
`#due()` makes a read due when the last one came before the latest wanted time. GitHub's
`x-poll-interval` and a failure's wait still hold it back.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L920-L932
`state()` names the pull request as `merged` once `#isSettled()` holds. Definitions kept from an
earlier session never do that.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L165-L198
In the window, `isLate()` asks for that `merged`. Until it's there, `waitingFor()` gives the terms as
they waited before the merge. After it, `notJoined()` leaves out those the glossary has with the same
definition.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L248-L258
Each that's left gets the kind `late`. The rows, the underlines and the line's count come from the
same list.
:::
:::step apps/desktop/src/features/overview/window/edit.ts#L1151-L1158
Saved, the edit is sent as `{ pull, seen, join: 'now' }`, whether the glossary has the term or not.
`seen` is the waiting term as the reader saw it: its text, other forms, author and time.
:::
:::step apps/desktop/src/features/overview/background/index.ts#L202-L241
In the edit job, a waiting term that isn't just as `seen` says is a conflict: nothing is joined or
dropped. Otherwise `joinNow()` takes it out of `waiting` and adds it. Where the glossary has the term
by then, `overOwn()` edits that term and drops the waiting one in the same write.
:::
:::

After a conflict, the dialog shows the waiting term as it is now and takes that as `seen`, in
[`nowHeld()`](code:apps/desktop/src/features/overview/window/edit.ts#L1287-L1302).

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
[`OverviewText`](code:packages/desktop/ui/src/overview/OverviewText.tsx#L13-L36) now keys each term by
where it starts and which term it is. A mention found before another doesn't take its element, its
focus or a click on it. Where a longer term is found in a focused one's place, the focused one goes,
and focus with it.

### The dialog

Saving with a field empty marked it with a red border, which the description says the focus ring
covered. Once Save has been tried, each empty field now says "Enter a term" or "Enter a definition"
under it, until it holds something.
[`shownNotes()`](code:apps/desktop/src/features/overview/window/edit.ts#L1048-L1081) and the reason
Save is dimmed come from one list, `lackedIn()`. Each such note is a
[`role="alert"`](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L206-L217).

A definition past its length says
["Too long to preview"](code:apps/desktop/src/features/overview/window/EditTerm.tsx#L383-L386) in
place of "Nothing to preview". A form with an invisible character is
[named](code:apps/desktop/src/features/overview/window/edit.ts#L1019-L1021), as in "“accounts” has an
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

- **GitHub's `x-poll-interval` keeps the extra reads from coming early.** GitHub's recorded answers
  for `refs/lo/terms` [ask for 300 s](code:testing/fixtures/github/app_e2e/050-GET-repos_rozed-dev_e2e_git_matching-refs_lo_terms.json#L13).
  [`#due()`](code:apps/desktop/src/features/overview/main/terms.ts#L584-L587) makes a wanted read wait
  that long after the last one, which is as long as the usual read waits. The overview's own reads,
  which these come with, [wait for it too](code:apps/desktop/src/features/overview/main/watch.ts#L844).
  With 300 s, the reads as the merge is found and a minute later come no sooner than usual. The read
  that says what didn't join can then come minutes after the 5 have passed. The
  [new test](code:apps/desktop/src/features/overview/main/terms.test.ts#L325-L368) reads every 30 s
  with no `x-poll-interval`.
- **A tab shown while a read is wanted reads later than before.** In the same lines of `#due()`, the
  check on a wanted read comes before the one on `shown`. A tab shown then waits for
  `x-poll-interval`, where it otherwise reads once the last read is 30 s old.
- **The workflow is given 5 minutes,** in
  [`JOINS_WITHIN`](code:apps/desktop/src/features/overview/main/terms.ts#L53-L60). One that takes
  longer leaves a row saying the term didn't join until a later read.
- **A changed waiting term under an edit of the glossary's** asks twice. The first conflict shows the
  waiting term and turns the dialog into "Add to glossary", though the glossary has the term. Saved
  again, [`editTerm()`](code:packages/core/artifact/src/edits.ts#L330-L339) answers with the
  glossary's definition, a second conflict. The job's
  [test](code:apps/desktop/src/features/overview/background/index.test.ts#L605-L627) covers the first
  answer, and no test in the window covers the two.
- **What a merged row says meanwhile.** Until it's known, a merged pull request's row keeps
  ["Joins the glossary when #404 merges"](code:apps/desktop/src/features/overview/window/says.ts#L257-L260),
  and the line at the top "1 term joins at merge".
- **Rows move by themselves.** An earlier revision held new rows until the reader's next key, click
  or scroll. This one draws them at once, as an open pull request's are. A script the author's agent
  ran on an earlier revision printed that the Glossary section's rows moved as late terms came, and
  that what was above them didn't. `AGENTS.md` says
  ["What comes by itself never moves what's on screen"](code:AGENTS.md#L90-L91).
- **A late term the glossary defines another way** goes only by an edit of the glossary's. Save is
  dimmed with "Nothing changed" until something is, as
  [a test pins](code:apps/desktop/src/features/overview/window/edit.test.ts#L901-L913), and a late row
  can't be deleted.
- **A late term the glossary has as another term's form** isn't dropped by an edit of that term. The
  description says so: the reader removes the form there, then adds the one that waited.
  [`openOn()`](code:apps/desktop/src/features/overview/window/edit.ts#L656-L657) and `overOwn()` look
  for the waiting term by the glossary term's key.
- **Late terms that link each other.** A late term's links are checked against the glossary alone,
  since [`ownerOf`](code:apps/desktop/src/features/overview/window/edit.ts#L1006-L1017) counts waiting
  terms only for an edit that joins at merge. One that links another late term says "No term
  matches", so that one has to be added first.
- **Only the window keeps an unknown term from being added.**
  [`waitingIn()`](code:apps/desktop/src/features/overview/window/edit.ts#L478-L488) gives nothing until
  it's known. In main,
  [`waitingFor()`](code:apps/desktop/src/features/overview/main/edits.ts#L508-L524) asks GitHub for
  the pull request's state only when a term is to wait. A `now` write rests on `base` and `seen`.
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
  `pnpm nx affected -t lint typecheck test build --base=origin/main`, which failed on one lint error,
  then exited 0 once that was fixed. `pnpm nx sync:check`, `pnpm format:check`,
  `pnpm check:boundaries`, `pnpm check:generated` and `pnpm check:symlinks` passed.
- **With a fix taken out, by the author's agent.** It undid eight parts of the change, one at a time,
  such as the term in `OverviewText`'s key, GitHub's clock, the check of `seen` and the window's
  sending it. Each time a test in the file it ran failed. Its last change before the commit moved the
  check of `seen` into `shownOf()`, and it didn't run the eight again.
- **Playwright, by the author's agent:** the case of
  [reading.spec.ts](code:apps/desktop/e2e/reading.spec.ts) that shows the definitions passed on this
  commit. The one that adds terms passed on the commit before. On an earlier revision it ran eight of
  its glossary and definitions cases with two workers. Seven passed. "ignores a term from its menu"
  failed once, then passed alone.
- **In the app, by the author's agent**, from a throwaway script that isn't in the pull request. On
  this commit it printed the late rows of a pull request merged long ago, then the script failed, for
  a reason the transcript doesn't show. The "Joins at merge" rows of one merged just now were printed
  on the commit before.
- **New unit tests** cover when the definitions are read and what they then say, with this computer's
  clock right, 2 hours behind and 2 hours ahead, in
  [terms.test.ts](code:apps/desktop/src/features/overview/main/terms.test.ts#L325-L417). Focus and
  clicks as rows come are in
  [arrives.test.tsx](code:apps/desktop/src/features/overview/window/arrives.test.tsx#L210-L264).
  Others cover which terms are `late`, the row, adding one, `seen` and `overOwn()`, the notes on empty
  fields and the queue's step.
- **Not run:** the author's agent says none of it was run against GitHub.

## Glossary

- **glossary**: the repository's definitions of its terms, which Lo reads from `terms.json` at
  `refs/lo/terms`. An overview shows them for each term they hold.
- **waiting term**: a term someone added from a pull request, kept in `terms.json` under that pull
  request's number until the merge moves it into the glossary.
