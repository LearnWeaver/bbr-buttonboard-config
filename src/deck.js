// A touch button deck (IMPLEMENTATION.md §143): the file tools/ds_deck.py runs
// on a disp4, checked, packed into a picture slot, and turned into the FILL
// frames that draw it. No canvas and no board in here, so the tests run it.
//
// ds_deck.py makes the same checks and the same drawing. The checks are held
// together by tools/test-vectors/deck.json, and the icons are one file both
// read, web/decks/icons.json.
import { slotChunks, slotCrc } from './dispattr.js';
import { canonical } from './desk.js';
import { parseDo, withLightJob } from './dmx.js';

export const CELL = 80, INSET = 3, RADIUS = 9, EDGE = 3;       // a touch zone, and the card in it
export const LABEL_MAX = 24, PAGES_MAX = 12, DECK_BYTES_MAX = 16384;
export const ACTIONS = ['app', 'url', 'media', 'volume', 'keys', 'system', 'run', 'page', 'light', 'panel'];
export const DEFAULT_COLOUR = '#33415C', PAGE_COLOUR = '#22262E';
const MAGIC = 'BBDECK1\n', MAGIC2 = 'BBDECK2\n';
export const DECK_KEYS = 16;                                     // protocol.h DECK_KEYS_MAX
const DECK_HDR = 12, PAGE = 0x80, NONE = 0xFF;                   // DECK_HDR, DECK_PAGE, DECK_NONE
const FILLS = 16;                                                // rectangles a frame carries (§14.10)

const MODS = ['cmd', 'shift', 'alt', 'opt', 'ctrl', 'win'];
const NAMED_KEYS = ['enter', 'tab', 'space', 'backspace', 'esc', 'left', 'right', 'down', 'up', 'home', 'end', 'pgup', 'pgdn',
  'delete', ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)];

/** A tile a deck can run on: 240 x 240 to draw on, nine touch zones, and a store (§14.13). */
export const isDeckTile = (t) => !!t.draw && t.pxW === 240 && t.pxH === 240 && (t.keys === 9 || t.keys === 16) && (t.slots ?? 0) > 0;
/** Whether the tile runs its deck itself (§14.13), with no program on the computer: its firmware is 0.2.0 or later. */
export const runsItself = (t) => t.keys === DECK_KEYS;
/** The slot a tile's deck is kept in: the last. */
export const deckSlot = (t) => t.slots - 1;

/** A button's `image` in the deck a tile keeps: the picture is in the slot its page table names. */
export const IN_SLOT = 'slot';

const len = (s) => [...s].length;
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A `light` action, the map's `do` (§20.7) but for hold: fog is not for a screen whose zones are plain keys while a host draws. */
export const lightOf = (what) => { const j = parseDo(what); return j && j.op !== 'hold' ? j : null; };

export function chordProblem(text) {
  const parts = (typeof text === 'string' ? text : '').split('+').map(p => p.trim().toLowerCase());
  const key = parts.pop();
  return parts.every(m => MODS.includes(m)) && (NAMED_KEYS.includes(key) || /^[!-~]$/.test(key)) ? null
    : 'a shortcut is cmd, shift, alt or ctrl, then one key';
}

