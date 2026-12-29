// The page the find spec drives: a view of the app's with its find bar over it, in a frame the spec
// narrows and widens, which says what the spec has it say.

import { useState } from 'react';
import { createRoot } from 'react-dom/client';

import { commandsOf, defineCommands, holdRegistry, Registry } from '../../src/commands/index.ts';
import { barRoom, type Found } from '../../src/find.ts';
import { FindBar } from '../../src/FindBar.tsx';

const COMMANDS = {
  next: 'find.next',
  previous: 'find.previous',
  more: 'find.more',
  close: 'find.close',
};

const declared = defineCommands('find', {
  next: { label: 'Next match', group: 'Go', keys: ['enter'] },
  previous: { label: 'Previous match', group: 'Go', keys: ['shift+enter'] },
  more: { label: 'Show collapsed matches', group: 'Go', keys: ['cmd+enter'] },
  close: { label: 'Close find', group: 'Go', keys: ['esc'] },
});
holdRegistry(
  new Registry({
    system: 'mac',
    commands: commandsOf(declared).map((command) => ({
      ...command,
      handler: { run: () => undefined },
    })),
  }),
);

declare global {
  interface Window {
    /** Has the bar say what was found. */
    say: (found: Found) => void;
    /** The room a view that wide keeps for its bar. */
    room: typeof barRoom;
  }
}

function Scene() {
  const [found, say] = useState<Found>();
  window.say = say;
  return (
    <div id="view" className="relative middle-view" style={{ width: '1000px', height: '400px' }}>
      <FindBar open text="the" onText={() => undefined} found={found} commands={COMMANDS} />
    </div>
  );
}

window.room = barRoom;
createRoot(document.getElementById('root')!).render(<Scene />);
