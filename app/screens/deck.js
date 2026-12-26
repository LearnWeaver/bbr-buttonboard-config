// Touch screen (IMPLEMENTATION.md §143): the button deck a disp4 shows. Click
// a button on the picture of the screen, or touch it on the real one, and
// change its words, icon, colour and what it does. The deck is saved on the
// screen itself, or in a file.
//
// Saving is all there is to it: the screen shows the buttons and turns the
// pages (PROTOCOL.md §14.13), and the board, as a keyboard, sends what they do
// (§8.9). Nothing runs on the computer. Opening apps and web pages is the
// exception, for tools/ds_deck.py. While this page is open each edit goes to
// the screen as a rough copy; the sharp pictures go when it is saved.
import { state, setStatus, render as rerender, pushMap, refreshMap } from '../app.js';
import { esc } from '../ui.js';
import * as D from '../../src/deck.js';
import { slotCrc } from '../../src/dispattr.js';
import { actionText } from '../../src/desk.js';
import { hex16 } from '../../src/util.js';
import { withKeyAction } from '../model.js';
import { dmxTiles, lightJob, lightText } from '../../src/dmx.js';
import { scenesOn, forgetScenes } from './lighting.js';

const BASE = new URL('../../decks/', import.meta.url);
const PALETTE = [['Blue', '#1E6FD9'], ['Teal', '#1F7A8C'], ['Green', '#1F9D4D'], ['Orange', '#B4541A'], ['Red', '#C8372D'],
  ['Pink', '#B0307F'], ['Purple', '#7A3FB0'], ['Indigo', '#3A64C8'], ['Grey', '#6B7280'], ['Slate', '#4A5160']];
const KINDS = [['keys', 'Press a shortcut'], ['media', 'Control music'], ['volume', 'Change the volume'], ['page', 'Go to a page'],
  ['light', 'Control the lights'], ['system', 'Lock or sleep'], ['app', 'Open an app'], ['url', 'Open a web page'], ['panel', 'Show the Info Panel']];
const MAC = /Mac|iP/.test(navigator.platform);
/** Whose shortcuts the deck sends: as it says, else this computer's. */
const isMac = () => (ed.deck.os ? ed.deck.os === 'mac' : MAC);
const FRESH = { app: '', url: 'https://', media: 'play', volume: 6, keys: '', system: 'screen_off' };
const SS = 8;                                 // drawn this much larger, then averaged down, as ds_deck.py does

const ed = {
  deck: null, icons: null, page: 0, cell: 0,
  saved: null,                                // the deck's text as last saved or opened
  from: '',                                   // where it came from, in words
  loading: null, readFrom: null,              // the tile whose slot has been read, by uid
  busy: null,                                 // {text, done}: reading or saving
  sent: new Map(), pushing: false, again: false,
  running: false,                             // the screen runs its deck: nothing sent to it since it was saved
  replug: false,
};

const deckTile = () => (state.client ? state.tiles.find(t => t.state === 'online' && D.isDeckTile(t)) : null) ?? null;
const dirty = () => D.deckText(ed.deck) !== ed.saved;
const button = () => D.cellOf(ed.deck, ed.page, ed.cell).button;
const isPageKey = (c) => c === 8 && ed.deck.pages.length > 1;

export const live = true;
/** A touch on the real screen selects that button; the page key turns the page. */
export function onPress({ addr, key }) {
  if (!ed.deck || ed.busy || ed.running || key > 8 || deckTile()?.addr !== addr) return;
  choose(key);
}
export function enter() { ed.sent.clear(); forgetScenes(); }     // the scenes may have been saved again since
/** The board was unplugged: nothing here may look connected. The deck being edited stays. */
export function gone() {
  Object.assign(state, { client: null, hello: null, tiles: [], map: null });
  ed.sent.clear(); ed.busy = null;
  setStatus(ed.replug ? 'The board is a keyboard once it is plugged back in, and the screen runs the deck. Connect again only to change something.' : 'The board was unplugged. Connect it again to save.');
  ed.replug = false;
  rerender();
}
// Closing the page with edits not saved: give the screen its own deck back, if there is time for one line.
addEventListener('pagehide', () => { if (location.hash === '#deck') leave(); });
/** The rough copy goes, and the screen's own deck comes back. */
export function leave() {
  const t = deckTile();
  if (t && D.runsItself(t) && !ed.running && !ed.busy) state.client.dispClear(t.addr).catch(() => {});
  ed.sent.clear();
}

// ---- opening and saving ------------------------------------------------------------

function use(deck, from) {
  Object.assign(ed, { deck: D.tidyDeck(deck), page: 0, cell: 0, from });
  ed.saved = D.deckText(ed.deck);
}

