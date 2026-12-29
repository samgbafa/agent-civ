# How the pieces fit

The browser, server and demo share the hex world and rules in `public/world.js`, `public/rules.js` and `public/motion.js`. Strategic and 3D views render that same state. The demo supplies its own state and actions in the browser; it does not run Paseo.

## Agents and towns

A town is a governor agent in its own Paseo workspace. A worker is one of its child agents; its task stays as an improvement when the worker is archived. An order is a message to the governor, not a workflow the browser executes. Settlers and unassigned scouts are only game pieces. A scout with a question has a research agent. An advisor can send temporary visits; a chancellor can direct multiple towns but cannot answer for the player.

Towns only appear when founded through the map. Abandoning a town archives its agents and workspace in Paseo, not its files. Agent charters, laws, suggested separate worktrees and the limits written into advisor instructions are not an OS sandbox.

New projects are created under `~/.local/share/agent-civ/projects/`. To offer regions from a workspace, put its manifest `projects.json` in `projects/workspace/`. The manifest's `projects` array holds objects with `path` (one repository directory name) and `description`; directories are under `projects/workspace/repositories/` and must have a `.git` entry.

## Browser and server

- `GET /api/state` and `GET /api/news`: snapshot and live changes. The server follows Paseo activity and keeps the browser's views in agreement. The snapshot can pack explored tiles; the browser unpacks them using the same atlas.
- `POST /api/order`, `/api/send`, `/api/decision/answer` and `/api/decision/comment`: player messages, answers and comments. The outbox uses message IDs to reconcile retries. A stale card response is not applied to a different revision. Comments do not answer cards. See [the life of a card](life.md) and [the cards skill](../skills/cards/SKILL.md).
- `/api/unit/research` and `/api/research/read`: ask a scout and mark a report read. Research reports and scout notes stay on disk; their entries track ideas, work in progress, reports and findings in use.
- `POST /api/advisor/reading { advisorId, on }` changes an advisor’s reading instructions. Only the signed-in owner can change them. Toolbelt visits keep the tool versions they started with. Neither instructions nor this tool filtering provide an OS sandbox.
- `/api/upload` and `/api/transcribe`: attachments and voice. Files can resume after a broken connection. The app does not send audio to a transcription service; the optional local engine reads the recording here.
- Owner-only features include terminals (`/api/terminals`), shared drafts (`/api/drafts`), approval actions (`/api/approvals/open`), external correspondence (`/api/cities/read`), Telegram settings (`/api/telegram/status`) and usage settings (`/api/usage/settings`).

Use the browser for active sessions and `node civ.mjs help` for the local agent commands. The server verifies which local agent is making an agent-side action. External correspondence is shown as untrusted text; it cannot make a map card, order or approval.

### Other routes

These routes also sit behind the same access boundary. The browser code is the
reference for request bodies and response shapes.

`/api/abandon` `/api/ack` `/api/activity` `/api/advisor` `/api/advisor/create` `/api/advisor/forget`
`/api/advisor/job` `/api/advisor/rename` `/api/advisor/retire` `/api/advisor/start` `/api/advisor/visit`
`/api/approvals/again` `/api/approvals/code` `/api/approvals/deny` `/api/approvals/end`
`/api/approvals/key` `/api/approvals/permit` `/api/approvals/permitted` `/api/approvals/save`
`/api/cancel` `/api/card/vote` `/api/carry` `/api/chancellor` `/api/chancellor/capital`
`/api/chancellor/create` `/api/chancellor/end` `/api/chancellor/profile` `/api/chancellor/rename`
`/api/chancellor/start` `/api/check` `/api/cities/seen` `/api/city/add` `/api/city/remove` `/api/compute`
`/api/decision/dismiss` `/api/decision/later` `/api/decision/now` `/api/directions` `/api/feed/ack`
`/api/find/discard` `/api/found` `/api/governor/backups` `/api/governor/rename` `/api/governor/replace`
`/api/held/` `/api/held/decide` `/api/held/list` `/api/held/show` `/api/message/again` `/api/message/drop`
`/api/model/choose` `/api/notes` `/api/picture` `/api/pin` `/api/read` `/api/report/mark` `/api/research`
`/api/rewind` `/api/rewind/look` `/api/rules/check` `/api/secure` `/api/shown` `/api/telegram/notices`
`/api/terminals/close` `/api/terminals/create` `/api/terminals/input` `/api/terminals/open`
`/api/town/rename` `/api/train` `/api/turn` `/api/unit/disband` `/api/unit/explore` `/api/unit/move`
`/api/unit/skip` `/api/upload/drop` `/api/upload/finish` `/api/upload/start` `/api/upload/sum`
`/api/usage` `/api/voice` `/api/voice/drop` `/api/voice/finish` `/api/voice/start` `/api/voice/write`

## Storage and access

`CIV_HOME` selects the world directory. It holds the map state, messages, town directory, laws, reports and agent metadata. Attachments, pictures, recordings, drafts and usage are alongside the world. The owner ledger, local access key, requested grants and Telegram session data live in private directories beside it; do not include those in a world backup. Keep the world and accompanying data outside the Git checkout.

Loopback is local to the host, not to one Linux user. The live server requires a locally set owner before startup, and verifies an owner session on requests for private state and assets. Removing the owner closes the map. Sessions can be ended in Devices. Local recovery commands authenticate as the service user; agents under that user can read the same files or run the same commands, independently of browser protection. Use a separate Linux user or machine to isolate them. Do not expose this service directly to the internet or trust identity headers from a generic reverse proxy.

## Optional connections

- `CIV_TINYCLOUD_GOALS=1` enables storing town goals in TinyCloud with the `agent-civ` CLI profile. Feed mirroring to TinyCloud One is separately opt-in. Anyone granted access to the feed can see its mirrored material and may be able to answer; local permissions, request links, reports and attachments are not copied as decision cards.
- OpenKey/TinyCloud approval cards can give an agent specifically scoped access or read access to a named secret. Secret values pasted in the map are encrypted in the browser; the map's optional permission to list and add secrets is a separate, revocable grant. This is not a barrier against other processes using the same Linux account and local grant files.
- `CIV_COURIER` can point to an installed Courier executable for city states; no connection is made until a city state is configured. The Telegram bot is optional and is paired only on the protected map; orders from a paired chat are attributed to the owner, but cards and sensitive approvals are answered on the map.
- `CIV_LOOKS_TOWN` can name the ID of the maintainer town that receives optional suggestions from `/looks/`. Without a recipient you can still explore designs and copy your notes.
