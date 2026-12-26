// The setup-first config app (IMPLEMENTATION.md §110). It talks to the board
// through web/src's client and transports, and edits the board's map
// (PROTOCOL.md §9.5) through web/src's helpers.
//
// Screens are routed by the hash (#choose, #media, ...), so the browser's
// Back works and a reload lands where it was once the board is connected.
import { ProtocolClient } from '../src/protocol.js';
import { SerialTransport } from '../src/transport/serial.js';
import { MockTransport } from '../src/transport/mock.js';
import { setupOfHello } from './model.js';
import { rememberLeds } from './firmware.js';
import { tileNameError, withTileName, tileName, TILE_NAME_MAX } from '../src/names.js';
import * as gate from './screens/gate.js';
import * as choose from './screens/choose.js';
import * as media from './screens/media.js';
import * as robot from './screens/robot.js';
import * as sim from './screens/sim.js';
import * as stick from './screens/stick.js';
import * as midi from './screens/midi.js';
import * as save from './screens/save.js';
import * as score from './screens/score.js';
import * as pictures from './screens/pictures.js';
import * as scenes from './screens/scenes.js';
import * as boardScreen from './screens/board.js';
import * as firmwareScreen from './screens/firmware.js';
import * as check from './screens/check.js';
import * as panel from './screens/panel.js';
import * as teach from './screens/teach.js';
import * as designer from './screens/designer.js';
import * as lighting from './screens/lighting.js';
import * as deck from './screens/deck.js';
import { isDeckTile } from '../src/deck.js';

const screens = { gate, choose, media, ftc: robot, frc: robot, sim, stick, midi, score, pictures, scenes, save, board: boardScreen, firmware: firmwareScreen, check, panel, teach, designer, lighting, deck };

export const isMock = new URL(location.href).searchParams.get('mock') === '1';

// The BBR Info Panel site's copy of this app (IMPLEMENTATION.md §122): panel.html sets
// <html data-product="panel">, and the app is then only the screen designer and the firmware update,
// under the Info Panel's name, so that site never sends anyone to this one.
export const PANEL = document.documentElement.dataset.product === 'panel';
const PANEL_SCREENS = ['designer', 'firmware'];

export const state = {
  client: null, hello: null, tiles: [], map: null, dirty: false,
  setup: null,          // what is being built: a key of model.js SETUPS
  sel: null,            // the selected key or knob on a setup screen
  back: null,           // the screen that asked to connect, to return to
  status: null,         // {text, cls}: the last thing that happened
};

const $ = (s) => document.querySelector(s);


export async function connectBoard() {
  const t = isMock ? new MockTransport({ touch: new URL(location.href).searchParams.has('touch') }) : new SerialTransport();
  await t.open();
  const c = new ProtocolClient(t);
  state.client = c;
  // A screen that wants to know its board was unplugged says so with gone().
  c.onGone = () => { if (state.client === c) screens[current()]?.gone?.(); };
  c.on('tile', () => refreshTiles());
  state.hello = await c.hello();
  await refreshTiles({ rerender: false });
  await refreshMap();
  // The board's current mode preselects its setup on the first screen
  state.setup = setupOfHello(state.hello);
  if (PANEL) {                  // back where the connect was asked for: #gate is the designer's "Connect"
    const h = location.hash.slice(1);
    return go(h === 'gate' ? 'designer' : PANEL_SCREENS.includes(h) ? h : 'firmware');
  }
  const back = state.back;
  state.back = null;
  go(back ?? 'choose');
}

export async function refreshTiles({ rerender = true } = {}) {
  if (!state.client) return;
  setTiles((await state.client.tiles()).tiles);
  if (rerender) render();
}

// Each running tile's LED count, kept in this browser: a tile an update left
// in its bootloader reports 0, and the Firmware screen needs the real count
// to give it back the right image. Lost with site data; the screen then asks.
const LEDS_KEY = 'bb.next.tileLeds';
let ledsSeen = null;
function setTiles(tiles) {
  state.tiles = tiles;
  try {
    ledsSeen ??= JSON.parse(localStorage.getItem(LEDS_KEY) ?? '{}');
    const next = rememberLeds(ledsSeen, tiles);
    if (JSON.stringify(next) !== JSON.stringify(ledsSeen)) { ledsSeen = next; localStorage.setItem(LEDS_KEY, JSON.stringify(next)); }
  } catch { ledsSeen = rememberLeds(ledsSeen, tiles); }
}
/** The LED count `tile` last reported while running, or null. */
export const lastLeds = (tile) => ledsSeen?.[tile?.uidFull] ?? null;