async function load() {
  if (!ed.icons) {
    const get = async (n) => { const r = await fetch(new URL(n, BASE), { cache: 'no-store' }); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r.json(); };
    ed.icons = await get('icons.json');
    use(await get('start.json'), 'the starter deck');
  }
  const t = deckTile();
  if (!t || ed.readFrom === t.uidFull || dirty()) return;     // edits made before connecting are not thrown away
  ed.readFrom = t.uidFull;
  ed.busy = { text: 'Reading the deck on the screen', done: 0 };
  rerender();
  try {
    const seen = {}, d = await D.readDeck(state.client, t, progress, keptPicture, seen);
    ed.running = false;
    for (const p of d?.pages ?? []) for (const b of p.buttons ?? []) if (b?.image) keepPicture(b.image);
    if (d) {
      const why = D.deckProblem(d, ed.icons);
      if (why) setStatus(`The deck on the screen was not opened: ${why}`, 'fault');
      else {
        use(d, 'the screen');
        ed.running = seen.runs;
        if (D.runsItself(t) && !seen.runs) ed.saved = null;    // kept by an older version, which only a program ran: save it again
      }
    }
  } catch (e) { setStatus(`Could not read the deck on the screen: ${e.message}`, 'fault'); }
  ed.busy = null;
}

function progress(done, total) {
  if (ed.busy) ed.busy.done = done / total;
  const i = document.querySelector('#deck-progress i');
  if (i) i.style.width = `${Math.round(100 * done / total)}%`;
}

// Pictures read or saved here before: half a minute each to read back over the bus.
const KEPT = 'bb-deck-picture-';
function keepPicture(text) {
  const bytes = D.from64(text);
  try { localStorage.setItem(`${KEPT}${slotCrc(bytes)}-${bytes.length}`, text); } catch { /* full: it is read from the screen next time */ }
}
function keptPicture(crc, len) {
  const text = localStorage.getItem(`${KEPT}${crc}-${len}`), bytes = text && D.from64(text);
  return bytes && slotCrc(bytes) === crc ? bytes : null;
}

const plan = () => D.planDeck(ed.deck, artOf, isMac());

/** Save a deck the screen runs itself: its pictures, its page table, then what the board sends for each key. */
async function saveRunning(t) {
  ed.deck = { ...ed.deck, os: isMac() ? 'mac' : 'windows' };
  const p = plan();
  D.deckMap(state.map, t.addr, p.keys, (m, k, a) => withKeyAction(m, t.addr, k, a));     // no button numbers left is found out first
  const { sent } = await D.storeRunning(state.client, t, ed.deck, p, progress);
  await state.client.mapSet(D.deckMap(state.map, t.addr, p.keys, (m, k, a) => withKeyAction(m, t.addr, k, a)));
  await refreshMap();
  if (p.keys.some((k, i) => k.light && !lightJob(state.map, t.addr, i))) throw new Error('the main module\'s firmware cannot play lighting scenes: update it first');
  await state.client.save();
  await refreshMap();
  for (const pg of ed.deck.pages) for (const b of pg.buttons) if (b?.image) keepPicture(b.image);
  await state.client.dispClear(t.addr);
  ed.running = true;
  setStatus(`Saved, and running on the screen (${sent} new ${sent === 1 ? 'picture' : 'pictures'}).`);
}

async function save() {
  const t = deckTile();
  if (!t || ed.busy) return;
  ed.busy = { text: 'Saving on the screen', done: 0 };
  rerender();
  try {
    while (ed.pushing) await new Promise(r => setTimeout(r, 20));
    if (D.runsItself(t)) await saveRunning(t);
    else {
      await D.storeDeck(state.client, t, ed.deck, progress);
      setStatus('Saved on the screen. Close this page, then start ds_deck.py to use it.');
    }
    ed.saved = D.deckText(ed.deck); ed.from = 'the screen'; ed.readFrom = t.uidFull;
  } catch (e) { setStatus(`Not saved: ${e.message}`, 'fault'); }
  ed.busy = null;
  rerender();
}

function saveFile() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([D.deckText(ed.deck)], { type: 'application/json' }));
  a.download = 'deck.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function openFile(file) {
  try {
    if (file.size > 4e6) throw new Error('too big to be a deck');
    const d = JSON.parse(await file.text());
    const why = D.deckProblem(d, ed.icons);
    if (why) throw new Error(why);
    use(d, file.name);
    ed.saved = null;                          // not on the screen yet
    ed.running = false;
    setStatus(`Opened ${file.name}`);
  } catch (e) { setStatus(`${file.name} was not opened: ${e instanceof SyntaxError ? 'it is not a deck file' : e.message}`, 'fault'); }
  rerender();
}

// ---- drawing -----------------------------------------------------------------------------

