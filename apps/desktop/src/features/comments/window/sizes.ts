// How big the images in posts are, as main measured each: what it kept from earlier runs is asked for
// as the window starts, before any post is drawn, and it says the rest as it reads or fetches them.

import { knowSize } from '../../../window/images.ts';
import type { MeasuredImage } from '../contract.ts';
import { main } from './main.ts';

export function followSizes(): void {
  const know = ({ address, width, height }: MeasuredImage) => knowSize(address, { width, height });
  main().subscribe('measured', know);
  main()
    .sizes()
    .then((kept) => kept.forEach(know))
    .catch((error: unknown) => console.error("Lo couldn't read images' sizes:", error));
}
