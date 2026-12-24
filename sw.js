// Service worker: l'app funziona anche senza rete.
// Strategia: risposta subito dalla copia salvata, aggiornamento in sottofondo.
// Le lezioni nuove compaiono alla seconda apertura dopo l'aggiornamento.
// Alla prima apertura salva anche tutte le registrazioni (audio/index.json): così l'ascolto va anche in auto, senza rete.
// A ogni rilascio si cambia CACHE.
// I file si chiedono sempre al sito («reload», «no-cache»): GitHub dice al telefono di tenerli buoni 10 minuti, e così
// la copia della versione nuova si riempiva di file vecchi se l'app era stata aperta da poco (prova: tests/aggiorna.py).

const CACHE = 'paso-a-paso-0.6.0';
const CORE = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/util.js',
  'js/check.js',
  'js/store.js',
  'js/speech.js',
  'js/audio.js',
  'js/sfx.js',
  'js/icons.js',
  'js/stamp.js',
  'js/srs.js',
  'js/lesson.js',
  'fonts/literata-latin.woff2',
  'fonts/atkinson-latin.woff2',
  'audio/index.json',
  'vendor/ts-fsrs-5.4.2.umd.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/apple-touch-icon.png',
  'content/course.json',
  'content/finestrine.json',
  'content/kit_viaggiatore.json',
  'content/luoghi.json',
  'img/serranos.jpg',
  'img/virgen.jpg',
  'img/ciudad.jpg',
  'img/miguelete.jpg',
];

// Le lezioni si salvano subito, alla prima apertura: chi apre l'app a casa la deve poter usare in metro.
// Una lezione elencata ma non ancora scritta dà errore: si salta e si va avanti.
async function cacheLessons(cache) {
  try {
    const course = await (await fetch('content/course.json', { cache: 'no-cache' })).json();
    const ids = course.levels.flatMap((l) => l.units.flatMap((u) => u.lessons || []));
    await Promise.all(ids.map((id) => cache.add(new Request(`content/lessons/${id}.json`, { cache: 'reload' })).catch(() => {})));
  } catch {
    /* senza rete: le lezioni arriveranno alla prossima apertura */
  }
}

async function cacheAudio(cache) {
  try {
    const res = await fetch('audio/index.json', { cache: 'no-cache' });
    const index = await res.json();
    const files = new Set();
    Object.values(index).forEach((slots) => Object.values(slots).forEach((list) => list.forEach((f) => files.add('audio/clips/' + f))));
    const missing = [];
    for (const f of files) {
      if (await cache.match(f)) continue;
      // il nome del file cambia se cambia la frase o la voce: la registrazione della versione prima va bene com'è
      const old = await caches.match(f);
      if (old) await cache.put(f, old);
      else missing.push(f);
    }
    // a gruppi, per non intasare la rete del telefono
    for (let i = 0; i < missing.length; i += 20) await cache.addAll(missing.slice(i, i + 20));
  } catch {
    /* senza rete: le registrazioni arriveranno alla prossima apertura */
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(async (c) => {
        await c.addAll(CORE.map((f) => new Request(f, { cache: 'reload' })));
        await cacheLessons(c);
        await cacheAudio(c);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
