// Controllo delle risposte scritte. Funzioni pure, provate con i test in tests/test_check.mjs.

const PUNCT = /[¿?¡!.,;:"«»“”()…—–\-]/g;

/** Minuscole, niente punteggiatura, spazi singoli. Gli accenti restano. */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Toglie gli accenti (á→a, ü→u) ma NON la ñ: «año» e «ano» restano diversi. */
export function stripAccents(s) {
  return String(s ?? '')
    .normalize('NFC')
    .replace(/ñ/g, '\u0001')
    .replace(/Ñ/g, '\u0002')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/\u0001/g, 'ñ')
    .replace(/\u0002/g, 'Ñ');
}

/** Varianti accettate di una voce del vocabolario: «chico / chica» → [«chico / chica», «chico», «chica»]. */
export function variants(es) {
  const parts = String(es ?? '').split(' / ').map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 ? [String(es), ...parts] : [String(es)];
}

/**
 * Confronta una risposta con quelle accettate.
 * result: 'empty' | 'ok' | 'accent' (giusta tranne gli accenti) | 'wrong'
 */
export function checkAnswer(input, answers) {
  const list = (answers || []).filter((a) => a !== null && a !== undefined);
  const n = normalize(input);
  if (!n) return { result: 'empty', match: list[0] ?? '' };
  for (const a of list) if (normalize(a) === n) return { result: 'ok', match: a };
  const ns = stripAccents(n);
  for (const a of list) if (stripAccents(normalize(a)) === ns) return { result: 'accent', match: a };
  return { result: 'wrong', match: list[0] ?? '' };
}

export function levenshtein(a, b) {
  const s = Array.from(a);
  const t = Array.from(b);
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[t.length];
}

/** Somiglianza 0..1 tra quello che il microfono ha capito e la frase da dire. */
export function similarity(heard, target) {
  const a = stripAccents(normalize(heard));
  const b = stripAccents(normalize(target));
  if (!a && !b) return 1;
  const d = levenshtein(a, b);
  return Math.max(0, 1 - d / Math.max(a.length, b.length, 1));
}

// ---------- Correzione severa: ¿ ? e accenti ----------

const words = (s) => normalize(s).split(' ').filter(Boolean);
/** Parole e segni di domanda, in ordine: «Bien. ¿Y tú?» → bien ¿ y tu ?. Gli altri segni non contano. */
const questionShape = (s) =>
  (stripAccents(String(s ?? '').normalize('NFC').toLowerCase()).match(/[¿?]|[\p{L}\d']+/gu) || []).join(' ').replace(/([¿?])( \1)+/g, '$1');
const bold = (list) => list.map((x) => `**${x}**`).join(list.length === 2 ? ' e ' : ', ');

/** Cosa manca nei segni di domanda; '' se sono a posto. */
function marksHint(input, match) {
  if (questionShape(input) === questionShape(match)) return '';
  const count = (s, ch) => String(s).split(ch).length - 1;
  const [o, c, wo, wc] = [count(input, '¿'), count(input, '?'), count(match, '¿'), count(match, '?')];
  if (!wo) return 'Questa non è una domanda: qui **¿** e **?** non ci vanno.';
  if (!o && !c) return 'Così non è una domanda: ci vogliono **¿** dove comincia e **?** dove finisce.';
  if (o < wo) return 'Manca **¿** dove comincia la domanda.';
  if (c < wc) return 'Manca **?** alla fine della domanda.';
  return `Il segno **¿** va dove comincia la domanda: ${bold(String(match).match(/¿[^?]*\?/g) || [match])}`;
}

/** Quali parole hanno l'accento sbagliato; '' se sono a posto. Vale solo quando le parole sono le stesse. */
function accentsHint(input, match) {
  const a = words(input);
  const b = words(match);
  const missing = [];
  const extra = [];
  b.forEach((w, i) => {
    if (a[i] === undefined || a[i] === w) return;
    (w === stripAccents(w) ? extra : missing).push(w);
  });
  return [
    missing.length ? (missing.length === 1 ? `Manca l'accento, o è sulla vocale sbagliata: ${bold(missing)}.` : `Controlla gli accenti: ${bold(missing)}.`) : '',
    extra.length ? `Qui l'accento non si scrive: ${bold(extra)}.` : '',
  ].filter(Boolean).join(' ');
}

/**
 * Come checkAnswer, ma con la severità della lezione e con la spiegazione di quello che non va.
 * marks: un ¿ o un ? sbagliato è un errore. accents: un accento sbagliato è un errore.
 * Senza severità lo stesso sbaglio dà «accent» (parole giuste, segni no): giallo, mai verde.
 * Restituisce { result, match, hint }: hint spiega che cosa non va.
 */
export function gradeAnswer(input, answers, { marks = false, accents = false } = {}) {
  const list = (answers || []).filter((a) => a !== null && a !== undefined);
  const base = checkAnswer(input, list);
  if (base.result === 'empty' || base.result === 'wrong') return { ...base, hint: '' };
  // Tra le risposte con le stesse parole si confronta con la più vicina a quella scritta.
  const same = list.filter((a) => stripAccents(normalize(a)) === stripAccents(normalize(input)));
  const cost = (a) => (questionShape(a) === questionShape(input) ? 0 : 2) + (normalize(a) === normalize(input) ? 0 : 1);
  const match = same.slice().sort((x, y) => cost(x) - cost(y))[0];
  const m = marksHint(input, match);
  const a = accentsHint(input, match);
  const x = /!/.test(input) && !/¡/.test(input) && /¡/.test(match) ? 'L\'esclamazione si apre con **¡**.' : '';
  const hint = [m, a, x].filter(Boolean).join(' ');
  if ((m && marks) || (a && accents)) return { result: 'wrong', match, hint };
  return { result: hint ? 'accent' : 'ok', match, hint };
}

/** Le parole di «needle» compaiono di seguito in «text»? Accenti e punteggiatura non contano. */
export function hasWords(text, needle) {
  const n = stripAccents(normalize(needle));
  return !!n && ` ${stripAccents(normalize(text))} `.includes(` ${n} `);
}

// ---------- Voce ----------

const DIGITS = { 0: 'cero', 1: 'uno', 2: 'dos', 3: 'tres', 4: 'cuatro', 5: 'cinco', 6: 'seis', 7: 'siete', 8: 'ocho', 9: 'nueve', 10: 'diez' };
const spokenWords = (s) => stripAccents(normalize(s)).split(' ').filter(Boolean).map((w) => DIGITS[w] || w);

/**
 * Le parole della frase che il microfono non ha sentito. I nomi propri non contano: il telefono li scrive come vuole.
 * «Me llama Ana» per «Me llamo Ana» → ['llamo'].
 */
export function missingWords(heard, target, names = []) {
  const got = spokenWords(heard);
  const skip = new Set(names.flatMap(spokenWords));
  return words(target).filter((w) => {
    const k = DIGITS[stripAccents(w)] || stripAccents(w);
    if (skip.has(k)) return false;
    const i = got.indexOf(k);
    if (i < 0) return true;
    got.splice(i, 1);
    return false;
  });
}

/** Quello che manca in una risposta a voce libera. Ogni voce di must è «una cosa | oppure un'altra». */
export function missingParts(heard, must = []) {
  const text = spokenWords(heard).join(' ');
  return must.filter((m) => !m.split('|').some((x) => hasWords(text, x)));
}
