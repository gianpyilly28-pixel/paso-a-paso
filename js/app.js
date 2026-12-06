// Paso a paso: schermate principali (profili, home, cammino, lezione, ripasso, impostazioni).

import { h, rich, plain, tpl, shuffle, todayKey, dayKeyOffset, dayNumber, nextMidnight, formatDay } from './util.js';
import * as store from './store.js';
import * as speech from './speech.js';
import * as audio from './audio.js';
import * as sfx from './sfx.js';
import * as srs from './srs.js';
import { checkAnswer, variants } from './check.js';
import { playLesson, sayBtn, spanishKeys, phraseCard, PHASES, XP, lessonSig } from './lesson.js';
import { icon } from './icons.js';

const VERSION = '0.3.4';
const REVIEW_MAX = 20;
// Una lezione dà circa 300-400 punti, un ripasso completo (20 schede) 100.
const GOALS = [150, 300, 500];
const GRADED_TYPES = new Set(['choose', 'listen_choose', 'match', 'fill', 'order', 'translate', 'dictation']);
const SETTINGS_TEST = '¡Hola! Me llamo {nome}. Bienvenid{o/a} a Valencia.';
const root = document.getElementById('app');
const S = { db: null, course: null, lessons: {}, sig: {}, order: [], pool: [], unitOf: {}, kit: null };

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

function streakNow(p) {
  const last = p.streak.last;
  return last === todayKey() || last === dayKeyOffset(-1) ? p.streak.count : 0;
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

function nextLessonId(p) {
  return S.order.find((id) => !p.lessons[id]) || null;
}

function lessonNumber(id) {
  return S.order.indexOf(id) + 1;
}

function avatar(p, size = '') {
  const tone = p.gender === 'f' ? 'naranja' : 'cobalt';
  return h('span', { class: `avatar ${tone} ${size}`, 'aria-hidden': 'true' }, p.name.slice(0, 1).toUpperCase());
}

function plaque(unit, small = false) {
  return h('div', { class: 'plaque' + (small ? ' sm' : '') },
    h('span', { class: 'plaque-name', lang: 'es' }, unit.plaque || unit.title),
    small ? null : h('span', { class: 'plaque-sub' }, unit.title));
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

function tabbar(active) {
  const p = profile();
  const due = p && srs.available ? srs.dueList(p).length : 0;
  const items = [
    ['home', '#/', 'Home', 'home', null],
    ['path', '#/biblioteca', 'Cammino', 'path', 'library'],
    ['review', '#/ripasso', 'Ripasso', 'cards', null],
    ...(S.kit ? [['kit', '#/kit', 'Viaggio', 'suitcase', 'kit-tab']] : []),
    ['settings', '#/impostazioni', 'Impostazioni', 'sliders', 'settings'],
  ];
  return h('nav', { class: 'tabbar', 'aria-label': 'Sezioni dell\'app' },
    h('div', { class: 'tabbar-inner' },
      items.map(([k, href, label, ic, action]) =>
        h('a', { href, class: 'tab' + (k === active ? ' on' : ''), 'aria-current': k === active ? 'page' : null, 'data-tab': k, 'data-action': action },
          h('span', { class: 'tab-ic' }, icon(ic), k === 'review' && due ? h('span', { class: 'badge' }, String(Math.min(due, 99))) : null),
          h('span', { class: 'tab-lbl' }, label)))));
}

function goalRing(done, goal) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, done / goal));
  const ring = h('span', { class: 'ring' + (f === 0 ? ' empty' : ''), 'aria-hidden': 'true' });
  // Solo numeri calcolati qui: nessun dato dell'utente nell'SVG.
  ring.innerHTML = `<svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="${r}" class="ring-bg"/><circle cx="32" cy="32" r="${r}" class="ring-fg" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/></svg>`;
  ring.append(h('span', { class: 'ring-num' }, String(done)));
  const reached = done >= goal;
  return h('div', { class: 'goal' + (reached ? ' reached' : '') }, ring,
    h('div', { class: 'goal-txt' },
      h('strong', {}, reached ? 'Obiettivo raggiunto' : 'Obiettivo di oggi'),
      h('span', {}, reached ? `${done} punti oggi. ¡Olé!` : `${done} di ${goal} punti`)));
}

// ---------- Router ----------

function render() {
  audio.stop();
  document.querySelectorAll('.modal, .confetti').forEach((m) => m.remove());
  const [, view = '', arg = '', extra = ''] = (location.hash || '#/').split('/');
  const p = profile();
  if (p) {
    audio.setProfile(p);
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
    case 'impostazioni': return viewSettings();
    default: return viewHome();
  }
}

// ---------- Profili ----------

