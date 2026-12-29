// The review's keys: `A` approves the pull request on screen, and `⌘⏎` reviews it, both through a
// dialog that says what goes, the first on Approve and the second on Comment. They work anywhere in
// a pull request's tab but where keys type or `⌘⏎` sends what's in front: a comment box, the merge
// panel, a dialog; and in the palette or a menu. "Approve…" and "Submit review…" in the header open
// it too, and so does the status bar's item for your pending review.

import { defineCommands } from '@lo/ui/commands';

export default defineCommands('review', {
  /** Opens the submit dialog on Approve, for the pull request or the layer on screen. */
  approve: {
    label: 'Approve…',
    group: 'Review',
    // Vim's own `A` types at the line's end, which code never does here.
    keys: ['A'],
    opensField: true,
    when: {
      except: ['menu', 'dialog', 'palette', 'box', 'merge', 'commit'],
      mode: 'normal',
    },
    overVim: true,
    bar: { menu: 'Review', section: 'review', order: 5 },
    control: 'Approve… in the header, beside the merge status',
  },
  /** Opens the submit dialog for the pull request on screen, or the layer of a stack on screen. */
  submit: {
    label: 'Submit review…',
    group: 'Review',
    keys: ['cmd+enter'],
    opensField: true,
    when: { except: ['box', 'merge', 'commit', 'dialog', 'palette', 'menu'] },
    bar: { menu: 'Review', section: 'review', order: 10 },
    control: 'Submit review… in the header, beside the merge status',
  },
});
