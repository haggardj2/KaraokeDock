import { format } from 'node:util';

// Every line the server writes to the console starts with the date and time, e.g.
// "[2026-10-28T22:41:23.763Z] Serving web app from /app/web-dist". Imported first by index.ts,
// so it also covers the logger, startup messages and anything dependencies print.
// The most recent lines are also kept in memory so Admin › System can download them.
const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;

const MAX_LOG_LINES = 5000;
const MAX_LINE_LENGTH = 8000;
const recentLines: string[] = [];

function remember(line: string) {
  recentLines.push(line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}… [truncated]` : line);
  if (recentLines.length > MAX_LOG_LINES) recentLines.splice(0, recentLines.length - MAX_LOG_LINES);
}

for (const method of methods) {
  const write = console[method].bind(console);
  console[method] = (...args: unknown[]) => {
    const stamp = `[${new Date().toISOString()}]`;
    // Keep printf-style first arguments ("%s ...") working by joining the stamp into them.
    const stamped = typeof args[0] === 'string' ? [`${stamp} ${args[0]}`, ...args.slice(1)] : [stamp, ...args];
    write(...stamped);
    try {
      // Tag warnings and errors in the saved copy, since the download loses stdout/stderr.
      const text = format(...stamped);
      remember(method === 'log' || method === 'info' ? text : text.replace(stamp, `${stamp} ${method.toUpperCase()}`));
    } catch {
      // Never let log capture break the console.
    }
  };
}

// The console output kept in memory since the server started (up to the last MAX_LOG_LINES lines).
export function getRecentLogText(): string {
  return recentLines.length ? `${recentLines.join('\n')}\n` : '';
}
