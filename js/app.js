// Paso a paso: schermate principali (profili, home, cammino, lezione, ripasso, impostazioni).

import { h, rich, plain, tpl, shuffle, setTop, learnSpanish, todayKey, dayKeyOffset, dayNumber, nextMidnight, formatDay } from './util.js';
import * as store from './store.js';
import * as speech from './speech.js';
import * as audio from './audio.js';
import * as sfx from './sfx.js';
import * as srs from './srs.js';
import { gradeAnswer, variants } from './check.js';
import { playLesson, sayBtn, spanishKeys, writeInput, phraseCard, studyFrame, segBar, exitBtn, esText, XP, GRADED, TONE, SOFT_TITLE, passOf, lessonSig, stagesOf, stageInfo } from './lesson.js';
import { stampEl, partStampEl } from './stamp.js';
import { icon } from './icons.js';

const VERSION = '0.6.0';
const REVIEW_MAX = 20;
// Con i punti doppi una tappa dà circa 150 punti, una lezione 500-600, un ripasso completo (20 schede) 100.
const GOALS = [[150, 'circa una tappa'], [300, 'circa due tappe'], [500, 'circa una lezione']];
// Il grado sul passaporto. I punti non si perdono mai, quindi neanche il grado.
const GRADES = [[0, 'Turista', 'Turista'], [1500, 'Viajero', 'Viajera'], [5000, 'Vecino', 'Vecina'], [12000, 'Amigo', 'Amiga'], [25000, 'Valenciano', 'Valenciana']];
const SETTINGS_TEST = '¡Hola! Me llamo {nome}. Bienvenid{o/a} a Valencia.';
const root = document.getElementById('app');
const S = { db: null, course: null, lessons: {}, sig: {}, order: [], pool: [], unitOf: {}, kit: null, places: {} };

// ---------- Avvio ----------

// Versione «tutto in un file» (anteprima su claude.ai): lezioni e audio sono già dentro la pagina.
const EMBEDDED = typeof window !== 'undefined' && window.__PASO_CONTENT ? window.__PASO_CONTENT : null;

/** Scarica un file JSON; con la rete instabile riprova fino a 3 volte. */
async function getJSON(url, tries = 3) {
  if (EMBEDDED && EMBEDDED[url]) return JSON.parse(JSON.stringify(EMBEDDED[url]));
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return await r.json();
    } catch (err) {
      last = err;
      await new Promise((res) => setTimeout(res, 500 * (i + 1)));
    }
  }
  throw last;
}

async function boot() {
  S.db = store.load() || store.defaultDb();
  try {
    S.course = await getJSON('content/course.json');
    const fin = await getJSON('content/finestrine.json');
    for (const lv of S.course.levels) for (const u of lv.units) for (const id of u.lessons) S.unitOf[id] = { level: lv, unit: u };
    S.order = S.course.levels.flatMap((l) => l.units.flatMap((u) => u.lessons));
    const loaded = await Promise.all(S.order.map((id) => getJSON(`content/lessons/${id}.json`)));
    loaded.forEach((l) => {
      S.lessons[l.id] = l;
      S.sig[l.id] = lessonSig(l);
    });
    const seen = new Set();
    const lessonPhrases = S.order.flatMap((id) => S.lessons[id].screens.filter((s) => s.type === 'window').flatMap((s) => s.phrases));
    S.pool = [...lessonPhrases, ...fin.phrases].filter((p) => (seen.has(p.id) ? false : seen.add(p.id)));
    // Le parole spagnole del corso: i grassetti delle spiegazioni che le contengono prendono il carattere dello spagnolo.
    for (const id of S.order) {
      const l = S.lessons[id];
      learnSpanish([...l.vocab, ...(l.verbs || [])].map((v) => v.es).concat(l.words || []));
      for (const s of l.screens) {
        learnSpanish([...(s.lines || []), ...(s.letters || []), ...(s.blocks || []).flatMap((b) => b.items || [])].map((x) => x.es));
        if (s.es) learnSpanish([s.es]);
      }
    }
  } catch (err) {
    root.replaceChildren(
      h('div', { class: 'page' },
        h('h1', {}, 'Non riesco a caricare le lezioni'),
        h('p', {}, 'Controlla la connessione e riapri l\'app. Se l\'hai aperta come file dal computer, va aperta dal suo indirizzo web.'),
        h('p', { class: 'muted small' }, String(err.message || err)),
      ),
    );
    return;
  }
  // Il kit è un di più: se non arriva, l'app parte lo stesso senza il riquadro.
  S.kit = await getJSON('content/kit_viaggiatore.json').catch(() => null);
  S.places = (await getJSON('content/luoghi.json').catch(() => null))?.places || {};
  await Promise.all([srs.ensure(), audio.init(getJSON)]);
  speech.initVoices(() => {
    if ((location.hash || '').startsWith('#/impostazioni')) render();
  });
  if (!EMBEDDED && 'serviceWorker' in navigator && !location.search.includes('nosw')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  // Al primo tocco si sblocca l'audio (su iPhone serve un gesto dell'utente).
  document.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
  document.addEventListener('keydown', () => audio.unlock());
  window.addEventListener('hashchange', render);
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => setTop(document.documentElement.classList.contains('top-scene')));
  render();
}

// ---------- Utilità ----------

const profile = () => (S.db.current ? S.db.profiles[S.db.current] : null);
const T = (s) => tpl(s, profile());

function persist() {
  if (!store.save(S.db)) toast('Attenzione: non riesco a salvare i progressi su questo telefono.');
}

function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

/** I giorni di studio si sommano e basta: un giorno saltato non toglie niente. */
const studyDays = (p) => Object.keys(p.days).length;
const daysText = (n) => `${n} ${n === 1 ? 'giorno' : 'giorni'} di studio`;
const nf = (n) => n.toLocaleString('it-IT', { useGrouping: 'always' });

/** Il grado per questi punti: { i, name, next: { name, at } | null, from } */
function gradeOf(p, xp = p.xp || 0) {
  const i = GRADES.filter(([at]) => xp >= at).length - 1;
  const name = (g) => g[p.gender === 'f' ? 2 : 1];
  return { i, name: name(GRADES[i]), from: GRADES[i][0], next: GRADES[i + 1] ? { name: name(GRADES[i + 1]), at: GRADES[i + 1][0] } : null };
}

/** Quarti di timbro già vinti in una lezione (4 se è finita). */
function quarters(p, id) {
  if (p.lessons[id]) return 4;
  const st = savedProgress(p, id);
  return Math.max(p.tappe[id] || 0, st ? stageInfo(S.lessons[id], st).done : 0);
}
/** I 4 tratti dell'avanzamento di una lezione. */
function lessonSeg(p, id) {
  const st = savedProgress(p, id);
  if (p.lessons[id]) return [1, 1, 1, 1];
  if (st) return stageInfo(S.lessons[id], st).seg;
  return [0, 1, 2, 3].map((i) => (i < (p.tappe[id] || 0) ? 1 : 0));
}

function markStudy(p) {
  const t = todayKey();
  p.days[t] = (p.days[t] || 0) + 1;
  if (p.streak.last === t) return;
  p.streak.count = p.streak.last === dayKeyOffset(-1) ? p.streak.count + 1 : 1;
  p.streak.last = t;
}

function addXP(p, n) {
  if (!n) return;
  const t = todayKey();
  p.xp = (p.xp || 0) + n;
  p.xpDays[t] = (p.xpDays[t] || 0) + n;
}

function starsEl(n, cls = '') {
  return h('span', { class: 'stars ' + cls, role: 'img', 'aria-label': `${n} stelle su 3` },
    [1, 2, 3].map((i) => h('span', { class: 'star' + (i <= n ? ' on' : '') }, icon('star'))));
}

// Una ripresa per ogni modo: fare «Solo il quiz» non cancella la lezione lasciata a metà.
const progKey = (id, mode) => (mode === 'full' ? id : `${id}#${mode}`);

/** Il punto in cui ci si è fermati, se vale ancora: se la lezione è cambiata nel frattempo, si riparte da capo. */
function savedProgress(p, id, mode = 'full') {
  const key = progKey(id, mode);
  const st = p.progress[key];
  if (!st) return null;
  if (!S.lessons[id] || st.sig !== S.sig[id] || st.mode !== mode) {
    delete p.progress[key];
    return null;
  }
  return st;
}

/** La ripresa più recente, per la home. */
function latestProgress(p) {
  return Object.keys(p.progress)
    .map((key) => {
      const [id, mode = 'full'] = key.split('#');
      return { id, mode, st: savedProgress(p, id, mode) };
    })
    .filter((x) => x.st)
    .sort((a, b) => (b.st.at || 0) - (a.st.at || 0))[0] || null;
}