function drawIcon(g, ops, x, y, u, paper) {
  const X = (v) => x + v * u, Y = (v) => y + v * u;
  g.lineJoin = g.lineCap = 'round';
  for (const [op, ...a] of ops) {
    const ink = op === 'ring' || op === 'arc' || a[a.length - 1] ? '#fff' : paper;
    g.fillStyle = g.strokeStyle = ink;
    g.beginPath();
    if (op === 'poly') { a[0].forEach(([p, q]) => g.lineTo(X(p), Y(q))); g.closePath(); g.fill(); }
    else if (op === 'line') { a[0].forEach(([p, q]) => g.lineTo(X(p), Y(q))); g.lineWidth = a[1] * u; g.stroke(); }
    else if (op === 'box') { g.roundRect(X(a[0]), Y(a[1]), (a[2] - a[0]) * u, (a[3] - a[1]) * u, a[4] * u); g.fill(); }
    else if (op === 'disc') { g.arc(X(a[0]), Y(a[1]), a[2] * u, 0, 7); g.fill(); }
    else if (op === 'ring') {                 // Pillow's outline is inside the ellipse
      const [cx, cy, r, w, squash] = a;
      g.lineWidth = w * u; g.ellipse(X(cx), Y(cy), (r * squash - w / 2) * u, (r - w / 2) * u, 0, 0, 7); g.stroke();
    } else if (op === 'arc') {
      const [cx, cy, r, s, e, w] = a;
      g.lineCap = 'butt'; g.lineWidth = w * u; g.arc(X(cx), Y(cy), (r - w / 2) * u, s * Math.PI / 180, e * Math.PI / 180); g.stroke(); g.lineCap = 'round';
    }
  }
}

/** The label on one line if it fits, else broken at a space into two, each cut to fit. */
function labelLines(g, text, room) {
  const w = (s) => g.measureText(s).width;
  const cut = (s) => { if (w(s) <= room) return s; let c = [...s]; while (c.length && w(`${c.join('')}..`) > room) c.pop(); return `${c.join('').trimEnd()}..`; };
  const words = text.split(/\s+/).filter(Boolean);
  if (w(text) <= room || words.length < 2) return [cut(text)];
  const parts = (k) => [words.slice(0, k).join(' '), words.slice(k).join(' ')];
  let best = 1;
  for (let k = 2; k < words.length; k++) if (Math.max(...parts(k).map(w)) < Math.max(...parts(best).map(w))) best = k;
  return parts(best).map(cut);
}

let big = null;
const masks = new Map();
/** The white part of a card: the icon and the label, 0 to 255 a pixel. */
function maskOf(b, dots, size = D.CELL) {
  const key = JSON.stringify([b.label, b.icon, dots, size]);
  if (masks.has(key)) return masks.get(key);
  const N = D.CELL * SS;
  big ??= Object.assign(document.createElement('canvas'), { width: N, height: N });
  const g = big.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
  if (dots) {
    const [n, at] = dots, pitch = Math.min(12, Math.floor(60 / n));
    g.fillStyle = '#fff';
    for (let i = 0; i < n; i++) { g.beginPath(); g.arc((40 + (i - (n - 1) / 2) * pitch) * SS, 28 * SS, (i === at ? 4 : 2) * SS, 0, 7); g.fill(); }
  }
  g.font = `bold ${12 * SS}px Arial, Helvetica, "DejaVu Sans", sans-serif`;
  g.textAlign = 'center';
  const lines = b.label ? labelLines(g, b.label, (D.CELL - 2 * D.INSET - 6) * SS) : [];
  const ops = ed.icons[b.icon];
  if (ops) drawIcon(g, ops, 24 * SS, (!lines.length ? 24 : lines.length === 1 ? 14 : 9) * SS, SS, '#000');
  let y = lines.length === 1 ? 61 : 54;
  if (!ops && !dots) y = lines.length === 1 ? 40 : 33;
  g.fillStyle = '#fff';
  lines.forEach((l, i) => {
    const m = g.measureText(l);
    g.fillText(l, N / 2, (y + 14 * i) * SS + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
  });
  const px = g.getImageData(0, 0, N, N).data, out = new Uint8Array(size * size), S = N / size;
  for (let cy = 0; cy < size; cy++) for (let cx = 0; cx < size; cx++) {
    let sum = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) sum += px[((cy * S + j) * N + cx * S + i) * 4];
    out[cy * size + cx] = Math.round(sum / (S * S));
  }
  if (masks.size > 300) masks.clear();
  masks.set(key, out);
  return out;
}

const arts = new Map();
/** A button as the picture the screen keeps, at the glass's own resolution. */
function artOf(b, dots) {
  if (b.image) return D.from64(b.image);
  const key = JSON.stringify([b.label, b.icon, b.colour, dots]);
  if (arts.size > 300) arts.clear();
  if (!arts.has(key)) arts.set(key, D.drawnArt(b.colour ?? D.DEFAULT_COLOUR, maskOf(b, dots, D.FINE)));
  return arts.get(key);
}

