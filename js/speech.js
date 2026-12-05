// Voce spagnola del telefono (sintesi vocale) e microfono (riconoscimento vocale).
// Tutto è facoltativo: se il telefono non li offre, l'app funziona lo stesso.

let voices = [];
const listeners = new Set();

function refresh() {
  if (!('speechSynthesis' in window)) return;
  try {
    voices = window.speechSynthesis.getVoices().filter((v) => /^es([-_]|$)/i.test(v.lang || ''));
  } catch {
    voices = [];
  }
  listeners.forEach((fn) => fn(voices));
}

export function initVoices(onChange) {
  if (onChange) listeners.add(onChange);
  if (!('speechSynthesis' in window)) return;
  refresh();
  try {
    window.speechSynthesis.addEventListener('voiceschanged', refresh);
  } catch {
    /* vecchi browser */
  }
  // Alcuni telefoni caricano le voci in ritardo e senza avvisare.
  setTimeout(refresh, 400);
  setTimeout(refresh, 1500);
  setTimeout(refresh, 4000);
}

export function spanishVoices() {
  return voices.slice();
}

export function hasTTS() {
  return 'speechSynthesis' in window && voices.length > 0;
}

function pickVoice(voiceURI) {
  if (!voices.length) return null;
  return (
    voices.find((v) => v.voiceURI === voiceURI) ||
    voices.find((v) => /^es[-_]ES$/i.test(v.lang) && v.localService) ||
    voices.find((v) => /^es[-_]ES$/i.test(v.lang)) ||
    voices[0]
  );
}

export function stop() {
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* niente */
    }
  }
}

/** Legge un testo in spagnolo. Risolve true se ha parlato, false se non è possibile. */
export function speak(text, { rate = 0.85, voiceURI = '' } = {}) {
  return new Promise((resolve) => {
    if (!hasTTS() || !text) return resolve(false);
    stop();
    const u = new SpeechSynthesisUtterance(String(text).replace(/\*\*/g, ''));
    const v = pickVoice(voiceURI);
    if (v) {
      u.voice = v;
      u.lang = v.lang;
    } else {
      u.lang = 'es-ES';
    }
    u.rate = Math.min(1.2, Math.max(0.5, rate));
    let done = false;
    const end = (ok) => {
      if (!done) {
        done = true;
        resolve(ok);
      }
    };
    u.onend = () => end(true);
    u.onerror = () => end(false);
    // Rete di sicurezza: alcuni browser non chiamano mai onend.
    setTimeout(() => end(true), 2500 + String(text).length * 180);
    try {
      window.speechSynthesis.speak(u);
    } catch {
      end(false);
    }
  });
}

export function hasASR() {
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** Ascolta una frase. Risolve { ok, alts } oppure { ok:false, error }. */
export function listenOnce(lang = 'es-ES') {
  return new Promise((resolve) => {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) return resolve({ ok: false, error: 'unsupported' });
    let r;
    try {
      r = new R();
    } catch {
      return resolve({ ok: false, error: 'unsupported' });
    }
    r.lang = lang;
    r.interimResults = false;
    r.maxAlternatives = 3;
    let done = false;
    const finish = (res) => {
      if (!done) {
        done = true;
        resolve(res);
      }
    };
    r.onresult = (e) => {
      const res = e.results && e.results[0];
      const alts = res ? Array.from(res).map((a) => a.transcript) : [];
      finish(alts.length ? { ok: true, alts } : { ok: false, error: 'no-speech' });
    };
    r.onerror = (e) => finish({ ok: false, error: (e && e.error) || 'error' });
    r.onend = () => finish({ ok: false, error: 'no-speech' });
    try {
      r.start();
    } catch {
      finish({ ok: false, error: 'start' });
    }
    setTimeout(() => {
      try {
        r.stop();
      } catch {
        /* niente */
      }
    }, 8000);
  });
}
