**Lo's design language.** These are the rules every screen in Lo follows. Find and read the part for
what you're changing before you change it. Values live in `tokens.json`; the stylesheets that use
them live in `css/`.

Lo is a desktop app for reviewing GitHub pull requests, for people who read far more code than they
write. It should look like its own product: a quiet reading room built around one accent, not the
code editor it started as.

## Principles

1. **Reading comes first.** The overview reads like a document, the diff like code, and the chrome
   stays out of the way. When in doubt, take something away.
2. **One accent, for where you are.** Powder (`lo-accent`) marks focus, the cursor, selection,
   links, the main button and the thing on screen. Nothing else is Powder.
3. **Status keeps GitHub's meanings.** Green is open, added or passing; red is closed, removed or
   failing; purple is merged or important; amber is waiting or changed. Never use these colors for
   decoration.
4. **The keyboard is discoverable.** Every action has a key and a visible control. A control shows
   its key where the key works now, and in its tooltip everywhere else.
5. **Each view is a sheet.** The overview, diff and timeline sit on the ground (`lo-bg`) with round
   top corners, set into the lighter chrome the way the mark's ball sits in its socket. Two views
   side by side are two sheets, `lo-sp-8` of chrome apart. A page that isn't a pull request and has
   no panels, as the Glossary, a merge queue and Recent pull requests, is a `Page`: no header and no
   sheet, the ground from the tab strip down with square corners, its title in its content.
6. **Show what's true.** Real code, real states, real counts. Don't fake progress, round away errors
   or hide why something can't happen.

## The mark

- Draw the mark, wordmark and lockup in `lo-mark` only: chalk (`lo-chalk`) on dark grounds, ink
  (`lo-ink`) on light ones. Never Powder, never a status color, never a gradient, glow, outline or
  shadow.
- Use the files in `brand/logo/`: `*-chalk.svg` on dark, `*-ink.svg` on light. Never redraw the mark
  in CSS or retype the wordmark.
- Inside the app, the mark appears in the welcome and on the sign-in screen, plus the places
  `brand/README.md` lists. It never appears in the tab bar, the PR header or as an icon inside the
  interface. Window titles use the name as text.
- Write the name **Lo**, capital L, wherever people read it. Lowercase `lo` only in code: the
  command, `lo://` links, file paths.
- Keep the ball's radius clear around the mark on every side. The mark is at least 16 px.

## Color

Dark (Lo Glow Dark) is the default. Every color comes from `tokens.json` through a CSS variable:
`var(--lo-bg)`, never a hex value in a component.

### Surfaces

| Token                                 | Where                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `lo-bg`                               | The ground: the middle view, every code view, the tab strip.                        |
| `lo-bg-chrome`                        | One step lighter: PR header, side panels, status bar, the active tab, file headers. |
| `lo-bg-raised`                        | Things that sit on a surface as their own object: threads, cards.                   |
| `lo-bg-overlay`                       | Popovers: hover cards, menus.                                                       |
| `lo-bg-well`                          | Inputs and segmented-control tracks set into chrome.                                |
| `lo-hover`, `lo-press`, `lo-selected` | Translucent states that work on any surface.                                        |
| `lo-current`                          | The thing on screen: the file in the diff, the layer, the step.                     |

- Separate areas with a surface step first, a hairline (`lo-border`, `lo-border-subtle`) second, and
  a shadow only on things that float (`lo-shadow-pop`, `lo-shadow-dialog`).
- Don't add a new surface color. If none of these fits, the layout is wrong.
- Light and dark carry the same number of steps. Every new tint is checked in both.
- The scrim behind a dialog (`lo-scrim`) dims the window without changing its color: in light the
  cream stays cream, and the dialog's shadow does the separating.

### Text

- `lo-fg` for primary text, `lo-fg-muted` for meta, `lo-fg-subtle` for placeholders and separators.
  All reach 4.5:1 on `lo-bg`, `lo-bg-chrome`, `lo-bg-raised` and `lo-bg-overlay` in both themes.
- The three levels read as three in both themes. Dim something with the next level down, never with
  opacity.
- `lo-fg-dim` marks unchanged files beside changed ones in the tree, and rings a switch that's off.
  Use it for nothing else.
- `lo-fg-disabled` and `lo-code-gutter` fall below 4.5:1 on purpose. Use them only for disabled
  controls and line numbers.

### The accent

- Use `lo-accent` for: the focus ring, the text cursor, selection, links, the one main button in a
  view, and what's on screen (current file, current layer, current step, the overview marker).
- Put `lo-on-accent` on Powder fills, never white or chalk directly.
- One main (`lo-btn--primary`) button per view at most.
- Don't use the accent for headings, icons at rest, borders at rest or to make something "pop".
- The on-screen tint and Powder mean "this is where you are", and nothing else.
- The focus ring answers a key. A view that opens on an item as big as a post or a file, or goes to
  one for a click, marks it with a Powder ball at its left, as the tree marks the file on screen,
  and rings it only once a key has moved there: `Timeline`'s `ringed`, and a file's header in the
  diff.

### Status, PR state and diffs

- PR state: `lo-state-open`, `-draft`, `-merged`, `-closed`, each with `-bg` and `-border`. Always
  pair the color with the state's icon and word.
- Status: `lo-success`, `lo-warning`, `lo-danger`, `lo-info`, `lo-important`, each with `-bg` and
  `-border`. A status color never appears without a word or icon that says the same thing.
  `lo-important` is GitHub's purple, for what GitHub draws as Important; it has the values of
  `lo-state-merged`, which stays a token of its own, as `lo-state-open` matches `lo-success`.
- Diff: whole lines use `lo-diff-add-bg` / `lo-diff-del-bg`; changed words inside them
  `lo-diff-add-word` / `lo-diff-del-word`; signs and gutters `lo-diff-add-fg` / `lo-diff-del-fg`.
  The grounds are translucent, since an editor draws its selection under its text, so one shows
  through them as on any other code. They're for the code's ground alone: on another they'd read as
  another color. Moved code uses the `lo-diff-moved-*` tokens, never green or red: a near-neutral
  ground, with the label over the block carrying the meaning, so it never reads as a selection.
- Selected code stays readable: every code color reaches 4.5:1 on `lo-code-selection` and on
  `lo-code-line-selected`, the ground of a comment's lines, on added, removed and moved lines too. A
  selection is a blue close to the ground's own lightness, so what shows is the color, and no code
  fades into it. Changed words are the exception: the faintest code is just under 4.5:1 on their
  ground before anything is selected.
- Syntax uses the `lo-syn-*` tokens only, named after tree-sitter captures. Parameters, comments and
  `this` are italic; nothing else is.

## Type

- **Host Grotesk** for the interface and for reading. **Fragment Mono** for code, paths, branch
  names, commit ids and keys. Ship both with the app; never load fonts from the network.
- Set text with the shorthands from `css/type.css`: `font: var(--lo-text-ui)`. Don't set font size,
  weight and line height separately.
- The interface scale is small and dense: `text-ui` (13/18) is the default, `text-small` (12/16) for
  meta and tree rows, `text-micro` (11/14) for counts and tags, `text-label` (11/14, 600, uppercase,
  `--lo-track-label`) for panel labels.
- Titles take the wordmark's weight: `text-title` (18/24, 700) for the PR title, `text-heading`
  (24/30, 800) for the welcome's step headings, with `--lo-track-tight`. What a PR title has between
  backticks is set as code.
- Reading text has its own scale: `read-body` (15/24), `read-lead` (17/27, the tl;dr), `read-h2`
  (22/28, 800), `read-h3` (16/22, 700), `read-comment` (13.5/21). Keep reading lines under
  `--lo-read-measure` (680 px). The measure is for text, not for what holds it: a code block in a
  post takes the post's whole width, set in `code-small`, in a list, a fold or an alert too, and
  only the text around it keeps to the measure. The timeline's column is up to `--lo-timeline-w`
  (856 px), so a code block of 100 columns fits beside its rail.
- Text at a comment's size is a comment's prose, wherever it shows: a comment, a review, a
  description, a comment's preview, a hover card's docs. Draw it with
  `lo-prose lo-prose--comment read-comment`, spaced as GitHub spaces a comment: nothing above its
  first block, 16 px between blocks, in a quote or an alert too, and under a heading, and 24 above a
  heading. An alert's title is 8 px over the block after it, the title of what follows rather than a
  block of its own. `lo-prose` alone is the overview's, a document with room around its sections,
  and never right for a comment.
- What a comment holds is as plain as on github.com, and no taller. A list's bullets go by its level
  in the comment, 4 px apart. A task is a checkbox, empty or ticked, in its bullet's place, with its
  words' lines under one another. A table is as wide as its words need, its headings as they're
  written. An alert is as wide as the comment. A fold is one line of the text, 28 px, with its
  chevron and what it holds on the text's edge. A word longer than its line breaks where it must.
- A column's width follows the pane it's in, never the window: size it from its own box
  (`@container`), not a media query or `vw`, since panes resize.
- Code is `--lo-code-size` on a fixed `--lo-code-line` (12.5/20) so both sides of a diff share one
  row grid.
- Use `font-variant-numeric: tabular-nums` (`.lo-num`) wherever digits line up: counts, line
  numbers, sizes, times.
- Sentence case everywhere. Uppercase only for `text-label`.

## Space, shape and depth

- Space on a 4 px grid: `lo-sp-4`, `-8`, `-12`, `-16`, `-24`, `-32`, `-48`, `-64`, with `-2` and
  `-6` for tight spots inside controls. Lay out siblings with flex or grid and `gap`.
- Rows are `lo-row-h` (24 px) in lists, `lo-code-line` (20 px) in code. Controls are `lo-control-h`
  (28 px) or `lo-control-h-sm` (22 px).
- Words that wrap, as at 200 % zoom (`window.zoom`), make what holds them taller. A row as tall as
  what's beside it, as a welcome step's heading is beside the mark, takes that as its least height
  (`min-h-40`, never `h-40`), so a heading on two lines never runs into the line under it. A field
  with its buttons on one row, as the welcome's link field, is in a row that wraps, and asks for
  `lo-field-w` (`grow basis-field-w`), with its buttons in one group that doesn't wrap: with less
  room, it has the line, and its buttons go under it together, from the row's start.
- Corners are round like the mark: `lo-r-xs` (3) keys and tags, `lo-r-sm` (6) controls and rows,
  `lo-r-md` (9) threads, cards and popovers, `lo-r-lg` (12) the sheet and dialogs, `lo-r-pill`
  segmented controls, chips and avatars.
- State is drawn with balls: an empty ring is "not yet", a filled ball is "done" or "here". The
  viewed mark, the stack rail, the overview marker, the outline and the status bar's items all use
  them. A spinner is a ball at work. Don't swap them for checkboxes or bars. A task in someone's
  Markdown is theirs, not a state of Lo's, so it's a checkbox.
- Don't add colored left-border stripes to cards, gradients, or shadows on things that don't float.

## Icons

Lo's icons come from one set, Lucide (`lucide`, ISC, pinned), drawn by `Icon` from `@lo/ui`. The
mark isn't an icon.

- `Icon` takes a `name` from `icons.ts`, the list of the Lucide icons Lo uses, and a `size`. To use
  a new icon, add its name there. Nothing else imports `lucide`, and no component writes an `<svg>`
  of its own: `lo/no-inline-icon` refuses one anywhere but `Icon`, the mark and figures, as an
  element, as markup or a data URL in a string, or as an imported file. A code view's own DOM takes
  `iconElement`.
- Four sizes, each with its stroke in pixels: 12 px at 1.25 px beside `text-micro`, `text-small` and
  in a key chip; 14 px at 1.25 px beside `text-ui`; 16 px at 1.5 px for an icon alone in a control
  and beside titles and reading text; 24 px at 1.5 px in an empty state. An icon that stands in for
  its words when a narrow row gives them up (`data-takes`) is alone in its control, so it's 16 px.
- An icon takes its text's color. Alone it's `lo-icon`, or `lo-icon-muted` for file, folder and
  secondary icons. Stroke only, round caps and joins: never filled, never two tones.
- A character the fonts don't hold is an icon. Host Grotesk and Fragment Mono have no `⌘`, `⏎`, `→`,
  `✓`, `⋯` or `↗`, and the system would draw each in another weight. `Key` draws a key's symbols and
  `Glyphs` the rest, from `glyphs.ts`, as `r1 → r3`; a code view's own DOM takes `glyphNodes`.
  `Ticks`, `Tooltip`, `Toast` and `LinkButton` draw a string they're given through `Glyphs`. In a
  flex row, put `Glyphs` in a `span`, so its string stays one run of text. `· › … –` are in both
  fonts and stay text.
- State is a ball, not an icon. Another brand's mark is that brand's own file, never redrawn.
- An icon with no words beside it names itself: `label` on `Icon` for a mark, a tooltip for a
  control.

## Controls

- Disabled dims a control. It never removes its outline. A disabled button keeps its box and its
  size: the border stays, at `lo-border-subtle`, a main button keeps a flat fill, and the label is
  `lo-fg-disabled`. A row's layout doesn't change with its state.
- A state that's a fact isn't a disabled button. "Installed" is an icon and the word in
  `lo-fg-muted`: `SetupDone`, or `done` on a `SetupItem`.
