// Il lettore delle lezioni: una schermata alla volta, divise in 4 tappe da circa 5 minuti.
// In ogni tappa: una regola, subito gli esercizi su quella regola, poi un quarto di timbro. La quarta finisce con il quiz.

import { h, rich, plain, tpl, shuffle, shuffleNotSame, setTop } from './util.js';
import { checkAnswer, similarity } from './check.js';
import * as speech from './speech.js';
import * as audio from './audio.js';
import * as sfx from './sfx.js';
import { icon } from './icons.js';
import { partStampEl } from './stamp.js';

const GRADED = new Set(['choose', 'listen_choose', 'match', 'fill', 'order', 'translate', 'dictation']);
const NEEDS_AUDIO = new Set(['listen_choose', 'dictation']);
export const XP = { first: 10, retry: 5, lesson: 20, quizPerfect: 20, review: 5 };
// Da 5 risposte giuste di fila i punti valgono doppio, finché non si sbaglia.
const STREAK_X2 = 5;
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

/** Il grande tasto rotondo degli esercizi di ascolto, con «Piano» accanto. */
function listenPad(text, who) {
  const main = h(
    'button',
    { type: 'button', class: 'listen-main', 'aria-label': 'Ascolta di nuovo', 'data-action': 'listen' },
    icon('speaker'),
  );
  const slow = sayBtn(text, { slow: true, label: 'Più piano', who, cls: 'listen-slow' });
  const play = async () => {
    main.classList.add('playing');
    await audio.say(text, { who });
    main.classList.remove('playing');
  };
  main.addEventListener('click', () => {
    audio.unlock();
    play();
  });
  const pad = h('div', { class: 'listen-pad' }, main, slow);
  pad.play = play;
  return pad;
}

/**
 * La tastiera spagnola completa sotto un campo di testo. La tastiera del telefono resta chiusa (inputmode="none"):
 * niente da cercare, niente che copre «Controlla». Sul computer si può scrivere anche con la tastiera vera.
 * ⇧ fa la maiuscola della lettera dopo, come sul telefono. ⌫ tenuto premuto cancella di fila.
 */
