// Il lettore delle lezioni: una schermata alla volta, divise in 4 tappe da circa 5 minuti.
// In ogni tappa: una regola, subito gli esercizi su quella regola, poi un quarto di timbro. La quarta finisce con il quiz.

import { h, rich, plain, tpl, shuffle, shuffleNotSame, setTop, copyText } from './util.js';
import { checkAnswer, gradeAnswer, hasWords, missingWords, missingParts, similarity } from './check.js';
import * as speech from './speech.js';
import * as audio from './audio.js';
import * as sfx from './sfx.js';
import { icon } from './icons.js';
import { partStampEl } from './stamp.js';

// Esercizi con il voto. WRITTEN: quelli in cui si scrive con la tastiera.
const WRITTEN = new Set(['fill', 'gaps', 'translate', 'write', 'dictation']);
export const GRADED = new Set(['choose', 'listen_choose', 'match', 'order', ...WRITTEN]);
const NEEDS_AUDIO = new Set(['listen_choose', 'dictation']);
/** Risposte giuste nel quiz per avere il timbro: 7 su 10. */
const PASS = 0.7;
export const passOf = (total) => Math.ceil(total * PASS);
export const XP = { first: 10, retry: 5, lesson: 20, quizPerfect: 20, review: 5 };
// Da 5 risposte giuste di fila i punti valgono doppio, finché non si sbaglia.
const STREAK_X2 = 5;
// Dopo tre sbagli sullo stesso esercizio scritto, il quarto passaggio è copiare la frase giusta.
const COPY = 3;
// La tastiera spagnola dell'app: le 27 lettere dell'alfabeto (con la ñ al suo posto, dopo la l, come in Spagna),
// gli accenti, la doppia L, ¿ ? ¡ ! , . e lo spazio. Sul telefono si scrive tutto al tocco, senza la tastiera del telefono.
const KB_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ñ'],
  ['shift', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'back'],
  ['á', 'é', 'í', 'ó', 'ú', 'ü', 'll'],
  ['¿', '?', '¡', '!', ',', '.', 'space'],
];
// Le lettere che l'italiano non ha: colorate, così si impara anche a riconoscerle.
const KB_SPANISH = new Set(['ñ', 'á', 'é', 'í', 'ó', 'ú', 'ü', 'll', '¿', '¡']);
// Tasti che scrivono qualcosa (una lettera, «ll», un segno), non i tasti di comando shift, back e space.
const isChar = (k) => !['shift', 'back', 'space'].includes(k);
const KEY_NAMES = {
  '¿': 'Punto di domanda capovolto', '?': 'Punto di domanda', '¡': 'Punto esclamativo capovolto', '!': 'Punto esclamativo',
  ',': 'Virgola', '.': 'Punto', ll: 'Doppia L', space: 'Spazio', back: 'Cancella', shift: 'Maiuscola',
};

/** Chi dice la frase: quella che cambia con il profilo la dice chi studia. Stesse regole di tools/spoken.py. */
export function whoFor(raw, explicit) {
  if (explicit) return explicit;
  return /\{/.test(String(raw ?? '')) ? 'me' : undefined;
}

/** Una scritta in spagnolo: ha sempre il suo carattere (Literata), così l'occhio riconosce subito la lingua. */
export const esText = (text, tag = 'span', cls = '') => h(tag, { class: 'es' + (cls ? ' ' + cls : ''), lang: 'es' }, text);

/** Le battute di un dialogo («—Hola. —¡Buenas!») vanno una per riga, mai con la lineetta da sola in fondo. */
const turns = (t) => (String(t).startsWith('—') ? String(t).replace(/ —/g, '\n—') : t);

/** La risposta giusta e, tra parentesi, il significato: lo spagnolo nel suo carattere, il resto in quello dell'italiano. */
function esWithNote(text) {
  const m = /^(.*?)( \(.*\))$/.exec(text);
  return m ? [esText(m[1], 'span', 'fb-correct'), h('span', { class: 'muted' }, m[2])] : esText(text, 'span', 'fb-correct');
}

/** L'avanzamento: un tratto per ogni valore (da 0 a 1). Una lezione ne ha 4, uno per tappa; un quiz o un ripasso uno solo. */
export function segBar(parts, label = 'Avanzamento') {
  const vals = parts.map((x) => Math.max(0, Math.min(1, x || 0)));
  const v = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100);
  return h('div', { class: 'seg', role: 'progressbar', 'aria-label': label, 'aria-valuenow': String(v), 'aria-valuemin': '0', 'aria-valuemax': '100' },
    vals.map((x) => h('i', {}, x ? h('b', { style: `width:${Math.round(x * 100)}%` }) : null)));
}

// ---------- Le tappe ----------
// Nel file della lezione «stages» dice quali schermate fanno parte di ogni tappa, e in che ordine.
// Nella coda, oltre alle schermate (numero da 0 in su), ci sono -1 (inizio del quiz) e -2, -3, -4 (fine delle tappe 1, 2, 3).

export const stagesOf = (lesson) => (lesson.stages && lesson.stages.length ? lesson.stages : [{ title: lesson.title, screens: lesson.screens.map((_, i) => i) }]);
const endOf = (k) => -2 - k;

/** A quale tappa appartiene una voce della coda. */
function stageOf(lesson, idx) {
  const stages = stagesOf(lesson);
  if (idx === -1) return stages.length - 1;
  if (idx < -1) return -2 - idx;
  return Math.max(0, stages.findIndex((t) => t.screens.includes(idx)));
}

/**
 * Dove si è arrivati, da una coda salvata: tappa di adesso (da 0), quanto è pieno ogni tratto, tappe già finite.
 * Vale anche per le lezioni lasciate a metà prima che ci fossero le tappe.
 */
export function stageInfo(lesson, st) {
  const stages = stagesOf(lesson);
  const all = stages.map(() => 0);
  const ok = stages.map(() => 0);
  for (const [idx, , done] of st.queue) {
    if (idx < 0) continue;
    const k = stageOf(lesson, idx);
    all[k]++;
    if (done) ok[k]++;
  }
  const seg = stages.map((_, k) => (all[k] ? ok[k] / all[k] : 0));
  const now = stageOf(lesson, (st.queue[st.pos] || [0])[0]);
  return { now, total: stages.length, title: stages[now].title, seg, done: seg.filter((x) => x === 1).length };
}

/** La coda di una lezione intera, in ordine di tappa. «past» sono le voci già fatte di una ripresa salvata senza tappe. */
function stageQueue(lesson, quizIntro, past = [], todo = null) {
  const stages = stagesOf(lesson);
  const queue = [...past];
  const entry = (idx, attempt = 0) => ({ screen: idx === -1 ? quizIntro : lesson.screens[idx], idx, attempt, done: null });
  stages.forEach((t, k) => {
    const mine = t.screens.flatMap((idx) => (todo ? todo.filter((e) => e.idx === idx) : [entry(idx)]));
    if (!mine.length) return;
    for (const e of mine) {
      if (e.screen.phase === 'quiz' && !queue.some((x) => x.idx === -1)) queue.push(entry(-1));
      queue.push(e);
    }
    if (k < stages.length - 1) queue.push({ screen: { type: 'stage_end', phase: 'tappa', k }, idx: endOf(k), attempt: 0, done: null });
  });
  return queue;
}

/**
 * La cornice di tutte le schermate di studio. In alto le uscite e l'avanzamento, in mezzo la domanda e le risposte
 * (scorrono solo loro), in basso il tasto pieno, sempre visibile. Una sfumatura avvisa se sotto c'è altro da leggere.
 */
export function studyFrame({ cls = '', data = {}, top, body, foot }) {
  const main = h('main', { class: 'lesson-body' }, body);
  const frame = h('div', { class: 'study' + (cls ? ' ' + cls : ''), dataset: data }, top ? h('header', { class: 'lesson-top' }, top) : null, main, foot);
  frame.checkMore = () => frame.classList.toggle('more', main.scrollHeight - main.scrollTop - main.clientHeight > 12);
  main.addEventListener('scroll', frame.checkMore, { passive: true });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => (frame.isConnected ? frame.checkMore() : ro.disconnect()));
    requestAnimationFrame(() => [main, ...main.children].forEach((x) => ro.observe(x)));
  }
  return frame;
}

export const exitBtn = (onclick, label = 'Esci') => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, 'data-action': 'exit', onclick }, icon('close'));

/** Una schermata: «scene» è quello che si chiede (in alto, su azzurro), «answers» quello che si risponde. */
const screenOf = (cls, scene, answers = null, flat = false) =>
  h('section', { class: 'screen ' + cls }, h('div', { class: 'sc' + (flat ? ' flat' : '') }, scene), answers ? h('div', { class: 'op' + (flat ? ' long' : '') }, answers) : null);

/** Chi dice una battuta di un dialogo: la sua voce, quella di chi studia, o quella di base. */
const lineWho = (line) => line.voice || (line.who === '{nome}' ? 'me' : line.who ? 'd' : whoFor(line.es));

/** Più battute di fila, con una pausa in mezzo. Si ferma se si cambia schermata. onLine(i) segue la battuta che suona. */
async function playParts(parts, el, { slow = false, onLine = null } = {}) {
  for (let i = 0; i < parts.length; i++) {
    if (!el.isConnected) return false;
    if (onLine) onLine(i);
    if (!(await audio.say(parts[i].text, { who: parts[i].who, slow }))) return false;
    if (i < parts.length - 1) await new Promise((r) => setTimeout(r, 380));
  }
  return true;
}