function viewProfiles() {
  const list = Object.values(S.db.profiles).map((p) => {
    const done = Object.keys(p.lessons).length;
    const st = streakNow(p);
    return h('button', { type: 'button', class: 'profile-btn', dataset: { profile: p.id }, onclick: () => { S.db.current = p.id; persist(); go('#/'); } },
      avatar(p, 'lg'),
      h('span', { class: 'profile-txt' },
        h('span', { class: 'profile-name' }, p.name),
        h('span', { class: 'muted small' }, done === 1 ? '1 lezione fatta' : `${done} lezioni fatte`, st ? ` · ${st} ${st === 1 ? 'giorno' : 'giorni'} di fila` : '')),
      icon('back', 'chev'),
    );
  });
  // Prima apertura: nessun profilo, quindi la domanda è subito aperta.
  const first = list.length === 0;
  const name = h('input', { type: 'text', id: 'new-name', class: 'answer-input', placeholder: 'Il tuo nome', maxlength: '20', autocomplete: 'off', autocapitalize: 'words' });
  // Uomo o donna: due tasti da toccare e nessuna scelta già fatta, così nessuno si ritrova la voce sbagliata.
  let gender = null;
  const genderBtns = [['m', 'Uomo', 'encantado, italiano'], ['f', 'Donna', 'encantada, italiana']].map(([v, label, ex]) =>
    h('button', { type: 'button', class: 'opt', dataset: { gender: v }, 'aria-pressed': 'false', onclick: () => {
      gender = v;
      genderBtns.forEach((b) => { const on = b.dataset.gender === v; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
    } }, h('span', { class: 'opt-text' }, h('strong', {}, label), h('span', { class: 'muted', lang: 'es' }, ` · ${ex}`))));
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
  const form = h('div', { class: 'card', hidden: !first, 'data-view': 'new-profile' },
    h('h2', {}, first ? 'Prima di iniziare' : 'Nuovo profilo'),
    h('label', { class: 'lbl', for: 'new-name' }, 'Come ti chiami?'), name,
    h('p', { class: 'lbl', id: 'new-gender-lbl' }, 'Sei un uomo o una donna?'),
    h('div', { class: 'options', role: 'group', 'aria-labelledby': 'new-gender-lbl' }, genderBtns),
    h('p', { class: 'muted small' }, 'Serve per le frasi che cambiano, come encantado ed encantada, e per la voce che dice le tue frasi.'),
    h('button', { type: 'button', class: 'btn primary', 'data-action': 'create-profile', onclick: create }, first ? 'Inizia' : 'Crea e inizia'),
  );
  root.replaceChildren(
    h('div', { class: 'page welcome' },
      h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, 'ñ'), h('span', { class: 'brand-name' }, 'Paso a paso')),
      h('h1', { class: 'welcome-title', lang: 'es' }, first ? '¡Hola!' : '¿Quién estudia hoy?'),
      h('p', { class: 'muted' }, first ? 'Spagnolo da zero, passo dopo passo, con le spiegazioni in italiano.' : 'Chi studia oggi?'),
      first ? null : h('div', { class: 'profiles' }, list),
      first ? null : h('button', { type: 'button', class: 'btn ghost', onclick: (e) => { form.hidden = false; e.currentTarget.hidden = true; name.focus(); } }, icon('plus'), 'Aggiungi un profilo'),
      form,
    ),
  );
}

// ---------- Home ----------

function viewHome() {
  const p = profile();
  const nextId = nextLessonId(p);
  const due = srs.available ? srs.dueList(p).length : 0;
  const st = streakNow(p);
  const goal = p.settings.goal || 300;
  const today = p.xpDays[todayKey()] || 0;
  let dateEs = '';
  try {
    dateEs = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    dateEs = dateEs.charAt(0).toUpperCase() + dateEs.slice(1); // «Viernes, 4 de diciembre»: maiuscola solo all'inizio
  } catch {
    dateEs = '';
  }

  const hero = h('header', { class: 'hero' },
    h('div', { class: 'hero-inner' },
      h('div', { class: 'hero-top' },
        h('p', { class: 'hero-date', lang: 'es' }, dateEs),
        h('a', { href: '#/profili', class: 'who-chip', 'aria-label': `Profilo di ${p.name}: cambia` }, avatar(p, 'sm'), h('span', {}, 'Cambia'))),
      h('h1', { class: 'hero-title' }, h('span', { lang: 'es' }, '¡Hola,'), ' ', p.name, '!'),
      h('div', { class: 'hero-stats' },
        goalRing(today, goal),
        h('div', { class: 'pills' },
          h('span', { class: 'pill streak' + (st ? '' : ' off'), title: 'Giorni di fila' }, icon('flame'), h('span', { class: 'num' }, String(st)), st === 1 ? ' giorno' : ' giorni'),
          h('span', { class: 'pill xp', title: 'Punti in tutto' }, icon('bolt'), h('span', { class: 'num' }, String(p.xp || 0)), ' punti'))),
    ),
  );

  let next;
  const half = latestProgress(p);
  if (half) {
    const l = S.lessons[half.id];
    const { st } = half;
    next = h('section', { class: 'card next resume' },
      plaque(S.unitOf[half.id].unit, true),
      h('p', { class: 'eyebrow' }, { quiz: 'Quiz lasciato a metà', errors: 'Errori lasciati a metà' }[half.mode] || 'Lezione lasciata a metà'),
      h('h2', {}, l.title),
      h('p', { class: 'muted' }, `Eri alla schermata ${st.pos + 1} di ${st.total}. Riprendi da lì.`),
      h('div', { class: 'resume-bar', 'aria-hidden': 'true' }, h('div', { class: 'resume-fill', style: `width:${Math.max(4, Math.round((st.pos / st.total) * 100))}%` })),
      h('a', { class: 'btn primary big', href: `#/lezione/${half.id}/riprendi${half.mode === 'full' ? '' : '-' + half.mode}`, 'data-action': 'resume' }, 'Riprendi'),
    );
  } else if (nextId) {
    const l = S.lessons[nextId];
    const started = Object.keys(p.lessons).length > 0;
    next = h('section', { class: 'card next' },
      plaque(S.unitOf[nextId].unit, true),
      h('p', { class: 'eyebrow' }, `Fermata ${lessonNumber(nextId)} di ${S.order.length} · ${l.level} · ${l.minutes} min`),
      h('h2', {}, l.title),
      h('p', { class: 'muted' }, l.goal),
      h('a', { class: 'btn primary big', href: `#/lezione/${nextId}`, 'data-action': 'continue' }, started ? 'Continua il cammino' : 'Inizia dalla prima lezione'),
    );
  } else {
    next = h('section', { class: 'card next' },
      h('p', { class: 'eyebrow' }, 'Tutte fatte'),
      h('h2', {}, 'Hai finito le lezioni pronte'),
      h('p', { class: 'muted' }, 'Le prossime sono in costruzione. Intanto ripassa, oppure rifai lezioni e quiz dal cammino.'),
      h('a', { class: 'btn primary big', href: '#/biblioteca' }, 'Apri il cammino'),
    );
  }

  let review;
  if (!srs.available) {
    review = h('section', { class: 'card review-teaser' }, h('div', {}, h('h2', {}, 'Ripasso'), h('p', { class: 'muted' }, 'Il ripasso non si è caricato. Riapri l\'app.')));
  } else if (due > 0) {
    review = h('section', { class: 'card review-teaser due' },
      h('span', { class: 'rt-num' }, String(due)),
      h('div', { class: 'rt-txt' }, h('h2', {}, 'Ripasso'), h('p', { class: 'muted' }, due === 1 ? '1 parola ti aspetta.' : `${due} parole ti aspettano.`)),
      h('a', { class: 'btn secondary', href: '#/ripasso', 'data-action': 'review' }, 'Ripassa'),
    );
  } else {
    const nd = srs.nextDue(p);
    review = h('section', { class: 'card review-teaser' },
      h('span', { class: 'rt-num calm' }, icon('check')),
      h('div', { class: 'rt-txt' }, h('h2', {}, 'Ripasso'),
        h('p', { class: 'muted' }, nd ? `Niente da ripassare adesso. Il prossimo è ${formatDay(nd)}.` : 'Le parole delle lezioni finite arriveranno qui, al momento giusto per non dimenticarle.')),
    );
  }

  root.replaceChildren(h('div', { class: 'page with-tabs home' }, hero, h('div', { class: 'home-body' }, next, kitTile(), review, finestrinaDelGiorno(p))), tabbar('home'));
}

