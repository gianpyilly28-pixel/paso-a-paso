// Audio di Paso a paso: registrazioni con voci di Spagna (audio/clips), e la voce del
// telefono come riserva. Funziona su qualsiasi telefono, anche senza voci installate e senza rete.
// Le regole su «chi parla» sono le stesse di tools/spoken.py: se cambi qui, cambia anche lì.

import * as speech from './speech.js';

const BASE = 'audio/clips/';
const GAP = { turn: 420, alt: 260 };

let INDEX = {};          // testo → { voce: [file, ...] }
let DATA = null;         // versione in un file: file → base64
let gender = 'm';
let speed = 1;
let el = null;           // un solo lettore: su iPhone, una volta sbloccato, suona anche dopo
let ctx = null;          // Web Audio: riserva se il lettore non accetta i data: URI
let useWebAudio = false;
let token = 0;
let cancelCurrent = null;

/** La chiave di un testo: come lo mostra l'app, senza ** e con gli spazi in ordine. */
export function keyOf(text) {
  return String(text ?? '').normalize('NFC').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

export async function init(loadJSON) {
  const emb = typeof window !== 'undefined' ? window.__PASO_AUDIO : null;
  if (emb) {
    INDEX = emb.index || {};
    DATA = emb.data || {};
    return true;
  }
  try {
    INDEX = (await loadJSON('audio/index.json')) || {};
    return true;
  } catch {
    INDEX = {};
    return false;
  }
}

export function setProfile(p) {
  gender = p && p.gender === 'f' ? 'f' : 'm';
  speed = p && p.settings && Number(p.settings.speed) > 0 ? Number(p.settings.speed) : 1;
}

export function setSpeed(v) {
  speed = Number(v) > 0 ? Number(v) : 1;
}

/** C'è una registrazione per questo testo? */
export function recorded(text) {
  return !!INDEX[keyOf(text)];
}

/** Si può far sentire questo testo, registrato o con la voce del telefono? */
export function canSay(text) {
  return recorded(text) || speech.hasTTS();
}

export function count() {
  return Object.keys(INDEX).length;
}

/**
 * Le battute da suonare. who: 'me' (chi studia), 'm' / 'f' (uomo / donna), 'martin' (il signor Martín), 'd' o niente (voce di base).
 * Restituisce [{ file, gap }] oppure null.
 */
function pick(text, who) {
  const e = INDEX[keyOf(text)];
  if (!e) return null;
  const order =
    who === 'me' ? [gender === 'f' ? 'ximena' : 'alvaro'] : who === 'm' ? ['alvaro'] : who === 'martin' ? ['martin', 'alvaro'] : who === 'f' ? ['elvira', 'ximena'] : ['elvira'];
  for (const slot of [...order, 'dialog', 'elvira', 'ximena', 'alvaro', 'martin']) {
    if (e[slot] && e[slot].length) return e[slot].map((file) => ({ file, gap: slot === 'dialog' ? GAP.turn : GAP.alt }));
  }
  return null;
}

function player() {
  if (!el) {
    el = new Audio();
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
  }
  return el;
}

// Mezzo secondo di silenzio (WAV costruito qui): serve solo a sbloccare l'audio su iPhone al primo tocco.
function silence() {
  const rate = 8000;
  const n = 400;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  let bin = '';
  new Uint8Array(buf).forEach((b) => (bin += String.fromCharCode(b)));
  return 'data:audio/wav;base64,' + btoa(bin);
}

let unlocked = false;
/** Da chiamare al primo tocco sullo schermo: dopo, l'audio può partire anche da solo. */
export function unlock() {
  if (unlocked) return;
  unlocked = true;
  try {
    const a = player();
    a.src = silence();
    const p = a.play();
    if (p && p.catch) p.catch(() => {});
  } catch {
    /* niente */
  }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      ctx = ctx || new AC();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    }
  } catch {
    ctx = null;
  }
}

export function audioContext() {
  return ctx;
}

function srcOf(file) {
  if (DATA) return DATA[file] ? 'data:audio/mpeg;base64,' + DATA[file] : null;
  return BASE + file;
}

function playElement(src, rate) {
  return new Promise((resolve) => {
    const a = player();
    let done = false;
    const end = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      a.onended = null;
      a.onerror = null;
      cancelCurrent = null;
      resolve(ok);
    };
    cancelCurrent = () => {
      try {
        a.pause();
      } catch {
        /* niente */
      }
      end(false);
    };
    a.onended = () => end(true);
    a.onerror = () => end('error');
    a.src = src;
    a.defaultPlaybackRate = rate;
    a.playbackRate = rate;
    a.preservesPitch = true;
    a.webkitPreservesPitch = true;
    const timer = setTimeout(() => end(true), 20000);
    try {
      const p = a.play();
      if (p && p.catch) p.catch((e) => end(e && e.name === 'NotAllowedError' ? 'blocked' : 'error'));
    } catch {
      end('error');
    }
  });
}

async function playWebAudio(file, rate) {
  if (!ctx || !DATA || !DATA[file]) return 'error';
  try {
    if (ctx.state === 'suspended') await ctx.resume();
    const bin = atob(DATA[file]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const buffer = await new Promise((res, rej) => ctx.decodeAudioData(bytes.buffer, res, rej));
    return await new Promise((resolve) => {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = Math.max(0.85, rate); // qui la velocità cambia anche il tono: poco
      node.connect(ctx.destination);
      let done = false;
      const end = (ok) => {
        if (!done) {
          done = true;
          cancelCurrent = null;
          resolve(ok);
        }
      };
      cancelCurrent = () => {
        try {
          node.stop();
        } catch {
          /* niente */
        }
        end(false);
      };
      node.onended = () => end(true);
      node.start();
    });
  } catch {
    return 'error';
  }
}

export function stop() {
  token++;
  if (cancelCurrent) cancelCurrent();
  speech.stop();
}

/**
 * Fa sentire un testo. Risolve true se ha parlato, false se non è stato possibile.
 * opts: { who: 'me' | 'm' | 'f' | 'martin' | 'd', slow: boolean }
 */
export async function say(text, { who, slow = false } = {}) {
  stop();
  const my = token;
  const rate = slow ? Math.min(0.72, speed * 0.75) : speed;
  const parts = pick(text, who);
  if (parts) {
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      if (my !== token) return false;
      const src = srcOf(parts[i].file);
      let r = useWebAudio ? await playWebAudio(parts[i].file, rate) : src ? await playElement(src, rate) : 'error';
      if (r === 'error' && !useWebAudio && DATA) {
        r = await playWebAudio(parts[i].file, rate);
        if (r === true) useWebAudio = true;
      }
      if (r !== true) {
        ok = false;
        break;
      }
      if (i < parts.length - 1) await new Promise((res) => setTimeout(res, parts[i].gap / rate));
    }
    if (ok || my !== token) return ok;
  }
  if (my !== token) return false;
  return speech.speak(keyOf(text).replace(/—/g, ' '), { rate: 0.85 * speed });
}
