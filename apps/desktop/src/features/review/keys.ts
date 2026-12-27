// The review's key: `⌘⏎` submits your review of the pull request on screen, through a dialog that
// asks for a verdict and a summary first. It works anywhere in a pull request's tab but where `⌘⏎`
// sends what's in front: a comment box, the merge panel, a dialog; and in the palette or a menu.
// "Submit review…" in the header opens it too, and so does the status bar's item for your pending
// review.

import { defineCommands } from '@lo/ui/commands';

export default defineCommands('review', {
  /** Opens the submit dialog for the pull request on screen, or the layer of a stack on screen. */
  submit: {
    label: 'Submit review…',
    group: 'Review',
    keys: ['cmd+enter'],
    when: { except: ['box', 'merge', 'commit', 'dialog', 'palette', 'menu'] },
    bar: { menu: 'Review', section: 'review', order: 10 },
    control: 'Submit review… in the header, beside the merge status',
  },
});