function finestrinaDelGiorno(p) {
  if (!S.pool.length) return null;
  const item = S.pool[dayNumber() % S.pool.length];
  const id = `${item.id}|r`;
  const inDeck = !!p.cards[id];
  const add = h('button', { type: 'button', class: 'btn small secondary', disabled: inDeck, onclick: (e) => {
    srs.addCard(p, id, { dir: 'r', es: plain(T(item.es)), it: T(item.it), note: T(item.uso), lesson: 'finestrina' }, nextMidnight());
    persist();
    e.currentTarget.disabled = true;
    e.currentTarget.textContent = 'Nel ripasso';
  } }, inDeck ? 'Nel ripasso' : 'Aggiungi al ripasso');
  return h('section', { class: 'card daily' },
    h('p', { class: 'eyebrow', lang: 'es' }, 'La frase del día'),
    phraseCard(item, T, h('div', { class: 'daily-add' }, add)),
  );
}

// ---------- Il cammino ----------

function viewLibrary() {
  const p = profile();
  const nextId = nextLessonId(p);
  const levels = S.course.levels.map((lv) => {
    const ready = lv.units.some((u) => u.lessons.length);
    const units = lv.units.map((u) =>
      h('div', { class: 'unit' + (u.lessons.length ? '' : ' soon') },
        plaque(u),
        u.lessons.length
          ? h('ol', { class: 'stations' }, u.lessons.map((id) => station(p, id, nextId)))
          : h('p', { class: 'soon-note' }, 'In costruzione')));
    return h('section', { class: 'level' + (ready ? '' : ' later') },
      h('div', { class: 'level-head' },
        h('span', { class: 'level-badge' }, lv.id),
        h('div', {}, h('h2', {}, lv.name.split(' · ')[1] || lv.name), h('p', { class: 'muted small' }, lv.desc))),
      units.length ? units : h('p', { class: 'soon-note' }, 'In costruzione'));
  });
  root.replaceChildren(
    h('div', { class: 'page with-tabs' },
      h('header', { class: 'page-head' },
        h('p', { class: 'eyebrow' }, 'Dalla A1 a madrelingua'),
        h('h1', {}, 'Il cammino'),
        h('p', { class: 'muted' }, 'Ogni fermata è una lezione. Aprila e rifalla quante volte vuoi.')),
      levels),
    tabbar('path'));
}

function station(p, id, nextId) {
  const l = S.lessons[id];
  const rec = p.lessons[id];
  const state = rec ? 'done' : id === nextId ? 'current' : 'todo';
  return h('li', { class: 'station ' + state },
    h('a', { href: `#/lezione/${id}`, class: 'station-link', dataset: { lesson: id } },
      h('span', { class: 'dot', 'aria-hidden': 'true' }, rec ? icon('check') : String(lessonNumber(id))),
      h('span', { class: 'st-txt' },
        h('strong', {}, l.title),
        h('span', { class: 'muted small' }, l.subtitle || l.goal),
        savedProgress(p, id) ? h('span', { class: 'tag-next half' }, 'A metà') : rec ? starsEl(rec.stars, 'sm') : state === 'current' ? h('span', { class: 'tag-next' }, 'Prossima') : null)));
}

// ---------- Lezione ----------

