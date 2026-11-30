---
format: 1
pr: 403
commit: 590fc05a110db8c778c067aa15c9eb6b4ed835f2
---

## tl;dr

As a stack's overview and layers are read from GitHub, Lo now holds the room of what's still coming, so what's on screen under it stays where it is. Before, on a merged stack, a row in Layers showed its description's first line until its tl;dr replaced it and pushed the next section down. The line "Part of a 3-layer stack" pushed the byline off screen. The same change keeps the top layer's marks in the tree during a [run of layers](<term:run of layers>), and puts a link to a whole file at the top of the diff.

## How it works

### Layers

Layers is the list of layers in a [stack overview](<term:stack overview>). It was an empty heading until the stack was known, and its rows changed height as their text came. All of it is now in a [`Held`](term:Held), and each row keeps the room its first words had.

:::walkthrough From an unknown stack to each layer's tl;dr
:::step apps/desktop/src/features/overview/window/StackParts.tsx#L66-L80
With no layer to list, `unlistedIn` says why: the tab has no account, the layers are being read, the read failed, or none can be found. Each gets its own content: "Sign in to see the stack", placeholder rows, the failure with "Try again", or "The other layers can't be found."
:::
:::step packages/desktop/ui/src/overview/StackLayers.tsx#L246-L279
While the layers are read, `StackLayersSkeleton` draws one placeholder row for each layer GitHub counted, or two when it gave no count. Each is two lines of title and three of tl;dr tall.
:::
:::step apps/desktop/src/features/overview/window/stack.ts#L269-L283
Once the rows are known, their overviews are read. A row's `overview` is `null` until the tree knows whether the layer has one. `null` used to count as none, so the row fell back to its description. Now only `false` does. A `null` row is read where `isStacked` holds: the view follows a stack's overview, or its own overview names a stack. In any other view nothing is asked for it.
:::
:::step apps/desktop/src/features/overview/window/stack.ts#L373-L396
Each layer has a `LayerAsked` record of what was asked and what came. `wants` asks for a layer once for each head, and not while its answer is `waiting`. It asks once more when the tree finds an overview that wasn't `read`. With `again`, it asks for every layer that isn't waiting: each minute, and as the stack overview is shown.
:::
:::step apps/desktop/src/features/overview/main/layers.ts#L125-L148
Main keeps the overviews' refs for a minute, so a second ask would still get `none` from them. The request therefore names the layers the tree has `found`. When the kept refs lack one of those, main reads the refs again with their ETag.
:::
:::step apps/desktop/src/features/overview/window/stack.ts#L398-L436
An answer is taken only for a layer whose record is still the one this request made. Before, one layer turning out to have none changed the key for all of them, so the first answer was dropped and the rest were asked for twice. After an answer, `askLayers` runs again for any layer the tree found meanwhile.
:::
:::step apps/desktop/src/features/overview/window/stack.ts#L541-L554
When only a lower layer's overview names the stack, the view starts to follow it once that layer is read. `followStackOf` then calls `readLayers` again, for the rows the tree hasn't found.
:::
:::step apps/desktop/src/features/overview/window/StackParts.tsx#L44-L50
Until a layer's overview is read, its row is `reading` with `of: 'overview'`. With no tl;dr, it's `reading` with `of: 'description'` until its description comes.
:::
:::step packages/desktop/ui/src/overview/StackLayers.tsx#L145-L164
`useRoom` fixes the row's height from what it said first. Reading an overview holds three lines, and anything else holds one. A tl;dr said first takes the lines it needs, measured as it's drawn. What comes later fits that room: shorter text leaves it blank, and longer text is cut to it.
:::
:::

