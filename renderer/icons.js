// Hand-drawn stroke icons. No emojis, no icon font.
const P = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  prev: '<path d="M18 5l-8 7 8 7"/><path d="M6 5v14"/>',
  next: '<path d="M6 5l8 7-8 7"/><path d="M18 5v14"/>',
  play: '<path d="M8 5.5v13l11-6.5z"/>',
  pause:
    '<rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/>',
  settings:
    '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  folder:
    '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.2-4.2"/>',
  book:
    '<path d="M12 6c-2-1.5-5-2-8-1.5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5v-13C17 4 14 4.5 12 6z"/><path d="M12 6v13"/>',
  manga:
    '<rect x="4" y="3.5" width="16" height="17" rx="2.4"/><circle cx="9" cy="9.3" r="1.5"/><path d="M5.2 17.6l4.6-4.7 3 3 2.5-2.5 3.5 3.6"/><path d="M20 7.5h1.2v9H20"/>',
  volume: '<path d="M4 10v4h3l5 4V6L7 10z"/><path d="M16 9a4 4 0 0 1 0 6"/>',
  wifiOff:
    '<path d="M3 9.5a13 13 0 0 1 18 0"/><path d="M6 13a8.5 8.5 0 0 1 12 0"/><path d="M9 16.5a4 4 0 0 1 6 0"/><path d="M12 20h.01"/><path d="M17 17.5l4 4M21 17.5l-4 4"/>',
  library:
    '<rect x="3.5" y="5" width="4.5" height="15" rx="1.2"/><rect x="9.5" y="3" width="4.5" height="17" rx="1.2"/><path d="M15.8 7l3.6-1 3 13.4-3.6 1z"/>',
  heart:
    '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  heartFill:
    '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  download:
    '<path d="M12 4v11"/><path d="M7.5 11l4.5 4.5L16.5 11"/><path d="M5 19.5h14"/>',
  trash:
    '<path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.5 7l1 12.2h9l1-12.2"/><path d="M10 10.5v5.5M14 10.5v5.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  bookmark: '<path d="M7 4.5h10a1 1 0 0 1 1 1V20l-6-4-6 4V5.5a1 1 0 0 1 1-1z"/>',
  bookmarkFill: '<path d="M7 4.5h10a1 1 0 0 1 1 1V20l-6-4-6 4V5.5a1 1 0 0 1 1-1z"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  ghost:
    '<path d="M5 19V11a7 7 0 0 1 14 0v8l-2.4-1.8L14.2 19 12 17.4 9.8 19 7.4 17.2z"/><path d="M9.6 11.2h.01M14.4 11.2h.01"/>',
  palette:
    '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.5 0 2.3-1 2.3-2 0-.6-.2-1-.6-1.4-.4-.4-.6-.8-.6-1.3 0-1 .8-1.8 1.8-1.8h1.9A4.8 4.8 0 0 0 21 9.2C21 6 17 3.5 12 3.5z"/><path d="M7.6 11.4h.01M10.6 7.6h.01M15 8.2h.01M17 12.4h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.2"/><path d="M12 7.5V12l3 2"/>',
  ruler: '<path d="M4 15.5L15.5 4 20 8.5 8.5 20z"/><path d="M8 11.5l1.6 1.6M11 8.5l1.6 1.6M14 5.5l1.6 1.6"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6"/>',
  pageSingle: '<rect x="6.5" y="3.5" width="11" height="17" rx="1.6"/>',
  pageDouble: '<rect x="3" y="4.5" width="8.4" height="15" rx="1.4"/><rect x="12.6" y="4.5" width="8.4" height="15" rx="1.4"/>',
  pageLong: '<rect x="6.5" y="2.5" width="11" height="6.5" rx="1.4"/><rect x="6.5" y="10.5" width="11" height="4.5" rx="1.4"/><rect x="6.5" y="16.5" width="11" height="5" rx="1.4"/>',
  pageWide: '<rect x="2.5" y="6" width="19" height="12" rx="1.6"/><path d="M9 6v12M15 6v12"/>',
  barHidden: '<rect x="3" y="10" width="18" height="4" rx="2" stroke-dasharray="2 3"/>',
  barLight: '<rect x="3" y="10.8" width="18" height="2.4" rx="1.2"/>',
  barNormal: '<rect x="3" y="9" width="18" height="6" rx="2"/><path d="M7 12h7"/>',
  posBottom: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 17.5h18"/>',
  posLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7.5 4v16"/>',
  posRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M16.5 4v16"/>',
  pointer: '<path d="M6 3.5l12.5 7.2-5.4 1.6 3 6.1-2.4 1.2-3-6.1-4.1 3.8z"/>'
};

const FILLED = new Set(['play', 'pause', 'heartFill', 'bookmarkFill']);

export function icon(name, size = 22) {
  const body = P[name] || '';
  const fill = FILLED.has(name) ? 'currentColor' : 'none';
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${fill}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