function viewLessonIntro(id) {
  const p = profile();
  const l = S.lessons[id];
  if (!l) return go('#/biblioteca');
  const rec = p.lessons[id];
  const quizBest = p.quizBest[id];
  const phases = [...new Set(l.screens.map((s) => s.phase))].filter((ph) => PHASES[ph]);
  const nQuiz = l.screens.filter((s) => s.phase === 'quiz').length;
  const nEx = l.screens.filter((s) => GRADED_TYPES.has(s.type)).length;
  const st = savedProgress(p, id, 'full');
  const stQuiz = savedProgress(p, id, 'quiz');
  const stErr = savedProgress(p, id, 'errors');
  const nErr = (p.lastErrors[id] || []).length;
  root.replaceChildren(
    h('div', { class: 'page' },
      topBar(`Lezione ${lessonNumber(id)}`, '#/biblioteca'),
      h('section', { class: 'lesson-hero' },
        plaque(S.unitOf[id].unit, true),
        h('p', { class: 'eyebrow' }, `${l.level} · circa ${l.minutes} minuti · ${nEx} esercizi`),
        h('h2', { class: 'display' }, l.title),
        l.subtitle ? h('p', { class: 'lead' }, l.subtitle) : null),
      h('section', { class: 'card' },
        h('p', { class: 'goal-line' }, h('strong', {}, 'Obiettivo. '), l.goal),
        h('ol', { class: 'stepper', 'aria-label': 'Le tappe della lezione' }, phases.map((ph) => h('li', { class: 'step s-' + ph }, PHASES[ph]))),
        h('p', { class: 'muted small' }, `${l.vocab.length} parole e frasi nuove andranno nel ripasso.`)),
      rec || quizBest != null
        ? h('section', { class: 'card best' },
            rec ? starsEl(rec.stars) : null,
            h('div', { class: 'best-txt' },
              rec ? h('span', {}, `Lezione: ${rec.best}% al primo colpo`) : null,
              quizBest != null ? h('span', {}, `Quiz finale: ${quizBest}%`) : null,
              rec ? h('span', { class: 'muted small' }, rec.times === 1 ? 'Fatta 1 volta' : `Fatta ${rec.times} volte`) : null))
        : null,
      st
        ? h('section', { class: 'card resume' },
            h('p', { class: 'eyebrow' }, 'Lasciata a metà'),
            h('p', {}, `Eri alla schermata ${st.pos + 1} di ${st.total}.`),
            h('div', { class: 'resume-bar', 'aria-hidden': 'true' }, h('div', { class: 'resume-fill', style: `width:${Math.max(4, Math.round((st.pos / st.total) * 100))}%` })))
        : null,
      h('div', { class: 'stack' },
        st ? h('button', { type: 'button', class: 'btn primary big', 'data-action': 'resume', onclick: () => startLesson(l, 'full', { resume: true }) }, 'Riprendi da dove eri') : null,
        st
          ? h('button', { type: 'button', class: 'btn secondary big', 'data-action': 'restart', onclick: () => startLesson(l, 'full') }, icon('replay'), 'Ricomincia da capo')
          : h('button', { type: 'button', class: 'btn primary big', 'data-action': 'start', onclick: () => startLesson(l, 'full') }, rec ? 'Rifai la lezione' : 'Inizia la lezione'),
        nQuiz
          ? h('button', { type: 'button', class: 'btn secondary big', 'data-action': 'quiz', onclick: () => startLesson(l, 'quiz', { resume: !!stQuiz }) }, icon('trophy'),
              stQuiz ? `Riprendi il quiz · ${stQuiz.pos + 1} di ${stQuiz.total}` : `Solo il quiz finale · ${nQuiz} domande`)
          : null,
        nErr ? h('button', { type: 'button', class: 'btn ghost big', 'data-action': 'errors', onclick: () => startLesson(l, 'errors', { resume: !!stErr }) }, icon('replay'), `Rifai solo gli errori · ${nErr}`) : null),
    ),
  );
}

/** Dalla home: riprende subito la lezione dal punto salvato. */
function resumeLesson(id, mode) {
  const l = S.lessons[id];
  if (!l) return go('#/biblioteca');
  if (!savedProgress(profile(), id, mode)) return viewLessonIntro(id);
  startLesson(l, mode, { resume: true });
}

function startLesson(l, mode = 'full', opts = {}) {
  const p = profile();
  const key = progKey(l.id, mode);
  playLesson(root, l, {
    profile: p,
    settings: p.settings,
    mode,
    only: mode === 'errors' ? opts.only || p.lastErrors[l.id] || [] : null,
    resume: opts.resume ? savedProgress(p, l.id, mode) : null,
    onExit: () => go(`#/lezione/${l.id}`),
    // Dopo ogni schermata: il punto in cui si è arrivati resta salvato, anche se l'app si chiude.
    onSave: (state) => {
      if (state) {
        p.progress[key] = state;
        if (p.streak.last !== todayKey()) markStudy(p);
      } else {
        delete p.progress[key];
      }
      persist();
    },
    // I punti si contano subito, risposta per risposta: chi riprende non li perde e non li prende due volte.
    onXP: (n) => addXP(p, n),
    onFinish: (res) => {
      const added = mode === 'full' ? completeLesson(l, res) : completeOther(l, res);
      viewResult(l, res, added);
    },
  });
}

function saveQuiz(p, l, res) {
  if (!res.quiz) return;
  const pct = Math.round((res.quiz.ok / res.quiz.total) * 100);
  p.quizBest[l.id] = Math.max(p.quizBest[l.id] ?? 0, pct);
}

