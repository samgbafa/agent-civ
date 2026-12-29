// The same three times in a card and Next Turn. Times use the player's calendar; the server receives a duration.
import { decisionOf, lifeOf, putAside } from './decisions.js';
import { h } from './dom.js';
import { game } from './game.js';
import { laterLimit } from './life.js';
import { post } from './link.js';
import { cmd, dare } from './ui.js';
import { note } from './usage.js';

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const HOUR = 3_600_000;

function laterChoices(d, now) {
  const limit = laterLimit(d, now), evening = new Date(now), morning = new Date(now);
  evening.setHours(18, 0, 0, 0);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  return [['In an hour', now + HOUR], ['This evening', +evening], ['Tomorrow morning', +morning]].filter(([, until]) => until > now && until <= limit);
}

export const offersLater = (d) => Boolean(game.state.timedLater && d && lifeOf(d).can.includes('later') && laterChoices(d, Date.now()).length);
export const bringNow = (id) => game.state.timedLater && dare('now:' + id, () => post('decision/now', { id }));

/** aside: closes the card for good. Few want that, so it stands behind the times, and alone only where there are none. */
export function laterButton(d, { cls = 'plain', after = () => {}, aside = () => putAside(decisionOf(d.id)) } = {}) {
  return offersLater(d) && cmd('later:' + d.id, 'Later', () => {
    const now = Date.now(), current = decisionOf(d.id);
    if (!offersLater(current) || d.terms !== current.terms) return;
    const problem = h('p', { class: 'problem', role: 'alert', hidden: true });
    const name = 'later-title', end = h('button', { type: 'button', class: 'btn plain', onclick: () => dialog.close() }, 'Cancel');
    const choices = laterChoices(current, now).map(([label, at]) => {
      const button = h('button', { type: 'button', class: 'btn plain', onclick: async () => {
        const delay = label === 'In an hour' ? HOUR : at - Date.now();
        for (const other of choices) other.disabled = true;
        try {
          await post('decision/later', { id: d.id, shown: d.terms, delay });
          note('later', { kind: d.kind, card: d.id });
          if (dialog.open) dialog.close();
          after();
        } catch (error) {
          problem.textContent = error.message;
          problem.hidden = false;
          for (const other of choices) other.disabled = false;
        }
      } }, h('span', null, label), h('time', null, clock.format(at)));
      return button;
    });
    const dialog = h('dialog', { class: 'later-sheet', 'aria-labelledby': name, onclose: () => dialog.remove() },
      h('h2', { id: name }, 'When should this come back?'), h('p', { class: 'soft' }, d.question), h('div', { class: 'later-times' }, choices,
        h('button', { type: 'button', class: 'btn plain', 'data-k': 'aside', onclick: () => {
          dialog.close();
          const now = decisionOf(d.id);
          if (now?.terms === d.terms && lifeOf(now).can.includes('aside')) aside();
        } }, h('span', null, 'Put aside'), h('small', null, 'Never. Nobody is told'))), problem, end);
    document.body.append(dialog);
    dialog.showModal();
  }, { cls });
}
