---
format: 1
pr: 390
commit: fb19d9e0c9a6c5b76fb2eac15239730542d97099
---

## tl;dr

Accounts now show their GitHub picture wherever Lo draws one. Before, an overview's byline, a stack tree's rows, the merge queue's and four other places showed initials. `⌘K` (`Ctrl+K` on Linux) opens the command palette as well as `⌘⇧P`. The box for a pull request link has as much space under its field as over it, and a branch's name sits on the line of the text beside it.

## How it works

### Pictures

Each of those places drew `Avatar` without its picture's address. The prop was optional, so nothing said it was missing. [`image` is required now](code:packages/desktop/ui/src/Avatar.tsx#L55-L64), and it's `undefined` where there's no picture. [`FactPerson`](code:packages/desktop/ui/src/Facts.tsx#L30-L38), a stack tree's layer and the queue table's entries require one too.

The addresses are on the [image scheme](<term:image scheme>). Where only a login is known, such as for the account a confirmation acts as, [`loginImage()`](code:apps/desktop/src/window/images.ts#L56-L63) gives the address. `avatarImage()` takes the avatar's size by name now, so callers no longer keep pixel counts.

:::code apps/desktop/src/window/images.ts#L32-L63
:::

The merge queue and the stack tree know more than a login: GitHub says whether an author is a person, an organization or a bot. They didn't pass that on, and a bot's picture is its app's. `authorType` now goes from GitHub's answer to the table. No query changed, since the answers already held it.

:::walkthrough A merge queue author's picture, from GitHub to the table
:::step packages/core/github/src/merge-queue.ts#L201-L228
`entryFacts()` reads the author through `actor()`, which gives the login and the type of account. The waiting pull requests are read the same way.
:::
:::step packages/core/review/src/merge/queue.ts#L229-L246
`queueRows()` carries `authorType` to each row.
:::
:::step apps/desktop/src/features/queue/main/read.ts#L90-L104
`entryOf()` puts it in the entry that main sends the window, as `null` when the account was deleted.
:::
:::step apps/desktop/src/features/queue/window/rows.ts#L127-L140
`imageOf()` turns the login and type into the picture's address. A deleted account has none, and shows initials.
:::
:::

### `⌘K`

`keys.palette` has [`cmd+k` as its second key](code:apps/desktop/src/features/keys/keys.ts#L16-L21), so `⌘⇧P` is still the key shown. `docs/keys.md` had given `bind cmd+k keys.palette` as its example of a [keymap file](<term:keymap file>). Left alone, that line would be reported as one that "already runs" the palette. A `bind` that repeats one of the command's own keys in Lo is accepted now, as the file's key. A `bind` that repeats an earlier line in the file is still reported:

:::code packages/desktop/ui/src/commands/keymap.ts#L223-L235
:::

The example in the docs is now `bind f1 keys.palette`.

### The link box

`Palette` drew the list's padding and the field's bottom line with nothing under the field. The list now has padding only with rows, and the field has its line only with [something under it](code:packages/desktop/ui/src/Palette.tsx#L114-L116). The message under a link that isn't one, and the palette's and file finder's "no match" row, lose the same 12 px.

### Branches and small icons

[`Branch`](code:packages/desktop/ui/src/Branch.tsx#L16-L29) was an inline block that cut its own text. In a row, its name stood 1 px above the text beside it. In a sentence, the box stood on the line by its bottom edge, and the name was about 7 px high. It's an inline flex box now, with the cut on a span inside it.

[Icons 12 px wide](code:design/css/base.css#L86) were also 1 px high in text. Their `vertical-align` goes from -1px to -2px, for every such icon. A confirmation's facts have [20 px lines](code:packages/desktop/ui/src/styles.css#L941-L950), so a label is on the line of its value.

## Where to look

- **`Ctrl+K` in the comment box on Linux.** It's [the palette's there too](code:apps/desktop/src/features/keys/keys.test.ts#L115-L129), in insert mode. On macOS, `⌃K` in a field stays the field's.
- **Longer sequences that start with `⌘K`.** [`shadowed()`](code:packages/desktop/ui/src/commands/keymap.ts#L267-L282) refuses a `bind` whose first keys already run a command for anywhere. So a keymap file's `bind cmd+k cmd+o <command>`, for a command for anywhere, is now reported as blocked. `unbind cmd+k` before it lifts that. No test covers this.
- **A repeated default skips the checks below it** in `applyKeymap()`. The comment says why: the key was in effect already. The new entry goes ahead of every default and every earlier line on that key.
- **`loginImage()` reads the type from the login's end.** A login ending in `[bot]` is an app's bot, and any other is a person. The logins come from a commit's author as GitHub maps it, the repository's definitions and the accounts signed in. [`authorLogin`](code:apps/desktop/src/features/overview/contract.ts#L49) lets through both forms for the first.
- **The import from GitHub CLI asks for pictures before anything is imported.** It asks for each listed account's, [without a token](code:apps/desktop/e2e/signin.spec.ts#L296-L304). The test checks which requests carried a token, so a picture that isn't asked for at all doesn't fail it.
- **`security.spec.ts` leaves out one request.** It drops the overview author's picture, `rozed-bot?s=40`, [by its address](code:apps/desktop/e2e/security.spec.ts#L731-L747), so a token sent with that one request isn't caught there. The test's comment says why: the window hasn't always drawn that picture by then.
- **The icon change touches every 12 px icon in text,** not only the branch rows: arrows, ticks and key glyphs all move by 1 px.

## How it was checked

When this was written, the checks on this commit that had finished passed. Most of the `app` shards, and `check`, were still running.

The author's agent says it ran `pnpm nx affected -t lint typecheck test build`, `sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks`, and that all passed. It says it ran 26 Playwright specs on macOS, listed in the description, all passing on their last run. Nine of them ran again after the last change to how the queue's and the stacks' reads name an author. The transcript available for this overview has no record of these runs.

The tests that cover the change:

- The pictures: [`images.test.ts`](code:apps/desktop/src/window/images.test.ts#L36), [a byline](code:apps/desktop/src/features/overview/window/Overview.test.tsx#L377), [a queue entry](code:apps/desktop/src/features/queue/window/rows.test.ts#L129), [a stack layer](code:apps/desktop/src/features/stacks/window/Stack.test.tsx#L102) and [a confirmation's account](code:packages/desktop/ui/src/Confirmations.test.tsx#L84).
- The keys: [`keys.test.ts`](code:apps/desktop/src/features/keys/keys.test.ts#L115-L133) and the [repeated `bind`](code:packages/desktop/ui/src/commands/registry.test.ts#L561-L574).
- The box: [`open.spec.ts`](code:apps/desktop/e2e/open.spec.ts#L112-L115) checks that an empty box is as tall as its field.

The [cassettes](term:cassette) gained 13 answers for `rozed-bot`'s picture. The description says they're copies of recordings of the same picture. The derived ones were renumbered. In `app_merge_write_writer` I checked that the eight answers after the new one are the same files as before, one number later.

Before and after, from the description, in CSS px:

| | Before | After |
| --- | --- | --- |
| Link box, empty: height | 64 | 52 |
| Space over and under the link icon | 18.5, 30.5 | 18.5, 18.5 |
| Under "Not a pull request link" | 26.5 | 14.5 |
| Palette with no match: over and under the row's text | 29, 10.5 | 17, 10.5 |
| Header: baselines of the author and both branches | 61, 60, 60 | 61, 61, 61 |
| Header arrow's and revisions button's middles | 57, 56 | 57, 57 |

The author's agent says two things weren't checked. Linux ran only in CI. A person's picture in a glossary row wasn't seen in the app, since the app's tests make those people up; [a unit test](code:apps/desktop/src/features/overview/window/Glossary.test.ts#L59) covers its address. It also lists two things left as they were. The link box draws a plain figure beside an account. A login with `_`, as an Enterprise-managed user's is, gets no picture, because [`isLogin()`](code:apps/desktop/src/ipc/images.ts#L31-L46) refuses it.

## Glossary

- **Keymap file** (new): `~/.config/lo/keymap`, a file of `bind`, `unbind` and `vim` lines that change Lo's keys. Lo watches it, and reports each line it can't use.
- **Cassette** (new): a folder of requests to GitHub and the answers recorded for them, in `testing/fixtures/github`. The app's tests replay it and reach no other machine.
- **Image scheme** (new): `lo-image://`, the only addresses the window loads images from. Main fetches each image from GitHub's image hosts, and serves it once it has checked it's an image.