function completeLesson(l, res) {
  const p = profile();
  const prev = p.lessons[l.id] || { best: 0, stars: 0, times: 0 };
  p.lessons[l.id] = { best: Math.max(prev.best, res.score), stars: Math.max(prev.stars, res.stars), times: prev.times + 1, last: todayKey() };
  saveQuiz(p, l, res);
  p.lastErrors[l.id] = res.wrong || [];
  const due = nextMidnight();
  let added = 0;
  for (const v of l.vocab) {
    const data = { es: tpl(v.es, p), it: tpl(v.it, p), note: v.note ? tpl(v.note, p) : '', lesson: l.id };
    if (srs.addCard(p, `${v.id}|r`, { ...data, dir: 'r' }, due)) added++;
    srs.addCard(p, `${v.id}|w`, { ...data, dir: 'w' }, due);
  }
  for (const s of l.screens.filter((x) => x.type === 'window')) {
    for (const ph of s.phrases) {
      if (srs.addCard(p, `${ph.id}|r`, { dir: 'r', es: plain(tpl(ph.es, p)), it: tpl(ph.it, p), note: tpl(ph.uso, p), lesson: l.id }, due)) added++;
    }
  }
  markStudy(p);
  persist();
  return added;
}

/** Fine di «Solo il quiz» o di «Rifai solo gli errori»: le stelle della lezione non cambiano. */
function completeOther(l, res) {
  const p = profile();
  if (res.mode === 'quiz') saveQuiz(p, l, res);
  p.lastErrors[l.id] = res.wrong || [];
  markStudy(p);
  persist();
  return 0;
}

function confetti() {
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch {
    /* niente */
  }
  const c = h('canvas', { class: 'confetti', 'aria-hidden': 'true' });
  document.body.append(c);
  const W = window.innerWidth;
  const H = window.innerHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = W * dpr;
  c.height = H * dpr;
  const g = c.getContext('2d');
  if (!g) return c.remove();
  g.scale(dpr, dpr);
  const cs = getComputedStyle(document.documentElement);
  const colors = ['--cobalt', '--naranja', '--hoja', '--oro'].map((v) => cs.getPropertyValue(v).trim() || '#f2891f');
  const bits = Array.from({ length: 120 }, (_, i) => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.25,
    y: H * 0.3,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 11 - 5,
    w: 6 + Math.random() * 6,
    h: 9 + Math.random() * 8,
    r: Math.random() * 6.28,
    vr: (Math.random() - 0.5) * 0.35,
    c: colors[i % colors.length],
  }));
  const t0 = performance.now();
  let last = t0;
  const tick = (t) => {
    const k = Math.min(40, t - last) / 16.7;
    last = t;
    g.clearRect(0, 0, W, H);
    for (const b of bits) {
      b.vy += 0.32 * k;
      b.vx *= 0.99;
      b.x += b.vx * k;
      b.y += b.vy * k;
      b.r += b.vr * k;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.r);
      g.fillStyle = b.c;
      g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h * Math.abs(Math.cos(b.r * 1.7)));
      g.restore();
    }
    if (t - t0 < 2800 && c.isConnected) requestAnimationFrame(tick);
    else c.remove();
  };
  requestAnimationFrame(tick);
}

function viewResult(l, res, added) {
  const quizOnly = res.mode === 'quiz';
  const errorsRun = res.mode === 'errors';
  const nWrong = (res.wrong || []).length;
  const idx = S.order.indexOf(l.id);
  const nextId = S.order[idx + 1];
  const title = res.stars === 3 ? '¡Fantástico!' : res.stars === 2 ? '¡Muy bien!' : '¡Bien hecho!';
  const tiles = [
    quizOnly ? null : [errorsRun ? 'Giuste questa volta' : 'Al primo colpo', `${res.ok}/${res.total}`],
    res.quiz ? ['Quiz finale', `${res.quiz.ok}/${res.quiz.total}`] : null,
    ['Punti', `+${res.xp}`],
    res.bestCombo >= 3 ? ['Serie migliore', `${res.bestCombo} di fila`] : null,
    added ? ['Nel ripasso', `${added} nuove`] : null,
  ].filter(Boolean);
  root.replaceChildren(
    h('div', { class: 'page result', dataset: { view: 'result' } },
      h('section', { class: 'result-hero' },
        h('p', { class: 'eyebrow' }, quizOnly ? 'Quiz finito' : errorsRun ? 'Errori rifatti' : 'Lezione finita'),
        starsEl(res.stars, 'xl pop'),
        h('h1', { class: 'result-title', lang: 'es' }, title),
        h('p', { class: 'muted' }, l.title)),
      h('div', { class: 'tiles' }, tiles.map(([k, v]) => h('div', { class: 'tile-stat' }, h('span', { class: 'tile-v' }, v), h('span', { class: 'tile-k' }, k)))),
      added ? h('p', { class: 'muted small center' }, 'Le parole nuove arrivano nel ripasso da domani: è lì che restano in testa.') : null,
      h('div', { class: 'stack' },
        nextId && res.mode === 'full' ? h('a', { class: 'btn primary big', href: `#/lezione/${nextId}`, 'data-action': 'next-lesson' }, 'Prossima fermata') : null,
        nWrong ? h('button', { type: 'button', class: 'btn secondary big', 'data-action': 'errors', onclick: () => startLesson(l, 'errors', { only: res.wrong }) }, icon('replay'), `Rifai solo gli errori · ${nWrong}`) : null,
        h('button', { type: 'button', class: 'btn secondary big', 'data-action': 'repeat', onclick: () => startLesson(l, quizOnly ? 'quiz' : 'full') }, icon('replay'), quizOnly ? 'Rifai il quiz' : 'Ripeti la lezione'),
        h('a', { class: 'btn ghost', href: '#/', 'data-action': 'home' }, 'Torna alla home'),
      ),
    ),
  );
  window.scrollTo(0, 0);
  sfx.finish();
  confetti();
}

