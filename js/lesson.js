// Il lettore delle lezioni: una schermata alla volta, nell'ordine
// LEGGI → CAPISCI → ASCOLTA → SCRIVI → PARLA → QUIZ FINALE → FINESTRINA.

import { h, rich, plain, tpl, shuffle, shuffleNotSame } from './util.js';
import { checkAnswer, similarity } from './check.js';
import * as speech from './speech.js';
import * as audio from './audio.js';
import * as sfx from './sfx.js';
import { icon } from './icons.js';

export const PHASES = {
  leggi: 'Leggi',
  capisci: 'Capisci',
  ascolta: 'Ascolta',
  scrivi: 'Scrivi',
  parla: 'Parla',
  quiz: 'Quiz finale',
  finestrina: 'Finestrina',
};

const GRADED = new Set(['choose', 'listen_choose', 'match', 'fill', 'order', 'translate', 'dictation']);
const NEEDS_AUDIO = new Set(['listen_choose', 'dictation']);
export const XP = { first: 10, retry: 5, lesson: 20, quizPerfect: 20, review: 5 };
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
  const slow = sayBtn(text, { slow: true, label: 'Piano', who, cls: 'listen-slow' });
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

function textInput(placeholder, id) {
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

/**
 * La zona della risposta scritta: campo, tastiera spagnola dell'app e «Controlla», tutti vicini e tutti sullo schermo.
 */
function answerZone(api, input, ...lead) {
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    // Senza preventDefault lo stesso Invio arriva anche al tasto «Continua» e la correzione sparisce subito.
    e.preventDefault();
    api.submit();
  });
  // Il consiglio sull'Invio serve solo al computer: sul telefono si scrive con la tastiera dell'app (vedi app.css).
  const zone = h('div', { class: 'answer-zone' }, ...lead, spanishKeys(input), api.checkButton(),
    h('p', { class: 'enter-tip' }, 'Oppure premi Invio sulla tastiera del computer.'));
  input.addEventListener('focus', () => setTimeout(() => {
    try {
      zone.scrollIntoView({ block: 'nearest' });
    } catch {
      /* browser vecchi */
    }
  }, 350));
  return zone;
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
  const s = JSON.stringify(lesson.screens);
  let x = 5381;
  for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${lesson.screens.length}-${x.toString(36)}`;
}

/** Un esercizio già fatto, rivisto con «Indietro»: la domanda, la risposta data e quella giusta. Non si rifà. */
function reviewView(s, d, T) {
  const good = d.result !== 'wrong';
  let q = null;
  if (s.type === 'fill') q = h('p', { class: 'fill-line' }, T(s.text).replace('___', '…'));
  else if (s.type === 'translate' || s.type === 'order') q = h('p', { class: 'it-big' }, T(s.it));
  else if (s.type === 'choose' && s.es) q = h('div', { class: 'big-es' }, h('span', {}, T(s.es)));
  else if (s.type === 'match') q = h('ul', { class: 'review-pairs' }, s.pairs.map(([a, b]) => h('li', {}, h('strong', {}, T(a)), ' = ', T(b))));
  const answerLine = good
    ? (d.given || d.correct ? h('p', { class: 'fb-line' }, 'La tua risposta: ', h('span', { class: 'fb-correct' }, d.given || d.correct)) : null)
    : [
        d.given ? h('p', { class: 'fb-line' }, { choose: 'Avevi scelto: ', listen_choose: 'Avevi scelto: ', order: 'La tua frase: ' }[s.type] || 'Avevi scritto: ', h('strong', {}, d.given)) : null,
        d.correct ? h('p', { class: 'fb-line' }, 'Giusto: ', h('span', { class: 'fb-correct' }, d.correct)) : null,
      ];
  return h(
    'section',
    { class: 'screen review-done' },
    h('p', { class: 'eyebrow' }, 'Già fatto'),
    h('h2', {}, T(s.prompt || 'Esercizio')),
    q,
    h(
      'div',
      { class: 'review-box ' + (good ? 'good' : 'bad') },
      h('div', { class: 'fb-head' }, icon(good ? 'check' : 'close', 'fb-icon'), h('p', { class: 'fb-title' }, good ? 'Hai risposto giusto' : 'Qui avevi sbagliato')),
      answerLine,
      d.near ? h('p', { class: 'fb-near' }, rich(d.near)) : null,
      s.explain ? h('p', { class: 'fb-explain' }, rich(T(s.explain))) : null,
      d.say && audio.canSay(d.say) ? h('div', { class: 'fb-audio' }, sayBtn(d.say, { label: 'Ascolta', who: d.who })) : null,
    ),
    h('p', { class: 'muted small' }, 'Con Continua torni avanti, verso dove eri.'),
  );
}

/**
 * Avvia una lezione dentro root.
 * ctx = { profile, settings, mode: 'full' | 'quiz' | 'errors', only: [idx] (per 'errors'), resume: stato salvato,
 *         onExit(), onFinish(res), onSave(stato | null), onXP(punti) }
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
  const screenAt = (idx) => (idx === -1 ? QUIZ_INTRO : lesson.screens[idx]);

  let queue = [];
  let first = new Map(); // idx → 'ok' | 'accent' | 'wrong' | 'skip'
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
      .filter(([idx]) => idx === -1 || lesson.screens[idx])
      .map(([idx, attempt, done]) => ({ screen: screenAt(idx), idx, attempt: attempt | 0, done: done || null }));
    first = new Map(saved.first || []);
    pos = Math.min(Math.max(0, saved.pos | 0), queue.length - 1);
    xp = saved.xp | 0;
    combo = saved.combo | 0;
    bestCombo = saved.bestCombo | 0;
  } else {
    const only = new Set(ctx.only || []);
    lesson.screens.forEach((screen, idx) => {
      if (mode === 'quiz' && screen.phase !== 'quiz') return;
      if (mode === 'errors' && !only.has(idx)) return;
      if (mode !== 'errors' && screen.phase === 'quiz' && !queue.some((e) => e.idx === -1)) {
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
    const graded = [...first.entries()].filter(([i, v]) => i !== -1 && v !== 'skip');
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
    const phase = PHASES[s.phase] || '';
    const pct = Math.round((pos / queue.length) * 100);

    const btn = h('button', { type: 'button', class: 'btn primary big', id: 'main-btn' }, 'Continua');
    const fb = h('div', { class: 'feedback', hidden: true, role: 'status', 'aria-live': 'polite' });
    const foot = h('footer', { class: 'lesson-foot' }, h('div', { class: 'foot-inner' }, fb, btn));
    let state = 'info';
    let evaluator = null;
    let locker = null;
    let inline = null;
    let resultAt = 0;

    const api = {
      T,
      settings,
      ready(v) {
        if (state !== 'check') return;
        btn.disabled = !v;
        if (inline) inline.disabled = !v;
      },
      /** «Controlla» dentro la zona della risposta; quello in basso si nasconde finché si scrive. */
      checkButton() {
        inline = h('button', { type: 'button', class: 'btn primary big inline-check', 'data-action': 'check', disabled: true }, 'Controlla');
        inline.addEventListener('click', () => api.submit());
        foot.classList.add('typing');
        return inline;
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
      if (inline) inline.hidden = true;
      if (inline) inline.closest('.answer-zone')?.querySelectorAll('.keyboard').forEach((k) => (k.hidden = true));
      if (locker) locker(res);
      const good = res.result !== 'wrong';
      const isFirst = entry.attempt === 0 && !first.has(entry.idx);
      if (isFirst) first.set(entry.idx, res.result);
      if (good) {
        gainXP(entry.attempt === 0 ? XP.first : XP.retry);
        combo = entry.attempt === 0 ? combo + 1 : combo;
        bestCombo = Math.max(bestCombo, combo);
        sfx.right();
      } else {
        combo = 0;
        sfx.wrong();
      }
      const again = !good && entry.attempt < 2 && (mode === 'errors' || s.phase !== 'quiz');
      if (again) {
        const qi = queue.findIndex((e, i) => i > pos && e.idx === -1);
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
      const parts = [];
      const head = h('div', { class: 'fb-head' }, icon(good ? 'check' : 'close', 'fb-icon'));
      if (res.result === 'ok') head.append(h('p', { class: 'fb-title' }, entry.attempt === 0 ? '¡Muy bien!' : '¡Eso es! Adesso sì.'));
      if (res.result === 'accent') head.append(h('p', { class: 'fb-title' }, 'Giusto, ma attento agli accenti'));
      if (res.result === 'wrong') head.append(h('p', { class: 'fb-title' }, res.title || 'Non ancora'));
      if (good && combo >= 3 && entry.attempt === 0) head.append(h('span', { class: 'combo' }, icon('flame'), `${combo} di fila`));
      parts.push(head);
      if (res.result === 'accent' && res.correct) parts.push(h('p', { class: 'fb-correct' }, res.correct));
      if (res.result === 'wrong' && res.correct) parts.push(h('p', { class: 'fb-line' }, 'Giusto: ', h('span', { class: 'fb-correct' }, res.correct)));
      if (res.near) parts.push(h('p', { class: 'fb-near' }, rich(res.near)));
      if (again) parts.push(h('p', { class: 'fb-small' }, 'La ritroverai più avanti.'));
      if (s.explain) parts.push(h('p', { class: 'fb-explain' }, rich(T(s.explain))));
      if (res.say && audio.canSay(res.say)) parts.push(h('div', { class: 'fb-audio' }, sayBtn(res.say, { label: 'Ascolta', who: res.who })));
      fb.replaceChildren(...parts);
      state = 'next';
      resultAt = performance.now();
      btn.textContent = 'Continua';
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

    let body;
    if (reviewing) {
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
    const screen = h(
      'div',
      { class: 'lesson phase-' + (s.phase || ''), dataset: { idx: String(entry.idx), type: s.type, phase: s.phase || '' } },
      h(
        'header',
        { class: 'lesson-top' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Esci', 'data-action': 'exit', onclick: askExit }, icon('close')),
        canBack
          ? h('button', { type: 'button', class: 'icon-btn back-btn', 'aria-label': 'Schermata precedente', title: 'Schermata precedente', 'data-action': 'back', onclick: () => { pos--; render(); } }, icon('back'))
          : null,
        h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Avanzamento', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' },
          h('div', { class: 'progress-fill', style: `width:${Math.max(pct, 3)}%` })),
        h('span', { class: 'phase-chip' }, phase),
      ),
      h('main', { class: 'lesson-body' }, body),
      foot,
    );
    root.replaceChildren(screen);
    if (typeof body.__afterMount === 'function') body.__afterMount();
    save();
  }

  render();
}

function noAudioNotice() {
  return h(
    'section',
    { class: 'screen notice' },
    h('h2', {}, 'Esercizio di ascolto'),
    h('p', {}, 'Per questa frase non c\'è una registrazione e il telefono non ha la voce spagnola. Per ora la saltiamo.'),
  );
}

// ---------- Schermate ----------

const RENDER = {
  read(s, api) {
    const { T, settings } = api;
    const isDialog = s.lines.some((l) => l.who);
    const rows = s.lines.map((line) => {
      const who = line.voice || (line.who === '{nome}' ? 'me' : line.who ? 'd' : whoFor(line.es));
      const tr = h('div', { class: 'tr', hidden: !settings.showTr }, T(line.it), line.hint ? h('span', { class: 'hint' }, ' · ' + T(line.hint)) : null);
      const text = h('button', { type: 'button', class: 'es-text', 'aria-expanded': settings.showTr ? 'true' : 'false' }, T(line.es));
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
    const toggleAll = h('button', { type: 'button', class: 'btn small ghost' }, icon('eye'), 'Traduzioni');
    toggleAll.addEventListener('click', () => {
      const anyHidden = trs().some((t) => t.hidden);
      trs().forEach((t) => (t.hidden = !anyHidden));
    });
    let playAll = null;
    if (s.playAll && s.lines.every((l) => audio.canSay(T(l.es)))) {
      playAll = h('button', { type: 'button', class: 'btn small primary-soft', 'data-action': 'play-all' }, icon('speaker'), 'Ascolta tutto');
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
    return h(
      'section',
      { class: 'screen read' },
      h('h2', {}, T(s.title)),
      s.intro ? h('p', { class: 'intro' }, rich(T(s.intro))) : null,
      h('div', { class: 'tools' }, playAll, toggleAll),
      h('div', { class: 'lines' + (isDialog ? ' chat' : '') }, rows),
      s.note ? h('div', { class: 'box tip' }, h('strong', { class: 'box-label' }, 'Da sapere'), h('p', {}, rich(T(s.note)))) : null,
    );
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
        h('span', { class: 'abc-l', 'aria-hidden': 'true' }, x.l, h('span', { class: 'abc-low' }, x.l.toLocaleLowerCase('es'))),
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
      playAll = h('button', { type: 'button', class: 'btn small primary-soft', 'data-action': 'play-all' }, icon('speaker'), 'Ascolta tutto');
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
    return h(
      'section',
      { class: 'screen alphabet' },
      h('h2', {}, T(s.title)),
      s.intro ? h('p', { class: 'intro' }, rich(T(s.intro))) : null,
      playAll ? h('div', { class: 'tools' }, playAll) : null,
      h('div', { class: 'abc-grid' }, tiles),
      s.note ? h('div', { class: 'box tip' }, h('strong', { class: 'box-label' }, 'Da sapere'), h('p', {}, rich(T(s.note)))) : null,
    );
  },

  explain(s, api) {
    const { T } = api;
    const blocks = s.blocks.map((b) => {
      if (b.kind === 'text') return h('p', { class: 'explain-text' }, rich(T(b.text)));
      if (b.kind === 'examples') {
        return h(
          'div',
          { class: 'examples' },
          b.items.map((ex) =>
            h(
              'div',
              { class: 'ex' },
              h('div', { class: 'ex-es' }, h('span', {}, T(ex.es)), audio.canSay(T(ex.es)) ? sayBtn(T(ex.es), { who: whoFor(ex.es, ex.voice) }) : null),
              h('div', { class: 'ex-it' }, T(ex.it), ex.hint ? h('span', { class: 'hint' }, ' · ' + T(ex.hint)) : null),
            ),
          ),
        );
      }
      const label = { trap: 'Trappola per italiani', tip: 'Da sapere', culture: 'Vita in Spagna' }[b.kind] || '';
      return h('div', { class: 'box ' + b.kind }, h('strong', { class: 'box-label' }, label), h('p', {}, rich(T(b.text))));
    });
    return h('section', { class: 'screen explain' }, h('h2', {}, T(s.title)), blocks);
  },

  window(s, api) {
    const { T } = api;
    return h(
      'section',
      { class: 'screen window' },
      h('p', { class: 'eyebrow' }, 'Finestrina'),
      h('h2', {}, 'Come parlano davvero'),
      h('p', { class: 'muted' }, 'Frasi che gli spagnoli usano tutti i giorni. Le ritrovi nel ripasso.'),
      s.phrases.map((p) => phraseCard(p, T)),
    );
  },

  quiz_intro(s) {
    return h(
      'section',
      { class: 'screen quiz-intro' },
      h('div', { class: 'medal', 'aria-hidden': 'true' }, icon('trophy')),
      h('p', { class: 'eyebrow' }, 'Ultima tappa'),
      h('h2', {}, 'Quiz finale'),
      h('p', { class: 'quiz-count' }, `${s.count} domande su tutta la lezione`),
      h('ul', { class: 'quiz-rules' },
        h('li', {}, 'Ascolto, lettura e scrittura, tutto mescolato.'),
        h('li', {}, 'Qui gli errori non si ripetono: alla fine vedi il punteggio.'),
        h('li', {}, 'Puoi rifare solo il quiz quando vuoi, dalla pagina della lezione.'),
      ),
    );
  },

  choose(s, api) {
    const { T } = api;
    const answer = T(s.answer);
    const options = shuffleNotSame(s.options.map(T));
    let picked = null;
    const buttons = options.map((o, i) => {
      const b = h('button', { type: 'button', class: 'opt', dataset: { value: o } }, h('span', { class: 'opt-key', 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'opt-text' }, o));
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
        if (b.dataset.value === answer) b.classList.add('right');
        else if (b.dataset.value === picked) b.classList.add('wrong');
      }),
    );
    return h(
      'section',
      { class: 'screen choose' },
      h('h2', {}, T(s.prompt)),
      // Niente audio prima della risposta: qui si allena la LETTURA. L'audio arriva nella correzione.
      s.es ? h('div', { class: 'big-es' }, h('span', {}, T(s.es))) : null,
      h('div', { class: 'options' }, buttons),
    );
  },

  listen_choose(s, api) {
    const { T } = api;
    const answer = T(s.answer);
    const who = whoFor(s.es, s.voice);
    const options = shuffleNotSame(s.options.map(T));
    let picked = null;
    const buttons = options.map((o, i) => {
      const b = h('button', { type: 'button', class: 'opt', dataset: { value: o } }, h('span', { class: 'opt-key', 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'opt-text' }, o));
      b.addEventListener('click', () => {
        picked = o;
        buttons.forEach((x) => x.classList.toggle('sel', x === b));
        api.ready(true);
      });
      return b;
    });
    api.graded(
      () => ({ result: picked === answer ? 'ok' : 'wrong', correct: answer, given: picked, say: T(s.es), who }),
      () => buttons.forEach((b) => {
        b.disabled = true;
        if (b.dataset.value === answer) b.classList.add('right');
        else if (b.dataset.value === picked) b.classList.add('wrong');
      }),
    );
    const pad = listenPad(T(s.es), who);
    const sec = h('section', { class: 'screen listen' }, h('h2', {}, T(s.prompt)), pad, h('div', { class: 'options' }, buttons));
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
      const b = h('button', { type: 'button', class: 'tile match-tile', dataset: { side, i: String(item.i), value: item.text } }, item.text);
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
    return h('section', { class: 'screen match' }, h('h2', {}, T(s.prompt)), h('p', { class: 'muted small' }, 'Tocca una parola a sinistra, poi quella giusta a destra.'), h('div', { class: 'match-grid' }, colL, colR));
  },

  fill(s, api) {
    const { T } = api;
    const text = T(s.text);
    const [before, after] = text.split('___');
    const answers = s.answers.map(T);
    const input = textInput('', 'answer-fill');
    input.classList.add('inline');
    input.setAttribute('size', String(Math.max(3, Math.max(...answers.map((a) => a.length)) + 1)));
    input.setAttribute('aria-label', 'Parte mancante');
    input.addEventListener('input', () => api.ready(input.value.trim().length > 0));
    api.graded(
      () => {
        const r = checkAnswer(input.value, answers);
        const full = before + r.match + (after ?? '');
        const result = r.result === 'empty' ? 'wrong' : r.result;
        const near = result === 'wrong' ? nearMiss(s, T, input.value) : null;
        return { result, correct: full, say: full, who: 'me', given: input.value.trim(), near, title: near ? 'Quasi!' : undefined };
      },
      (res) => {
        input.disabled = true;
        input.classList.add(res.result === 'wrong' ? 'wrong' : 'right');
      },
    );
    // Prima il significato e l'indizio, poi la frase da completare: così campo, tasti e «Controlla» stanno insieme.
    const sec = h(
      'section',
      { class: 'screen fill' },
      h('h2', {}, T(s.prompt)),
      s.it ? h('p', { class: 'meaning' }, h('span', { class: 'meaning-lbl' }, 'Vuol dire'), T(s.it)) : null,
      s.hint ? h('p', { class: 'hint' }, rich(T(s.hint))) : null,
      answerZone(api, input, h('p', { class: 'fill-line' }, before, input, after ?? '')),
    );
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
          const b = h('button', { type: 'button', class: 'tile chosen', dataset: { value: tok.t } }, tok.t);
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
      const b = h('button', { type: 'button', class: 'tile', dataset: { value: tok.t } }, tok.t);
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
    return h('section', { class: 'screen order' }, h('h2', {}, T(s.prompt)), h('p', { class: 'it-big' }, T(s.it)), line, bank);
  },

  translate(s, api) {
    const { T } = api;
    const answers = s.answers.map(T);
    const input = textInput('Scrivi in spagnolo…', 'answer-translate');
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
    const sec = h('section', { class: 'screen translate' }, h('h2', {}, T(s.prompt)), h('p', { class: 'it-big' }, T(s.it)), answerZone(api, input, input));
    sec.__afterMount = () => input.focus({ preventScroll: true });
    return sec;
  },

  dictation(s, api) {
    const { T } = api;
    const es = T(s.es);
    const who = whoFor(s.es, s.voice);
    const answers = (s.answers || [s.es]).map(T);
    const input = textInput('Scrivi quello che senti…', 'answer-dictation');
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
    const sec = h('section', { class: 'screen dictation' }, h('h2', {}, T(s.prompt)), pad, answerZone(api, input, input));
    sec.__afterMount = () => pad.play();
    return sec;
  },

  speak(s, api) {
    const { T } = api;
    const es = T(s.es);
    const result = h('div', { class: 'speak-result', role: 'status' });
    let mic = null;
    // mic: false quando il riconoscimento vocale non servirebbe (un nome detto lettera per lettera lo capisce male)
    if (speech.hasASR() && s.mic !== false) {
      mic = h('button', { type: 'button', class: 'btn mic' }, icon('mic'), 'Parla');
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
    return h(
      'section',
      { class: 'screen speak' },
      h('h2', {}, s.title ? T(s.title) : 'Leggi ad alta voce'),
      h('div', { class: 'big-es' }, h('span', {}, es)),
      h('p', { class: 'meaning' }, h('span', { class: 'meaning-lbl' }, 'Vuol dire'), T(s.it)),
      s.note ? h('div', { class: 'box culture' }, h('strong', { class: 'box-label' }, 'Vita in Spagna'), h('p', {}, rich(T(s.note)))) : null,
      h('div', { class: 'listen-btns' }, can ? sayBtn(es, { label: 'Modello', who: 'me' }) : null, can ? sayBtn(es, { slow: true, label: 'Piano', who: 'me' }) : null, mic),
      h('p', { class: 'muted small' }, mic ? 'Il microfono è un aiuto, non un esame: se non ti capisce, conta che tu abbia letto bene.' : can ? 'Prima leggi tu, ad alta voce. Poi ascolta il modello e ripeti.' : 'Leggi ad alta voce, con calma, due volte.'),
      result,
    );
  },
};

/** Scheda di una frase colloquiale (lezioni e home). */
export function phraseCard(p, T, extra = null) {
  const es = T(p.es);
  const ex = p.esempio ? T(p.esempio.es) : '';
  return h(
    'article',
    { class: 'phrase' },
    h('div', { class: 'phrase-es' }, h('span', {}, plain(es)), audio.canSay(es) ? sayBtn(plain(es), { who: whoFor(p.es) }) : null),
    h('p', { class: 'phrase-it' }, T(p.it)),
    p.nota ? h('p', { class: 'hint' }, T(p.nota)) : null,
    h('p', { class: 'phrase-uso' }, T(p.uso)),
    h('p', {}, h('span', { class: 'chip' }, T(p.registro))),
    p.esempio
      ? h(
          'div',
          { class: 'phrase-ex' },
          h('div', { class: 'ex-es' }, h('span', {}, ex), audio.canSay(ex) ? sayBtn(ex, { who: whoFor(p.esempio.es) }) : null),
          h('div', { class: 'ex-it' }, T(p.esempio.it)),
        )
      : null,
    extra,
  );
}

export { shuffle };