- A switch that's off keeps a ring, so its track shows on every surface in both themes, and its
  thumb is `lo-fg-muted`: a thumb in `lo-fg` is a near-black knob in light, which reads as on.
- A button at work is `busy`, not disabled: see [Waiting](#waiting).
- A control whose face doesn't say what it is, such as an icon button, names itself and its key in a
  tooltip: `hint` and `hintKeys` on `Button`, or `Tooltip` around anything else. A tooltip shows
  after 500 ms, or at once when another was just showing. The window has one listener for all of
  them (`pointed.ts`), so a control costs nothing more for having one. It never carries an error, a
  state or anything that's the only place to learn something, but where a link goes (see
  [Comments](#comments)) and exactly when "3 d ago" was (`Time`). Focus shows one only where a key
  moved it there, as `Tab` does: a control that Lo gave focus, as a trigger has it when its popover
  closes, shows its hint under the pointer alone.
- **A tooltip says more than its control.** A control whose words are all its tooltip would say,
  with no key and no reason, has none: under the pointer it reads as a second copy of the control.
  Its hint is `null` while its words show, as `CommandButton`'s is for a command with no key, and a
  segment's `tip` is while its words show; it comes back where it adds a key, a reason, or the words
  a control gave up for its icon.
- A mark with no words, such as a file's change letter or a thread count, names itself in a
  `Tooltip` with no key: "Added", "2 unresolved threads". A screen reader hears the same words, as
  the mark's `aria-label` with `role="img"`, since a tooltip is never read. A name cut short with an
  ellipsis, a path, a branch or a title, shows whole in a `Tooltip` with `cut`, which stays shut
  while the name fits. A code view's own DOM takes `data-tip` for either, and `data-tip-cut` for a
  name.
- Never the system's tooltip: no `title` on an element, which shows late, unstyled and whatever it
  holds. `lo/no-native-title` refuses one in the app and in `ui`. A component's `title`, a
  `Dialog`'s or a `Problem`'s, is its heading, not a tooltip.
- A dimmed control says why in its tooltip, in a few words with no full stop: "Offline", "Write a
  comment first". Give `Button` the reason as its `hint` while it's off, and name the reason for a
  screen reader with `aria-describedby`, since a tooltip is never read. A reason with something to
  do about it isn't a tooltip: it's a line with its button.
- A screen reader never hears a tooltip's key caps. Give `Button` the key as `aria-keyshortcuts`
  says it, in `hintShortcut` (`liveShortcut` gives it), and it sets the attribute; a sequence, which
  the attribute can't say, is described from `hintKeys`. Anything else in a `Tooltip` sets
  `aria-keyshortcuts` itself.

### Every action has a control

Keyboard first isn't keyboard only: whatever a key does, the mouse does too, from a control drawn
where the action's target is.

- **A control is its command's.** It takes its label, its key and whether it can run from the
  registry, and runs the command as the key does: `controlOf(id, target)` and
  `runControl(id, target)` in `@lo/ui/commands`. It never keeps a label or a key of its own, so it
  follows the keymap file, and while its command can't run it's dimmed with the command's reason as
  its tooltip.
- **Every command names its route.** In a feature's `keys.ts`, a command says how the mouse reaches
  it: `control` (where its control is drawn, in a few words), `menu` (a right-click menu) or `bar`
  (the app menu). The route check (`checkRoutes`) fails on a command with none. The commands still
  waiting for one are listed in `apps/desktop/src/window/commands/routes.ts`: take a command off the
  list in the change that gives it a route, and never add to it.
- **Hints are buttons.** A row of key hints, such as a panel's foot, is a `HintRow` of
  `HintButton`s: a command's label and its key, which runs the command when clicked.
  `<HintButton command="comments.showThread" target={target}>Show</HintButton>`. Give it the target
  the key would act on, and words of its own only where the command's label is too long for the row.
  A click leaves focus where it was, so the keys beside it go on working. No hint is only text.
  `HintRow` keeps the row on one line: where the hints don't fit with their key chips, it measures
  and drops the chips, and each hint gives its key in its tooltip. Never guess a width for that: a
  key is wider on Linux ("Enter") than on macOS (`⏎`).
- **A row too narrow for what it draws gives it up, in an order of its own.** A row that has to stay
  one line, such as a comment's head on its card or a comment box's head and foot, measures what
  fits with `useGiveUp(row, steps)`, as `HintRow` does, and never takes a width to give a step up
  at: names and keys are wider on one system, or for one person, than another. It marks what goes at
  each step (`data-gives`), what comes in its place, as an icon for words (`data-takes`), and what
  it must keep whole until nothing else is left to give up, such as an author's name (`data-fit`).
  What it gave up comes back as soon as there's room for it, however the room came: the window
  widened, a panel closed, what's beside it got shorter, or a face loaded late. A row as wide as
  what it draws, as one beside a spacer is, doesn't grow with the window, so `useGiveUp` also
  watches what's beside it, out to the first box as wide as its container lets it be; never fit a
  row only as it's drawn. Key chips go first; a control that gives up its words is the small
  control's square, with its words as its tooltip. What's cut short keeps `min-w-cut` at least, 48
  px or all of its words where they're shorter, so `main` isn't padded, and what can't keep that
  goes whole: the PR header gives up its branches, with "wants to merge" and the arrow, and the
  merge status its detail, never cut to a letter. What it gives up that nothing else in the row
  says, as the merge status's detail or the note's facts, is still heard (`data-heard`), as a
  given-up title is. A row fits where nothing runs past its box's end, and a part marked `data-fit`
  that cuts its own words (`truncate`) fits where they all show, to a fraction of a pixel; a group
  marked `data-fit` is measured by its box alone, as what's heard and what a part cuts lay out past
  it. Keep the room after such a group as a margin, not a padding: what a part in it draws past its
  own box shows in the padding with the group not overflowing, so it keeps what it hasn't room for.
  A group that narrows to leave room for what follows it (`min-w-0`) never runs past the row's end
  itself: what it holds spills out of it, under what follows. Mark such a group `data-fit`, whatever
  is in it, so the row gives a step up as soon as it overflows, and have it cut what it holds
  (`overflow-hidden`) for when nothing is left to give up, as a thread's head's words do. What's cut
  only at a step of its own is marked `data-cuts`, and drawn whole until the row gives up `cut`, or
  for a path's folders, `folders`. The PR header's second row gives up its branches, then why the
  revisions compared start where they do, then cuts its author's name, and never the revisions. Its
  first row gives up the key chips of "Approve…" and "Submit review…", then the merge status's
  detail, then the account's "as", then cuts its title, then gives up the status's words, which
  leave its ball with the verdict and the reasons as its tooltip, and your review's, which leave its
  mark, then the account's name, which leaves its picture with the name as its tooltip, so nothing
  overlaps them. The diff's note, there only while it says something the PR header doesn't, is
  what's compared, then Compare revisions, 16 px apart, one `HintRow`: narrow, it drops the hint's
  chips, then the hint, then the note's facts after its first `·`, last first, so "r1 → r2" never
  cuts and no two groups touch. The line under a diff whose files are all viewed is one `HintRow` as
  tall as the note, its words and then its buttons, 16 px apart: narrow, it drops the chips, then
  the buttons from the last, and keeps the first. A diff's file header gives up what follows its
  name (the counts, where a rename was, the tags), then cuts its folders, then drops them, leaving
  the name with the whole path as its tooltip, and only then cuts the name at its end; its end, from
  the threads to the `⋯`, is never cut. The bar over a file shown whole is a `HintRow`: narrow, it
  drops its chips, then its tag, then cuts its folders and drops them, then its buttons from the
  last, but Back, then its commit, and only then cuts the file's name, or what a push waits for. A
  thread's head is one line on its card and in a popover: as soon as its tags, lines and count don't
  fit, lines or none, the card's gives up its count, then Resolve's words for its icon, and the
  popover's Resolve's words, then its count, before either cuts its lines. With nothing left to give
  up, it cuts its words at their end: never under its buttons. A row that a list can have hundreds
  of, as a thread's line under a review in the timeline, takes `useGiveUpInList`, which measures
  them all together. That line's words take the room it has to spare, 48 px at least (`w-cut`). For
  that, it gives up who wrote the last reply, then "replies", then its tags, each for its mark, then
  its lines, and cuts its file's name, at its start (`cut-start`), since a name's end tells it from
  the others. Its words go last: a reader picks a comment by what it says, not by "Out of date". The
  lines under one review are a `group`: each gives up as much as the one with the least room for
  what it says.
- **A choice of two to four is one `SegmentedControl`,** never buttons or pills drawn by hand: the
  header's view switch, the Files panel's Tree and Review order, the threads' filter, a comment
  box's Write and Preview, and Settings' choices are all one. Its thumb slides to the segment
  chosen, but to one the reader didn't choose and hasn't seen coming (`jump`), which it goes to in
  one frame: a tab that goes to its timeline by itself as it opens, before its wait shows. While
  what will be chosen isn't known, as while a tab finds out whether it stays on its overview, none
  is: it never marks one it may take back. The key that steps through them follows it. It's `md` in
  the header alone, and `sm` everywhere else: a panel's toolbar, a box's head, a Settings row. While
  it can't be changed it's `disabled`, and `why` is each segment's tooltip, as the Files panel's
  "Reading files…" is; its key chip stays, dimmed with it, as a dimmed `Button`'s does, so it never
  blinks out. One segment that can't be chosen while the others can has its reason as `off`, as
  Approve has on your own pull request: it's dimmed, with that as its tooltip, and the keys pass it
  over. One with a key that goes straight to it, as each of the header's views has, gives it as its
  `keys`: its tooltip is then its name with that key. One thing on or off, as "Changed files only"
  is, stays a toggle of its own.
- **A segment can be its icon alone.** Where a `SegmentedControl` has to narrow, as a comment box's
  Write and Preview do, each segment's label holds its icon and its words, the words marked as a row
  that gives up marks them (`data-gives`). Give the segment its `name`, which a screen reader hears
  whichever it shows, and its `tip`: its words as its tooltip while it's its icon alone, and `null`
  while its words show.
- **A command with nothing to say refuses with an empty reason.** A command only some controls
  offer, such as one of a box's notes, gives `''` from `enabled` where none offers it: a key bound
  to it then does nothing, and nothing says so. So does Go to view with focus already where the
  middle view puts it and nothing there to close: each middle view says where its focus goes
  (`holds`) and what `Esc` closes there (`escape`), without closing it. Any other with a key gives a
  reason. Where its label, dimmed, says it all, as Back's does with nowhere to go, it's declared
  `why: 'key'`: its key gives the reason, and its menu row and controls dim with none. One asked for
  on something it doesn't act on needs none of its own: the command engine says what to go to first,
  from its `targets`. The palette and keyboard shortcuts' "Here" leave out a command that refuses,
  so a command that can't act where it's asked refuses from `enabled`, not only in `run`, and
  neither lists it: a tab by its place with no tab there, or with that tab on screen; `j` in Recent
  with no rows; Open pull request with none highlighted. Only what Lo can't know until the command
  runs, as whether the clipboard holds a link, is left to `run` to say.
- **Anything with a right-click menu has a `⋯` button.** `MoreButton` goes inside the element whose
  right-click opens the menu, at the end of its row (before a chevron that opens or closes the row,
  as on a thread's card), and opens that same menu under itself (`openMenuUnder`), so the two can
  never list different things. It's named "More actions", or "More actions for retry.ts" (`label`)
  where a row has several. On a card or row a list repeats, as a post or an event in the timeline, a
  thread's card or a comment in it, a file's header in a diff, or a row of the merge queue, it's
  `shy`: it keeps its room, and shows only on the one under the pointer, the one the keyboard is on
  (`data-shy-scope`, with `data-focused` as for a chip) or has focus in, and while its menu is open,
  coming and going in a Tint. `Tab` still stops at it, and shows it. A scope inside another shows
  its own only while it's shown itself: the card under the pointer shows its head's `⋯`, and not
  every comment's. A tab in the strip and the PR header have none: what their menu does is in the
  File menu too, or done by dragging the tab. A link in a line of text has a menu and no `⋯`, which
  would take room in the line: a press follows it, and its menu, the same everywhere (`LinkMenu`),
  has its page's address.
- **A menu a key opens highlights its first action that can be done,** past the dimmed ones, so `⏎`
  runs it at once: `⏎` or Space on its `⋯` (`pressedByKey`), `Menu` or `⇧F10`. Of several to choose
  from, as accounts are, it's the first that can be chosen and isn't in use, else the one in use,
  and never a command under one. One the pointer opens highlights nothing. Only a fresh press
  chooses: the `⏎` held since it opened the menu does nothing in it.
- **A card or row a list repeats shows only what most readers come to it for.** Its other actions,
  as a comment's Edit and Delete, or a queued pull request's Move to front and Remove, are in its
  menu, each with its key, and not buttons or hints on every one of them: a thread's card keeps
  Reply and Resolve, and a force-push in the timeline its "Compare".
- **A control a code view draws** in its own DOM, where React doesn't reach, carries its command's
  id in `data-command`. The view runs the command on the line or file the control is drawn at, and
  gives it the tooltip a `Button` would have: the command's label and key, or why it can't run.
  `data-tip` holds other words where the control's state changes what a click does.

## Motion

Lo moves fast. A move shows what changed and is over; only the mark's own animations take their
time.

- Anything that appears, leaves or changes size uses one of these moves, but a pane's width, which
  never animates (see [The window](#the-window)).
- Exits are faster than entrances.
- What a press brings is on screen in the next frame, though it's still coming in. A transition's
  own first frame shows only what was there before it, so a Pop and a Sheet are a frame in as
  they're first painted (`--move-ahead`). One with an anchor comes a frame later, once it's placed.
- Nothing waits on an animation. Input is live from the first frame. A popup gives focus back, and
  runs what was chosen, as it starts to leave, not once it has faded. A key pressed again cancels
  the last move and never queues behind it.
- The theme changes in one frame across the window, with no fade: `setTheme` from `@lo/ui` holds
  every transition off for the frame that draws the new colors.

| Move  | What it's for                                                                                      | Runs                 | How to use it                                                                    |
| ----- | -------------------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------- |
| Tint  | Hover, press and selection: a color changes, and nothing else.                                     | 90 ms                | `move-tint`. `Button`, `Switch` and `SegmentedControl` have it.                  |
| Pop   | A menu, popover, tooltip, palette or find bar fades in over 4 px from its anchor's side.           | 90 ms in, 90 ms out  | `Popover`, `ContextMenu`, `Tooltip`, `Palette`, `FindBar`, `Dialog` with `over`. |
| Sheet | A dialog fades in and rises 8 px, as its scrim fades in.                                           | 160 ms in, 90 ms out | `Dialog`.                                                                        |
| Open  | Something in the flow takes its height and fades in: a thread, a reply, a banner, a fold, a toast. | 160 ms in, 90 ms out | `Collapse`.                                                                      |
| Slide | Something that stays on screen goes from one place to another: a thumb, a video shown large.       | 160 ms               | `move-slide`. `SegmentedControl`, `Switch` and `Video` have it.                  |
| Swap  | What replaces something in the same box fades in over it: a skeleton's content, a newer diff.      | 90 ms                | `Swap`.                                                                          |
| Land  | Where a jump ended. The scroll is instant, and the target takes a tint that fades.                 | 260 ms               | `reveal()`, or `land()` for a target already in view.                            |
| Fill  | A dot in the header fills from a ring of its color: a merge that lands, an overview that comes.    | 260 ms               | `move-fill`. `MergeStatus` has it, with `landed`.                                |

- Three durations: `--lo-dur-fast` (90 ms), `--lo-dur` (160 ms), `--lo-dur-slow` (260 ms). Nothing
  in the interface runs longer.
- Three curves, the brand's: `--lo-ease-out` for what arrives, `--lo-ease-in` for what leaves,
  `--lo-ease-in-out` for what goes from one place to another.
- The moves are the `move-*` utilities in `packages/desktop/ui/src/styles.css`. Use a move through
  its component where it has one. Don't write a transition or a keyframe in a feature.

### Using the moves

- **`Collapse`** (`open`, `appear`, `onGone`, `className`) draws nothing while closed and keeps what
  it held until it has gone, so render
  `<Collapse open={error !== undefined}>{error && <Callout … />}</Collapse>` and nothing more.
  What's already open when its view first draws doesn't move unless `appear` is set. Opened again
  before it has gone, it turns back from where it is. `onGone` fires once it has left the page,
  after its move, unlike a popup's `onClosed`, which fires as the popup starts to leave.
- **`Swap`** (`id`, `className`) is one box whose content fades in when `id` changes:
  `<Swap id={loaded ? 'diff' : 'loading'}>…</Swap>`. What's there when it first draws doesn't move.
  It draws its content anew for each `id`. Content that must not be drawn anew, such as a code view
  or middle views kept drawn while hidden, goes in a layer of its own over what it replaces: drawn
  unseen (`opacity-0`, `pointer-events-none`, not `inert`, so it can take focus and keys meanwhile)
  until it's laid out, then `swapIn(layer)`, while the last layer stays drawn under it, `inert`,
  until the move has run (`whenSettled`). So no frame shows the box empty. Never fade a box in over
  nothing where something was drawn: a box fading in from nothing shows the ground for most of the
  move. A layer is laid out a frame after it's drawn, once it shows no `Loading` (`loadingIn`); one
  that still does when a wait would show it (`LOADING_DELAY_MS`) comes then, with its wait, so
  nothing is held longer. The diff's code views work this way, and so does the switch between a
  tab's middle views, but for the move: the next is shown whole, and the last hidden, in one frame.
  Never put `move-swap` on an element yourself.
- **`reveal(element, { block })`** brings an element into view by scrolling its own pane and nothing
  else. Use it in place of `scrollIntoView`, which scrolls the window's shell too. A jump (`start`,
  `center`, `end`) lands; keeping a cursor in view (`nearest`, the default) doesn't. An element
  under a pinned header sets `scroll-margin-top` to the header's height. A key that moves a cursor
  brings its row into view. A click only moves the cursor: what was clicked, or selected in, stays
  where it is, so a row taller than its pane never jumps to its top.
- **`land(element)`** marks a target that's already in view. One target shows at a time, so a held
  key moves the tint and never stacks it. A view that draws its own rows, such as a code view, puts
  `LAND_CLASS` on the row itself.

### Reduce Motion

One switch turns every move off: popups, heights and tints change at once, and the mark is still.

- It follows the system's setting by default, or `motion.reduce` in Settings › Appearance, except in
  tests, which start the window with every move off and keep it so.
  `setMotion('reduce' | 'full' | 'system')` from `@lo/ui` sets it for the window, by writing
  `data-lo-motion` on `<html>`, which `css/base.css` reads.
- The stylesheet reaches every transition and animation. Anything that moves from a script asks
  `motionReduced()` (in a component, `useMotionReduced()`) and shows where it would have ended.
- Off, a transition takes no time and never ends, since it never starts. Wait for a move with
  `whenSettled()`, not for `transitionend`.

### The mark's animations

`LogoMotion` plays the three animations in `brand/motion/motion.json`, drawn from the brand's own
keys in `lo-mark`, so chalk on dark and ink on light with nothing to set.

| `play`   | When                                                 | Size                   | Length      |
| -------- | ---------------------------------------------------- | ---------------------- | ----------- |
| `unmeld` | The first step of the welcome.                       | 96 px (`size-mark-lg`) | 1.4 s, once |
| `meld`   | A view with nothing to draw yet. `Loading` shows it. | 48 px                  | 2.8 s, loop |
| `kiss`   | Something is done: an approval, a merge that landed. | 40 px                  | 1.2 s, once |

It never holds anything up: what it marks has already happened, and what it waits for shows the
moment it comes. Each plays once and rests as the mark, calling `onDone`. To play one again, give it
a new `key`.

The welcome is where the mark's moves live: Unmeld on its first step, and Kiss beside the heading of
its last, as the step appears. Where one would play again on a step the reader comes back to, draw
`Mark` instead.

## Waiting

Lo waits in three ways. Use the first that fits, and never two for one wait. Never replace drawn
content with a wait: what's drawn stays until what replaces it is ready and laid out, marked as at
work where it says so (a `Spinner` in its bar), and takes no input; then the new content takes its
place in one Swap, over it, and whatever else says what it shows (a bar's line, a list beside it)
changes in the same frame. One of a tab's middle views takes another's place with no Swap, since the
text of both would show at once.

| When                                 | What shows                                                                                                                                        | Component                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| A whole view has nothing to draw yet | The meld loop over one line that names the wait. Nothing for the first 300 ms, so a quick load shows nothing. After 8 s, what's slow, and Cancel. | `Loading`                               |
| The view's shape is known            | Blocks laid out as the content will be, which the content replaces in one Swap. Nothing for the first 300 ms, as for `Loading`.                   | `Skeleton`s in `Skeletons`, in a `Swap` |
| A control is doing its work          | The control keeps its width, its fill and focus, and reads its verb beside a turning ring: "Merging…".                                            | `busy` and `working` on `Button`        |

- `Loading` takes `status` ("Fetching diff…"), and optionally `slow`, `onCancel` and `cancelKeys`.
  It fills the view it's in. A wait that several views draw in turn, as a tab's opening is, looks
  like one `Loading`: each takes the wait's `since`, so the mark goes on turning, and the line it
  showed last (`before`), which its own line swaps in over. `onLine` says each line as it shows, for
  the next view's `before`. So a switch from a view that only waits holds nothing: the next view
  takes the wait over at once, and the one that gave it up draws only its wait until it's gone.
  `Loading` centers its mark in its box; where the box moves under the wait, as a view's bar or a
  banner comes above it, the caller holds the mark where it came on screen (a tab's placeholder
  does).
- `Skeleton` is the `skeleton` utility on a block. Give each the size of what it stands for, and lay
  them out as the content will be, at its heights, with its rows' insets, markers and frames
  (`TimelineSkeleton`, `ThreadListSkeleton`, `OverviewSkeleton`, `QueueTableSkeleton`). Lay out
  enough to fill the view in a window 1000 px tall, not a screenful's start, and have the view cut
  them off at its foot: a wait never scrolls. Put them in `Skeletons`, which names the wait to a
  screen reader and shows nothing for the wait's first 300 ms, then the skeletons in one Swap; a
  switch to a view showing it holds what that view replaces, as for `Loading`. In a tab's middle,
  give them to `MiddlePlaceholder` as its `skeleton`, which carries the tab's wait: once GitHub
  hasn't answered for eight seconds, the mark takes the skeletons' place to say so and offer Cancel,
  as `Loading` does.
- Skeletons say what's coming, so show them only once it's known to come. A view that may turn out
  to have nothing to show and give way to another, as the overview does while a tab finds out
  whether there is one, waits as `Loading`, over a line that doesn't name it. Once the reader picks
  it meanwhile, the line names it: "Fetching overview…".
- A view that shows `Loading` or skeletons sets `aria-busy` on its own box until its content is in,
  so a screen reader waits for the content rather than reading the wait.
- Pass `busy={false}` to a button that can be busy, not nothing, and its `working` too, so it holds
  room for both and doesn't change width. A busy button is `aria-busy`, takes no press and isn't
  greyed. Without a `working`, it shows its label beside the ring, so it keeps its name.
- `working` is a node, for a button that can be its icon alone: give its words the same mark its
  label's have (`data-gives` in a row that gives up, see `useGiveUp`), so as its icon the ring takes
  the icon's place and no words come back with it, as Resolve in a narrow thread popover's head
  does.
- It's as wide as the wider of its label and its `working` beside the ring, so keep `working` short:
  "Checking…", not "Checking what merges with it". Where the words change as the work goes on, as
  trusting a repo's do ("Checking…", "Waiting…", "Trusting…"), keep each within the label's width,
  and give the first at rest.
- What a button says sits in the middle of the room it holds. One at the end of a row takes
  `align="end"`, so its label ends where the row does whichever it says.
- What takes a button's props does the same: a `Banner`'s, a `Problem`'s and a `Dialog`'s action
  each take `busy` and `working` as `Button` does.
- `Spinner` (the `spinner` utility) alone is for a wait inside a line, such as a status bar item.
  Never beside a button, which is `busy`, and never for a whole view. It has one size, 12 px, the
  ring a busy button turns, whatever the text beside it. A ball that a spinner stands in for, as a
  status item's or a tab's, keeps a 12 px box, so nothing moves when one becomes the other.

## Empty states

A view or a list with nothing in it shows `EmptyState`, from `@lo/ui`: an icon, a title in body
text, and a button only where there's something to do here. With `Loading` and `Problem` it's one of
the three things a view shows in place of its content, and it's the only shape for this one: never a
heading, a lone line of muted text or a paragraph.

```tsx
<EmptyState
  icon="git-pull-request"
  title="No pull requests yet"
  line="Pull requests you open are listed here."
  actions={['open.box', 'open.paste']}
/>
```

- `icon` is one name from `icons.ts`: the thing that's absent, `search-x` for a search with nothing
  left, `funnel-x` for a filter. It's `lo-icon-muted`, never a status color or the accent.
- `title` is what's absent, in `text-ui` and `lo-fg-muted`: six words at most, no full stop. It's
  never set in `text-heading` or `text-title`, and it isn't a heading element.
- `line` is one line in `text-small` and `lo-fg-subtle`, and optional.
- `fit` says where it sits. `view` (a tab's or the sheet's whole content) and `panel` (a side panel
  or a pane) fill their box and centre a column, the icon at 24 px; only `view` has a main button,
  and `panel`'s are small. `list` (a list's place in a page) sits in the flow, top- and
  left-aligned, the icon at 16 px beside the title. `row` (a popup's or a table's list) is one of
  the list's rows, the icon at 14 px, with no line and no button.
- Under 160 px wide, `view` and `panel` show the icon alone, named in a tooltip.
- A list that can be empty takes its `row` where it draws its rows, at their height and inset:
  `Palette`, `ReferencesList` and `QueueTable` take it as `empty`, as `FileTree` and `ThreadList`
  take a `panel`. It comes in place of `Loading` or another empty state in one Swap.
- `actions` is two commands at most, by their ids. In a `view` the first is drawn as the main
  button. Each is a real button that takes its label, its key and whether it can run from the
  registry, as every control does: it shows the key in a chip, follows the keymap file, and while
  its command can't run it's dimmed with the reason as its tooltip. An action is the id alone, or
  `{ command, target, label }`: `target` is what the command runs on, as a key pressed there would,
  and `label` is other words where the command's label isn't what the view says.
- An action whose command starts work the view waits on is `busy` until it's done, with `working`
  its verb: "Check again" reads "Checking…" at the same width. One that copies takes `copied`, what
  its last copy came to from `useCopySaid` (`null` at rest), and reads "Copied" or "Couldn’t copy"
  for two seconds with `CopyButton`'s own faces, whether its press or its key copied.
- `children` is what the state holds for its actions to act on, between the line and the buttons:
  the prompt that Copy prompt copies, as code. Never more words.
- Offer the action here. A state never says where else an action lives ("from the status bar", "in
  the command palette"), and never has a button that isn't a command.
- A filter or a search with nothing left is the same shape: "No matches" with the command that
  clears the filter, or `No commands match “queue”`.
- [`writing.md`](writing.md#empty-state) has the words.

## Set-up

A feature that needs set-up adds a step to the welcome flow and a row in Settings, not a banner.

- In the welcome, that's a `SetupItem` in the `welcome.setup` slot, inside the step's `SetupList`:
  an `icon`, a `title` of six words at most, a `description` of one line, and one small button as
  its child. Once it's done, pass what to say as `done` ("Installed"), and it takes the button's
  place, so the row never changes height.
- A row that's a setting has no `icon`: the setting's label, its line if it has one, and the control
  its row in Settings has, which writes it as it's changed. The step that says what an overview is
  has two, in the `welcome.overviewRows` slot.
- `below` is what the button's last press left to say, under the row's line: a step still to take
  ("Add `/opt/lo/bin` to your PATH."), or a `Problem` where it failed. It comes and goes as
  `Collapse` moves. A row says how its own press went, and no toast says it again.
- `SetupDone` is the same mark and word by itself, for a step that's done outside a row: "Signed in
  as ravi-k".
- A step that sets a setting shows its options as cards (`Choices`), under the setting's label and
  named by its own option labels, with the one on file chosen. A press writes the setting at once
  and Continue writes nothing, so walking the welcome without choosing changes nothing. A switch is
  a `Switch` on a row, never two cards.
- A card's `picture` is what its option looks like, drawn from tokens, 64 px high: bars for lines of
  code, the diff's own grounds, the real icon for a mark. Never a screenshot or an image file, and
  no words in it. A picture follows the theme; only a picture of a theme pins one. Use one where
  options differ in how Lo looks, not in what it does. The pictures are `@lo/ui`'s (`ThemePicture`,
  `LayoutPicture`, `ThreadsPicture`), drawn over one `MiniCode`.
- The welcome's foot stays on screen. In a window too short for a step, the step scrolls under it.
- The welcome feature's code has its steps, its buttons and its keys.

## Offers

Something Lo offers or advises unasked, such as converting a branch stack to a GitHub stack, sits on
the control or panel it belongs to, and the reader can dismiss it, here or everywhere.

- **It's an `Offer`:** its line, Dismiss at the line's end, and its command's button under it. In a
  panel among other parts, such as the merge panel, it's `boxed`, in an info `Callout`'s box. An
  offer that's a change to what's on screen, such as where a layer's diff starts, is a `Banner` with
  `dismissChoices`.
- **One offer, wherever it's made.** An offer made in more than one place, as converting a branch
  stack is over its tree and in its merge panel, shows in each only while it's offered, with the
  same Dismiss and menu, so a dismissal in either place takes it from both in the same frame. The
  feature that owns it shares whether it's offered; the other never keeps a list of its own.
- **Dismiss asks where.** It opens the offer's menu, which its right-click opens too (a `notice`
  target, in a `notice` scope: `useNoticeTarget`): "Dismiss for #264", or "Dismiss for this stack",
  where the offer is tied to one pull request or stack, then "Dismiss for all stacks", or for all of
  whatever it's about.
- **"For all" turns off a setting,** which brings it back: a switch in Settings › Pull requests,
  beside the other offers', labelled "Offer GitHub stacks". A dismissal for one pull request is kept
  in the feature's own table, so it holds through restarts.
- **Its keys are Dismiss's menu's.** `Tab` reaches Dismiss, and `⏎` or `⇧F10` there opens its menu,
  whose rows run as any menu's do. The palette lists them too.
- News keeps its one-press Dismiss: it's seen once and goes. A failure has no Dismiss: it stays
  until it's fixed.

## Floating pieces

Everything that floats over the window is one of these, from `packages/desktop/ui`. Each comes and
goes with its move, takes focus as it mounts, and gives it back to what had it as it's asked to
close, only while focus is still its own: focus that moved into a dialog or popup that opened in its
place stays there. `onClosed` fires then, while it fades, and it keeps what it showed until it's
gone, so a caller can clear its state at once. While it fades it takes no clicks and no focus: a
caller that focuses something in it then, as one that follows its main button from step to step does
a frame or two later, leaves focus where it went back.

They sit in layers, lowest first: a dialog or the palette (`z-dialog`), then a popover or menu
(`z-popover`), which can open from a dialog, then toasts (`z-toast`), then tooltips (`z-tooltip`),
which name a control wherever it is. Each piece takes its layer's utility, and so does anything else
that floats.

- **`Dialog`** asks or shows one thing, over a scrim. Three widths: `size="sm"` (420 px, one
  question), `md` (540 px, the default) and `lg` (720 px, a list or code). Its top edge stays 96 px
  from the window's top whatever its height, so it never jumps between steps: a taller step grows it
  downward in the Sheet move's time. While it grows (`data-growing`), its body is clipped at the
  top, not scrolled, so no scroll bar shows. It has focus itself as it mounts, or gives it to what
  `initialFocus` names, such as its field, without scrolling its body. When a state takes the
  control with focus out of sight, focus comes back to it. With an `action` it draws its own foot,
  with its keys, and takes a `state`: `ask`, `working`, `done` or `failed`. `⌘⏎` presses the main
  button from anywhere in it: a fresh press only, for what was on screen as it was made. Plain `⏎`
  presses nothing. A caller adds no key of its own for either button. A button that deletes is
  `danger`, in every dialog. The body stays put through all four. The button that leaves reads
  "Cancel" until something is sent, "Close" after a failure or beside an action that only `looks`,
  as "Check again" does, and "Done" once it has worked. A caller that knows whether what was sent
  can still be stopped says which with `leaves`; hung from the header, the button has room for
  either. The main button reads its `label`, then `working`, then "Try again", or the action's
  `again` ("Check again" for a result that isn't known), and isn't there at all for `again: null`,
  where there's nothing to do but close. Its fill is its `tone` only while it can be pressed for its
  action or does it: "Try again" and "Done" are always the standard primary. What went wrong goes in
  `problem`, above the foot. From the moment something is sent until GitHub answers, it's `working`,
  and nothing leaves it: Cancel is dimmed, with `stays` as its tooltip, and `Esc` and a click
  outside refuse. An action's `busy` is at work while it can still be left, as while it's checked
  before it's sent, or while "Check again" looks. With `asks`, what a press sends as the dialog says
  it, a press made while it's checked counts: the button says `pressed` ("Merging…") at once, and it
  goes as the check ends if `asks` is still the same. With `keeps` instead, every press runs `onRun`
  as it was drawn at the press, checked or not, for a caller that holds it itself, as the merge
  panel does. `onOpenChange` hears how the dialog was left: by `Esc` and the button that leaves, or
  a press outside, which takes nothing back. `widest` holds the room of its widest label from the
  first draw, and `other` is a button before the one that leaves ("Open #265"). Dimmed, with why
  (`disabled`), it calls the action's `onRefused` when it's pressed, or its key is: a dialog with
  fields marks those that stop it (`invalid`), and focuses the first. `landing` is where focus goes
  as it closes, where what had it is gone, as a row it deleted is. A `Problem` in the body is red
  once the action failed, and amber where the action is `unconfirmed`: what was sent may have gone
  through and Lo can't tell, as when GitHub's answer was lost, so nothing is known to have failed.
  Set it where that's so, never by the button's words: "Check again" also looks again for something
  missing, as GitHub CLI, which has failed. `ProblemTone` gives the body's `Problem` the dialog's
  tone, and a foot of its own sets the tone on its `Problem`. A dialog whose list changes as it's
  used, as Keyboard shortcuts' does as you type, takes `tall`: it stays at the height a dialog can
  be, and its list scrolls inside, so it never changes height. One that's part of the view, as
  Submit review is, hangs from the header control that opens it (`over`): no scrim, the view behind
  it live, and its buttons beside its title, the main one over that control, so a second click in
  the same place presses it. A double click doesn't, however slow, nor any click within 350 ms of it
  coming up, nor `⌘⏎` doubled where it opened the dialog: the second comes before what the first
  brought up could be read. One that opens by itself (`unasked`) takes no `⌘⏎` in that time,
  whatever was pressed before. Its `description` is the line over both, so what the main button acts
  on is read before it, and keeps its height with nothing to say. What comes in later grows it
  downward and moves no button, and its `Problem` is first in its body, beside them. It comes with
  the Pop move. `onStep` is what `⇥` and `⇧⇥` choose next, from a text field in it too, as a
  review's verdict; there `⌘]` and `⌘[` indent. Every question Lo asks is a `Dialog` but one:
  whether to trust a repo is main's own native dialog, since what runs in the window could answer a
  question the window draws.
- **`Popover`** is a small panel beside what it's about: a status item's details, a picker. Give it
  its `trigger`, or an `anchor` when a key opens it. One that opens unasked, as an offer, takes
  `takeFocus={false}`, so focus stays where the reader is until they go to it.
- **`ContextMenu`** is the menu at a point: what can be done to what was right-clicked, each with
  its key. A command that does one of two things is named by which it would do there, from its
  handler's `named`: "Unresolve" on a resolved thread, "Expand" on one drawn collapsed (a
  `ThreadTarget`'s `collapsed`). A focused overview block's chip names its buttons the same way:
  "Open link" for `⏎` on prose that links to a page, "Expand" or "Collapse" on a fold or on a
  control that opens and closes what it's beside (`aria-expanded`), as the Glossary's Ignored row,
  "Next tab" for `→` on tabs. A menu that can list more than the window holds, such as the tabs that
  don't fit, takes `long`: it grows to a palette's list at most, and scrolls. A switch of Lo's in a
  menu shows a check: "Ignore in this repo". One of several to choose from (`chosen`) shows it too,
  under the menu's `caption`, which says what they're for: "Account for rozed-dev/e2e". A row whose
  reason may change while its menu is open holds a line for it, and the width of the widest it may
  say (`room`), so nothing moves as it does; a row that's about the one over it starts where that
  one's label does (`under`). A menu keeps the rows it opened with.
- **`AccountButton`** is the one place a tab says who it acts as, "as rozed-bot", at the end of a
  pull request's header or a `Page`'s title, and opens the menu that changes it, `align="end"` under
  it. While it's being changed it says so in its chevron's place, at the width it had, and why it
  wasn't is in a `Popover` under it.
- **Keyboard shortcuts** lists a run of commands that differ only by number, such as Tab 1 to Tab 8,
  as one row, "Tab 1–8" with `⌘1`–`⌘8`: each declares the same `series`. The palette still lists
  each.
- **`FindBar`** finds text in the view it's over, at the view's top right: its field, which match
  you're at and of how many, and the buttons that step and close it. It moves none of the view, and
  nothing in it moves as the count does: the count keeps the room of the most it says, and what
  comes, "5 more collapsed", or what it can't look in, "2 files still to come", comes before the
  field, or in a view narrower than 680 px on a row of its own under it. What it can't look in is
  never cut: it's whole, with a reason that neighbours share said once ("2 steps’ code, 1 figure not
  searched"), or, where that would leave the field under 160 px, short ("3 parts not searched",
  "More still to come") with a tooltip that has it whole. `whole-or-short` draws whichever there's
  room for. While more is on its way the count is "No matches so far". Its buttons leave focus where
  it is. A match is drawn on `lo-code-match`, the one you're at on `lo-code-match-current`, and each
  lands clear of the bar.
- **`Palette`** is the box that finds things by typing, from the top of the window. A command that
  does one of two things is named there by which it would do, from its handler's `labelled`:
  "Unresolve thread" on a resolved thread. Its foot's `PaletteHint`s say what a key does, then the
  key, and one given `onClick` is that key's control too. Its field shows no key: the key that
  opened it is in the menu bar and Keyboard shortcuts. One with keys no other palette has, as the
  file finder, takes a `scope` of its own for them, inside `palette`'s. While its text stays, items
  that come later go under those there, and its `message` is under them all, so nothing the keys are
  on moves. With nothing under its field, the box is the field alone, with no line and no room under
  it. One whose first rows take a moment to know is `unseen` until it has them, for 100 ms at most:
  it has focus and takes what's typed from the press, and comes with its rows, so none is put above
  one that shows.
- **`ThreadPopover`** is the review threads or the overview notes that end on a line, over the code,
  beside lines: a thread, a reply and a new comment's box open in it, and nothing in the flow moves.
  A code view draws one, in a layer of its own scroll, so it moves with its line and passes under
  the pinned file header as code does. An overview's code blocks share one, in a layer of the
  overview's scroll, so no block clips it: one opened in a block closes another's. Several threads
  on the line share it, unresolved first, then oldest, `lo-sp-12` apart with a `lo-border-subtle`
  hairline between. It's 520 px wide (`lo-thread-pop-w`) at every window width, in its side's column
  where that has room, else over the other side, 8 px inside the pane; as tall as its threads up to
  `lo-thread-pop-h`, past which they scroll inside it, a box's foot staying at its foot. Its top is
  4 px under the range's last line and its left edge on the thread lane's, so the bubble sits at its
  corner. It never covers its lines unless they fill the pane: under the last line, else its foot 4
  px above the first, else at the pane's foot. A preview takes the first with room and never
  scrolls; opened by a click or a key, it goes under the last line and the pane scrolls the least
  that shows it whole, with the range's first line too where both fit; only at a file's end does it
  go above. The pointer resting on a mark previews it, with no key chips and no Close, never taking
  focus, and it closes when the pointer leaves mark and popover, on a key, a press elsewhere or a
  scroll. A click on the mark or in the preview pins it: Close and the chips Swap in, in the room
  the preview kept for them. Pinned, it stays through pointer moves and scrolling, and closes on
  `Esc`, Close, a click on its mark, a press outside, or the cursor leaving its lines; with a
  comment box open in it, only the box closing closes it. While one is pinned no preview opens: a
  click on another mark, or `] t`, moves the pin, a box open in it closing first and keeping its
  draft. To a screen reader it's a dialog that doesn't hold focus in, named for its first thread.
- **`Tooltip`** names a control and its key: see [Controls](#controls).
- **Why a press did nothing** is said in the status bar, last of its items, in `lo-fg`
  (`RefusedStatus`), never over the code: "No more changes". It's of the last press alone, so the
  next takes it away, or four seconds do. It's a toast only where no bar can say it: in a tab with
  none, under a dialog's scrim, with several reasons, or with a button for what to do instead. What
  GitHub refused of something already sent isn't one: its card or its box says so, or a toast where
  that isn't on screen, as the reader may be elsewhere by then. It says what a press took back too,
  where the view only goes back to how it was: "Cancelled your approval".
- **`ToastStack`** shows results at the bottom right, above the status bar: three at most, four
  seconds each, paused under the pointer or focus, and while the reader is in another window. One
  with an action or Details stays eight, and while that's open; its action ends it. A toast is one
  line, clamped to three, and one action at most. One that waits for the reader may add a `body`:
  plain words wrap, anywhere a long path needs to, and clamp to three lines; a body of its own
  markup, such as a command to copy, shows whole. A failure is said where it happened: a `Problem`
  in its view, or the control that was pressed. Only one with nothing in view to host it goes in a
  toast, at danger tone, with what main said behind Details where it said something: a command run
  from the menu, a toast that has gone, or a key pressed with no control for it on screen, such as
  `ya` from the diff. Keep each toast the same object while it shows. To show one again, as a second
  "Copied path", put a new object with the same `id` in `toasts`: it stays in its place and its time
  starts over. Toasts keep clear of the comment box being written in, the `box` scope that has
  focus, and of the lines a new comment is on, which the view it's in gives `keepClearOfLines`:
  where they'd cover any of those in their corner they go over them all, or to the box's left where
  its pane has no room for that, or else as far over the box as it has. Once over it they go up as
  it grows, and down only as it goes, and none moves while the pointer or focus is on it. A box that
  has focus before it shows calls `keepToastsClear` as it does.
- **`Problem`** is something that went wrong, in one shape: what failed, why, the one thing to do,
  and the raw text behind Details with Copy. The action's label starts with a verb, and is a node,
  so a name that's code stays code in it: "Open `settings.json`". `layout="view"` takes a failed
  view's place; `layout="inline"` sits by the control whose action failed; `layout="details"` goes
  in a popover, as a status item's details or why an account couldn't be switched to, which is its
  box, so it has no border or ground: the title on its row after the triangle, the reason the
  popover's width, each command whole in its own well with Copy at its end (`commands`, which an
  inline one has too, under its words), then one row of buttons: what helps first, then Details,
  then `others`, such as a language server's "Show log". A missing toolchain's install command is in
  its well, with no Restart until it's installed. Its `tone` is the item's ball's: `warn` while it
  waits, as to try again, `danger` only once it failed. A failed view that can also be left offers
  its other ways on as `others`, drawn quieter after the action: "Open on GitHub", "Close tab". It's
  said once: no toast repeats it, and an inline one in a panel whose title says what failed has no
  `title`, only why. A screen reader hears what failed and why as an alert, and not the buttons.
  Anything else that says what failed, such as a comment box's note, puts the raw text behind the
  same Details and Copy with `useDetails(details)`, which gives the button and the text it opens to
  draw where they go.
- **Nothing in a `Problem` changes on a timer except through `Countdown`.** A retry's wait is
  `Retrying <Countdown at={retryAt} />.`: it counts "in 8 s" down for the eye, and a screen reader
  hears the wait as it stood when first drawn, spelled out ("in 8 seconds"), and nothing after, so
  the alert is read once, not every second. A new retry time is a new count.
- **`CopyButton`** copies and says so itself: it reads "Copied" for two seconds, and no toast says
  it again. When copying throws or rejects, it reads "Couldn’t copy" instead. A live region beside
  it says the same to a screen reader. Any other control that copies says it the same way:
  `useCopySaid()` gives what to say and `say`, `<CopyFaces said={said}>` draws the three faces in
  the button at the widest one's width, each with the key's chip after it (`chip`), and
  `<CopyStatus said={said} />` is the live region beside it.
- **`CopyRoute`** gives everything inside it the window's way to copy. The window is refused every
  permission, so it can't use the browser's clipboard: it copies through main's `tab.copy`, and one
  `CopyRoute` around the window (`Shared`, in `window/root.tsx`) says so. `Problem`'s Copy goes
  through it, and a feature's `CopyButton` does too, with `const copy = useCopy()` and
  `<CopyButton onCopy={() => copy(text)} />`. Without a `CopyRoute`, as in a test that draws a piece
  alone, copying rejects and the button reads "Couldn’t copy". One React root shares nothing with
  another, so a feature that draws in an element of a code view's makes its root with `rootIn`,
  which puts the same around it.
- **`Banner`** is a full-width message under the PR header about the whole tab. A banner reports a
  change to this pull request. Offers, set-up and standing states go on the control they belong to.
  It's one line: a `title`, an `action` and Dismiss. The tab shows one at a time, the most urgent
  (`danger`, then `warn`, then `info`), with "+1" for the rest, which moves to the next; the row
  opens and closes with the Open move, and one banner gives way to the next with Swap. A `danger`
  banner that arrives takes the front, even once "+1" chose another. Focus stays in the row as they
  do, whatever takes one away (`handOffFocus`, in `keyboard.md`). The row says each banner once, as
  it arrives or comes to the front: politely, or assertively for `danger`. A title that changes in
  place isn't said again. The diff under the row keeps its rows still as a banner comes, by
  scrolling, unless that would put the cursor's row out of its top, as the first file's header at
  the top would go: then it stays at the top and its content moves down with the row. A panel does
  the same: what arrives above what it shows, as a stack's tree, comes with the panel's scroll held.
  A row of it out of sight comes into view as the reader goes to it, as by opening the stack
  overview. An action that can be busy takes `busy` (`false` at rest) and `working`, as a `Button`
  does. A banner that offers takes `dismissChoices`, and its Dismiss asks where (see
  [Offers](#offers)).
- **`TimelineNews`** says what came to the timeline that the reader hasn't seen, "1 new comment", on
  a floating button that shows it and goes there, outlined as any button is, so it's told apart from
  a card under it in both themes. It sits over the foot of the last event, at the pane's foot while
  that's under it, and, while a comment box taller than the pane has pushed that out of sight above,
  as an arrow under the avatar beside the box (`TimelineEnd`'s `news`). It takes no room and is
  never over the box, so nothing moves as it comes and goes, and pressing it leaves focus and what's
  typed in the box. A screen reader hears it as it comes, not each time its count changes.

Base UI's popup parts (dialog, menu, popover, tooltip, toast and the like) are imported only by
these pieces. `ui:lint` runs `scripts/check-popups.ts`, which fails on an import anywhere else, so a
new popup is built from a shared piece or added to one.

## Focus and the keyboard

Every action has a key; see `keyboard.md` for the rules and focus, and section 12 of
[`docs/design.md`](../docs/design.md) for the keys.

- Show keyboard focus with `--lo-ring` (a 1.5 px Powder edge and a soft halo). Rows in lists use
  `--lo-ring-inset` so they don't jump. Never remove a focus style without replacing it.
- Focus and "current" are different: focus is where the keyboard is; current (`lo-current`, a Powder
  ball) is what's on screen. They can sit on different rows.
- Show a control's key on the control with `Key` (`lo-kbd`, or `lo-keys` for a sequence). The chip
  comes last, after the label, the control's gap apart; in menus it sits at the right. Where a
  control draws its words in a box of their own, as a Copy button's faces are, the chip goes in that
  box after them, with the same gap (`CopyButton`'s `keys`, `CopyFaces`' `chip`): put after the box,
  it sits past the room the box keeps for its widest words, and put in it with no gap, it touches
  them.
- **A key with a symbol is an icon in its chip; a key with a name is its letters.** `Key` does this
  from the string the keymap gives. On macOS `⌘ ⌃ ⌥ ⇧ ⏎ ⇥ ⌫ ⌦` and the arrows are icons; letters,
  digits, punctuation, Esc, Space, Home, End, PgUp, PgDn and Menu are Fragment Mono. On Linux only
  the arrows are icons, and the rest are words (`Ctrl+Shift+P`). The icons are 12 px at a 1.25 px
  stroke, centred on the capitals, in the chip's color. Two side by side, as in `⌘⏎`, sit `lo-sp-2`
  further apart than an icon and a letter do, so a chord reads as its symbols, not one shape. Never
  draw a chip without `Key`; a code view's tooltip takes `keyCap`.
- **A chip shows where its key works now.** Always on a surface's main button, dialog buttons, menu
  and palette rows and `HintButton`. On a control that every card or row repeats, only on the one
  the keyboard is on: give those `Key` `when="focus"`, and mark the card or row `data-key-scope`
  (with `data-focused` while the keyboard is on it, if it doesn't hold DOM focus). The others give
  the key in their tooltip. A chip never comes on hover, which would move the buttons beside it. A
  thread's card is the keyboard's whenever the code cursor is on its line and its keys would act on
  it, not only after `]t`, which also brings the whole card into view.
- A chip takes its control's state by itself: on a main button's fill it's drawn in the fill's text
  colour, and on a dimmed control or menu row it dims with the label. Don't colour a chip by hand.
- Code has a caret, in `lo-code-cursor`. With Vim keys on it's Vim's block cursor, with a halo,
  which goes hollow when the view loses focus. In a code view the caret doesn't blink, and the
  cursor line's number takes `lo-code-gutter-active`, so where the cursor is shows in every frame. A
  caret in a comment box blinks.
- Vim's mode shows only with Vim keys on: once in the status bar (`StatusMode`), and in the comment
  box that has focus. Nothing else names a mode.

## The window

- One window, a tab per PR (a whole stack in one tab). Rows top to bottom: tab strip
  (`lo-tabbar-h`), PR header, banners, body, status bar (`lo-statusbar-h`).
- A PR's tab is its mark, the state's ball or the spinner, then its repository, number, stack's
  count and title. As it narrows, the title is cut short first, then the repository's name. The
  count goes and then the repository once the title would have less than 64 px, but the number only
  once it would have less than 20, so the narrowest tab keeps a number of up to six digits: the
  number tells two tabs of one repository apart, and the first letters of their titles don't. The
  tab's tooltip says the rest. Without a title yet, it keeps its number.
- The tabs' order is the reader's: only a drag or a move changes it. Those that don't fit fold into
  "N more", whose rows have the tab's mark and words. The strip shows the tab on screen always: one
  from further along is drawn in its last place, and keeps its own in the order.
- Each thing the tab says has one place. A pull request it can't show is a `Problem` in place of the
  view, and nothing around it waits or acts: the header names the repo and number as text, with no
  places held, no merge status, review or revisions, and the view's controls, the panel toggles and
  the files are dimmed and inert (`controls-off`), with no files. How the tab stands with GitHub
  (offline, signed out, the rate limit, a read that failed after the view was drawn, which stays) is
  the PR header's chip, whose details say why, then "Checked 4 min ago" while there's a view it's
  about, and the one thing to do. Its words follow the cause: "Offline" only where no connection
  reached GitHub, "No response" where GitHub took a read and never answered, "Can’t read the
  sign-in" where the account's sign-in can't be read, and "Can’t reach GitHub" where Lo can't tell
  why it's out of reach; a read that failed for a cause Lo can't tell is "GitHub error". A control
  that's off while GitHub gives no answer says it the same way. While the tab's view is its
  `Problem`, as when it can't open, there's no chip: the `Problem` says why, once. Offline is said
  there alone, in the chip or in the `Problem`, and the merge status never says when it was checked.
  A change to the pull request is the banner.
- The status bar holds `StatusItem`s: a ball and a label. A ring while it's off or not there yet, a
  spinner at work, filled once ready, amber while it waits or holds back, red only once it failed,
  and not while it waits to try again. A click on an item with a ball always opens something, in
  every state, a ring and a filled ball too: its details, or what its `onClick` does. `StatusItem`
  won't take a ball without one or the other; only a fact with no ball, as a count or "Checked 5 min
  ago", is text.
- A `Page`'s status bar starts with when it was last checked, as text. After it, so nothing moves as
  it comes, one red item says the last check failed, even while Lo waits to try again, until a check
  goes through (`PageStatus`). It's not there while its chip or a `Problem` in its body says why,
  and no item names the account, which the page's head does. The chip, as in a pull request's
  header, is for GitHub giving no answer. Recent pull requests, which Lo keeps itself, has neither.
- An item's details are, in order: what it is in one line, where its label doesn't say, as the code
  index's doesn't; one line of state (`StatusLine`); the facts it knows (`StatusFacts`), such as
  what it covers, where it is and when it last ran, never a number it doesn't know; and its actions
  (`StatusActions` of `StatusCommand`s, a command's button with its key in its tooltip), or a
  `Problem` once it failed. Work under way names what it works on and how far it has got there
  ("Fetching rozed-dev/e2e · 62%"), not the label again. A path is code, whole, with a way to show
  it in Finder and to copy it: `WholePath`, which wraps only after a `/`, never at a hyphen or a
  space in a name. A fact is a fact once: no count beside a list that says it again, as Files beside
  one language would, and a commit or a folder is a fact, not the line of state. The details are as
  wide as they say, 280 to 420 px. Items keep their place: one that has nothing to say yet shows its
  ring, and one that comes and goes, as "Rate limit low", goes last on the left.
- The body is one row: the left panel (stack, then files), one view or two, and the threads panel.
  Two views are a reading view, Overview or Timeline, with the diff beside it on the right, inline:
  Code beside. Nothing else tiles. Each panel, and Code beside, opens and closes with a key and with
  its button in the header's cluster, which shows what's drawn: one put away for room reads
  unpressed, and pressing it asks for it, so the others give way. One that can't fit beside a view
  at its minimum is dimmed: "Widen the window first".
- A view comes on screen through `showMiddle`, which never changes the layout: a view already drawn
  is scrolled, not switched to. A link to a whole file brings the file to the top of the diff. A
  link to code from a view gives the code focus, one from a panel leaves focus in the panel, and
  with code beside, its line Lands. What only follows, as the code beside follows what has focus in
  the reading view, leaves focus where it is and records no history.
- Every edge in the row, the gap between two views among them, is a `Splitter` in a `Panes` row, and
  the seam of a side-by-side diff, which the view draws, drags with the same `dragEdge`: 8 px to
  grab, no line at rest, a 2 px `lo-border` line under the pointer, `lo-accent` while pressed. Only
  a drag that moves it somewhere new changes a width; a click, `Esc`, or a drag back to where it
  began puts back what was there. A double-click puts it back to its default. A feature never
  handles a drag of its own.
- The seam's handle runs from under the pinned file header to the view's foot, beneath what's drawn
  on the seam (a header, the `+`, a marker, a fold, a thread, a box), which keeps the pointer and
  every press, even one that arrived under a pointer at rest. It shares the diff's width: each side
  keeps `lo-side-min-w` or a quarter of the diff, whichever is wider, and at twice `lo-side-min-w`
  the sides split evenly with no handle. A diff narrower than that is always inline: Side by side
  and Inline refuse, "Widen the window first", and the menu dims them and the palette leaves them
  out, while Settings' Diff layout, the preference, still changes it. From there to twice
  `lo-side-w`, what a side needs for about 45 characters of code, a diff is inline unless its reader
  asked for side by side at such a width, which the window's layout keeps and Reset layout forgets,
  without writing the layout asked for (`diff.layout`). It goes from one layout to the other in one
  frame, for a panel that opens or closes beside it as for the window, and the cursor's line stays
  where it is, or the line at the top of the screen where the cursor is off it. Under a drag, of a
  panel's edge or the window's, it turns inline once, as there's no room for two sides, and side by
  side again only as the drag ends. As the seam moves, the first row under the pinned header keeps
  its place and the rows stay level in every frame. Sides let go at even keep no share, as the
  default.
- Widths never animate: a width re-wraps code. A change lands in one frame, and what arrives in the
  room it makes is whole in that frame: a panel that faded in would show its room empty first.
  Nothing draws under its minimum: `fit` puts away the threads panel, then the left panel, then the
  view without focus, never what was asked for last, and brings each back when there's room.
- The layout is the window's, not a preference: one for every tab, saved as it changes, with no row
  in Settings. Reset layout puts it back. The window opens where it was, as big.
- The window never scrolls. Panes do. The shell hides what overflows it and puts itself back if a
  script scrolls it, and anything brought into view goes through `reveal()`, which scrolls the pane
  it's in. Lint refuses an element's `scrollIntoView` outside tests (`lo/no-scroll-into-view`). The
  shell hides with `overflow: hidden`, never `clip`: an image loads as it comes near the screen, and
  a clipped box cuts "near" off at its edge.
- A toolbar or foot never wraps or clips. Narrow, it drops chips, then hints, then labels.
- Lo draws its own tab strip on both systems and nothing else. On macOS the strip starts after the
  traffic lights (`--lo-window-inset-start`); on Linux set `data-lo-platform="linux"` on `<html>`.
  Never depend on macOS-only window chrome.
- `⌘` in a key becomes `Ctrl` on Linux. Write keys in the macOS form in docs; the app shows each
  platform its own.

## Settings

Settings is a page in a tab of its own (`⌘,`, the gear at the end of the tab strip, or the palette):
a list of its groups on the left, and the rows in a 720 px column beside it, under a search field
(`/` or `⌘F`) that filters them by label, line and key. The field spans the column, with its key's
chip at its end until it has focus or holds text, and room is kept for the scrollbar under it as
beside the rows (`gutter-stable`), so the two line up and nothing moves as the scrollbar comes and
goes. A search that finds nothing is an `EmptyState` in the middle of the column, with "Clear
search", whose key (`⌘⌫`) works on it alone, so in a field the key stays the field's. The groups are
Accounts, Appearance, Keyboard, Pull requests, Code intelligence, Storage, Integrations and About,
in that order. At the foot of the list, "Open `settings.json`" and "Open keymap file".

A preference is a setting with a row. The menu bar and the palette may toggle it, and never own it.

- **The row.** Each row is a `Setting`: its label, in four words at most, one line under it where
  the label, the options and the value don't say enough, and its control at the end. Its key
  (`diff.layout`) shows beside the label under the pointer or focus. "Reset" shows beside the
  control while the setting isn't its default. What's wrong with a value is a line under the row's
  own line, and the result of something the row did goes under it, as a `Problem` when it failed. A
  change the settings file refused is that `Problem`: "Couldn’t change the theme", the file's
  reason, and "Open `settings.json`" or "Try again", with main's own words behind Details. It stays
  until the value or the file changes.
- **The line is at most 90 characters,** ending with a full stop, on what the setting does. It never
  says "Lo", "This setting" or what the default is: the row's Reset says that. `defineSetting` and
  `defineRow` refuse a longer one. A row has none where it would say the label again, as Theme's
  options and Zoom's percentage say theirs, and its label and control then share one line. A path or
  a command goes under the line, not in its place.
- **The control is drawn from the setting.** A setting on or off is a `Switch`; one with a few
  options is a `SegmentedControl` of them. Anything else has a control of its own. A setting a key
  also changes elsewhere gives that key in its control's tooltip, not as a chip on the row, since
  the key doesn't work in Settings.
- **A list is a `SettingsList`:** the row's label, line and controls for adding to it, then the list
  in a box under them, each item a `SettingsListItem` with its own lead, label, line and buttons.
  Accounts, trusted repos and toolchains share it. An empty list is an `EmptyState` `list` in the
  box, with what to do about it.
- **A list kept per repo is a `ScopedList`:** "Every repo", then each repo with a list of its own,
  which replaces every repo's there.
- **A row's button for a command is `SettingsCommand`,** which takes the command's label, key and
  reason as any control does. A row that stands for one thing, such as a pull request's language
  servers, gives it the `target` the command runs on.
- **A feature adds its own rows.** `settingRow(setting, { order })` in its `window/index.ts` draws a
  setting's row from what `defineSetting` says of it (group, label, line, options), and search reads
  the same. `defineRow` makes any other row, given its group, label and line.
- **A switch that takes a part of Lo out takes all of it,** as "Show overviews" does: its view, menu
  items, palette commands and keys, its banners, notes, status items and offers, the rows and
  options in Settings that only it needs, what main reads for it, and its name in other commands'
  words, as Code beside's description (a handler's `described`). Turned back on, it all comes back
  at once, with no restart. The switch itself stays, beside the rows it changes.

## Components

Lo's components are React components in `packages/desktop/ui`, styled with Tailwind CSS on these
tokens. Their code is the source for how each one looks.

| Group            | Components                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Window           | PullRequestTab, TabBar, PRHeader, AccountButton, Page, StatusBar, Banner, Offer, DismissButton, Panes, Splitter                     |
| Panels           | StackTree, FileTree                                                                                                                 |
| Controls         | Button, CommandButton, HintButton, MoreButton, CopyButton, Key, SegmentedControl, Switch, Input, SearchField                        |
| Marks            | Icon, Glyphs, StatePill, Tag, Avatar, Marks                                                                                         |
| Floating         | Dialog, Popover, ThreadPopover, ContextMenu, Palette, FindBar, Tooltip, ToastStack                                                  |
| Motion and waits | Collapse, Swap, Loading, Skeleton, Spinner, LogoMotion, Problem, EmptyState                                                         |
| Review           | Thread, Note, Diff, CodeView, CommentBox, Video                                                                                     |
| Overview         | OverviewDocument, CodeBlock, Figure, Walkthrough, TabsAndFolds, Glossary, TermCard, TermRow, SectionHead, OverviewLine, StackLayers |
| Flows            | Choice, Checklist, Composer, Peek, Timeline, SetupList, SetupItem, SetupDone                                                        |
| Settings         | SettingsPage, SettingsGroup, Setting, SettingsList, SettingsListItem, SettingsCommand, ScopedList                                   |

Build new screens from these. If something new is needed, make it from the same tokens and keep it
to one job.

A `Page`'s head doesn't scroll: title, facts, tools. It shows whatever the body does, so a page that
can't be read still says what it is and who it's read as. Controls not known yet hold their row, and
a row comes or goes only as the body shows something else, so nothing drawn moves. Its one column is
`lo-timeline-w` at most, centred, and what fills the body, as a `Problem` does, has the tab's whole
width. A press on its empty part gives its list the keys, where one on a bar leaves focus where it
is. Recent pull requests, whose title says it all, has no facts, and at its title's end, where the
others name their account, it says how many it's across.

A row of a list of pull requests, in a merge queue or in Recent, is two lines: its title, and under
it its number, then where it is and who wrote it. Both lines start at the same place in every row,
so a title or a number is found by looking down one edge. What else the row says is at its end.

Every `Avatar` of an account is given its picture's address, in the confirmations and lists too.
With it, it's an empty disc on `lo-bg-raised` until the picture has loaded, which then fades in over
it in one Swap. Its initials show only with no address, or once the picture can't be loaded, so a
picture on its way never shows as someone's letters. One whose picture the window already holds
shows it from the first frame, and one the window has drawn before, as on a card drawn again, comes
back without the Swap. Each avatar drawn with a picture new to the window fades in, however many
share its address. A picture that changes behind its address, as a bot's does when its app's moves,
is drawn again at a new address (`redrawPictures`), since the window keeps each picture it has drawn
by its address: the empty disc, then the Swap, once.

## Code and diffs

- Every code view is CodeMirror 6, themed by `css/code.css`. Lo's own decorations use `.lo-*`
  classes; CodeMirror's merge classes (`cm-changedLine`, `cm-changedText`, `cm-mergeSpacer`,
  `cm-collapsedLines`) share the same rules.
- Side by side by default. Both sides stay on one row grid: a wrapped line, or a thread between
  lines, on one side leaves space (`lo-spacer`) on the other.
- **A marker sits against the code it's about.** Line numbers, then the thread lane, then the
  overview lane on a side that shows new lines, then the code. A lane is as wide empty as full.
- **A range is a bracket with its mark at the foot.** A thread and an overview note draw the same
  way, from the same code (`ui/code/ranges.ts`): the mark on the range's last line, a stem up its
  lane to a tick on its first, and its rows on `lo-selected` while it's lit, which is under the
  pointer, open, or where a key landed: its lines, and on its side the folds and empty space between
  them, so it reads as one block. A thread's mark is the `message-square` bubble in the thread lane,
  amber while unresolved or pending, grey once resolved or out of date. An overview note's is the
  Powder ball in the overview lane. Only the mark, its colour and its lane tell them apart. At rest
  a stem and its tick are a hairline of the mark's colour (`lo-warning-line`, `lo-border`,
  `lo-accent-line`), and lit, the colour at full strength (`lo-warning`, `lo-fg-muted`,
  `lo-accent`); a stem is square where its rows meet, and round only at its ends.
- **Ranges that overlap nest.** In a lane each range keeps a stem of its own, in the first free of
  three slots 4 px apart, the earliest start outermost, and a stem skips the row of another's mark.
  Ranges that end on one line share its mark and open together. One range is lit at a time, so no
  line carries two grounds.
- **A thread or an overview note opens over the code, not in it.** With Threads and overview notes
  at "Beside lines", the default, a thread, a reply and a new comment's box open in `ThreadPopover`
  under the last line they're about, and no line of code moves. It never covers its own lines unless
  they fill the pane. "Between lines" draws them in the flow, with space on the other side.
- **A hover previews, a click pins.** A preview is the pinned popover without its keys, so pinning
  moves nothing. One popover per code view, and one for an overview's code blocks, in its scroll.
- **Filler is quieter than code.** Everything in a diff that isn't code (that space, folds of
  unchanged lines, the row under a file's header) sits on one flat ground, `lo-diff-filler`, in type
  smaller and dimmer than code. Only a run of space three lines tall or less is hatched, so a line
  missing on one side still reads as missing, and a run is hatched or flat throughout. A side with
  none of a file's lines, as an added or deleted file's, is flat: a missing file isn't a gap.
- **Only code is painted as selected.** What's between its lines, as a header or a thread, keeps its
  own ground while the lines around it are selected. So that ground is opaque, filler too:
  `--filler` is `lo-diff-filler` over `lo-code-bg`. A fold is code: its row takes the ground of
  picked lines, whole, as soon as the selection reaches into it.
- **A fold opens from its ends.** Its row says how many lines it holds. A click shows 20 of them at
  the end it's nearer, and the code at that end stays where it is on screen. Under the pointer, or
  with the cursor on it, the row offers `First 20`, `Last 20` and `All`, the one a click runs picked
  out. A short fold opens whole and offers none, and one at the top or the foot of a file opens from
  the end its changes are at.
- Long lines wrap. Wrapped lines continue four columns past the line's own indent (`--ind`), and at
  most a third of the way across the view, so a line indented far in changes no other line. No line
  breaks between its indent and a word too long for any row, which would leave its first row empty:
  the word breaks inside.
- Whitespace changes show by default; a re-indented line highlights only its new leading spaces.
- Generated files, lockfiles and very large files start collapsed with a reason and a way to open
  them. The way is a button under the file's header that says what a click shows, "Expand file" or
  "Show 18,000 lines", and runs what `za` runs there. Its tooltip gives the key.
- Code is set as written: no ligatures. Every rule that sets the mono face turns them off with it.
- A file's header reads once across both sides, so its path has the room of both, not of a side. Its
  arrows go to the change before and the next, from the cursor, or from what's on screen of a file
  the cursor hasn't come to. They're shy, as its `⋯` is, but in the pinned header, where they always
  show. The file you're in stays pinned at the top of the diff, on an opaque band: the next file's
  header pushes it up as it comes under it, in step with the scroll, and the row is that file's once
  its header reaches the top. A jump to another file swaps the row's content in one Swap. What
  belongs to the file and not to a line (the button that shows its lines, a wait, a `Problem` such
  as a refused "Mark viewed") is under its header, never a toast.
- **The viewed ball is a checkbox drawn as the ball.** It has a checkbox's semantics
  (`role="checkbox"`, `aria-checked`, named "Viewed") and is never drawn as a box. A click marks or
  unmarks the file, as `e` does. Its tooltip is what a click does, with the key: "Mark viewed" or
  "Unmark viewed", or the reason while it can't. A file changed since it was viewed isn't viewed:
  its ball is the amber ring, unchecked, and "Changed since viewed" is written beside it in the
  header, in amber, so the third state is in words and not only in the ball. The tooltip stays the
  command.
- **A `+` follows the pointer down the gutter** beside each line that takes a comment. It sits in
  the threads' lane, where the comment's mark will be, so it covers no number, takes no room and
  moves nothing, and it's gone over a header, a thread or a box, and once the view scrolls or the
  seam moves. It's placed in what scrolls, so a wheel or a swipe over it scrolls the view, as on the
  code beside it: Chromium gives one over a `position: fixed` control to the window. **The line's
  number is its control too:** a click anywhere from the number to the `+` comments on that line, as
  `c` does, and that much of the gutter tints under the pointer (`lo-hover`). A line whose lane
  already holds a mark shows no `+`, and its number comments all the same. The `+` is an outline
  until it's pressed, when it fills: the accent is spent on the press, not the hover. On a line that
  takes no comment it's dimmed from the first frame. A drag from it comments on the lines it
  crosses, which take the picked ground (`lo-code-line-selected`) as it goes, with the folds and
  empty space between them. A code block in an overview has the same `+` beside its lines.
- **What you open is in view when it opens.** A comment box, a thread or a peek that opens scrolls
  its pane the least that shows all of it, at once, with `reveal` (`block: 'nearest'`), and never
  with `scrollIntoView`. One taller than its pane shows from its top. A comment box does this itself
  whenever it takes focus (`Composer.focus()`), and keeps itself in view as it's laid out, until the
  reader's next key, press or scroll. It keeps `lo-sp-8` under it (its `scroll-margin-bottom`, which
  `reveal` honours), so its ring shows whole above the pane's foot. What cuts off what it holds, as
  an overview's code block keeping its height as its code comes, shows it whole first: a code view
  says what it's showing (`askToShow`) as its cursor moves and before a thread or a box opens on a
  line, and the holder lets go when that's in the part cut off, or focus goes there. What the reader
  changes in it, by a key or the pointer, as a box they open, type in or close, it takes at once,
  wherever it is: what a box pushes down is never cut off, and a box closed leaves no room. A holder
  cuts what it holds between two lines, never through one, where its contents mark their rows
  (`ROWS_ATTRIBUTE`), as a code view's lines are.
- **A box that grows keeps its foot in view**, as an editor keeps its caret. With focus in it, a box
  that grows as a line is typed, its preview is drawn or its text wraps in less width scrolls its
  pane the least that keeps `lo-sp-8` under it. One that shrinks moves nothing, and one whose foot
  the reader scrolled off screen stays where they left it.
- **A pane's end never comes up the screen by itself.** What gets shorter at the end of a pane
  scrolled there, as a comment box at the end of the timeline or the diff shrinks, sends or closes,
  leaves room at the end rather than pulling the scroll back, which would move everything on screen
  down. The room goes as the reader scrolls it off screen. A pane that ends in comment boxes keeps
  its end with `keepEnd(pane)`; the overview keeps its own (`holdPlace`). In a thread's popover the
  box's foot stays at the popover's, and the popover keeps its edge by its line.

## Comments

**Every place you write is the same box.** A new comment on lines, on a file or on the pull request,
a reply and an edit are all `CommentBox` (`packages/desktop/ui`), around the one editor the code
view makes (`compose` on a code view, or `createComposer` outside one). A feature never draws its
own.

The review's summary, in the submit dialog, is the same editor in the same frame, with the same head
(`CommentBoxHeadBar`), notes, upload rows and foot bar (`CommentBoxFootBar`); it has no "Discard
draft". While its review is sent, and until Lo knows how that went, it's held as text, not as a card
(`hold(true, { empty: 'No summary', icon: 'file-text' })`): it keeps its height, head and foot, its
text is read-only in `lo-fg-muted`, and Write | Preview and "Attach files…" dim.

- **Head.** What the comment is on, at the left, in the words a line is named everywhere: "Line 3",
  "Lines 39–41", "Line 3, removed", "File", "Pull request", "Reply", "Edit", "Summary". Why it's on
  that, where the reader asked for something else, is one quiet line under it (`why`). Write |
  Preview is at the right, then the control that closes the box (`close`), which keeps the draft.
  "as login" shows only when more than one account is signed in. On a new comment on lines those
  words are a button: its menu, its keys and the bracket's two ends in the gutter change the lines,
  and the box keeps its text. In an overview's code block they're a button on any new comment,
  wherever it goes, and the lines change within those the block shows. Each end's tooltip, which end
  it is and its keys, shows over its line, where the box mostly is under it, and never over the box:
  under its line where the box, or the popover it's in, is over it.
- **Body.** The editor, or its preview. The box has one ring, which is its focus; nothing inside it
  has another. An empty box under the pull request says what it's for in a quiet hint (`hint`):
  "Comment on #264"; one whose head says it, as a reply's does, has none.
- **Foot.** "Attach files…" as an icon button at the left, then "Discard draft", which a box with no
  text keeps the room of and doesn't show (`empty`); the actions at the right, each with its key,
  always in one order, "Send now", then "Add to review", however the box was opened. Only the fill
  moves, to the main one, and `⌘⏎` with it: `⌥⏎` is the other's.
- **Narrow.** Between lines, side by side, a box is never narrower than 256px: where its side of the
  diff is, it takes both sides, over the room kept for it on the other. The head and the foot are
  one line each at any width, and give up what they must (`useGiveUp`): the foot its key chips, then
  the words of "Discard draft", then its hint, then the actions' words for their icons, the filled
  one's last; the head who it's from, then the switch's key chip, then the words of Write and
  Preview for their icons, before what the comment is on is cut short. In a box taller than its
  pane, the foot stays at the pane's foot.
- **Actions.** "Add to review" and "Send now" under a line or a thread, "Send" under the pull
  request, "Save" in an edit. While a review is pending GitHub adds every comment to it, so the box
  has "Add to review" alone. A dimmed action says why in its tooltip.
- **Opening.** The box is open in the frame after the key, which waits for nothing: what Lo still
  has to ask, the box says once it knows. The box at the timeline's end opens under the first rows
  of the timeline's skeleton while its rows are read, and stays where it is as they come above it. A
  reply, an edit or a comment asked for on a thread's row in a list opens before the diff shows the
  thread: over the foot of the middle view, as wide as a thread's popover, its quiet line saying
  where it's going. It has focus and a name for a screen reader from the press, shows once the wait
  has run 300 ms, and goes under the thread as it is.
- **Sending.** At the press the text is taken as it is, and focus goes back to where the box is: the
  line, or the list. A comment on lines or a file, or a reply, is its thread's comment from the
  frame after the press: its box goes, and its card is drawn as every thread is, in its place and at
  its size, in the lane, the threads panel and each count (`going` on `Thread`). Nothing says it's
  on its way for the first 300 ms, then a small ring does, in the room its time takes. GitHub's
  answer puts its time there and changes nothing else: the card is the same one, under the ID GitHub
  gave (`was`). A comment on the pull request itself is the timeline's last row in the same way
  (`going` on `TimelineComment`), and a new, empty box is at the end in the same frame, whole on
  screen and with the focus the sent one had: the next key typed goes in it, and `Esc` goes to the
  comment. An edit is its comment's new text, in its card, from the press, with the ring where its
  time is. A send that fails takes the comment away and opens its box again in its place, with the
  text as it was, under a note that says what wasn't sent and why, in the danger tone; out of sight,
  or with another box open beside the lines, its draft's mark stays and a toast says so. The box at
  the timeline's end has it back only while nothing else is written there; otherwise a toast says
  it, and shows it there. The box's own action sends it again: a note never offers a second button
  for what a button under it does. A screen reader hears each step from the comments' one live
  region (`tell`): that it's sending, that it was sent, or the note. A note takes focus back into
  its box only where the reader has done nothing since the send: one who went on keeps their place.
- **An edit's box is the comment.** While it's open the comment's text shows once, in the box: the
  thread's card draws without that comment and offers no reply meanwhile.
- **Never a blind resend.** When GitHub's answer never came, nobody knows whether the comment
  posted, and sending it again could post it twice. Its card says "Checking…" where its time will be
  while Lo looks for it, and a thread that's only that comment says no state but "Pending", where
  that's known. If three looks can't tell, its box opens again, saying "Comment not confirmed", and
  offers "Check again", which only looks. Its buttons are dimmed with "Check again first" until Lo
  knows: found, the card takes the box's place; not found, the box's action sends it again. An edit
  and a resolve follow the same rule: a card's "Resolve not confirmed" offers "Check again", and
  "Try again" only once Lo has read that the thread isn't resolved. A comment the reader deleted is
  back in its place, saying "Checking…", once the first look finds it still there. One sent while
  the reader's review waits for another comment says "After your review" where its time will be.
- **A change shows as done.** A resolve, an unresolve or a delete shows from the frame after the
  press, wherever its thread is drawn or counted: the card is resolved and folds, or the comment is
  gone, and its thread with it when that was its only one. After 300 ms a small ring takes the place
  of the icon in the Resolve button (`resolving` on `Thread`), its word unchanged; its answer lost,
  it says "Checking…" until Lo knows. One that didn't go, or that GitHub refused, puts the card
  back, with "Couldn’t resolve the thread" and why under it. A review submitted shows as done in the
  same way: its comments lose "Pending", nothing counts them as pending, and it's the timeline's
  last row (`going` on `TimelineReview`). One change to a thread at a time: while one is on its way,
  the menus dim resolving it and deleting from it, with what's on its way as the reason
  ("Resolving…"). In the threads panel the thread the reader put the keyboard on stays listed as it
  changes, whatever the filter, until the keyboard or focus leaves it, or `j` or `k` has nowhere to
  go. As it goes, the keyboard goes to the next.
- **Said where it's seen.** A send, an edit, a resolve or a delete that fails, or can't be
  confirmed, where its card or box isn't on screen to say it, as beside lines once its popover has
  closed, scrolled away or in another view or tab, is said in one toast, in its note's tone, whose
  "Show thread" ("Show comment" in the timeline) shows it where its card or box says the rest.
  Several on one pull request for one reason are one toast, "Couldn’t resolve 3 threads", which
  shows the first. From another tab the toast names the pull request, "Couldn’t send the comment on
  #41", a change's with its repo where another's is on screen, and once its own tab has closed, its
  "Open draft" opens that again on the draft. A resolve or a delete that ended with no window to say
  it, as Lo quit, is said by the next to open, and its "Show thread" opens the pull request at it.
  Its thread's mark has the dot while the card or box says it. Nothing is sent again from the toast.
- **Attached files.** A file goes in at the cursor as a placeholder while it uploads. If the upload
  fails or is refused, Lo takes the placeholder out itself and the file's row says what happened. A
  comment sent meanwhile is its card from the press, as any is, saying "Uploading…" where its time
  will be, and goes once its files are in. Where one didn't attach, its box is open again, saying
  so. Until it goes, its Edit takes it back into its box. What Lo changes in the text itself, as a
  link taking its placeholder's place, is no step of the box's undo (`Composer.replace` with
  `record` false): undo goes on past it to what the reader typed.
- **A line reference is data.** What a comment is on is held as its side, lines and revision
  (`LineRef`) and worded in one place (`lineRefText`): "Line 3", "Lines 39–41", "Line 3, removed",
  with "· r2" where the revision isn't the one on screen. Never build the words by hand.
- **Lines.** Something to know that needs no answer is one quiet line over the foot's controls
  (`lines`): "Draft from 12 min ago". Something that stops the comment going, with what to do about
  it, is a note over the editor (`notes`), with its buttons.
- The mode chip shows only with Vim keys on, in the box that has focus.

`CommentBoxHeadBar`, `CommentBoxNotes` and `CommentBoxFootBar` are the same parts for a caller that
draws them in the parts a code view makes (`BoxFrame`); `CommentBox` draws all of them around an
editor given as its child.

**A comment's tags never show as written.** A comment, a review or a description is drawn from its
Markdown until GitHub's rendering of it is in. One whose Markdown holds an HTML tag, which only
GitHub's rendering draws, holds three `Skeleton` lines at its line height instead (full, full and
60%), and its rendering takes their place in one Swap. Its Markdown shows only when no rendering is
coming, or when the reader just sent or saved it: their own text never leaves the screen. One that's
edited keeps showing what it showed until its new text can take its place. Lo keeps each rendering,
so a comment that still says what it did draws from it the next time, in its first frame. Draw a
comment's text with the comments feature's `Post`, which does this.

**A link says where it goes.** Its words can say anything, and nothing else in the window shows the
address, as a browser's status bar does. So a link in a comment, an overview or the timeline's
events shows it in a tooltip, under the pointer or for focus a key moved to it, and a screen reader
hears it as the link's description. The host is always whole, and what's after it is cut with an
ellipsis past 60 characters. A link whose words are its address shows none, nor does one to a place
in the same text. One Lo can't open, such as `http://localhost:3000`, says "Copies
http://localhost:3000", and once it's pressed, "Copied link" for two seconds, or "Couldn’t copy the
link" in `lo-danger`. A text's links share one tooltip, and so do a timeline's links and times
(`TipsProvider`): a `Tooltip` around each would take longer to draw than a long comment.

**Text that changes is drawn into the elements it's in.** `Markdown` matches each part of a new tree
to the one before, so an open fold stays open, an image isn't loaded again, and the selection and
the focus stay where they were. Give it the new tree, never a new `key`.

**GitHub's alerts look as GitHub draws them,** wherever Markdown is drawn: a comment, an overview, a
hover card. Each starts with its icon, 16 px, then its word, both in its tone, with Lucide's nearest
to GitHub's octicons: Note (`info`) in `lo-info`, Tip (`lightbulb`) in `lo-success`, Important
(`message-square-exclamation-point`) in `lo-important`, Warning (`triangle-exclamation-point`) in
`lo-warning`, and Caution (`octagon-exclamation-point`) in `lo-danger`. The Markdown renderer draws
them.

**Code in a comment is colored as GitHub colors it,** in the `lo-syn-*` tokens. Only GitHub's
rendering says the colors, so the code comes first, at its final size, and never waits for them:
they come in place, and move nothing. A `diff` block's changed lines have the diff's tints, across
the block, on the code's own ground, and what Git writes about them is in `lo-fg-muted`. Past 4,000
lines of diffs in one comment, the rest are plain. Copy shows at a block's corner under the pointer
and for focus in it, over the code, which keeps its room. Copy takes the code as it's written, so a
character nobody sees shows in it as a mark, as in a name (`ShownText`). A permalink to code shows
the code, as GitHub does: under a head with a link by its file's name, then its lines and commit,
"lines 12–14 · 0123abc", and with its lines' numbers beside it. Where the name doesn't fit, its
folders are cut, never the file's own, and the link's tooltip has the whole path. Where the diff has
those lines, at the commit it's at, the link goes there, and its tooltip says so: "Shows lines 12–14
of src/wrap.ts in the diff". Any other goes to GitHub. The head says only what the link's address
does: no commit or line it doesn't name. The Markdown renderer draws them all (`Fence`), with the
link an extension's `source` gives.

**An image has its box from the first frame,** and the box doesn't change while it's on screen. It's
the size the text gives, or else the one the image turned out the last time it was shown, which Lo
keeps, or 853 by 480 px for an attachment never shown. The image is fitted in it, from its top left,
never larger than it is, and the box takes the image's own size once it's off the screen. Give
`Markdown` its `sizes`. Only a badge that was never shown takes its place as it comes. After 300 ms,
an image on its way has a `lo-hover` ground.

**An image that can't be shown** leaves its words in its place, or `image-off` when it has none, in
its box while that's on screen. In a link, as a badge is, they're part of that link; elsewhere,
they're one to the image itself. It's tried again once the network is back.

**A video plays in its place,** wherever Markdown is drawn, with Lo's own player (`Video`).

- **Its box never changes size:** 16 by 9 over a 32 px bar, as wide as the text up to 853 px, from
  the first frame, whatever shape the video turns out to be. Its first picture is asked for once
  it's within a screen of the one on screen, three at a time and the nearest first. One the reader
  plays never waits.
- **At rest** it has a play disc in the middle, and its bar says the file's name, where GitHub's
  HTML does, and its length. Once it's played or moved, the bar has the time and the scrubber
  instead. Sound, Show large and Open on GitHub stay at the bar's end.
- **Nothing plays by itself,** one plays at a time, and it pauses once its view is hidden. Sound
  starts off, and the reader's choice is every video's while the window is open.
- **Keys** are its own while focus is in it, which a click gives it: `Space`, `←`, `→` and `⏎`
  (`takeKeys`, and `editor: 'first'` in `keys.ts`). Every other key is the view's. It's one stop for
  `Tab`, then Sound and Open on GitHub.
- **Large,** it's the same element, grown from its place over the scrim, at the video's own shape
  and 40 px clear of the window's edges. `Esc`, `⏎` or a click outside closes it, and `f` fills the
  screen. No other key does anything, with a modifier or without, but the app's own, as `⌘Q`:
  nothing behind it hears one.
- **A wait** shows a spinner in the disc after 300 ms, once the reader has played it. **A failure**
  says "Couldn’t play the video" in the picture's place, with "Try again"; it's also tried again as
  the network comes back, and plays on from where it was.

## Overviews

- The overview is a document: an outline on the left, the article at reading measure, wide blocks
  (code, figures, walkthroughs) up to 840 px.
- Lo renders only its own blocks. The writer chooses which sections exist and their order; never
  assume the default five.
- Code blocks show the real code at the overview's commit, as a diff. Flag lines that changed since
  (`CodeFlag`), with Compare at the flag's end; say plainly when code is missing or a reference
  doesn't resolve.
- An overview written for an older push says so over its text (`OutOfDate`), with Compare beside.
  Where the button doesn't fit beside the text, there or in a code block's flag, measured as
  `useGiveUp` measures, never at a width, it's one column: the icon centred on the first line, the
  button `lo-sp-8` under the last line, its left edge on the text's, and no more room held than its
  widest lines take. Both name the commits by their short ids until the revisions are read, then as
  "r1" and "r2", so each is laid out for its short ids (`widest`, drawn out of sight under what it
  says): beside or one column, and as tall, by its width alone, and nothing under it moves as the
  names come.
- **A row whose words change as names come is laid out for its widest.** Where what a row says waits
  on a read, as a commit's short id waits on its revision's name, give it the words at their widest
  to hold the room of (`widest` on `OutOfDate` and `CodeFlag`), so what it gives up, and its height,
  never change as the names come.
- Figures use the `fig-*` colors only. `figures.md` is the contract for agents that draw them.
- A term has one underline, whoever linked or found it, and whoever defined it: its card and its row
  say which. A neutral tag, "Joins at merge", is one that waits for the pull request, "May have
  joined" one that waited for it, merged, until it's known whether it joined, "Not joined yet" one
  that didn't, and a blue one, "Suggestion", one defined another way than the glossary's. Where the
  glossary has another definition, it's under them, after "In the glossary".
- A term's card shows its definition, who it's by and what can be done to it. It takes no focus: the
  term's keys and menu do what its buttons do. History and suggestions open in the term's row.
- One dialog adds a term and edits one: its definition, its preview and its other forms, with the
  name a field only while it's new. On an open pull request's overview, a new term, or one that
  waits, has "Joins the glossary" under them, a `SegmentedControl` of when, and what each comes to
  in a line under it. Saved with a field empty, it says under that field what to enter, until it
  holds something.
- A term is drawn by `TermRow` wherever it's listed, with one menu. A term the reader ignores is
  plain text, and waits in the "Ignored" group at the list's end.
- A section's heading folds it. Nothing is hidden: a collapsed section keeps its heading, and the
  tl;dr never collapses. What goes into a collapsed section expands it first. Its row in the outline
  says so with the heading's chevron, pointing right, in its ball's place: `lo-fg-subtle`, or Powder
  while it's the section on screen.
- The stack overview is a subject of the Overview view, not a layer. Its list of layers is Lo's,
  drawn live from the stack, with when each merged or closed where its review's word was. While a
  layer's overview is read, its row holds three lines, and what comes keeps the room of what the row
  said first. An overview that names a stack has the line that says so's room from the first.

## Writing

Every string a person reads follows `writing.md`: its rules, its terms (a pull request as of one
push is a revision, written r3) and the shape of each kind of message. Nothing here restates it.

## Do and don't

**Do**

- Take every color, size and radius from a token.
- Show the key on every control that has one.
- Keep one accent, one main button and one focused thing per view.
- Pair every status color with a word or an icon.
- Check both themes, and check them at the window's real density.
- Use the files in `brand/logo/` for the mark, in `lo-mark`, and `LogoMotion` where it moves.
- Use a move for anything that appears, leaves or changes size.

**Don't**

- Color the mark, or put it in the interface's chrome.
- Write hex values, pixel font sizes or new shadows in components.
- Use Powder, green, red or purple for decoration.
- Add gradients, glows (other than the focus halo), colored left-border cards or emoji.
- Use the system font, or load fonts from the network.
- Hide focus, or show hover styles that the keyboard can't reach.
- Make anything wait for an animation, or scroll the window.
- Import a popup from Base UI in a feature.
- Give an element a `title`: the tooltip is Lo's `Tooltip`.
- Copy macOS-only window chrome, or assume `⌘` exists on Linux.
- Write an `<svg>` icon in a component, or type a symbol the fonts don't hold.

## Where things are

| Path                                       | What                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `tokens.json`                              | Every color (both themes), shadow, space, radius, size, type style, duration and curve. The one source for values. |
| `syntax.json`                              | The syntax tokens `code.css` styles as `lo-syn-*` classes, numbered as highlights number them.                     |
| `css/index.css`                            | Imports the stylesheets in order. The app imports this file.                                                       |
| `css/tokens.css`, `css/type.css`           | Generated from `tokens.json`. Don't edit.                                                                          |
| `css/foundation.css`                       | Focus rings, font aliases, tracking, layers, platform insets.                                                      |
| `css/base.css`, `code.css`, `overview.css` | Element defaults and the Reduce Motion rule, CodeMirror and diffs, the overview.                                   |
| `keyboard.md`, `figures.md`, `writing.md`  | Key rules and focus, figure colors for overview agents, interface copy.                                            |
| `assets/Logos/README.md`                   | The rules for the logo files in `brand/logo/` and `brand/icon/`.                                                   |
| `scripts/build.mjs`                        | Regenerates the generated files.                                                                                   |
| `stylelint.config.mjs`                     | Keeps the plain CSS on the tokens.                                                                                 |

To change a value, edit `tokens.json` and run `node design/scripts/build.mjs`, then commit the
generated files with it; CI fails when they're out of date. Everything inside the app sits under an
element with `class="lo-app"`; set `data-theme="light"` on `<html>` for the light theme, or on any
element to pin one.
