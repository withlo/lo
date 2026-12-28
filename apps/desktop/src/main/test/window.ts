import { EventEmitter } from 'node:events';

import { createPages, type Page, type PageContents } from '../pages.ts';

/** One of Lo's windows, whose page a test has crash and load again, or go with it as it closes. */
export class TestWindow implements PageContents {
  readonly #events = new EventEmitter();
  readonly #pageOf = createPages();
  #closed = false;

  on(event: string, listener: () => void): this {
    this.#events.on(event, listener);
    return this;
  }

  isDestroyed(): boolean {
    return this.#closed;
  }

  /** The page it shows now, as the one that sent a request. */
  page(): Page {
    return this.#pageOf(this);
  }

  /** Its page's process is gone, and the window stays as it was. */
  crash(): void {
    this.#events.emit('render-process-gone');
  }

  /** It loads its page again. */
  load(): void {
    this.#events.emit('did-navigate');
  }

  close(): void {
    this.#closed = true;
  }
}
