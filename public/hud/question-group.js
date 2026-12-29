// One editor and one Send for a decision with several questions, also for a post: there each question stands with its picture.
// Tapping an option only changes the draft.
import { drafts } from './drafts.js';
import { h, live, plural } from './dom.js';
import { choiceField, groupAnswer, groupField, GROUP_TEXT, isAnswered, responsesOf, textField } from './grouped.js';
import { icon } from './icons.js';
import { gallery, withPicture } from './pictures.js';
import { removeSpots, saidSpots, spotsToSend } from './spots.js';
import { isComing, speakable } from './voice.js';

const TWICE_MS = 500; // a second tap that comes sooner is not meant for the next question

export const optionLabel = (label) => {
  const match = /^(.{1,60}?)\s+[–—]\s+(\S.*)$/s.exec(label);
  return match ? [match[1], h('span', { class: 'means' }, match[2])] : label;
};

export function questionGroup(id, { whole, send, asks }) {
  let expanded = whole, card, questions = [], draft, allowed, changing, resting, given, terms, fields = [], asking = 0; // asking: since when it asks whether to send without the rest
  const more = h('button', { type: 'button', class: 'unfold', 'data-k': 'questions', 'aria-controls': `questions-${id}`, onclick: () => { expanded = !expanded; draw(); } });
  const large = h('div'), list = h('div', { id: `questions-${id}`, class: 'question-list' }), notes = h('div', { class: 'post-notes' }), stale = h('div', { class: 'previous-draft' });
  const status = h('p', { class: 'soft', role: 'status' });
  const submit = h('button', { type: 'button', class: 'btn main', 'data-k': `option:send:${id}`, onclick: go });
  const show = h('button', { type: 'button', class: 'btn plain', 'data-k': 'left-out', onclick: () => { asking = 0; sync(); firstLeft()?.el.scrollIntoView({ block: 'center', inline: 'start', behavior: 'smooth' }); } }, 'Show it');
  const actions = h('div', { class: 'question-actions' }, status, show, submit);
  const el = h('div', { class: 'question-group', hidden: true }, more, large, list, notes, actions, stale);
  let note = null; // the box for words about all of a post. It takes speech

  const responses = () => responsesOf(card, draft, card.gallery ? spotsToSend(id) : []);
  const firstLeft = () => fields.find(({ q }) => !responses().some((r) => r.title === q.title && isAnswered(r)));
  function go() {
    if (groupAnswer(card, responses())) return void send(terms);
    if (!asking) asking = Date.now();
    else if (Date.now() - asking > TWICE_MS) {
      if (send(terms, { partial: true }) !== false) asking = 0;
    }
    sync();
  }
  function field(q, i) {
    const pick = choiceField(q.title), words = textField(q.title), heading = `question-${id}-${i}`;
    const buttons = q.options.map((o) => h('button', {
      type: 'button', class: 'choice', 'data-k': `option:${i}:${o.id}`, onclick: () => {
        if (!allowed) return;
        const previous = draft[pick] ?? [];
        draft[pick] = previous.includes(o.label) ? previous.filter((label) => label !== o.label) : q.multi ? [...previous, o.label] : [o.label];
        asking = 0;
        sync();
      },
    }, h('i', { class: q.multi ? 'ring several' : 'ring' }, icon('check', 15)), h('span', null, optionLabel(o.label)), o.suggested && h('small', null, 'Suggested')));
    const text = h('textarea', { rows: 1, maxlength: GROUP_TEXT, 'aria-label': q.title + (buttons.length ? ' — answer or note' : ' — answer'),
      placeholder: buttons.length ? 'Answer in words or add a note' : 'Write an answer', 'data-k': words, 'data-group-draft': 'answer:' + id, 'data-field': words, onblur: () => sync(), oninput: () => { draft[words] = text.value; asking = 0; sync(); } });
    const el = h('div', { class: 'group-question', role: 'group', 'aria-labelledby': heading },
      h('h3', { id: heading }, q.title), q.multi && h('p', { class: 'soft' }, 'Choose one or more'),
      buttons.length > 0 && h('div', { class: 'choices' }, h('div', null, buttons.map((button, n) => withPicture(button, q.options[n], card.pictures)))), text);
    return { q, pick, words, text, buttons, el };
  }
  function draw() {
    const post = Boolean(card.gallery);
    more.hidden = whole || post || !questions.length;
    more.setAttribute('aria-expanded', String(expanded));
    live(more, [questions.length], () => [icon('down', 18), plural(questions.length, 'question')]);
    const shown = expanded || post ? questions : questions.slice(0, 1), looks = [shown, card.gallery, card.pictures];
    live(list, looks, () => {
      fields = shown.map(field);
      const below = (src) => fields.filter(({ q }) => q.about === src).map(({ el }) => el);
      large.replaceChildren(...(post ? [gallery(id, card.gallery, card.pictures, card.gallery.map(({ src }) => below(src)), { card: id, can: () => allowed, asks })] : []));
      return fields.filter(({ q }) => !post || !q.about).map(({ el }) => el);
    });
    live(notes, [post], () => {
      if (!post) return note = null;
      const form = h('form', { onsubmit: (e) => e.preventDefault() });
      note = h('textarea', { rows: 1, maxlength: 8000, 'aria-label': 'Notes on all of it', placeholder: 'Any notes?', 'data-group-draft': 'answer:' + id, value: draft.text, onblur: () => sync(), oninput: () => { draft.text = note.value; asking = 0; sync(); } });
      form.append(note); // the microphone looks for the form of its box
      form.append(speakable(note, draft, 'text', undefined, asks));
      return form;
    });
    sync();
  }
  function sync() {
    const all = responses(), previous = [], post = Boolean(card.gallery);
    for (const [key, value] of Object.entries(draft)) if (groupField(key) && value?.length) {
      const title = key.slice(5), question = questions.find((q) => q.title === title);
      if (!question) previous.push({ key, title, value });
      else if (key === choiceField(title)) {
        const safe = value.filter((label) => question.options.some((o) => o.label === label));
        if (safe.length < value.length || !question.multi && safe.length > 1) previous.push({ key, title, value });
      }
    }
    const spots = saidSpots(id), lost = spots.filter(({ draft }) => !card.gallery?.some((p) => p.src === draft.src)), there = spots.length - lost.length;
    large.firstChild?.refresh();
    el.hidden = !questions.length && !previous.length && !lost.length;
    for (const { q, pick, words, text, buttons } of fields) {
      const sent = given?.find((answer) => answer.title === q.title), selected = sent?.selected ?? draft[pick];
      for (const [n, button] of buttons.entries()) {
        button.dataset.terms = terms;
        button.setAttribute('aria-pressed', String(Boolean(selected?.includes(q.options[n].label))));
        if (allowed) button.removeAttribute('aria-disabled');
        else button.setAttribute('aria-disabled', 'true');
      }
      if (text !== document.activeElement) text.value = sent?.text ?? draft[words] ?? '';
      text.disabled = !allowed;
      text.hidden = !allowed && !resting;
    }
    if (note) {
      if (note !== document.activeElement && note.value !== draft.text) note.value = draft.text;
      notes.hidden = !allowed && !resting;
      notes.classList.toggle('resting', resting);
    }
    actions.hidden = !questions.length || !allowed && !resting;
    actions.classList.toggle('resting', resting);
    const ready = all.slice(0, questions.length).filter(isAnswered).length, left = questions.length - ready, some = all.some(isAnswered);
    const fits = some && groupAnswer(card, all, { partial: true }), coming = isComing(draft) || spots.some(({ draft }) => isComing(draft));
    if (!left || !allowed) asking = 0;
    status.textContent = coming ? 'Writing down what you said.' : some && !fits ? 'Shorten your answers to send them together.' : `${ready} of ${questions.length} answered${there ? `, ${plural(there, 'spot')}` : ''}${asking ? '. Send anyway?' : ''}`;
    show.hidden = !asking;
    const label = asking ? 'Send anyway' : 'Send answers';
    if (submit.textContent !== label) submit.textContent = label;
    submit.dataset.terms = terms;
    submit.disabled = !allowed || !expanded && !post || !fits || coming;
    submit.hidden = !expanded && !post;
    live(stale, [previous, lost.map(({ name, draft }) => [name, draft.text])], () => (previous.length > 0 || lost.length > 0) && [h('p', { class: 'soft' }, 'Draft from earlier questions'),
      ...previous.map(({ key, title, value }) => h('p', { class: 'soft' }, `${title} ${Array.isArray(value) ? value.join(', ') : value}`,
        h('button', { type: 'button', class: 'btn plain', 'data-k': 'discard:' + key, onclick: () => { drafts.patch(draft, {}, [key]); sync(); } }, 'Discard'))),
      ...lost.map((spot) => h('p', { class: 'soft' }, `A spot on ${spot.draft.src.split('/').at(-1)}: ${spot.draft.text}`,
        h('button', { type: 'button', class: 'btn plain', 'data-k': 'discard:' + spot.name, onclick: () => { removeSpots([spot]); sync(); } }, 'Discard')))]);
  }
  return { el, update(d, nextDraft, { can, changesAnswer, waitingToUndo, answer }) {
    card = { ...d, questions: d.questions ?? [], gallery: d.questions && d.gallery };
    questions = card.questions;
    draft = nextDraft;
    allowed = can;
    if (terms !== d.terms) asking = 0;
    terms = d.terms;
    changing = changesAnswer;
    resting = waitingToUndo;
    given = can ? null : answer;
    if (changing) expanded = true;
    draw();
  } };
}
