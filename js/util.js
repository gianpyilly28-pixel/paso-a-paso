// Piccoli strumenti condivisi. Nessun accesso al DOM al caricamento: il file si può importare anche nei test con Node.

/** Crea un elemento. Il testo dei dati va sempre come testo, mai come HTML. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'hidden') el.hidden = !!v;
    else if (k === 'disabled') el.disabled = !!v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Le parole spagnole delle lezioni. Servono a dare il carattere dello spagnolo ai grassetti dentro le spiegazioni.
const SPANISH = new Set();
const wordsOf = (t) => String(t ?? '').toLocaleLowerCase('es').match(/[\p{L}]+/gu) || [];
export function learnSpanish(texts) {
  // via i segnaposto: {nome} e {nome_lettere} non sono parole, {o/a} vale «o»
  const clean = (t) => String(t ?? '').replace(/\{nome[^}]*\}/g, ' ').replace(/\{([^{}/]*)\/[^{}]*\}/g, '$1');
  for (const t of texts) for (const w of wordsOf(clean(t))) SPANISH.add(w);
}
/** «**me llamo**» è spagnolo; «**allo stesso modo**» e le lettere da sole («**B**») no. */
export function isSpanish(text) {
  const w = wordsOf(text);
  if (text === 'y' || /[¿¡]\s*\p{L}/u.test(text)) return true;
  return w.length > 0 && w.some((x) => x.length > 1) && w.every((x) => SPANISH.has(x));
}

/** Il colore dietro l'orologio del telefono segue quello in cima alla schermata. */
export function setTop(scene) {
  const root = document.documentElement;
  root.classList.toggle('top-scene', !!scene);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue(scene ? '--scene' : '--bg').trim() || '#F6F9FB';
}

/** Testo con **grassetto**, reso in modo sicuro (niente HTML dai dati). */
export function rich(text) {
  const frag = document.createDocumentFragment();
  for (const part of String(text ?? '').split(/(\*\*[^*]+\*\*)/g)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const b = document.createElement('strong');
      b.textContent = part.slice(2, -2);
      if (isSpanish(b.textContent)) {
        b.className = 'es';
        b.lang = 'es';
      }
      frag.append(b);
    } else {
      frag.append(document.createTextNode(part));
    }
  }
  return frag;
}

/** Toglie i ** per i testi da leggere ad alta voce o da confrontare. */
export function plain(text) {
  return String(text ?? '').replace(/\*\*/g, '');
}

/** Mette un testo negli appunti. Se il telefono non lo permette per la via normale, prova con una selezione. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const a = h('textarea', { class: 'sr', readonly: true, value: text });
    document.body.append(a);
    a.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      /* niente */
    }
    a.remove();
    return ok;
  }
}

/** Sostituisce {nome} e le forme {maschile/femminile} in base al profilo. */
export function tpl(str, profile) {
  if (typeof str !== 'string') return str;
  const name = profile && profile.name ? profile.name : '';
  const female = !!(profile && profile.gender === 'f');
  return str
    .replace(/\{nome_lettere\}/g, () => spell(name))
    .replace(/\{nome\}/g, name)
    .replace(/\{([^{}\/]*)\/([^{}\/]*)\}/g, (_, m, f) => (female ? f : m));
}

/** I nomi delle 27 lettere, come si dicono in Spagna. Gli stessi di tools/spoken.py. */
export const LETTER_NAMES = {
  a: 'a', b: 'be', c: 'ce', d: 'de', e: 'e', f: 'efe', g: 'ge', h: 'hache', i: 'i', j: 'jota', k: 'ka', l: 'ele', m: 'eme',
  n: 'ene', ñ: 'eñe', o: 'o', p: 'pe', q: 'cu', r: 'erre', s: 'ese', t: 'te', u: 'u', v: 'uve', w: 'uve doble', x: 'equis',
  y: 'i griega', z: 'zeta',
};

/**
 * Un nome detto lettera per lettera, come si fa in albergo o al telefono: «Marta» → «eme, a, erre, te, a».
 * Le vocali con l'accento diventano «o con tilde»; apostrofi e trattini si saltano; tra due parole va un punto.
 */
export function spell(name) {
  return String(name ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('es')
    .split(/[\s-]+/)
    .map((word) =>
      Array.from(word)
        .map((ch) => {
          if (LETTER_NAMES[ch]) return LETTER_NAMES[ch];
          const base = ch.normalize('NFD').replace(/\p{M}/gu, ''); // via i segni degli accenti
          return LETTER_NAMES[base] ? `${LETTER_NAMES[base]} con tilde` : '';
        })
        .filter(Boolean)
        .join(', '),
    )
    .filter(Boolean)
    .join('. ');
}

export function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Mescola evitando, se possibile, di lasciare l'ordine originale. */
export function shuffleNotSame(list) {
  if (list.length < 2) return list.slice();
  for (let t = 0; t < 8; t++) {
    const a = shuffle(list);
    if (a.some((x, i) => x !== list[i])) return a;
  }
  return list.slice().reverse();
}

/** Data locale AAAA-MM-GG. */
export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dayKeyOffset(n, d = new Date()) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return todayKey(x);
}

/** Numero del giorno (locale), stabile anche con l'ora legale. */
export function dayNumber(d = new Date()) {
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

/** Mezzanotte locale del giorno dopo. */
export function nextMidnight(d = new Date()) {
  const x = new Date(d);
  x.setHours(24, 0, 0, 0);
  return x;
}

export function formatDay(date) {
  const d = new Date(date);
  const today = todayKey();
  const k = todayKey(d);
  if (k === today) return 'oggi';
  if (k === dayKeyOffset(1)) return 'domani';
  return d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
}
