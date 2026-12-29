# The life of a card

From the moment something is asked or written until it is history. `public/hud/life.js` is the model and also the code: the server and the page both ask it what state something is in, where it belongs and what the player can do. Nobody else works that out.

## The phases

| Phase | Turn | Meaning | What the player can do |
|---|---|---|---|
| `open` | the player's | asked, and not answered | answer, comment, Later when there is time, and behind that put aside |
| `later` | neither | still open, but put off until a time on every device | bring back now |
| `resting` | undo | written a moment ago, nothing has left yet | undo |
| `returning` | undo | taken back, and the server has not confirmed that | |
| `leaving` | on its way | written, and the server has not confirmed it | take back |
| `held` | the player's | the same, but something keeps it on this device | take back |
| `waiting` | on its way | the server has it, Paseo does not yet | take back, until it is being sent |
| `confirm` | the player's | it waited for more than an hour on this device, and not because the page had said that there is no connection | send, not now |
| `refused`, `unsure`, `old` | the player's | it did not arrive, nobody can say, or it is from too long ago | send again, answer anew |
| `late` | over | the question was closed before the answer got there | |
| `settled` | over | whoever it was for has it | change |
| `closed` | over | nobody needs an answer any more | |
| `coming` | on its way | only a recording: it is being said, brought to the server or turned into text | |
| `boxed` | undo | only a recording: its words stand in the box | send them from there |
| `unsent` | the player's | only a recording: its words are there, and nobody has them | put them into the box |

The turn decides the place. What is the player's turn is counted, stands in Waiting for you, is named in the conversation, and the big button leads to it. What can be undone keeps its place there and is not counted. A card put off sits under For later, not in History or the number, even with a draft. It counts and returns to its usual place when the time comes. Everything else stands in History unless it has an unsent draft.

**The hour.** An answer that is more than an hour old when it could go out is asked about first: the player tapped, and the page went away before it was sent. On a device that lay about since, they may have thought no more of it. It is another case when the page had said that there is no connection. Then they answered knowing it, and the entry is `away` (`outbox.js`): it is `leaving`, not `held`, and goes out by itself, however long that took. The server still refuses it when the card has changed or is closed, when its deadline passed meanwhile, when it is an "Allow" of more than an hour ago, and after a day. All of those stand together above the cards in Waiting for you (`leftBehind`). While there is no connection nothing is tried, so everything can be taken back for certain. A page before this one noted none of it: an answer from more than two minutes after the device last heard from the server counts as `away`, too (`adopt`).

Choices about held-back feedback are no cards. They rest, leave and come back like answers, and `public/hud/held.js` has all there is to it.

Comments, orders and other messages have the same phases without `open`, `confirm`, `late` and `closed`.

Reports (`reportLife`) are `new`, `read`, manually `done`, or `expired`. They are never the player's turn. An `Until:` time moves the report to History without advancing what the player read. A reply doesn't reopen expired news; rewriting it without the cutoff, or with a future one, does.

Requests for access, secrets and sign-ins (`requestLife`) have `open`, `settled` and `closed`. What the player can do there is `allow`, `add` (the secret itself, at TinyCloud), `paste` (the field on the card), `code` (the field for the code from OpenKey) and `deny`, after a No `again`, and `end` for what is allowed.

Recordings (`voiceLife`) follow the message that took their words along: `leaving` with it, `refused` when it waits for the player, `settled` once the server has found all or some of the words in what arrived. One in which nobody can be heard is `closed`. Recordings are in no number. The page says "Recordings not sent", with a dot, for those that wait for the player and for those whose words still stand in a box.

`STEPS` in the same file says what can follow what for each thing that is written down: a card, a message on the server, a message on the device, a request. Whoever changes a state goes through `become`, which refuses everything else. Nothing follows `delivered` and `dropped`.

## The rules

`life.test.mjs` checks them after every step.

1. **A settled question never asks.** Two exceptions, because the player still wants something: a change of an answer that did not get through, and an answer of which nobody can say whether it arrived.
2. **There is one number.** What needs the player's answer or approval is counted, and nothing else: `waitingCount()` in `decisions.js`. "Governors", Waiting for you and the way back out of a conversation ask it, and the faces among the pins and in the list for their share. Nothing else repeats it. The rest (trouble, reports, units without orders, unread messages) has a dot. `daily/numbers.test.mjs` compares every number that the pages draw.
3. **An answer arrives once or comes back.** Never both, and never neither. Its words go back into the box only when it is certain that nobody else has them. Until then the device keeps them (`back` in `outbox.js`) and asks again.
4. **Nothing the player wrote vanishes.** It is on the way, in the conversation, in a box or in History, until the player deletes it.
5. **What is offered is accepted.** `can` comes from the same function the server goes by.
6. **What did not arrive is said in one place.** Its card says so, or else a call does, never both.
7. **What is said of a recording is true.** It is never called unsent when its words have arrived, and never settled when they have not. Wherever words come back into a box, the recordings they came from come along (`voices`).

## Who says what

The server sends `life: { phase, can, by?, reason? }` with every card, comment and message. The page shows it as it is, unless this device has something that the server has not confirmed. Then `onDevice` puts that on top. `by` says where an answer is stuck: `mine` for this device, `server` for the server. An older server sends no `life`, and then the page asks `life.js` itself.

When the server has confirmed an answer, the device keeps it until the state shows it. When a state that was asked for later does not show it, the server does not have it any more, and it comes back to the player as `refused`.

## How it is checked

`life-lab.mjs` runs the real code of both sides: what the page keeps and says, the outbox, and the server's cards, messages and answers. Only the browser, the line, the clock and Paseo are made up. `life.test.mjs` tries every order of two events, then long random walks that are the same in every run. The events are what the player can tap at that moment, what a governor can write, another device, time, and everything that can break: a lost reply, no line, Paseo away or silent, a server that dies before it has saved. After each walk everything works again, and whatever was under way has to have ended.

A broken rule comes back as the shortest steps that break it:

```
Nothing the player wrote vanishes: "Answer number 1." is nowhere
  1. card 1: answer in words
  2. the governor asks it anew
  3. card 1: undo
  4. card 1: answer in words
  5. the governor calls it settled
```

Such steps then go into `BROKE`, which runs every time. To look further than in every run:

```
CIV_DEPTH=3 CIV_WALKS=5000 node --test life.test.mjs
```

It does not prove anything about orders of events that it has not tried, and it does not see what the page draws.

**A new phase or action** goes into `life.js` first, then into the tables of `life.test.mjs`, then to where it is shown. A new way to fail is one more event in `life.test.mjs`. If a walk never reaches a phase, the test says so.
