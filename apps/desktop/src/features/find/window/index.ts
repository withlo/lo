import { handlers } from '@lo/ui/commands';

import type { WindowFeature } from '../../../window/features.ts';
import keys from '../keys.ts';
import {
  closeHere,
  closeReady,
  moreReady,
  openBar,
  openReady,
  showMore,
  step,
  stepReady,
} from './bar.ts';

export default {
  commands: handlers(keys, {
    open: { run: openBar, enabled: openReady },
    next: { run: () => step(1), enabled: stepReady },
    previous: { run: () => step(-1), enabled: stepReady },
    slash: { run: openBar, enabled: openReady },
    nextAgain: { run: () => step(1), enabled: stepReady },
    previousAgain: { run: () => step(-1), enabled: stepReady },
    more: { run: showMore, enabled: moreReady },
    close: { run: closeHere, enabled: closeReady },
  }),
} satisfies WindowFeature;