/** What is wrong with a button, or null. `names` are the deck's pages, `icons` the icon table. */
export function buttonProblem(b, names, icons) {
  if (!isObj(b)) return 'not a button';
  const acts = ACTIONS.filter(k => k in b);
  if (acts.length !== 1) return acts.length ? 'more than one action' : 'no action';
  const extra = Object.keys(b).filter(k => !ACTIONS.includes(k) && !['label', 'icon', 'colour', 'image'].includes(k)).sort();
  if (extra.length) return `unknown field ${extra[0]}`;
  const label = b.label ?? '';
  if ('label' in b && typeof b.label !== 'string' || len(label) > LABEL_MAX) return `a label is up to ${LABEL_MAX} characters`;
  if ('icon' in b && !(typeof b.icon === 'string' && Object.hasOwn(icons, b.icon))) return `no icon called ${b.icon}`;
  if ('colour' in b && !(typeof b.colour === 'string' && /^#[0-9A-Fa-f]{6}$/.test(b.colour))) return 'a colour is #RRGGBB';
  if ('image' in b && !(typeof b.image === 'string' && (b.image === IN_SLOT || /^QkJQM[A-Za-z0-9+/]+=*$/.test(b.image)))) return 'its picture cannot be read';
  const act = acts[0], what = b[act], str = typeof what === 'string';
  if (act === 'page' && !names.includes(what)) return `no page called ${what}`;
  if (act === 'media' && !['play', 'next', 'prev'].includes(what)) return 'media is play, next or prev';
  if (act === 'volume' && what !== 'mute' && !(Number.isInteger(what) && Math.abs(what) >= 1 && Math.abs(what) <= 100)) return 'volume is a step such as 6 or -6, or mute';
  if (act === 'system' && !['screen_off', 'lock', 'sleep'].includes(what)) return 'system is screen_off, lock or sleep';
  if (act === 'light' && !lightOf(what)) return 'light is go, next or back with a scene number, or blackout or release';
  if (act === 'panel' && what !== true) return 'panel is true';
  if (act === 'run' && !(Array.isArray(what) && what.length && what.every(x => typeof x === 'string'))) return 'run is a list of words';
  if (act === 'app' && !(str && what.trim())) return 'app needs a name';
  if (act === 'url' && !(str && /^https?:\/\/[^\s/]\S*$/.test(what))) return 'a web page starts with https://';
  if (act === 'keys') return chordProblem(what);
  return null;
}

/** What is wrong with a deck, or null. `where`, if given, gets {page, cell} of the button at fault. */
export function deckProblem(deck, icons, where = {}) {
  const pages = isObj(deck) ? deck.pages : null;
  if (!Array.isArray(pages) || !pages.length || !pages.every(isObj)) return 'no pages';
  if (pages.length > PAGES_MAX) return `more than ${PAGES_MAX} pages`;
  if ('os' in deck && !['mac', 'windows'].includes(deck.os)) return 'os is mac or windows';
  const names = pages.map(p => p.name);
  if (!names.every(n => typeof n === 'string' && len(n) > 0 && len(n) <= LABEL_MAX)) return `a page needs a name of 1 to ${LABEL_MAX} characters`;
  if (new Set(names).size !== names.length) return 'two pages have the same name';
  for (const [pi, p] of pages.entries()) {
    const all = p.buttons ?? [];
    if (!Array.isArray(all)) return `page ${p.name}: buttons is not a list`;
    const buttons = trimmed(all);
    if (buttons.length > roomOf(deck)) return `page ${p.name}: ${buttons.length} buttons, and there is room for ${roomOf(deck)}`;
    for (const [i, b] of buttons.entries()) {
      const why = b === null ? null : buttonProblem(b, names, icons);
      if (why) { Object.assign(where, { page: pi, cell: i }); return `page ${p.name}, button ${i + 1}: ${why}`; }
    }
  }
  return null;
}

const trimmed = (list) => { const l = [...list]; while (l.length && l[l.length - 1] === null) l.pop(); return l; };
/** Places for buttons on a page: with more than one page the ninth turns it. */
export const roomOf = (deck) => (deck.pages.length > 1 ? 8 : 9);

/** The deck with nothing but what the file has, gaps at the end of a page left out. */
export const tidyDeck = (deck) => ({ ...deck, pages: deck.pages.map(p => ({ ...p, buttons: trimmed(p.buttons ?? []) })) });

/** What is in zone `cell` of page `pi`: a button, null, or the key that turns the page with its `dots`. */
export function cellOf(deck, pi, cell) {
  const n = deck.pages.length;
  if (cell === 8 && n > 1) {
    const next = deck.pages[(pi + 1) % n].name;
    return { button: { label: next, colour: PAGE_COLOUR, page: next }, dots: [n, pi] };
  }
  return { button: deck.pages[pi].buttons?.[cell] ?? null, dots: null };
}

/** Two zones' buttons change places. */
export function withSwap(deck, pi, a, b) {
  const d = structuredClone(deck), list = d.pages[pi].buttons ??= [];
  while (list.length <= Math.max(a, b)) list.push(null);
  [list[a], list[b]] = [list[b], list[a]];
  return d;
}

export function withButton(deck, pi, cell, button) {
  const d = structuredClone(deck), list = d.pages[pi].buttons ??= [];
  while (list.length <= cell) list.push(null);
  list[cell] = button;
  return d;
}

/** A page renamed, and every button that goes to it. */
export function withPageName(deck, pi, name) {
  const d = structuredClone(deck), old = d.pages[pi].name;
  d.pages[pi].name = name;
  for (const p of d.pages) for (const b of p.buttons ?? []) if (b && b.page === old) b.page = name;
  return d;
}

/** A page taken out, and every button that went to it. */
export function withoutPage(deck, pi) {
  const d = structuredClone(deck), [gone] = d.pages.splice(pi, 1);
  for (const p of d.pages) p.buttons = (p.buttons ?? []).map(b => (b && b.page === gone.name ? null : b));
  return d;
}

/** The deck as its file: a button a line. */
export function deckText(deck) {
  const page = (p) => `  {"name": ${JSON.stringify(p.name)}, "buttons": [${p.buttons.length ? `\n${p.buttons.map(b => `    ${JSON.stringify(b)}`).join(',\n')}\n  ` : ''}]}`;
  return `{${deck.os ? `"os": ${JSON.stringify(deck.os)}, ` : ''}"pages": [\n${tidyDeck(deck).pages.map(page).join(',\n')}\n]}\n`;
}

// ---- in a picture slot -----------------------------------------------------------

/** The deck as a slot's bytes. Throws when it is too big. */
export function packDeck(deck) {
  const raw = new TextEncoder().encode(MAGIC + JSON.stringify(tidyDeck(deck)));
  const out = new Uint8Array(raw.length + raw.length % 2).fill(0x20);
  out.set(raw);
  if (out.length > DECK_BYTES_MAX) throw new Error(`too big to keep on the screen: ${out.length} bytes of ${DECK_BYTES_MAX}`);
  return out;
}

/** The deck in a slot's bytes, or null when they are a picture. */
export function unpackDeck(bytes) {
  const text = new TextDecoder().decode(bytes.subarray(0, MAGIC.length));
  if (text !== MAGIC && text !== MAGIC2) return null;
  const at = text === MAGIC2 ? bytes[10] | bytes[11] << 8 : MAGIC.length;
  try { return JSON.parse(new TextDecoder().decode(bytes.subarray(at))); }
  catch { throw new Error('the deck on the screen cannot be read'); }
}

/**
 * The deck a tile keeps, or null. `kept(crc, len)`, if given, may answer with a
 * picture read before: one takes about half a minute to read back. `seen.runs`
 * says whether the tile runs this deck or only keeps it.
 */
export async function readDeck(client, tile, onProgress, kept = () => null, seen = {}) {
  const info = await client.dispSlotInfo(tile.addr, deckSlot(tile));
  if (info.empty || info.fmt !== 'rgb565' || info.len <= MAGIC.length || info.len > DECK_BYTES_MAX) return null;
  const r = await client.dispSlotReadAll(tile.addr, deckSlot(tile), onProgress);
  const deck = r && unpackDeck(r.bytes);
  if (!deck) return deck;
  const table = tableOf(r.bytes);
  seen.runs = !!table && runsItself(tile);
  for (const [pi, p] of (deck.pages ?? []).entries()) for (const [c, b] of (p.buttons ?? []).entries()) {
    if (b?.image !== IN_SLOT) continue;
    const slot = table?.[pi]?.[c]?.[0] ?? NONE;
    const i = slot === NONE ? { empty: true } : await client.dispSlotInfo(tile.addr, slot);
    const bytes = i.empty ? null : kept(i.crc, i.len) ?? (await client.dispSlotReadAll(tile.addr, slot, onProgress)).bytes;
    if (bytes && sharpOf(bytes)) b.image = to64(bytes);
    else delete b.image;                                         // written over since: its icon and label are still there
  }
  return deck;
}

/** The old form, for a tile that only keeps the deck and leaves running it to ds_deck.py. */
export async function storeDeck(client, tile, deck, onProgress) {
  const bytes = packDeck(withoutImages(deck));
  await client.dispSlotStore(tile.addr, deckSlot(tile), 'rgb565', 0, slotChunks(bytes), slotCrc(bytes), onProgress);
  return bytes.length;
}

const mapButtons = (deck, fn) => ({ ...deck, pages: deck.pages.map(p => ({ ...p, buttons: (p.buttons ?? []).map(b => b && fn(b)) })) });
const withoutImages = (deck) => mapButtons(deck, ({ image, ...b }) => b);

export const to64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
export const from64 = (text) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// ---- run by the tile itself (§14.13) ---------------------------------------------

// The board's names for the keys a deck names by what is printed on them.
const SIGNS = { '-': 'minus', '=': 'equal', '[': 'lbracket', ']': 'rbracket', '\\': 'backslash', ';': 'semicolon', "'": 'quote',
  '`': 'grave', ',': 'comma', '.': 'period', '/': 'slash' };

// What a Mac's shortcuts are on Windows, where it is not just Ctrl for Cmd.
const ON_WINDOWS = { 'gui+space': 'gui+s', 'shift+gui+3': 'shift+gui+s', 'shift+gui+4': 'shift+gui+s', 'shift+gui+5': 'shift+gui+s',
  'ctrl+gui+q': 'gui+l', 'ctrl+gui+f': 'f11', 'gui+q': 'alt+f4', 'gui+tab': 'alt+tab', 'shift+gui+z': 'ctrl+y', 'gui+m': 'gui+down',
  'gui+left': 'home', 'gui+right': 'end', 'gui+up': 'ctrl+home', 'gui+down': 'ctrl+end', 'alt+gui+esc': 'ctrl+shift+esc' };

/** What the board itself sends for a button (§8.9), or null for something only a program can do. */
export function hidOf(b, mac = true) {
  if (b.media) return { play: 'play_pause', next: 'next', prev: 'prev' }[b.media];
  if ('volume' in b) return b.volume === 'mute' ? 'mute' : b.volume > 0 ? 'vol_up' : 'vol_down';
  if (b.system === 'lock') return canonical(mac ? 'ctrl+gui+q' : 'gui+l');
  if (typeof b.keys !== 'string') return null;
  const parts = b.keys.split('+').map(p => p.trim().toLowerCase());
  parts.push(SIGNS[parts[parts.length - 1]] ?? parts[parts.length - 1]);
  parts.splice(-2, 1);
  const chord = canonical(parts.map(p => (p === 'win' ? 'gui' : p)).join('+')) || null;
  if (mac || !chord || !parts.includes('cmd')) return chord;     // `win` is meant as it is
  if (ON_WINDOWS[chord]) return canonical(ON_WINDOWS[chord]);
  return (parts.includes('ctrl') ? chord : canonical(chord.replace('gui', 'ctrl')));
}

/**
 * What the board does for a button: a string to send, {light} for a DMX tile (§20.7), {panel} for the Info Panel app to
 * hear (§9.11, `watch`), or null for something only another program can do.
 */
export const doesOf = (b, mac = true) => ('light' in b ? { light: b.light } : 'panel' in b ? { panel: true } : hidOf(b, mac));
/** A button that goes back to the Info Panel app's feeds. */
export const PANEL = { label: 'Info Panel', icon: 'panel', colour: '#1F7A8C', panel: true };

/** The different actions a deck asks the board for, of the DECK_KEYS there are. */
export function actionsOf(deck, mac = true) {
  const buttons = deck.pages.flatMap(p => p.buttons ?? []).filter(b => b && !('page' in b));
  return new Set(buttons.map(b => doesOf(b, mac)).filter(Boolean).map(a => JSON.stringify(a)));
}
/** Whether any button types or plays media, which takes the board being a keyboard (§8.9). Lights need no such thing. */
export const sendsKeys = (deck, mac = true) => [...actionsOf(deck, mac)].some(a => a[0] === '"');

const NAMED = [[/\bred\b/i, '#C8372D'], [/\bgreen\b/i, '#1F9D4D'], [/\bblue\b/i, '#1E6FD9'], [/\b(purple|violet)\b/i, '#7A3FB0'],
  [/\b(pink|magenta)\b/i, '#B0307F'], [/\b(orange|amber|yellow|warm)\b/i, '#B4541A'], [/\b(teal|cyan)\b/i, '#1F7A8C'],
  [/\bwhite\b/i, '#6B7280'], [/\b(off|dark)\b/i, '#4A5160']];
export const BLACKOUT = { label: 'Blackout', icon: 'moon', colour: '#4A5160', light: 'blackout' };
/** A button that plays scene {n, name}, in the colour it is named after. */
export const sceneButton = (s) => ({ label: s.name, icon: 'bulb', colour: NAMED.find(([re]) => re.test(s.name))?.[1] ?? '#3A64C8', light: { go: s.n } });

/**
 * A button for every scene that has none, and one for blackout, on pages that
 * hold nothing but lights, new ones where they are full. As many as there are
 * actions left for: {deck, added, left}, `left` the scenes there was no room for.
 */
export function withScenes(deck, scenes, mac = true) {
  let d = structuredClone(deck), added = 0;
  const has = (what) => d.pages.some(p => (p.buttons ?? []).some(b => b && JSON.stringify(b.light) === JSON.stringify(what)));
  const place = (button, first) => {
    let pi = -1, cell = -1;
    for (const [i, p] of d.pages.entries()) {
      if (!(p.buttons ?? []).every(b => !b || 'light' in b)) continue;
      const free = Array.from({ length: 8 }, (_, c) => c).filter(c => !p.buttons?.[c]);
      if (free.length) { pi = i; cell = free.includes(first) ? first : free[0]; break; }
    }
    if (pi < 0) {
      if (d.pages.length >= PAGES_MAX || d.pages.some(p => p.buttons?.[8])) return false;
      let n = 1, name = 'Lights';
      while (d.pages.some(p => p.name === name)) name = `Lights ${++n}`;
      d.pages.push({ name, buttons: [] });
      pi = d.pages.length - 1; cell = first;
    }
    d = withButton(d, pi, cell, button);
    return true;
  };
  const todo = scenes.filter(s => !has({ go: s.n }));
  let room = DECK_KEYS - actionsOf(d, mac).size;
  if (todo.length && room > 1 && !has('blackout') && place(BLACKOUT, 7)) room--;
  while (added < todo.length && room > 0 && place(sceneButton(todo[added]), 0)) { added++; room--; }
  return { deck: added ? d : deck, added, left: todo.length - added };
}

/**
 * What a tile needs to run `deck`: `keys`, what each of its keys does (`doesOf`); `arts`,
 * each picture once; `table`, [picture, WHAT] for each zone of each page; and
 * `idle`, the labels of buttons no board can act on; `panel`, 1 + the key that
 * brings the Info Panel back, or 0. `art(button, dots)` draws
 * a button as a sharp picture's bytes.
 */
export function planDeck(deck, art, mac = true) {
  const keys = [], ids = [], arts = [], at = new Map(), idle = [], names = deck.pages.map(p => p.name);
  const table = deck.pages.map((_, pi) => Array.from({ length: 9 }, (_, c) => {
    const { button: b, dots } = cellOf(deck, pi, c);
    if (!b) return [NONE, NONE];
    const bytes = art(b, dots), id = to64(bytes);
    if (!at.has(id)) { at.set(id, arts.length); arts.push(bytes); }
    if ('page' in b) return [at.get(id), PAGE | names.indexOf(b.page)];
    const does = doesOf(b, mac), what = JSON.stringify(does);
    if (!does) { idle.push(b.label || `button ${c + 1} on ${deck.pages[pi].name}`); return [at.get(id), NONE]; }
    if (!ids.includes(what)) { ids.push(what); keys.push(does); }
    return [at.get(id), ids.indexOf(what)];
  }));
  return { keys, arts, table, idle, panel: keys.findIndex(k => k.panel) + 1 };
}

/** The deck slot's bytes for a tile that runs it: the page table, then the deck for this page to read back. */
export function packTable(table, deck, panel = 0) {
  const raw = new TextEncoder().encode(JSON.stringify(tidyDeck(mapButtons(deck, b => (b.image ? { ...b, image: IN_SLOT } : b)))));
  const at = DECK_HDR + table.length * 18, n = at + raw.length, out = new Uint8Array(n + n % 2).fill(0x20);
  out.set(new TextEncoder().encode(MAGIC2));
  out.set([table.length, panel, at & 255, at >> 8], 8);
  out.set(table.flat(2), DECK_HDR);
  out.set(raw, at);
  if (out.length > DECK_BYTES_MAX) throw new Error(`too big to keep on the screen: ${out.length} bytes of ${DECK_BYTES_MAX}`);
  return out;
}

function tableOf(bytes) {
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== MAGIC2) return null;
  return Array.from({ length: bytes[8] }, (_, p) => Array.from({ length: 9 }, (_, c) => [...bytes.subarray(DECK_HDR + p * 18 + c * 2, DECK_HDR + p * 18 + c * 2 + 2)]));
}

/**
 * Store a deck a tile runs itself. A picture already in a slot stays where it
 * is, so an edit sends only what changed; new ones go to empty slots, then to
 * ones the last deck used. Any other picture on the tile is somebody's, and is
 * never written over. The page table goes last.
 */
export async function storeRunning(client, tile, deck, plan, onProgress = () => {}) {
  if (plan.keys.length > DECK_KEYS) throw new Error(`${plan.keys.length} different actions, and the screen has ${DECK_KEYS} to give`);
  const last = deckSlot(tile), was = new Set(), slots = [];
  packTable(plan.table, deck, plan.panel);                                   // too big is found out before anything is written
  const old = await client.dispSlotInfo(tile.addr, last);
  if (!old.empty && old.fmt === 'rgb565' && old.len > DECK_HDR && old.len <= DECK_BYTES_MAX) {
    const head = new Uint8Array(DECK_HDR + 18 * PAGES_MAX);
    for (let off = 0; off < Math.min(head.length, old.len); off += 4) {
      const ask = () => client.dispSlotRead(tile.addr, last, off, Math.min(4, old.len - off, head.length - off));
      const { hex } = await ask().catch(e => { if (e.message !== 'timeout') throw e; return ask(); });
      head.set(hex.match(/../g).map(h => parseInt(h, 16)), off);
    }
    for (const [slot] of (tableOf(head) ?? []).flat()) was.add(slot);
  }
  const infos = [];
  for (let s = 0; s < last; s++) infos.push(await client.dispSlotInfo(tile.addr, s));
  const want = plan.arts.map(bytes => ({ bytes, crc: slotCrc(bytes) })), taken = new Set();
  for (const [i, w] of want.entries()) {
    const s = infos.findIndex((n, k) => !n.empty && !taken.has(k) && n.fmt === 'rgb565' && n.len === w.bytes.length && n.crc === w.crc);
    if (s >= 0) { slots[i] = s; taken.add(s); }
  }
  const free = infos.map((_, s) => s).reverse().filter(s => !taken.has(s) && (infos[s].empty || was.has(s)))
    .sort((a, b) => !!infos[b].empty - !!infos[a].empty);
  const send = want.map((w, i) => ({ ...w, i })).filter(w => slots[w.i] === undefined);
  if (send.length > free.length) throw new Error(`the screen has room for ${free.length + taken.size} different buttons with the pictures already on it, and this deck has ${want.length}`);
  for (const w of send) slots[w.i] = free.shift();
  const table = packTable(plan.table.map(p => p.map(([a, what]) => [a === NONE ? NONE : slots[a], what])), deck, plan.panel);
  const total = send.reduce((n, w) => n + w.bytes.length, table.length);
  let sent = 0;
  const put = async (slot, bytes) => {
    await client.dispSlotStore(tile.addr, slot, 'rgb565', 0, slotChunks(bytes), slotCrc(bytes), (d, t) => onProgress(sent + bytes.length * d / t, total));
    sent += bytes.length;
  };
  for (const w of send) await put(slots[w.i], w.bytes);
  await put(last, table);
  return { sent: send.length, bytes: total };
}

/**
 * The map with the tile's keys doing what the deck wants, and nothing else.
 * `set(map, key, action)` gives one key something to send. A scene goes to
 * every DMX tile, so it still plays when one is moved to another address. The
 * Info Panel's key gets nothing: the app hears it.
 */
export function deckMap(map, addr, keys, set) {
  let m = structuredClone(map ?? { v: 1, bind: [] });
  const mine = (m.bind ?? []).filter(e => e.addr === addr).map(e => e.btn);
  m.bind = (m.bind ?? []).filter(e => e.addr !== addr);
  for (const b of mine) if (!m.bind.some(e => e.btn === b) && m.hid) delete m.hid[b];
  if (m.hid && !Object.keys(m.hid).length) delete m.hid;
  for (const k of (m.dmx?.keys ?? []).filter(e => e.addr === addr)) m = withLightJob(m, addr, k.key, null);
  keys.forEach((k, i) => { if (!k.panel) m = typeof k === 'string' ? set(m, i, k) : withLightJob(m, addr, i, lightOf(k.light)); });
  return m;
}

// ---- pictures at the glass's own resolution (§14.13) ------------------------------

export const FINE = 160;                                         // panel pixels across a zone
const SHARP = [0x42, 0x42, 0x50, 0x31];                          // "BBP1"

function sharp(bits, palette, body) {
  const at = 10 + (2 << bits), n = at + body.length, out = new Uint8Array(n + n % 2);
  out.set([...SHARP, FINE, 0, FINE, 0, bits, 0]);
  palette.forEach((c, i) => out.set([c >> 8, c & 255], 10 + i * 2));
  out.set(body, at);
  return out;
}

function inFineCard(x, y) {                                      // how much of a panel pixel is card, 0 to 1
  let n = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const px = (x + (i + .5) / 4) / 2, py = (y + (j + .5) / 4) / 2;
    if (px < INSET || py < INSET || px > CELL - INSET || py > CELL - INSET) continue;
    const dx = Math.max(INSET + RADIUS - px, px - (CELL - INSET - RADIUS), 0), dy = Math.max(INSET + RADIUS - py, py - (CELL - INSET - RADIUS), 0);
    if (dx * dx + dy * dy <= RADIUS * RADIUS) n++;
  }
  return n / 16;
}
const FINE_CARD = Float32Array.from({ length: FINE * FINE }, (_, i) => inFineCard(i % FINE, Math.floor(i / FINE)));

