// What in a page still has the browser's own look, or the old one while Mist is on. For leftovers.test.mjs and every-panel.test.mjs.
import { readFileSync } from 'node:fs';

const numbersOf = (hex) => [0, 2, 4].map((n) => parseInt((hex.length < 5 ? [...hex].map((c) => c + c).join('') : hex).slice(n, n + 2), 16)).join();
const coloursIn = (file) => new Set([...readFileSync(new URL('../public/' + file, import.meta.url), 'utf8').matchAll(/#([\da-f]{3,8})\b/gi)].map(([, hex]) => numbersOf(hex)));
// These identify the old chrome even if one of them is accidentally added to mist.css.
const BRASS = ['d8ab54', 'e6bf74', 'f0c77b', '927441', '8d7442', '8e733f', '7d693e'].map(numbersOf);
const mist = coloursIn('mist.css'), OLD = [...new Set([...BRASS, ...[...coloursIn('today.css')].filter((c) => !mist.has(c) && !['0,0,0', '255,255,255'].includes(c))])];

/** Everything that can be seen and should not look like that, each in one line. Pictures and the colours of the towns are nobody's look. */
export const leftovers = (page) => page.evaluate((old) => {
  const OLD = new Set(old), LINK = ['0,0,238', '85,26,139'], out = new Set();
  const colours = (text) => [...text.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)].filter((m) => m[4] !== '0').map((m) => m.slice(1, 4).join());
  const modal = document.querySelector('dialog:modal');
  for (const el of (modal ?? document.body).querySelectorAll('*')) {
    if (el.closest('svg, canvas, .xterm, .stranger') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !el.offsetWidth) continue;
    const s = getComputedStyle(el), text = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || el.matches('input, textarea, select'), sign = el.querySelector(':scope > .icon'), bad = [];
    if (text && /^"?(Cinzel|Cabin)/.test(s.fontFamily)) bad.push('letters ' + s.fontFamily.split(',')[0]);
    if (text || sign) for (const c of colours(s.color)) if (LINK.includes(c)) bad.push('the browser’s link colour'); else if (OLD.has(c)) bad.push('colour ' + s.color);
    if (el.matches('button, input, select, textarea') && ['outset', 'inset'].includes(s.borderTopStyle)) bad.push('the browser’s own border');
    const own = colours(el.getAttribute('style') ?? '');
    for (const c of colours(s.backgroundColor + s.backgroundImage)) if (OLD.has(c) && !own.includes(c)) bad.push('ground ' + c);
    if (parseFloat(s.borderTopWidth) && s.borderTopStyle !== 'none') for (const c of colours(s.borderTopColor)) if (OLD.has(c)) bad.push('border ' + c);
    if (bad.length) out.add(`${el.tagName.toLowerCase()}${el.id && '#' + el.id}${el.className && '.' + String(el.className).trim().replace(/\s+/g, '.')} “${el.textContent.trim().slice(0, 30)}”: ${bad.join(', ')}`);
  }
  return [...out];
}, OLD);