export async function refreshMap() {
  const r = await state.client.mapGet();
  state.map = r.map; state.dirty = !!r.dirty;
}

/**
 * Change the map: `fn` gets a copy and returns the new one. It goes to the
 * board's RAM at once (`map set`), so the change works on the next press, and
 * waits there for Save.
 */
export async function pushMap(fn, msg = '') {
  try {
    const m = fn(structuredClone(state.map));
    await state.client.mapSet(m);
    await refreshMap();
    if (msg) setStatus(msg);
  } catch (e) { setStatus(e.message === 'busy' ? 'The board is busy: try again' : `Not changed: ${e.message}`, 'fault'); }
  render();
}

export function setStatus(text, cls = '') { state.status = text ? { text, cls } : null; }

export function go(name) {
  if (location.hash.slice(1) === name) render();
  else location.hash = name;
}

// The panel designer (IMPLEMENTATION.md §119.7) needs no board: a layout can
// be drawn and edited against snapshots alone.
// Nor does a touch screen's deck (§143), which can be kept in a file.
const NO_BOARD = ['designer', 'deck'];
const current = () => {
  const h = location.hash.slice(1);
  if (PANEL) {
    if (h === 'gate') return state.client ? 'designer' : 'gate';       // "Connect" from the designer
    const s = PANEL_SCREENS.includes(h) ? h : 'designer';
    return NO_BOARD.includes(s) || state.client ? s : 'gate';
  }
  if (NO_BOARD.includes(h)) return h;
  return state.client ? (screens[h] ? h : 'choose') : 'gate';
};

// A robot gamepad has the optional Extras step (Pictures, Keep score, Scenes); the other setups go straight to Save.
const EXTRAS = ['pictures', 'score', 'scenes', 'designer'];

function panelHeader(name) {
  const tab = (to, label) => `<a class="headlink ${name === to || (name === 'gate' && to === 'firmware') ? 'on' : ''}" href="#${to}">${label}</a>`;
  const chip = state.client ? '<span class="chip ok"><span class="dot"></span>Panel connected</span>' : '';
  return `
    <a class="brand" href="/" aria-label="BBR Info Panel, the home page"><span class="logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>BBR Info Panel</a>
    <nav class="steps-panel" aria-label="Tools">${tab('designer', 'Screen designer')}${tab('firmware', 'Update firmware')}</nav>
    ${chip}`;
}

function header(name) {
  if (PANEL) return panelHeader(name);
  const robot = state.setup === 'ftc' || state.setup === 'frc' || EXTRAS.includes(name);
  // Each step is a link, so any of them is one click away: "Make it yours" is
  // the chosen setup's own screen, or the start when nothing is chosen yet.
  const make = { media: 'media', ftc: 'ftc', frc: 'frc', sim: 'sim', stick: 'stick', 'stick-frc': 'stick', midi: 'midi' }[state.setup] ?? 'choose';
  const steps0 = [['Choose a setup', 'choose'], ['Make it yours', make], ...(robot ? [['Extras', 'pictures']] : []), ['Save', 'save']];
  // Your board sits outside the steps: none of them is the current one there
  const at = ['board', 'firmware', 'check', 'lighting', 'deck'].includes(name) ? -1 : name === 'choose' ? 0 : name === 'save' ? steps0.length - 1 : EXTRAS.includes(name) ? 2 : 1;
  const steps = name === 'gate' || !state.client ? '' : `<nav aria-label="Steps"><ol class="steps">${steps0.map(([label, to], i) =>
    `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><a href="#${to}" ${i === at ? 'aria-current="step"' : ''}>${i + 1} ${label}</a></li>`).join('')}</ol></nav>`;
  const boardLink = state.client ? `<a class="headlink ${['board', 'firmware', 'check'].includes(name) ? 'on' : ''}" href="#board">Your board</a>` : '';
  // Lighting goes with any setup, once there is a tile for it
  const lightLink = state.client && (state.map?.dmx || state.tiles.some(t => t.dmx)) ? `<a class="headlink ${name === 'lighting' ? 'on' : ''}" href="#lighting">Lighting</a>` : '';
  const deckLink = state.tiles.some(isDeckTile) || name === 'deck' ? `<a class="headlink ${name === 'deck' ? 'on' : ''}" href="#deck">Touch screen</a>` : '';
  const chip = !state.client ? '' : state.dirty
    ? '<span class="chip warn"><span class="dot"></span>Trying it live · not saved</span>'
    : '<span class="chip ok"><span class="dot"></span>Connected · saved</span>';
  return `
    <a class="brand" href="#choose" aria-label="Button Board, back to the start"><span class="logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Button Board</a>
    ${steps}
    ${chip}
    ${lightLink}
    ${deckLink}
    ${boardLink}`;
}