/** A drawn button: sixteen colours, black to card to white, in runs. `mask` is its white part, FINE x FINE of 0 to 255. */
export function drawnArt(colour, mask) {
  const card = rgbOf(colour), body = [];
  const palette = Array.from({ length: 16 }, (_, i) => to565(card.map(c => Math.round(i <= 5 ? c * i / 5 : c + (255 - c) * (i - 5) / 10))));
  for (let y = 0; y < FINE; y++) for (let x = 0; x < FINE;) {
    const of = (x) => { const k = y * FINE + x, a = FINE_CARD[k]; return a < 1 ? Math.round(a * 5) : 5 + Math.round(mask[k] * 10 / 255); };
    const v = of(x);
    let n = 1;
    while (n < 16 && x + n < FINE && of(x + n) === v) n++;
    body.push(n - 1 << 4 | v);
    x += n;
  }
  return sharp(4, palette, body);
}

/** `px`, RGB565, in black and at most `most` other colours: the palette, and each colour's index in it. */
function fewColours(px, most) {
  const seen = new Map();
  for (const c of px) seen.set(c, (seen.get(c) ?? 0) + 1);
  // Median cut: split the box with the widest spread, at the middle of its pixels, until there are enough.
  const parts = (c) => [(c >> 11) * 2, c >> 5 & 63, (c & 31) * 2];
  const box = (list) => {
    const range = [0, 1, 2].map(k => { const v = list.map(e => e.p[k]); return Math.max(...v) - Math.min(...v); });
    const wide = Math.max(...range), n = list.reduce((s, e) => s + e.n, 0);
    return { list, axis: range.indexOf(wide), score: wide * Math.sqrt(n), n };
  };
  const all = [...seen].filter(([c]) => c).map(([c, n]) => ({ c, n, p: parts(c) }));
  const boxes = all.length ? [box(all)] : [];
  while (boxes.length < most) {
    let k = -1;
    boxes.forEach((b, i) => { if (b.score > 0 && (k < 0 || b.score > boxes[k].score)) k = i; });
    if (k < 0) break;
    const { list, axis, n } = boxes[k];
    list.sort((a, b) => a.p[axis] - b.p[axis]);
    let cut = 1, sum = list[0].n;
    while (cut < list.length - 1 && sum + list[cut].n <= n / 2) sum += list[cut++].n;
    boxes.splice(k, 1, box(list.slice(0, cut)), box(list.slice(cut)));
  }
  const palette = [0], index = new Map([[0, 0]]);                // black stays black: it is what is round the card
  for (const { list, n } of boxes) {
    const [r, g, b] = [0, 1, 2].map(k => list.reduce((s, e) => s + e.p[k] * e.n, 0) / n);
    for (const e of list) index.set(e.c, palette.length);
    palette.push(Math.min(31, Math.round(r / 2)) << 11 | Math.min(63, Math.round(g)) << 5 | Math.min(31, Math.round(b / 2)) || 0x0020);
  }
  return { palette, index };
}

