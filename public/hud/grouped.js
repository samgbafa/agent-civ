// An answer to several questions is one letter. The agent and the player's History get the same words.
export const GROUP_TEXT = 2000;
export const textField = (title) => 'text:' + title;
export const choiceField = (title) => 'pick:' + title;
export const groupField = (key) => key.startsWith('text:') || key.startsWith('pick:');

const MOST_SPOTS = 40;
/** Where a spot is, in words. x, y: per cent from the left and from the top. */
export function placeOf({ x, y }) {
  const across = x < 34 ? 'left' : x > 66 ? 'right' : '', down = y < 34 ? 'top' : y > 66 ? 'bottom' : '';
  return [down, across].filter(Boolean).join(' ') || 'middle';
}
const spotText = (spot, text) => `Spot at the ${placeOf(spot)} (${spot.x}% from the left, ${spot.y}% from the top): ${text}`;
const nameOf = ({ src, alt }, n = null) => `${n === null ? 'Picture' : 'Picture ' + (n + 1)}${alt ? `, “${alt}”` : ''}`, fileOf = (src) => src.split('/').at(-1);
/** The spots that go with a comment, as text. numbered: the pictures stand in one row, so their number says something. */
export function spotsText(spots, gallery, numbered) {
  return [...Map.groupBy(spots, (s) => s.src)].map(([src, those]) => {
    const n = gallery.findIndex((p) => p.src === src);
    return [`**${nameOf(gallery[n] ?? { src }, numbered && n >= 0 ? n : null)}** (${fileOf(src)})`, ...those.map((s) => spotText(s, s.text))].join('\n\n');
  }).join('\n\n');
}

/**
 * What a draft says to each question, and behind these the note on all of it and what the player said about spots on the pictures.
 * Those belong to no question, so they have no title. spots: [{ id, src, x, y, text }]
 */
export function responsesOf({ questions, gallery }, draft, spots = []) {
  const note = gallery && draft.text.trim();
  return [...questions.map(({ title }) => ({ title, text: draft[textField(title)] ?? '', selected: draft[choiceField(title)] ?? [] })),
    ...(note ? [{ title: '', selected: [], text: note }] : []),
    ...spots.filter(({ src }) => gallery?.some((p) => p.src === src)).map(({ text, ...spot }) => ({ title: '', selected: [], text, spot }))];
}
export const isAnswered = ({ selected, text }) => selected.length > 0 || Boolean(text.trim());

const isSpot = ({ id, src, x, y }, gallery) => /^\w{1,24}$/.test(id) && gallery.some((p) => p.src === src) && [x, y].every((at) => Number.isInteger(at) && at >= 0 && at <= 100);
/**
 * Validate every response against one revision of the card. Return nothing instead of a damaged answer, or of one that leaves
 * questions out. partial: the player wants to leave some out.
 */
export function groupAnswer(card, group, { partial = false } = {}) {
  const { questions } = card, gallery = card.gallery ?? [];
  if (!Array.isArray(group) || group.length < questions.length || group.length > questions.length + (gallery.length ? 1 + MOST_SPOTS : 0)) return null;
  const answers = [];
  let noted = false;
  for (const [i, it] of group.entries()) {
    const q = questions[i] ?? { title: '', options: [] }, { title, selected, text, spot } = it ?? {};
    if (title !== q.title || typeof text !== 'string' || text.length > (questions[i] ? GROUP_TEXT : 15_000) || !Array.isArray(selected) ||
      selected.length > (q.multi ? q.options.length : 1) || new Set(selected).size !== selected.length ||
      selected.some((label) => !q.options.some((o) => o.label === label))) return null;
    const answer = { title, text: text.trim(), selected: q.options.filter((o) => selected.includes(o.label)).map((o) => o.label) };
    if (spot) {
      if (questions[i] || !isSpot(spot, gallery)) return null;
      answer.spot = { id: spot.id, src: spot.src, x: spot.x, y: spot.y };
    } else if (!questions[i]) {
      if (noted) return null;
      noted = true;
    }
    if (!isAnswered(answer) && !(partial && questions[i])) return null;
    answers.push(answer);
  }
  if (!answers.some(isAnswered)) return null;
  const text = groupText(card, answers);
  return text.length <= 15_000 ? { group: answers, text } : null;
}

const said = ({ title, selected, text }) => [title, ...selected.map((label) => '- ' + label), text && (selected.length ? '\nNote: ' + text : text)].filter(Boolean).join('\n');
/** With pictures, each answer stands below the name of the picture that it is about. */
function groupText(card, answers) {
  const { questions } = card, gallery = card.gallery ?? [], given = answers.filter(isAnswered), left = answers.filter((a) => !isAnswered(a)).map((a) => `“${a.title}”`);
  const about = (a) => questions.find((q) => q.title === a.title)?.about;
  const pictures = gallery.map(({ src, alt }, n) => {
    const here = [...given.filter((a) => about(a) === src).map(said), ...given.filter((a) => a.spot?.src === src).map((a) => spotText(a.spot, a.text))];
    return here.length > 0 && [`**${nameOf({ src, alt }, n)}** (${fileOf(src)})`, ...here].join('\n\n');
  });
  const whole = given.filter((a) => a.title && !about(a)).map(said), note = given.find((a) => !a.title && !a.spot);
  if (note) whole.push('Note: ' + note.text);
  return [...pictures, whole.length > 0 && gallery.length > 0 && '**All of it**', ...whole, left.length > 0 && 'Not answered: ' + left.join(', ')].filter(Boolean).join('\n\n');
}

/** The original spelling stays in context, for older pages and the one terms hash. */
export function withoutQuestions({ context, groupRange }) {
  if (!groupRange) return context;
  const [from, to] = groupRange;
  return context.slice(0, from) + context.slice(to);
}
