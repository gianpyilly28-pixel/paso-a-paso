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
