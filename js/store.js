// Salvataggio dei progressi nel telefono (localStorage), con copia di sicurezza esportabile.

const KEY = 'pasoapaso:v1';

// speed: velocità delle registrazioni (1 = normale). rate e voiceURI: voce del telefono, usata solo se manca una registrazione.
export const DEFAULT_SETTINGS = { rate: 0.85, voiceURI: '', showTr: false, speed: 1, sounds: true, goal: 300 };

export function emptyProfile(id, name, gender) {
  return {
    id,
    name,
    gender,
    created: new Date().toISOString(),
    lessons: {},
    cards: {},
    streak: { count: 0, last: null },
    days: {},
    xp: 0,
    xpDays: {},
    quizBest: {},
    progress: {}, // lezione → punto in cui ci si è fermati (per «Riprendi»)
    tappe: {}, // lezione → quarti di timbro già vinti: restano anche se la lezione si ricomincia
    retake: {}, // lezione → quiz sotto i 7 su 10: le domande da rifare per avere il timbro
    tasks: {}, // lezione → il compito scritto
    lastErrors: {}, // lezione → esercizi sbagliati l'ultima volta (per «Rifai solo gli errori»)
    settings: { ...DEFAULT_SETTINGS },
  };
}

// Nessun profilo già pronto: alla prima apertura l'app chiede il nome a chi studia.
export function defaultDb() {
  return { version: 1, current: null, profiles: {} };
}

/** Il nome come si scrive: spazi in ordine e maiuscola iniziale («mario rossi» → «Mario Rossi»).
 *  Serve anche all'audio: le frasi con il nome sono registrate con la maiuscola. */
export function niceName(s) {
  return String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
    .split(' ').map((w) => w.charAt(0).toLocaleUpperCase('it') + w.slice(1)).join(' ');
}

export function isValid(db) {
  return !!(db && typeof db === 'object' && db.profiles && typeof db.profiles === 'object' && !Array.isArray(db.profiles));
}

/** Completa i campi mancanti (dati di versioni precedenti o copie importate). */
export function migrate(db) {
  for (const [id, p] of Object.entries(db.profiles)) {
    p.id = p.id || id;
    p.name = typeof p.name === 'string' && p.name.trim() ? p.name : id;
    p.gender = p.gender === 'f' ? 'f' : 'm';
    p.lessons = p.lessons && typeof p.lessons === 'object' ? p.lessons : {};
    p.cards = p.cards && typeof p.cards === 'object' ? p.cards : {};
    p.streak = p.streak && typeof p.streak === 'object' ? p.streak : { count: 0, last: null };
    p.days = p.days && typeof p.days === 'object' ? p.days : {};
    p.xp = Number.isFinite(p.xp) ? p.xp : 0;
    p.xpDays = p.xpDays && typeof p.xpDays === 'object' ? p.xpDays : {};
    p.quizBest = p.quizBest && typeof p.quizBest === 'object' ? p.quizBest : {};
    p.progress = p.progress && typeof p.progress === 'object' ? p.progress : {};
    p.tappe = p.tappe && typeof p.tappe === 'object' ? p.tappe : {};
    p.retake = p.retake && typeof p.retake === 'object' ? p.retake : {};
    p.tasks = p.tasks && typeof p.tasks === 'object' ? p.tasks : {};
    p.lastErrors = p.lastErrors && typeof p.lastErrors === 'object' ? p.lastErrors : {};
    p.settings = { ...DEFAULT_SETTINGS, ...(p.settings || {}) };
  }
  if (db.current && !db.profiles[db.current]) db.current = null;
  db.version = 1;
  return db;
}

/**
 * Legge i progressi. Se i dati sono rovinati NON li cancella: li mette da parte
 * con un altro nome, così si possono ancora recuperare.
 */
export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const db = JSON.parse(raw);
    if (isValid(db)) return migrate(db);
  } catch {
    /* sotto */
  }
  try {
    localStorage.setItem(`${KEY}:rovinato:${Date.now()}`, raw);
  } catch {
    /* niente spazio: pazienza */
  }
  return null;
}

export function save(db) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch {
    return false;
  }
}

/** Controlla una copia di sicurezza prima di ripristinarla. */
export function parseBackup(text) {
  const db = JSON.parse(text);
  if (!isValid(db)) throw new Error('Il file non è una copia dei progressi di Paso a paso.');
  return migrate(db);
}