/** Pulsante per ascoltare (normale o piano). */
export function sayBtn(text, { slow = false, label = '', who, cls = '' } = {}) {
  const b = h(
    'button',
    {
      type: 'button',
      class: 'say' + (slow ? ' slow' : '') + (cls ? ' ' + cls : ''),
      'aria-label': slow ? 'Ascolta piano' : 'Ascolta',
      title: slow ? 'Ascolta piano' : 'Ascolta',
    },
    icon(slow ? 'slow' : 'speaker'),
    label ? h('span', { class: 'say-label' }, label) : null,
  );
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    audio.unlock();
    b.classList.add('playing');
    await audio.say(text, { who, slow });
    b.classList.remove('playing');
  });
  return b;
}

/** Il grande tasto rotondo degli esercizi di ascolto, con «Piano» accanto. parts: [{ text, who }], una o più battute. */
function listenPad(parts) {
  const main = h(
    'button',
    { type: 'button', class: 'listen-main', 'aria-label': 'Ascolta di nuovo', 'data-action': 'listen' },
    icon('speaker'),
  );
  const slow = h('button', { type: 'button', class: 'say slow listen-slow', 'aria-label': 'Ascolta piano' }, icon('slow'), h('span', { class: 'say-label' }, 'Più piano'));
  const run = async (b, piano) => {
    b.classList.add('playing');
    await playParts(parts, main, { slow: piano });
    b.classList.remove('playing');
  };
  const play = () => run(main, false);
  slow.addEventListener('click', () => {
    audio.unlock();
    run(slow, true);
  });
  main.addEventListener('click', () => {
    audio.unlock();
    play();
  });
  const pad = h('div', { class: 'listen-pad' }, main, slow);
  pad.play = play;
  return pad;
}

/** Il campo segue quello che si scrive: con la tastiera nostra il telefono non lo fa da solo. */
function follow(input, pos, was = input.scrollTop) {
  const value = input.value;
  if (input.tagName !== 'TEXTAREA') {
    if (pos >= value.length) input.scrollLeft = input.scrollWidth;
    return;
  }
  // quanto è alto il testo fino al cursore: lì sta la riga che si deve vedere
  input.value = value.slice(0, pos) + (/^\S*/.exec(value.slice(pos))[0] || '');
  const bottom = input.scrollHeight;
  input.value = value;
  input.setSelectionRange(pos, pos);
  const top = Math.max(0, bottom - input.clientHeight);
  if (!top) return void (input.scrollTop = 0); // il cursore è nelle prime righe
  const line = parseFloat(getComputedStyle(input).lineHeight) || 28;
  input.scrollTop = was < top || was > bottom - line * 1.4 ? top : was;
}

/** I colori della correzione. Verde solo se è scritta giusta: con un accento sbagliato è gialla, anche quando non conta come errore. */
export const TONE = {
  ok: { field: 'right', foot: 'is-good', box: 'good' },
  accent: { field: 'soft', foot: 'is-soft', box: 'soft' },
  wrong: { field: 'wrong', foot: 'is-bad', box: 'bad' },
};
export const SOFT_TITLE = 'Quasi giusto';

/** Risposta data: il campo non si tocca più e diventa alto quanto il testo. */
function lock(input) {
  input.disabled = true;
  if (input.tagName !== 'TEXTAREA') return;
  input.style.minHeight = '0';
  input.style.height = '0';
  input.style.height = input.scrollHeight + input.offsetHeight - input.clientHeight + 'px';
}

/**
 * La tastiera spagnola completa sotto un campo di testo. La tastiera del telefono resta chiusa (inputmode="none"):
 * niente da cercare, niente che copre «Controlla». Sul computer si può scrivere anche con la tastiera vera.
 * ⇧ fa la maiuscola della lettera dopo, come sul telefono. ⌫ tenuto premuto cancella di fila.
 * Con più campi (una lista) i tasti scrivono in quello toccato per ultimo.
 */
export function spanishKeys(fields) {
  const list = [].concat(fields);
  let input = list[0];
  list.forEach((x) => {
    x.setAttribute('inputmode', 'none');
    x.addEventListener('focus', () => (input = x));
  });
  let upper = false;
  const letters = [];
  const cap = (k) => (k === 'll' ? 'Ll' : k.toLocaleUpperCase('es'));
  const caret = () => [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length];
  const write = (value, pos) => {
    const was = input.scrollTop;
    input.value = value;
    input.focus({ preventScroll: true });
    try {
      input.setSelectionRange(pos, pos);
    } catch {
      /* alcuni campi non lo permettono */
    }
    follow(input, pos, was);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const put = (txt) => {
    const [start, end] = caret();
    write(input.value.slice(0, start) + txt + input.value.slice(end), start + txt.length);
  };
  const erase = () => {
    const [start, end] = caret();
    if (start !== end) write(input.value.slice(0, start) + input.value.slice(end), start);
    else if (start > 0) write(input.value.slice(0, start - 1) + input.value.slice(start), start - 1);
  };
  const setUpper = (v) => {
    upper = v;
    shiftBtn.classList.toggle('on', v);
    shiftBtn.setAttribute('aria-pressed', String(v));
    letters.forEach(([b, k]) => (b.textContent = v ? cap(k) : k));
  };
  const press = (k) => {
    if (input.disabled) return; // risposta già controllata: non si cambia più
    if (k === 'shift') return setUpper(!upper);
    if (k === 'back') return erase();
    if (k === 'space') return put(' ');
    const isLetter = isChar(k) && /\p{L}/u.test(k);
    put(upper && isLetter ? cap(k) : k);
    if (upper && isLetter) setUpper(false);
  };
  let shiftBtn = null;
  const key = (k) => {
    const label = k === 'shift' ? icon('shift') : k === 'back' ? icon('erase') : k === 'space' ? 'spazio' : k;
    const cls = ['kb-key', KB_SPANISH.has(k) ? 'es' : '', /^[¿?¡!,.]$/.test(k) ? 'punct' : '', ['shift', 'back'].includes(k) ? 'wide fn' : '', k === 'space' ? 'space fn' : ''];
    const b = h('button', { type: 'button', class: cls.filter(Boolean).join(' '), 'aria-label': KEY_NAMES[k] || k, dataset: { key: k } }, label);
    if (k === 'shift') {
      shiftBtn = b;
      b.setAttribute('aria-pressed', 'false');
    } else if (isChar(k) && /\p{L}/u.test(k)) letters.push([b, k]); // solo le lettere cambiano con ⇧
    let timer = null;
    let touched = false;
    const stop = () => clearTimeout(timer);
    // Il tasto scrive appena il dito lo tocca, come le tastiere vere: nessuna lettera persa scrivendo con due pollici.
    // Non si aspetta il click: con preventDefault (serve a lasciare il cursore dov'è) il motore dell'iPhone può non mandarlo.
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (e.button > 0) return;
      touched = true;
      press(k);
      if (k !== 'back') return;
      stop();
      timer = setTimeout(function again() {
        erase();
        timer = setTimeout(again, 70);
      }, 450);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, stop));
    // il click vale solo se non viene dal dito: tastiera del computer, lettori di schermo
    b.addEventListener('click', (e) => {
      const done = touched && e.detail !== 0;
      touched = false;
      if (!done) press(k);
    });
    return b;
  };
  return h(
    'div',
    { class: 'keyboard', role: 'group', 'aria-label': 'Tastiera spagnola' },
    KB_ROWS.map((row, i) => h('div', { class: 'kb-row' + (i === 3 ? ' kb-accents' : '') }, row.map(key))),
  );
}

export function textInput(placeholder, id) {
  return h('input', {
    type: 'text',
    id,
    class: 'answer-input',
    placeholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    lang: 'es',
    enterkeyhint: 'done',
  });
}

/** Il campo da scrivere: la grandezza delle lettere segue la lunghezza della risposta, così si vede sempre tutta.
 *  Le frasi lunghe vanno su due righe. */
export function writeInput(id, answers) {
  const n = Math.max(7, ...answers.map((a) => a.length + 1));
  if (n > 29) return areaInput(id, 2);
  const input = textInput('', id);
  input.style.setProperty('--n', String(n));
  return input;
}