/** A file as a button's picture: filled from the middle, cut to the button's shape. */
async function pictureFrom(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('it is not a picture this browser can open'); });
  const N = D.FINE, c = Object.assign(document.createElement('canvas'), { width: N, height: N }), g = c.getContext('2d', { willReadFrequently: true });
  const room = N - 4 * D.INSET, k = Math.max(room / img.width, room / img.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (N - img.width * k) / 2, (N - img.height * k) / 2, img.width * k, img.height * k);
  return D.to64(D.pictureArt(g.getImageData(0, 0, N, N).data));
}

const framesOf = (cell) => {
  const { button: b, dots } = D.cellOf(ed.deck, ed.page, cell);
  return D.cellFrames(cell, b, b && maskOf(b, dots));
};

function paint(canvas) {
  if (!canvas) return;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 480, 480);
  for (let c = 0; c < 9; c++) {
    const { button: b, dots } = D.cellOf(ed.deck, ed.page, c), px = b && D.sharpOf(artOf(b, dots));
    if (!px) continue;
    const im = g.createImageData(D.FINE, D.FINE);
    px.forEach((v, i) => im.data.set([(v >> 11) * 255 / 31, (v >> 5 & 63) * 255 / 63, (v & 31) * 255 / 31, 255], i * 4));
    g.putImageData(im, c % 3 * D.FINE, Math.floor(c / 3) * D.FINE);
  }
}

/** Make the real screen match: only the zones that changed. */
function push() {
  if (!deckTile() || ed.busy || (ed.running && !dirty())) return;
  ed.running = false;
  if (ed.pushing) { ed.again = true; return; }
  ed.pushing = true;
  (async () => {
    try {
      do {
        ed.again = false;
        const t = deckTile(), hx = (n) => n.toString(16).toUpperCase().padStart(2, '0');
        for (let c = 0; t && c < 9 && !ed.again && !ed.busy && location.hash === '#deck'; c++) {
          const cell = D.cellOf(ed.deck, ed.page, c), key = JSON.stringify([t.uidFull, cell]);
          if (ed.sent.get(c) === key) continue;
          for (const f of framesOf(c)) await state.client.dispDraw(t.addr, 'fill', hex16(f.colour), f.rects.flat().map(hx).join(''));
          ed.sent.set(c, key);
        }
      } while (ed.again);
    } catch { ed.sent.clear(); }              // a frame that failed did not land: it is all drawn on the next change
    ed.pushing = false;
  })();
}

// ---- edits ------------------------------------------------------------------------------------

function choose(cell) {
  if (isPageKey(cell)) { ed.page = (ed.page + 1) % ed.deck.pages.length; ed.cell = 0; }
  else ed.cell = cell;
  rerender();
}

const setButton = (b) => { ed.deck = D.withButton(ed.deck, ed.page, ed.cell, b); };

/** An edit that must not redraw the box being typed in. */
function touchUp(root) {
  paint(root.querySelector('#deck-glass'));
  showState(root);
  push();
}

function showState(root) {
  const where = {}, why = D.deckProblem(ed.deck, ed.icons, where), t = deckTile();
  root.querySelector('#deck-used').textContent = `${D.actionsOf(ed.deck, isMac()).size} of ${D.DECK_KEYS} different actions used.`;
  const b = root.querySelector('#deck-save');
  if (b) b.disabled = !!why || !!ed.busy || (ed.from === 'the screen' && !dirty());
  root.querySelector('#deck-file').disabled = !!why;
  const n = root.querySelector('#deck-why');
  n.hidden = !why;
  n.textContent = why ? `To finish: ${why}.` : '';
  root.querySelector('#deck-state').textContent = ed.running ? 'Running on the screen. Touch it to try it.'
    : t && D.runsItself(t) && dirty() ? 'The screen shows a rough copy until you save.'
    : ed.from === 'the screen' && !dirty() ? 'This is the deck saved on the screen.'
    : t && ed.readFrom !== t.uidFull ? 'Not saved on the screen yet. Saving replaces any deck already on it.'
    : t ? 'Not saved on the screen yet.' : dirty() ? 'Changed, and not saved yet.' : 'This is the starter deck.';
}

/** The scenes on the DMX tile: a list, 'reading', 'failed', or undefined without one. With several tiles, the first one's. */
const scenes = () => (state.client && !ed.busy ? scenesOn(dmxTiles(state.tiles).find(t => t.state === 'online')) : undefined);