export function render() {
  const name = current();
  shown = name;
  $('#top').innerHTML = header(name);
  const root = $('#screen');
  root.innerHTML = '';
  screens[name].render(root, name);
  const s = state.status;
  $('#status').hidden = !s;
  if (s) { $('#status').textContent = s.text; $('#status').className = `status ${s.cls}`; }
}

// `leave` lets a screen undo what must not outlive it (a stick calibration
// reads the stick centred until it ends); `enter` starts it fresh.
let shown = null;
window.addEventListener('hashchange', () => {
  screens[shown]?.leave?.();
  state.sel = null; setStatus('');
  shown = current();
  screens[shown].enter?.();
  render();
});

// Two things every screen's drawing does the same way, handled here once.
//
// A tile's title renames it (§9.5's `names`): the
// title becomes a text box, Enter or leaving it keeps the name, Esc does not.
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-rename]');
  if (!b || !state.client) return;
  e.stopPropagation();
  const addr = +b.dataset.rename;
  const inp = Object.assign(document.createElement('input'), { className: 'tile-name-edit', maxLength: TILE_NAME_MAX,
    value: tileName(state.map, addr), placeholder: 'Name this tile', spellcheck: false });
  inp.setAttribute('aria-label', `Name of tile ${addr}`);
  b.replaceWith(inp);
  inp.focus();
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const n = inp.value.trim(), why = tileNameError(n);
    if (!keep || n === tileName(state.map, addr)) return render();
    if (why) { setStatus(`Not a tile name: ${why}`, 'fault'); return render(); }
    pushMap(m => withTileName(m, addr, n), n ? `Tile ${addr} is "${n}"` : `Tile ${addr} has no name`);
  };
  inp.addEventListener('keydown', (k) => { if (k.key === 'Enter') finish(true); if (k.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}, true);

// A colour from the picker arrives as a click on a throwaway button carrying
// it, so each screen's one handler serves swatch and picker alike, and the
// picker itself is never the element that holds a stale colour.
document.addEventListener('change', (e) => {
  const inp = e.target;
  if (!inp.dataset?.pickAs) return;
  const b = document.createElement('button');
  b.hidden = true;
  b.dataset[inp.dataset.pickAs] = inp.value.slice(1).toUpperCase();
  inp.parentElement.append(b);
  b.click();
  b.remove();
});

// Press a key on the board and the screen selects it: the cheapest way to
// find one key among many. Only screens that set `live` pay for the poll.
let lastDown = new Set();
setInterval(async () => {
  const s = screens[current()];
  if (!state.client || !s.live) return;
  try { setTiles((await state.client.tiles()).tiles); } catch { return; }
  const down = new Set(state.tiles.flatMap(t => (t.pressed ?? []).map(k => `${t.addr},${k}`)));
  const fresh = [...down].find(k => !lastDown.has(k));
  lastDown = down;
  // the demo board presses keys at random all the time: following it would wrest every selection away
  if (fresh && s.onPress && !isMock) {
    const [addr, key] = fresh.split(',').map(Number);
    s.onPress({ addr, key });
  }
  s.tick?.($('#screen'));
}, 250);

render();
