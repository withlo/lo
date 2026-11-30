---
format: 1
pr: 395
stack: 395
commit: 4eec216cccb9c19afc6e3f653c6c2691118727a2
---

## tl;dr

An overview's definitions no longer show as changes to the repo's glossary,
[`terms.json`](term:terms.json), which only people have changed since #391. Lo now tells four kinds
of term apart, and underlines the glossary's terms wherever an overview's text mentions them. Accept
and Dismiss no longer take the wrong one of two suggestions from one pull request, and locks, which
the workflow already ignored, are gone.

## How it works

### What each term is

Before, a term the overview marked was tagged "New" or "Changed" and said to join the glossary at
merge, though the workflow no longer adds terms. Now `shownFor()` decides what shows for each term,
as one of four kinds:

| The term                                                                                                        | `TermKind`   | Definition that shows                                           | Tag              |
| --------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------- | ---------------- |
| The glossary holds it                                                                                           | `glossary`   | The glossary's                                                  | None             |
| Only the overview defines it, [marked](term:mark) or not                                                        | `own`        | The overview's, with "Defined in this overview"                 | None             |
| It's a [waiting term](<term:waiting term>) that the glossary doesn't hold                                       | `waiting`    | The waiting term's, over the overview's own                     | "Joins at merge" |
| The glossary holds it, and the overview marks another definition of it, or a waiting term has another definition | `suggestion` | The overview's or the waiting term's, with the glossary's below | "Suggestion"     |

:::code apps/desktop/src/features/overview/window/definitions.ts#L190-L226
:::

The pull request's state limits two of them:

