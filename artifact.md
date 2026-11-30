---
format: 1
pr: 403
commit: 5e38ba2faf4dbdbb325c5c0cc6dcb0e090239b08
---

## tl;dr

As a stack's overview and layers are read from GitHub, Lo now holds the room of what's still coming, so what's under it stays where it is. Before, on a merged stack, a row in Layers showed its description's first line until its tl;dr replaced it and pushed the next section down. The line "Part of a 3-layer stack" pushed the byline off screen. The same change keeps the top layer's marks in the tree during a [run of layers](<term:run of layers>), and puts a link to a whole file at the top of the diff.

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
:::step apps/desktop/src/features/overview/window/stack.ts#L250-L264
Once the rows are known, their overviews are read. A row's `overview` is `null` until the tree knows whether the layer has one. `null` used to count as none, so the row fell back to its description. Now only `false` does. A `null` row is read where `isStacked` holds: the view follows a stack's overview, or its own overview names a stack. In any other view nothing is asked for it.
:::
:::step apps/desktop/src/features/overview/window/stack.ts#L314-L336
`readLayers` keys what it reads by `readingOf`. Where `isStacked` holds, `null` and `true` give the same key, so a row isn't read again as the tree finds its overview.
:::
:::step apps/desktop/src/features/overview/window/stack.ts#L450-L462
When only a lower layer's overview names the stack, the view starts to follow it once that layer is read. `followStackOf` then calls `readLayers` again, for the rows the tree hasn't found.
:::
:::step apps/desktop/src/features/overview/window/StackParts.tsx#L44-L50
Until a layer's overview is read, its row is `reading` with `of: 'overview'`. With no tl;dr, it's `reading` with `of: 'description'` until its description comes.
:::
:::step packages/desktop/ui/src/overview/StackLayers.tsx#L145-L164
`useRoom` fixes the row's height from what it said first. Reading an overview holds three lines, and anything else holds one. A tl;dr said first takes the lines it needs, measured as it's drawn. What comes later fits that room: shorter text leaves it blank, and longer text is cut to it.
:::
:::

