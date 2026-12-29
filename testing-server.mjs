// Server fixture for tests of the runtime, without requiring the external browser SDK.
import { startServer } from './server-runtime.mjs';
if (!process.env.CIV_HOME) throw Error('A fixture world is required.');
await startServer();
