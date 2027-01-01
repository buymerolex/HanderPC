// Themes: 13 built-in themes (each with a dark and a light palette), custom themes, live preview,
// import/export. Every colour lives in CSS variables on <html>, so switching a theme repaints the
// whole app at once (the manga reader has its own set of --reader-* variables, including the page
// background behind the images, which is independent from the rest of the app).
//
// The theme picker (Theme / Typography / Layout tabs) opens from Settings → Themes. The Theme tab
// holds the dark-mode switch, the theme cards and the annotation highlighter colour.

const KEY = 'hander:themes';

// The colour of every editable variable, in the order the presets below list them.
export const FIELDS = [
  { group: 'App', key: 'bg', css: '--obsidian', label: 'App background' },
  { group: 'App', key: 'panel', css: '--charcoal', label: 'Panels & cards' },
  { group: 'App', key: 'elev', css: '--deep', label: 'Bars (header, footer)' },
  { group: 'App', key: 'border', css: '--slate', label: 'Borders' },
  { group: 'App', key: 'accent', css: '--accent', label: 'Accent' },
  { group: 'App', key: 'accent2', css: '--accent2', label: 'Secondary accent & icons' },
  { group: 'App', key: 'gold', css: '--gold', label: 'Highlight (buttons, headings)' },
  { group: 'App', key: 'text', css: '--ivory', label: 'Text' },
  { group: 'App', key: 'muted', css: '--muted-text', label: 'Muted text' },
  { group: 'Reader', key: 'rbg', css: '--reader-bg', label: 'Page background (behind manga)' },
  { group: 'Reader', key: 'rbar', css: '--reader-toolbar', label: 'Reader toolbar & footer' },
  { group: 'Reader', key: 'rpanel', css: '--reader-panel', label: 'Reader panel & popups' },
  { group: 'Reader', key: 'rtext', css: '--reader-text', label: 'Reader text' },
  { group: 'Reader', key: 'rmuted', css: '--reader-muted', label: 'Reader muted text' },
  { group: 'Reader', key: 'rborder', css: '--reader-border', label: 'Reader borders' },
  { group: 'Reader', key: 'raccent', css: '--reader-accent', label: 'Reader accent' },
  { group: 'Reader', key: 'rprogress', css: '--reader-progress', label: 'Reader progress bar' },
  { group: 'Reader', key: 'rhover', css: '--reader-hover', label: 'Reader hover background' },
  { group: 'Reader', key: 'rpopup', css: '--reader-popup', label: 'Reader popups & tooltips' },
  { group: 'Reader', key: 'rtrack', css: '--reader-track', label: 'Reader placeholders & tracks' }
];
export const KEYS = FIELDS.map((f) => f.key);

/* ================================================================ colour helpers */