The description's line is now its first that isn't a heading, from [`firstLine`](code:apps/desktop/src/features/overview/main/layers.ts#L223-L253). This repository's template starts with the heading "Summary", which rows used to say.

"Try again" reaches the stacks feature through [`lookForStackAgain`](code:apps/desktop/src/features/overview/window/stacked.ts), which asks main to read the stack again. When the sign-in button or "Try again" goes while it has focus, [`useHandOff`](code:apps/desktop/src/features/overview/window/StackParts.tsx#L99-L108) gives focus to its block.

### The line that says a layer is part of a stack

`StackNotice` now takes its room from the first frame, whenever the layer's overview names a stack and the tab has an account. The line fades into it.

:::code apps/desktop/src/features/overview/window/StackParts.tsx#L211-L229
:::

The overview's `holdUnder` scrolled to keep the tl;dr in place, which took the byline off screen. Nothing else called it, so it's removed from [`hold.ts`](code:packages/desktop/ui/src/overview/hold.ts). The `holdUnder` in `aligner.ts` is another function.

### A run of layers

In a [run of layers](<term:run of layers>), the tree drew the top layer's row as the view's own. A run's view has no overview or viewed count, so the row lost both. [`Stack`](code:apps/desktop/src/features/stacks/window/Stack.tsx#L609-L614) now draws each row of a run from what main read. Main sends the top layer's viewed count [from GitHub's marks](code:apps/desktop/src/features/stacks/main/view.ts#L363-L369), because `viewedOf` gets `false` for it in a run.

Stepping from a run to a layer drew one frame without the [stack overview](<term:stack overview>)'s row. `keepLastTree` now [keeps that the view before the run had it](code:apps/desktop/src/features/stacks/window/Stack.tsx#L464-L470).

### A link to a whole file

A link with no line used the least scroll, which left the file's header at the foot of the diff and the file above it selected in the tree. It now goes to the top, as a file picked in the tree does. A link to lines is as before.

:::code apps/desktop/src/features/diff/window/places.ts#L282-L294
:::

### Two small shifts

- **A layer's state that wraps** starts where the title does. The gap is now at the end of the number, [with a `<wbr>` after it](code:packages/desktop/ui/src/overview/StackLayers.tsx#L216-L223).
- **The file tree's head** keeps its height as its viewed count comes, in every pull request. It grew 2 px, because [the count's line](code:packages/desktop/ui/src/FileTree.tsx#L526-L536) is taller than the title's.

## Where to look

- **Which views ask for a `null` row.** Answering one takes a read of every overview's ref in the repository, by [`LayerReads`](code:apps/desktop/src/features/overview/main/layers.ts#L123-L139). A view in no stack must not make it, and [`isStacked`](code:apps/desktop/src/features/overview/window/stack.ts#L261-L264) decides. It's true for a layer whose own overview names a stack, even one with no overview. The recordings behind [merging.spec.ts](code:apps/desktop/e2e/merging.spec.ts), [ship.spec.ts](code:apps/desktop/e2e/ship.spec.ts) and [automerge.spec.ts](code:apps/desktop/e2e/automerge.spec.ts) have no answer for that read, and the author's agent's runs of these specs passed. [A unit test](code:apps/desktop/src/features/overview/window/stack.test.ts#L299-L315) checks that a view that follows no stack's overview asks for nothing.
- **How often the refs are read.** Where `isStacked` holds, a fork's layer stays `null`, so [it's asked for](code:apps/desktop/src/features/overview/window/stack.ts#L333-L336) each minute the view is on screen. Main keeps the refs for a minute, then reads them with an ETag.
- **A tl;dr that comes late is cut to one line.** When a row first says its description, [`useRoom`](code:packages/desktop/ui/src/overview/StackLayers.tsx#L155-L164) keeps one line for as long as the row is drawn. A tl;dr read after that is clamped to it, with no way to see the rest in Layers. This happens when a layer known to have no overview gets one while Layers is on screen. It also happens when the first read failed before Layers was drawn.
- **Placeholder rows aren't as tall as real ones.** The author's agent measured this with the stack held back 3 s. At 1440 px, on this commit and before, the section under Layers stayed where it was. The third row moved up 18 px as the list replaced the placeholders, since the second title took one line. At 720 px, before it first committed, each row grew 16 px, so the second and third moved down. The section under them moved 48 px, below the 900 px window. The description says nothing drawn moved as Layers filled. In those runs that holds once the rows are listed.
- **Two lines of title in a placeholder** are a trade-off the author's agent names. With one, it says, long titles made the list taller than its place, and [`Held`](term:Held) cut off the last layer.
- **The blank room** of `StackNotice` is 32 px, and stays when an overview names a stack whose own overview never comes. The agent says it weighed putting the line above the byline, opening it with a Collapse and holding the scroll, and that each moves or hides something.
- **A search that stopped short says "can't be found".** [`unlistedIn`](code:apps/desktop/src/features/overview/window/StackParts.tsx#L75-L79) turns a `limited` note into "The other layers can't be found.", and its test pins that. For the same note, `]s` and `v` say ["The other layers weren't found"](code:apps/desktop/src/features/stacks/window/layers.ts#L117-L138).
- **Layers says what failed only when it has no row at all.** When the layer on screen's own row is known, Layers lists that row and [gives no failure](code:apps/desktop/src/features/overview/window/StackParts.tsx#L187-L195).
- **A list item or quote above `---` counts as a heading** in [`firstLine`](code:apps/desktop/src/features/overview/main/layers.ts#L223-L253), since `UNDERLINE` looks only at the next line. GitHub draws a list item with a rule under it, so a description that starts that way loses its first item in Layers.
- **The merge of `main`,** this commit, conflicted in one file. #402 and this branch each gave [`opened`](code:apps/desktop/src/features/stacks/window/Stack.test.tsx#L258-L267) in `Stack.test.tsx` a parameter for a view's id. It now takes the view, its id, then the run, and both sides' tests are kept. #402 also added an effect in [`Stack`](code:apps/desktop/src/features/stacks/window/Stack.tsx#L526-L536) that brings the row of what the reader opens into sight, and the author's agent says nothing of this change depends on it.
- **Left open by the author's agent:** signed out, a code link in a [stack overview](<term:stack overview>) says "The stack has changed", because no stack is read. A link to lines still lands near the foot of the diff.

## How it was checked

On this commit, CI's smaller checks pass: formatting, `symlinks`, `overview`, `commitlint`, `pr-title`, `oldest-git`, `shellcheck`, `swift` and `cask-style`. `check` and the four `app` jobs were still running when this was written.

The author's agent ran these on this commit, with #402 merged in:

- **The checks before a push:** `nx affected -t lint typecheck test build`, `nx sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks` passed.
- **App specs on macOS:** `stacked`, `stacks`, `merge-stacks` and `merging`, 20 passed, with no retries.
- **The app, driven** with specs not in this pull request, on a merged three-layer stack: positions as it opened and filled, and stepping from a run of layers.

On the commit before the merge, `c58b5a2c`, CI passed, `check` and the four `app` jobs included. The author's agent ran these on its code, before committing it:

- **`readingOf`, `isStacked` and the second `readLayers` call in `followStackOf` undone in five parts,** one at a time: `stack.test.ts` failed each time.
- **App specs on macOS:** `merging`, `ship`, `automerge`, `stacked` and `stacks`, 32 passed, with no retries.
- **The app, driven** the same way, with 12 screenshot runs at 1440 and 720 px, light and dark, some signed out.

It ran these earlier, on `aed9d6e7` or a commit before it. `c58b5a2c` differs from `aed9d6e7` only in `stack.ts` and its test:

- **The fixes undone one at a time,** 17 in all: a unit test failed each time.
- **App specs on macOS:** 20 passed in `stacked`, `stacks`, `overview`, `files` and `tree`, and 10 in the UI's `terms` and `overview`.
- **The app, driven** with REST answers 220 ms late and GraphQL ones 350 ms late, and signed out, at 1440 and 720 px, light and dark, before and after the change.

New tests are in [StackParts.test.tsx](code:apps/desktop/src/features/overview/window/StackParts.test.tsx), and others are added to the tests of each file above. One app case, in [terms.spec.ts](code:packages/desktop/ui/e2e/terms.spec.ts#L119-L132), checks where a wrapped state starts. No test draws the layout of a late stack, so the measured positions come from the driven runs alone. Nothing was run for this overview.

## Glossary

- **stack overview**: the overview of a whole stack, which Lo shows in the Overview view in place of a layer's own.
- **run of layers**: neighboring layers of a stack shown as one diff, whose view isn't any one layer's.
- **Held**: a block of an overview that keeps its height as its contents change, when a new height would move what's on screen.