// ---------- Kit del viaggiatore (fuori dal cammino, sempre a portata) ----------

const kitSay = () => (S.kit ? S.kit.sections.flatMap((s) => s.say || []) : []);
const kitHear = () => (S.kit ? S.kit.sections.flatMap((s) => s.hear || []) : []);

/** Il riquadro della home: un colore suo, fuori dal cammino delle lezioni. */
function kitTile() {
  if (!S.kit) return null;
  return h('a', { href: '#/kit', class: 'kit-tile', 'data-action': 'kit' },
    h('span', { class: 'kit-tile-ic' }, icon('suitcase')),
    h('span', { class: 'kit-tile-txt' },
      h('span', { class: 'kit-tile-eyebrow' }, 'Sempre a portata di mano'),
      h('strong', { class: 'kit-tile-title' }, S.kit.title),
      h('span', { class: 'kit-tile-sub' }, `${kitSay().length} frasi pronte: ${S.kit.sections.slice(0, 4).map((s) => s.title.toLowerCase()).join(', ')}…`)),
    icon('back', 'chev'));
}

/** Due tasti di ascolto (normale e piano), solo se la frase ha la registrazione. */
function kitListen(es, who) {
  if (!audio.canSay(es)) return null;
  return h('span', { class: 'kit-btns' }, sayBtn(es, { who }), sayBtn(es, { who, slow: true }));
}

function kitSayCard(x) {
  return h('article', { class: 'kit-card', dataset: { kit: x.id } },
    h('div', { class: 'kit-es' }, h('span', { lang: 'es' }, x.es), kitListen(x.es, 'me')),
    h('p', { class: 'kit-pron' }, x.pron),
    h('p', { class: 'kit-it' }, x.it),
    x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null);
}

