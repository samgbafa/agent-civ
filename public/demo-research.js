// Research for the demo. All of it is invented.
const DAY = 86_400_000;
const FOUND = [
  { id: "shared-spaces", town: 0, days: 38, area: "Sharing", state: "used", title: "How others share a space", question: "How do other local-first tools let people share a space?", usedIn: "Share links in SDK 2.4", gist: "Most send a link that holds the key, and people understand that at once." },
  { id: "links-that-end", town: 0, days: 12, area: "Sharing", state: "researched", title: "Links that end by themselves", question: "Can a shared link stop working after a week?", on: ["shared-spaces"], isNew: true, gist: "Yes, when the node checks the date. A copy that somebody made stays theirs." },
  { id: "previews", town: 1, days: 1, area: "Sharing", state: "researching", title: "Previews in chat apps", question: "What can a chat app show of a link without getting its key?", on: ["shared-spaces"] },
  { id: "passkeys", town: 2, days: 30, area: "Signing in", state: "used", title: "Passkeys instead of a wallet", question: "Could people sign in with a passkey?", usedIn: "Device login", gist: "Every browser that we support can do it. Recovery is the part that needs design." },
  { id: "recovery", town: 2, days: 4, area: "Signing in", state: "idea", title: "When every device is lost", question: "How does somebody get back in who has lost every device?", on: ["passkeys"] },
  { id: "speakers", town: 3, days: 6, area: "Speech", state: "researched", title: "Who is speaking, without a cloud", question: "Can a phone tell voices apart by itself?", gist: "For two voices, yes. With four in a room it is wrong in every fifth sentence." },
];
export const demoResearch = (now, towns) => FOUND.map(({ town: n, days, on = [], usedIn = null, gist = "", isNew = false, ...r }) => {
  const town = towns[n], at = now - days * DAY;
  return { kind: "research", sign: null, at, usedIn, usedBy: null, owner: town.id, from: town.name, agentId: town.governor.id, to: town.governor.id, townId: town.id, gist, buildsOn: on, news: gist ? at : 0, isNew, talk: [], ...r };
});
export const demoIdea = (town, question, now, id) => ({
  id, kind: "research", title: question.split("\n")[0].slice(0, 90), question: "", area: "Asked by you", sign: null, state: "idea", at: now, usedIn: null, usedBy: null,
  owner: town.id, from: town.name, agentId: town.governor.id, to: town.governor.id, townId: town.id, gist: "", buildsOn: [], news: 0, isNew: false, talk: [],
});
export function demoReport(id) {
  const { gist } = FOUND.find((r) => r.id === id);
  return { pictures: [], text: `${gist} [1]

## What we found
We tried it with three tools and two phones, and read how each of them does it. This is a demo world, so none of that happened. In your own civilization the report of your town stands here, with its tables and pictures.

| Tool | How it does it | What people said about it |
|---|---|---|
| Northwind | The key stands in the link | They sent it on without a thought |
| Paperboat | A code of six digits | Half of them typed it wrong once |
| Tidepool | An invitation by e-mail | It took a day until somebody answered |

## What it means for us
Nothing has to change on the node. The console needs one new page.

## What we suggest
1. Build the small version first.
2. Ask five people to try it.

## Sources
1. [What a shared link is](https://example.org/links)
` };
}