function hex2(n) { return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'); }
function rgb(hex) {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : '#000000';
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
function mix(a, b, t) {
  const A = rgb(a), B = rgb(b);
  return '#' + [0, 1, 2].map((i) => hex2(A[i] + (B[i] - A[i]) * t)).join('');
}
function rgba(hex, alpha) {
  const [r, g, b] = rgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const isLight = (colors) => luminance(colors.bg || '#000000') > 0.45;

// Reads a colour typed or pasted by the user: #abc, #aabbcc, abc, aabbcc, #aabbccdd.
export function cleanHex(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  if (/^#[0-9a-f]{8}$/.test(s)) s = s.slice(0, 7);
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
}

function normalise(input) {
  const src = (input && typeof input === 'object') ? input : {};
  return Object.fromEntries(KEYS.map((k) => [k, cleanHex(src[k]) || '#000000']));
}

// Builds a full 20-colour palette from a handful of colours. Everything not given is derived.
function buildPal(s) {
  const dark = luminance(s.bg) < 0.45;
  const bg = s.bg, text = s.text, accent = s.accent;
  const panel = s.panel || mix(bg, text, dark ? 0.055 : 0.03);
  const elev = s.elev || mix(bg, panel, 0.45);
  const border = s.border || mix(bg, text, dark ? 0.17 : 0.13);
  const accent2 = s.accent2 || mix(accent, text, 0.32);
  const gold = s.gold || accent;
  const muted = s.muted || mix(text, bg, 0.38);
  const rbg = s.rbg || (dark ? mix(bg, '#000000', 0.5) : mix(bg, '#ffffff', 0.45));
  const rbar = s.rbar || panel, rpanel = s.rpanel || panel;
  const rtext = s.rtext || text, rmuted = s.rmuted || muted, rborder = s.rborder || border;
  const raccent = s.raccent || accent, rprogress = s.rprogress || accent;
  const rhover = s.rhover || mix(rpanel, raccent, dark ? 0.16 : 0.12);
  const rpopup = s.rpopup || mix(rpanel, rbg, 0.4);
  const rtrack = s.rtrack || mix(rpanel, rtext, dark ? 0.14 : 0.12);
  return { bg, panel, elev, border, accent, accent2, gold, text, muted, rbg, rbar, rpanel, rtext, rmuted, rborder, raccent, rprogress, rhover, rpopup, rtrack };
}

// id, name, dark palette spec, light palette spec.
const RAW = [
  ['default', 'Default',
    { bg: '#111214', panel: '#1a1c1f', text: '#ece9e4', accent: '#f28a3c', accent2: '#f5a563', gold: '#f28a3c', rbg: '#0b0c0d' },
    { bg: '#f6f4f0', panel: '#ffffff', elev: '#ece8e1', text: '#1f1c18', accent: '#e07a2c', accent2: '#b8621d', gold: '#c96a1f', rbg: '#efece6' }],
  ['gray', 'Gray',
    { bg: '#151618', panel: '#202225', text: '#e8e8e6', accent: '#9aa0a6', accent2: '#c3c7cc', gold: '#d0d0cf', rbg: '#0e0f10' },
    { bg: '#eceded', panel: '#fafafa', elev: '#e2e3e3', text: '#202225', accent: '#5f6368', accent2: '#43464a', gold: '#4a4d50', rbg: '#e2e3e4' }],
  ['sepia', 'Sepia',
    { bg: '#1c1712', panel: '#28201a', text: '#efe2cd', accent: '#c99a5b', accent2: '#dbb682', gold: '#d9a45e', rbg: '#120e0a' },
    { bg: '#f1e6ce', panel: '#f8efdc', elev: '#e6d8bb', text: '#3a2a17', accent: '#96703a', accent2: '#b98a48', gold: '#8a5a22', rbg: '#eadfc6' }],
  ['crimson', 'Crimson',
    { bg: '#160c0e', panel: '#24151a', text: '#f5e4e4', accent: '#e0475b', accent2: '#f07a8a', gold: '#ef6c78', rbg: '#0d0607' },
    { bg: '#fbeeee', panel: '#fff7f7', elev: '#f2dede', text: '#3a1418', accent: '#c23145', accent2: '#9e2436', gold: '#b52a3d', rbg: '#f4e4e4' }],
  ['meadow', 'Meadow',
    { bg: '#0e1710', panel: '#16241a', text: '#e6f0e3', accent: '#6cbf6a', accent2: '#93d68f', gold: '#8fd07f', rbg: '#08100a' },
    { bg: '#eef5ec', panel: '#f8fbf7', elev: '#dfebdc', text: '#1f2e1b', accent: '#3f8f46', accent2: '#2f6e36', gold: '#357a3c', rbg: '#e3eee1' }],
  ['rosewood', 'Rosewood',
    { bg: '#1a1013', panel: '#291a20', text: '#f3e3e8', accent: '#d0668a', accent2: '#e68fae', gold: '#e07a9c', rbg: '#12090c' },
    { bg: '#f8edf0', panel: '#fff8fa', elev: '#efdde3', text: '#3b1c27', accent: '#b3466f', accent2: '#8f3257', gold: '#9c3a60', rbg: '#f2e2e7' }],
  ['azure', 'Azure',
    { bg: '#0c1420', panel: '#142033', text: '#e4ecf7', accent: '#4a9be8', accent2: '#7bbcf5', gold: '#6aaef2', rbg: '#070d16' },
    { bg: '#eef4fb', panel: '#f9fbff', elev: '#dde8f5', text: '#16263a', accent: '#2470c4', accent2: '#1b5699', gold: '#1f5fae', rbg: '#e2ecf7' }],
  ['dawnlight', 'Dawnlight',
    { bg: '#1a1310', panel: '#2a1f18', text: '#f7e8dc', accent: '#f0a061', accent2: '#f7c092', gold: '#f5b375', rbg: '#120c08' },
    { bg: '#fff3e6', panel: '#fffaf3', elev: '#f6e3cd', text: '#3a2618', accent: '#d97d3a', accent2: '#b35f24', gold: '#c46a2a', rbg: '#fbe9d6' }],
  ['ember', 'Ember',
    { bg: '#140d0b', panel: '#231614', text: '#f5e5de', accent: '#e2603a', accent2: '#f08a66', gold: '#f07a4f', rbg: '#0c0706' },
    { bg: '#fbeee8', panel: '#fff8f4', elev: '#f3dfd3', text: '#38190f', accent: '#b8451f', accent2: '#933619', gold: '#a13d1c', rbg: '#f5e2d8' }],
  ['aurora', 'Aurora',
    { bg: '#0b1416', panel: '#122229', text: '#e3f2f1', accent: '#3fd0b6', accent2: '#7be0c8', gold: '#5fd9c0', rbg: '#060d0f' },
    { bg: '#eaf6f4', panel: '#f7fcfb', elev: '#d6ebe7', text: '#12302c', accent: '#169c86', accent2: '#0f7a68', gold: '#12836f', rbg: '#dcefeb' }],
  ['ocean', 'Ocean',
    { bg: '#08121c', panel: '#0f2130', text: '#dfeef7', accent: '#2f9fd0', accent2: '#66bfe4', gold: '#52b0da', rbg: '#040b12' },
    { bg: '#e8f2f8', panel: '#f6fbff', elev: '#d3e5f1', text: '#132c3c', accent: '#1b7aac', accent2: '#145d84', gold: '#186c99', rbg: '#dbe9f3' }],
  ['mist', 'Mist',
    { bg: '#121417', panel: '#1d2126', text: '#e6e9ec', accent: '#8fa3b8', accent2: '#b3c2d1', gold: '#a9bccd', rbg: '#0b0d0f' },
    { bg: '#eef1f4', panel: '#fafbfc', elev: '#dde3e9', text: '#20262d', accent: '#5b7690', accent2: '#44596d', gold: '#4d657b', rbg: '#e3e8ec' }],
  ['amoled', 'AMOLED',
    { bg: '#000000', panel: '#0a0a0a', elev: '#000000', border: '#202020', text: '#f2f2f2', accent: '#f28a3c', accent2: '#f7a565', gold: '#f28a3c', rbg: '#000000' },
    { bg: '#f7f7f7', panel: '#ffffff', elev: '#eeeeee', text: '#111111', accent: '#d9772b', accent2: '#b35f1f', gold: '#c96a1f', rbg: '#efefef' }]
];
const PRESETS = RAW.map(([id, name, d, l]) => ({ id, name, dark: buildPal(d), light: buildPal(l) }));

// Annotation highlighter colours (the selected one is the text selection colour in the reader).
export const HIGHLIGHTERS = ['#f5d64e', '#8fd98a', '#7ec8f2', '#f29ec4', '#b79cf0'];

/* ================================================================ state + apply */

function blank() { return { active: 'default', custom: [], overrides: {}, dark: true, hl: 0 }; }
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || typeof raw !== 'object') return blank();
    const overrides = {};
    if (raw.overrides && typeof raw.overrides === 'object') {
      for (const [id, v] of Object.entries(raw.overrides)) {
        if (!v || typeof v !== 'object') continue;
        if (v.dark || v.light) overrides[id] = {
          dark: v.dark && typeof v.dark === 'object' ? v.dark : undefined,
          light: v.light && typeof v.light === 'object' ? v.light : undefined
        };
        else overrides[id] = { dark: v, light: v }; // older single-palette override
      }
    }
    return {
      active: typeof raw.active === 'string' ? raw.active : 'default',
      custom: Array.isArray(raw.custom)
        ? raw.custom.filter((t) => t && typeof t.id === 'string').map((t) => ({ id: t.id, name: String(t.name || 'Custom'), colors: normalise(t.colors) }))
        : [],
      overrides,
      dark: raw.dark !== false,
      hl: Number.isInteger(raw.hl) ? Math.max(0, Math.min(HIGHLIGHTERS.length - 1, raw.hl)) : 0
    };
  } catch { return blank(); }
}
let state = load();
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* quota */ } }

