import { expect, it, vi } from 'vitest';

import { imageSizes } from '../../../window/images.ts';
import type { MeasuredImage } from '../contract.ts';
import { followSizes } from './sizes.ts';

const { heard } = vi.hoisted(() => ({
  heard: new Map<string, (image: MeasuredImage) => void>(),
}));

const KEPT = 'https://camo.githubusercontent.com/1';
const NEW = 'https://camo.githubusercontent.com/2';

vi.mock('./main.ts', () => ({
  main: () => ({
    sizes: () => Promise.resolve([{ address: KEPT, width: 90, height: 20 }]),
    subscribe: (topic: string, listener: (image: MeasuredImage) => void) =>
      heard.set(topic, listener),
  }),
}));

it('knows how big the images main measured are, from earlier runs and as it goes', async () => {
  followSizes();
  await Promise.resolve();
  expect(imageSizes.of(KEPT)).toEqual({ width: 90, height: 20 });
  expect(imageSizes.of(NEW)).toBeUndefined();
  heard.get('measured')?.({ address: NEW, width: 7, height: 8 });
  expect(imageSizes.of(NEW)).toEqual({ width: 7, height: 8 });
});
