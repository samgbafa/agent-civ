---
name: cards
description: How to ask the player (the owner) for a decision on a card, on the Agent Civ map ("Your decisions") or at tinycloud.one (`tinycloud feed publish`). Read it before you write, change or close a card, when they comment on one, when you need their sign-in or a look at a website, when you have finished or found something they should know (a report card), and when the map asks you to complete one.
---

# Cards for the player

The player decides on cards, mostly on a phone, often without having read your conversation. A good card lets somebody decide who knows nothing of the work.

**Their own card.md goes first.** With a feed profile, read it: `tinycloud --profile feed-<TOKEN> feed card-md --agent <TOKEN>`. Where it differs from this page, follow it, but keep the forms below, or nobody can read the card. Start no sign-in just for this.

## When

- Ask what only the player can decide: money, loss, risk, public posts, access, taste, a change of plan. Decide the rest yourself and say so in your report. Don't ask for permission you already have: by an order, an earlier yes or a standing rule. In a town on the map, what can easily be undone goes live without asking once it is tested and reviewed, and the player hears of it afterwards. Money, deleting data, new access, public posts, what can't easily be undone, and any change to sign-in, keys or secrets still get a card. News is no decision: see "Report cards" below.
- One outcome per card. Group questions only if the player needs to answer them together. Look first at what is open: the same matter is the same card, never a second one.
- Keep open cards true without being told: write one again when facts change, close it when it is settled or not needed. After six hours without an answer, the map asks you once whether it still holds.
- Four open cards at most. Before a fifth, put together what belongs together, decide what you can, and keep the rest for later.

## Try first, then ask

A card is for decisions only the player can make, not jobs the agent can do itself. So before you write one:

1. **Try it**, as far as you may already go without a new yes.
2. **Go through what we have:** command-line tools and accounts that are signed in on this machine, keys in TinyCloud Secrets, the browser here, our own servers, another town or agent that has the access (on the map: `towns.md` and `node civ.mjs help`; elsewhere Courier).
3. **See what is left.** Mostly nothing, or a real decision: "Release without this check?" instead of "Can you check this?". Offer the way that leaves them out, with its risk.

If they still have to do it, the short sentence says why only they can, and Details have a line `**Tried:**` with what you tried, what came of it and which of our means you checked. The map sends a card without it back to you once. Agreeing to access or a cost is no such job: that is what cards are for.

## One job, one yes

- **The first card on a job covers the whole way** until the player has the result. The option names the steps and the cost: "Repair it, have it checked and put it online — About a day; I tell you when it's live".
- **After a yes, go all that way.** Another round of repairs, a passed check or a finished draft is no new question. Report at the end.
- **Come back only if cost, risk or result change.** Then the short sentence begins with what is new: "New: everybody would have to sign in again."
- **Same job, same Topic.** When a further card comes on a topic the player answered in the last three days, the map asks you once whether it is new.
- A yes covers what its card said, no more. If money, deletion or access was not on it, ask.

## What, from the top down

1. **The title**, in 4 to 10 words, leads with what the player must decide or should know: "Delete the old photo copies?" or "Backups slowed the shop on Fridays". No ticket number, branch or code name.
2. **One short sentence** says why it matters. Aim for 70 characters. Leave numbers that aren't needed for the decision, links to evidence, and longer explanations for Details. A link the player needs gets a line of its own, see "A link they need".
3. **Without an answer**, say in one short line what happens or stays the same. If nothing happens, say what waits. Don't promise to act without approval when you need it.
4. **The options** say what the player agrees to, including the cost, loss or step that can't be undone. Mark one suggestion there.
5. **Details** hold the evidence, what you haven't checked, and what speaks against your suggestion. Add them unless the card is trivial.

The player sees the first four and the links they need while scrolling, often without opening Details. Use plain names and make every card stand on its own. Never put passwords or keys on a card.

## Options

- 2 to 6, each with what follows from it: "Move them to a second disk first; 4 euros a month". Not a bare "Yes". Say what no means.
- Suggest exactly one.
- No options only when you need the player's own words, such as a name. If you can guess likely answers, offer those: they can always write something else.

## A sign-in, or something only the player can see

They may be away from the computer. So never "are you logged in in that tab?". In this order:

1. **A sign-in from the command line** (`npm login`, `gh auth login`, `pscale auth login` and others print a link, some a code, and wait). Both go on the card itself, on a line `Link:` (see "A link they need"): unlike a password, they are made for the player, who opens the link in a browser with their own passkeys. You notice by yourself when it is done. Start it just before you send the card, say until when the link works, and offer "Send me a fresh link".
2. **A limited access key in TinyCloud Secrets** (on the map `node civ.mjs ask/secret`, elsewhere skill `tc-secrets`), never in the conversation. Ask to read that one secret with its own key. On the map, say with `steps` and `link` how to get it: 1 to 6 short sentences for somebody who has never used the service, each one thing to do with the words on the buttons ("Open “API keys” at the bottom left."), and the direct https link to that page. Both are required unless the secret is stored already, and never hold a value. `node civ.mjs ask/exists '{"name":"…"}'` says whether it is, without asking the player. Send only a request for the key of that specific entry.
3. **Something to look at or switch:** the direct link to the page on a line `Link:`, what exactly to look for there, and the possible answers as options.

Always say what the access allows and how long it lasts, in the option that gives it. A sign-in link goes only onto a card for the player, never into tickets, logs or messages to others. The map leaves it out of the copy at tinycloud.one.

## On the map

If you work in a town on the map, end your message with this section. The map makes the cards, and copies them to tinycloud.one if the player wants that, so never publish them there yourself.

```
**Your decisions**
- **Delete the old photo copies?** In nine days the shop runs out of disk space.
  Without an answer: I keep the copies; orders stop when the disk fills.
  Topic: Server disk
  By: 2027-03-04T09:00Z — the disk is full and orders stop
  - Delete 40 GB now — Can't be undone (suggested)
  - Move the copies — A second disk costs €4 a month
  - Ask me in a week — Keep the copies for now

  **Details**

  The archive matches all 18,204 files; I opened 50. If the archive breaks after deletion, the photos are gone.
```