const preset = (id) => PRESETS.find((p) => p.id === id);
const custom = (id) => state.custom.find((t) => t.id === id);

function withOverride(id, base) {
  const ov = state.overrides[id];
  const o = ov ? (state.dark ? ov.dark : ov.light) : null;
  return o ? normalise({ ...base, ...o }) : { ...base };
}

export function themeList() {
  const list = PRESETS.map((p) => ({
    id: p.id, name: p.name, builtin: true,
    colors: withOverride(p.id, state.dark ? p.dark : p.light),
    dark: p.dark, light: p.light,
    overridden: !!(state.overrides[p.id] && (state.dark ? state.overrides[p.id].dark : state.overrides[p.id].light))
  }));
  for (const t of state.custom) list.push({ id: t.id, name: t.name, builtin: false, colors: { ...t.colors }, dark: t.colors, light: t.colors, overridden: false });
  return list;
}
export function themeColors(id = null, dark = state.dark !== false) {
  const pid = id || activeThemeId();
  const p = preset(pid);
  if (p) return withOverride(pid, dark ? p.dark : p.light);
  const t = custom(pid);
  return t ? { ...t.colors } : { ...PRESETS[0].dark };
}
export function activeThemeId() {
  return themeList().some((t) => t.id === state.active) ? state.active : 'default';
}
export function activeThemeName() {
  const t = themeList().find((x) => x.id === activeThemeId());
  return t ? t.name : 'Default';
}

