// Piccoli suoni di risposta (giusto, sbagliato, tappa finita, lezione finita), sintetizzati: nessun file da scaricare.
// Si spengono nelle Impostazioni.

import { audioContext } from './audio.js';

let enabled = true;

export function setEnabled(v) {
  enabled = v !== false;
}

function tone(ctx, { freq, start, dur, type = 'sine', gain = 0.12, to = null }) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  if (to) o.frequency.exponentialRampToValueAtTime(to, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(start);
  o.stop(start + dur + 0.02);
}

function play(notes) {
  if (!enabled) return;
  const ctx = audioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const t = ctx.currentTime + 0.01;
    notes.forEach((n) => tone(ctx, { ...n, start: t + (n.at || 0) }));
  } catch {
    /* niente: i suoni sono un di più */
  }
}

export const right = () => play([{ freq: 659.3, dur: 0.12 }, { freq: 987.8, dur: 0.22, at: 0.09 }]);
export const wrong = () => play([{ freq: 220, to: 160, dur: 0.28, type: 'triangle', gain: 0.1 }]);
export const stage = () => play([{ freq: 659.3, dur: 0.14 }, { freq: 784, dur: 0.14, at: 0.11 }, { freq: 1046.5, dur: 0.3, at: 0.22, gain: 0.1 }]);
export const finish = () =>
  play([
    { freq: 523.3, dur: 0.16 },
    { freq: 659.3, dur: 0.16, at: 0.12 },
    { freq: 784, dur: 0.16, at: 0.24 },
    { freq: 1046.5, dur: 0.42, at: 0.36, gain: 0.1 },
  ]);