When the tab acts as another account, [`readLayers`](code:apps/desktop/src/features/overview/window/stack.ts#L341-L371) drops what the layers said and reads them again. It also deletes the view's set of descriptions asked for, so [`readLines`](code:apps/desktop/src/features/overview/window/stack.ts#L486-L489) takes no description that the account before was still reading. An account that isn't known for a moment drops nothing.

The description's line is now its first that isn't a heading, from [`firstLine`](code:apps/desktop/src/features/overview/main/layers.ts#L229-L270). This repository's template starts with the heading "Summary", which rows used to say. A `---` makes the line above it a heading, unless that line is in a list or a quote.

"Try again" reaches the stacks feature through [`lookForStackAgain`](code:apps/desktop/src/features/overview/window/stacked.ts#L92-L95), which asks main to read the stack again. When the sign-in button, "Try again" or the list goes while it has focus, [`useHandOff`](code:apps/desktop/src/features/overview/window/StackParts.tsx#L99-L108) gives focus to its block.

### Focus in the part of a block that's cut off

A [`Held`](term:Held) cuts off contents that outgrow its place. `Tab` then went to layers nobody could see. Focus that goes into the part cut off now shows the block whole, in every block of an overview.

:::code packages/desktop/ui/src/overview/hold.ts#L362-L366
:::

Code is left out, because its cursor already asks for this. So is the "Show whole block" button, which is outside the element [that listens](code:packages/desktop/ui/src/overview/hold.ts#L545-L546).

### The line that says a layer is part of a stack

`StackNotice` now takes its room from the first frame, whenever the layer's overview names a stack and the tab has an account. The line fades into it.

:::code apps/desktop/src/features/overview/window/StackParts.tsx#L214-L232
:::

A fork's overview never gets the line, so it keeps no room for it: [`Shown`](code:apps/desktop/src/features/overview/window/Shown.tsx#L514) passes what [`namedBy`](code:apps/desktop/src/features/overview/window/stack.ts#L504-L513) says, which is none for a fork.

The overview's `holdUnder` scrolled to keep the tl;dr in place, which took the byline off screen. Nothing else called it, so it's removed from [`hold.ts`](code:packages/desktop/ui/src/overview/hold.ts). The `holdUnder` in `aligner.ts` is another function.

### A run of layers

In a [run of layers](<term:run of layers>), the tree drew the top layer's row as the view's own. A run's view has no overview or viewed count, so the row lost both. [`Stack`](code:apps/desktop/src/features/stacks/window/Stack.tsx#L609-L614) now draws each row of a run from what main read. Main sends the top layer's viewed count [from GitHub's marks](code:apps/desktop/src/features/stacks/main/view.ts#L368), because `viewedOf` gets `false` for it in a run. A merged top layer has no count in a run: [`landedRow`](code:apps/desktop/src/features/stacks/main/view.ts#L302) gives `null`, as for any other merged layer.

Stepping from a run to a layer drew one frame without the [stack overview](<term:stack overview>)'s row. `keepLastTree` now [keeps that the view before the run had it](code:apps/desktop/src/features/stacks/window/Stack.tsx#L464-L470).

### A link to a whole file

A link with no line used the least scroll, which left the file's header at the foot of the diff and the file above it selected in the tree. It now goes to the top, as a file picked in the tree does. A link to lines is as before.

:::code apps/desktop/src/features/diff/window/places.ts#L282-L294
:::

### Two small shifts

- **A layer's state that wraps** starts where the title does. The gap is now at the end of the number, [with a `<wbr>` after it](code:packages/desktop/ui/src/overview/StackLayers.tsx#L216-L223).
- **The file tree's head** keeps its height as its viewed count comes, in every pull request. It grew 2 px, because [the count's line](code:packages/desktop/ui/src/FileTree.tsx#L526-L536) is taller than the title's.

## Where to look

- **What asks again for a dropped description.** After a switch of accounts, [`Listed`](code:apps/desktop/src/features/overview/window/StackParts.tsx#L162-L166) calls `readLines` again only as the stack's view or what its layers say changes, or as it's drawn anew. A layer's overview read again makes that change. Where the tree knows every layer has none, and no description had come, the reset leaves [`setSaid`](code:apps/desktop/src/features/overview/window/stack.ts#L305-L311) nothing to set. Main [sends the stack again](code:apps/desktop/src/features/stacks/main/finder.ts#L638-L652) only once it differs, so the dropped description waits for that. [The new test](code:apps/desktop/src/features/overview/window/stack.test.ts#L432-L447) has this case, and calls `readLines` itself.
- **Which views ask for a `null` row.** Answering one takes a read of every overview's ref in the repository, by [`LayerReads`](code:apps/desktop/src/features/overview/main/layers.ts#L125-L148). A view in no stack must not make it, and [`isStacked`](code:apps/desktop/src/features/overview/window/stack.ts#L280-L283) decides. It's true for a layer whose own overview names a stack, even a stack with no overview. The recordings behind [merging.spec.ts](code:apps/desktop/e2e/merging.spec.ts), [ship.spec.ts](code:apps/desktop/e2e/ship.spec.ts) and [automerge.spec.ts](code:apps/desktop/e2e/automerge.spec.ts) have no answer for that read. [A unit test](code:apps/desktop/src/features/overview/window/stack.test.ts#L321-L337) checks that a view that follows no stack's overview asks for nothing.
- **How often the refs are read.** Where `isStacked` holds, a fork's layer stays `null`, so it's asked for each minute the view is on screen. A layer the tree has found and the refs lack has them read again on every ask, whatever their age. The author's agent says it rejected reading them again for every layer they lack, because layers with no overview would each cost one more read.
- **A read of the refs already under way is shared,** [even when the tree found the layer after it started](code:apps/desktop/src/features/overview/main/layers.ts#L138-L139). Another view of the same repository can start that read. The layer is then `none` with `found` recorded, so it's next asked for within the minute, by the timer or as the stack overview is shown.
- **Focus lets go of every held block, not only Layers.** [`reachesPast`](code:packages/desktop/ui/src/overview/hold.ts#L321-L325) compares an element's bottom with the cut, so one with only its last line cut off counts. Focus set by a script counts as `Tab` does. The block then takes its full height, and what's under it moves.
- **A tl;dr that comes late is cut to one line.** When a row first says its description, [`useRoom`](code:packages/desktop/ui/src/overview/StackLayers.tsx#L155-L164) keeps one line for as long as the row is drawn. A tl;dr read after that is clamped to it, with no way to see the rest in Layers. One way there: a layer answered `none` or `unread` before Layers was drawn is read again as the tree finds it.
- **Placeholder rows aren't as tall as real ones.** The author's agent measured this with the stack held back 3 s. At 1440 px, the section under Layers stayed where it was, and the third row moved up 18 px as the list replaced the placeholders, since the second title took one line. At 720 px, real rows are 137 px and placeholders 121 px, so the second and third rows move down. In a window 900 px tall, the section under them, off screen, moved 48 px. In one 1250 px tall, the third row was cut off until `Tab` reached it. The description gives the distances, and says nothing drawn moved as the tl;drs came into the rows listed. [`design.md`](code:docs/design.md#L422-L423) says nothing under the layers moves, with no exception for what's off screen.
- **Two lines of title in a placeholder** are a trade-off the author's agent names. With one, it says, long titles made the list taller than its place, and [`Held`](term:Held) cut off the last layer.
- **The blank room** of `StackNotice` is 32 px, and stays when an overview names a stack whose own overview never comes. The author's agent says it weighed putting the line above the byline, opening it with a Collapse and holding the scroll, and that each moves or hides something.
- **A search that stopped short says "can't be found".** [`unlistedIn`](code:apps/desktop/src/features/overview/window/StackParts.tsx#L75-L79) turns a `limited` note into "The other layers can't be found.", and its test pins that. For the same note, `]s` and `v` say ["The other layers weren't found"](code:apps/desktop/src/features/stacks/window/layers.ts#L117-L138).
- **Layers says what failed only when it has no row at all.** When the layer on screen's own row is known, Layers lists that row and [gives no failure](code:apps/desktop/src/features/overview/window/StackParts.tsx#L187-L199).
- **Left open by the author's agent:** signed out, a code link in a [stack overview](<term:stack overview>) says "The stack has changed", because no stack is read. A link to lines still lands near the foot of the diff.

## How it was checked

On this commit, CI's smaller checks pass: `format`, `symlinks`, `overview`, `commitlint`, `pr-title`, `oldest-git`, `shellcheck`, `swift` and `cask-style`. So does one of the four `app` jobs, `app (2)`. `check` and the other three were still running when this was written. On the commit before, `bf8e60b1`, all of CI passed.

The last commit drops the late descriptions, tests that and two lines that had no test, and rewraps a comment. The author's agent ran these on its code, before committing it:

- **The checks before a push:** `nx affected -t lint typecheck test build`, `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks` passed.
- **Three lines undone, one at a time:** the new check in `readLines`, `landedRow`'s count and the finder's `run`. A unit test failed each time. Undoing the last two had failed none on `bf8e60b1`.

It ran no app spec on it. On the code of `bf8e60b1`, it ran:

- **App specs on macOS:** `stacked`, `stacks`, `merge-stacks`, `merging`, `ship`, `automerge` and `overview`, 34 passed, with no retries.
- **That commit's fixes undone in 15 parts,** one at a time: a unit test failed for 12 of them at first. One part's edit didn't apply, and two passed, until the agent corrected the edit and rewrote the account test. All 15 then failed one.
- **An open top layer's count and two parts of a wrapped state's place,** undone one at a time: a unit test failed for the first, and the app case for the others.
- **The app, driven** with specs not in this pull request, on a merged three-layer stack behind a slow local server: positions as it opened and Layers filled, and `Tab` to a layer that was cut off, which showed the list whole.

It ran these on earlier commits of this branch:

- **Other fixes undone one at a time,** 22 parts in all: a unit test failed each time.
- **App specs on macOS:** 20 passed in `stacked`, `stacks`, `overview`, `files` and `tree`, and 10 in the UI's `terms` and `overview`.
- **The app, driven** with REST answers 220 ms late and GraphQL ones 350 ms late, and signed out, at 1440 and 720 px, light and dark, before and after the change. Stepping from a run of layers was driven on `5e38ba2f`.

The description says an open top layer's count in a run, a fork's overview and a switch of accounts were checked by unit tests only.

New tests are in [StackParts.test.tsx](code:apps/desktop/src/features/overview/window/StackParts.test.tsx), and others are added to the tests of each file above. One app case, in [terms.spec.ts](code:packages/desktop/ui/e2e/terms.spec.ts#L119-L132), checks where a wrapped state starts. No test draws the layout of a late stack, so the measured positions come from the driven runs alone. Nothing was run for this overview.

## Glossary

- **stack overview**: the overview of a whole stack, which Lo shows in the Overview view in place of a layer's own.
- **run of layers**: neighboring layers of a stack shown as one diff, whose view isn't any one layer's.
- **Held**: a block of an overview that keeps its height as its contents change, when a new height would move what's on screen.