/** A picture on a button: RGBA, FINE x FINE, cut to the card's shape and to 256 colours. */
export function pictureArt(rgba) {
  const px = Uint16Array.from({ length: FINE * FINE }, (_, i) => {
    const a = FINE_CARD[i] * rgba[i * 4 + 3] / 255;
    return to565([0, 1, 2].map(k => Math.round(rgba[i * 4 + k] * a)));
  });
  const { palette, index } = fewColours(px, 255);
  return sharp(8, palette, Uint8Array.from(px, c => index.get(c)));
}

/** A sharp picture's pixels, RGB565, or null when the bytes are not one a button can use. */
export function sharpOf(bytes) {
  if (bytes.length < 10 || SHARP.some((b, i) => bytes[i] !== b) || bytes[4] !== FINE || bytes[5] || bytes[6] !== FINE || bytes[7] || ![4, 8].includes(bytes[8])) return null;
  const at = 10 + (2 << bytes[8]), colour = (i) => bytes[10 + i * 2] << 8 | bytes[11 + i * 2], out = new Uint16Array(FINE * FINE);
  if (bytes[8] === 8) {
    if (bytes.length < at + out.length) return null;
    return out.map((_, i) => colour(bytes[at + i]));
  }
  let k = at;
  for (let y = 0; y < FINE; y++) for (let x = 0; x < FINE;) {
    const n = (bytes[k] >> 4) + 1;
    if (k >= bytes.length || x + n > FINE) return null;
    out.fill(colour(bytes[k++] & 15), y * FINE + x, y * FINE + x + n);
    x += n;
  }
  return out;
}

