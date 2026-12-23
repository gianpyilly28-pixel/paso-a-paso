// Il timbro della lezione: è il premio, e si riempie di un quarto a ogni tappa. Dentro ci sono solo numeri calcolati qui.

import { h } from './util.js';

const MESI = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// I quattro spicchi, in senso orario dall'alto a destra. Si sovrappongono di un soffio, così tra l'uno e l'altro non resta una riga.
const QUARTI = ['M60.7 61.3V0H122v61.3z', 'M60.7 60.7H122V122H60.7z', 'M61.3 60.7V122H0V60.7z', 'M61.3 61.3H0V0h61.3z'];
const STELLA = 'm0-9 2.7 5.5 6.1.9-4.4 4.3 1 6.1L0 4.9l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z';
let nClip = 0;

const svg = (inner) => `<svg viewBox="0 0 122 122" width="122" height="122" aria-hidden="true"><defs><path id="stamp-arc" d="M18 61a43 43 0 0 1 86 0"/></defs>${inner}</svg>`;
const arc = (n) => `<text class="st-arc"><textPath href="#stamp-arc" startOffset="50%" text-anchor="middle">LECCIÓN ${n}</textPath></text>`;
const rings = '<circle class="st-line" cx="61" cy="61" r="55" stroke-width="2"/><circle class="st-line" cx="61" cy="61" r="35.5" stroke-width="1.2"/>';

/** Il timbro vinto, con la data. Giallo solo se le stelle sono 3. */
export function stampEl(n, stars, d = new Date(), cls = '') {
  const el = h('div', { class: 'stamp' + (stars === 3 ? ' full' : '') + cls, role: 'img', 'aria-label': `Timbro della lezione ${n}, ${stars} stelle su 3` });
  const star = (i) => `<path class="${i < stars ? 'on' : 'off'}" transform="translate(${(i - 1) * 17} ${i === 1 ? -1 : -4.5}) rotate(${(1 - i) * 18}) scale(.66)" d="${STELLA}"/>`;
  el.innerHTML = svg(`<circle class="st-bg" cx="61" cy="61" r="60"/>${rings}${arc(n)}<text class="st-day" x="61" y="59" text-anchor="middle">${d.getDate()} ${MESI[d.getMonth()]}</text><text class="st-year" x="61" y="76" text-anchor="middle">${d.getFullYear()}</text><g class="st-stars" transform="translate(61 106.5)">${[0, 1, 2].map(star).join('')}</g>`);
  return el;
}

/** Il timbro ancora da finire: «done» quarti pieni su 4. Con «fresh» l'ultimo quarto si posa adesso. */
export function partStampEl(n, done, { fresh = false, cls = '' } = {}) {
  const el = h('div', { class: 'stamp part' + cls, role: 'img', 'aria-label': `Timbro della lezione ${n}: ${done} tappe su 4` });
  const body = `${rings}${arc(n)}<text class="st-day" x="61" y="61" text-anchor="middle">${done}/4</text><text class="st-year" x="61" y="77" text-anchor="middle">etapas</text>`;
  const id = `st-q${++nClip}`;
  const quarter = (i) => `<g${fresh && i === done - 1 ? ' class="st-new"' : ''} clip-path="url(#${id}-${i})"><circle class="st-bg" cx="61" cy="61" r="60"/></g>`;
  el.innerHTML = svg(`<defs>${QUARTI.map((q, i) => `<clipPath id="${id}-${i}"><path d="${q}"/></clipPath>`).join('')}</defs><circle class="st-empty" cx="61" cy="61" r="60"/>${QUARTI.slice(0, done).map((_, i) => quarter(i)).join('')}<circle class="st-core" cx="61" cy="61" r="35.5"/>${body}`);
  return el;
}