// Paints a set of colours onto an element (the whole document by default).
export function paintTheme(colors, el = document.documentElement) {
  const c = normalise(colors);
  const s = el.style;
  for (const f of FIELDS) s.setProperty(f.css, c[f.key]);
  const light = isLight(c);
  s.setProperty('--cyan', mix(c.panel, c.accent, 0.55));      // hover / selected fills
  s.setProperty('--muted', rgba(c.text, 0.6));
  s.setProperty('--border-soft', rgba(c.border, 0.65));
  s.setProperty('--on-gold', luminance(c.gold) > 0.45 ? '#0B0E10' : c.bg);
  s.setProperty('--reader-cyan', mix(c.rpanel, c.raccent, 0.32));
  s.setProperty('--reader-scrim', rgba(c.rbg, 0.78));
  s.setProperty('--scrim', rgba(c.bg, 0.78));
  s.setProperty('--hl', HIGHLIGHTERS[state.hl] || HIGHLIGHTERS[0]);
  s.setProperty('color-scheme', light ? 'light' : 'dark');
  return c;
}

export function applyTheme(id) {
  state.active = id;
  save();
  paintTheme(themeColors(id));
  try { window.dispatchEvent(new CustomEvent('hander:theme-changed', { detail: { id } })); } catch { /* ignore */ }
}

// Saves an edited colour set. `id` is the theme being edited: a preset keeps its id (the changes
// are stored as an override of the palette currently shown, so "Restore presets" can undo them),
// a custom theme is updated in place. `asCopy` always creates a new custom theme.
export function saveTheme({ id, name, colors, asCopy = false }) {
  const clean = normalise(colors);
  const title = String(name || '').trim() || 'Custom theme';
  let target = id;
  if (asCopy || !id || (!preset(id) && !custom(id))) {
    target = 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    state.custom.push({ id: target, name: title, colors: clean });
  } else if (preset(id)) {
    const ov = state.overrides[id] || (state.overrides[id] = { dark: undefined, light: undefined });
    if (state.dark) ov.dark = clean; else ov.light = clean;
  } else {
    const t = custom(id);
    t.name = title;
    t.colors = clean;
  }
  state.active = target;
  save();
  paintTheme(themeColors(target));
  try { window.dispatchEvent(new CustomEvent('hander:theme-changed', { detail: { id: target } })); } catch { /* ignore */ }
  return target;
}

export function deleteTheme(id) {
  state.custom = state.custom.filter((t) => t.id !== id);
  delete state.overrides[id];
  if (state.active === id) state.active = 'default';
  save();
  paintTheme(themeColors(state.active));
  try { window.dispatchEvent(new CustomEvent('hander:theme-changed', { detail: { id: state.active } })); } catch { /* ignore */ }
}

// Back to the shipped themes: drops every override and every custom theme.
export function resetPresets() {
  state.active = 'default';
  state.custom = [];
  state.overrides = {};
  save();
  paintTheme(themeColors('default'));
  try { window.dispatchEvent(new CustomEvent('hander:theme-changed', { detail: { id: 'default' } })); } catch { /* ignore */ }
}

export function exportTheme(id = activeThemeId()) {
  const t = themeList().find((x) => x.id === id);
  if (!t) return '';
  return JSON.stringify({ handerTheme: 1, name: t.name, dark: state.dark, colors: t.colors }, null, 2);
}

