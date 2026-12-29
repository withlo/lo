// The page the news spec drives: a timeline's rows and the box at their end in a pane 400 px tall,
// and the button that says what's new between them. The spec works it through `window.news`. Nothing
// moves, so what it measures is where things come to rest.

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { testCommands } from '../../test/commands.ts';
import { holdRegistry } from '../../src/commands/control.ts';
import { Registry } from '../../src/commands/registry.ts';
import { setMotion } from '../../src/motion.ts';
import { Timeline, TimelineEnd, TimelineNews, TimelineRow } from '../../src/Timeline.tsx';

holdRegistry(new Registry({ system: 'mac', commands: testCommands() }));
setMotion('reduce');

/** A command with a key, as the timeline's own has. */
const COMMAND = 'overview.nextBlock';

interface Drawn {
  /** What's new, as the button says it. */
  readonly says?: string;
  /** The end of the rows is out of sight above the pane. */
  readonly above?: boolean;
  /** How tall the box at the end is. */
  readonly box: number;
}

const root = createRoot(document.getElementById('root')!);

/** Draws the timeline at once: React would do it when it gets to it, frames late on a slow machine. */
function draw({ says, above = false, box }: Drawn): void {
  const timeline = (
    <div
      id="pane"
      className="relative overflow-y-auto bg-bg text-fg"
      style={{ height: '400px', width: '700px' }}
    >
      <Timeline
        links={{ commit: (oid) => oid, follow: () => undefined }}
        news={<TimelineNews command={COMMAND} says={says} above={above} />}
        end={
          <TimelineEnd
            marker={{ login: 'tess-okafor' }}
            news={says !== undefined && above ? { command: COMMAND, says } : undefined}
          >
            <div id="box" style={{ height: `${box}px` }} />
          </TimelineEnd>
        }
      >
        {Array.from({ length: 12 }, (_, row) => (
          <TimelineRow key={row} marker={{ glyph: 'comment' }}>
            <div style={{ height: '60px' }}>Row {row + 1}</div>
          </TimelineRow>
        ))}
      </Timeline>
    </div>
  );
  flushSync(() => root.render(timeline));
}

const news = {
  /** Draws the timeline as `drawn` says, scrolled to `scroll`, and says where things are then. */
  async draw(drawn: Drawn, scroll: number) {
    draw(drawn);
    await window.waits.frames('the timeline drawn', 2);
    const pane = document.getElementById('pane')!;
    pane.scrollTop = scroll;
    await window.waits.frames(`the pane scrolled to ${scroll}`, 2);
    const { top, left } = pane.getBoundingClientRect();
    const at = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top - top,
        bottom: rect.bottom - top,
        left: rect.left - left,
        right: rect.right - left,
      };
    };
    const button = pane.querySelector('button');
    const middle = button?.getBoundingClientRect();
    const hit =
      middle &&
      document.elementFromPoint(middle.left + middle.width / 2, middle.top + middle.height / 2);
    return {
      height: pane.scrollHeight,
      rows: at(pane.querySelector('ol')!),
      box: at(document.getElementById('box')!),
      buttons: pane.querySelectorAll('button').length,
      button: button ? at(button) : undefined,
      /** Nothing is over the button. */
      clear: button !== null && hit !== undefined && button.contains(hit),
    };
  },
};

declare global {
  interface Window {
    /** What the news spec drives the page with. */
    news: typeof news;
  }
}

window.news = news;
draw({ box: 200 });
