// Ripasso a intervalli con FSRS (libreria ts-fsrs 5.4.2, licenza MIT, in vendor/).
// Ogni parola diventa due schede: «r» = leggi lo spagnolo e ricorda il significato,
// «w» = leggi l'italiano e scrivi lo spagnolo.

const LIB = 'vendor/ts-fsrs-5.4.2.umd.js';

let F = null;
let scheduler = null;
/** true quando la libreria è caricata (è un legame «vivo»: chi lo importa vede il valore aggiornato). */
export let available = false;

// Stessi valori di FSRS.Rating in ts-fsrs 5.4.2 (verificati: Again 1, Hard 2, Good 3, Easy 4).
export const RATING = { again: 1, hard: 2, good: 3, easy: 4 };

function setup() {
  const lib = typeof window !== 'undefined' ? window.FSRS : null;
  if (!lib || !lib.fsrs || !lib.createEmptyCard) return false;
  F = lib;
  scheduler = F.fsrs(F.generatorParameters({ enable_fuzz: true, maximum_interval: 3650, request_retention: 0.9 }));
  available = true;
  return true;
}
setup();

function loadScript(src) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.append(s);
  });
}

/**
 * Se la libreria non è arrivata (rete instabile), la richiede fino a 3 volte.
 * Restituisce true se alla fine è disponibile.
 */
export async function ensure(tries = 3) {
  if (available || setup()) return true;
  for (let i = 0; i < tries; i++) {
    await loadScript(`${LIB}?tentativo=${Date.now()}`);
    if (setup()) return true;
    await new Promise((r) => setTimeout(r, 500 * (i + 1)));
  }
  return false;
}

function serialize(c) {
  return {
    due: new Date(c.due).toISOString(),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: c.elapsed_days,
    scheduled_days: c.scheduled_days,
    learning_steps: c.learning_steps,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    last_review: c.last_review ? new Date(c.last_review).toISOString() : null,
  };
}

function revive(s) {
  const c = { ...s, due: new Date(s.due) };
  if (s.last_review) c.last_review = new Date(s.last_review);
  else delete c.last_review;
  return c;
}

/**
 * Scheda nuova. Funziona anche se la libreria non si è caricata (rete instabile):
 * ha la stessa forma di createEmptyCard di ts-fsrs 5.4.2, così le parole non si perdono mai.
 */
export function newCard(due = new Date()) {
  if (available) return serialize(F.createEmptyCard(due));
  return {
    due: new Date(due).toISOString(),
    stability: 0,
    difficulty: 0,
    elapsed_days: 0,
    scheduled_days: 0,
    learning_steps: 0,
    reps: 0,
    lapses: 0,
    state: 0,
    last_review: null,
  };
}

/** Aggiunge una scheda se non c'è già. Restituisce true se l'ha aggiunta. */
export function addCard(profile, id, data, due = new Date()) {
  if (profile.cards[id]) return false;
  profile.cards[id] = { ...data, fsrs: newCard(due) };
  return true;
}

export function grade(profile, id, rating, now = new Date()) {
  const card = profile.cards[id];
  if (!available || !card) return;
  const { card: next } = scheduler.next(revive(card.fsrs), now, rating);
  card.fsrs = serialize(next);
}

export function dueList(profile, now = new Date()) {
  return Object.entries(profile.cards)
    .filter(([, c]) => c && c.fsrs && new Date(c.fsrs.due) <= now)
    .map(([id, c]) => ({ id, ...c }));
}

export function nextDue(profile) {
  let min = null;
  for (const c of Object.values(profile.cards)) {
    const d = new Date(c.fsrs.due);
    if (!min || d < min) min = d;
  }
  return min;
}
