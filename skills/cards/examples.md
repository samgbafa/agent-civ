# Good and bad cards

Illustrative examples for map cards and the optional feed.

## On the map

Bad:

```
**Your decisions**
- **Should we test the biscuit tins first?** The new lid looks tight. We have three tins going on the picnic, and we're taking them in one bag. I'd test the tins over the sink before packing, because the jam could spill onto the sandwiches.
```

This says why a test helps, but not what each answer sets off. There is nothing to tap.

The same, good:

```
**Your decisions**
- **Test the picnic tins for leaks?** A leaky tin could spill jam onto the sandwiches.
  Without an answer: Use the old containers.
  Topic: Picnic containers
  - Test today — Pack after the tins dry (suggested)
  - Test tomorrow — Pack before leaving
  - Skip the test — Use the heavy glass jars

  **Details**

  Put water in each tin and turn it over the sink for a minute. Leave any that drip at home.
```

Without options, because only the player's own words will do:

```
**Your decisions**
- **What name goes on the shop sign?** The papers and website use different names.
  Without an answer: I hold the print order.
  Answer: in words
  By: 2027-03-04T15:00Z — the printer closes for a week

  **Details**

  The papers say "Valuen & Daughter", the website says "Millers". The rest of the order is ready.
```

A sign-in, bad:

```
**Your decisions**
- **Can you open the museum’s exhibit calendar from your browser?** I need the date of the rehearsal, and the calendar is visible only with your account.
  - Yes, go ahead and look (suggested)
  - I can't find the tab
```

The player is on the phone, and the tab is on a computer somewhere else. A link that stands only in Details is as bad: they have to look for the one thing they need.

The same, good:

```
**Your decisions**
- **Sign me in to check shop settings?** Two wrong settings could stop the release.
  Without an answer: I hold the release.
  Topic: Shop release
  By: 2027-03-01T14:15Z — the link stops working, and the release waits
  Link: [Open the host and sign me in](https://example.org/device) — enter the code `WXYZ-1234`
  - I signed you in — Read settings and invoices for up to 8 hours; change nothing (suggested)
  - Send a fresh link — This one doesn't work
  - I'll check — Send me the two settings

  **Details**

  I'll check upload limits and the redirect, then sign out. A wrong setting stopped January's release.
```

A job for the player, bad:

```
**Your decisions**
- **Can you check two settings at the shop's host?** Only your account can see them. Open Settings, then Uploads, and tell me whether the limit is above 20 MB. Then look whether the old shop still redirects.
  - Both are fine (suggested)
  - I can't check this now
```

Nothing says whether the agent tried. The first can be seen by uploading a file of 21 MB to the test shop, the second by opening the old address. Then no card is needed.

What only they can do, good:

```
**Your decisions**
- **Will you pause the old stock check?** It runs in your own account, and none of us can get in.
  Without an answer: The new check stays off, or every order comes twice.
  Topic: Stock check
  Link: [Open the old check](https://example.org/checks/7) — choose "Pause", not "Delete": then we can go back
  - I've paused it — The new check starts within the hour (suggested)
  - Run both — You get every order twice until the old one ends in March
  - Leave the new one off — Nothing changes

  **Details**

  **Tried:** the host's command-line tool (it doesn't know checks), our key in TinyCloud Secrets (refused, 403), and the harbor town, which has no access either.
```

## At tinycloud.one

Bad:

```json
{ "title": "Approve #254/#259?", "body": "Both are ready.", "choices": [{ "id": "yes", "label": "Yes" }, { "id": "no", "label": "No" }] }
```

Nobody knows what those numbers are. It says nothing of what is approved, why now, or what follows from a no.

The same, good:

```json
{
  "cardId": "faster-search-2027-03",
  "revision": 1,
  "issuanceId": "faster-search-2027-03-r1",
  "kind": "decision",
  "needsResponse": true,
  "title": "Put the faster search online today?",
  "body": "**Suggested:** Put it online now, with a minute of downtime.\n**Without an answer:** Search stays slow during the sale.\n\n---\n**Details**\nSearch took 3 seconds instead of 7 in tests with up to 200 visitors.",
  "choices": [
    { "id": "now", "label": "Put it online now; the shop is away for a minute" },
    { "id": "tonight", "label": "Tonight at 22:00, when few people shop" },
    { "id": "no", "label": "Not yet; search stays slow" }
  ],
  "urgency": 3,
  "createdAt": "2027-03-01T09:00:00Z",
  "payload": {
    "render": "post",
    "priority": 2,
    "deadline": "2027-03-01T21:00:00Z",
    "expiresAt": "2027-03-02T09:00:00Z",
    "summary": "Search takes seven seconds, and the sale starts tomorrow.",
    "agent": { "kind": "codex", "model": "GPT-6.2 Sol", "runsOn": "Linux server", "job": "Shop builder" },
    "brief": {
      "title": "Faster search in the shop",
      "markdown": "## Recommendation\nPut it online now, so that it has run for a day before the sale.\n\n## Why now\nThe sale starts tomorrow at 09:00 UTC. Last time, one visitor in five left during a search.\n\n## The options\n| | Now | Tonight | Not yet |\n|---|---|---|---|\n| Shop away | 1 minute, by day | 1 minute, few visitors | No |\n| Time to notice a fault before the sale | A day | A night | None needed |\n\n## If you don't answer\nNothing changes, and search stays slow during the sale.\n\n## Background & details\nTwo changes: common searches are remembered, and the database is asked once instead of four times (pull requests #254 and #259). Not tested: more than 200 visitors at once."
    }
  }
}
```

`urgency` is always 5 minus `payload.priority`. `createdAt` is the real time from `date -u +%Y-%m-%dT%H:%M:%SZ`.