// Accepts an exported theme (object or JSON text); returns the new theme id, or null.
export function importTheme(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { return null; }
  }
  if (!data || typeof data !== 'object') return null;
  const src = data.colors && typeof data.colors === 'object' ? data.colors : data;
  const colors = normalise(src);
  const given = KEYS.filter((k) => cleanHex(src[k])).length;
  if (given < Math.ceil(KEYS.length / 2)) return null;
  const id = 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  state.custom.push({ id, name: String(data.name || 'Imported theme').slice(0, 40), colors });
  state.active = id;
  save();
  paintTheme(themeColors(id));
  try { window.dispatchEvent(new CustomEvent('hander:theme-changed', { detail: { id } })); } catch { /* ignore */ }
  return id;
}

/* ================================================================ theme editor */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let editing = null; // { id, name, colors, prevActive, fresh }

function renderGrid() {
  const grid = $('#theme-grid');
  if (!grid) return;
  grid.textContent = '';
  const active = activeThemeId();
  for (const t of themeList()) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'theme-card' + (t.id === active ? ' on' : '');
    card.dataset.id = t.id;
    card.title = 'Use ' + t.name;
    card.innerHTML = '<span class="tp-swatch"><i></i><i></i></span><span class="theme-name"></span>';
    const sw = $$('i', card);
    sw[0].style.background = t.colors.bg;
    sw[1].style.background = t.colors.accent;
    $('.theme-name', card).textContent = t.name;
    card.addEventListener('click', () => { applyTheme(t.id); renderGrid(); renderCurrent(); });
    card.addEventListener('dblclick', () => openEditor(t.id));
    grid.appendChild(card);
  }
}

function renderCurrent() {
  const name = $('#theme-current-name'), sub = $('#theme-current-sub'), sw = $('#theme-current-swatches');
  if (!name) return;
  const c = themeColors(activeThemeId());
  name.textContent = activeThemeName();
  if (sub) sub.textContent = state.dark ? 'Dark mode' : 'Light mode';
  if (sw) {
    const dots = $$('i', sw);
    if (dots[0]) dots[0].style.background = c.bg;
    if (dots[1]) dots[1].style.background = c.accent;
  }
}

function renderHighlighter() {
  const box = $('#tp-hl');
  if (!box) return;
  box.textContent = '';
  HIGHLIGHTERS.forEach((colour, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tp-hl-dot' + (i === state.hl ? ' on' : '');
    b.style.background = colour;
    b.dataset.i = String(i);
    b.title = 'Highlighter colour ' + (i + 1);
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', i === state.hl ? 'true' : 'false');
    if (i === state.hl) b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    b.addEventListener('click', () => {
      state.hl = i;
      save();
      paintTheme(themeColors(activeThemeId()));
      renderHighlighter();
    });
    box.appendChild(b);
  });
}

function paintDarkToggle() {
  const sw = $('#tp-dark');
  if (!sw) return;
  sw.classList.toggle('on', state.dark);
  sw.setAttribute('aria-checked', state.dark ? 'true' : 'false');
  const pane = $('.tp-pane[data-pane="theme"]');
  if (pane) pane.classList.toggle('is-light', !state.dark);
}

function refreshThemeUI() {
  renderGrid();
  renderHighlighter();
  renderCurrent();
  paintDarkToggle();
}

function openEditor(id, fresh = false) {
  const list = themeList();
  const base = list.find((t) => t.id === id);
  if (!base) return;
  editing = { id: base.id, name: base.name, colors: { ...base.colors }, prevActive: activeThemeId(), fresh };
  const modal = $('#theme-editor');
  modal.classList.remove('hidden');
  $('#theme-ed-name').textContent = 'Edit theme · ' + base.name;
  $('#theme-ed-title').value = base.name;
  const fields = $('#theme-fields');
  fields.textContent = '';
  let group = '';
  for (const f of FIELDS) {
    if (f.group !== group) {
      group = f.group;
      const h = document.createElement('h4');
      h.textContent = group === 'App' ? 'App colours' : 'Reader colours (manga reader)';
      fields.appendChild(h);
    }
    const row = document.createElement('label');
    row.className = 'theme-field';
    row.innerHTML = `<span class="tf-label"></span><input type="color"><input type="text" class="tf-hex" maxlength="7" spellcheck="false" autocomplete="off">`;
    $('.tf-label', row).textContent = f.label;
    const pick = $('input[type=color]', row), hex = $('.tf-hex', row);
    pick.value = editing.colors[f.key];
    hex.value = editing.colors[f.key];
    pick.addEventListener('input', () => {
      editing.colors[f.key] = pick.value;
      hex.value = pick.value;
      paintTheme(editing.colors);
    });
    hex.addEventListener('change', () => {
      const v = cleanHex(hex.value);
      if (!v) { hex.value = editing.colors[f.key]; return; }
      editing.colors[f.key] = v;
      hex.value = v;
      pick.value = v;
      paintTheme(editing.colors);
    });
    fields.appendChild(row);
  }
  paintTheme(editing.colors); // live preview on the real app
  const del = $('#theme-ed-ed');
  if (del) del.classList.toggle('hidden', base.builtin);
}