function areaInput(id, rows, cls = 'long') {
  return h('textarea', { id, rows: String(rows), class: 'answer-input ' + cls, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', lang: 'es' });
}

/** La frase giusta tutta intera: quella da copiare al terzo sbaglio. */
function fullAnswer(s, T) {
  if (s.type === 'fill') return T(s.text).replace('___', T(s.answers[0]));
  if (s.type === 'gaps') return gapsFull(s, T);
  if (s.type === 'dictation') return T((s.answers || [s.es])[0]);
  return T(s.answers[0]);
}

/** Un esercizio con più spazi, completato con le risposte giuste. */
function gapsFull(s, T) {
  if (s.full) return T(s.full);
  let i = 0;
  return T(s.text).replace(/___/g, () => T(s.answers[i++][0]));
}

/** Risposta quasi giusta e prevedibile (y al posto di ll, n al posto di ñ…): la spiegazione mirata.
 *  answers: tutta la risposta è così. has: la risposta contiene quella parola. */
function nearMiss(s, T, value) {
  for (const n of s.near || []) {
    if ((n.has || []).some((w) => hasWords(value, T(w)))) return T(n.msg);
    const r = checkAnswer(value, (n.answers || []).map(T));
    if (r.result === 'ok' || r.result === 'accent') return T(n.msg);
  }
  return null;
}

/** Firma del contenuto: se una lezione cambia, la ripresa salvata per la versione vecchia non vale più. */
export function lessonSig(lesson) {
  // optLang dice solo in che carattere scrivere le risposte: non cambia la lezione, quindi non conta.
  const s = JSON.stringify(lesson.screens, (k, v) => (k === 'optLang' ? undefined : v));
  let x = 5381;
  for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${lesson.screens.length}-${x.toString(36)}`;
}

/** Quanto è severa la correzione in questo punto. Nella lezione «strict» dice da quale tappa (1-4) contano
 *  i segni di domanda (marks) e gli accenti (accents); una schermata può chiederlo anche da sola. */
function strictOf(lesson, idx, s) {
  const k = idx >= 0 ? stageOf(lesson, idx) + 1 : 0;
  const on = (name) => !!(lesson.strict && lesson.strict[name] && k >= lesson.strict[name]) || (s.strict || []).includes(name);
  return { marks: on('marks'), accents: on('accents') };
}

/** Un esercizio già fatto, rivisto con «Indietro»: la domanda, la risposta data e quella giusta. Non si rifà. */
function reviewView(s, d, T) {
  const good = d.result === 'ok';
  const soft = d.result === 'accent';
  let q = null;
  if (s.type === 'fill') q = esText(T(s.text).replace('___', '…'), 'p', 'fill-line');
  else if (s.type === 'translate' || s.type === 'order') q = h('p', { class: 'it-big' }, T(s.it));
  else if (s.type === 'choose' && s.es) q = esText(T(s.es), 'p', 'big-es');
  else if (s.type === 'write') q = [s.how ? h('p', {}, rich(T(s.how))) : null, s.it ? h('p', { class: 'it-big' }, T(s.it)) : null, s.es ? esText(T(s.es), 'p', 'src-es') : null];
  else if (s.type === 'gaps' && s.text) q = esText(T(s.text).replace(/___/g, '…'), 'p', 'fill-line');
  const pairs = s.type === 'match' ? h('ul', { class: 'review-pairs' }, s.pairs.map(([a, b]) => h('li', {}, esText(T(a)), h('span', {}, T(b))))) : null;
  const inEs = !(s.type === 'choose' && optLang(s) === 'it');
  const val = (v) => (inEs ? esWithNote(v) : h('span', { class: 'fb-correct' }, v));
  const answerLine = good
    ? (d.given || d.correct ? h('p', { class: 'fb-line' }, 'La tua risposta: ', val(d.given || d.correct)) : null)
    : [
        d.given ? h('p', { class: 'fb-line' }, { choose: 'Avevi scelto: ', listen_choose: 'Avevi scelto: ', order: 'La tua frase: ' }[s.type] || 'Avevi scritto: ', val(d.given)) : null,
        d.correct ? h('p', { class: 'fb-line' }, 'Giusto: ', val(d.correct)) : null,
      ];
  return screenOf('review-done', [h('p', { class: 'kicker' }, 'Già fatto'), h('h1', {}, T(s.prompt || 'Esercizio')), q], [
    h('div', { class: 'review-box ' + (TONE[d.result] || TONE.ok).box },
      h('p', { class: 'fb-title' }, soft ? null : icon(good ? 'check' : 'close'), good ? 'Hai risposto giusto' : soft ? SOFT_TITLE : 'Qui avevi sbagliato'),
      answerLine,
      pairs,
      d.near ? h('p', { class: 'fb-near' }, rich(d.near)) : null,
      s.explain ? h('p', { class: 'fb-explain' }, rich(T(s.explain))) : null,
      d.say && audio.canSay(d.say) ? sayBtn(d.say, { label: 'Ascolta', who: d.who }) : null),
    h('p', { class: 'muted small' }, 'Con Avanti torni verso dove eri.'),
  ]);
}

/**
 * Avvia una lezione dentro root.
 * ctx = { profile, settings, mode: 'full' | 'quiz' | 'errors' | 'retake' | 'task', only: [idx] (per gli altri),
 *         resume: stato salvato, number: numero della lezione, onExit(), onPause() («Basta per oggi»), onFinish(res),
 *         onSave(stato | null), onXP(punti), task: il compito già scritto, onTask(testo) }
 * «retake» rifà le domande del quiz sbagliate, per arrivare alle risposte giuste che servono per il timbro.
 * «task» apre solo il compito.
 * res = { score, stars, ok, total, quiz: { ok, total, wrong: [idx] } | null, xp, bestCombo, mode, wrong: [idx] }
 *
 * Ogni voce della coda ricorda se è stata fatta (done): 1 per le schermate senza voto, la risposta per gli esercizi.
 * Lo stato si salva dopo ogni passo con onSave: così si torna indietro e si riprende dopo aver chiuso l'app.
 */
export function playLesson(root, lesson, ctx) {
  const settings = ctx.settings;
  const T = (s) => tpl(s, ctx.profile);
  const mode = ['quiz', 'errors', 'retake', 'task'].includes(ctx.mode) ? ctx.mode : 'full';
  const sig = lessonSig(lesson);
  const quizScreens = lesson.screens.filter((s) => s.phase === 'quiz');
  const QUIZ_INTRO = { type: 'quiz_intro', phase: 'quiz', count: quizScreens.length, written: quizScreens.every((s) => WRITTEN.has(s.type)) };
  const nStages = stagesOf(lesson).length;
  const screenAt = (idx) => (idx === -1 ? QUIZ_INTRO : idx < -1 ? { type: 'stage_end', phase: 'tappa', k: stageOf(lesson, idx) } : lesson.screens[idx]);

  let queue = [];
  let first = new Map(); // idx → 'ok' | 'accent' | 'wrong' | 'skip' (solo schermate della lezione)
  let pos = 0;
  let xp = 0;
  let combo = 0;
  let bestCombo = 0;

  const gainXP = (n) => {
    if (!n) return;
    xp += n;
    if (ctx.onXP) ctx.onXP(n);
  };

  const saved = ctx.resume;
  if (saved && saved.sig === sig && saved.mode === mode && Array.isArray(saved.queue) && saved.queue.length) {
    queue = saved.queue
      .filter(([idx]) => (idx < 0 ? idx > endOf(nStages - 1) : lesson.screens[idx]))
      .map(([idx, attempt, done]) => ({ screen: screenAt(idx), idx, attempt: attempt | 0, done: done || null }));
    first = new Map(saved.first || []);
    pos = Math.min(Math.max(0, saved.pos | 0), queue.length - 1);
    xp = saved.xp | 0;
    combo = saved.combo | 0;
    bestCombo = saved.bestCombo | 0;
    if (mode === 'full' && !saved.stages) {
      // Lasciata a metà quando le tappe non c'erano: quello che è fatto resta fatto, il resto si mette in ordine di tappa.
      const past = queue.filter((e) => e.done);
      queue = stageQueue(lesson, QUIZ_INTRO, past, queue.filter((e) => !e.done && e.idx >= 0));
      pos = Math.min(past.length, queue.length - 1);
    }
  } else if (mode === 'full') {
    queue = stageQueue(lesson, QUIZ_INTRO);
  } else {
    const only = new Set(ctx.only || []);
    lesson.screens.forEach((screen, idx) => {
      if (mode === 'quiz' ? screen.phase !== 'quiz' : !only.has(idx)) return;
      if (mode === 'quiz' && !queue.length) {
        queue.push({ screen: QUIZ_INTRO, idx: -1, attempt: 0, done: null });
      }
      queue.push({ screen, idx, attempt: 0, done: null });
    });
  }
  if (!queue.length) {
    ctx.onExit();
    return;
  }

  function save() {
    if (!ctx.onSave) return;
    ctx.onSave({
      sig,
      mode,
      stages: true,
      pos,
      total: queue.length,
      at: Date.now(),
      queue: queue.map((e) => [e.idx, e.attempt, e.done]),
      first: [...first.entries()],
      xp,
      combo,
      bestCombo,
    });
  }

  function finish() {
    audio.stop();
    const graded = [...first.entries()].filter(([i, v]) => i >= 0 && v !== 'skip');
    const isOk = (v) => v === 'ok' || v === 'accent';
    const ok = graded.filter(([, v]) => isOk(v)).length;
    const total = graded.length;
    const quizRows = graded.filter(([i]) => lesson.screens[i] && lesson.screens[i].phase === 'quiz');
    const quiz = (mode === 'full' || mode === 'quiz') && quizRows.length ? { ok: quizRows.filter(([, v]) => isOk(v)).length, total: quizRows.length } : null;
    const score = total ? Math.round((ok / total) * 100) : 100;
    const stars = score >= 90 ? 3 : score >= 70 ? 2 : 1;
    const wrong = graded.filter(([, v]) => v === 'wrong').map(([i]) => i);
    if (quiz) quiz.wrong = quizRows.filter(([, v]) => v === 'wrong').map(([i]) => i);
    if (mode === 'full') gainXP(XP.lesson);
    if (quiz && quiz.ok === quiz.total) gainXP(XP.quizPerfect);
    if (ctx.onSave) ctx.onSave(null);
    ctx.onFinish({ score, stars, ok, total, quiz, xp, bestCombo, mode, wrong });
  }

  function askExit() {
    if (mode === 'task') { // il testo si salva mentre si scrive: niente da chiedere
      audio.stop();
      ctx.onExit();
      return;
    }
    const modal = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'exit-title' },
      h(
        'div',
        { class: 'modal-box' },
        h('p', { class: 'modal-title', id: 'exit-title' }, mode === 'quiz' || mode === 'retake' ? 'Vuoi uscire dal quiz?' : 'Vuoi uscire dalla lezione?'),
        h('p', {}, 'Il punto in cui sei resta salvato. Quando torni trovi «Riprendi» nella home.'),
        h(
          'div',
          { class: 'row' },
          h('button', { type: 'button', class: 'btn secondary', onclick: () => modal.remove() }, 'Resto'),
          h('button', { type: 'button', class: 'btn danger', 'data-action': 'exit-confirm', onclick: () => { audio.stop(); modal.remove(); ctx.onExit(); } }, 'Esco'),
        ),
      ),
    );
    document.body.append(modal);
  }

  /** Fin dove si può tornare indietro: nel quiz finale, non prima del suo inizio. */
  function minBack() {
    if (mode === 'full' && queue[pos].screen.phase === 'quiz') return Math.max(0, queue.findIndex((e) => e.idx === -1));
    return 0;
  }

  function render() {
    audio.stop();
    window.scrollTo(0, 0);
    const entry = queue[pos];
    const s = entry.screen;
    const reviewing = !!entry.done && typeof entry.done === 'object' && GRADED.has(s.type);
    const seg = mode === 'full' ? stageInfo(lesson, { pos, queue: queue.map((e) => [e.idx, 0, e.done]) }).seg : [pos / queue.length];

    const btn = h('button', { type: 'button', class: 'btn primary', id: 'main-btn' }, 'Avanti');
    const fb = h('div', { class: 'feedback', hidden: true, role: 'status', 'aria-live': 'polite' });
    const keys = h('div', { class: 'foot-keys' });
    const foot = h('footer', { class: 'lesson-foot' }, keys, fb, btn);
    const strict = strictOf(lesson, entry.idx, s);
    let state = 'info';
    let gate = null;
    let evaluator = null;
    let locker = null;
    let resultAt = 0;

    const api = {
      T,
      settings,
      /** Questa schermata è già stata fatta: si sta riguardando. */
      seen: !!entry.done,
      task: ctx.task,
      /** Il testo del compito: si salva, e resta anche per chi va avanti e poi torna indietro. */
      onTask(text) {
        ctx.task = text;
        if (ctx.onTask) ctx.onTask(text);
      },
      names: [ctx.profile && ctx.profile.name].filter(Boolean),
      /** Le battute di un dialogo: scritte qui, o prese dalla schermata di lettura indicata da linesOf. */
      lines: (x) => (x.lines || lesson.screens[x.linesOf].lines).filter((l) => l.es),
      /** Corregge una risposta scritta, con la severità di questo punto della lezione e la spiegazione di cosa non va. */
      grade(value, answers) {
        const r = gradeAnswer(value, answers, strict);
        const result = r.result === 'empty' ? 'wrong' : r.result;
        const near = r.hint || (result === 'wrong' ? nearMiss(s, T, value) : null) || null;
        return { result, match: r.match, given: String(value).trim(), near, title: result === 'wrong' && near ? 'Quasi!' : undefined };
      },
      /** Prima di «Avanti» il tasto fa un'altra cosa (mostra il modello, chiude il compito): fn, poi open(). */
      gate(label, fn) {
        state = 'gate';
        gate = fn;
        btn.textContent = label;
      },
      open() {
        state = 'info';
        keys.replaceChildren();
        btn.disabled = false;
        btn.textContent = pos === queue.length - 1 ? 'Finisci' : 'Avanti';
        frame.checkMore();
      },
      advance: () => advance(),
      ready(v) {
        if (state === 'check') btn.disabled = !v;
      },
      /** Un esercizio da scrivere: la tastiera spagnola sta in basso, sopra «Controlla»; Invio vale come il tasto. */
      writing(input) {
        [].concat(input).forEach((x) => x.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' || e.isComposing) return;
          // Senza preventDefault lo stesso Invio arriva anche al tasto «Avanti» e la correzione sparisce subito.
          e.preventDefault();
          api.submit();
        }));
        keys.replaceChildren(spanishKeys(input));
      },
      graded(evaluate, lock) {
        state = 'check';
        evaluator = evaluate;
        locker = lock;
        btn.textContent = 'Controlla';
        btn.disabled = true;
      },
      complete(res) {
        showResult(res);
      },
      submit() {
        if (state === 'check' && !btn.disabled) btn.click();
      },
      label(t) {
        btn.textContent = t;
      },
    };

    function showResult(res) {
      // Risposta controllata: via il cursore e via la tastiera dell'app, così la correzione si vede tutta.
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      keys.replaceChildren();
      if (locker) locker(res);
      const good = res.result !== 'wrong';
      const isFirst = entry.attempt === 0 && !first.has(entry.idx);
      if (isFirst) first.set(entry.idx, res.result);
      if (good) {
        if (entry.attempt === 0 && res.result === 'ok') combo++; // con l'accento sbagliato la serie non cresce e non si rompe
        bestCombo = Math.max(bestCombo, combo);
        if (entry.attempt < COPY) gainXP((entry.attempt === 0 ? XP.first : XP.retry) * (combo >= STREAK_X2 ? 2 : 1));
        if (res.result === 'ok') sfx.right();
      } else {
        combo = 0;
        sfx.wrong();
      }
      const inQuiz = s.phase === 'quiz';
      const again = !good && entry.attempt < COPY - 1;
      const copy = !good && entry.attempt === COPY - 1 && WRITTEN.has(s.type);
      if (again) {
        // Torna più avanti, ma nella stessa tappa: prima della sua fine, o prima del quiz. Nel quiz, dopo l'ultima domanda.
        const qi = queue.findIndex((e, i) => i > pos && (e.idx < 0 || (inQuiz && e.screen.phase !== 'quiz')));
        queue.splice(qi === -1 ? queue.length : qi, 0, { screen: s, idx: entry.idx, attempt: entry.attempt + 1, done: null });
      } else if (copy) {
        // Terzo sbaglio: si copia la frase giusta, subito, e si va avanti. Nessuno resta bloccato.
        queue.splice(pos + 1, 0, { screen: s, idx: entry.idx, attempt: COPY, done: null });
      }
      entry.done = {
        result: res.result,
        correct: res.correct ?? null,
        given: res.given || null,
        near: res.near || null,
        say: res.say || null,
        who: res.who || null,
      };
      fb.hidden = false;
      foot.classList.add(TONE[res.result].foot);
      const title = res.result === 'ok' ? (entry.attempt === 0 ? 'Giusto' : 'Giusto, adesso sì')
        : res.result === 'accent' ? SOFT_TITLE : res.title || 'Non ancora';
      // Con le risposte da toccare quella giusta è già verde sullo schermo; negli altri casi si scrive qui.
      const onScreen = ['choose', 'listen_choose'].includes(s.type) || (s.type !== 'dictation' && res.result === 'ok');
      fb.replaceChildren(
        h('div', { class: 'fb-head' }, h('p', { class: 'fb-title' }, title),
          res.result === 'ok' && combo >= STREAK_X2 && entry.attempt === 0 ? h('span', { class: 'gold' }, `${combo} di fila`) : null,
          res.say && audio.canSay(res.say) ? sayBtn(res.say, { who: res.who, cls: 'fb-say' }) : null),
        ...[
          !onScreen && res.correct ? h('p', { class: 'fb-line' }, esWithNote(res.correct)) : null,
          res.near ? h('p', { class: 'fb-near' }, rich(res.near)) : null,
          s.explain ? h('p', { class: 'fb-explain' }, rich(T(s.explain))) : null,
          res.result === 'accent' ? h('p', { class: 'fb-small' }, 'Per ora non conta come errore.') : null,
          again ? h('p', { class: 'fb-small' }, inQuiz && mode !== 'errors' ? 'La ritroverai alla fine del quiz.' : 'La ritroverai più avanti.') : null,
          copy ? h('p', { class: 'fb-small' }, 'Adesso la copi, e si va avanti.') : null,
          res.result === 'ok' && combo === STREAK_X2 && entry.attempt === 0 ? h('p', { class: 'fb-small' }, 'Da adesso punti doppi, finché non sbagli.') : null,
        ].filter(Boolean));
      double.hidden = combo < STREAK_X2;
      // La risposta giusta non resta mai nascosta sotto la correzione.
      const seen = root.querySelector('.opt.right, .answer-input.wrong, .answer-input, .order-line');
      if (seen) seen.scrollIntoView({ block: 'nearest' });
      frame.checkMore();
      state = 'next';
      resultAt = performance.now();
      btn.textContent = 'Avanti';
      btn.disabled = false;
      btn.focus({ preventScroll: true });
      save();
    }

    function advance() {
      if (!entry.done) entry.done = 1;
      pos++;
      if (pos >= queue.length) finish();
      else render();
    }

    btn.addEventListener('click', (e) => {
      audio.unlock();
      // Seconda difesa: un «clic» da tastiera (detail 0) arrivato subito dopo la correzione è lo stesso Invio di prima.
      if (state === 'next' && e.detail === 0 && performance.now() - resultAt < 500) return;
      if (state === 'check') {
        const res = evaluator && evaluator();
        if (res) showResult(res);
      } else if (state === 'gate') {
        gate();
      } else {
        advance();
      }
    });

    const double = h('span', { class: 'gold x2', hidden: combo < STREAK_X2, role: 'img', 'aria-label': 'Punti doppi' }, '×2');
    let body;
    if (s.type === 'stage_end') {
      body = stageEnd(s.k);
      btn.textContent = `Vai alla tappa ${s.k + 2}`;
      foot.classList.add('end');
      foot.append(h('div', { class: 'links' }, h('button', { type: 'button', class: 'link', 'data-action': 'pause', onclick: pause }, 'Basta per oggi')));
    } else if (reviewing) {
      body = reviewView(s, entry.done, T);
    } else if (entry.attempt >= COPY) {
      body = copyView(s, api);
    } else if (NEEDS_AUDIO.has(s.type) && !(s.es ? [T(s.es)] : api.lines(s).map((l) => T(l.es))).every(audio.canSay)) {
      if (!first.has(entry.idx)) first.set(entry.idx, 'skip');
      body = noAudioNotice();
    } else {
      const fn = RENDER[s.type];
      body = fn ? fn(s, api) : h('p', {}, 'Schermata non riconosciuta.');
      if (!GRADED.has(s.type) && !first.has(entry.idx)) first.set(entry.idx, 'skip');
    }
    if (pos === queue.length - 1 && state === 'info') btn.textContent = 'Finisci';
    if (s.type === 'quiz_intro' && !entry.done) btn.textContent = 'Comincia il quiz';

    const canBack = pos > minBack();
    const frame = studyFrame({
      cls: 'lesson phase-' + (s.phase || ''),
      data: { idx: String(entry.idx), type: s.type, phase: s.phase || '' },
      top: [
        exitBtn(askExit),
        canBack
          ? h('button', { type: 'button', class: 'icon-btn back-btn', 'aria-label': 'Schermata precedente', title: 'Schermata precedente', 'data-action': 'back', onclick: () => { pos--; render(); } }, icon('back'))
          : null,
        segBar(seg),
        double,
      ],
      body,
      foot,
    });
    setTop(true);
    root.replaceChildren(frame);
    frame.checkMore();
    if (typeof body.__afterMount === 'function') body.__afterMount();
    if (s.type === 'stage_end' && !entry.done) sfx.stage();
    save();
  }

  /** Fine di una tappa: un quarto di timbro in più e quello che adesso si sa fare. */
  function stageEnd(k) {
    const stages = stagesOf(lesson);
    const left = stages.length - k - 1;
    return screenOf('stage-end', [
      partStampEl(ctx.number, k + 1, { fresh: !queue[pos].done }),
      h('p', { class: 'kicker' }, `Tappa ${k + 1} di ${stages.length}\u00a0· ${stages[k].title}`),
      h('h1', {}, 'Ora sai fare questo'),
    ], [
      h('ul', { class: 'can' }, (stages[k].can || []).map((c) => h('li', {}, icon('check'), h('span', {}, rich(T(c)))))),
      h('p', { class: 'muted small' }, left === 1 ? 'Manca una tappa per completare il timbro.' : `Mancano ${left} tappe per completare il timbro.`),
    ]);
  }

  /** «Basta per oggi»: si riparte dalla tappa dopo. */
  function pause() {
    queue[pos].done = 1;
    do pos++; while (pos < queue.length - 1 && queue[pos].done);
    save();
    ctx.onPause();
  }

  render();
}

function noAudioNotice() {
  return screenOf('notice', [
    h('h1', {}, 'Esercizio di ascolto'),
    h('p', {}, 'Per questa frase non c\'è una registrazione e il telefono non ha la voce spagnola. Per ora la saltiamo.'),
  ]);
}

/** Il terzo sbaglio: la frase giusta davanti agli occhi, da copiare. Se non viene, si può andare avanti lo stesso. */
function copyView(s, api) {
  const { T } = api;
  const full = fullAnswer(s, T);
  const input = writeInput('answer-copy', [full]);
  const hint = h('p', { class: 'fb-near', role: 'status' });
  const skip = h('button', { type: 'button', class: 'link', hidden: true, 'data-action': 'skip-copy', onclick: () => api.advance() }, 'Vai avanti lo stesso');
  input.addEventListener('input', () => api.ready(input.value.trim().length > 0));
  api.graded(
    () => {
      const r = gradeAnswer(input.value, [full], { marks: true, accents: true });
      if (r.result === 'ok') return { result: 'ok', correct: full, say: full, who: 'me', given: input.value.trim() };
      hint.replaceChildren(rich(r.hint || 'Non è ancora uguale. Guarda la frase una parola alla volta.'));
      skip.hidden = false;
      return null;
    },
    () => {
      lock(input);
      input.classList.add('right');
      hint.replaceChildren();
      skip.hidden = true;
    },
  );
  api.writing(input);
  const sec = screenOf('copy write', [h('h1', {}, 'Copia la frase giusta'), h('div', { class: 'copy-line' }, esText(full, 'p', 'src-es'), audio.canSay(full) ? sayBtn(full, { who: 'me' }) : null), input, hint, skip]);
  sec.__afterMount = () => input.focus({ preventScroll: true });
  return sec;
}

/** Il titolo di un esercizio: a che punto del mini quiz si è, cosa fare e, se serve, una riga in più. */
const askHead = (s, T) => [s.tag ? h('p', { class: 'kicker' }, T(s.tag)) : null, h('h1', {}, T(s.prompt)), s.how ? h('p', { class: 'how' }, rich(T(s.how))) : null];

/** In che lingua sono le risposte da toccare. Se si chiede come si legge una parola, sono in italiano. */
const optLang = (s) => s.optLang || (s.type === 'choose' && s.es ? 'it' : 'es');

/** Le risposte da toccare, una per riga. Quella giusta diventa verde, quella sbagliata rossa. */
function optionButtons(s, api) {
  const { T } = api;
  const answer = T(s.answer);
  const lang = optLang(s);
  let picked = null;
  const buttons = shuffleNotSame(s.options.map(T)).map((o) => {
    const b = h('button', { type: 'button', class: 'opt ' + lang, lang, dataset: { value: o } }, h('span', { class: 'opt-text' }, o));
    b.addEventListener('click', () => {
      picked = o;
      buttons.forEach((x) => x.classList.toggle('sel', x === b));
      api.ready(true);
    });
    return b;
  });
  api.graded(
    () => ({ result: picked === answer ? 'ok' : 'wrong', correct: answer, given: picked, say: s.es ? T(s.es) : null, who: whoFor(s.es, s.voice) }),
    () => buttons.forEach((b) => {
      b.disabled = true;
      b.classList.remove('sel');
      const v = b.dataset.value;
      b.classList.add(v === answer ? 'right' : v === picked ? 'wrong' : 'dim');
      if (v === answer) b.append(icon('check'));
      else if (v === picked) b.append(icon('close'));
    }),
  );
  return h('div', { class: 'options' }, buttons);
}

// ---------- Schermate ----------

const RENDER = {
  read(s, api) {
    const { T, settings } = api;
    const isDialog = s.lines.some((l) => l.who);
    const rows = s.lines.map((line) => {
      if (line.dir) return h('p', { class: 'stage-dir' }, T(line.dir)); // un'indicazione di scena, senza audio
      const who = lineWho(line);
      const tr = h('div', { class: 'tr', hidden: !settings.showTr }, T(line.it), line.hint ? h('span', { class: 'hint' }, '\u00a0· ' + T(line.hint)) : null);
      const text = h('button', { type: 'button', class: 'es es-text', lang: 'es', 'aria-expanded': settings.showTr ? 'true' : 'false' }, T(line.es));
      text.addEventListener('click', () => {
        tr.hidden = !tr.hidden;
        text.setAttribute('aria-expanded', tr.hidden ? 'false' : 'true');
      });
      const mine = line.who === '{nome}';
      return h(
        'div',
        { class: 'line' + (line.who ? ' bubble' + (mine ? ' mine' : '') : '') },
        line.who ? h('div', { class: 'who' }, T(line.who)) : null,
        h('div', { class: 'line-main' }, text, audio.canSay(T(line.es)) ? sayBtn(T(line.es), { who }) : null),
        tr,
      );
    });
    const trs = () => rows.map((r) => r.querySelector('.tr')).filter(Boolean);
    const toggleAll = h('button', { type: 'button', class: 'link' }, icon('eye'), 'Traduzioni');
    toggleAll.addEventListener('click', () => {
      const anyHidden = trs().some((t) => t.hidden);
      trs().forEach((t) => (t.hidden = !anyHidden));
    });
    let playAll = null;
    const said = s.lines.map((line, i) => ({ line, row: rows[i] })).filter((x) => x.line.es);
    if (s.playAll && said.every((x) => audio.canSay(T(x.line.es)))) {
      playAll = h('button', { type: 'button', class: 'link', 'data-action': 'play-all' }, icon('speaker'), 'Ascolta tutto');
      playAll.addEventListener('click', async () => {
        audio.unlock();
        playAll.disabled = true;
        await playParts(said.map((x) => ({ text: T(x.line.es), who: lineWho(x.line) })), playAll, {
          onLine: (i) => {
            rows.forEach((r) => r.classList.toggle('now', r === said[i].row));
            said[i].row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          },
        });
        rows.forEach((r) => r.classList.remove('now'));
        playAll.disabled = false;
      });
    }
    return screenOf('read', [
      h('h1', {}, T(s.title)),
      s.intro ? h('p', { class: 'intro' }, rich(T(s.intro))) : null,
      h('div', { class: 'tools' }, playAll, toggleAll),
    ], [
      h('div', { class: 'lines' + (isDialog ? ' chat' : '') }, rows),
      s.note ? note('tip', rich(T(s.note))) : null,
    ], true);
  },

  /** L'alfabeto: una tessera per lettera. Si tocca e si sente il nome; «Ascolta tutto» le dice in fila. */
  alphabet(s, api) {
    const { T } = api;
    let stopAll = false;
    const tiles = s.letters.map((x) => {
      const cls = ['abc-tile', x.es === 'eñe' ? 'only-es' : '', x.hint ? 'watch' : ''].filter(Boolean).join(' ');
      const b = h(
        'button',
        { type: 'button', class: cls, 'aria-label': `${x.l}: ${x.es}${x.hint ? ', ' + T(x.hint) : ''}`, dataset: { letter: x.l } },
        h('span', { class: 'abc-l es', 'aria-hidden': 'true' }, x.l, h('span', { class: 'abc-low' }, x.l.toLocaleLowerCase('es'))),
        h('span', { class: 'abc-name', lang: 'es', 'aria-hidden': 'true' }, x.es),
        x.hint ? h('span', { class: 'abc-hint', 'aria-hidden': 'true' }, T(x.hint)) : null,
      );
      b.addEventListener('click', async () => {
        audio.unlock();
        stopAll = true;
        tiles.forEach((t) => t.classList.toggle('now', t === b));
        await audio.say(x.es, { who: whoFor(x.es) });
        b.classList.remove('now');
      });
      return b;
    });
    let playAll = null;
    if (s.letters.every((x) => audio.canSay(x.es))) {
      playAll = h('button', { type: 'button', class: 'link', 'data-action': 'play-all' }, icon('speaker'), 'Ascolta tutto');
      playAll.addEventListener('click', async () => {
        audio.unlock();
        stopAll = false;
        playAll.disabled = true;
        for (let i = 0; i < s.letters.length && !stopAll; i++) {
          tiles.forEach((t, j) => t.classList.toggle('now', j === i));
          tiles[i].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          const ok = await audio.say(s.letters[i].es, { who: whoFor(s.letters[i].es) });
          if (!ok) break;
          await new Promise((r) => setTimeout(r, 300));
        }
        tiles.forEach((t) => t.classList.remove('now'));
        playAll.disabled = false;
      });
    }
    return screenOf('alphabet', [
      h('h1', {}, T(s.title)),
      s.intro ? h('p', { class: 'intro' }, rich(T(s.intro))) : null,
      playAll ? h('div', { class: 'tools' }, playAll) : null,
    ], [
      h('div', { class: 'abc-grid' }, tiles),
      s.note ? note('tip', rich(T(s.note))) : null,
    ], true);
  },

  explain(s, api) {
    const { T } = api;
    const block = (b) => {
      if (b.kind === 'text') return h('p', { class: 'explain-text' }, rich(T(b.text)));
      if (b.kind === 'examples') {
        return h('div', { class: 'examples' }, b.items.map((ex) => h('div', { class: 'ex' },
          h('div', { class: 'ex-txt' },
            esText(turns(T(ex.es)), 'span', 'ex-es'),
            h('span', { class: 'ex-it' }, turns(T(ex.it)), ex.hint ? h('span', { class: 'hint' }, '\u00a0· ' + T(ex.hint)) : null)),
          audio.canSay(T(ex.es)) ? sayBtn(T(ex.es), { who: whoFor(ex.es, ex.voice) }) : null)));
      }
      if (b.kind === 'table') return verbTable(b, T);
      return note(b.kind, rich(T(b.text)));
    };
    // In alto l'idea: il titolo e la prima riga di spiegazione. Sotto gli esempi e il resto.
    const [head, rest] = s.blocks[0].kind === 'text' ? [s.blocks.slice(0, 1), s.blocks.slice(1)] : [[], s.blocks];
    return screenOf('explain', [h('h1', {}, T(s.title)), head.map(block)], rest.map(block), true);
  },

  window(s, api) {
    const { T } = api;
    return screenOf('window', [
      h('p', { class: 'kicker' }, 'Finestrina'),
      h('h1', {}, 'Come parlano davvero'),
      h('p', {}, 'Frasi che gli spagnoli usano tutti i giorni. Le ritrovi nel ripasso.'),
    ], s.phrases.map((p) => phraseCard(p, T)), true);
  },

  quiz_intro(s) {
    return screenOf('quiz-intro', [
      h('p', { class: 'kicker' }, 'Ultima parte della lezione'),
      h('h1', {}, 'Quiz finale'),
      h('p', { class: 'quiz-count' }, `${s.count} domande su tutta la lezione`),
      h('ul', { class: 'quiz-rules' },
        h('li', {}, s.written ? 'Si scrive tutto, e quasi tutte le frasi sono nuove.' : 'Ascolto, lettura e scrittura, tutto mescolato.'),
        h('li', {}, 'Conta la prima risposta. Le domande sbagliate tornano alla fine.'),
        h('li', {}, `Per il timbro servono ${passOf(s.count)} risposte giuste.`)),
    ]);
  },

  choose(s, api) {
    const { T } = api;
    const opts = optionButtons(s, api);
    // Niente audio prima della risposta: qui si allena la LETTURA. L'audio arriva nella correzione.
    return screenOf('choose', [askHead(s, T), s.es ? esText(T(s.es), 'p', 'big-es') : null], opts);
  },

  listen_choose(s, api) {
    const { T } = api;
    const opts = optionButtons(s, api);
    // Una frase sola, o un dialogo intero (linesOf) da capire senza leggerlo.
    const pad = listenPad(s.es ? [{ text: T(s.es), who: whoFor(s.es, s.voice) }] : api.lines(s).map((l) => ({ text: T(l.es), who: lineWho(l) })));
    const sec = screenOf('listen', [askHead(s, T), pad], opts);
    sec.__afterMount = () => pad.play();
    return sec;
  },

  match(s, api) {
    const { T } = api;
    const pairs = s.pairs.map(([a, b], i) => ({ a: T(a), b: T(b), raw: a, i }));
    const left = shuffleNotSame(pairs).map((p) => ({ text: p.a, raw: p.raw, i: p.i }));
    const right = shuffleNotSame(pairs).map((p) => ({ text: p.b, i: p.i }));
    let selL = null;
    let selR = null;
    let mistakes = 0;
    let done = 0;
    const mk = (item, side) => {
      const b = h('button', { type: 'button', class: 'tile match-tile' + (side === 'L' ? ' es' : ''), lang: side === 'L' ? 'es' : 'it', dataset: { side, i: String(item.i), value: item.text } }, item.text);
      b.addEventListener('click', () => {
        if (b.disabled) return;
        if (side === 'L') {
          selL = b;
          if (audio.canSay(item.text)) audio.say(item.text, { who: whoFor(item.raw) });
        } else selR = b;
        colL.querySelectorAll('.tile').forEach((x) => x.classList.toggle('sel', x === selL));
        colR.querySelectorAll('.tile').forEach((x) => x.classList.toggle('sel', x === selR));
        if (selL && selR) {
          if (selL.dataset.i === selR.dataset.i) {
            [selL, selR].forEach((x) => {
              x.classList.remove('sel');
              x.classList.add('done');
              x.disabled = true;
            });
            done++;
            if (done === pairs.length) {
              api.complete(
                mistakes === 0
                  ? { result: 'ok' }
                  : { result: 'wrong', title: mistakes === 1 ? 'Finito, con 1 errore' : `Finito, con ${mistakes} errori` },
              );
            }
          } else {
            mistakes++;
            const a = selL;
            const c = selR;
            [a, c].forEach((x) => x.classList.add('wrong'));
            setTimeout(() => [a, c].forEach((x) => x.classList.remove('wrong', 'sel')), 650);
          }
          selL = null;
          selR = null;
        }
      });
      return b;
    };
    const colL = h('div', { class: 'col' }, left.map((x) => mk(x, 'L')));
    const colR = h('div', { class: 'col' }, right.map((x) => mk(x, 'R')));
    api.graded(() => null, () => {});
    api.ready(false);
    api.label('Abbina tutte le coppie');
    return screenOf('match', [h('h1', {}, T(s.prompt)), h('p', {}, 'Tocca una parola a sinistra, poi quella giusta a destra.')], h('div', { class: 'match-grid' }, colL, colR));
  },

  fill(s, api) {
    const { T } = api;
    const text = T(s.text);
    const [before, after = ''] = text.split('___');
    // La parola con il buco resta intera: «Me [ll]amo» non va mai a capo tra il rettangolo e «amo».
    const pre = before.match(/\S*$/)[0];
    const post = after.match(/^\S*\s*/)[0];
    const words = (t) => (t.match(/\S+\s*/g) || []).map((w) => h('span', {}, w));
    const answers = s.answers.map(T);
    const input = textInput('', 'answer-fill');
    input.classList.add('inline');
    input.style.setProperty('--n', String(Math.max(2, ...answers.map((a) => a.length)) + 1));
    input.setAttribute('aria-label', 'Parte mancante');
    input.addEventListener('input', () => api.ready(input.value.trim().length > 0));
    api.graded(
      () => {
        const { match, ...r } = api.grade(input.value, answers);
        const full = before + match + after;
        return { ...r, correct: full, say: full, who: 'me' };
      },
      (res) => {
        lock(input);
        input.classList.add(TONE[res.result].field);
      },
    );
    api.writing(input);
    const sec = screenOf('fill write', [
      askHead(s, T),
      h('div', { class: 'ask' },
        s.it ? h('p', { class: 'meaning' }, h('span', { class: 'muted' }, 'Vuol dire: '), T(s.it)) : null,
        s.hint ? h('p', { class: 'hint' }, rich(T(s.hint))) : null),
      h('p', { class: 'fill-line es', lang: 'es' }, words(before.slice(0, before.length - pre.length)), h('span', { class: 'gap-word' }, pre, input, post), words(after.slice(post.length))),
    ]);
    sec.__afterMount = () => input.focus({ preventScroll: true });
    return sec;
  },

  order(s, api) {
    const { T } = api;
    const answer = T(s.answer);
    const words = answer.split(/\s+/).filter(Boolean);
    const extra = (s.extra || []).map(T);
    const tokens = [...words, ...extra].map((t, i) => ({ t, id: i }));
    const bankOrder = shuffleNotSame(tokens);
    const chosen = [];
    const line = h('div', { class: 'order-line', 'aria-label': 'La tua frase' });
    const bank = h('div', { class: 'order-bank' });
    const bankBtns = new Map();
    const redraw = () => {
      line.replaceChildren(
        ...chosen.map((tok) => {
          const b = h('button', { type: 'button', class: 'tile chosen es', lang: 'es', dataset: { value: tok.t } }, tok.t);
          b.addEventListener('click', () => {
            if (b.disabled) return;
            chosen.splice(chosen.indexOf(tok), 1);
            bankBtns.get(tok.id).classList.remove('used');
            bankBtns.get(tok.id).disabled = false;
            redraw();
          });
          return b;
        }),
      );
      api.ready(chosen.length > 0);
    };
    for (const tok of bankOrder) {
      const b = h('button', { type: 'button', class: 'tile es', lang: 'es', dataset: { value: tok.t } }, tok.t);
      b.addEventListener('click', () => {
        if (b.classList.contains('used')) return;
        chosen.push(tok);
        b.classList.add('used');
        b.disabled = true;
        redraw();
      });
      bankBtns.set(tok.id, b);
      bank.append(b);
    }
    api.graded(
      () => {
        const r = checkAnswer(chosen.map((x) => x.t).join(' '), [answer, ...(s.alt || []).map(T)]);
        return { result: r.result === 'empty' ? 'wrong' : r.result, correct: answer, given: chosen.map((x) => x.t).join(' '), say: answer, who: 'me' };
      },
      (res) => {
        line.querySelectorAll('button').forEach((b) => (b.disabled = true));
        bank.querySelectorAll('button').forEach((b) => (b.disabled = true));
        line.classList.add(res.result === 'wrong' ? 'wrong' : 'right');
      },
    );
    redraw();
    return screenOf('order', [askHead(s, T), h('p', { class: 'it-big' }, T(s.it)), line], bank);
  },

  /** Una frase da scrivere. Si parte dall'italiano (it), da una frase spagnola da correggere o cambiare (es), o da una situazione (how). */
  write(s, api) {
    const { T } = api;
    const answers = s.answers.map(T);
    const input = writeInput(`answer-${s.type}`, answers);
    input.addEventListener('input', () => api.ready(input.value.trim().length > 0));
    api.graded(
      () => {
        const { match, ...r } = api.grade(input.value, answers);
        return { ...r, correct: match, say: match, who: 'me' };
      },
      (res) => {
        lock(input);
        input.classList.add(TONE[res.result].field);
      },
    );
    api.writing(input);
    const sec = screenOf(s.type === 'write' ? 'write' : s.type + ' write',
      [askHead(s, T), s.it ? h('p', { class: 'it-big' }, T(s.it)) : null, s.es ? esText(T(s.es), 'p', 'src-es') : null, input]);
    sec.__afterMount = () => input.focus({ preventScroll: true });
    return sec;
  },

  /** Più spazi da riempire, in una frase (text) o in una tabella del verbo (rows). Il tasto porta da uno all'altro. */
  gaps(s, api) {
    const { T } = api;
    const answers = s.answers.map((list) => list.map(T));
    const longest = Math.max(3, ...answers.flat().map((a) => a.length)); // in tabella le caselle sono tutte uguali
    const inputs = answers.map((list, i) => {
      const x = textInput('', `answer-gap-${i}`);
      x.classList.add('inline');
      x.style.setProperty('--n', String((s.rows ? longest : Math.max(3, ...list.map((a) => a.length))) + 1));
      x.setAttribute('aria-label', `Spazio ${i + 1} di ${answers.length}`);
      return x;
    });
    let cur = inputs[0];
    const empty = () => inputs.find((x) => !x.value.trim());
    const update = () => {
      const next = empty();
      api.label(next && (next !== cur || inputs.some((x) => x !== cur && !x.value.trim())) ? 'Vai al prossimo spazio' : 'Controlla');
      api.ready(cur.value.trim().length > 0 || !next);
    };
    inputs.forEach((x) => {
      x.addEventListener('focus', () => { cur = x; update(); });
      x.addEventListener('input', update);
    });
    let each = [];
    api.graded(
      () => {
        const next = empty();
        if (next) {
          next.focus({ preventScroll: true });
          return null;
        }
        each = inputs.map((x, i) => api.grade(x.value, answers[i]));
        const bad = each.filter((r) => r.result === 'wrong');
        const soft = each.filter((r) => r.result === 'accent');
        const full = gapsFull(s, T);
        const near = [...bad, ...soft].map((r) => r.near).filter(Boolean);
        return {
          result: bad.length ? 'wrong' : soft.length ? 'accent' : 'ok',
          correct: full, say: full, who: 'me', given: inputs.map((x) => x.value.trim()).join(', '),
          near: [...new Set(near)].join(' ') || null, title: bad.length && near.length ? 'Quasi!' : undefined,
        };
      },
      () => inputs.forEach((x, i) => {
        x.disabled = true;
        x.classList.add(TONE[each[i].result].field);
      }),
    );
    api.writing(inputs);
    update();
    let ask;
    if (s.rows) {
      ask = h('div', { class: 'verb-table compact' }, s.rows.map((r) => h('div', { class: 'vt-row' },
        esText(T(r.p), 'span', 'vt-p'), r.gap === undefined ? esText(endingOf(T(r.es)), 'span', 'vt-es') : inputs[r.gap])));
    } else {
      const parts = T(s.text).split('___');
      const wordsOf = (t) => (t.match(/\S+\s*/g) || []).map((w) => h('span', {}, w));
      ask = h('p', { class: 'fill-line es', lang: 'es' }, parts.flatMap((t, i) => [...wordsOf(t), i < inputs.length ? h('span', { class: 'gap-word' }, inputs[i]) : null]));
    }
    const sec = screenOf('gaps write', [askHead(s, T), s.it ? h('p', { class: 'meaning' }, h('span', { class: 'muted' }, 'Vuol dire: '), T(s.it)) : null, ask]);
    sec.__afterMount = () => inputs[0].focus({ preventScroll: true });
    return sec;
  },

  dictation(s, api) {
    const { T } = api;
    const es = T(s.es);
    const who = whoFor(s.es, s.voice);
    const answers = (s.answers || [s.es]).map(T);
    const input = writeInput('answer-dictation', answers);
    input.addEventListener('input', () => api.ready(input.value.trim().length > 0));
    api.graded(
      () => {
        const { match, ...r } = api.grade(input.value, answers);
        // Con «answers» si scrive altro da quello che si sente (lettere dettate → la parola): la correzione dà la parola.
        const correct = s.answers ? `${answers[0]} (${es})` : es + (s.it ? ` (${T(s.it)})` : '');
        return { ...r, correct, say: es, who };
      },
      (res) => {
        lock(input);
        input.classList.add(TONE[res.result].field);
      },
    );
    const pad = listenPad([{ text: es, who }]);
    api.writing(input);
    const sec = screenOf('dictation write', [askHead(s, T), pad, input]);
    sec.__afterMount = () => {
      input.focus({ preventScroll: true });
      pad.play();
    };
    return sec;
  },

  speak(s, api) {
    const { T } = api;
    const es = T(s.es);
    const result = h('div', { class: 'speak-result', role: 'status' });
    // mic: false quando il riconoscimento vocale non servirebbe (un nome detto lettera per lettera lo capisce male)
    const mic = s.mic === false ? null : micBtn(result, (alts) => {
      // «Me llama» al posto di «Me llamo» si somiglia molto, ma è un altro verbo: conta ogni parola, tranne i nomi.
      const list = alts.map((a) => ({ a, miss: missingWords(a, es, api.names), sim: similarity(a, es) }));
      const best = list.sort((x, y) => x.miss.length - y.miss.length || y.sim - x.sim)[0];
      if (!best.miss.length) return { good: true, heard: best.a, say: '¡Perfecto!' };
      if (best.sim < 0.5) return { heard: best.a, say: 'Non ho capito bene. Ascolta il modello e riprova.' };
      return { half: true, heard: best.a, say: `Quasi. Non ho sentito: ${best.miss.map((w) => `**${w}**`).join(', ')}.` };
    });
    // Il modello lo dice una voce come la tua: uomo per lui, donna per lei.
    const can = audio.canSay(es);
    return screenOf('speak', [
      h('p', { class: 'kicker' }, s.title ? T(s.title) : 'Leggi ad alta voce'),
      esText(es, 'p', 'big-es'),
      h('p', { class: 'meaning' }, T(s.it)),
    ], [
      h('div', { class: 'listen-btns' }, can ? sayBtn(es, { label: 'Modello', who: 'me' }) : null, can ? sayBtn(es, { slow: true, label: 'Più piano', who: 'me' }) : null, mic),
      result,
      h('p', { class: 'muted small' }, mic ? 'Il microfono è un aiuto, non un esame: se non ti capisce, conta che tu abbia letto bene.' : can ? 'Prima leggi tu, ad alta voce. Poi ascolta il modello e ripeti.' : 'Leggi ad alta voce, con calma, due volte.'),
      s.note ? note('culture', rich(T(s.note))) : null,
    ]);
  },

  /** Una domanda a voce, senza leggerla: si risponde parlando. Il microfono controlla le parole che contano, se c'è. */
  reply(s, api) {
    const { T } = api;
    const ask = T(s.es);
    const who = whoFor(s.es, s.voice);
    const pad = listenPad([{ text: ask, who }]);
    const result = h('div', { class: 'speak-result', role: 'status' });
    const model = h('div', { class: 'reply-model', hidden: !api.seen },
      h('p', { class: 'ex-it' }, 'Ti ha detto: ', esText(ask), s.it ? ` (${T(s.it)})` : ''),
      h('p', { class: 'lbl' }, s.answers.length > 1 ? 'Puoi rispondere così' : 'Una risposta giusta'),
      h('div', { class: 'examples' }, s.answers.map((a) => h('div', { class: 'ex' },
        h('div', { class: 'ex-txt' }, esText(T(a), 'span', 'ex-es')), audio.canSay(T(a)) ? sayBtn(T(a), { who: 'me' }) : null))));
    const reveal = () => {
      model.hidden = false;
      help.hidden = true;
      api.open();
      model.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    const help = h('p', { class: 'muted small', hidden: api.seen });
    const mic = micBtn(result, (alts) => {
      const list = alts.map((a) => ({ a, miss: missingParts(a, s.must || []) })).sort((x, y) => x.miss.length - y.miss.length);
      reveal();
      if (!list[0].miss.length) return { good: true, heard: list[0].a, say: '¡Muy bien!' };
      return { half: true, heard: list[0].a, say: `Non ho sentito: ${list[0].miss.map((m) => `**${m.split('|')[0]}**`).join(', ')}. Guarda il modello e riprova.` };
    }, () => model.scrollIntoView({ block: 'nearest' }));
    help.textContent = mic ? 'Rispondi ad alta voce. Se il microfono non ti capisce, tocca «Ho risposto» e confrontati con il modello.' : 'Rispondi ad alta voce, poi tocca «Ho risposto» e confrontati con il modello.';
    if (!api.seen) api.gate('Ho risposto', reveal);
    const sec = screenOf('reply', [askHead(s, T), pad], [
      mic ? h('div', { class: 'listen-btns' }, mic) : null,
      result,
      help,
      model,
    ], true);
    sec.__afterMount = () => { if (!api.seen) pad.play(); };
    return sec;
  },

  /** Il compito: qualche frase tutta sua. L'app non sa correggerla: controlla solo che ci siano le cose chieste. */
  task(s, api) {
    const { T } = api;
    const input = areaInput('answer-task', 3, 'task-input');
    input.value = api.task || '';
    const after = h('div', { class: 'task-after' });
    const label = () => api.gate(input.value.trim() ? 'Ho finito' : 'Lo faccio dopo', close);
    const close = () => {
      const text = input.value.trim();
      api.onTask(text);
      if (!text) return api.advance();
      lock(input);
      const model = T(s.model);
      after.replaceChildren(
        h('p', { class: 'lbl' }, 'Ci hai messo tutto?'),
        h('ul', { class: 'task-checks' }, (s.checks || []).map((c) => {
          const ok = !missingParts(text, [c.must]).length;
          return h('li', { class: ok ? 'ok' : 'no' }, icon(ok ? 'check' : 'close'), h('span', {}, rich(T(c.label)), h('span', { class: 'sr' }, ok ? ': c\'è' : ': manca')));
        })),
        h('p', { class: 'muted small' }, 'Qui l\'app guarda solo se le parole ci sono: gli errori deve correggerli una persona. Copia il testo e fallo correggere.'),
        copyBtn(() => text),
        h('p', { class: 'lbl' }, 'Un esempio'),
        h('div', { class: 'ex' }, h('div', { class: 'ex-txt' }, esText(model, 'span', 'ex-es')), audio.canSay(model) ? sayBtn(model, { who: 'me' }) : null));
      api.open();
      after.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    let timer = null;
    input.addEventListener('input', () => {
      label();
      clearTimeout(timer);
      timer = setTimeout(() => api.onTask(input.value.trim()), 400); // la bozza resta anche se l'app si chiude
    });
    api.writing(input);
    label();
    const sec = screenOf('task write', [askHead(s, T), input], after);
    sec.__afterMount = () => {
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    };
    return sec;
  },
};

RENDER.translate = RENDER.write;

/** Il tasto del microfono. judge(frasi capite) → { good | half, heard, say }. null se il telefono non riconosce la voce. */
function micBtn(result, judge, after = () => {}) {
  if (!speech.hasASR()) return null;
  const mic = h('button', { type: 'button', class: 'btn secondary mic' }, icon('mic'), 'Parla');
  mic.addEventListener('click', async () => {
    audio.stop();
    mic.disabled = true;
    mic.lastChild.textContent = 'Ti ascolto…';
    result.replaceChildren();
    const r = await speech.listenOnce('es-ES');
    mic.disabled = false;
    mic.lastChild.textContent = 'Riprova';
    if (!r.ok) {
      const off = { 'not-allowed': 'non è autorizzato', 'service-not-allowed': 'non è autorizzato', unsupported: 'non funziona', start: 'non funziona' }[r.error];
      result.replaceChildren(h('p', { class: 'muted' }, off ? `Il microfono ${off} qui. Parla ad alta voce e confrontati con il modello.` : 'Non ho sentito niente. Premi di nuovo e parla vicino al telefono.'));
      return;
    }
    const v = judge(r.alts);
    result.replaceChildren(h('p', { class: v.good ? 'good-text' : v.half ? 'mid-text' : 'bad-text' }, rich(v.say)), h('p', { class: 'muted' }, 'Ho sentito: «', v.heard, '»'));
    after();
  });
  return mic;
}

/** «Copia il mio testo»: lo mette negli appunti e lo dice sul tasto. */
function copyBtn(getText, label = 'Copia il mio testo') {
  const b = h('button', { type: 'button', class: 'btn secondary', 'data-action': 'copy-task' }, label);
  b.addEventListener('click', async () => {
    b.textContent = (await copyText(getText())) ? 'Copiato: incollalo dove vuoi' : 'Non riesco a copiare: tieni premuto sul testo';
  });
  return b;
}

/** «est[oy]»: la desinenza tra parentesi quadre è la parte che cambia, colorata e sottolineata. */
function endingOf(text) {
  const m = /^(.*)\[(.+)\](.*)$/.exec(text);
  return m ? [m[1], h('b', { class: 'ending' }, m[2]), m[3]] : text;
}

/** La tabella di un verbo: persona a sinistra, forma grande con la desinenza in evidenza, italiano sotto, ascolto a destra. */
function verbTable(b, T) {
  return h('div', { class: 'verb-table' }, b.rows.map((r) => {
    const say = T(`${r.p} ${r.es}`).replace(/[[\]]/g, '');
    return h('div', { class: 'vt-row' }, esText(T(r.p), 'span', 'vt-p'),
      h('div', { class: 'vt-f' }, esText(endingOf(T(r.es)), 'span', 'vt-es'), h('span', { class: 'ex-it' }, T(r.it))),
      audio.canSay(say) ? sayBtn(say) : null);
  }));
}

/** Un'osservazione a margine: un filo a sinistra e il testo. Rosso solo per le trappole. */
function note(kind, content) {
  const label = { trap: 'Attenzione, italiani', tip: 'Da sapere', culture: 'Vita in Spagna' }[kind] || '';
  return h('div', { class: 'note ' + kind }, h('b', { class: 'note-label' }, label), h('p', {}, content));
}

/** Scheda di una frase colloquiale (lezioni e home). */
export function phraseCard(p, T, extra = null) {
  const es = T(p.es);
  const ex = p.esempio ? T(p.esempio.es) : '';
  return h('article', { class: 'phrase' },
    h('div', { class: 'phrase-es' }, esText(plain(es)), audio.canSay(es) ? sayBtn(plain(es), { who: whoFor(p.es) }) : null),
    h('p', { class: 'phrase-it' }, T(p.it)),
    p.nota ? h('p', { class: 'hint' }, T(p.nota)) : null,
    h('p', {}, T(p.uso)),
    h('p', { class: 'muted small' }, `Tono: ${T(p.registro)}`),
    p.esempio
      ? h('div', { class: 'ex' },
          h('div', { class: 'ex-txt' }, esText(turns(ex), 'span', 'ex-es'), h('span', { class: 'ex-it' }, turns(T(p.esempio.it)))),
          audio.canSay(ex) ? sayBtn(ex, { who: whoFor(p.esempio.es) }) : null)
      : null,
    extra);
}

export { shuffle };
