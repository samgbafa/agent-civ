# Working on Agent Civ

Run `npm test` from the checkout. The runner isolates home and Paseo; use `node run-tests.mjs FILE.test.mjs` for one file, not `node --test`.

For browser work, follow the isolated demo instructions in [README.md](README.md). Never develop against the personal world you use for real work. The longer tests in `daily/` load `playwright-core` from `CIV_PLAYWRIGHT`; install its Chromium and WebKit browsers separately.

Agent instructions live in `charter.mjs` and `skills/cards/`. The interfaces and trust boundaries are in [docs/CONTRACT.md](docs/CONTRACT.md).