function closeEditor(revert) {
  const e = editing;
  editing = null;
  $('#theme-editor').classList.add('hidden');
  if (e && revert) {
    // Nothing was saved while editing, so repainting from the saved state undoes the preview.
    // A theme created with "New theme" but never saved is dropped again.
    if (e.fresh) state.custom = state.custom.filter((t) => t.id !== e.id);
    paintTheme(themeColors(activeThemeId()));
  }
  refreshThemeUI();
}

function commitEditor(asCopy) {
  if (!editing) return;
  const name = $('#theme-ed-title').value.trim() || editing.name;
  const e = editing;
  editing = null;
  saveTheme({ id: asCopy ? null : e.id, name, colors: e.colors, asCopy });
  $('#theme-editor').classList.add('hidden');
  refreshThemeUI();
}

/* ================================================================ layout tab (content width, motion, scrollbars) */

const LAYOUT_KEY = 'hander:layout';
const LAYOUT_DEFAULTS = { pageMax: 1080, reduceMotion: false, hideScrollbars: false };
function loadLayout() {
  try { return { ...LAYOUT_DEFAULTS, ...(JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') || {}) }; }
  catch { return { ...LAYOUT_DEFAULTS }; }
}
function saveLayout(l) { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(l)); } catch { /* quota */ } }
function applyLayout() {
  const l = loadLayout();
  const max = Math.max(700, Math.min(1400, Number(l.pageMax) || 1080));
  document.documentElement.style.setProperty('--page-max', max + 'px');
  document.body.classList.toggle('reduce-motion', !!l.reduceMotion);
  document.body.classList.toggle('hide-scrollbars', !!l.hideScrollbars);
  return { ...l, pageMax: max };
}
function paintLayout() {
  const l = applyLayout();
  const r = $('#tp-pagemax'), v = $('#tp-pagemax-val'), m = $('#tp-motion'), s = $('#tp-scrollbars');
  if (r) { r.value = l.pageMax; r.style.setProperty('--p', ((l.pageMax - 700) / 700) * 100 + '%'); }
  if (v) v.textContent = l.pageMax + 'px';
  if (m) m.checked = !!l.reduceMotion;
  if (s) s.checked = !!l.hideScrollbars;
}

/* ================================================================ typography tab (shared with Settings → Text size / Typeface) */

function paintTypography() {
  const cur = $('#font-seg button.on');
  const font = cur ? cur.dataset.font : 'garamond';
  for (const b of $$('#tp-font button')) b.classList.toggle('on', b.dataset.font === font);
  const fs = $('#fs-range');
  const tp = $('#tp-fs'), tv = $('#tp-fs-val');
  if (fs && tp) {
    tp.value = fs.value;
    tp.style.setProperty('--p', ((Number(tp.value) - Number(tp.min)) / (Number(tp.max) - Number(tp.min) || 1)) * 100 + '%');
    if (tv) tv.textContent = fs.value + 'px';
  }
}

/* ================================================================ theme picker + settings wiring */

function showPane(name) {
  for (const b of $$('.tp-tab')) b.classList.toggle('on', b.dataset.tp === name);
  for (const p of $$('.tp-pane')) p.classList.toggle('hidden', p.dataset.pane !== name);
  if (name === 'type') paintTypography();
  if (name === 'layout') paintLayout();
}

function openPicker() {
  const m = $('#theme-picker');
  if (!m) return;
  refreshThemeUI();
  showPane('theme');
  m.classList.remove('hidden');
}
function closePicker() { $('#theme-picker')?.classList.add('hidden'); }

export function initThemeUI() {
  paintTheme(themeColors(activeThemeId()));
  applyLayout();
  refreshThemeUI();
  paintTypography();

  // Settings → Themes: current theme card opens the picker.
  $('#theme-open')?.addEventListener('click', openPicker);
  $('#tp-close')?.addEventListener('click', closePicker);
  $('#theme-picker')?.addEventListener('mousedown', (e) => { if (e.target.id === 'theme-picker') closePicker(); });
  for (const b of $$('.tp-tab')) b.addEventListener('click', () => showPane(b.dataset.tp));

  // Dark mode switch
  $('#tp-dark')?.addEventListener('click', () => {
    state.dark = !state.dark;
    save();
    paintTheme(themeColors(activeThemeId()));
    refreshThemeUI();
  });

  // Theme editor buttons
  $('#theme-edit')?.addEventListener('click', () => openEditor(activeThemeId()));
  $('#theme-new')?.addEventListener('click', () => {
    const id = 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    state.custom.push({ id, name: 'My theme', colors: { ...themeColors(activeThemeId()) } });
    save();
    openEditor(id, true);
  });
  $('#theme-reset')?.addEventListener('click', () => { resetPresets(); refreshThemeUI(); });
  $('#theme-export')?.addEventListener('click', () => {
    const text = exportTheme();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'hander-theme-' + activeThemeId().replace(/[^a-z0-9-]/gi, '') + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  });
  $('#theme-import')?.addEventListener('click', () => $('#theme-import-file')?.click());
  $('#theme-import-file')?.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const id = importTheme(await file.text().catch(() => ''));
    refreshThemeUI();
    if (!id) { try { toastNote('That file is not a Hander theme.'); } catch { /* ignore */ } }
    else { try { toastNote('Theme imported and applied.'); } catch { /* ignore */ } }
  });

  // Typography tab: drives the existing Settings controls so both stay in sync.
  for (const b of $$('#tp-font button')) {
    b.addEventListener('click', () => {
      const target = $(`#font-seg button[data-font="${b.dataset.font}"]`);
      if (target) target.click();
      paintTypography();
    });
  }
  $('#tp-fs')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    const fs = $('#fs-range');
    if (fs) { fs.value = String(v); fs.dispatchEvent(new Event('input', { bubbles: true })); }
    e.target.style.setProperty('--p', ((v - Number(e.target.min)) / (Number(e.target.max) - Number(e.target.min) || 1)) * 100 + '%');
    const tv = $('#tp-fs-val'); if (tv) tv.textContent = v + 'px';
  });
  window.addEventListener('hander:settings-applied', paintTypography);

  // Layout tab
  $('#tp-pagemax')?.addEventListener('input', (e) => {
    const l = loadLayout();
    l.pageMax = Number(e.target.value);
    saveLayout(l);
    paintLayout();
  });
  $('#tp-motion')?.addEventListener('change', (e) => {
    const l = loadLayout(); l.reduceMotion = e.target.checked; saveLayout(l); applyLayout();
  });
  $('#tp-scrollbars')?.addEventListener('change', (e) => {
    const l = loadLayout(); l.hideScrollbars = e.target.checked; saveLayout(l); applyLayout();
  });

  // Theme editor modal
  $('#theme-ed-close')?.addEventListener('click', () => closeEditor(true));
  $('#theme-ed-cancel')?.addEventListener('click', () => closeEditor(true));
  $('#theme-editor')?.addEventListener('mousedown', (e) => { if (e.target.id === 'theme-editor') closeEditor(true); });
  $('#theme-ed-save')?.addEventListener('click', () => commitEditor(false));
  $('#theme-ed-copy')?.addEventListener('click', () => commitEditor(true));
  $('#theme-ed-ed')?.addEventListener('click', () => {
    if (!editing) return;
    const id = editing.id;
    editing = null;
    deleteTheme(id);
    $('#theme-editor').classList.add('hidden');
    refreshThemeUI();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (editing) { e.stopPropagation(); closeEditor(true); return; }
    if (!$('#theme-picker')?.classList.contains('hidden')) { e.stopPropagation(); closePicker(); }
  }, true);
}

// Optional notifier, set by the app so this module does not need to import app.js.
let toastNote = () => {};
export function onThemeToast(fn) { if (typeof fn === 'function') toastNote = fn; }
