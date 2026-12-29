import { issueOrg, reportHost } from "./held-site.js";

// What the server and the page both go by when the player looks through feedback that was held back. See held-back.mjs.

/** The two forms of an ID: of a report, and of an issue as it was at one time. Whatever looks different goes nowhere, least of all on a command line. */
export const HELD_ID = new RegExp(String.raw`^(?:[0-9A-Z]{26}|${issueOrg}/(?!\.{1,2}#)[A-Za-z0-9._-]{1,100}#[1-9][0-9]{0,8}@\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$`);
/** Names one hold. The same feedback can be held back again after a decision, and that is another one. */
export const HOLD = /^[0-9a-f]{16}$/;
/** What the player's own words about one are kept as. The names of drafts have fewer signs than an ID. */
export const boxOf = (id) => "held:" + id.replace("/", ",").replace(/[#@]/g, ":");
/** Why a choice did not count. Also the server's words. */
export const TEXT_CHANGED = "The text has changed since you read it";
export const CHECK_FAILED = "The check could not take your choice";
export const CHOICES = { pass: "Let a worker read it", drop: "Drop it" };

const MEASURED = { actions: "seems to tell its reader to do something else", hidden: "seems to hide an instruction", secrets: "seems to ask for secrets" };
/** Why something was held back, in words. The check has a fixed list of reasons. One that is not known here stays as it is. */
export function whyOf(reason) {
  const [, scores, limit] = /^((?:(?:actions|hidden|secrets)=[\d.]+ ?)+)\(limit ([\d.]+)\)$/.exec(reason) ?? [];
  if (!scores) return reason && reason[0].toUpperCase() + reason.slice(1);
  const found = scores.trim().split(" ").map((score) => { const [name, share] = score.split("="); return `${MEASURED[name]} (${share})`; });
  return `It ${found.join(" and ")}. The limit is ${limit}.`;
}

/** Letters of a text that somebody can still read. A longer one is not sent to the page: it says so there, and can only be dropped. */
export const LONGEST = 200_000;

/** Where the original of one stands. The check builds the same address from the same ID. */
function addressOf(id) {
  const [, repo, number] = /\/(.+)#(\d+)@/.exec(id) ?? [];
  return repo ? `https://github.com/${issueOrg}/${repo}/issues/${number}` : `https://${reportHost}/view/${id}`;
}
/**
 * What the page may do with the address that came with a text: { href, host } when it is the one that belongs to the ID, and
 * nothing else opens. Otherwise only { host }, all of it, to say where it would have led, or null when it is no address at all.
 */
export function originalOf(url, id) {
  if (typeof url !== "string" || !HELD_ID.test(id)) return null;
  if (url === addressOf(id)) return { href: url, host: new URL(url).host };
  try {
    const { protocol, host } = new URL(url);
    return protocol === "https:" && host ? { host } : null;
  } catch {
    return null;
  }
}