/** Lezione finita, ma con meno di 7 risposte giuste su 10 nel quiz: quello che resta da rifare per il timbro. */
function retakeOf(p, id) {
  const r = p.lessons[id] ? null : p.retake[id] || null;
  if (r && r.sig !== S.sig[id]) {
    // La lezione è cambiata con un aggiornamento: l'elenco delle sbagliate non vale più, si rifà tutto il quiz.
    const quiz = S.lessons[id].screens.flatMap((s, i) => (s.phase === 'quiz' ? [i] : []));
    Object.assign(r, { sig: S.sig[id], wrong: quiz, ok: 0, total: quiz.length });
  }
  return r;
}
const againText = (n) => (n === 1 ? 'Rifai la domanda sbagliata' : `Rifai le ${n} domande sbagliate`);

function nextLessonId(p) {
  return S.order.find((id) => !p.lessons[id]) || null;
}

function lessonNumber(id) {
  return S.order.indexOf(id) + 1;
}

function avatar(p, size = '') {
  return h('span', { class: `avatar ${size}`, 'aria-hidden': 'true' }, p.name.slice(0, 1).toUpperCase());
}


function confirmBox(title, text, okLabel, onOk, danger = false) {
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'confirm-title' },
    h('div', { class: 'modal-box' },
      h('p', { class: 'modal-title', id: 'confirm-title' }, title),
      h('p', {}, text),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn secondary', onclick: () => modal.remove() }, 'Annulla'),
        h('button', { type: 'button', class: 'btn ' + (danger ? 'danger' : 'primary'), 'data-action': 'confirm', onclick: () => { modal.remove(); onOk(); } }, okLabel),
      ),
    ),
  );
  document.body.append(modal);
}

function topBar(title, back = '#/') {
  return h('header', { class: 'topbar' },
    h('a', { href: back, class: 'icon-btn', 'aria-label': 'Indietro' }, icon('back')),
    h('h1', {}, title),
  );
}

/** Una riga da toccare: icona, titolo, dettaglio, freccia. */
function rowLink({ ic, title, sub, href, onclick, action, cls = '' }) {
  return h(href ? 'a' : 'button', { class: 'row-link ' + cls, href, type: href ? null : 'button', onclick, 'data-action': action },
    ic ? icon(ic) : null,
    h('span', { class: 'row-txt' }, h('b', {}, title), sub ? h('span', {}, sub) : null),
    icon('next', 'chev'));
}

const flag = () => h('div', { class: 'flag', 'aria-hidden': 'true' });

function tabbar(active) {
  const p = profile();
  const due = p && srs.available ? srs.dueList(p).length : 0;
  const items = [
    ['home', '#/', 'Home', 'home', null],
    ['path', '#/biblioteca', 'Lezioni', 'path', 'library'],
    ['review', '#/ripasso', 'Ripasso', 'cards', null],
    ['passport', '#/passaporto', 'Passaporto', 'passport', 'passport'],
  ];
  return h('nav', { class: 'tabbar', 'aria-label': 'Sezioni dell\'app' },
    h('div', { class: 'tabbar-inner' },
      items.map(([k, href, label, ic, action]) =>
        h('a', { href, class: 'tab' + (k === active ? ' on' : ''), 'aria-current': k === active ? 'page' : null, 'data-tab': k, 'data-action': action },
          h('span', { class: 'tab-ic' }, icon(ic), k === 'review' && due ? h('span', { class: 'badge' }, String(Math.min(due, 99))) : null),
          h('span', { class: 'tab-lbl' }, label)))));
}

/** I punti sempre in vista, in cima alla Home. Diventano gialli quando l'obiettivo del giorno è raggiunto. */
function pointsToday(p) {
  const goal = p.settings.goal || 300;
  const today = p.xpDays[todayKey()] || 0;
  const days = studyDays(p);
  return h('div', { class: 'points' },
    today >= goal ? h('span', { class: 'gold' }, `${nf(today)} punti oggi`) : h('b', {}, `${nf(today)} di ${nf(goal)} punti oggi`),
    h('span', { class: 'muted small' }, [p.xp ? `${nf(p.xp)} in tutto` : null, days ? daysText(days) : null].filter(Boolean).join('\u00a0· ') || 'Il tuo obiettivo di ogni giorno'));
}

// ---------- Router ----------

function render() {
  audio.stop();
  document.querySelectorAll('.modal').forEach((m) => m.remove());
  setTop(false);
  const [, view = '', arg = '', extra = ''] = (location.hash || '#/').split('/');
  const p = profile();
  if (p) {
    audio.setProfile(p);
    learnSpanish([p.name]); // «**Soy Ana**» è tutto spagnolo
    sfx.setEnabled(p.settings.sounds !== false);
  }
  if (!p && view !== 'profili') return viewProfiles();
  window.scrollTo(0, 0);
  switch (view) {
    case 'profili': return viewProfiles();
    case 'biblioteca': return viewLibrary();
    case 'lezione': return extra.startsWith('riprendi') ? resumeLesson(decodeURIComponent(arg), extra.split('-')[1] || 'full') : viewLessonIntro(decodeURIComponent(arg));
    case 'ripasso': return viewReview();
    case 'kit': return arg === 'allenati' ? viewKitPractice() : viewKit();
    case 'frase': return viewPhrase();
    case 'passaporto': return arg ? viewPlace(decodeURIComponent(arg)) : viewPassport();
    case 'impostazioni': return viewSettings();
    default: return viewHome();
  }
}

// ---------- Profili ----------

