import {
  app,
  MessageChannelMain,
  utilityProcess,
  type MessagePortMain,
  type UtilityProcess,
  type WebContents,
} from 'electron';

// electron-vite builds the process's script and gives its path as this import's default.
// oxlint-disable-next-line import/default
import backgroundEntry from '../background/index.ts?modulePath';
import {
  createConnection,
  handOver,
  type Connection,
  type HandOver,
  type Port,
} from '../ipc/jobs.ts';
import { backgroundEnvironment, type BackgroundSettings } from './environment.ts';
import { memoryWatch } from './memory.ts';
import { nextAttempt, restartDelay } from './restarts.ts';

/**
 * Main's own connection to the background process, for work main hands it, such as parsing a pull
 * request's files for the syntax index. Its jobs run one at a time, behind the window's. Jobs sent
 * before the process starts, or while it restarts, wait for it, and those it had fail as
 * `restarted`.
 */
export const mainJobs: Connection = createConnection();

/** Main's end of a channel, as a connection, or the code port's host, takes it. */
export function portOf(port: MessagePortMain): Port {
  return {
    postMessage: (message) => port.postMessage(message),
    addEventListener: (_type, listener) => port.on('message', ({ data }) => listener({ data })),
    start: () => port.start(),
    close: () => port.close(),
  };
}

export interface Background {
  /** Connects a window to the process each time its page loads, and again after each restart. */
  attach(contents: WebContents): void;
  stop(): void;
}

/**
 * Starts the background process and keeps it running. Main measures its memory while it works and
 * kills it past the cap ({@link memoryWatch}). After any exit it starts again, waiting longer after
 * each quick failure, and every window gets a new port, as {@link mainJobs} does; each fails the
 * jobs it had sent as `restarted`.
 */
export function startBackground(settings: BackgroundSettings): Background {
  const windows = new Set<WebContents>();
  let child: UtilityProcess | undefined;
  let startedAt = 0;
  let attempt = 0;
  let restart: NodeJS.Timeout | undefined;
  let stopped = false;

  const tell = (contents: WebContents, state: HandOver['state'], ports: MessagePortMain[] = []) => {
    // A page that crashed gets a port as it loads again.
    if (contents.isDestroyed() || contents.isCrashed()) return;
    const message: HandOver = { type: handOver, state, testing: settings.testJobs };
    contents.postMessage(handOver, message, ports);
  };

  const connect = (contents: WebContents) => {
    if (!child || contents.isDestroyed() || contents.isCrashed()) return;
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage('connect', [port1]);
    tell(contents, 'connected', [port2]);
  };

  const memory = memoryWatch({
    cap: settings.memoryCap,
    used: () => {
      const pid = child?.pid;
      if (pid === undefined) return undefined;
      return app.getAppMetrics().find((process) => process.pid === pid)?.memory.workingSetSize;
    },
    past: (kilobytes) => {
      const used = Math.round(kilobytes / 1024);
      const cap = Math.round(settings.memoryCap / 1024 ** 2);
      console.error(`The background process used ${used} MB, past its ${cap} MB; stopping it.`);
      child?.kill();
    },
  });

  const start = () => {
    startedAt = Date.now();
    const started = utilityProcess.fork(backgroundEntry, [], {
      serviceName: 'Lo background',
      env: backgroundEnvironment(settings),
      stdio: 'inherit',
    });
    child = started;
    memory.started();
    started.on('message', (message) => memory.heard(message));
    // Main's own port, whose jobs wait behind the window's.
    const own = new MessageChannelMain();
    started.postMessage('connect-main', [own.port1]);
    mainJobs.connect(portOf(own.port2));
    // A fatal error counts as a crash: the process is stopped, and starts again like any other.
    started.on('error', (type, location) => {
      console.error(`The background process failed (${type} at ${location}); stopping it.`);
      started.kill();
    });
    started.once('exit', (code) => {
      child = undefined;
      memory.stopped();
      // The window fails the jobs it had sent now, rather than when the next port arrives, and so
      // does main.
      for (const contents of windows) tell(contents, 'lost');
      mainJobs.lose();
      if (stopped) return;
      attempt = nextAttempt(attempt, Date.now() - startedAt);
      const delay = restartDelay(attempt);
      console.error(`The background process stopped (${code}); starting it again in ${delay} ms.`);
      restart = setTimeout(start, delay);
    });
    // A page still loading gets its port when it finishes, as every page does.
    for (const contents of windows) if (!contents.isLoading()) connect(contents);
  };

  start();

  return {
    attach(contents) {
      windows.add(contents);
      contents.on('did-finish-load', () => connect(contents));
      contents.once('destroyed', () => windows.delete(contents));
    },
    stop() {
      stopped = true;
      memory.stopped();
      clearTimeout(restart);
      child?.kill();
      mainJobs.lose();
    },
  };
}
