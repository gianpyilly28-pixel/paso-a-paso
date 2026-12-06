// Icone disegnate a tratto (24×24), tutte nostre. Testo fisso: nessun dato dell'utente passa di qui.

const P = {
  home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11.5h13V9"/><path d="M10 20.5v-5.5h4v5.5"/>',
  path: '<circle cx="6" cy="19" r="2.4"/><circle cx="18" cy="5" r="2.4"/><path d="M8.4 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.6"/>',
  cards: '<rect x="3.5" y="7" width="13" height="14" rx="2.2"/><path d="M7.5 3.5h11a2 2 0 0 1 2 2V17"/>',
  sliders: '<path d="M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1"/><circle cx="15" cy="6.5" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17.5" r="2"/>',
  speaker: '<path d="M11 5.5 6.5 9H3.5v6h3l4.5 3.5z" fill="currentColor"/><path d="M15.3 8.7a4.7 4.7 0 0 1 0 6.6"/><path d="M18.2 5.8a8.8 8.8 0 0 1 0 12.4"/>',
  slow: '<path d="M11 5.5 6.5 9H3.5v6h3l4.5 3.5z" fill="currentColor"/><path d="M15.3 8.7a4.7 4.7 0 0 1 0 6.6"/>',
  mic: '<rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  flame: '<path d="M12 21.5c3.9 0 6.8-2.6 6.8-6.4 0-3.1-1.9-5.4-3.5-7-.4 1.8-1.3 3-2.5 3.5.3-3.2-1-6.4-4.2-8.6.2 2.9-1.4 5-2.9 6.8-1.6 1.9-2.5 3.6-2.5 5.6 0 3.6 2.9 6.1 8.8 6.1z" fill="currentColor" stroke="none"/>',
  bolt: '<path d="M13.5 2.5 4.5 14h7l-1 7.5 9-11.5h-7z" fill="currentColor" stroke="none"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  back: '<path d="M15 5 8 12l7 7"/>',
  star: '<path d="m12 3.2 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="currentColor" stroke="none"/>',
  trophy: '<path d="M8 4h8v5.5a4 4 0 0 1-8 0z"/><path d="M8 6H5.2a3 3 0 0 0 3 4.2M16 6h2.8a3 3 0 0 1-3 4.2M12 13.5V17M8.5 21h7M9.5 17h5"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  replay: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5V9h4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  suitcase: '<rect x="3.5" y="7.5" width="17" height="12.5" rx="2.5"/><path d="M9 7.5V5.5a1.8 1.8 0 0 1 1.8-1.8h2.4A1.8 1.8 0 0 1 15 5.5v2M3.5 12.5h17M10.5 12.5v2h3v-2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  shift: '<path d="M12 3.5 3.5 12.5H8v7h8v-7h4.5z"/>',
  erase: '<path d="M9 5.5h11a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H9L2.5 12z"/><path d="m11.5 9.5 5 5M16.5 9.5l-5 5"/>',
};

/** Un'icona come elemento <span> con dentro l'SVG. */
export function icon(name, cls = '') {
  const s = document.createElement('span');
  s.className = 'ic' + (cls ? ' ' + cls : '');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;
  return s;
}