function lightField(b) {
  const read = scenes(), list = Array.isArray(read) ? read : [], steps = list.filter(s => s.cues > 1);
  const nameOf = (n) => (Array.isArray(read) ? list.find(s => s.n === n)?.name ?? '' : `Scene ${n}`);
  const now = JSON.stringify(b.light);
  const groups = [['Scenes', list.map(s => ({ go: s.n }))], ['Steps', steps.flatMap(s => [{ next: s.n }, { back: s.n }])], ['All lights', ['blackout', 'release']]];
  if (!groups.some(([, l]) => l.some(x => JSON.stringify(x) === now))) groups.unshift(['Now', [b.light]]);
  const about = read === 'reading' ? 'Reading the scenes on the DMX tile…' : read === 'failed' ? 'The DMX tile did not answer. Check its cable, then open this page again.'
    : !read ? 'Plug the DMX tile into the chain to choose from its scenes.' : !list.length ? 'There are no scenes on the DMX tile yet. Make some in Button Board Lighting and press Save to tile there.' : '';
  return `<label class="field">Does<select data-value="light">${groups.filter(([, l]) => l.length).map(([g, l]) => `<optgroup label="${g}">${l.map(x => {
    const v = JSON.stringify(x);
    return `<option value="${esc(v)}" ${v === now ? 'selected' : ''}>${esc(lightText(D.lightOf(x), nameOf) || 'Choose')}</option>`; }).join('')}</optgroup>`).join('')}</select></label>
    ${about ? `<p class="notice small">${about}</p>` : ''}`;
}

