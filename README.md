# Agent Civ

Agent Civ turns your [Paseo](https://paseo.sh) agents into towns on a playable hex map. Give governors orders, watch workers build, send scouts to research a question and answer the decisions your agents bring back. This is one person's tool, shared as it is, with no promise of support. If you're building your own, start with [agent-civ-guide](https://github.com/samgbafa/agent-civ-guide) rather than adapting this whole app.

![The demo world in Strategic View, with invented towns and workers](demo.png)

## Try it without agents

Use Linux and Node.js 22.13 or later. No build step or npm install is needed. From the checkout, run:

```sh
sandbox=$(mktemp -d -p /var/tmp)
env -i PATH="$PWD/deploy/stand-in:$PATH" HOME="$sandbox" PORT=4912 node server.mjs --demo
```

Open <http://127.0.0.1:4912/?demo>. The demo runs in the browser with invented agents. Demo mode opens no world or account, starts no agents, and does not serve the live map or its API. The query `?demo` selects the simulation. Stop the server with Ctrl+C, then remove the temporary home with `rm -r -- "$sandbox"`. `npm test` uses the same stand-ins.

## Protect your map before starting it

Run `npm run setup:openkey` to install the two pinned official OpenKey browser builds locally. Then run **`node access-owner.mjs set 0xYOUR_OPENKEY_ADDRESS` before `npm start`**, as the same Linux user and with the same `CIV_HOME` as the app. Use the full address of your OpenKey managed key. The server requires both verified builds and a configured owner before it listens. Removing the owner closes the map; set an owner locally to reopen it. See [OpenKey setup and licence](docs/OPENKEY.md) before serving these builds.

Browser protection does **not** isolate agents running as your Linux user. They can read local files and keys, operate Paseo, or change the owner. Use a separate Linux account or machine if you need that boundary. Don't expose Agent Civ to the public internet.

## Run your own map

With the `paseo` CLI on `PATH`, run `npm start` as the Linux account that runs Paseo. Open <http://127.0.0.1:4816>; `PORT` changes the loopback port. Founding a town starts a real governor and workspace. Orders go to real agents. Archiving a town archives its agents and workspace in Paseo, not its project files. Automatic continuation and backup models can incur model charges.

The app keeps the world, messages, projects, attachments, recordings, drafts and usage data under `~/.local/share/agent-civ/` by default. Keep backups private. Browsers can also keep drafts and offline copies. Another `CIV_HOME` disables automatic continuation and model switching.

## Optional tailnet access

Set the OpenKey owner **before** enabling `TAILNET_PORT`. `TAILNET_PORT=8440 npm start` adds an HTTP listener on the tailnet IP, restricted to the Tailscale node owner. For HTTPS, the app expects `tailscale serve` on **`TAILNET_PORT + 1`**, forwarding to the loopback port. For these example ports:

```sh
tailscale serve --bg --https=8441 http://127.0.0.1:4816
```

Open the node's Tailscale DNS name on HTTPS port 8441. Use Tailscale Serve only: no Funnel, no other proxy in front of the loopback port. Agent Civ relies on Serve to supply the authenticated Tailscale identity at that address.

## Optional tools and services

Dictation needs a local [tstt](https://github.com/spelabs-ai/tstt) binary, the Cohere Transcribe 2 Nano model in tstt format, and browser microphone access (localhost or HTTPS). The defaults are `bin/tstt` and `models/cohere_nano.q8.tstt` under `~/.local/share/agent-civ/tstt/`. Override them with `CIV_TSTT` and `CIV_TSTT_MODEL`. `CIV_OMP` selects the optional OMP executable; `CIV_TINYCLOUD_CLI` selects the CLI for approval requests. ImageMagick is optional for smaller card images. To install the optional card skill, inspect the targets with `node skills/install.mjs`, then add links with `node skills/install.mjs install`. `CIV_SKILL_DIRS` is a colon-separated list of target directories.

The local map does not need a TinyCloud CLI profile. Leave TinyCloud goal storage, TinyCloud One decision mirroring, TinyCloud Secrets and other OpenKey delegation requests, Courier city states, and Telegram unconfigured if you don't use them. OpenKey signs you into a live map; the isolated demo needs neither OpenKey nor credentials. Telegram, if used, reads a `CIV_TELEGRAM_BOT_TOKEN` secret via an owner-approved request. See [the app contract](docs/CONTRACT.md) for what crosses these connections.

## Notices

See [NOTICE.md](NOTICE.md) for third-party components and their licences. Original Agent Civ code is [MIT-licensed](LICENSE). Third-party works and the separately installed OpenKey builds are not covered by that grant.
