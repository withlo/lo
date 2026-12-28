// The pages in Lo's windows. A window outlives its page: one that crashes loads again in the same
// window, and the new page never asked what the last one did. So whoever has to know that what it's
// told is heard keeps the page that asked, not the window. Nothing here calls Electron.

/** A window's page, from its first request until it goes. */
export interface Page {
  /** Whether it's there still, to hear what comes of what it asked. */
  listening(): boolean;
}

/** What `createPages` uses of a window's contents: Electron's `WebContents`. */
export interface PageContents {
  on(event: string, listener: () => void): unknown;
  isDestroyed(): boolean;
}

/** Makes what says which page a window's contents show now, for a request it sent. */
export function createPages(): (contents: PageContents) => Page {
  const pages = new WeakMap<PageContents, Page>();
  const followed = new WeakSet<PageContents>();
  return (contents) => {
    if (!followed.has(contents)) {
      followed.add(contents);
      // It loads something else, or the same again; or its process is gone, before it does.
      for (const event of ['did-navigate', 'render-process-gone']) {
        contents.on(event, () => void pages.delete(contents));
      }
    }
    const known = pages.get(contents);
    if (known) return known;
    const page: Page = {
      listening: () => !contents.isDestroyed() && pages.get(contents) === page,
    };
    pages.set(contents, page);
    return page;
  };
}