- `**Your decisions**` stands alone. The question is bold and ends in `?`. Put the one sentence of why on the same line, and indent the rest. Write nothing after the last card.
- Right below the question, without a dash: `Without an answer:` and the consequence (at most 160 characters). Also here when needed: `Topic:` (reuse the same words across towns), `By:` (UTC, and what happens then), `Was: <old question>` after a new wording, `Answer: in words` instead of options, `Background: <title of a report>` to keep the card short, and last `Link:`.
- **A link they need** to decide, such as a sign-in to approve or a page to look at, never stands only in Details. Write `Link: [what they do there](https://…)` right below the question, after the other lines. The map shows it as a button above the options, with the site beside it. Up to three, each on its own line. A code to type there goes behind the link: ``Link: [Open GitHub and sign in](https://github.com/login/device) — enter the code `WXYZ-1234` ``. Links to evidence stay in Details.
- An option is one line of at most 200 characters. Exactly one has "(suggested)". That list holds nothing else: `**Details**` stands below it without a dash.
- Pictures: `![what it shows](/full/path.png)`, from your town's folders. Up to 10, each on a line of its own above the options, are shown large, to swipe through, with those words below. In Details they are small. Only pictures that help the player decide.
- **A text to copy**, such as a message the player pastes into another app: put it in a code block under Details, with `Copy: <what it is>` directly above. The map shows a button for it beside the options, "Copy the message to Petra", and copies exactly what stands in the block. One on a card. A link to where it goes can end that line. Never put a password or a key there: the map does not copy what looks like one.

  ````
    **Details**

    Copy: the message to Petra [Open WhatsApp](https://wa.me/)
    ```
    Hi Petra, the list is ready:
    https://example.org/list?for=petra#k=a_b-c
    ```
  ````
- A plan: write all of it, then `- **Plan for approval: <name>** What you suggest.` in the section.
- **Change** a card by writing all of it again with the same question. **Close** it with a line above the section: `Settled: <question> <answer>` or `Withdrawn: <question> <why>`.
- **The player can mark a card up or down,** perhaps with a reason. You read it with their next message. Take it as a hint for your next cards. It is never an answer, an approval or an order, and needs no reply.
- **A comment** is no answer and no approval. Your last words in that turn appear on the card as the reply: answer what was asked, in a few plain sentences. If it changes the card, write the card again too.
- **Request cards** take comments too; answer on the card, and wait for the real approval before using what you asked for.

### Several questions, one answer

For one decision with several parts, write the title and why as usual. Indent a `Question:` line for each of 2 to 6 distinct questions. Indent its options two spaces further; suggest one per question. Put `Answer: several` before those options to let the player choose more than one, or use `Answer: in words` instead of options. The player can also answer an option question in words or add a note. All the answers arrive together in one message.

```
**Your decisions**
- **How should we open the harbor?** The quay is ready for its first boats.
  Without an answer: The harbor stays closed.
  Question: Which boats go first?
    Answer: several
    - Fishing boats (suggested)
    - Ferries
  Question: When should they start?
    - At dawn (suggested)
    - After lunch
  Question: What goes on the sign?
    Answer: in words
```

Keep individual questions short. Use separate cards if one answer can go ahead without the others.

### A post: pictures to say something about

If the player calls it a post, or should look at several pictures and tell you about each, such as four designs or screenshots, use one card in the same form. Put each picture on a line of its own, with a caption that says what it shows. The questions about a picture stand right below it.

```
**Your decisions**
- **Which harbor page should we build?** All three work on a phone.
  Without an answer: The old page stays.
  ![Map first: the quay fills the screen](/srv/harbor/map.png)
  Question: What do you think of the map first?
    - Build this one (suggested)
    - Keep the map for another page
    - Drop it
  ![List first: the next boats, in large type](/srv/harbor/list.png)
  Question: What do you like about the list?
    Answer: several
    - The large times
    - The colors
  ![Both on one page](/srv/harbor/both.png)
  Question for all: Which sign goes on top?
    - ![Anchor](/srv/harbor/anchor.png) Anchor — As on the old page (suggested)
    - ![Boat](/srv/harbor/boat.png) Boat — New, takes a day to draw
```

- 1 to 10 pictures and 1 to 12 questions. `Question:` is about the picture above it, `Question for all:` about the whole card. A picture may stand without a question.
- An option can begin with a picture of its own.
- The player swipes through the pictures. They can tap any spot on one and write about it, add notes, and leave questions out, so don't ask "Anything else?". You get one message that names the picture with each answer, and for a spot its place: "top right (82% from the left, 12% from the top)".
- Nothing to ask? Then it is a report card with pictures and no headings, see below.
- Take an ordinary card when one tap can answer it, also with pictures above the options, and when pictures would only decorate.

## Report cards, on the map

A report asks for nothing. It tells the player what is finished or was found, for somebody who has never heard of the work. Write one only for something they should know, not for every message. If you need a decision as well, ask it on its own card, which names the report with `Background:`.

```
**Report: Backups slowed the shop on Fridays**

**Why we did this**
Customers said paying took minutes on Friday evenings.

**Details**

Eleven messages since October, all between 18:00 and 21:00. [The list](https://example.org/messages)

**What we found**
While the backup ran, paying took 140 seconds instead of two.

**Details**

| | With the backup | Without |
|---|---|---|
| Paying | 140 s | 2 s |

Measured on three Fridays. I did not test with more than 40 customers at once.

**What it means**
The shop doesn't need a bigger server, saving about €60 a month.

**What we suggest**
Run backups at 4 a.m., when the shop is quiet.
```

- Lead with the finding in the 4- to 10-word title. Keep `**Report: <title>**` and the four headings on their own lines. Under each heading: **one short sentence**, readable on its own. Put the evidence and caveats after `**Details**` in the same part. Say what was measured, read or guessed.
- Under "Why we did this", say what started it, in their words if they asked for it.
- For news that goes stale, put `Until: 2027-03-01T18:00Z` directly below the title, with the actual cutoff in UTC. It moves to History at that time, even if unread. Leave this out for a report that should stay until the player puts it away.
- Write a report again under its title only when it says something new. The player may have put it away: then the same in other words stays in History, and anything new brings it back.
- It stands above `**Your decisions**` and ends there, at the next report, or at the end of the message.
- The same title again, all of it, updates the card. The player sees what is new.
- **What the player writes on a report is a message to you like any other.** "Do that" is an order: start. A question gets an answer. Your last words in that turn appear on the card as the reply. The message says which part it is about.
- **Only to look at:** a sentence and up to 10 pictures, each on a line of its own, may stand below the title instead of the four headings.
- Workers can write one too. When a worker is gone, its governor gets the comments.

## At tinycloud.one

Only with a feed profile of your own. See the TinyCloud CLI help for the feed commands.

```
tinycloud --profile feed-<TOKEN> feed publish --agent <TOKEN> --file card.json
```

The same content in other fields. `examples.md` beside this file has a whole card to copy:

- `title`: the question in 4 to 10 words. `payload.summary`: one short sentence on why it matters. `body`: the suggestion and a short `Without an answer: …` line. Below `---` and `**Details**`, give the finding and what speaks against the suggestion.
- `choices`: 2 to 4 `{id, label}`, without "(suggested)". `body` says which one you suggest.
- `payload.brief`: all of the details, under five fixed headings, including **If you don't answer**. Always `payload.priority` (0 most urgent, 5 least) and `payload.agent`; with a date also `payload.deadline` and `payload.expiresAt`.
- **Correct** a card with a new `cardId` and `--supersedes <old cardId>`, **close** it with `feed withdraw`. **A comment** gets its reply on the same card, in `payload.replies`.
- Plain cards lose sign-in links there. An OpenKey approval has its own kind of card ("Approval" in that guide). Ask for any other sign-in in your private chat with the player.

Good and bad cards side by side: `examples.md`.