function viewProfiles() {
  const list = Object.values(S.db.profiles).map((p) => {
    const done = Object.keys(p.lessons).length;
    const days = studyDays(p);
    return h('button', { type: 'button', class: 'profile-btn', dataset: { profile: p.id }, onclick: () => { S.db.current = p.id; persist(); go('#/'); } },
      avatar(p, 'lg'),
      h('span', { class: 'profile-txt' },
        h('span', { class: 'profile-name' }, p.name),
        h('span', { class: 'muted small' }, done === 1 ? '1 lezione fatta' : `${done} lezioni fatte`, days ? `\u00a0· ${daysText(days)}` : '')),
      icon('next', 'chev'),
    );
  });
  // Prima apertura: nessun profilo, quindi la domanda è subito aperta.
  const first = list.length === 0;
  const name = h('input', { type: 'text', id: 'new-name', class: 'answer-input', placeholder: 'Il tuo nome', maxlength: '20', autocomplete: 'off', autocapitalize: 'words' });
  // Uomo o donna: due tasti da toccare e nessuna scelta già fatta, così nessuno si ritrova la voce sbagliata.
  let gender = null;
  const genderBtns = [['m', 'Uomo', 'encantado, italiano'], ['f', 'Donna', 'encantada, italiana']].map(([v, label, ex]) =>
    h('button', { type: 'button', class: 'opt it', dataset: { gender: v }, 'aria-pressed': 'false', onclick: () => {
      gender = v;
      genderBtns.forEach((b) => { const on = b.dataset.gender === v; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
    } }, h('span', { class: 'opt-text' }, h('strong', {}, label), h('span', { class: 'muted' }, '\u00a0· '), esText(ex))));
  const create = () => {
    const n = store.niceName(name.value);
    if (!n) { toast('Scrivi il tuo nome.'); name.focus(); return; }
    if (!gender) return toast('Tocca «Uomo» o «Donna».');
    let id = n.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '') || 'profilo';
    while (S.db.profiles[id]) id += '1';
    S.db.profiles[id] = store.emptyProfile(id, n, gender);
    S.db.current = id;
    persist();
    go('#/');
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
  const form = h('div', { class: 'new-profile', hidden: !first, 'data-view': 'new-profile' },
    h('h2', {}, first ? 'Prima di iniziare' : 'Nuovo profilo'),
    h('label', { class: 'lbl', for: 'new-name' }, 'Come ti chiami?'), name,
    h('p', { class: 'lbl', id: 'new-gender-lbl' }, 'Sei un uomo o una donna?'),
    h('div', { class: 'options', role: 'group', 'aria-labelledby': 'new-gender-lbl' }, genderBtns),
    h('p', { class: 'muted small' }, 'Serve per le frasi che cambiano, come encantado ed encantada, e per la voce che dice le tue frasi.'),
    h('button', { type: 'button', class: 'btn primary', 'data-action': 'create-profile', onclick: create }, first ? 'Inizia' : 'Crea e inizia'),
  );
  root.replaceChildren(
    h('div', { class: 'page welcome' },
      h('p', { class: 'brand' }, 'Paso a paso'),
      h('h1', { class: 'es', lang: 'es' }, first ? '¡Hola!' : '¿Quién estudia hoy?'),
      flag(),
      h('p', { class: 'muted' }, first ? 'Spagnolo da zero, passo dopo passo, con le spiegazioni in italiano.' : 'Chi studia oggi?'),
      first ? null : h('div', { class: 'profiles' }, list),
      first ? null : h('button', { type: 'button', class: 'link', onclick: (e) => { form.hidden = false; e.currentTarget.hidden = true; name.focus(); } }, icon('plus'), 'Aggiungi un profilo'),
      form,
    ),
  );
}

// ---------- Home ----------

function viewHome() {
  const p = profile();
  const nextId = nextLessonId(p);
  const due = srs.available ? srs.dueList(p).length : 0;
  // Il saluto giusto per l'ora, come lo insegna la lezione dei saluti.
  const hour = new Date().getHours();
  const hello = hour < 6 || hour >= 21 ? 'Buenas noches' : hour < 14 ? 'Buenos días' : 'Buenas tardes';

  const hero = h('header', { class: 'hero' },
    h('div', { class: 'home-top' },
      h('a', { href: '#/profili', class: 'who', 'aria-label': `Profilo di ${p.name}: cambia` }, avatar(p)),
      pointsToday(p),
      h('a', { href: '#/impostazioni', class: 'icon-btn', 'aria-label': 'Impostazioni', 'data-action': 'settings' }, icon('sliders'))),
    h('h1', { class: 'es', lang: 'es' }, `${hello},`, h('br'), p.name),
    flag());

  const half = latestProgress(p);
  const card = ({ kicker, title, sub, seg, foot, label, href, action }) =>
    h('section', { class: 'next' + (half ? ' resume' : '') },
      h('p', { class: 'next-k' }, kicker),
      h('h2', {}, title),
      sub ? h('p', {}, sub) : null,
      seg ? segBar(seg) : null,
      foot ? h('p', { class: 'next-foot' }, foot) : null,
      h('a', { class: 'btn navy', href, 'data-action': action }, label));
  const place = (id) => (!p.lessons[id] && S.places[id] ? `Alla fine scopri un posto di ${S.places[id].city}.` : null);
  let next;
  if (half) {
    const l = S.lessons[half.id];
    const { st } = half;
    const n = lessonNumber(half.id);
    const full = half.mode === 'full';
    const at = full ? stageInfo(l, st) : null;
    next = card({
      kicker: full ? `Lezione ${n}\u00a0· tappa ${at.now + 1} di ${at.total}` : `${half.mode === 'errors' ? 'Errori' : 'Quiz'} della lezione ${n}\u00a0· domanda ${st.pos + 1} di ${st.total}`,
      title: l.title, sub: full ? at.title : l.subtitle, seg: full ? at.seg : [st.pos / st.total], foot: full ? place(half.id) : null,
      label: 'Riprendi', href: `#/lezione/${half.id}/riprendi${full ? '' : '-' + half.mode}`, action: 'resume',
    });
  } else if (nextId && retakeOf(p, nextId)) {
    const r = retakeOf(p, nextId);
    next = card({
      kicker: `Lezione ${lessonNumber(nextId)}\u00a0· manca un quarto di timbro`,
      title: S.lessons[nextId].title, sub: `Nel quiz hai ${r.ok} su ${r.total}: per il timbro ne servono ${passOf(r.total)}.`, seg: lessonSeg(p, nextId), foot: place(nextId),
      label: againText(r.wrong.length), href: `#/lezione/${nextId}/riprendi-retake`, action: 'retake',
    });
  } else if (nextId) {
    const l = S.lessons[nextId];
    next = card({
      kicker: `Lezione ${lessonNumber(nextId)}\u00a0· ${stagesOf(l).length} tappe da circa ${Math.round(l.minutes / stagesOf(l).length)} minuti`,
      title: l.title, sub: l.subtitle, seg: lessonSeg(p, nextId), foot: place(nextId),
      label: Object.keys(p.lessons).length ? 'Continua' : 'Inizia', href: `#/lezione/${nextId}`, action: 'continue',
    });
  } else {
    next = card({
      kicker: `${S.order.length} lezioni su ${S.order.length}`,
      title: 'Hai finito le lezioni pronte', sub: 'Le prossime sono in costruzione. Intanto ripassa, oppure rifai lezioni e quiz.',
      label: 'Apri le lezioni', href: '#/biblioteca', action: 'library-main',
    });
  }

  const nd = srs.available ? srs.nextDue(p) : null;
  const reviewSub = !srs.available ? 'Il ripasso non si è caricato. Riapri l\'app.'
    : due > 0 ? (due === 1 ? '1 scheda ti aspetta' : `${due} schede ti aspettano`)
      : nd ? `Niente da ripassare adesso. Il prossimo è ${formatDay(nd)}.` : 'Si apre dopo la prima lezione';
  const phrase = phraseOfDay();
  // Tre riquadri, un colore tenue ciascuno: si vede che sono cose da aprire. Il Kit è il più acceso.
  const rows = h('div', { class: 'slots' },
    rowLink({ ic: 'cards', title: 'Ripasso di oggi', sub: reviewSub, href: '#/ripasso', action: 'review', cls: 'slot slot-az' }),
    S.kit ? rowLink({ ic: 'suitcase', title: S.kit.title, sub: `${kitSay().length} frasi pronte`, href: '#/kit', action: 'kit', cls: 'slot slot-gold' }) : null,
    phrase ? rowLink({ ic: 'talk', title: esText(plain(T(phrase.es))), sub: `La frase del giorno: ${T(phrase.it).split(' / ')[0]}`, href: '#/frase', action: 'phrase', cls: 'slot slot-red' }) : null);

  root.replaceChildren(h('div', { class: 'page with-tabs home' }, hero, h('div', { class: 'home-body' }, next, rows)), tabbar('home'));
}

const phraseOfDay = () => (S.pool.length ? S.pool[dayNumber() % S.pool.length] : null);

/** La frase del giorno, aperta dalla Home: significato, uso, esempio, e il tasto per metterla nel ripasso. */
function viewPhrase() {
  const p = profile();
  const item = phraseOfDay();
  if (!item) return go('#/');
  const id = `${item.id}|r`;
  const inDeck = !!p.cards[id];
  const add = h('button', { type: 'button', class: 'btn primary', disabled: inDeck, 'data-action': 'add-phrase', onclick: (e) => {
    srs.addCard(p, id, { dir: 'r', es: plain(T(item.es)), it: T(item.it), note: T(item.uso), lesson: 'finestrina' }, nextMidnight());
    persist();
    e.currentTarget.disabled = true;
    e.currentTarget.textContent = 'È nel ripasso';
  } }, inDeck ? 'È nel ripasso' : 'Aggiungi al ripasso');
  root.replaceChildren(h('div', { class: 'page' }, topBar('La frase del giorno'), phraseCard(item, T, add)));
}

// ---------- Il cammino ----------

function viewLibrary() {
  const p = profile();
  const nextId = nextLessonId(p);
  const levels = S.course.levels.map((lv) => {
    const [code, name] = lv.name.split(' · ');
    if (!lv.units.length) {
      return h('section', { class: 'level later' }, h('h2', {}, `${code}\u00a0· ${name || ''}`), h('p', { class: 'muted small' }, lv.desc));
    }
    return h('section', { class: 'level' },
      h('h2', {}, `${code}\u00a0· ${name || ''}`),
      lv.units.map((u) => h('div', { class: 'unit' + (u.lessons.length ? '' : ' soon') },
        h('h3', { class: 'es', lang: 'es' }, u.plaque || u.title),
        h('p', { class: 'muted small' }, u.lessons.length ? u.title : `${u.title}\u00a0· in arrivo`),
        u.lessons.length ? h('div', { class: 'rows' }, u.lessons.map((id) => lessonRow(p, id, nextId))) : null)));
  });
  root.replaceChildren(
    h('div', { class: 'page with-tabs' },
      h('header', { class: 'page-head' }, h('h1', {}, 'Lezioni'), h('p', { class: 'muted' }, 'Ogni via ha le sue lezioni. Le rifai quante volte vuoi.')),
      levels),
    tabbar('path'));
}

function lessonRow(p, id, nextId) {
  const l = S.lessons[id];
  const rec = p.lessons[id];
  const st = savedProgress(p, id);
  const state = st ? 'half' : rec ? 'done' : id === nextId ? 'current' : 'todo';
  return h('a', { href: `#/lezione/${id}`, class: 'station-link ' + state, dataset: { lesson: id } },
    h('span', { class: 'row-txt' },
      h('b', {}, `${lessonNumber(id)}. ${l.title}`),
      h('span', {}, l.subtitle || l.goal),
      segBar(lessonSeg(p, id)),
      h('span', { class: 'st-state' }, rec ? starsEl(rec.stars) : null, !st && retakeOf(p, id) ? 'Manca il timbro' : { half: 'A metà', done: 'Fatta', current: 'Prossima', todo: 'Da fare' }[state])),
    icon('next', 'chev'));
}

// ---------- Il passaporto ----------
// I premi stanno tutti qui: un timbro e una foto vera per ogni lezione, il grado e i giorni di studio.

const dayOf = (rec) => new Date(`${rec.first || rec.last || todayKey()}T12:00:00`);
const longDay = (d) => d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

function viewPassport() {
  const p = profile();
  const g = gradeOf(p);
  const units = S.course.levels.flatMap((lv) => lv.units).filter((u) => u.lessons.length);
  const won = S.order.filter((id) => p.lessons[id]).length;
  const num = (v, k) => h('div', {}, h('b', {}, nf(v)), k);
  root.replaceChildren(
    h('div', { class: 'page with-tabs passport' },
      h('header', { class: 'page-head' }, h('h1', {}, 'Passaporto'), h('p', { class: 'muted' }, 'Ogni tappa riempie un quarto di timbro. Con il timbro intero scopri un posto.')),
      h('section', { class: 'id-card' },
        h('p', { class: 'small muted' }, p.name),
        h('p', { class: 'grade es', lang: 'es' }, g.name),
        flag(),
        g.next ? [segBar([((p.xp || 0) - g.from) / (g.next.at - g.from)], 'Punti verso il prossimo grado'),
          h('p', { class: 'small' }, `Mancano ${nf(g.next.at - (p.xp || 0))} punti per diventare `, esText(g.next.name), '.')] : null,
        h('div', { class: 'nums' }, num(won, won === 1 ? 'timbro' : 'timbri'), num(studyDays(p), studyDays(p) === 1 ? 'giorno di studio' : 'giorni di studio'))),
      units.map((u) => h('section', { class: 'pass-page' },
        h('h2', { class: 'es', lang: 'es' }, u.plaque || u.title),
        h('p', { class: 'muted small' }, u.title),
        h('div', { class: 'visas' }, u.lessons.map((id) => visaEl(p, id))))),
      h('p', { class: 'muted small' }, 'Le altre pagine arrivano con le prossime lezioni.')),
    tabbar('passport'));
}

/** Una casella del passaporto: la foto con il timbro se la lezione è finita, altrimenti il timbro da riempire. */
function visaEl(p, id) {
  const rec = p.lessons[id];
  const pl = S.places[id];
  const n = lessonNumber(id);
  if (rec) {
    const d = dayOf(rec);
    return h('a', { class: 'visa won', href: pl ? `#/passaporto/${id}` : `#/lezione/${id}`, dataset: { visa: id } },
      h('span', { class: 'visa-pic' }, pl ? h('img', { src: placeSrc(pl), alt: '', style: `object-position:${pl.focus || '50% 50%'}` }) : null, stampEl(n, rec.stars, d)),
      h('b', { class: pl ? 'es' : '', lang: pl ? 'es' : null }, pl ? pl.name : S.lessons[id].title),
      h('span', { class: 'muted small' }, longDay(d)));
  }
  const q = quarters(p, id);
  return h('a', { class: 'visa', href: `#/lezione/${id}`, dataset: { visa: id } },
    h('span', { class: 'visa-pic' }, partStampEl(n, q)),
    h('b', {}, `Lezione ${n}`),
    h('span', { class: 'muted small' }, q ? `${q === 1 ? '1 tappa' : `${q} tappe`} su 4` : 'Da scoprire'));
}

/** Un posto già scoperto, rivisto in grande. */
function viewPlace(id) {
  const rec = profile().lessons[id];
  const pl = S.places[id];
  if (!rec || !pl) return go('#/passaporto');
  const n = lessonNumber(id);
  const d = dayOf(rec);
  const frame = studyFrame({
    cls: 'end with-place',
    body: h('section', { class: 'screen result' }, placeEl(pl, stampEl(n, rec.stars, d)), flag(),
      h('div', { class: 'end-txt' }, h('p', {}, `Scoperto il ${longDay(d)}, alla fine della lezione ${n}.`), starsEl(rec.stars), h('p', { class: 'muted small' }, S.lessons[id].title))),
    foot: h('footer', { class: 'lesson-foot end' },
      h('a', { class: 'btn primary', href: '#/passaporto', 'data-action': 'back-passport' }, 'Torna al passaporto'),
      h('div', { class: 'links' }, h('a', { class: 'link', href: `#/lezione/${id}` }, 'Apri la lezione'))),
  });
  setTop(false);
  root.replaceChildren(frame);
  frame.checkMore();
}

// ---------- Lezione ----------

/** Quante cose nuove finiscono nel ripasso con questa lezione: parole, forme dei verbi, frasi della finestrina. */
const newWords = (l) => l.vocab.length + (l.verbs || []).length + l.screens.filter((x) => x.phrases).flatMap((x) => x.phrases).length;

function viewLessonIntro(id) {
  const p = profile();
  const l = S.lessons[id];
  if (!l) return go('#/biblioteca');
  const rec = p.lessons[id];
  const quizBest = p.quizBest[id];
  const nQuiz = l.screens.filter((s) => s.phase === 'quiz').length;
  const nEx = l.screens.filter((s) => GRADED.has(s.type) || ['speak', 'reply', 'task'].includes(s.type)).length; // anche quelli a voce e il compito
  const st = savedProgress(p, id, 'full');
  const at = st ? stageInfo(l, st) : null;
  const won = quarters(p, id);
  const stQuiz = savedProgress(p, id, 'quiz');
  const stErr = savedProgress(p, id, 'errors');
  const nErr = (p.lastErrors[id] || []).length;
  const again = st ? null : retakeOf(p, id);
  const hasTask = l.screens.some((s) => s.type === 'task') && (rec || p.retake[id] || p.tasks[id]);
  const unit = S.unitOf[id].unit;
  const best = [rec ? `${rec.best}% al primo colpo` : null, quizBest != null && !again ? `quiz ${quizBest}%` : null, rec ? (rec.times === 1 ? 'fatta 1 volta' : `fatta ${rec.times} volte`) : null].filter(Boolean).join('\u00a0· ');
  const body = h('section', { class: 'screen' },
    h('div', { class: 'sc flat' },
      h('p', { class: 'kicker es', lang: 'es' }, unit.plaque || unit.title),
      h('h1', {}, l.title),
      l.subtitle ? h('p', {}, l.subtitle) : null,
      again ? h('p', { class: 'resume-line' }, h('b', {}, `Quiz: ${again.ok} su ${again.total}. Per il timbro ne servono ${passOf(again.total)}.`)) : null,
      st ? h('p', { class: 'resume-line' }, h('b', {}, `Eri alla tappa ${at.now + 1} di ${at.total}: ${at.title}.`)) : null,
      st ? segBar(at.seg) : null),
    h('div', { class: 'op long' },
      h('p', { class: 'goal-line' }, l.goal),
      h('p', { class: 'muted small' }, `Circa ${l.minutes} minuti, ${nEx} esercizi, ${newWords(l)} parole e frasi nuove.`),
      h('ol', { class: 'stages' }, stagesOf(l).map((t, k) => {
        const ok = st ? at.seg[k] === 1 : k < won;
        return h('li', { class: ok ? 'ok' : '' }, h('span', { class: 'st-n' }, ok ? icon('check') : String(k + 1)), h('span', {}, t.title, ok ? h('span', { class: 'sr' }, ' (fatta)') : null));
      })),
      best ? h('div', { class: 'best' }, rec ? starsEl(rec.stars) : null, h('span', {}, best)) : null,
      h('div', { class: 'rows' },
        st || again ? rowLink({ ic: 'replay', title: 'Ricomincia da capo', action: 'restart', onclick: () => startLesson(l, 'full') }) : null,
        nQuiz ? rowLink({ ic: 'quiz', title: 'Solo il quiz finale', sub: stQuiz ? `Lasciato alla ${stQuiz.pos + 1} di ${stQuiz.total}` : `${nQuiz} domande`, action: 'quiz', onclick: () => startLesson(l, 'quiz', { resume: !!stQuiz }) }) : null,
        hasTask ? rowLink({ ic: 'talk', title: 'Il compito', sub: p.tasks[id] ? 'Scritto: lo rileggi e lo copi' : 'Da scrivere: 4 o 5 frasi', action: 'task', onclick: () => startLesson(l, 'task') }) : null,
        nErr && !again ? rowLink({ ic: 'replay', title: 'Rifai solo gli errori', sub: nErr === 1 ? '1 esercizio' : `${nErr} esercizi`, action: 'errors', onclick: () => startLesson(l, 'errors', { resume: !!stErr }) }) : null)));
  const main = st
    ? h('button', { type: 'button', class: 'btn primary', 'data-action': 'resume', onclick: () => startLesson(l, 'full', { resume: true }) }, 'Riprendi da dove eri')
    : again ? h('button', { type: 'button', class: 'btn primary', 'data-action': 'retake', onclick: () => startLesson(l, 'retake', { resume: true }) }, againText(again.wrong.length))
    : h('button', { type: 'button', class: 'btn primary', 'data-action': 'start', onclick: () => startLesson(l, 'full') }, rec ? 'Rifai la lezione' : 'Inizia la lezione');
  const frame = studyFrame({
    cls: 'intro',
    top: [h('a', { href: '#/biblioteca', class: 'icon-btn', 'aria-label': 'Indietro' }, icon('back')), h('p', { class: 'top-title' }, `Lezione ${lessonNumber(id)}`)],
    body,
    foot: h('footer', { class: 'lesson-foot' }, main),
  });
  setTop(true);
  root.replaceChildren(frame);
  frame.checkMore();
}

/** Dalla home: riprende subito la lezione dal punto salvato. */
function resumeLesson(id, mode) {
  const l = S.lessons[id];
  if (!l) return go('#/biblioteca');
  if (!savedProgress(profile(), id, mode) && !(mode === 'retake' && retakeOf(profile(), id))) return viewLessonIntro(id);
  startLesson(l, mode, { resume: true });
}

function startLesson(l, mode = 'full', opts = {}) {
  const p = profile();
  const key = progKey(l.id, mode);
  playLesson(root, l, {
    profile: p,
    settings: p.settings,
    mode,
    only: mode === 'errors' ? opts.only || p.lastErrors[l.id] || [] : mode === 'retake' ? p.retake[l.id].wrong : mode === 'task' ? l.screens.flatMap((s, i) => (s.type === 'task' ? [i] : [])) : null,
    task: p.tasks[l.id] || '',
    onTask: (text) => {
      if (text) p.tasks[l.id] = text;
      else delete p.tasks[l.id];
      persist();
    },
    resume: opts.resume ? savedProgress(p, l.id, mode) : null,
    number: lessonNumber(l.id),
    onExit: () => go(`#/lezione/${l.id}`),
    onPause: () => go('#/'),
    // Dopo ogni schermata: il punto in cui si è arrivati resta salvato, anche se l'app si chiude.
    onSave: (state) => {
      if (mode === 'task') return; // il testo del compito si salva da solo, non c'è un punto da cui riprendere
      if (state) {
        p.progress[key] = state;
        if (mode === 'full') p.tappe[l.id] = Math.max(p.tappe[l.id] || 0, stageInfo(l, state).done);
        if (p.streak.last !== todayKey()) markStudy(p);
      } else {
        delete p.progress[key];
      }
      persist();
    },
    // I punti si contano subito, risposta per risposta: chi riprende non li perde e non li prende due volte.
    onXP: (n) => addXP(p, n),
    onFinish: (res) => {
      if (mode === 'task') return go(`#/lezione/${l.id}`);
      viewResult(l, res, mode === 'full' ? completeLesson(l, res) : completeOther(l, res));
    },
  });
}

function saveQuiz(p, l, res) {
  if (!res.quiz) return;
  const pct = Math.round((res.quiz.ok / res.quiz.total) * 100);
  p.quizBest[l.id] = Math.max(p.quizBest[l.id] ?? 0, pct);
}

/** Il timbro intero: la lezione è completata. */
function giveStamp(p, l, { score, stars }) {
  const prev = p.lessons[l.id] || { best: 0, stars: 0, times: 0 };
  p.lessons[l.id] = { best: Math.max(prev.best, score), stars: Math.max(prev.stars, stars), times: prev.times + 1, first: prev.first || prev.last || todayKey(), last: todayKey() };
  p.tappe[l.id] = stagesOf(l).length;
  delete p.retake[l.id];
  delete p.progress[progKey(l.id, 'retake')];
}

/**
 * Fine di una lezione intera. Il timbro arriva con almeno 7 risposte giuste su 10 nel quiz; sotto, restano da rifare
 * le domande sbagliate. Chi il timbro ce l'ha già non lo perde. Restituisce { added: parole nuove, won: timbro }.
 */
function completeLesson(l, res) {
  const p = profile();
  const won = !!p.lessons[l.id] || !res.quiz || res.quiz.ok >= passOf(res.quiz.total);
  delete p.progress[progKey(l.id, 'retake')];
  if (won) giveStamp(p, l, res);
  else p.retake[l.id] = { sig: S.sig[l.id], ok: res.quiz.ok, total: res.quiz.total, wrong: res.quiz.wrong, score: res.score, stars: Math.min(2, res.stars) };
  saveQuiz(p, l, res);
  p.lastErrors[l.id] = res.wrong || [];
  const due = nextMidnight();
  let added = 0;
  for (const v of l.vocab) {
    const data = { es: tpl(v.es, p), it: tpl(v.it, p), note: v.note ? tpl(v.note, p) : '', lesson: l.id };
    if (srs.addCard(p, `${v.id}|r`, { ...data, dir: 'r' }, due)) added++;
    srs.addCard(p, `${v.id}|w`, { ...data, dir: 'w' }, due);
  }
  // Le forme del verbo si scrivono e basta: dall'italiano allo spagnolo, accento compreso.
  for (const v of l.verbs || []) {
    if (srs.addCard(p, `${v.id}|w`, { es: v.es, it: v.it, note: v.note || '', alt: v.alt || [], strict: true, lesson: l.id, dir: 'w' }, due)) added++;
  }
  for (const s of l.screens.filter((x) => x.type === 'window')) {
    for (const ph of s.phrases) {
      if (srs.addCard(p, `${ph.id}|r`, { dir: 'r', es: plain(tpl(ph.es, p)), it: tpl(ph.it, p), note: tpl(ph.uso, p), lesson: l.id }, due)) added++;
    }
  }
  markStudy(p);
  persist();
  return { added, won };
}

/** Fine di «Solo il quiz», di «Rifai solo gli errori» o delle domande da rifare per il timbro. */
function completeOther(l, res) {
  const p = profile();
  const r = retakeOf(p, l.id);
  let won = false;
  if (res.mode === 'quiz') saveQuiz(p, l, res);
  if (r && res.mode !== 'errors') {
    // Con il quiz rifatto da capo conta il risultato migliore; con le sole sbagliate, quelle giuste si aggiungono.
    const wrong = res.mode === 'quiz' ? res.quiz.wrong : res.wrong;
    if (wrong.length < r.wrong.length) Object.assign(r, { wrong, ok: r.total - wrong.length });
    won = r.ok >= passOf(r.total);
    if (won) giveStamp(p, l, r);
  }
  if (res.mode === 'retake') {
    const wrong = new Set(res.wrong);
    const redone = new Set(l.screens.flatMap((s, i) => (s.phase === 'quiz' ? [i] : [])));
    p.lastErrors[l.id] = (p.lastErrors[l.id] || []).filter((i) => !redone.has(i) || wrong.has(i));
  } else p.lastErrors[l.id] = res.wrong || [];
  markStudy(p);
  persist();
  return { added: 0, won };
}

/** La foto del posto scoperto, con il nome e l'autore. */
function placeEl(pl, stamp) {
  const img = h('img', { src: placeSrc(pl), alt: `${pl.name}, ${pl.city}`, style: `object-position:${pl.focus || '50% 50%'}` });
  return h('div', { class: 'place' }, img, stamp,
    h('div', { class: 'cap' }, h('h2', { class: 'es', lang: 'es' }, pl.name), h('p', {}, `${pl.city}\u00a0· Foto: ${pl.author}, ${pl.licence}`)));
}
const placeSrc = (pl) => (typeof window !== 'undefined' && window.__PASO_IMG && window.__PASO_IMG[pl.img]) || pl.img;

function viewResult(l, res, { added, won }) {
  const mode = res.mode;
  const full = mode === 'full';
  const r = retakeOf(profile(), l.id); // il timbro non c'è ancora: mancano risposte giuste nel quiz
  const short = r && mode !== 'errors';
  const nWrong = (res.wrong || []).length;
  const n = lessonNumber(l.id);
  const pl = won ? S.places[l.id] : null;
  const stat = (v, k) => h('div', {}, h('b', {}, v), k);
  const p = profile();
  const stars = won ? p.lessons[l.id].stars : res.stars;
  const title = won ? `Lezione ${n} completata` : short ? `Nel quiz hai ${r.ok} su ${r.total}` : { quiz: 'Quiz finito', errors: 'Errori rifatti' }[mode];
  const grade = gradeOf(p);
  const newGrade = grade.i > gradeOf(p, (p.xp || 0) - res.xp).i;
  const extra = [full && res.quiz ? `Quiz ${res.quiz.ok} su ${res.quiz.total}` : null, `+${res.xp} punti`, res.bestCombo >= 5 ? `${res.bestCombo} di fila` : null].filter(Boolean).join('\u00a0· ');
  const text = short ? `Per il timbro servono ${passOf(r.total)} risposte giuste. Non rifai tutta la lezione, solo ${r.wrong.length === 1 ? 'la domanda sbagliata' : `le ${r.wrong.length} domande sbagliate`}.`
    : won ? l.goal.replace(/^Alla fine /, 'Ora ')
    : mode === 'quiz' ? (nWrong ? 'Puoi rifare solo le domande sbagliate, oppure tutto il quiz.' : 'Tutte giuste. Questa lezione la sai.')
      : nWrong ? 'Qualcuno è ancora da rivedere. Riprovaci quando vuoi.' : 'Li hai corretti tutti.';
  const body = h('section', { class: 'screen result', dataset: { view: 'result', stars: String(stars), won: won ? '1' : '' } },
    pl ? [placeEl(pl, stampEl(n, stars)), flag()] : h('div', { class: 'sc' }, h('p', { class: 'kicker' }, `Lezione ${n}\u00a0· ${l.title}`), h('h1', {}, title), short ? partStampEl(n, quarters(p, l.id)) : starsEl(stars, 'big')),
    h('div', { class: 'end-txt' },
      pl ? h('h1', {}, title) : null,
      h('p', {}, text),
      h('div', { class: 'nums' },
        stat(`${res.ok} su ${res.total}`, 'giuste al primo colpo'),
        full && added ? stat(String(added), 'parole e frasi nuove, da domani nel ripasso') : null),
      h('p', { class: 'muted small' }, extra),
      newGrade ? h('p', {}, h('span', { class: 'gold' }, `Nuovo grado: ${grade.name}`)) : null));
  const foot = h('footer', { class: 'lesson-foot end' },
    short ? h('button', { type: 'button', class: 'btn primary', 'data-action': 'retake', onclick: () => startLesson(l, 'retake') }, againText(r.wrong.length))
      : h('a', { class: 'btn primary', href: '#/', 'data-action': 'home' }, 'Avanti'),
    h('div', { class: 'links' },
      short ? h('a', { class: 'link', href: '#/', 'data-action': 'home' }, 'Basta per oggi')
        : nWrong && mode !== 'retake' ? h('button', { type: 'button', class: 'link', 'data-action': 'errors', onclick: () => startLesson(l, 'errors', { only: res.wrong }) }, nWrong === 1 ? 'Rifai l\'errore (1)' : `Rifai gli errori (${nWrong})`) : null,
      h('button', { type: 'button', class: 'link', 'data-action': 'repeat', onclick: () => startLesson(l, mode === 'quiz' && !won ? 'quiz' : 'full') }, mode === 'quiz' && !won ? 'Rifai il quiz' : 'Ripeti la lezione')));
  const frame = studyFrame({ cls: 'end' + (pl ? ' with-place' : ''), body, foot });
  setTop(!pl);
  root.replaceChildren(frame);
  frame.checkMore();
  sfx.finish();
}

// ---------- Kit del viaggiatore (fuori dal cammino, sempre a portata) ----------

const kitSay = () => (S.kit ? S.kit.sections.flatMap((s) => s.say || []) : []);
const kitHear = () => (S.kit ? S.kit.sections.flatMap((s) => s.hear || []) : []);


/** Due tasti di ascolto (normale e piano), solo se la frase ha la registrazione. */
function kitListen(es, who) {
  if (!audio.canSay(es)) return null;
  return h('span', { class: 'kit-btns' }, sayBtn(es, { who }), sayBtn(es, { who, slow: true }));
}

function kitSayCard(x) {
  return h('article', { class: 'kit-card', dataset: { kit: x.id } },
    h('div', { class: 'kit-es' }, esText(x.es), kitListen(x.es, 'me')),
    h('p', { class: 'kit-pron' }, x.pron),
    h('p', { class: 'kit-it' }, x.it),
    x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null);
}

function kitHearCard(x) {
  const r = x.risposta;
  return h('article', { class: 'kit-card hear', dataset: { kit: x.id } },
    h('div', { class: 'kit-es' }, esText(x.es), kitListen(x.es)),
    h('p', { class: 'kit-pron' }, x.pron),
    h('p', { class: 'kit-it' }, x.it),
    x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null,
    r
      ? h('div', { class: 'kit-reply' },
          h('p', { class: 'kit-reply-lbl' }, 'Tu rispondi'),
          h('div', { class: 'kit-es' }, esText(r.es), kitListen(r.es, 'me')),
          h('p', { class: 'kit-it' }, r.it))
      : null);
}

function viewKit() {
  const K = S.kit;
  if (!K) return go('#/');
  const parts = K.sections.map((s) => ({ id: s.id, title: s.title }));
  if (K.traps) parts.push({ id: 'trappole', title: K.traps.title });
  const nav = h('nav', { class: 'kit-nav', 'aria-label': 'Situazioni' },
    parts.map((s) => h('button', { type: 'button', class: 'chip-btn', onclick: () => {
      const el = document.getElementById(`kit-${s.id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } }, s.title)));
  const sections = K.sections.map((s) =>
    h('section', { class: 'kit-sec', id: `kit-${s.id}` },
      h('h2', {}, s.title),
      (s.say || []).length ? [h('p', { class: 'kit-sub' }, 'Tu dici'), s.say.map(kitSayCard)] : null,
      (s.hear || []).length ? [h('p', { class: 'kit-sub hear' }, 'Ti dicono'), s.hear.map(kitHearCard)] : null));
  const traps = K.traps
    ? h('section', { class: 'kit-sec', id: 'kit-trappole' },
        h('h2', {}, K.traps.title),
        h('p', { class: 'muted' }, K.traps.intro),
        K.traps.items.map((x) => h('article', { class: 'kit-card trap', dataset: { kit: x.id } },
          h('div', { class: 'kit-es' }, esText(x.es), kitListen(x.es)),
          h('p', { class: 'kit-it' }, '= ', x.it),
          x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null)))
    : null;
  root.replaceChildren(
    h('div', { class: 'page kit-page' },
      topBar(K.title),
      h('p', { class: 'kit-sub-title' }, K.subtitle),
      h('p', {}, K.intro),
      h('a', { class: 'btn primary', href: '#/kit/allenati', 'data-action': 'kit-practice' }, 'Allenati'),
      nav,
      h('details', { class: 'kit-legend' },
        h('summary', {}, icon('plus'), 'Come si legge la pronuncia'),
        K.legend.map((l) => h('p', {}, rich(l)))),
      sections,
      traps,
      h('section', { class: 'kit-sources' },
        h('h2', {}, 'Da dove vengono queste frasi'),
        K.sources.map((x) => h('p', { class: 'muted small' }, x)))));
}

/**
 * Allenati con il kit, quante volte vuoi.
 * «Cosa dico io»: vedi l'italiano, lo dici ad alta voce, poi controlli. «Cosa mi dicono»: ascolti e provi a capire.
 */
function viewKitPractice(deck = null, only = null) {
  const K = S.kit;
  if (!K) return go('#/');
  const p = profile();
  if (!deck) {
    root.replaceChildren(h('div', { class: 'page kit-practice' },
      topBar('Allenati con il kit', '#/kit'),
      h('div', { class: 'rows' },
        rowLink({ ic: 'talk', title: `Cosa dico io\u00a0· ${kitSay().length}`, sub: 'Leggi la frase in italiano, la dici in spagnolo ad alta voce, poi controlli e ascolti.', action: 'deck-say', onclick: () => viewKitPractice('say') }),
        rowLink({ ic: 'speaker', title: `Cosa mi dicono\u00a0· ${kitHear().length}`, sub: 'Ascolti un cameriere o un commesso e provi a capire, poi controlli.', action: 'deck-hear', onclick: () => viewKitPractice('hear') }))));
    return;
  }
  const all = deck === 'say' ? kitSay() : kitHear();
  const cards = shuffle(only ? all.filter((x) => only.includes(x.id)) : all.slice());
  const missed = [];
  let i = 0;

  function grade(knew) {
    if (!knew) missed.push(cards[i].id);
    if (p.streak.last !== todayKey()) markStudy(p);
    addXP(p, XP.review);
    persist();
    i++;
    show();
  }

  function show() {
    audio.stop();
    window.scrollTo(0, 0);
    if (i >= cards.length) return done();
    const x = cards[i];
    const isSay = deck === 'say';
    const answer = h('div', { class: 'kit-answer', hidden: true },
      h('div', { class: 'kit-es big' }, esText(x.es), kitListen(x.es, isSay ? 'me' : undefined)),
      isSay
        ? [h('p', { class: 'kit-pron' }, x.pron), x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null]
        : [h('p', { class: 'kit-it' }, x.it),
            x.risposta ? h('div', { class: 'kit-reply' }, h('p', { class: 'kit-reply-lbl' }, 'Tu rispondi'),
              h('div', { class: 'kit-es' }, esText(x.risposta.es), kitListen(x.risposta.es, 'me')), h('p', { class: 'kit-it' }, x.risposta.it)) : null]);
    const front = isSay
      ? [h('p', { class: 'kicker' }, 'Come si dice in spagnolo?'), h('h1', {}, x.it), h('p', { class: 'muted small' }, 'Dilla ad alta voce, poi tocca Mostra.')]
      : [h('p', { class: 'kicker' }, 'Cosa ti hanno detto?'), audio.canSay(x.es) ? h('div', { class: 'listen-btns' }, sayBtn(x.es, { label: 'Ascolta' }), sayBtn(x.es, { slow: true, label: 'Più piano' })) : esText(x.es, 'p', 'big-es'),
          h('p', { class: 'muted small' }, 'Ascolta anche più volte, poi tocca Mostra.')];
    const grades = h('div', { class: 'grades', hidden: true },
      h('button', { type: 'button', class: 'btn secondary', 'data-action': 'kit-again', onclick: () => grade(false) }, 'Da rivedere'),
      h('button', { type: 'button', class: 'btn primary', 'data-action': 'kit-knew', onclick: () => grade(true) }, isSay ? 'La sapevo' : 'Avevo capito'));
    const reveal = h('button', { type: 'button', class: 'btn primary', 'data-action': 'kit-show', onclick: () => {
      reveal.hidden = true;
      grades.hidden = false;
      answer.hidden = false;
      frame.checkMore();
      if (isSay && audio.canSay(x.es)) audio.say(x.es, { who: 'me' });
    } }, 'Mostra');
    const frame = studyFrame({
      cls: 'kit-flash', data: { kit: x.id, deck },
      top: [exitBtn(() => go('#/kit')), segBar([i / cards.length]), h('span', { class: 'count' }, `${i + 1} di ${cards.length}`)],
      body: h('section', { class: 'screen' }, h('div', { class: 'sc' }, front), h('div', { class: 'op long' }, answer)),
      foot: h('footer', { class: 'lesson-foot' }, reveal, grades),
    });
    setTop(true);
    root.replaceChildren(frame);
    if (!isSay && audio.canSay(x.es)) audio.say(x.es);
  }

  function done() {
    const ok = cards.length - missed.length;
    setTop(false);
    root.replaceChildren(h('div', { class: 'page kit-practice', dataset: { view: 'kit-result' } },
      topBar('Allenamento finito', '#/kit'),
      h('h1', { class: 'es', lang: 'es' }, ok === cards.length ? '¡Perfecto!' : '¡Muy bien!'),
      h('p', {}, `${deck === 'say' ? 'Sapevi' : 'Avevi capito'} ${ok} frasi su ${cards.length}.`),
      h('div', { class: 'stack' },
        missed.length ? h('button', { type: 'button', class: 'btn primary', 'data-action': 'kit-missed', onclick: () => viewKitPractice(deck, missed.slice()) }, missed.length === 1 ? 'Rivedi quella da rivedere' : `Rivedi le ${missed.length} da rivedere`) : null,
        h('button', { type: 'button', class: 'btn ' + (missed.length ? 'secondary' : 'primary'), 'data-action': 'kit-restart', onclick: () => viewKitPractice(deck) }, 'Ricomincia da capo'),
        h('a', { class: 'link', href: '#/kit' }, 'Torna al kit'))));
    sfx.finish();
  }

  show();
}

// ---------- Ripasso ----------

function viewReview() {
  const p = profile();
  if (!srs.available) return go('#/');
  // Una sola scheda per parola in ogni sessione: la scheda «leggi» non deve suggerire la «scrivi».
  // Prima le parole già viste (ripasso vero), poi quelle nuove.
  const seenItems = new Set();
  const cards = [
    ...shuffle(srs.dueList(p).filter((c) => c.fsrs.reps > 0)),
    ...shuffle(srs.dueList(p).filter((c) => c.fsrs.reps === 0)),
  ]
    .filter((c) => {
      const item = c.id.split('|')[0];
      if (seenItems.has(item)) return false;
      seenItems.add(item);
      return true;
    })
    .slice(0, REVIEW_MAX);
  if (!cards.length) {
    const nd = srs.nextDue(p);
    root.replaceChildren(
      h('div', { class: 'page with-tabs' },
        h('header', { class: 'page-head' }, h('h1', {}, 'Ripasso')),
        h('p', { class: 'lead' }, h('b', {}, nd ? 'Per oggi hai ripassato tutto.' : 'Qui non c\'è ancora niente.')),
        h('p', {}, nd ? `Il prossimo ripasso è ${formatDay(nd)}. Ogni parola torna quando stai per dimenticarla.` : 'Finisci una lezione: le sue parole arriveranno qui, al momento giusto per non dimenticarle.'),
        h('a', { class: 'btn primary', href: '#/' }, 'Torna alla home')),
      tabbar('review'));
    return;
  }
  let i = 0;
  let done = 0;
  let gained = 0;

  const show = () => {
    if (i >= cards.length) {
      markStudy(p);
      persist();
      setTop(false);
      root.replaceChildren(
        h('div', { class: 'page with-tabs', dataset: { view: 'review-done' } },
          h('header', { class: 'page-head' }, h('p', { class: 'kicker' }, 'Ripasso finito'), h('h1', { class: 'es', lang: 'es' }, '¡Muy bien!')),
          h('p', {}, `${done === 1 ? 'Hai ripassato 1 scheda' : `Hai ripassato ${done} schede`}: +${gained} punti.`),
          h('div', { class: 'stack' },
            h('a', { class: 'btn primary', href: '#/' }, 'Torna alla home'),
            srs.dueList(p).length ? h('button', { type: 'button', class: 'btn secondary', onclick: () => viewReview() }, 'Continua a ripassare') : null)),
        tabbar('review'));
      sfx.finish();
      return;
    }
    const c = cards[i];
    const rate = (rating) => {
      srs.grade(p, c.id, rating);
      done++;
      gained += XP.review;
      addXP(p, XP.review);
      i++;
      persist();
      show();
    };
    const mount = (scene, foot) => {
      const frame = studyFrame({
        cls: 'flash', data: { dir: c.dir, card: c.id },
        top: [exitBtn(() => go('#/'), 'Esci dal ripasso'), segBar([i / cards.length], 'Avanzamento del ripasso'), h('span', { class: 'count' }, `${i + 1} di ${cards.length}`)],
        body: h('section', { class: 'screen' + (c.dir === 'w' ? ' write' : '') }, h('div', { class: 'sc' }, scene)),
        foot: h('footer', { class: 'lesson-foot' }, foot),
      });
      setTop(true);
      root.replaceChildren(frame);
      frame.checkMore();
    };
    if (c.dir === 'w') {
      const answers = [...variants(c.es), ...(c.alt || [])];
      const input = writeInput('review-input', answers);
      const keys = h('div', { class: 'foot-keys' }, spanishKeys(input));
      const out = h('div', { class: 'feedback', hidden: true, role: 'status' });
      const btn = h('button', { type: 'button', class: 'btn primary', id: 'main-btn', disabled: true }, 'Controlla');
      let rating = null;
      let shownAt = 0;
      input.addEventListener('input', () => (btn.disabled = !input.value.trim()));
      // Invio vale «Controlla»; senza preventDefault farebbe anche «Avanti» e la correzione sparirebbe subito.
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        if (!btn.disabled) btn.click();
      });
      btn.addEventListener('click', (e) => {
        if (rating !== null) return e.detail === 0 && performance.now() - shownAt < 500 ? undefined : rate(rating);
        // Nei verbi l'accento conta: «estas» ed «esta» sono altre parole.
        const r = gradeAnswer(input.value, answers, { accents: !!c.strict });
        const good = r.result === 'ok' || r.result === 'accent';
        rating = r.result === 'ok' ? srs.RATING.good : r.result === 'accent' ? srs.RATING.hard : srs.RATING.again;
        shownAt = performance.now();
        input.disabled = true;
        input.blur();
        keys.replaceChildren();
        const tone = TONE[r.result] || TONE.wrong;
        input.classList.add(tone.field);
        if (r.result === 'ok') sfx.right();
        else if (!good) sfx.wrong();
        out.hidden = false;
        out.className = 'feedback ' + tone.box;
        btn.parentElement.classList.add(tone.foot);
        out.replaceChildren(
          h('div', { class: 'fb-head' },
            h('p', { class: 'fb-title' }, r.result === 'ok' ? 'Giusto' : r.result === 'accent' ? SOFT_TITLE : 'Da ripassare ancora'),
            audio.canSay(c.es) ? sayBtn(c.es, { cls: 'fb-say' }) : null),
          ...(r.result === 'ok' ? [] : [h('p', { class: 'fb-line' }, esText(c.es, 'span', 'fb-correct')), r.hint ? h('p', { class: 'fb-near' }, rich(r.hint)) : null].filter(Boolean)),
          ...(c.note ? [h('p', { class: 'fb-explain' }, c.note)] : []));
        btn.textContent = 'Avanti';
      });
      mount([h('h1', {}, 'Scrivi in spagnolo'), h('p', { class: 'it-big' }, c.it), input], [keys, out, btn]);
      setTimeout(() => input.focus({ preventScroll: true }), 50);
    } else {
      const meaning = h('div', { class: 'meaning-box', hidden: true }, h('p', { class: 'it-big' }, c.it), c.note ? h('p', { class: 'muted' }, c.note) : null);
      const grade = (key, label) => h('button', { type: 'button', class: 'btn secondary', dataset: { grade: key }, onclick: () => rate(srs.RATING[key]) }, label);
      const grades = h('div', { class: 'grades', hidden: true },
        h('p', { class: 'grades-q' }, 'Quanto bene lo sapevi?'),
        grade('again', 'Non lo sapevo'), grade('hard', 'Difficile'), grade('good', 'Bene'), grade('easy', 'Facile'));
      const reveal = h('button', { type: 'button', class: 'btn primary', id: 'main-btn', onclick: () => {
        meaning.hidden = false;
        reveal.hidden = true;
        grades.hidden = false;
      } }, 'Mostra il significato');
      mount([h('p', { class: 'kicker' }, 'Cosa vuol dire?'), esText(c.es, 'p', 'big-es'), audio.canSay(c.es) ? sayBtn(c.es, { label: 'Ascolta' }) : null, meaning], [reveal, grades]);
    }
  };
  show();
}

// ---------- Impostazioni ----------

function viewSettings() {
  const p = profile();
  const st = p.settings;
  const voices = speech.spanishVoices();

  const nameIn = h('input', { type: 'text', id: 'set-name', class: 'answer-input', value: p.name, maxlength: '20' });
  const genderSel = h('select', { class: 'select', id: 'set-gender' }, h('option', { value: 'm' }, 'Uomo (encantado)'), h('option', { value: 'f' }, 'Donna (encantada)'));
  genderSel.value = p.gender;
  const saveProfile = h('button', { type: 'button', class: 'btn secondary', onclick: () => {
    const n = store.niceName(nameIn.value);
    if (!n) return toast('Il nome non può essere vuoto.');
    nameIn.value = n;
    p.name = n;
    p.gender = genderSel.value;
    audio.setProfile(p);
    persist();
    toast('Profilo salvato.');
  } }, 'Salva profilo');

  const speedLbl = h('span', { class: 'num' }, `${Math.round((st.speed || 1) * 100)}%`);
  const speedIn = h('input', { type: 'range', id: 'set-speed', min: '0.7', max: '1.2', step: '0.05', value: String(st.speed || 1), 'aria-label': 'Velocità della voce' });
  speedIn.addEventListener('input', () => { st.speed = Number(speedIn.value); audio.setSpeed(st.speed); speedLbl.textContent = `${Math.round(st.speed * 100)}%`; });
  speedIn.addEventListener('change', persist);

  const testBtn = h('button', { type: 'button', class: 'btn secondary', 'data-action': 'test-voice', onclick: async (e) => {
    const b = e.currentTarget;
    b.classList.add('playing');
    await audio.say(tpl(SETTINGS_TEST, p), { who: 'me' });
    b.classList.remove('playing');
  } }, icon('speaker'), 'Prova la voce');

  let phoneVoice;
  if (voices.length) {
    const sel = h('select', { class: 'select', id: 'set-voice', 'aria-label': 'Voce del telefono' },
      h('option', { value: '' }, 'Automatica (Spagna)'),
      voices.map((v) => h('option', { value: v.voiceURI }, `${v.name} (${v.lang})`)),
    );
    sel.value = voices.some((v) => v.voiceURI === st.voiceURI) ? st.voiceURI : '';
    sel.addEventListener('change', () => { st.voiceURI = sel.value; persist(); });
    phoneVoice = h('div', {}, h('label', { class: 'lbl', for: 'set-voice' }, 'Voce del telefono, di riserva'), sel);
  } else {
    phoneVoice = h('p', { class: 'muted small' }, 'Il telefono non ha una voce spagnola, ma non serve: tutte le frasi delle lezioni sono registrate.');
  }

  const sounds = h('input', { type: 'checkbox', id: 'set-sounds' });
  sounds.checked = st.sounds !== false;
  sounds.addEventListener('change', () => { st.sounds = sounds.checked; sfx.setEnabled(st.sounds); persist(); });
  const showTr = h('input', { type: 'checkbox', id: 'set-showtr' });
  showTr.checked = !!st.showTr;
  showTr.addEventListener('change', () => { st.showTr = showTr.checked; persist(); });
  const goalSel = h('select', { class: 'select', id: 'set-goal' }, GOALS.map(([g, what]) => h('option', { value: String(g) }, `${g} punti\u00a0· ${what}`)));
  goalSel.value = String(st.goal || 300);
  goalSel.addEventListener('change', () => { st.goal = Number(goalSel.value); persist(); });

  const fileIn = h('input', { type: 'file', id: 'set-restore', accept: 'application/json,.json', hidden: true });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files && fileIn.files[0];
    if (!f) return;
    try {
      const db = store.parseBackup(await f.text());
      confirmBox('Ripristinare questa copia?', 'I progressi attuali su questo telefono verranno sostituiti da quelli del file.', 'Ripristina', () => {
        S.db = db;
        persist();
        toast('Copia ripristinata.');
        go('#/profili');
      });
    } catch (err) {
      toast(String(err.message || 'File non valido.'));
    }
    fileIn.value = '';
  });

  root.replaceChildren(
    h('div', { class: 'page settings' },
      topBar('Impostazioni'),
      h('section', { class: 'card' }, h('h2', {}, 'Profilo'),
        h('label', { class: 'lbl', for: 'set-name' }, 'Nome'), nameIn,
        h('label', { class: 'lbl', for: 'set-gender' }, 'Per le frasi'), genderSel, saveProfile),
      h('section', { class: 'card' }, h('h2', {}, 'Voce'),
        h('p', {}, `${audio.count()} frasi registrate con voci di Spagna. Le tue frasi le dice una voce da ${p.gender === 'f' ? 'donna' : 'uomo'}, come hai scelto nel profilo.`),
        testBtn,
        h('label', { class: 'lbl', for: 'set-speed' }, 'Velocità ', speedLbl), speedIn,
        phoneVoice),
      h('section', { class: 'card' }, h('h2', {}, 'Esercizi'),
        h('label', { class: 'lbl', for: 'set-goal' }, 'Obiettivo del giorno'), goalSel,
        h('label', { class: 'check', for: 'set-sounds' }, sounds, ' Suoni quando rispondi'),
        h('label', { class: 'check', for: 'set-showtr' }, showTr, ' Mostra subito le traduzioni nelle letture'),
        h('p', { class: 'muted small' }, 'Consiglio: lasciale nascoste. Prima prova a capire da solo, poi tocca la frase.')),
      h('section', { class: 'card' }, h('h2', {}, 'Microfono'),
        h('p', {}, speech.hasASR() ? 'Disponibile: negli esercizi «Parla» il telefono ti ascolta e ti dice cosa ha capito.' : 'Non disponibile qui: negli esercizi «Parla» leggi ad alta voce e ti confronti con il modello.')),
      EMBEDDED
        ? h('section', { class: 'card' }, h('h2', {}, 'Copia di sicurezza'),
            h('p', { class: 'muted' }, 'Questa è la versione di prova: i progressi restano in questo browser, ma qui la copia di sicurezza non si può salvare. Arriverà con l\'app installata sul telefono.'))
        : h('section', { class: 'card' }, h('h2', {}, 'Copia di sicurezza'),
            h('p', { class: 'muted' }, 'I progressi restano su questo telefono. Salva una copia ogni tanto, e sempre prima di cambiare telefono.'),
            h('div', { class: 'row start' },
              h('button', { type: 'button', class: 'btn secondary', 'data-action': 'export', onclick: exportBackup }, 'Salva una copia'),
              h('button', { type: 'button', class: 'btn secondary', onclick: () => fileIn.click() }, 'Ripristina da una copia')),
            fileIn),
      h('section', { class: 'card' }, h('h2', {}, 'Ricominciare'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => confirmBox(`Azzerare i progressi di ${p.name}?`, 'Lezioni fatte, ripasso, timbri, punti e giorni di studio tornano a zero. Non si può annullare.', 'Azzera', () => {
          S.db.profiles[p.id] = store.emptyProfile(p.id, p.name, p.gender);
          S.db.profiles[p.id].settings = { ...st };
          persist();
          toast('Progressi azzerati.');
          go('#/');
        }, true) }, `Azzera i progressi di ${p.name}`)),
      h('section', { class: 'card' }, h('h2', {}, 'Le foto'),
        h('p', { class: 'muted small' }, 'Da Wikimedia Commons, con licenza libera. Ritagliate per lo schermo del telefono.'),
        Object.values(S.places).map((x) => h('p', { class: 'small' }, `${x.name}: `, h('a', { href: x.source, target: '_blank', rel: 'noopener' }, x.author), ', ', h('a', { href: x.licenceUrl, target: '_blank', rel: 'noopener' }, x.licence)))),
      h('p', { class: 'muted small' }, `Paso a paso ${VERSION}\u00a0· spagnolo da zero per italiani`),
    ),
  );
}

function exportBackup() {
  try {
    const blob = new Blob([JSON.stringify(S.db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `paso-a-paso-copia-${todayKey()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Copia salvata nei download.');
  } catch {
    toast('Non riesco a salvare la copia su questo telefono.');
  }
}

boot();
