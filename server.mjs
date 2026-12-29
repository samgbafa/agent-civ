import { requireProtectedInstall } from './installation.mjs';
import { startDemo, startServer } from './server-runtime.mjs';

const args = process.argv.slice(2);
if (!args.length) await startServer({ requireOwner: requireProtectedInstall });
else if (args.length === 1 && args[0] === '--demo') startDemo();
else throw Error('Usage: node server.mjs [--demo]');