export function spanishKeys(input) {
  input.setAttribute('inputmode', 'none');
  let upper = false;
  const letters = [];
  const cap = (k) => (k === 'll' ? 'Ll' : k.toLocaleUpperCase('es'));
  const caret = () => [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length];
  const write = (value, pos) => {
    input.value = value;
    input.focus({ preventScroll: true });
    try {
      input.setSelectionRange(pos, pos);
    } catch {
      /* alcuni campi non lo permettono */
    }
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
    const stop = () => clearTimeout(timer);
    // pointerdown con preventDefault: il campo resta attivo e il cursore resta dov'è
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (k !== 'back') return;
      erase();
      stop();
      timer = setTimeout(function again() {
        erase();
        timer = setTimeout(again, 70);
      }, 450);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, stop));
    // ⌫ cancella già al pointerdown; il click conta solo se arriva dalla tastiera del computer (detail 0)
    b.addEventListener('click', (e) => {
      if (k === 'back' && e.detail !== 0) return;
      press(k);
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

/** Il campo da scrivere: la grandezza delle lettere segue la lunghezza della risposta, così si vede sempre tutta. */
export function writeInput(id, answers) {
  const input = textInput('', id);
  input.style.setProperty('--n', String(Math.max(7, ...answers.map((a) => a.length + 1))));
  return input;
}

/** Risposta quasi giusta e prevedibile (y al posto di ll, n al posto di ñ…): la spiegazione mirata. */
function nearMiss(s, T, value) {
  for (const n of s.near || []) {
    const r = checkAnswer(value, n.answers.map(T));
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

/** Un esercizio già fatto, rivisto con «Indietro»: la domanda, la risposta data e quella giusta. Non si rifà. */
function reviewView(s, d, T) {
  const good = d.result !== 'wrong';
  let q = null;
  if (s.type === 'fill') q = esText(T(s.text).replace('___', '…'), 'p', 'fill-line');
  else if (s.type === 'translate' || s.type === 'order') q = h('p', { class: 'it-big' }, T(s.it));
  else if (s.type === 'choose' && s.es) q = esText(T(s.es), 'p', 'big-es');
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
    h('div', { class: 'review-box ' + (good ? 'good' : 'bad') },
      h('p', { class: 'fb-title' }, icon(good ? 'check' : 'close'), good ? 'Hai risposto giusto' : 'Qui avevi sbagliato'),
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
 * ctx = { profile, settings, mode: 'full' | 'quiz' | 'errors', only: [idx] (per 'errors'), resume: stato salvato,
 *         number: numero della lezione, onExit(), onPause() («Basta per oggi»), onFinish(res), onSave(stato | null),
 *         onXP(punti) }
 * res = { score, stars, ok, total, quiz: { ok, total } | null, xp, bestCombo, mode, wrong: [idx] }
 *
 * Ogni voce della coda ricorda se è stata fatta (done): 1 per le schermate senza voto, la risposta per gli esercizi.
 * Lo stato si salva dopo ogni passo con onSave: così si torna indietro e si riprende dopo aver chiuso l'app.
 */
export function playLesson(root, lesson, ctx) {
  const settings = ctx.settings;
  const T = (s) => tpl(s, ctx.profile);
  const mode = ['quiz', 'errors'].includes(ctx.mode) ? ctx.mode : 'full';
  const sig = lessonSig(lesson);
  const nQuiz = lesson.screens.filter((s) => s.phase === 'quiz').length;
  const QUIZ_INTRO = { type: 'quiz_intro', phase: 'quiz', count: nQuiz };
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
    const quiz = mode !== 'errors' && quizRows.length ? { ok: quizRows.filter(([, v]) => isOk(v)).length, total: quizRows.length } : null;
    const score = total ? Math.round((ok / total) * 100) : 100;
    const stars = score >= 90 ? 3 : score >= 70 ? 2 : 1;
    const wrong = graded.filter(([, v]) => v === 'wrong').map(([i]) => i);
    if (mode === 'full') gainXP(XP.lesson);
    if (quiz && quiz.ok === quiz.total) gainXP(XP.quizPerfect);
    if (ctx.onSave) ctx.onSave(null);
    ctx.onFinish({ score, stars, ok, total, quiz, xp, bestCombo, mode, wrong });
  }

  function askExit() {
    const modal = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'exit-title' },
      h(
        'div',
        { class: 'modal-box' },
        h('p', { class: 'modal-title', id: 'exit-title' }, mode === 'quiz' ? 'Vuoi uscire dal quiz?' : 'Vuoi uscire dalla lezione?'),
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
    let state = 'info';
    let evaluator = null;
    let locker = null;
    let resultAt = 0;

    const api = {
      T,
      settings,
      ready(v) {
        if (state === 'check') btn.disabled = !v;
      },
      /** Un esercizio da scrivere: la tastiera spagnola sta in basso, sopra «Controlla»; Invio vale come il tasto. */
      writing(input) {
        input.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' || e.isComposing) return;
          // Senza preventDefault lo stesso Invio arriva anche al tasto «Avanti» e la correzione sparisce subito.
          e.preventDefault();
          api.submit();
        });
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
        combo = entry.attempt === 0 ? combo + 1 : combo;
        bestCombo = Math.max(bestCombo, combo);
        gainXP((entry.attempt === 0 ? XP.first : XP.retry) * (combo >= STREAK_X2 ? 2 : 1));
        sfx.right();
      } else {
        combo = 0;
        sfx.wrong();
      }
      const again = !good && entry.attempt < 2 && (mode === 'errors' || s.phase !== 'quiz');
      if (again) {
        // Torna più avanti, ma nella stessa tappa: prima della sua fine, o prima del quiz.
        const qi = queue.findIndex((e, i) => i > pos && e.idx < 0);
        queue.splice(qi === -1 ? queue.length : qi, 0, { screen: s, idx: entry.idx, attempt: entry.attempt + 1, done: null });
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
      foot.classList.add(good ? 'is-good' : 'is-bad');
      const title = res.result === 'ok' ? (entry.attempt === 0 ? 'Giusto' : 'Giusto, adesso sì')
        : res.result === 'accent' ? 'Giusto, ma attento agli accenti' : res.title || 'Non ancora';
      // Con le risposte da toccare quella giusta è già verde sullo schermo; negli altri casi si scrive qui.
      const onScreen = ['choose', 'listen_choose'].includes(s.type) || (s.type !== 'dictation' && res.result === 'ok');
      fb.replaceChildren(
        h('div', { class: 'fb-head' }, h('p', { class: 'fb-title' }, title),
          good && combo >= STREAK_X2 && entry.attempt === 0 ? h('span', { class: 'gold' }, `${combo} di fila`) : null,
          res.say && audio.canSay(res.say) ? sayBtn(res.say, { who: res.who, cls: 'fb-say' }) : null),
        ...[
          !onScreen && res.correct ? h('p', { class: 'fb-line' }, esWithNote(res.correct)) : null,
          res.near ? h('p', { class: 'fb-near' }, rich(res.near)) : null,
          s.explain ? h('p', { class: 'fb-explain' }, rich(T(s.explain))) : null,
          again ? h('p', { class: 'fb-small' }, 'La ritroverai più avanti.') : null,
          good && combo === STREAK_X2 && entry.attempt === 0 ? h('p', { class: 'fb-small' }, 'Da adesso punti doppi, finché non sbagli.') : null,
        ].filter(Boolean));
      double.hidden = combo < STREAK_X2;
      // La risposta giusta non resta mai nascosta sotto la correzione.
      const seen = root.querySelector('.opt.right, .answer-input, .order-line');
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
    } else if (NEEDS_AUDIO.has(s.type) && !audio.canSay(T(s.es))) {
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
      const who = line.voice || (line.who === '{nome}' ? 'me' : line.who ? 'd' : whoFor(line.es));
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
    const trs = () => rows.map((r) => r.querySelector('.tr'));
    const toggleAll = h('button', { type: 'button', class: 'link' }, icon('eye'), 'Traduzioni');
    toggleAll.addEventListener('click', () => {
      const anyHidden = trs().some((t) => t.hidden);
      trs().forEach((t) => (t.hidden = !anyHidden));
    });
    let playAll = null;
    if (s.playAll && s.lines.every((l) => audio.canSay(T(l.es)))) {
      playAll = h('button', { type: 'button', class: 'link', 'data-action': 'play-all' }, icon('speaker'), 'Ascolta tutto');
      playAll.addEventListener('click', async () => {
        audio.unlock();
        playAll.disabled = true;
        for (let i = 0; i < s.lines.length; i++) {
          const line = s.lines[i];
          const who = line.voice || (line.who === '{nome}' ? 'me' : line.who ? 'd' : whoFor(line.es));
          rows.forEach((r, j) => r.classList.toggle('now', j === i));
          const ok = await audio.say(T(line.es), { who });
          if (!ok) break;
          await new Promise((r) => setTimeout(r, 380));
        }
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
        h('li', {}, 'Ascolto, lettura e scrittura, tutto mescolato.'),
        h('li', {}, 'Qui gli errori non si ripetono: alla fine vedi il punteggio.'),
        h('li', {}, 'Puoi rifare solo il quiz quando vuoi, dalla pagina della lezione.')),
    ]);
  },

  choose(s, api) {
    const { T } = api;
    const opts = optionButtons(s, api);
    // Niente audio prima della risposta: qui si allena la LETTURA. L'audio arriva nella correzione.
    return screenOf('choose', [h('h1', {}, T(s.prompt)), s.es ? esText(T(s.es), 'p', 'big-es') : null], opts);
  },

  listen_choose(s, api) {
    const { T } = api;
    const opts = optionButtons(s, api);
    const pad = listenPad(T(s.es), whoFor(s.es, s.voice));
    const sec = screenOf('listen', [h('h1', {}, T(s.prompt)), pad], opts);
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
        const r = checkAnswer(input.value, answers);
        const full = before + r.match + after;
        const result = r.result === 'empty' ? 'wrong' : r.result;
        const near = result === 'wrong' ? nearMiss(s, T, input.value) : null;
        return { result, correct: full, say: full, who: 'me', given: input.value.trim(), near, title: near ? 'Quasi!' : undefined };
      },
      (res) => {
        input.disabled = true;
        input.classList.add(res.result === 'wrong' ? 'wrong' : 'right');
      },
    );
    api.writing(input);
    const sec = screenOf('fill write', [
      h('h1', {}, T(s.prompt)),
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
    return screenOf('order', [h('h1', {}, T(s.prompt)), h('p', { class: 'it-big' }, T(s.it)), line], bank);
  },

  translate(s, api) {
    const { T } = api;
    const answers = s.answers.map(T);
    const input = writeInput('answer-translate', answers);
    input.addEventListener('input', () => api.ready(input.value.trim().length > 0));
    api.graded(
      () => {
        const r = checkAnswer(input.value, answers);
        const shown = r.result === 'wrong' || r.result === 'empty' ? answers[0] : r.match;
        const result = r.result === 'empty' ? 'wrong' : r.result;
        const near = result === 'wrong' ? nearMiss(s, T, input.value) : null;
        return { result, correct: shown, say: shown, who: 'me', given: input.value.trim(), near, title: near ? 'Quasi!' : undefined };
      },
      (res) => {
        input.disabled = true;
        input.classList.add(res.result === 'wrong' ? 'wrong' : 'right');
      },
    );
    api.writing(input);
    const sec = screenOf('translate write', [h('h1', {}, T(s.prompt)), h('p', { class: 'it-big' }, T(s.it)), input]);
    sec.__afterMount = () => input.focus({ preventScroll: true });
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
        const r = checkAnswer(input.value, answers);
        const result = r.result === 'empty' ? 'wrong' : r.result;
        const near = result === 'wrong' ? nearMiss(s, T, input.value) : null;
        // Con «answers» si scrive altro da quello che si sente (lettere dettate → la parola): la correzione dà la parola.
        const correct = s.answers ? `${answers[0]} (${es})` : es + (s.it ? ` (${T(s.it)})` : '');
        return { result, correct, say: es, who, given: input.value.trim(), near, title: near ? 'Quasi!' : undefined };
      },
      (res) => {
        input.disabled = true;
        input.classList.add(res.result === 'wrong' ? 'wrong' : 'right');
      },
    );
    const pad = listenPad(es, who);
    api.writing(input);
    const sec = screenOf('dictation write', [h('h1', {}, T(s.prompt)), pad, input]);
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
    let mic = null;
    // mic: false quando il riconoscimento vocale non servirebbe (un nome detto lettera per lettera lo capisce male)
    if (speech.hasASR() && s.mic !== false) {
      mic = h('button', { type: 'button', class: 'btn secondary mic' }, icon('mic'), 'Parla');
      mic.addEventListener('click', async () => {
        audio.stop();
        mic.disabled = true;
        mic.lastChild.textContent = 'Ti ascolto…';
        result.replaceChildren();
        const r = await speech.listenOnce('es-ES');
        mic.disabled = false;
        mic.lastChild.textContent = 'Riprova';
        if (!r.ok) {
          const msg =
            r.error === 'not-allowed' || r.error === 'service-not-allowed'
              ? 'Il microfono non è autorizzato qui. Leggi ad alta voce e confrontati con il modello.'
              : r.error === 'unsupported' || r.error === 'start'
                ? 'Il microfono non funziona qui. Leggi ad alta voce e confrontati con il modello.'
                : 'Non ho sentito niente. Premi di nuovo e parla vicino al telefono.';
          result.replaceChildren(h('p', { class: 'muted' }, msg));
          return;
        }
        const best = r.alts.reduce((acc, a) => (similarity(a, es) > similarity(acc, es) ? a : acc), r.alts[0]);
        const sc = similarity(best, es);
        const verdict = sc >= 0.85 ? '¡Perfecto!' : sc >= 0.6 ? 'Quasi! Ascolta il modello e riprova.' : 'Non ho capito bene. Ascolta il modello e riprova.';
        result.replaceChildren(h('p', { class: sc >= 0.85 ? 'good-text' : sc >= 0.6 ? 'mid-text' : 'bad-text' }, verdict), h('p', { class: 'muted' }, 'Ho sentito: «', best, '»'));
      });
    }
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
};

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