// ---- drawing ------------------------------------------------------------------------

const rgbOf = (c) => { const v = parseInt(c.slice(1), 16); return [v >> 16, v >> 8 & 255, v & 255]; };
const to565 = ([r, g, b]) => (r >> 3) << 11 | (g >> 2) << 5 | b >> 3;
export const cssOf565 = (v) => `rgb(${(v >> 11) * 255 / 31 | 0},${(v >> 5 & 63) * 255 / 63 | 0},${(v & 31) * 255 / 31 | 0})`;

/** Where `want(x, y)` holds in a zone, as few rectangles [x, y, w, h]: runs along a row, joined to the same run above. */
export function runsOf(want, size = CELL) {
  const out = [];
  let open = new Map();
  for (let y = 0; y <= size; y++) {
    const now = new Map();
    for (let x = 0; y < size && x < size; x++) {
      if (!want(x, y)) continue;
      let e = x + 1;
      while (e < size && want(e, y)) e++;
      const k = x * 256 + e;
      now.set(k, open.get(k) ?? [x, y, e - x, 0]);
      now.get(k)[3]++;
      x = e;
    }
    for (const [k, r] of open) if (now.get(k) !== r) out.push(r);
    open = now;
  }
  return out;
}

const inCard = (x, y) => {
  if (x < INSET || y < INSET || x >= CELL - INSET || y >= CELL - INSET) return false;
  const lo = INSET + RADIUS, hi = CELL - INSET - RADIUS;
  const dx = Math.max(lo - x - .5, x + .5 - hi, 0), dy = Math.max(lo - y - .5, y + .5 - hi, 0);
  return dx * dx + dy * dy <= RADIUS * RADIUS;
};
const CARD = runsOf(inCard);

