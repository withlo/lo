import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { githubTree } from '@lo/markdown';

import { Markdown } from '../../../packages/desktop/ui/src/markdown/index.ts';

export const draw = (html: string): string =>
  renderToStaticMarkup(
    createElement(Markdown, {
      tree: githubTree({ html, markdown: '' }),
      className: 'lo-prose lo-prose--comment read-comment',
    }),
  );
