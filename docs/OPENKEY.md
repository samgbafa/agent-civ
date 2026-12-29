# OpenKey for a protected map

The Git repository contains Agent Civ's MIT-licensed source and a dependency lock, not the OpenKey executable code. The browser-only `node server.mjs --demo` needs neither an owner nor OpenKey. The live server needs both builds and a locally set owner; it never falls back to an unprotected map.

From the checkout on Linux with Node.js 22.13+ and `tar`, run `npm run setup:openkey`. This downloads the official npm packages without running their install scripts. `openkey.lock.json` pins the SDK and matching Core package versions and tarball SHA-512 digests; it also pins the SHA-256 of each official browser module. The `@openkey/sdk` modules already bundle their corresponding Core. The setup command extracts only those two unchanged modules into `.openkey/`, puts the original licence beside them, and keeps that directory out of Git. No CDN or remote module import is used when signing in.

| Role | Official npm package pair | Corresponding public source and build files |
| --- | --- | --- |
| Owner sign-in | SDK and Core `0.12.2` | [Pinned OpenKey source](https://github.com/TinyCloudLabs/openkey/tree/e64dc99e3850d5269940f1063ce946d1d35fdc49) |
| Renewable TinyCloud grants | SDK and Core `0.13.0-beta.12` | [Pinned OpenKey source](https://github.com/TinyCloudLabs/openkey/tree/ff83c552151b10f04d21bb5506f9b25c8ec50eef) |

Set the owner with `node access-owner.mjs set 0xYOUR_OPENKEY_ADDRESS` before `npm start`, as the same Linux user with the same `CIV_HOME`. Allow pop-ups for the map address. A browser obtains a proof for that exact origin. The renewal flow uses its own pinned SDK, and only the signed-in owner can start or confirm a grant.

OpenKey SDK and Core are copyright © 2026 TinyCloud Labs, under [TOSL 1.5](../public/vendor/OpenKey.LICENSE), not Agent Civ's MIT licence. **Installing the builds locally is not permission to serve them publicly.** Before redistributing them or deploying them for third parties over a network, comply with that licence, including its production-use conditions, preservation of notices, and complete unobfuscated corresponding source and build-script requirements. Consult the licensor about permission and the terms for a combined deployment. This repository does not claim that such a deployment can be licensed MIT-only.