function kitHearCard(x) {
  const r = x.risposta;
  return h('article', { class: 'kit-card hear', dataset: { kit: x.id } },
    h('div', { class: 'kit-es' }, h('span', { lang: 'es' }, x.es), kitListen(x.es)),
    h('p', { class: 'kit-pron' }, x.pron),
    h('p', { class: 'kit-it' }, x.it),
    x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null,
    r
      ? h('div', { class: 'kit-reply' },
          h('p', { class: 'kit-reply-lbl' }, 'Tu rispondi'),
          h('div', { class: 'kit-es' }, h('span', { lang: 'es' }, r.es), kitListen(r.es, 'me')),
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
          h('div', { class: 'kit-es' }, h('span', { lang: 'es' }, x.es), kitListen(x.es)),
          h('p', { class: 'kit-it' }, '= ', x.it),
          x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null)))
    : null;
  root.replaceChildren(
    h('div', { class: 'page with-tabs kit-page' },
      h('header', { class: 'kit-hero' },
        h('div', { class: 'kit-hero-inner' },
          h('p', { class: 'kit-hero-eyebrow' }, 'Fuori dal cammino · quando vuoi'),
          h('h1', {}, K.title),
          h('p', { class: 'kit-hero-sub' }, K.subtitle),
          h('p', { class: 'kit-hero-intro' }, K.intro),
          h('a', { class: 'btn big kit-cta', href: '#/kit/allenati', 'data-action': 'kit-practice' }, icon('replay'), 'Allenati'))),
      h('div', { class: 'kit-body' },
        nav,
        h('details', { class: 'card kit-legend' },
          h('summary', {}, 'Come si legge la pronuncia'),
          K.legend.map((l) => h('p', {}, rich(l)))),
        sections,
        traps,
        h('section', { class: 'kit-sources' },
          h('p', { class: 'eyebrow' }, 'Da dove vengono queste frasi'),
          K.sources.map((s) => h('p', { class: 'muted small' }, s))))),
    tabbar('kit'));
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
      h('section', { class: 'card' },
        h('h2', {}, 'Cosa vuoi allenare?'),
        h('div', { class: 'stack' },
          h('button', { type: 'button', class: 'btn primary big', 'data-action': 'deck-say', onclick: () => viewKitPractice('say') }, `Cosa dico io · ${kitSay().length}`),
          h('button', { type: 'button', class: 'btn secondary big', 'data-action': 'deck-hear', onclick: () => viewKitPractice('hear') }, `Cosa mi dicono · ${kitHear().length}`)),
        h('p', { class: 'muted small' }, 'Cosa dico io: leggi la frase in italiano, la dici in spagnolo ad alta voce, poi controlli e ascolti.'),
        h('p', { class: 'muted small' }, 'Cosa mi dicono: ascolti quello che ti dice un cameriere o un commesso e provi a capire, poi controlli.'))));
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
      isSay
        ? [h('div', { class: 'kit-es big' }, h('span', { lang: 'es' }, x.es), kitListen(x.es, 'me')), h('p', { class: 'kit-pron' }, x.pron), x.nota ? h('p', { class: 'kit-nota' }, x.nota) : null]
        : [h('div', { class: 'kit-es big' }, h('span', { lang: 'es' }, x.es), kitListen(x.es)), h('p', { class: 'kit-it' }, x.it),
            x.risposta ? h('div', { class: 'kit-reply' }, h('p', { class: 'kit-reply-lbl' }, 'Tu rispondi'),
              h('div', { class: 'kit-es' }, h('span', { lang: 'es' }, x.risposta.es), kitListen(x.risposta.es, 'me')), h('p', { class: 'kit-it' }, x.risposta.it)) : null],
      h('div', { class: 'row kit-grade' },
        h('button', { type: 'button', class: 'btn secondary', 'data-action': 'kit-again', onclick: () => grade(false) }, 'Da rivedere'),
        h('button', { type: 'button', class: 'btn primary', 'data-action': 'kit-knew', onclick: () => grade(true) }, isSay ? 'La sapevo' : 'Avevo capito')));
    const front = isSay
      ? [h('p', { class: 'kit-q-lbl' }, 'Come si dice in spagnolo?'), h('p', { class: 'kit-q' }, x.it), h('p', { class: 'muted small' }, 'Dilla ad alta voce, poi tocca Mostra.')]
      : [h('p', { class: 'kit-q-lbl' }, 'Cosa ti hanno detto?'), audio.canSay(x.es) ? h('div', { class: 'kit-listen' }, sayBtn(x.es, { label: 'Ascolta' }), sayBtn(x.es, { slow: true, label: 'Piano' })) : h('p', { class: 'kit-q' }, x.es),
          h('p', { class: 'muted small' }, 'Ascolta anche più volte, poi tocca Mostra.')];
    const reveal = h('button', { type: 'button', class: 'btn primary big', 'data-action': 'kit-show', onclick: () => {
      reveal.hidden = true;
      answer.hidden = false;
      if (isSay && audio.canSay(x.es)) audio.say(x.es, { who: 'me' });
    } }, 'Mostra');
    root.replaceChildren(h('div', { class: 'page kit-practice' },
      topBar(`${i + 1} di ${cards.length}`, '#/kit'),
      h('section', { class: 'card kit-flash', dataset: { kit: x.id, deck } }, front, reveal, answer)));
    if (!isSay && audio.canSay(x.es)) audio.say(x.es);
  }

  function done() {
    const ok = cards.length - missed.length;
    root.replaceChildren(h('div', { class: 'page result kit-practice', dataset: { view: 'kit-result' } },
      h('section', { class: 'result-hero' },
        h('p', { class: 'eyebrow' }, 'Allenamento finito'),
        h('h1', { class: 'result-title', lang: 'es' }, ok === cards.length ? '¡Perfecto!' : '¡Muy bien!'),
        h('p', { class: 'muted' }, `${deck === 'say' ? 'Sapevi' : 'Avevi capito'} ${ok} frasi su ${cards.length}.`)),
      h('div', { class: 'stack' },
        missed.length ? h('button', { type: 'button', class: 'btn primary big', 'data-action': 'kit-missed', onclick: () => viewKitPractice(deck, missed.slice()) }, icon('replay'), `Rivedi le ${missed.length} da rivedere`) : null,
        h('button', { type: 'button', class: 'btn secondary big', 'data-action': 'kit-restart', onclick: () => viewKitPractice(deck) }, icon('replay'), 'Ricomincia da capo'),
        h('a', { class: 'btn ghost', href: '#/kit' }, 'Torna al kit'))));
    sfx.finish();
    if (!missed.length) confetti();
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
        h('header', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Ripasso a intervalli'), h('h1', {}, 'Ripasso')),
        h('section', { class: 'card empty' },
          h('span', { class: 'empty-ic' }, icon('check')),
          h('h2', {}, 'Tutto ripassato'),
          h('p', { class: 'muted' }, nd ? `Il prossimo ripasso è ${formatDay(nd)}. Ogni parola torna quando stai per dimenticarla.` : 'Finisci una lezione: le sue parole arriveranno qui, al momento giusto per non dimenticarle.'),
          h('a', { class: 'btn primary', href: '#/' }, 'Torna alla home'))),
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
      root.replaceChildren(
        h('div', { class: 'page with-tabs', dataset: { view: 'review-done' } },
          h('section', { class: 'result-hero' },
            h('p', { class: 'eyebrow' }, 'Ripasso finito'),
            h('h1', { class: 'result-title', lang: 'es' }, '¡Muy bien!'),
            h('p', {}, done === 1 ? 'Hai ripassato 1 scheda.' : `Hai ripassato ${done} schede.`)),
          h('div', { class: 'tiles' }, h('div', { class: 'tile-stat' }, h('span', { class: 'tile-v' }, `+${gained}`), h('span', { class: 'tile-k' }, 'Punti'))),
          h('div', { class: 'stack' },
            srs.dueList(p).length ? h('button', { type: 'button', class: 'btn secondary big', onclick: () => viewReview() }, 'Continua a ripassare') : null,
            h('a', { class: 'btn primary big', href: '#/' }, 'Torna alla home'))),
        tabbar('review'));
      sfx.finish();
      return;
    }
    const c = cards[i];
    const bar = h('div', { class: 'review-progress' },
      h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${Math.max(3, Math.round((i / cards.length) * 100))}%` })),
      h('span', { class: 'muted small num' }, `${i + 1}/${cards.length}`));
    const rate = (rating) => {
      srs.grade(p, c.id, rating);
      done++;
      gained += XP.review;
      addXP(p, XP.review);
      i++;
      persist();
      show();
    };
    let body;
    if (c.dir === 'w') {
      const input = h('input', { type: 'text', id: 'review-input', class: 'answer-input', placeholder: 'Scrivi in spagnolo…', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', lang: 'es' });
      const keys = spanishKeys(input);
      const out = h('div', { class: 'feedback', hidden: true, role: 'status' });
      const btn = h('button', { type: 'button', class: 'btn primary big', id: 'main-btn', disabled: true }, 'Controlla');
      let rating = null;
      input.addEventListener('input', () => (btn.disabled = !input.value.trim()));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
      btn.addEventListener('click', () => {
        if (rating !== null) return rate(rating);
        const r = checkAnswer(input.value, variants(c.es));
        const good = r.result === 'ok' || r.result === 'accent';
        rating = r.result === 'ok' ? srs.RATING.good : r.result === 'accent' ? srs.RATING.hard : srs.RATING.again;
        input.disabled = true;
        keys.hidden = true;
        input.classList.add(good ? 'right' : 'wrong');
        if (good) sfx.right();
        else sfx.wrong();
        out.hidden = false;
        out.className = 'feedback inline ' + (good ? 'good' : 'bad');
        out.replaceChildren(
          h('div', { class: 'fb-head' }, icon(good ? 'check' : 'close', 'fb-icon'),
            h('p', { class: 'fb-title' }, r.result === 'ok' ? '¡Muy bien!' : r.result === 'accent' ? 'Giusto, ma attento agli accenti' : 'Da ripassare ancora')),
          h('p', {}, h('span', { class: 'fb-correct' }, c.es)),
          c.note ? h('p', { class: 'fb-explain' }, c.note) : null,
          audio.canSay(c.es) ? h('div', { class: 'fb-audio' }, sayBtn(c.es, { label: 'Ascolta' })) : null,
        );
        btn.textContent = 'Continua';
      });
      body = h('section', { class: 'flash write', dataset: { dir: 'w', card: c.id } },
        h('p', { class: 'eyebrow' }, 'Scrivi in spagnolo'),
        h('p', { class: 'it-big' }, c.it),
        input, keys, out, btn);
      setTimeout(() => input.focus({ preventScroll: true }), 50);
    } else {
      const grades = h('div', { class: 'grades', hidden: true },
        h('p', { class: 'muted small grades-q' }, 'Quanto bene lo sapevi?'),
        h('button', { type: 'button', class: 'btn grade again', dataset: { grade: 'again' }, onclick: () => rate(srs.RATING.again) }, 'Non lo sapevo'),
        h('button', { type: 'button', class: 'btn grade hard', dataset: { grade: 'hard' }, onclick: () => rate(srs.RATING.hard) }, 'Difficile'),
        h('button', { type: 'button', class: 'btn grade good', dataset: { grade: 'good' }, onclick: () => rate(srs.RATING.good) }, 'Bene'),
        h('button', { type: 'button', class: 'btn grade easy', dataset: { grade: 'easy' }, onclick: () => rate(srs.RATING.easy) }, 'Facile'),
      );
      const card = h('div', { class: 'flip' },
        h('div', { class: 'flip-face front' },
          h('p', { class: 'eyebrow' }, 'Cosa vuol dire?'),
          h('p', { class: 'flash-es', lang: 'es' }, c.es),
          audio.canSay(c.es) ? sayBtn(c.es, { label: 'Ascolta' }) : null),
        h('div', { class: 'flip-face back', 'aria-hidden': 'true' },
          h('p', { class: 'flash-es small-es', lang: 'es' }, c.es),
          h('p', { class: 'it-big' }, c.it),
          c.note ? h('p', { class: 'muted' }, c.note) : null));
      const reveal = h('button', { type: 'button', class: 'btn primary big', id: 'main-btn', onclick: () => {
        card.classList.add('flipped');
        card.querySelector('.back').removeAttribute('aria-hidden');
        reveal.hidden = true;
        grades.hidden = false;
      } }, 'Mostra il significato');
      body = h('section', { class: 'flash read', dataset: { dir: 'r', card: c.id } }, card, reveal, grades);
    }
    root.replaceChildren(
      h('div', { class: 'page with-tabs' },
        h('header', { class: 'page-head compact' }, h('h1', {}, 'Ripasso'), bar),
        body),
      tabbar('review'));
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
  const goalSel = h('select', { class: 'select', id: 'set-goal' }, GOALS.map((g) => h('option', { value: String(g) }, `${g} punti al giorno · ${g === 150 ? 'leggero: un ripasso e un pezzo di lezione' : g === 300 ? 'circa una lezione (consigliato)' : 'intenso: lezione e ripasso'}`)));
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
    h('div', { class: 'page with-tabs settings' },
      h('header', { class: 'page-head' }, h('h1', {}, 'Impostazioni')),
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
        h('button', { type: 'button', class: 'btn danger', onclick: () => confirmBox(`Azzerare i progressi di ${p.name}?`, 'Lezioni fatte, ripasso, punti e giorni di fila tornano a zero. Non si può annullare.', 'Azzera', () => {
          S.db.profiles[p.id] = store.emptyProfile(p.id, p.name, p.gender);
          S.db.profiles[p.id].settings = { ...st };
          persist();
          toast('Progressi azzerati.');
          go('#/');
        }, true) }, `Azzera i progressi di ${p.name}`)),
      h('p', { class: 'muted small center' }, `Paso a paso ${VERSION} · spagnolo da zero per italiani`),
    ),
    tabbar('settings'),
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
