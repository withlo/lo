---
format: 1
pr: 406
commit: a720cc1319a3901cbe439183cf3bcf379eb359c3
---

## tl;dr

After a pull request merges, Lo now reads the repository's definitions on a timer while a term still waits for that merge: as it finds the merge, a minute later, and five minutes after the merge. Before, GitHub's `x-poll-interval: 300` held those reads back, and such a term still said "Joins at merge". It now says "May have joined" until a read settles it. The commands that change a term refuse while the tab's header says "Offline", and each test that starts Lo passes Chromium's stand-in for the system's keychain itself.

## How it works

### The reads a merge calls for

A term added from a pull request waits in [`refs/lo/terms`](term:refs/lo/terms) until the repository's workflow moves it, as the pull request merges. Lo says a term didn't join only from a read made [5 minutes after the merge](code:apps/desktop/src/features/overview/main/terms.ts#L58-L62), by GitHub's clock.

The times to read at are the same as before. What changed is who acts on them, and for which merges. Before, they were looked at only when the overview's own read went through, every 300 s under [`x-poll-interval`](term:x-poll-interval), and `#due()` then held the definitions to the same 300 s. The definitions are read just after the overview, so at its next read they could be a moment short of 300 s old and wait for the one after. The description says the three reads came to one, up to ten minutes late.

:::figure figures/reads.svg
A merge just after the definitions were read, with `x-poll-interval: 300`. Top: the worst case before. Bottom: the reads now where a term waits and doesn't join, at the times the description gives for its run on the replay server. Once a read finds that none waits, the reads left aren't made.

- [settles](code:apps/desktop/src/features/overview/main/terms.ts#L955-L965)
- [poll](code:apps/desktop/src/features/overview/main/terms.ts#L609-L620)
- [unsettled](code:apps/desktop/src/features/overview/window/definitions.ts#L215-L218)
:::

Now each pull request's [`TabStore`](term:TabStore) has a timer of its own. It runs only for a signed-in account, while the tab is on screen and Lo is, and once the tab has an overview to show.

It also runs only where a term waits for the pull request that merged, in the definitions as last read. Main doesn't parse `terms.json`, which is untrusted. It asks the [background process](<term:background process>) with a new job, `overview.waits`, once for each file and only for a merged pull request that no read has settled.

:::walkthrough One merge, from found to settled
:::step apps/desktop/src/features/overview/main/index.ts#L288-L293
The tab passes the merge to its `TabStore`, with the number and GitHub's merge time. `update()` notes when Lo first had it as merged.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L437-L443
Whether a term waits for it. Only the account's own read counts, or an edit Lo wrote. What was kept from an earlier start doesn't, nor what GitHub gave another account. The first call for a file starts the job and answers no. The tabs that follow the definitions hear when the job has answered, and set their timers.
:::
:::step apps/desktop/src/features/overview/background/index.ts#L371-L375
The job answers with the numbers of the pull requests that terms wait for.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L955-L965
The wanted times: as found, `JOINS_SOON` (a minute) later, and 5 minutes after the merge, put on this computer's clock by how far GitHub's is `ahead`. There are none where no term waits, or once a read has settled the merge.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L980-L1007
`#arm()` sets the timer for the next wanted time that neither the timer nor any other read has covered. Each time it fires counts as one of `MERGE_READS`, whatever comes of it. It asks in the background of the [account queue](<term:account queue>), and skips the read while a failure's wait isn't over.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L926-L937
`read()`, which the overview's read calls, sets the timer too. A tab whose first read isn't due, because another tab has read the definitions since it found the merge, gets its reads this way.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L609-L620
With `since`, the definitions are due whenever GitHub last gave them before that time. The floor from `x-poll-interval` holds only the last line, the regular poll, which counts from `readAt`.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L674-L688
A read sets `askedAt` as GitHub answers for the ref. An edit that Lo writes sets `readAt` alone, so it no longer counts as having read what the workflow moved.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L215-L218
In the window, a term that still waits on a merged pull request is `unsettled` until a read settles the merge, and then `late`.
:::
:::

The overview's own reads pass `since` too, where a term waits. So a tab shown again reads definitions older than the last wanted time, and otherwise those older than 30 s. Before, a wanted read ignored that the tab was shown, and waited for the floor.

### What "May have joined" covers

[`unsettled`](code:apps/desktop/src/features/overview/window/definitions.ts#L41-L42) is a new kind of term. It's one that waited for a pull request that merged, that the definitions don't hold as last read, and that no read has settled.

| On a merged pull request | Before | Now |
| --- | --- | --- |
| Tag | Joins at merge | May have joined |
| The row's note | Joins the glossary when #N merges | May have joined the glossary when #N merged |
| The overview's top line | 1 term joins at merge | 1 term may have joined at merge |
| `i`, `d d` and "Edit term…" | Off, with no reason | Not known yet whether it joined the glossary |

The last row's reason is [`JOINED_UNKNOWN`](code:apps/desktop/src/features/overview/window/says.ts#L271-L272). It comes after the others: not signed in, definitions still being read, no push access and offline are said first.

### Offline, by the tab's own chip

`writeRefusal()` now asks `sendsOff()` first for any pull request's tab, as review and merge do. Before, it asked only while the pull request was being read as another account, and otherwise went by the definitions' last read. That read could be five minutes old. The description says `i` and `D` then opened a dialog that failed.

:::code apps/desktop/src/features/overview/window/edit.ts#L395-L409
:::

[`useOffline()`](code:apps/desktop/src/features/overview/window/hooks.ts#L58-L62) returns the same reason, for "Try again" on a change that failed.

### What tests start Lo with

The comments now say that Playwright's preload adds the stand-in for the keychain, but not to an Electron that a launch names with `executablePath`. `startLo`'s [default arguments](code:apps/desktop/e2e/app.ts#L314-L315) and the launches that left it out now pass `KEYCHAIN`. [`launches.test.ts`](code:apps/desktop/e2e/launches.test.ts#L15-L31) checks that from the specs' source.

## Where to look

- **The floor is bypassed on purpose.** [`#due()`](code:apps/desktop/src/features/overview/main/terms.ts#L616-L619) ignores `x-poll-interval` for any read with a `since` later than the last answer. The code's comment gives the reason: these reads follow the merge, not an interval. `since` is set only where a term waits, and `MERGE_READS` caps the timer's reads. The overview's reads, which carry `since` too, stay on their own cadence.
- **Whether a term waits is as old as the last read.** [`waits()`](code:apps/desktop/src/features/overview/main/terms.ts#L437-L443) goes by the file as last read, not as it was when the pull request merged. For a term someone else added after that read, the merge's reads start only once another read finds it.
- **A suggestion waits for the poll.** A merge that only suggests a change to a term gets none of these reads. [The comment](code:apps/desktop/src/features/overview/main/terms.ts#L16-L18) says why: until then the term reads as the glossary has it, "which is true, if not all that's true".
- **A job that fails counts as nothing waiting.** [`#readWaits()`](code:apps/desktop/src/features/overview/main/terms.ts#L623-L639) sets `entry.waits` to an empty set before it asks. If the job fails, that's logged, the file isn't asked about again, and only the poll is left. No test covers it.
- **A file whose bytes aren't kept leaves the old answer.** `#readWaits()` returns before it sets `entry.waits` when `file()` has no bytes, so `waits()` answers from the file before it, if there was one. Its comment says none does until the job has answered. No test covers this case either.
- **The cap is per tab.** [`#tried`](code:apps/desktop/src/features/overview/main/terms.ts#L874-L875) counts per merged pull request in one `TabStore`, and [`update()`](code:apps/desktop/src/features/overview/main/terms.ts#L906-L911) clears it when the tab's account or repository changes. A firing skipped for a failure's wait [counts too](code:apps/desktop/src/features/overview/main/terms.ts#L995-L1003), so after three of them only the overview's reads are left.
- **A skipped read is checked twice.** `#arm()` compares `problem.retryAt` itself, because [`Stores.failed()`](code:apps/desktop/src/features/overview/main/terms.ts#L569-L571) sets the entry's own `retryAt` to 0 when only the overview's read failed. `#due()` alone would then let the read go.
- **The glossary's tab isn't covered by the chip.** `writeRefusal()` asks `sendsOff()` only for a pull request's tab. A glossary's tab still goes by its own last read.
- **A dependency that's never read.** [`useOverviewTerms()`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L107-L137) lists `off` in its memo's dependencies so that the rows draw again. The callback doesn't use it.
- **`launches.test.ts` counts text.** It compares how often `[appFolder, ...KEYCHAIN` and a launch appear in each `*.spec.ts` and in `app.ts`. Another file, or a launch written another way, isn't counted.
- **The preload test reads inside Playwright.** [`playwrightPreload()`](code:apps/desktop/e2e/live.test.ts#L195-L202) opens `playwright-core`'s `lib/server/electron/loader.js` by its path, so an upgrade that moves the file fails the test.

## How it was checked

Every check on this commit passed, `check` and the four `app` jobs among them. One of the two `overview` jobs was skipped.

- On this commit, the author's agent says it ran `pnpm nx affected -t lint typecheck test build`. After a one-line type fix, it ran typecheck, lint, build and the overview's unit tests again. It says these passed, as did the sync, format, boundaries, generated and symlink checks. It also says it undid each part of this push in turn, and a test failed for each.
- The author's agent says it ran the built app on the replay server. With a term that waits, it read the definitions 10 and 70 s after the merge, and the term joined. With none that waits, it made no read in the 70 s after the merge was found. It didn't run the 5-minute read again on this commit.
- The description says an earlier run read them 10, 70 and 306 s after the merge and no more. The overview of the first commit says, from the author's agent's transcript, that its two runs of the reads ended as failed after printing those times. For one, the replay server had no recorded answer for a `StackRecord` request. Why the other failed isn't known.
- The description says the settings, git, pull, tabs, offline, database, window and reading specs ran on a Mac: 80 passed and 1 failed. That one is a macOS-only list of menus in `tabs.spec.ts`, which lacks "View: Refresh". The description says this change doesn't touch it.
- The description says nothing was run on GitHub itself.
- I ran none of the pull request's code.

The tests for the reads are in [`terms.test.ts`](code:apps/desktop/src/features/overview/main/terms.test.ts#L345-L535), with those for which merges get them [after](code:apps/desktop/src/features/overview/main/terms.test.ts#L537-L642). The job's is in [`index.test.ts`](code:apps/desktop/src/features/overview/background/index.test.ts#L480-L498). The refusals' are in [`edit.test.ts`](code:apps/desktop/src/features/overview/window/edit.test.ts#L916-L935), with the [offline ones](code:apps/desktop/src/features/overview/window/edit.test.ts#L1116-L1144).

## Glossary

- **account queue**: the queue main keeps for each signed-in account, in which its requests to GitHub take turns. A read in the background goes behind those a view waits on.
- **background process**: the process in which Lo parses what it doesn't trust, such as `terms.json`. It gets no token, no files and no network.
- **refs/lo/terms**: the Git ref in a repository that holds the definitions of its terms, as one file, `terms.json`. The terms that wait for a pull request to merge are in it too.
- **TabStore**: the class in main that follows a repository's definitions for one tab, and decides when that tab has them read.
- **x-poll-interval**: a header in which GitHub says how many seconds to wait before asking for the same thing again. For a ref, it's 300.
