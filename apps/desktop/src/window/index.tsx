import { codeTypeface } from '@lo/ui/code';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';

import { contract as app } from '../features/app/contract.ts';
import { listenForBackground } from './background.ts';
import { startCommands } from './commands/index.ts';
import { featureViews, startFeatures } from './features.ts';
import { client } from './ipc.ts';
import { failViewsLoudly, Slots } from './slots.tsx';
import { Window } from './Window.tsx';
import { goOnWriting } from './writing.ts';

// Zod would otherwise try compiling its parsers with `new Function`, which the window's content
// security policy blocks.
z.config({ jitless: true });

// The design system's platform rules key off these. On Linux the window is frameless, with the
// system's controls drawn over the end of the tab strip.
if (navigator.platform.startsWith('Linux')) {
  document.documentElement.dataset.loPlatform = 'linux';
  document.documentElement.dataset.loFrame = 'custom';
}

// In a build run from source, a view that fails stops the window too, so its tests can't miss it.
client(app)
  .info()
  .then(({ packaged }) => failViewsLoudly(!packaged))
  .catch((error: unknown) => console.error("Lo couldn't ask how it was built:", error));

// The code's italics are asked for before any code needs them: it would be drawn in a stand-in face
// for a frame, whose lines can stand taller, moving those under them.
void codeTypeface();
// Main hands the window a port to the background process as soon as the page loads.
listenForBackground();
// The registry listens before any feature starts, so it sees every key.
startCommands();
// After a crash, what's typed goes on into the box it was typed in, and runs no command.
goOnWriting();
startFeatures();

const root = document.getElementById('root');
if (!root) throw new Error('Lo’s page has no #root element.');
createRoot(root).render(
  <StrictMode>
    <Slots views={featureViews()}>
      <Window />
    </Slots>
  </StrictMode>,
);