- **A [suggestion](term:suggestion)** shows on an open pull request while the two definitions differ.
  On a merged one it shows while the glossary still holds the one its overview made. A closed pull
  request and a stack's overview suggest nothing
  ([`suggests()`](code:apps/desktop/src/features/overview/window/definitions.ts#L357-L372)).
- **A waiting term** shows only on an open or draft pull request
  ([`waitingFor()`](code:apps/desktop/src/features/overview/window/definitions.ts#L153-L158)). In a
  stack, it's the layer on screen's.

While the glossary is still being read, a marked term shows as a suggestion, so its tag and its place
needn't change once it's read.

[`definitionsLine()`](code:apps/desktop/src/features/overview/window/says.ts#L209-L233) writes the
line at the overview's top from the same counts: "Suggests 1 definition · 1 term joins at merge". Its
"Go to glossary" goes to the overview's Glossary section, or where there's none, to the
[glossary's tab](code:apps/desktop/src/features/overview/window/Glossary.tsx#L462-L469).

### Terms that wait

[`readTerms()`](code:apps/desktop/src/features/overview/background/index.ts#L249-L264) now also reads
what waits, in the background process, and draws its definitions as it draws the glossary's.
[`withWaiting()`](code:apps/desktop/src/features/overview/window/waiting.ts#L32-L51) adds a row for
each to the overview's Glossary section, or adds the section. Nothing in the app adds a waiting term
yet.

The new tree keeps every other block as the same object, with the same number. An added section goes
[after every block](code:apps/desktop/src/features/overview/window/waiting.ts#L53-L68), the footnotes
too, and the page still draws the footnotes last. So a term that comes while the overview is on
screen doesn't draw them again, and a link in them keeps focus. The author's agent says it rejected
putting the section ahead of the footnotes and keying them by their kind. Every other place that uses
a block's number would need the same exception.

### Underlines

Lo finds a term's [mentions](term:mention) as it draws the overview, and stores none of them. It
looks for the glossary's terms and the waiting ones. A term only the overview defines is underlined
only where the writer linked it.

:::walkthrough From `terms.json` to an underline
:::step apps/desktop/src/features/overview/window/mentions.ts#L54-L67
The names are made once for each `terms.json` read, or once for each list of terms that wait.
:::
:::step packages/desktop/ui/src/overview/mentions.ts#L97-L116
Each name is cut into words and put in a [trie](term:trie). The author's agent says it rejected one
regular expression of every name, for 5,000 terms and their other forms.
:::
:::step packages/desktop/ui/src/overview/mentions.ts#L139-L160
Each section starts with the terms the writer linked in it. Then each of its blocks is searched, and
only the first mention of a term is kept.
:::
:::step packages/desktop/ui/src/overview/mentions.ts#L266-L304
At each word, the search follows the trie as far as the text goes, and keeps the longest name that
is whole words. Nothing shorter is found inside it.
:::
:::step packages/desktop/ui/src/overview/mentions.ts#L306-L328
A name isn't whole where letters go on with it, after an apostrophe or not: "don’t" holds no "don" or
"t". A final "’s" is allowed, so "bucket’s" has a mention of "bucket".
:::
:::step packages/desktop/ui/src/overview/OverviewText.tsx#L13-L25
What's found is kept by the text it's in, beside the blocks. A term in it draws as a `Term`, as the
writer's links do.
:::
:::

[`OverviewDocument`](code:packages/desktop/ui/src/overview/OverviewDocument.tsx#L284-L289) finds the
mentions before it draws. The author's agent says it rejected writing term links into the tree,
which would draw the article again as the glossary is read. It also rejected finding them in the
background process, which would first draw the text without underlines.

With no row in the overview's Glossary section, `⏎` on a term goes to the
[glossary's tab](code:packages/desktop/ui/src/overview/Term.tsx#L182-L186).

### Suggestions and locks

A suggestion is named by its pull request and its time, in
[`TermTarget`](code:packages/desktop/ui/src/commands/targets.ts#L139-L143), in
[`suggestionOf()`](code:apps/desktop/src/features/overview/window/changes.ts#L143-L151) and where a
row shows it at work. Before, the window looked one up by pull request alone, so with two from one
pull request it acted on the newer. Main and [`changeTerm()`](code:packages/core/artifact/src/changes.ts#L44-L59)
already took both.

Lock and unlock are gone, with their commands, dialog and tags. On `main`,
[`leaveChanges()`](code:apps/desktop/src/features/overview/window/changes.ts#L198-L206) also closed
the Unlock term question as a repo's account was switched. It now only takes away what failed in the
tab's rows. A `locked` field in `terms.json` is
[read and dropped](code:packages/core/artifact/src/store.ts#L460-L470), so it goes at the file's next
write, by Lo or the workflow.

### Also changed

- [`hold.ts`](code:packages/desktop/ui/src/overview/hold.ts#L54-L69) now counts a glossary's rows as
  places the reader reads from, so expanding a row with the Glossary's top off screen doesn't push it
  up.
- A failed change's action in a term's row is
  [dimmed offline](code:apps/desktop/src/features/overview/window/Glossary.tsx#L243-L265), as Edit
  term is.
- [`freeAnchor()`](code:apps/desktop/src/features/overview/window/waiting.ts#L20-L26) avoids the
  anchor of every heading and footnote, however deep. The Layers section Lo adds to a stack's overview
  uses it too.

## Where to look

- **An added Glossary section isn't numbered in the order it's drawn.** Its blocks have higher numbers
  than the footnotes, and are drawn above them.
  [`footnotesOf()`](code:packages/desktop/ui/src/overview/sections.ts#L37-L41) tells
  [`sectionsOf()`](code:packages/desktop/ui/src/overview/sections.ts#L50-L73),
  [`sectioned()` and `unsectioned()`](code:packages/desktop/ui/src/overview/OverviewDocument.tsx#L692-L716)
  and `mentionsIn()` where they are. A
  [new test](code:packages/desktop/ui/src/overview/sections.test.tsx#L141-L194) covers the sections
  and both ways of drawing.
  [`proseAround()`](code:apps/desktop/src/features/overview/window/explained.ts#L189-L198) also steps
  by number. It stops at a heading, so it never reaches the added section.
- **A waiting term whose other form names another glossary term.** The window files a waiting term
  under [each of its aliases](code:apps/desktop/src/features/overview/window/definitions.ts#L176-L188).
  If the glossary holds a term by such an alias, `shownFor()` tags that term "Suggestion" and
  [shows the waiting term's definition](code:apps/desktop/src/features/overview/window/definitions.ts#L209-L213)
  over it. At merge, [`addWaiting()`](code:packages/core/artifact/src/edits.ts#L200-L206) looks up
  the waiting term's own key alone and drops that alias, so nothing is suggested for the other term.
  No test in `definitions.test.ts` covers the two names colliding.
- **The first mention can be hidden.** A section's first mention is in reading order, and
  [folds and tabs are searched too](code:packages/desktop/ui/src/overview/mentions.ts#L182-L205). One
  in a closed fold, or a tab that isn't showing, takes the section's only underline. The
  [test named for walkthroughs and folds](code:packages/desktop/ui/src/overview/mentions.test.ts#L152-L186)
  has neither in its text.
- **What isn't a whole word.** `whole()` refuses a name that joins another by one of
  [`.`, `:`, `/`, `\`, `@` or `#`](code:packages/desktop/ui/src/overview/mentions.ts#L74-L79), so file
  names and addresses aren't underlined. A hyphen isn't one of them: "per-bucket" has a mention of
  "bucket", which [a test pins](code:packages/desktop/ui/src/overview/mentions.test.ts#L41). An
  apostrophe before a name counts as joining it, so "d’lease"
  [has no mention](code:packages/desktop/ui/src/overview/mentions.test.ts#L47-L67), and neither does
  French "l’overview". The final "’s" of a contraction is allowed too, so "it’s" has a mention of a term
  named "it".
- **Every prose block now has a box.**
  [`ArticleBlock`](code:packages/desktop/ui/src/overview/OverviewDocument.tsx#L501-L505) wraps prose in
  `lo-block--prose` in every overview, and
  [`overview.css`](code:packages/desktop/ui/src/overview/overview.css#L306-L309) gains a rule for a
  paragraph after a framed block. Before the first commit, the author's agent ran a check that
  unwrapped 142 of these boxes in one overview: none of the 487 elements it measured moved. That check
  isn't in the pull request. The only screenshot test in the repository is of
  [an empty tab strip](code:apps/desktop/e2e/window.spec.ts#L114).
- **A merged pull request's counts can have no rows behind them.** While `terms.json` still holds
  terms that wait for it, as it does until the workflow has run,
  [the count](code:apps/desktop/src/features/overview/window/definitions.ts#L252-L255) says "1 term
  hasn’t joined yet". The overview shows no row for them, since `waitingFor()` gives none once the
  pull request isn't open. With no Glossary section, the line's "Go to glossary" goes to the
  glossary's tab, which doesn't list waiting terms. In the command palette, Go to glossary
  [stays off](code:apps/desktop/src/features/overview/window/index.ts#L426-L431) there.
- **The cost of drawing.** The author's agent measured the first frame with a 238 KB overview's text
  at 179 ms, with a glossary of 5,000 terms and 1,368 underlines, against 80 ms with none. The
  description says the difference is all drawing.
- **The merge of `main`.** It brought in switching a repo's account (#396 to #398) and conflicted in
  `changes.ts`, `edit.ts`, `glossaries.ts`, `changes.test.ts` and `edit.test.ts`. `main`'s code for
  what a switch does is kept:
  [`send()`](code:apps/desktop/src/features/overview/window/changes.ts#L208-L226) names the account
  the window drew, and [`show()`](code:apps/desktop/src/features/overview/window/changes.ts#L417-L437)
  puts a failure in a row only while the tab acts as that account. A
  [new test](code:apps/desktop/src/features/overview/window/changes.test.ts#L450-L473) covers a Dismiss
  on its way as the account switches.
- **Merging publishes the checker.** Its version is
  [0.1.16](code:skill/checker/package.json#L3), since its bundle has the store's code. The installed
  skill and the workflow stay at 0.1.15.

## How it was checked

- **The pull request's checks on this commit:** `cask-style`, `changes`, `commitlint`, `format`,
  `license/cla`, `oldest-git`, `overview`, `pr-title`, `shellcheck`, `swift` and `symlinks` passed.
  `check`, and `app (1)` to `app (4)`, which run the end-to-end tests on Linux
  ([`ci.yml`](code:.github/workflows/ci.yml#L223-L226)), hadn't finished when this was written.
- **The author's agent's run on this commit:** `pnpm nx affected -t lint typecheck test build` exited
  0, and so did `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and
  `check:symlinks`.
- **Its end-to-end runs on this commit, on macOS:** `reading.spec.ts` (26), and `ui`'s `overview.spec.ts`
  (4) and `terms.spec.ts` (5), passed. The description's end-to-end line is older: it says they ran
  before the commit that keeps a stack's overview from suggesting.
- **On the commit before the merge of `main`,** the author's agent put five of its source files back as
  they were. Four of that commit's new and changed tests failed.
- **Its times at 5,000 terms and 10,000 other forms,** taken before the first commit: making the trie
  took 8 to 17 ms. Finding the mentions took 1 to 3 ms in a 37 KB overview and 4 to 7 ms in a 238 KB
  one. In the app, the page's height was the same before and after the underlines came.

## Glossary

- **mark**: `(changed)` after a term in an overview's glossary, which says the overview means to
  change the repo's definition of it.
- **mention**: a place in an overview's text where Lo finds a term by its name or one of its other
  forms, and underlines it.
- **suggestion**: another definition of a term of the repo's glossary, made as a pull request merges,
  from its overview or from a waiting term. Someone accepts or dismisses it in Lo.
- **terms.json**: the file that holds the repo's glossary: each term's definition, with its
  suggestions and its earlier definitions, and the waiting terms.
- **trie**: a tree of words in which each name is a path from its first word, so a text is searched
  for every name at once.
- **waiting term**: a term someone added from a pull request. It joins the glossary as the pull
  request merges, and until then only that pull request's readers see it.