function valueField(b, kind) {
  if (kind === 'light') return lightField(b);
  if (kind === 'panel') return '<p class="tiny muted">Brings back the BBR Info Panel app\'s feeds. It works while that app is running on the computer.</p>';
  const v = b[kind];
  const pick = (opts) => `<label class="field">Does<select data-value="${kind}">${opts.map(([x, l]) => `<option value="${esc(x)}" ${String(v) === String(x) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const type = (label, hint, ph) => `<label class="field">${label}<input data-value="${kind}" value="${esc(v)}" placeholder="${ph}" spellcheck="false" autocomplete="off"><span class="tiny muted">${hint}</span></label>`;
  if (kind === 'app') return type('App', 'Its name as the Applications folder has it.', 'Safari');
  if (kind === 'url') return type('Address', 'Opens in your usual browser.', 'https://example.com');
  if (kind === 'keys') return type('Shortcut', isMac() ? 'cmd, shift, alt or ctrl, then one key, joined with +.' : 'ctrl, shift, alt or win, then one key, joined with +. A Mac shortcut is turned into the Windows one.', isMac() ? 'cmd+shift+4' : 'ctrl+shift+t')
    + `<p class="tiny muted" id="deck-sends">${sendsText(b)}</p>`;
  if (kind === 'media') return pick([['play', 'Play or pause'], ['next', 'Next track'], ['prev', 'Previous track']]);
  if (kind === 'system') return pick([['screen_off', 'Turn the screen off'], ['lock', 'Lock the computer'], ['sleep', 'Put it to sleep']]);
  if (kind === 'page') return pick(ed.deck.pages.map(p => [p.name, p.name]));
  const steps = [[6, 'Louder'], [-6, 'Quieter'], ['mute', 'Mute, or back on']];
  if (!steps.some(([x]) => x === v)) steps.push([v, `Step of ${v}`]);
  return pick(steps);
}

/** What a Mac shortcut becomes on Windows, or ''. */
const sendsText = (b) => { const h = isMac() || !/\bcmd\b/i.test(b.keys ?? '') ? null : D.hidOf(b, false); return h ? `Sends ${esc(actionText(h).replace('Win/⌘', 'Win'))} on Windows.` : ''; };

/** Why a button would do nothing without a program on the computer, or ''. */
const needsProgram = (b) => {
  const t = deckTile();
  return (!t || D.runsItself(t)) && !b.page && !D.doesOf(b, isMac()) ? 'The screen and board cannot do this on their own: it needs ds_deck.py running on the computer. A shortcut works without it.' : '';
};

function editor() {
  if (isPageKey(ed.cell)) ed.cell = 0;
  const b = button();
  if (!b) return `<h2>Empty</h2><p class="muted">Nothing here yet. Add a button, or drag one onto this place.</p>
    <div><button class="primary" id="deck-add">Add a button</button></div>`;
  const kind = D.ACTIONS.find(k => k in b);
  const kinds = KINDS.filter(([k]) => k !== 'page' || ed.deck.pages.length > 1 || kind === 'page');
  const col = (b.colour ?? D.DEFAULT_COLOUR).toUpperCase(), custom = !PALETTE.some(([, h]) => h === col);
  return `
    <h2>Button ${ed.cell + 1}</h2>
    <label class="field">Label<input id="deck-label" value="${esc(b.label ?? '')}" maxlength="${D.LABEL_MAX}" autocomplete="off"></label>
    <div class="row">
      <label class="button">${b.image ? 'Change the picture' : 'Use a picture'}<input type="file" id="deck-image" accept="image/*" hidden></label>
      ${b.image ? '<button id="deck-noimage">Remove the picture</button>' : ''}
    </div>
    ${b.image ? '<p class="tiny muted">The picture fills the button, in place of the icon, colour and label.</p>' : `
    <div><span class="label">Icon</span><div class="deck-icons">
      <button data-icon="" class="${b.icon ? '' : 'sel'}" aria-pressed="${!b.icon}">None</button>
      ${Object.keys(ed.icons).map(n => `<button data-icon="${esc(n)}" class="${b.icon === n ? 'sel' : ''}" aria-pressed="${b.icon === n}" aria-label="${esc(n.replace('_', ' '))}" title="${esc(n.replace('_', ' '))}"><canvas width="64" height="64" data-iconview="${esc(n)}"></canvas></button>`).join('')}
    </div></div>
    <div><span class="label">Colour</span><div class="swatches">
      ${PALETTE.map(([n, h]) => `<button class="swatch ${col === h ? 'sel' : ''}" data-col="${h.slice(1)}" style="background:${h}" aria-label="${n}" title="${n}"></button>`).join('')}
      <label class="swatch pick ${custom ? 'sel' : ''}" title="Any colour" ${custom ? `style="background:${esc(col)}"` : ''}><input type="color" data-pick-as="col" value="${esc(col.toLowerCase())}" aria-label="Any colour"></label>
    </div></div>`}
    ${kind === 'run' ? `<div><span class="label">When touched</span><p>Runs a command: <code>${esc(b.run.join(' '))}</code></p>
      <p class="tiny muted">Commands are set in the deck file. ds_deck.py only runs one saved on the screen when it is started with --allow-run.</p></div>` : `
    <label class="field">When touched<select id="deck-kind">${kinds.map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${valueField(b, kind)}
    <p class="notice small" id="deck-needs" ${needsProgram(b) ? '' : 'hidden'}>${needsProgram(b)}</p>`}
    <div><button class="danger" id="deck-clear">Remove this button</button></div>`;
}

export function render(root) {
  if (!ed.icons || (deckTile() && ed.readFrom !== deckTile().uidFull && !dirty() && !ed.busy)) {
    ed.loading ??= load().catch(e => setStatus(`Could not open the deck: ${e.message}`, 'fault')).finally(() => { ed.loading = null; if (ed.icons) rerender(); });
    if (!ed.deck) { root.innerHTML = '<p class="muted">Opening the deck…</p>'; return; }
  }
  const t = deckTile(), pages = ed.deck.pages, room = D.roomOf(ed.deck);
  const sends = t && !D.runsItself(t) ? (state.map?.bind ?? []).filter(b => b.addr === t.addr) : [];
  const read = t && D.runsItself(t) ? scenes() : undefined, used = D.actionsOf(ed.deck, isMac()).size;
  const plays = t && !ed.running && (state.map?.dmx?.keys ?? []).some(k => k.addr === t.addr);
  root.innerHTML = `
    <section class="intro row-between">
      <div><h1>Touch screen</h1>
      <p class="lead">Nine buttons to a page. Click one here${t && !ed.running ? ', or touch it on the screen,' : ''} to change it, and drag to move it.</p></div>
      <div class="row">
        <label class="button">Open a file<input type="file" id="deck-open" accept=".json,application/json" hidden></label>
        <button id="deck-file">Save as a file</button>
        ${t ? '<button class="primary" id="deck-save">Save on the screen</button>' : state.client ? '' : '<a class="button primary" href="#gate">Connect the board</a>'}
      </div>
    </section>
    ${ed.busy ? `<div class="card progress"><span>${ed.busy.text}</span><span class="bar" id="deck-progress"><i style="width:${Math.round(100 * ed.busy.done)}%"></i></span></div>` : ''}
    ${sends.length ? `<p class="notice row">These touch keys also send button presses from the board itself, so one touch would do two things.
      <button id="deck-unbind">Stop the board sending them</button></p>` : ''}
    ${ed.replug && state.hello?.usb !== 'desk' ? '<p class="notice deck-note">Now unplug the board and plug it back in: it becomes a keyboard as it is plugged in.</p>'
      : ed.running && D.sendsKeys(ed.deck, isMac()) && (state.hello?.usbSaved ?? state.hello?.usb) !== 'desk' ? `<p class="notice row deck-note">The buttons do nothing on the computer until the board is a keyboard. Right now it is set up as something else.
      <button id="deck-desk">Make it a keyboard</button></p>` : ''}
    ${plays ? '<p class="notice">The screen still controls the lights while you edit, so touching it here may change the scene. Click the buttons on this page instead.</p>' : ''}
    <div class="split" ${ed.busy ? 'inert' : ''}>
      <div class="stack">
        <div class="deck-pages" role="group" aria-label="Pages">
          ${pages.map((p, i) => `<button data-page="${i}" class="chip ${i === ed.page ? 'blue' : ''}" aria-pressed="${i === ed.page}">${esc(p.name)}</button>`).join('')}
          ${pages.length < D.PAGES_MAX ? '<button class="chip" id="deck-newpage">+ Page</button>' : ''}
        </div>
        <div class="deck-screen">
          <canvas id="deck-glass" width="480" height="480" aria-hidden="true"></canvas>
          <div class="deck-cells">${Array.from({ length: 9 }, (_, c) => {
            const b = D.cellOf(ed.deck, ed.page, c).button, pk = isPageKey(c);
            return `<button data-cell="${c}" ${b && !pk ? 'draggable="true"' : ''} class="${c === ed.cell ? 'sel' : ''} ${b ? '' : 'empty'}"
              aria-label="${pk ? `Next page, ${esc(b.label)}` : `Button ${c + 1}${b ? `, ${esc(b.label || b.icon || 'no label')}` : ', empty'}`}">${b ? '' : '+'}</button>`;
          }).join('')}</div>
        </div>
        <div class="row">
          <label class="field">Page name<input id="deck-pagename" value="${esc(pages[ed.page].name)}" maxlength="${D.LABEL_MAX}" autocomplete="off"></label>
          <label class="field">Used on<select id="deck-os">${[['mac', 'A Mac'], ['windows', 'Windows']].map(([v, l]) => `<option value="${v}" ${isMac() === (v === 'mac') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          ${pages.length > 1 ? '<button class="danger" id="deck-delpage">Remove this page</button>' : ''}
        </div>
        ${Array.isArray(read) && read.length ? '<div class="row"><button id="deck-scenes">Add a button for each lighting scene</button></div>' : ''}
        <p id="deck-state" class="small muted"></p>
        <p id="deck-used" class="small muted">${used} of ${D.DECK_KEYS} different actions used.</p>
        <p id="deck-why" class="notice small" hidden></p>
        ${t && !D.runsItself(t) ? '<p class="small muted">The buttons work on a Mac while <code>ds_deck.py</code> is running. Only one program can use the board at a time, so close this page before you start it.</p>'
          : '<p class="small muted">Once saved, the screen runs this by itself. Nothing needs to be open on the computer.</p>'}
      </div>
      <aside class="card panel" id="deck-editor">${editor()}</aside>
    </div>`;
  paint(root.querySelector('#deck-glass'));
  for (const c of root.querySelectorAll('[data-iconview]')) {
    const g = c.getContext('2d');
    g.fillStyle = '#374151'; g.fillRect(0, 0, 64, 64);
    drawIcon(g, ed.icons[c.dataset.iconview], 8, 8, 1.5, '#374151');
  }
  showState(root);
  push();
  wire(root, room);
}

function wire(root, room) {
  const redo = () => { setStatus(''); rerender(); };
  root.onclick = (e) => {
    if (e.target.closest('a[href="#gate"]')) { state.back = 'deck'; return; }
    const el = e.target.closest('button');
    if (!el || !root.contains(el)) return;
    const b = button(), d = el.dataset;
    if (d.cell !== undefined) return choose(+d.cell);
    if (d.page !== undefined) { ed.page = +d.page; ed.cell = 0; return redo(); }
    if (d.icon !== undefined) { const { icon, ...rest } = b; setButton(d.icon ? { ...rest, icon: d.icon } : rest); return redo(); }
    if (d.col !== undefined) { setButton({ ...b, colour: `#${d.col.toUpperCase()}` }); return redo(); }
    switch (el.id) {
      case 'deck-add': setButton({ label: 'New', icon: 'star', colour: '#1E6FD9', keys: '' }); redo(); return document.querySelector('#deck-label')?.select();
      case 'deck-clear': setButton(null); return redo();
      case 'deck-noimage': { const { image, ...rest } = b; setButton(rest); return redo(); }
      case 'deck-desk': return state.client.usb('desk').then(() => state.client.save()).then(async () => { state.hello = await state.client.hello(); ed.replug = true; redo(); })
        .catch(e => { setStatus(e.message === 'args' ? 'This board\'s firmware cannot be a keyboard: update the main module first' : `Not changed: ${e.message}`, 'fault'); rerender(); });
      case 'deck-save': return save();
      case 'deck-file': return saveFile();
      case 'deck-newpage': {
        if (ed.deck.pages.some(p => p.buttons[8])) { setStatus('With more than one page, the last place turns the page. Move or remove button 9 first.', 'fault'); return rerender(); }
        let n = ed.deck.pages.length + 1;
        while (ed.deck.pages.some(p => p.name === `Page ${n}`)) n++;
        ed.deck = structuredClone(ed.deck); ed.deck.pages.push({ name: `Page ${n}`, buttons: [] });
        ed.page = ed.deck.pages.length - 1; ed.cell = 0;
        return redo();
      }
      case 'deck-scenes': {
        const read = scenes(), was = ed.deck.pages.length;
        if (!Array.isArray(read)) return;
        const { deck, added, left } = D.withScenes(ed.deck, read, isMac());
        ed.deck = deck;
        if (added) { ed.page = deck.pages.length > was ? was : Math.max(0, deck.pages.findIndex(p => (p.buttons ?? []).some(b => b?.light))); ed.cell = 0; }
        setStatus(left ? `${added ? `Added ${added} ${added === 1 ? 'scene' : 'scenes'}, and there was` : 'There is'} no room for ${left} more. Remove buttons or a page you do not need, then press it again.`
          : added ? `Added ${added} ${added === 1 ? 'scene' : 'scenes'}. Save it on the screen to use it.` : 'Every scene already has a button.', left ? 'fault' : '');
        return rerender();
      }
      case 'deck-delpage': {
        const p = ed.deck.pages[ed.page];
        if (p.buttons.some(Boolean) && !confirm(`Remove the page ${p.name} and its buttons?`)) return;
        ed.deck = D.withoutPage(ed.deck, ed.page); ed.page = Math.max(0, ed.page - 1); ed.cell = 0;
        return redo();
      }
      case 'deck-unbind': {
        const addr = deckTile()?.addr;
        return pushMap(m => ({ ...m, bind: (m.bind ?? []).filter(x => x.addr !== addr) }), 'The board no longer sends these. Save on the Save step to keep that.');
      }
    }
  };
  root.oninput = (e) => {
    const el = e.target, b = button();
    if (el.id === 'deck-label') { setButton({ ...b, label: el.value }); touchUp(root); }
    else if (el.id === 'deck-pagename') {
      ed.deck = D.withPageName(ed.deck, ed.page, el.value);
      root.querySelector(`[data-page="${ed.page}"]`).textContent = el.value;
      touchUp(root);
    } else if (el.dataset.value && el.tagName === 'INPUT') { setButton({ ...b, [el.dataset.value]: el.value.trim() }); touchUp(root); const w = root.querySelector('#deck-sends'); if (w) w.innerHTML = sendsText(button()); const n = root.querySelector('#deck-needs'); n.textContent = needsProgram(button()); n.hidden = !n.textContent || !!D.buttonProblem(button(), ed.deck.pages.map(p => p.name), ed.icons); }
  };
  root.onchange = (e) => {
    const el = e.target, b = button();
    if (el.id === 'deck-open' && el.files[0]) return openFile(el.files[0]);
    if (el.id === 'deck-image' && el.files[0]) {
      const at = [ed.page, ed.cell];
      return pictureFrom(el.files[0]).then(image => { ed.deck = D.withButton(ed.deck, ...at, { ...ed.deck.pages[at[0]].buttons[at[1]], image }); redo(); },
        err => { setStatus(`${el.files[0].name} was not used: ${err.message}`, 'fault'); rerender(); });
    }
    if (el.id === 'deck-os') { ed.deck = { ...ed.deck, os: el.value }; return redo(); }
    if (el.id === 'deck-kind') {
      const { [D.ACTIONS.find(k => k in b)]: _, ...rest } = b;
      if (el.value === 'panel') { setButton({ ...D.PANEL, ...(b.image ? { image: b.image } : {}) }); return redo(); }
      if (el.value === 'light') {
        const read = scenes(), s = Array.isArray(read) && read[0];
        setButton({ ...(s ? D.sceneButton(s) : D.BLACKOUT), ...(b.image ? { image: b.image } : {}) });
        return redo();
      }
      setButton({ ...rest, [el.value]: el.value === 'page' ? ed.deck.pages[(ed.page + 1) % ed.deck.pages.length].name : FRESH[el.value] });
      return redo();
    }
    if (el.dataset.value && el.tagName === 'SELECT') {
      const k = el.dataset.value;
      if (k === 'light') {                    // the label and colour follow the scene until they are changed by hand
        const read = scenes(), list = Array.isArray(read) ? read : [], what = JSON.parse(el.value);
        const made = (w) => (w === 'blackout' ? D.BLACKOUT : list.filter(s => s.n === w.go).map(D.sceneButton)[0]);
        const old = made(b.light), next = made(what) ?? {};
        const keep = (f) => (old && b[f] === old[f] && next[f] ? { [f]: next[f] } : {});
        setButton({ ...b, ...keep('label'), ...keep('colour'), ...keep('icon'), light: what });
        return redo();
      }
      setButton({ ...b, [k]: k === 'volume' && el.value !== 'mute' ? +el.value : el.value });
      redo();
    }
  };
  let from = null;
  for (const c of root.querySelectorAll('[data-cell]')) {
    const n = +c.dataset.cell;
    c.ondragstart = (e) => { from = n; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(n)); };
    c.ondragover = (e) => { if (from !== null && n < room) { e.preventDefault(); c.classList.add('over'); } };
    c.ondragleave = () => c.classList.remove('over');
    c.ondragend = () => { from = null; };
    c.ondrop = (e) => {
      e.preventDefault();
      if (from === null || from === n) return;
      ed.deck = D.withSwap(ed.deck, ed.page, from, n); ed.cell = n; from = null;
      redo();
    };
  }
}
