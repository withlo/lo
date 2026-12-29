<!-- Written by `pnpm nx run desktop:codegen` from each feature's keys.ts in apps/desktop. Change those, not this file. -->

# Keys

Lo is keyboard first: every command has a key, but for a few done once in a while, which a control,
the app menu and the command palette reach. These are its keys as it ships, from the commands each
of its features declares. Keys are written as macOS shows them; on Linux, Ctrl takes the place of
`⌘` (see [Keys for one system](#keys-for-one-system)). A sequence's keys are pressed one after
another: `] f` is `]`, then `f`.

The commands are in 8 groups, the same in Keyboard shortcuts (`?`), the command palette and the app
menu: Go, Review, Comments, Code, View, Merge, Tabs and App. Each command's ID is what
[the keymap file](#the-keymap-file) binds keys to.

## Go

| Command                | Keys              | Where                                                                                                        | ID                       |
| ---------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------ |
| Go to top              | `g g`, `Home`     | In `threads`                                                                                                 | `comments.top`           |
| Go to bottom           | `G`, `End`        | In `threads`                                                                                                 | `comments.bottom`        |
| Page down              | `PgDn`            | In `threads`                                                                                                 | `comments.pageDown`      |
| Page up                | `PgUp`            | In `threads`                                                                                                 | `comments.pageUp`        |
| Next change            | `] c`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.nextChange`        |
| Previous change        | `[ c`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.previousChange`    |
| Next file              | `] f`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.nextFile`          |
| Previous file          | `[ f`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.previousFile`      |
| Next unviewed file     | `] e`             | In `diff` and `thread`; in code views, only in normal mode                                                   | `diff.nextUnviewed`      |
| Previous unviewed file | `[ e`             | In `diff` and `thread`; in code views, only in normal mode                                                   | `diff.previousUnviewed`  |
| Next thread            | `] t`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.nextThread`        |
| Previous thread        | `[ t`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.previousThread`    |
| Next overview note     | `] o`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.nextNote`          |
| Previous overview note | `[ o`             | In `diff` and `thread`; in code views with Vim keys on, Vim's motion                                         | `diff.previousNote`      |
| Go to moved code       | `g m`             | In `diff`; in code views, only in normal mode                                                                | `diff.otherEnd`          |
| Go to other side       | `⇥`, `⇧⇥`         | In `diff`; in code views, only in normal mode                                                                | `diff.otherSide`         |
| Next line              | `j`               | Vim's own key, in code views                                                                                 | `diff.down`              |
| Previous line          | `k`               | Vim's own key, in code views                                                                                 | `diff.up`                |
| Go to top              | `g g`             | Vim's own key, in code views                                                                                 | `diff.top`               |
| Go to bottom           | `G`               | Vim's own key, in code views                                                                                 | `diff.bottom`            |
| Select lines           | `v`               | Vim's own key, in code views                                                                                 | `diff.select`            |
| Find…                  | `/`               | Vim's own key, in code views                                                                                 | `diff.search`            |
| Next match             | `n`               | Vim's own key, in code views                                                                                 | `diff.nextMatch`         |
| Previous match         | `N`               | Vim's own key, in code views                                                                                 | `diff.previousMatch`     |
| Find…                  | `⌘F` (macOS only) | Anywhere but `menu`, `dialog`, `palette`, `merge`, `commit`, `settings`, `noMatch`, `glossary` and `welcome` | `find.open`              |
| Next match             | `⏎`               | In `find`                                                                                                    | `find.next`              |
| Previous match         | `⇧⏎`              | In `find`                                                                                                    | `find.previous`          |
| Find…                  | `/`               | In `window`, `tree`, `stack`, `threads`, `thread`, `references`, `timeline` and `overview`                   | `find.slash`             |
| Next match             | `n`               | In `window`, `tree`, `stack`, `threads`, `thread`, `references`, `timeline` and `overview`                   | `find.nextAgain`         |
| Previous match         | `N`               | In `window`, `tree`, `stack`, `threads`, `thread`, `references`, `timeline` and `overview`                   | `find.previousAgain`     |
| Show collapsed matches | `⌘⏎`              | In `find`                                                                                                    | `find.more`              |
| Close find             | `Esc`             | In `find`                                                                                                    | `find.close`             |
| Glossary               | `g l`             | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                       | `glossary.show`          |
| Next term              | `j`, `↓`          | In `glossary`                                                                                                | `glossary.down`          |
| Previous term          | `k`, `↑`          | In `glossary`                                                                                                | `glossary.up`            |
| First term             | `g g`, `Home`     | In `glossary`                                                                                                | `glossary.top`           |
| Last term              | `G`, `End`        | In `glossary`                                                                                                | `glossary.bottom`        |
| Page down              | `PgDn`            | In `glossary`                                                                                                | `glossary.pageDown`      |
| Page up                | `PgUp`            | In `glossary`                                                                                                | `glossary.pageUp`        |
| Go to view             | `Esc`             | Anywhere but `menu`, `dialog`, `palette`, `merge` and `box`; in code views, only in normal mode              | `keys.escape`            |
| Back                   | `⌃o`              | Anywhere but `box`                                                                                           | `keys.back`              |
| Forward                | `⌃i`              | Anywhere but `box`                                                                                           | `keys.forward`           |
| Stack overview         | `g s`             | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                       | `overview.showStack`     |
| Next block             | `] b`             | In `overview`                                                                                                | `overview.nextBlock`     |
| Previous block         | `[ b`             | In `overview`                                                                                                | `overview.previousBlock` |
| Go to code             | `⏎`               | In `overview`                                                                                                | `overview.follow`        |
| Next link              | `⇥`               | In `overview`                                                                                                | `overview.nextLink`      |
| Previous link          | `⇧⇥`              | In `overview`                                                                                                | `overview.previousLink`  |
| Next step              | `→`               | In `overview`                                                                                                | `overview.nextStep`      |
| Previous step          | `←`               | In `overview`                                                                                                | `overview.previousStep`  |
| Scroll down            | `j`, `↓`          | In `overview`                                                                                                | `overview.scrollDown`    |
| Scroll up              | `k`, `↑`          | In `overview`                                                                                                | `overview.scrollUp`      |
| Go to top              | `g g`, `Home`     | In `overview`                                                                                                | `overview.top`           |
| Go to bottom           | `G`, `End`        | In `overview`                                                                                                | `overview.bottom`        |
| Page down              | `PgDn`            | In `overview`                                                                                                | `overview.pageDown`      |
| Page up                | `PgUp`            | In `overview`                                                                                                | `overview.pageUp`        |
| Next layer             | `] s`             | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                       | `stacks.nextLayer`       |
| Previous layer         | `[ s`             | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                       | `stacks.previousLayer`   |
| Go to stack            | `-`               | In `tree`                                                                                                    | `stacks.focus`           |
| Go to files            | `+`               | In `stack`                                                                                                   | `stacks.files`           |
| Next layer             | `j`, `↓`          | In `stack`                                                                                                   | `stacks.down`            |
| Previous layer         | `k`, `↑`          | In `stack`                                                                                                   | `stacks.up`              |
| Show layer             | `⏎`               | In `stack`                                                                                                   | `stacks.show`            |
| Go to other view       | `\`               | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                       | `tab.otherView`          |
| Next event             | `j`, `↓`          | In `timeline`                                                                                                | `timeline.down`          |
| Previous event         | `k`, `↑`          | In `timeline`                                                                                                | `timeline.up`            |
| Go to top              | `g g`, `Home`     | In `timeline`                                                                                                | `timeline.top`           |
| Go to bottom           | `G`, `End`        | In `timeline`                                                                                                | `timeline.bottom`        |
| Page down              | `PgDn`            | In `timeline`                                                                                                | `timeline.pageDown`      |
| Page up                | `PgUp`            | In `timeline`                                                                                                | `timeline.pageUp`        |
| Next new event         | `] n`             | In `timeline`                                                                                                | `timeline.nextNew`       |
| Next link              | `⇥`               | In `timeline`                                                                                                | `timeline.nextLink`      |
| Previous link          | `⇧⇥`              | In `timeline`                                                                                                | `timeline.previousLink`  |
| Go to file…            | `⌘P`              | Anywhere but `dialog` and `palette`                                                                          | `tree.find`              |
| Changed files only     | `⇥`               | In `finder`                                                                                                  | `tree.findChanged`       |
| Open whole file        | `⌥⏎`              | In `finder`                                                                                                  | `tree.findWhole`         |
| Go to files            | `-`               | Anywhere but `menu`, `dialog`, `palette`, `box`, `tree` and `stack`; in code views, only in normal mode      | `tree.focus`             |
| Next row               | `j`, `↓`          | In `tree`                                                                                                    | `tree.down`              |
| Previous row           | `k`, `↑`          | In `tree`                                                                                                    | `tree.up`                |
| Go to top              | `g g`, `Home`     | In `tree`                                                                                                    | `tree.top`               |
| Go to bottom           | `G`, `End`        | In `tree`                                                                                                    | `tree.bottom`            |
| Page down              | `PgDn`            | In `tree`                                                                                                    | `tree.pageDown`          |
| Page up                | `PgUp`            | In `tree`                                                                                                    | `tree.pageUp`            |
| Go to code             | `l`, `→`          | In `tree`; only on a file                                                                                    | `tree.enter`             |
| Show file              | `⏎`               | In `tree`                                                                                                    | `tree.show`              |

## Review

| Command                  | Keys                                                           | Where                                                                                                     | ID                        |
| ------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------- |
| Mark viewed              | `e`                                                            | In `diff` and `thread`; in code views, only in normal mode                                                | `diff.markViewed`         |
| Expand term              | `l`, `→`                                                       | In `glossary`; only on a row                                                                              | `glossary.open`           |
| Collapse term            | `h`, `←`                                                       | In `glossary`; only on a row                                                                              | `glossary.close`          |
| Filter terms…            | `/`, `⌘F`                                                      | In `glossary`                                                                                             | `glossary.filter`         |
| Clear filter             | `⌘⌫`                                                           | In `glossary`                                                                                             | `glossary.clearFilter`    |
| New term…                | `I`                                                            | In `glossary`                                                                                             | `glossary.new`            |
| Next suggestion          | None: its control or the command palette                       | In `glossary`                                                                                             | `glossary.nextSuggestion` |
| Approve and merge…       | `⌘⇧⏎`                                                          | Anywhere but `box`, `dialog`, `palette` and `menu`                                                        | `merge.ship`              |
| Go to glossary           | None: its control or the command palette                       | In `overview`                                                                                             | `overview.goGlossary`     |
| Approve…                 | `A`                                                            | Anywhere but `menu`, `dialog`, `palette`, `box`, `merge` and `commit`; in code views, only in normal mode | `review.approve`          |
| Submit review…           | `⌘⏎`                                                           | Anywhere but `box`, `merge`, `commit`, `dialog`, `palette` and `menu`                                     | `review.submit`           |
| Convert to GitHub stack… | `g S`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                    | `stacks.convert`          |
| Edit term…               | `i`                                                            | In `overview` and `glossary`                                                                              | `terms.edit`              |
| Define…                  | `D`                                                            | In `overview`                                                                                             | `terms.define`            |
| Accept suggestion        | `a`                                                            | In `overview` and `glossary`; only on a row                                                               | `terms.accept`            |
| Dismiss suggestion       | `x`                                                            | In `overview` and `glossary`; only on a row                                                               | `terms.dismiss`           |
| Show history             | None: its control, its right-click menu or the command palette | In `overview`                                                                                             | `terms.history`           |
| Expand term              | `⏎`                                                            | In `overview` and `glossary`; only on a row                                                               | `terms.expand`            |
| Show in glossary         | None: its right-click menu or the command palette              | In `overview`                                                                                             | `terms.inGlossary`        |
| Ignore in this repo      | None: its right-click menu or the command palette              | In `overview` and `glossary`                                                                              | `terms.ignoreHere`        |
| Ignore in every repo     | None: its right-click menu or the command palette              | In `overview` and `glossary`                                                                              | `terms.ignoreAll`         |
| Delete term…             | `d d`                                                          | In `overview` and `glossary`; only on a row                                                               | `terms.remove`            |
| Mark viewed              | `e`                                                            | In `tree`                                                                                                 | `tree.markViewed`         |

## Comments

| Command                 | Keys                                                           | Where                                                                                                  | ID                         |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------- |
| Comment                 | `c`                                                            | In `diff`, `thread` and `threads`; in code views, only in normal and visual mode                       | `comments.comment`         |
| Comment now             | `C`                                                            | In `diff`, `thread` and `threads`; in code views, only in normal and visual mode                       | `comments.commentNow`      |
| Suggest change          | `s`                                                            | In `diff` and `thread`; in code views, only in normal and visual mode                                  | `comments.suggest`         |
| Comment on file         | `c`                                                            | In `tree`                                                                                              | `comments.commentOnFile`   |
| Comment on lines        | `c`                                                            | In `overview` and `file`; in code views, only in normal and visual mode                                | `comments.commentOnBlock`  |
| Comment on file         | `⏎`                                                            | In `diff`; in code views, only in normal mode                                                          | `comments.onFileInstead`   |
| Open draft              | `⏎`                                                            | In `diff` and `file`; in code views, only in normal mode; only on a draft                              | `comments.openDraft`       |
| Show thread             | `⏎`                                                            | In `diff` and `file`; in code views, only in normal mode; only on a thread                             | `comments.openThread`      |
| Close thread            | `Esc`                                                          | In `thread`                                                                                            | `comments.closeThread`     |
| Next comment            | `j`, `↓`                                                       | In `thread`                                                                                            | `comments.nextComment`     |
| Previous comment        | `k`, `↑`                                                       | In `thread`                                                                                            | `comments.previousComment` |
| Reply                   | `r`                                                            | In `diff`, `thread` and `threads`; in code views, only in normal mode                                  | `comments.reply`           |
| Resolve thread          | `x`                                                            | In `diff`, `thread` and `threads`; in code views, only in normal mode                                  | `comments.resolve`         |
| Edit comment            | `i`                                                            | In `diff`, `thread` and `threads`; in code views, only in normal mode                                  | `comments.edit`            |
| Delete comment…         | `d d`                                                          | In `diff`, `thread` and `threads`; in code views, only in normal mode                                  | `comments.remove`          |
| Discard draft           | None: its control, its right-click menu or the command palette | In `box`                                                                                               | `comments.discard`         |
| Undo discard            | None: its control or the command palette                       | Anywhere                                                                                               | `comments.undiscard`       |
| Send again              | None: its control, its right-click menu or the command palette | In `box`                                                                                               | `comments.sendAnyway`      |
| Check again             | None: its control, its right-click menu or the command palette | In `box`                                                                                               | `comments.checkAgain`      |
| Move comment to file    | None: its control, its right-click menu or the command palette | In `box`                                                                                               | `comments.moveToFile`      |
| Add line above          | `⌘⌥⇧↑`                                                         | In `box`                                                                                               | `comments.lineAbove`       |
| Remove first line       | `⌘⌥⇧↓`                                                         | In `box`                                                                                               | `comments.dropFirst`       |
| Add line below          | `⌘⌥↓`                                                          | In `box`                                                                                               | `comments.lineBelow`       |
| Remove last line        | `⌘⌥↑`                                                          | In `box`                                                                                               | `comments.dropLast`        |
| Send                    | `⌘⏎`                                                           | In `box`; the editor's own key, which the keymap file can't change                                     | `comments.send`            |
| Send the other way      | `⌥⏎`                                                           | In `box`; the editor's own key, which the keymap file can't change                                     | `comments.sendOther`       |
| Preview                 | `⌘⇧V`                                                          | In `box`; the editor's own key, which the keymap file can't change                                     | `comments.preview`         |
| Attach files…           | `⌘⇧A`                                                          | In `box`; the editor's own key, which the keymap file can't change                                     | `comments.attach`          |
| Leave INSERT mode       | `Esc`                                                          | Vim's own key, in code views                                                                           | `comments.leaveInsert`     |
| Close comment box       | `Esc`                                                          | In `box`; in code views, only in normal mode; the editor's own key, which the keymap file can't change | `comments.close`           |
| Show kept drafts        | None: its control or the command palette                       | Anywhere                                                                                               | `comments.keptDrafts`      |
| Next thread             | `j`, `↓`                                                       | In `threads`                                                                                           | `comments.nextThread`      |
| Previous thread         | `k`, `↑`                                                       | In `threads`                                                                                           | `comments.previousThread`  |
| Show in diff            | `⏎`                                                            | In `threads`                                                                                           | `comments.showThread`      |
| Next thread filter      | `f`                                                            | In `threads`                                                                                           | `comments.filterThreads`   |
| Show all threads        | `⌘⌫`                                                           | In `threads`                                                                                           | `comments.clearFilter`     |
| Collapse thread         | `z a`                                                          | In `diff`; in code views, only in normal mode; only on a thread's card                                 | `diff.toggleThread`        |
| Comment on pull request | `c`                                                            | In `timeline`                                                                                          | `timeline.comment`         |
| Edit comment            | `i`                                                            | In `timeline`                                                                                          | `timeline.editComment`     |
| Delete comment…         | `d d`                                                          | In `timeline`                                                                                          | `timeline.deleteComment`   |
| Show comment            | None: its right-click menu or the command palette              | In `timeline`                                                                                          | `timeline.showComment`     |
| Show in diff            | `⏎`                                                            | In `timeline`                                                                                          | `timeline.showInDiff`      |
| Reply                   | `r`                                                            | In `timeline`                                                                                          | `timeline.reply`           |
| Resolve thread          | `x`                                                            | In `timeline`                                                                                          | `timeline.resolveThread`   |

The comment box's editor runs these keys itself, so Lo's key engine never does: the command palette
and menus don't offer them, and neither the keymap file nor a `vim` line in it can change them. A
`bind` that names one, or would take its keys in a comment box, is reported, and an `unbind` with no
command leaves them as they are.

`⌘⏎` presses the box's filled button. In a box on a line, a file or a thread's reply it adds the
comment to your review, or, where `C` opened the box, posts it right away. In the box for a comment
on the pull request itself, which joins no review, it posts the comment; in a box that edits one of
your comments it saves the edit; and in the review summary's box it submits the review. `⌥⏎` presses
the other button: it posts a comment, or a reply, right away, outside your pending review, or adds
one to it from `C`. In a box with one button it does what `⌘⏎` does. `Esc` closes the box and keeps
the draft. With Vim keys on, `Esc` leaves insert mode first, which is Vim's, and closes the box once
it's in normal mode. In the box's preview, or on its frame, `Esc` closes it at once, from any mode.

## Code

| Command                  | Keys                                     | Where                                                                                          | ID                       |
| ------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------ |
| Show definition          | `g d`                                    | In `diff` and `file`; in code views, only in normal mode                                       | `code.definition`        |
| Show references          | `g r`                                    | In `diff`, `file` and `peek`; in code views, only in normal mode                               | `code.references`        |
| Show type                | `K`                                      | In `diff` and `file`; in code views, only in normal mode                                       | `code.type`              |
| Outline                  | `g O`                                    | In `diff` and `file`; in code views, only in normal mode                                       | `code.outline`           |
| Next definition          | `j`, `↓`                                 | In `peek`; in code views, only in normal mode                                                  | `code.nextAnswer`        |
| Previous definition      | `k`, `↑`                                 | In `peek`; in code views, only in normal mode                                                  | `code.previousAnswer`    |
| Go to definition         | `⏎`                                      | In `peek`; in code views, only in normal mode                                                  | `code.goAnswer`          |
| Close definitions        | `Esc`                                    | In `peek`; in code views, only in normal mode                                                  | `code.closePeek`         |
| Next reference           | `j`, `↓`                                 | In `references`                                                                                | `code.nextReference`     |
| Previous reference       | `k`, `↑`                                 | In `references`                                                                                | `code.previousReference` |
| Go to reference          | `⏎`                                      | In `references`                                                                                | `code.goReference`       |
| Close references         | `Esc`                                    | In `references`                                                                                | `code.closeReferences`   |
| Trust repo…              | None: its control or the command palette | Anywhere                                                                                       | `code.trust`             |
| Trust pull request…      | None: its control or the command palette | Anywhere                                                                                       | `code.trustPull`         |
| Stop trusting            | None: its control or the command palette | Anywhere                                                                                       | `code.untrust`           |
| Restart language servers | None: its control or the command palette | Anywhere                                                                                       | `code.restart`           |
| Show language server log | None: its control or the command palette | Anywhere                                                                                       | `code.log`               |
| Open whole file          | `g f`                                    | In `diff` and `thread`; in code views, only in normal mode                                     | `diff.wholeFile`         |
| Show large file          | `z a`                                    | In `file`; in code views, only in normal mode                                                  | `diff.loadWhole`         |
| Copy lines               | `y y`                                    | In `diff` and `file`; in code views, only in normal mode, or with Vim keys off, in visual mode | `diff.copyLines`         |
| Copy link to line        | `y l`                                    | In `diff` and `file`; in code views, only in normal mode                                       | `diff.copyLink`          |
| Copy path                | `y p`                                    | In `diff` and `file`; in code views, only in normal mode                                       | `diff.copyPath`          |
| Open on GitHub           | `g x`                                    | In `diff` and `file`; in code views, only in normal mode                                       | `diff.openOnGithub`      |
| Show overview note       | `⏎`                                      | In `diff`; in code views, only in normal mode; only on a note                                  | `diff.overviewNote`      |
| Show in overview         | `g o`                                    | In `diff` and `thread`                                                                         | `diff.showInOverview`    |
| Copy selected text       | `y`                                      | Vim's own key, in code views                                                                   | `diff.yank`              |
| Open whole file          | `g f`                                    | In `tree`                                                                                      | `tree.wholeFile`         |
| Copy path                | `y p`                                    | In `tree`                                                                                      | `tree.copyPath`          |
| Open on GitHub           | `g x`                                    | In `tree`                                                                                      | `tree.openOnGithub`      |

## View

| Command                          | Keys                                                           | Where                                                                                               | ID                        |
| -------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------- |
| Zoom in                          | `⌘=`, `⌘⇧=`                                                    | Anywhere                                                                                            | `app.zoomIn`              |
| Zoom out                         | `⌘-`                                                           | Anywhere                                                                                            | `app.zoomOut`             |
| Reset zoom                       | `⌘0`                                                           | Anywhere                                                                                            | `app.actualSize`          |
| Type hints                       | `g h`                                                          | In `diff` and `file`; in code views, only in normal mode                                            | `code.hints`              |
| Threads beside lines             | None: the app menu or the command palette                      | Anywhere                                                                                            | `comments.threadsBeside`  |
| Threads between lines            | None: the app menu or the command palette                      | Anywhere                                                                                            | `comments.threadsBetween` |
| Show latest                      | None: its control, its right-click menu or the command palette | In `box`                                                                                            | `comments.showLatest`     |
| Play or pause video              | `Space`                                                        | In `video`; the player's own key, which the keymap file can't change                                | `comments.playVideo`      |
| Back 5 seconds                   | `←`                                                            | In `video`; the player's own key, which the keymap file can't change                                | `comments.videoBack`      |
| Forward 5 seconds                | `→`                                                            | In `video`; the player's own key, which the keymap file can't change                                | `comments.videoForward`   |
| Show video large                 | `⏎`                                                            | In `video`; the player's own key, which the keymap file can't change                                | `comments.enlargeVideo`   |
| Close large video                | `Esc`                                                          | In `dialog`; the player's own key, which the keymap file can't change                               | `comments.closeVideo`     |
| Fill the screen with video       | `f`                                                            | In `dialog`; the player's own key, which the keymap file can't change                               | `comments.fillScreen`     |
| Diff                             | `g 2`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `diff.show`               |
| Side by side                     | None: the app menu or the command palette                      | In `diff`                                                                                           | `diff.sideBySide`         |
| Inline                           | `g i`                                                          | In `diff`; in code views, only in normal mode                                                       | `diff.inline`             |
| Hide whitespace changes          | `g w`                                                          | In `diff`; in code views, only in normal mode                                                       | `diff.whitespace`         |
| Show more unchanged lines        | `z o`                                                          | In `diff`; in code views, only in normal mode                                                       | `diff.openRun`            |
| Show all unchanged lines here    | `z O`                                                          | In `diff`; in code views, only in normal mode                                                       | `diff.openAll`            |
| Hide unchanged lines             | `z c`                                                          | In `diff`; in code views, only in normal mode                                                       | `diff.closeRun`           |
| Show all unchanged lines in file | `z R`                                                          | In `diff`; in code views, only in normal mode                                                       | `diff.openFile`           |
| Collapse file                    | `z a`                                                          | In `diff` and `thread`; in code views, only in normal mode                                          | `diff.toggleFile`         |
| Collapse file                    | `⏎`                                                            | In `diff`; in code views, only in normal mode; only on a header                                     | `diff.enterFile`          |
| Command palette                  | `⌘⇧P`, `⌘K`                                                    | Anywhere                                                                                            | `keys.palette`            |
| Overview                         | `g 1`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `overview.show`           |
| Show latest overview             | None: its right-click menu or the command palette              | Anywhere                                                                                            | `overview.loadNewer`      |
| Try again                        | None: its right-click menu or the command palette              | Anywhere                                                                                            | `overview.retry`          |
| Collapse section                 | `z a`                                                          | In `overview`                                                                                       | `overview.foldSection`    |
| Collapse in this repo            | None: its right-click menu or the command palette              | In `overview`                                                                                       | `overview.foldHere`       |
| Collapse in every repo           | None: its right-click menu or the command palette              | In `overview`                                                                                       | `overview.foldEverywhere` |
| Expand all sections              | `z R`                                                          | In `overview`                                                                                       | `overview.unfoldAll`      |
| Collapse all sections            | `z M`                                                          | In `overview`                                                                                       | `overview.foldAll`        |
| Copy prompt                      | `y a`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `overview.copyPrompt`     |
| Compare revisions…               | `g v`                                                          | Anywhere but `menu`, `dialog`, `palette`, `box` and `revisions`; in code views, only in normal mode | `revisions.picker`        |
| Next revision                    | `j`, `↓`                                                       | In `revisions`                                                                                      | `revisions.down`          |
| Previous revision                | `k`, `↑`                                                       | In `revisions`                                                                                      | `revisions.up`            |
| Set comparison end               | `Space`                                                        | In `revisions`                                                                                      | `revisions.end`           |
| Compare                          | `⏎`                                                            | In `revisions`                                                                                      | `revisions.compare`       |
| Compare since your review        | `r`                                                            | In `revisions`                                                                                      | `revisions.sinceReview`   |
| Compare since last opened        | `s`                                                            | In `revisions`                                                                                      | `revisions.sinceSeen`     |
| Compare whole pull request       | `w`                                                            | In `revisions`                                                                                      | `revisions.whole`         |
| Close revisions                  | `Esc`                                                          | In `revisions`                                                                                      | `revisions.close`         |
| Select layers                    | `v`                                                            | In `stack`                                                                                          | `stacks.choose`           |
| Show layers to here              | None: its right-click menu or the command palette              | Anywhere                                                                                            | `stacks.upTo`             |
| Stop selecting layers            | `Esc`                                                          | In `stack`                                                                                          | `stacks.cancel`           |
| Show single layer                | `Esc`                                                          | In `diff`; in code views, only in normal mode                                                       | `stacks.back`             |
| Dismiss for this stack           | None: its right-click menu or the command palette              | Anywhere                                                                                            | `stacks.dismissConvert`   |
| Offer GitHub stacks              | None: its right-click menu or the command palette              | Anywhere                                                                                            | `stacks.offerConvert`     |
| Dismiss for this layer           | None: its right-click menu or the command palette              | Anywhere                                                                                            | `stacks.dismissStart`     |
| Offer single-layer diffs         | None: its right-click menu or the command palette              | Anywhere                                                                                            | `stacks.offerStart`       |
| Left panel                       | `⌘\`                                                           | Anywhere but `dialog` and `palette`                                                                 | `tab.leftPanel`           |
| Threads panel                    | `⌘⇧\`                                                          | Anywhere but `dialog` and `palette`                                                                 | `tab.rightPanel`          |
| Code beside                      | `o`                                                            | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `tab.beside`              |
| Widen                            | `>`                                                            | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `tab.widen`               |
| Narrow                           | `<`                                                            | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `tab.narrow`              |
| Reset width                      | `=`                                                            | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `tab.resetWidth`          |
| Reset layout                     | None: the app menu or the command palette                      | Anywhere                                                                                            | `tab.resetLayout`         |
| Next view                        | `` ` ``                                                        | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `tab.nextView`            |
| Previous view                    | `~`                                                            | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `tab.previousView`        |
| Timeline                         | `g 3`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode              | `timeline.show`           |
| Expand event                     | `z a`                                                          | In `timeline`                                                                                       | `timeline.expand`         |
| Compare                          | None: its right-click menu or the command palette              | In `timeline`                                                                                       | `timeline.compare`        |
| Tree                             | None: its control or the command palette                       | In `tree`                                                                                           | `tree.asTree`             |
| Review order                     | `t`                                                            | In `tree`                                                                                           | `tree.reviewOrder`        |
| Changed files only               | `f`                                                            | In `tree`                                                                                           | `tree.changedOnly`        |
| Expand folder                    | `l`, `→`                                                       | In `tree`                                                                                           | `tree.open`               |
| Collapse folder                  | `h`, `←`                                                       | In `tree`                                                                                           | `tree.close`              |
| Expand all folders               | `z R`                                                          | In `tree`                                                                                           | `tree.openAll`            |
| Collapse all folders             | `z M`                                                          | In `tree`                                                                                           | `tree.closeAll`           |

A video's player runs its keys itself while focus is in it, before Lo's key engine: the command
palette and menus don't offer them, and the keymap file can't change them, but can give the same
keys to other commands. Every other key is the view's the video is in. Shown large, a video covers
the window, and a key that isn't its own does nothing.

## Merge

| Command                  | Keys                                              | Where                                                                                                     | ID                     |
| ------------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------- |
| Merge panel              | `m`                                               | Anywhere but `menu`, `dialog`, `palette`, `box`, `merge` and `commit`; in code views, only in normal mode | `merge.panel`          |
| Next reason              | `j`, `↓`                                          | In `merge`                                                                                                | `merge.down`           |
| Previous reason          | `k`, `↑`                                          | In `merge`                                                                                                | `merge.up`             |
| Open in browser          | `g x`                                             | In `merge`                                                                                                | `merge.open`           |
| Next merge method        | `⇥`                                               | In `merge`                                                                                                | `merge.nextMethod`     |
| Previous merge method    | `⇧⇥`                                              | In `merge`                                                                                                | `merge.previousMethod` |
| Edit commit message      | `i`                                               | In `merge`                                                                                                | `merge.edit`           |
| Next unresolved thread   | `] t`                                             | In `merge`                                                                                                | `merge.nextThread`     |
| Turn on auto-merge       | `a`                                               | In `merge`                                                                                                | `merge.autoMerge`      |
| Check merge again        | None: its right-click menu or the command palette | Anywhere but `menu`, `dialog`, `palette` and `box`                                                        | `merge.askAgain`       |
| Go to merge panel        | `Esc`                                             | In `commit`                                                                                               | `merge.leaveCommit`    |
| Merge queue              | `g q`                                             | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode                    | `queue.show`           |
| Next pull request        | `j`, `↓`                                          | In `queue`                                                                                                | `queue.down`           |
| Previous pull request    | `k`, `↑`                                          | In `queue`                                                                                                | `queue.up`             |
| Open pull request        | `⏎`                                               | In `queue`                                                                                                | `queue.open`           |
| Remove from merge queue… | `d d`                                             | In `queue` and `merge`                                                                                    | `queue.remove`         |
| Move to front…           | `J`                                               | In `queue`                                                                                                | `queue.jump`           |
| Turn off auto-merge      | `a`                                               | In `queue`                                                                                                | `queue.autoMerge`      |
| Next branch              | `⇥`                                               | In `queue`                                                                                                | `queue.nextBranch`     |
| Previous branch          | `⇧⇥`                                              | In `queue`                                                                                                | `queue.previousBranch` |
| Open on GitHub           | `g x`                                             | In `queue`                                                                                                | `queue.openOnGithub`   |

## Tabs

| Command                | Keys                                                            | Where                                                                                  | ID                      |
| ---------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------- |
| Open on GitHub         | `g x`                                                           | In `thread` and `threads`                                                              | `comments.openOnGithub` |
| Copy link              | `y l`                                                           | In `thread` and `threads`                                                              | `comments.copyLink`     |
| Open pull request…     | `⌘L`, `⌘T` (macOS only), `⌘O` (macOS only)                      | Anywhere but `dialog` and `palette`                                                    | `open.box`              |
| Paste link             | `⌘V`                                                            | In `recent`                                                                            | `open.paste`            |
| Filter pull requests…  | `/`                                                             | In `recent`                                                                            | `open.filter`           |
| Clear filter           | `⌘⌫`                                                            | In `recent`                                                                            | `open.clearFilter`      |
| Open pull request      | `⏎`                                                             | In `recent`                                                                            | `open.openRecent`       |
| Open on GitHub         | `g x`                                                           | In `recent`                                                                            | `open.openOnGithub`     |
| Next pull request      | `j`, `↓`                                                        | In `recent`                                                                            | `open.nextRecent`       |
| Previous pull request  | `k`, `↑`                                                        | In `recent`                                                                            | `open.previousRecent`   |
| Show in diff           | None: its right-click menu                                      | Anywhere                                                                               | `open.showLink`         |
| Open in browser        | None: its right-click menu                                      | Anywhere                                                                               | `open.openLink`         |
| Copy link              | None: its right-click menu                                      | Anywhere                                                                               | `open.copyLink`         |
| Open on GitHub         | `g x`                                                           | In `stack`                                                                             | `stacks.openOnGithub`   |
| Tab 1                  | `⌘1`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show1`             |
| Tab 2                  | `⌘2`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show2`             |
| Tab 3                  | `⌘3`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show3`             |
| Tab 4                  | `⌘4`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show4`             |
| Tab 5                  | `⌘5`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show5`             |
| Tab 6                  | `⌘6`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show6`             |
| Tab 7                  | `⌘7`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show7`             |
| Tab 8                  | `⌘8`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.show8`             |
| Last tab               | `⌘9`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.showLast`          |
| Next tab               | `⌘⇧]`, `⌃⇥`                                                     | Anywhere but `dialog` and `palette`                                                    | `tab.next`              |
| Previous tab           | `⌘⇧[`, `⌃⇧⇥`                                                    | Anywhere but `dialog` and `palette`                                                    | `tab.previous`          |
| Move tab left          | `⌃⇧PgUp`                                                        | Anywhere but `dialog` and `palette`                                                    | `tab.moveLeft`          |
| Move tab right         | `⌃⇧PgDn`                                                        | Anywhere but `dialog` and `palette`                                                    | `tab.moveRight`         |
| More tabs              | `⌘⇧A`                                                           | Anywhere but `dialog`, `palette` and `box`                                             | `tab.more`              |
| Open on GitHub         | `g x`                                                           | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode | `tab.openOnGithub`      |
| Copy link              | None: the app menu, its right-click menu or the command palette | Anywhere                                                                               | `tab.copyLink`          |
| Copy branch name       | None: the app menu, its right-click menu or the command palette | Anywhere                                                                               | `tab.copyBranch`        |
| Refresh                | `⌘R` (macOS only), `F5`                                         | Anywhere but `dialog` and `palette`                                                    | `tab.refresh`           |
| Show local copy folder | None: its control or the command palette                        | Anywhere                                                                               | `tab.showLocalCopy`     |
| Copy local copy path   | None: its control or the command palette                        | Anywhere                                                                               | `tab.copyLocalPath`     |
| Choose account…        | `g a`                                                           | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode | `tab.chooseAccount`     |
| Next message           | None: its control or the command palette                        | Anywhere                                                                               | `tab.nextBanner`        |
| Dismiss message        | None: its control or the command palette                        | Anywhere                                                                               | `tab.dismissBanner`     |
| Close tab              | `⌘W`                                                            | Anywhere but `dialog` and `palette`                                                    | `tab.close`             |
| Close other tabs       | None: the app menu, its right-click menu or the command palette | Anywhere                                                                               | `tab.closeOthers`       |
| Close merged tabs      | None: the app menu, its right-click menu or the command palette | Anywhere                                                                               | `tab.closeMerged`       |
| Reopen closed tab      | `⌘⇧T`                                                           | Anywhere but `dialog` and `palette`                                                    | `tab.reopen`            |
| Open on GitHub         | `g x`                                                           | In `timeline`                                                                          | `timeline.openOnGithub` |
| Copy link              | `y l`                                                           | In `timeline`                                                                          | `timeline.copyLink`     |

## App

| Command                 | Keys                                                           | Where                                                                                  | ID                            |
| ----------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------- |
| Copy sign-in code       | `y y`                                                          | In `dialog`                                                                            | `accounts.copyCode`           |
| Sign in with GitHub…    | None: its control or the command palette                       | Anywhere                                                                               | `accounts.addAccount`         |
| Sign in again           | None: its control or the command palette                       | Anywhere                                                                               | `accounts.signInAgain`        |
| Sign out…               | None: its control or the command palette                       | Anywhere                                                                               | `accounts.signOut`            |
| Open licenses           | None: its control, its right-click menu or the command palette | Anywhere                                                                               | `app.licenses`                |
| Documentation           | None: the app menu or the command palette                      | Anywhere                                                                               | `app.docs`                    |
| Report issue            | None: the app menu or the command palette                      | Anywhere                                                                               | `app.report`                  |
| Vim keys                | None: its control or the command palette                       | Anywhere                                                                               | `comments.vim`                |
| Keyboard shortcuts      | `?`                                                            | Anywhere                                                                               | `keys.help`                   |
| Show key                | `⌥⏎`                                                           | In `palette`                                                                           | `keys.showKey`                |
| Show right-click menu   | `Menu`, `⇧F10`                                                 | Anywhere but `menu`, `dialog` and `palette`                                            | `keys.menu`                   |
| Open keymap file        | `g ,`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode | `keys.openKeymap`             |
| Install `lo` command    | None: its control or the command palette                       | Anywhere                                                                               | `open.installCommand`         |
| Install overview skill  | None: its control or the command palette                       | Anywhere                                                                               | `overview.installSkill`       |
| Copy install command    | `y c`                                                          | In `settings`                                                                          | `overview.copyInstallCommand` |
| Settings                | `⌘,`                                                           | Anywhere but `dialog` and `palette`                                                    | `settings.open`               |
| Next group              | `j`                                                            | In `settings`                                                                          | `settings.nextSection`        |
| Previous group          | `k`                                                            | In `settings`                                                                          | `settings.previousSection`    |
| Search settings         | `/`, `⌘F`                                                      | In `settings` and `noMatch`                                                            | `settings.search`             |
| Clear search            | `⌘⌫`                                                           | In `noMatch`                                                                           | `settings.clearSearch`        |
| Open `settings.json`    | `g .`                                                          | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode | `settings.openFile`           |
| Show cache folder       | `g c`                                                          | In `settings`                                                                          | `settings.showCache`          |
| Check for updates       | None: its control, the app menu or the command palette         | Anywhere                                                                               | `updates.check`               |
| Update Lo               | None: its control or the command palette                       | Anywhere                                                                               | `updates.install`             |
| Restart to update       | None: its control, the app menu or the command palette         | Anywhere                                                                               | `updates.restart`             |
| Move Lo to Applications | None: its control or the command palette                       | Anywhere                                                                               | `updates.move`                |
| Hide update             | None: its control or the command palette                       | Anywhere                                                                               | `updates.later`               |
| What’s new              | None: its control, the app menu or the command palette         | Anywhere                                                                               | `updates.whatsNew`            |
| Download update         | None: its control or the command palette                       | Anywhere                                                                               | `updates.download`            |
| Copy Homebrew command   | None: its control or the command palette                       | Anywhere                                                                               | `updates.copy`                |
| Go to update            | None: its control or the command palette                       | Anywhere                                                                               | `updates.focus`               |
| Welcome to Lo           | None: its control, the app menu or the command palette         | Anywhere                                                                               | `welcome.show`                |
| Continue                | `⏎`                                                            | In `welcome`                                                                           | `welcome.continue`            |
| Back                    | `⇧⏎`                                                           | In `welcome`                                                                           | `welcome.back`                |

## Where keys apply

A key applies in a scope: the nearest part of the window around the focused element that names one,
or `window`. A key for a scope beats one for anywhere, so the same chord can mean one thing in a
comment box and another elsewhere. A key for one kind of thing, such as a review thread, applies
only while it's on one: the thread `] t` landed on, or the only one under the cursor's line. There
it beats the key for the scope, so `z a` collapses the thread it's on where its card is between
lines, and the file elsewhere.

| Scope        | What it is                                                                            |
| ------------ | ------------------------------------------------------------------------------------- |
| `window`     | Anywhere no other scope has focus: the bars around the view, and their controls.      |
| `menu`       | A menu. Only commands that name it run there, and `j` and `k` move as `↓` and `↑` do. |
| `dialog`     | A dialog, which keeps the browser's `Tab`.                                            |
| `palette`    | A palette, such as the command palette.                                               |
| `notice`     |                                                                                       |
| `diff`       | The diff, a code view.                                                                |
| `file`       | A whole file, a code view.                                                            |
| `peek`       | A peek at code elsewhere, such as a definition, a code view.                          |
| `box`        | A comment box, a code view with an insert mode.                                       |
| `references` | Named by `code`.                                                                      |
| `threads`    | Named by `comments`.                                                                  |
| `thread`     | Named by `comments`.                                                                  |
| `video`      | Named by `comments`.                                                                  |
| `find`       | Named by `find`.                                                                      |
| `glossary`   | Named by `glossary`.                                                                  |
| `merge`      | Named by `merge`.                                                                     |
| `commit`     | Named by `merge`.                                                                     |
| `recent`     | Named by `open`.                                                                      |
| `overview`   | Named by `overview`.                                                                  |
| `queue`      | Named by `queue`.                                                                     |
| `revisions`  | Named by `revisions`.                                                                 |
| `settings`   | Named by `settings`.                                                                  |
| `noMatch`    | Named by `settings`.                                                                  |
| `stack`      | Named by `stacks`.                                                                    |
| `timeline`   | Named by `timeline`.                                                                  |
| `tree`       | Named by `tree`.                                                                      |
| `finder`     | Named by `tree`.                                                                      |
| `toasts`     | Named by `updates`.                                                                   |
| `welcome`    | Named by `welcome`.                                                                   |

A key pressed in `window`, on one of the window's own controls or on nothing, goes to what's in
front: the view on screen, which takes focus where it had it last, or a dialog, menu or popover
that's open. Only the keys a control has itself stay on it, such as `Space` and `⏎`, and the arrows
on a switch, and so does a chord that means something anywhere, while nothing is open over the view.
It's the same press there: one held goes on being held. A click on the bars around the view, or on
their controls, leaves focus in the view.

Vim keys are a setting, `editor.vim`, off as Lo starts. Off, a code view has a plain caret: Lo's
keys run there as they do anywhere, and of the keys listed as Vim's own the code view runs `j`, `k`,
`g g`, `G`, `/`, `n` and `N` itself. `Esc` first ends what's selected there, a word even, or words
in a thread. A comment box is typed in from the moment it has focus, so only chords are Lo's there.
With Vim keys on, keys in a code view follow Vim's mode. In insert mode, and while Vim waits for the
rest of a command (after a count or an operator), only chords are Lo's, and other keys go to Vim,
but for the keys of Lo's commands that take a count, after a count alone in normal mode (see
[Counts](#counts)). In a text field, typing and moving through the text are the field's.

In a field that can be edited, a comment box's text among them, so are the keys that edit text,
chords too, and they run no command there but one that edits that field itself: `⌥⌫`, `⌘⌫`, `⌥⌦`,
`⌘A`, `⌘Z`, `⌘⇧Z`, `⌥←`, `⌥⇧←`, `⌥→`, `⌥⇧→`, `⌥↑`, `⌥⇧↑`, `⌥↓`, `⌥⇧↓`, `⌘←`, `⌘⇧←`, `⌘→`, `⌘⇧→`,
`⌘↑`, `⌘⇧↑`, `⌘↓`, `⌘⇧↓`, `Home`, `⇧Home`, `End`, `⇧End`, `⌃a`, `⌃⇧A`, `⌃e`, `⌃⇧E`, `⌃b`, `⌃⇧B`,
`⌃f`, `⌃⇧F`, `⌃p`, `⌃⇧P`, `⌃n`, `⌃⇧N`, `⌃h`, `⌃d`, `⌃k`, `⌃t` and `⌃o` on macOS, and
`Ctrl+Backspace`, `Ctrl+Delete`, `Ctrl+A`, `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y`, `Ctrl+←`,
`Ctrl+Shift+←`, `Ctrl+→`, `Ctrl+Shift+→`, `Ctrl+↑`, `Ctrl+Shift+↑`, `Ctrl+↓`, `Ctrl+Shift+↓`,
`Ctrl+Home`, `Ctrl+Shift+Home`, `Ctrl+End`, `Ctrl+Shift+End`, `Home`, `Shift+Home`, `End` and
`Shift+End` on Linux. A read-only field, and a code view's own text, edit nothing, so Lo's keys run
there.

A key that starts one of Lo's sequences waits for the rest, however long it takes, as Vim's own `y`
and `g` do. A key that doesn't go on with it runs nothing: both are dropped, and the status bar says
where they'd work, as `] f` works in the diff, or that they're no shortcut. In a code view with Vim
keys on, both go to Vim instead, so `y w` still yanks a word. What Vim yanks there is also copied,
and in visual mode `y` is Vim's, at once. A chord Lo runs drops the waiting key, as do `Esc`, focus
leaving, a click, by the pointer or as VoiceOver and Voice Control click, and a tab switch. A key
typed with focus nowhere in particular, rather than on a button or another control, as while a pull
request's tab is still loading, isn't dropped when Lo gives a view focus: it goes on there, if one
of the view's sequences starts with it, as if it were typed there. The status bar shows the keys
waiting, after any count, as Vim shows a command it's waiting on the rest of.

`Tab` doesn't move focus out of a scope; only dialogs and forms keep the browser's `Tab`.

## Counts

Digits typed just before a key are a count, as in Vim, for the commands that take one: `3 e` marks
three files viewed, and `1 e` one, where `e` alone clears a mark. Before any other key a count is
dropped, and the key runs once; in a code view with Vim keys on it goes on to Vim with the key, so
`3 j` still moves three lines. `Esc` drops a count and does nothing else.

| Command        | Keys     | Counts | Where                                                                                          | ID                     |
| -------------- | -------- | ------ | ---------------------------------------------------------------------------------------------- | ---------------------- |
| Mark viewed    | `e`      | files  | In `diff` and `thread`; in code views, only in normal mode                                     | `diff.markViewed`      |
| Copy lines     | `y y`    | lines  | In `diff` and `file`; in code views, only in normal mode, or with Vim keys off, in visual mode | `diff.copyLines`       |
| Next layer     | `] s`    | layers | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode         | `stacks.nextLayer`     |
| Previous layer | `[ s`    | layers | Anywhere but `menu`, `dialog`, `palette` and `box`; in code views, only in normal mode         | `stacks.previousLayer` |
| Next row       | `j`, `↓` | rows   | In `tree`                                                                                      | `tree.down`            |
| Previous row   | `k`, `↑` | rows   | In `tree`                                                                                      | `tree.up`              |
| Mark viewed    | `e`      | files  | In `tree`                                                                                      | `tree.markViewed`      |

In a code view with Vim keys on, the count is Vim's until one of these keys takes it, in normal mode
only; with them off, a code view counts as any other scope does. Elsewhere digits are a count only
in `thread` and `tree`, where a command of the scope's own takes one, and a count waits for its key
as a sequence's first key does.

## Keys for one system

On Linux, Ctrl takes the place of `⌘` in every key, and Lo shows each system its keys in its own
form: `⌘⇧P` is `Ctrl+Shift+P` on Linux. `⌃` is Ctrl on both, so Vim's `⌃o` is `Ctrl+O` on Linux.

These keys are on one system only:

| Command                 | Keys                                                            | On    | Where                                                                                                        | ID               |
| ----------------------- | --------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------ | ---------------- |
| Quit Lo                 | `Ctrl+Q`                                                        | Linux | Anywhere                                                                                                     | `app.quit`       |
| Full screen             | `F11`                                                           | Linux | Anywhere                                                                                                     | `app.fullScreen` |
| About Lo                | None: the app menu, its right-click menu or the command palette | Linux | Anywhere                                                                                                     | `app.about`      |
| Find…                   | `⌘F`                                                            | macOS | Anywhere but `menu`, `dialog`, `palette`, `merge`, `commit`, `settings`, `noMatch`, `glossary` and `welcome` | `find.open`      |
| Find…                   | `Ctrl+Shift+F`                                                  | Linux | Anywhere but `menu`, `dialog`, `palette`, `merge`, `commit`, `settings`, `noMatch`, `glossary` and `welcome` | `find.open`      |
| Show menu               | `F10`                                                           | Linux | Anywhere but `menu`, `dialog` and `palette`                                                                  | `keys.appMenu`   |
| Open pull request…      | `⌘T`, `⌘O`                                                      | macOS | Anywhere but `dialog` and `palette`                                                                          | `open.box`       |
| Refresh                 | `⌘R`                                                            | macOS | Anywhere but `dialog` and `palette`                                                                          | `tab.refresh`    |
| Move Lo to Applications | None: its control or the command palette                        | macOS | Anywhere                                                                                                     | `updates.move`   |

On Linux, in a comment box in insert mode, and in a field inside a code view such as Vim's search,
Lo never takes `Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `Ctrl+A`, `Ctrl+Z` or `Ctrl+W`: they keep their editing
meanings.

## Keys over Vim's

With Vim keys on, code views (`diff`, `file`, `peek` and `box`) run Vim, and Lo leaves Vim's keys to
it there, except these, which run Lo's command in place of Vim's key. With Vim keys off, which is
how Lo starts, they run Lo's command too:

| Keys             | Command                 | Vim's key | Where                                                                | ID                        |
| ---------------- | ----------------------- | --------- | -------------------------------------------------------------------- | ------------------------- |
| `c`              | Comment                 | `c`       | `diff`                                                               | `comments.comment`        |
| `C`              | Comment now             | `C`       | `diff`                                                               | `comments.commentNow`     |
| `s`              | Suggest change          | `s`       | `diff`                                                               | `comments.suggest`        |
| `⏎`              | Comment on file         | `⏎`       | `diff` (normal)                                                      | `comments.onFileInstead`  |
| `⏎`              | Open draft              | `⏎`       | `diff` (normal) and `file` (normal)                                  | `comments.openDraft`      |
| `⏎`              | Show thread             | `⏎`       | `diff` (normal) and `file` (normal)                                  | `comments.openThread`     |
| `r`              | Reply                   | `r`       | `diff` (normal)                                                      | `comments.reply`          |
| `x`              | Resolve thread          | `x`       | `diff` (normal)                                                      | `comments.resolve`        |
| `i`              | Edit comment            | `i`       | `diff` (normal)                                                      | `comments.edit`           |
| `d d`            | Delete comment…         | `d`       | `diff` (normal)                                                      | `comments.remove`         |
| `e`              | Mark viewed             | `e`       | `diff` (normal)                                                      | `diff.markViewed`         |
| `g i`            | Inline                  | `g i`     | `diff` (normal)                                                      | `diff.inline`             |
| `g w`            | Hide whitespace changes | `g w`     | `diff` (normal)                                                      | `diff.whitespace`         |
| `⏎`              | Collapse file           | `⏎`       | `diff` (normal)                                                      | `diff.enterFile`          |
| `y y`            | Copy lines              | `y`       | `diff` (normal) and `file` (normal)                                  | `diff.copyLines`          |
| `y l`            | Copy link to line       | `y`       | `diff` (normal) and `file` (normal)                                  | `diff.copyLink`           |
| `y p`            | Copy path               | `y`       | `diff` (normal) and `file` (normal)                                  | `diff.copyPath`           |
| `⏎`              | Show overview note      | `⏎`       | `diff` (normal)                                                      | `diff.overviewNote`       |
| `?`              | Keyboard shortcuts      | `?`       | `diff`, `file`, `peek` and `box` (normal and visual)                 | `keys.help`               |
| `⌃o`             | Back                    | `⌃o`      | `diff`, `file` and `peek`                                            | `keys.back`               |
| `⌃i`             | Forward                 | `⌃i`      | `diff`, `file` and `peek`                                            | `keys.forward`            |
| `m`              | Merge panel             | `m`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `merge.panel`             |
| `y a`            | Copy prompt             | `y`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `overview.copyPrompt`     |
| `g q`            | Merge queue             | `g q`     | `diff` (normal), `file` (normal) and `peek` (normal)                 | `queue.show`              |
| `A`              | Approve…                | `A`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `review.approve`          |
| `g v`            | Compare revisions…      | `g v`     | `diff` (normal), `file` (normal) and `peek` (normal)                 | `revisions.picker`        |
| `o`              | Code beside             | `o`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tab.beside`              |
| `>`              | Widen                   | `>`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tab.widen`               |
| `<`              | Narrow                  | `<`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tab.narrow`              |
| `=`              | Reset width             | `=`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tab.resetWidth`          |
| `` ` ``          | Next view               | `` ` ``   | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tab.nextView`            |
| `~`              | Previous view           | `~`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tab.previousView`        |
| `-`              | Go to files             | `-`       | `diff` (normal), `file` (normal) and `peek` (normal)                 | `tree.focus`              |
| `c`              | Comment on lines        | `c`       | `file`                                                               | `comments.commentOnBlock` |
| `j`              | Next definition         | `j`       | `peek` (normal)                                                      | `code.nextAnswer`         |
| `↓`              | Next definition         | `↓`       | `peek` (normal)                                                      | `code.nextAnswer`         |
| `k`              | Previous definition     | `k`       | `peek` (normal)                                                      | `code.previousAnswer`     |
| `↑`              | Previous definition     | `↑`       | `peek` (normal)                                                      | `code.previousAnswer`     |
| `⏎`              | Go to definition        | `⏎`       | `peek` (normal)                                                      | `code.goAnswer`           |
| `Ctrl+Q` (Linux) | Quit Lo                 | `Ctrl+Q`  | `diff`, `file`, `peek` and `box` (normal and visual)                 | `app.quit`                |
| `Ctrl+W` (Linux) | Close tab               | `Ctrl+W`  | `diff` (normal), `file` (normal), `peek` (normal) and `box` (normal) | `tab.close`               |
| `Ctrl+P` (Linux) | Go to file…             | `Ctrl+P`  | `diff`, `file`, `peek` and `box` (normal and visual)                 | `tree.find`               |

With Vim keys on, Vim runs Lo's motions in code views (next change, previous change, next file,
previous file, next thread, previous thread, next overview note and previous overview note) under
Lo's keys, so a count repeats them and they extend a selection in visual mode. With Vim keys off, Lo
runs them itself.

## The keymap file

Keys are remapped in `~/.config/lo/keymap` (`$XDG_CONFIG_HOME/lo/keymap` on Linux), a text file with
one change on each line:

- `bind <keys> <command>` adds keys to a command, where it applies. A line here beats Lo's own keys,
  and a later line an earlier one.
- `unbind <keys>` takes keys from every command, and `unbind <keys> <command>` from that one.
- `vim <mode> <keys> <what they do>` maps keys in code views' Vim, as Vim's `:nmap` does, both sides
  in Vim's notation (`<C-o>`, `<CR>`). The mode is `normal`, `visual` or `insert`.
- `#` starts a comment.

```
# Open the command palette with F1 as well, as some editors do.
bind f1 keys.palette
# Esc no longer goes back to the middle view.
unbind esc keys.escape
# Y yanks to the end of the line.
vim normal Y y$
```

A line that can't be read or applied is reported with its number, and the others still apply. A
`bind` doesn't apply when it names one of Vim's own keys or one of the comment box's (see Comment
box), repeats an earlier `bind`, or would keep another command's key from running: one of the two
being the start of the other where both apply. One that repeats one of Lo's own keys for the command
applies. A `bind` that would take the comment box's keys there is refused too, and an `unbind` with
no command leaves them as they are. A `vim` line can't take them either: the box's editor runs its
own keys before Vim's.

Lo watches the file, so a saved change applies within a second, with no restart, and Keyboard
shortcuts (`?`) shows the new keys and the lines Lo can't use. To open the file, use the button in
Keyboard shortcuts, the command palette or `g ,`: Lo opens it as text in your system's text editor,
writing it first, with a header of comments, if there isn't one. Opening never runs anything, so Lo
doesn't open a file that is executable, isn't a plain file (a folder, or an app a link leads to) or
is over the limit below: Keyboard shortcuts says why, and has no button. The editor is the app for
text whatever the file's name or contents, even through a link to a file named like a launcher or a
web page: on Linux, the app `xdg-mime query default text/plain` names, started with `gio launch`.
Without one of those, Lo says so and opens nothing. A link to a file in a dotfiles folder is
followed. Lo reads a file of up to 1 MB and lines of up to 1,000 characters; a longer line is
reported and skipped, and a longer file isn't read. Nothing in the file is ever run.

### Writing keys

Keys are written the same way in the keymap file and in Lo's code:

- A chord joins modifiers and a key with `+`: `cmd+shift+p`. `cmd` is `⌘` on macOS and Ctrl on
  Linux, `ctrl` is `⌃` on macOS and Ctrl on Linux, `alt` is `⌥` (Alt) and `shift` is `⇧`.
- A sequence separates its keys with spaces: `] f`, `g S`.
- A key is one character, or one of `enter`, `esc`, `tab`, `space`, `backspace`, `delete`, `up`,
  `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`, `insert`, `menu`, and `f1` to `f20`.
  `plus` is `+`.
- A lone letter's case is its key: `G` is Shift and G, as is `shift+g`.
