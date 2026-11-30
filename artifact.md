---
format: 1
pr: 406
commit: ede729fca2404ca99b5e4329c99bbdd97ae99d85
---

## tl;dr

After a pull request merges, Lo now reads the repository's definitions on a timer: as it finds the merge, a minute later, and five minutes after the merge. Before, GitHub's `x-poll-interval: 300` held those reads back, and a term that waited for the merge still said "Joins at merge". Such a term now says "May have joined" until a read settles it, and the commands that change a term refuse while the tab's header says "Offline". Each test that starts Lo also passes Chromium's stand-in for the system's keychain itself.

## How it works

### The reads a merge calls for

A term added from a pull request waits in [`refs/lo/terms`](term:refs/lo/terms) until the repository's workflow moves it, as the pull request merges. Lo says a term didn't join only from a read made [5 minutes after the merge](code:apps/desktop/src/features/overview/main/terms.ts#L55-L59), by GitHub's clock.

The times to read at are the same as before. What changed is who acts on them. Before, they were looked at only when the overview's own read went through, every 300 s under [`x-poll-interval`](term:x-poll-interval), and `#due()` then held the definitions to the same 300 s. The definitions are read just after the overview, so at its next read they could be a moment short of 300 s old and wait for the one after. The description says the three reads came to one, up to ten minutes late.

:::figure figures/reads.svg
A merge just after the definitions were read, with `x-poll-interval: 300`. Top: the worst case before. Bottom: the reads now, at the times the description gives for its run on the replay server.

- [settles](code:apps/desktop/src/features/overview/main/terms.ts#L912-L920)
- [poll](code:apps/desktop/src/features/overview/main/terms.ts#L588-L599)
- [unsettled](code:apps/desktop/src/features/overview/window/definitions.ts#L215-L218)
:::

Now each pull request's [`TabStore`](term:TabStore) has a timer of its own. It runs only for a signed-in account, while the tab is on screen and Lo is, and once the tab has an overview to show.

:::walkthrough One merge, from found to settled
:::step apps/desktop/src/features/overview/main/index.ts#L287-L292
The tab passes the merge to its `TabStore`, with the number and GitHub's merge time. `update()` notes when Lo first had it as merged.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L912-L920
The wanted times: as found, `JOINS_SOON` (a minute) later, and 5 minutes after the merge, put on this computer's clock by how far GitHub's is `ahead`. There are none once a read has settled the merge.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L935-L962
`#arm()` sets the timer for the next wanted time that neither the timer nor any other read has covered. Each time it fires counts as one of `MERGE_READS`, whatever comes of it. It asks in the background of the [account queue](<term:account queue>), and skips the read while a failure's wait isn't over.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L588-L599
With `since`, the definitions are due whenever GitHub last gave them before that time. The floor from `x-poll-interval` holds only the last line, the regular poll, which counts from `readAt`.
:::
:::step apps/desktop/src/features/overview/main/terms.ts#L634-L648
A read sets `askedAt` as GitHub answers for the ref. An edit that Lo writes sets `readAt` alone, so it no longer counts as having read what the workflow moved.
:::
:::step apps/desktop/src/features/overview/window/definitions.ts#L215-L218
In the window, a term that still waits on a merged pull request is `unsettled` until a read settles the merge, and then `late`.
:::
:::

The overview's own reads pass `since` too. So a tab shown again reads definitions older than the last wanted time, and otherwise those older than 30 s. Before, a wanted read ignored that the tab was shown, and waited for the floor.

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

- **The floor is bypassed on purpose.** [`#due()`](code:apps/desktop/src/features/overview/main/terms.ts#L595-L598) ignores `x-poll-interval` for any read with a `since` later than the last answer. The author's agent gives the reason: the three reads follow an event, the merge, and the header governs repeated polling. `MERGE_READS` caps the timer's reads. The overview's reads, which carry `since` too, stay on their own cadence.
- **The cap is per tab.** [`#tried`](code:apps/desktop/src/features/overview/main/terms.ts#L834-L835) counts per merged pull request in one `TabStore`, and [`update()`](code:apps/desktop/src/features/overview/main/terms.ts#L866-L871) clears it when the tab's account or repository changes. A firing skipped for a failure's wait [counts too](code:apps/desktop/src/features/overview/main/terms.ts#L951-L957), so after three of them only the overview's reads are left.
- **`read()` doesn't arm the timer.** [It sets `#reads`](code:apps/desktop/src/features/overview/main/terms.ts#L886-L895), and the timer is armed as the read it starts ends. If that first read isn't due, because another tab read the definitions after this one found the merge, nothing arms the timer until the next `update()`, `show()` or change to the definitions. No test covers that case.
- **Every merged pull request gets the reads.** [`Merged`](code:apps/desktop/src/features/overview/main/terms.ts#L64-L68) holds a number and a time, and `#arm()` doesn't look at whether any term waits. Where nothing moved, each read asks only for the ref.
- **A skipped read is checked twice.** `#arm()` compares `problem.retryAt` itself, because [`Stores.failed()`](code:apps/desktop/src/features/overview/main/terms.ts#L548-L550) sets the entry's own `retryAt` to 0 when only the overview's read failed. `#due()` alone would then let the read go.
- **The glossary's tab isn't covered by the chip.** `writeRefusal()` asks `sendsOff()` only for a pull request's tab. A glossary's tab still goes by its own last read.
- **A dependency that's never read.** [`useOverviewTerms()`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L107-L137) lists `off` in its memo's dependencies so that the rows draw again. The callback doesn't use it.
- **`launches.test.ts` counts text.** It compares how often `[appFolder, ...KEYCHAIN` and a launch appear in each `*.spec.ts` and in `app.ts`. Another file, or a launch written another way, isn't counted.
- **The preload test reads inside Playwright.** [`playwrightPreload()`](code:apps/desktop/e2e/live.test.ts#L195-L202) opens `playwright-core`'s `lib/server/electron/loader.js` by its path, so an upgrade that moves the file fails the test. The author's agent says it dropped `createRequire` there because the boundaries check refuses it.

## How it was checked

Every check on this commit passed, `check` and the four `app` jobs among them. One of the two `overview` jobs was skipped.

- The author's agent ran `pnpm nx affected -t lint typecheck test build`: 47 tasks succeeded. The sync, format, generated and symlink checks passed. The boundaries check failed over `createRequire` in `live.test.ts`. After a fix there, it passed, and so did `desktop:typecheck` and the 62 unit tests in `e2e/`.
- It undid the changes one at a time, 20 in all, and ran the tests. For 19 a test failed. For the cap of three reads none did, so it added a test, which fails with the cap undone.
- It ran the settings, git, pull, tabs, offline, database, window and reading specs on a Mac: 80 passed and 1 failed. That one is a macOS-only list of menus in `tabs.spec.ts`, which lacks "View: Refresh".
- It ran the built app on the replay server, in a spec that isn't in the pull request. With `x-poll-interval: 300`, one run read the definitions 10 and 70 s after the merge and showed the term as joined. Another read them at 10, 70 and 306 s and showed it as not joined. Both runs ended as failed after printing those times. The transcript shows why for the first: the replay server had no recorded answer for a `StackRecord` request. It doesn't for the second. The two offline runs passed.
- The description says nothing was run on GitHub itself.
- I ran none of the pull request's code.

The tests for the reads are in [`terms.test.ts`](code:apps/desktop/src/features/overview/main/terms.test.ts#L325-L503), and for the refusals in [`edit.test.ts`](code:apps/desktop/src/features/overview/window/edit.test.ts#L916-L935).

## Glossary

- **account queue**: the queue main keeps for each signed-in account, in which its requests to GitHub take turns. A read in the background goes behind those a view waits on.
- **refs/lo/terms**: the Git ref in a repository that holds the definitions of its terms, as one file, `terms.json`. The terms that wait for a pull request to merge are in it too.
- **TabStore**: the class in main that follows a repository's definitions for one tab, and decides when that tab has them read.
- **x-poll-interval**: a header in which GitHub says how many seconds to wait before asking for the same thing again. For a ref, it's 300.