/** Zone `cell` drawn: [{colour, rects}], painted in order. `mask` is its white part, CELL x CELL of 0 to 255. */
export function cellFrames(cell, button, mask) {
  const out = [], ox = cell % 3 * CELL, oy = Math.floor(cell / 3) * CELL;
  const add = (colour, rects) => {
    for (let i = 0; i < rects.length; i += FILLS) out.push({ colour, rects: rects.slice(i, i + FILLS).map(([x, y, w, h]) => [x + ox, y + oy, w, h]) });
  };
  if (!button) { add(0, [[0, 0, CELL, CELL]]); return out; }
  const card = rgbOf(button.colour ?? DEFAULT_COLOUR);
  add(to565(card), CARD);
  for (let v = 1; v <= 3; v++)                                 // two shades between the card and white: smooth edges
    add(to565(card.map(c => c + Math.floor((255 - c) * v / 3))), runsOf((x, y) => Math.round(mask[y * CELL + x] * 3 / 255) === v));
  return out;
}

const ROUGH = 2, ROUGH_COLOURS = 24;                           // a rough picture: zone pixels to a block, and its colours

/** Zone `cell` with a sharp picture's `bytes` in it, roughly, as `cellFrames` gives it; null when they are not one. */
export function pictureFrames(cell, bytes) {
  const px = sharpOf(bytes);
  if (!px) return null;
  const n = CELL / ROUGH, step = FINE / n, blocks = new Uint16Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const sum = [0, 0, 0];
    for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) {
      const v = px[(y * step + j) * FINE + x * step + i];
      sum[0] += (v >> 11) * 255 / 31; sum[1] += (v >> 5 & 63) * 255 / 63; sum[2] += (v & 31) * 255 / 31;
    }
    blocks[y * n + x] = to565(sum.map(c => Math.round(c / (step * step))));
  }
  const { palette, index } = fewColours(blocks, ROUGH_COLOURS), out = [], ox = cell % 3 * CELL, oy = Math.floor(cell / 3) * CELL;
  palette.forEach((colour, k) => {
    const rects = runsOf((x, y) => index.get(blocks[y * n + x]) === k, n);
    for (let i = 0; i < rects.length; i += FILLS) out.push({ colour, rects: rects.slice(i, i + FILLS).map(([x, y, w, h]) => [x * ROUGH + ox, y * ROUGH + oy, w * ROUGH, h * ROUGH]) });
  });
  return out;
}

const pictureKey = (crc, len) => `${crc}-${len}`;
/** The slot of each picture a tile keeps, for `slotOf`. */
export async function storedPictures(client, tile) {
  const at = new Map();
  for (let s = 0; s < deckSlot(tile); s++) {
    const i = await client.dispSlotInfo(tile.addr, s);
    if (!i.empty && i.fmt === 'rgb565') at.set(pictureKey(i.crc, i.len), s);
  }
  return at;
}
/** The slot that holds a sharp picture's `bytes`, or undefined. */
export const slotOf = (stored, bytes) => stored.get(pictureKey(slotCrc(bytes), bytes.length));
