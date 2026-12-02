import { createApp } from '__WHITEBOX_APP__';
import { openDatabase } from '__WHITEBOX_DB__';
import { takeCoverage } from 'node:v8';
import { readdirSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { listenLoopback } from '__WHITEBOX_NETWORK__';

// Runner-owned lifecycle; application business logic is imported unchanged.
const db = openDatabase();
const app = createApp(db);
// The runner's output root is a dot-directory. Express sendFile would otherwise
// reject the absolute SPA index path even though it is a trusted build artifact.
const sendFile = app.response.sendFile;
app.response.sendFile = function(file: string, options?: any, callback?: any) {
  return sendFile.call(this, file, { dotfiles: 'allow', ...(typeof options === 'object' ? options : {}) }, typeof options === 'function' ? options : callback);
};
const server = createServer(app);
void listenLoopback(server).then(() => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No listening address');
  process.send?.({ type: 'ready', port: address.port, pid: process.pid });
}).catch((error: Error) => { console.error(error); db.close(); process.exit(1); });
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { db.close(); process.exit(0); });
  server.closeIdleConnections();
}
process.on('message', (message: any) => {
  if (message?.type === 'shutdown') shutdown();
  if (message?.type === 'coverage-flush') {
    try {
      if (!process.env.NODE_V8_COVERAGE) throw new Error('NODE_V8_COVERAGE is not configured');
      takeCoverage();
      const raw = process.env.NODE_V8_COVERAGE;
      const captured = resolve(raw, '../captured');
      mkdirSync(captured, { recursive: true });
      const rawFiles = readdirSync(raw).filter((name) => name.startsWith(`coverage-${process.pid}-`) && name.endsWith('.json'));
      if (!rawFiles.length) throw new Error('V8 did not write a coverage snapshot');
      for (const name of rawFiles) copyFileSync(resolve(raw, name), resolve(captured, name));
      // Freeze this pre-shutdown snapshot. Node's final exit snapshot contains
      // teardown-only counts and is deliberately not merged into test coverage.
      process.send?.({ type: 'coverage-flushed', requestId: message.requestId, pid: process.pid, rawFiles });
    } catch (error: any) {
      process.send?.({ type: 'coverage-flushed', requestId: message.requestId, pid: process.pid, error: error.message });
    }
  }
});
process.on('disconnect', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
