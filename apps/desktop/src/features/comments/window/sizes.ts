// How big the images in posts turned out, kept in main from one run to the next: what's kept is
// asked for as the window starts, before any post is drawn, and what's measured since goes to main
// together, a moment later. One that can't be kept is measured again the next time.

import { MAX_IMAGE_SIZE } from '@lo/markdown';

import { knowSizes, onSized } from '../../../window/images.ts';
import { MAX_SIZED_ADDRESS, SIZES_A_MESSAGE, type MeasuredImage } from '../contract.ts';
import { main } from './main.ts';

/** How long sizes are gathered before they go to main, in milliseconds. */
const GATHERED_FOR = 1_000;

const failed = (error: unknown) => console.error("Lo couldn't keep images' sizes:", error);

export function followSizes(): void {
  let gathered: MeasuredImage[] = [];
  const send = () => {
    const images = gathered.slice(0, SIZES_A_MESSAGE);
    gathered = gathered.slice(SIZES_A_MESSAGE);
    if (gathered.length > 0) setTimeout(send, GATHERED_FOR);
    main().measured({ images }).catch(failed);
  };
  onSized((address, { width, height }) => {
    if (address.length > MAX_SIZED_ADDRESS || Math.max(width, height) > MAX_IMAGE_SIZE) return;
    if (gathered.push({ address, width, height }) === 1) setTimeout(send, GATHERED_FOR);
  });
  main()
    .sizes()
    .then((kept) =>
      knowSizes(kept.map(({ address, width, height }) => [address, { width, height }])),
    )
    .catch(failed);
}
