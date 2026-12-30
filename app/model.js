// The setup-first app's view of the board: which setup a board is, which keys
// it has, and the map edits each setup screen makes. Platform-free, like
// web/src's modules, so tools/test_web.mjs runs it against the mock.
//
// Everything here edits the board's map (PROTOCOL.md §9.5) through web/src's
// helpers where one exists, so the rules are the ones the mock and the tests check.
import { geom } from '../src/tilegeom.js';
import { ledbarZone } from '../src/ledbar.js';
import { tileName } from '../src/names.js';
import { defaultDebounce, hasDebounce } from '../src/tilegeom.js';
import { withAction, actionOf } from '../src/desk.js';
import { simLayout, simKeyButton, simEncButton, withToggle, isToggle, hatDirOf, withHatDir, HAT_DIRS, SIM_AXES } from '../src/sim.js';
import { midiOf, withMidi, parseMidi, formatMidi } from '../src/midi.js';
import { faderTiles, sliderAt, sliderMidiOf, withSliderMidi, withSliderAxis, withSliderTrigger } from '../src/slider.js';
import { stickAt, axisOwner, withStickAxes, stickCount, ownerName } from '../src/stick.js';

export const BTN_MAX = 32;        // frc's logical buttons, §8.5; desk actions hang off the same numbers (§8.9)

// What someone is building, and the USB mode (§8.3) that makes it so.
export const SETUPS = {
  media: { usb: 'desk', name: 'Media pad' },
  ftc:   { usb: 'xinput', name: 'Robot gamepad · FTC' },
  frc:   { usb: 'frc', name: 'Robot gamepad · FRC' },
  sim:   { usb: 'sim', name: 'Sim rig' },
  midi:  { usb: 'midi', name: 'MIDI controller' },
  stick: { usb: 'sim', name: 'Joystick' },
  'stick-frc': { usb: 'frc', name: 'Joystick · FRC' },
};

/** A setup's name inside a sentence ("your media pad", "your MIDI controller"): lower case, but MIDI, FTC and FRC stay as they are. */
export const setupWords = (setup) => (SETUPS[setup]?.name ?? 'setup').toLowerCase().replace(/\b(midi|ftc|frc)\b/, w => w.toUpperCase());

/**
 * The setup a board already is, from hello. A mode switched but not yet
 * replugged (§8.3: usbSaved) is what the board is about to be, so it wins.
 */
export function setupOfHello(h) {
  const usb = h?.usbSaved ?? h?.usb;
  return { desk: 'media', xinput: 'ftc', frc: 'frc', sim: 'sim', midi: 'midi' }[usb] ?? null;
}

/** Tiles with keys or encoders, in address order: the ones a setup screen draws. */
export function inputTiles(tiles) {
  return [...(tiles ?? [])]
    .filter(t => (t.keys ?? 0) > 0 || (t.enc ?? 0) > 0)
    .sort((a, b) => a.addr - b.addr)
    .map(t => ({ ...t, geom: geom(t) }));
}

/** inputTiles and the sliders: what a MIDI controller or a robot panel draws. */
export const midiTiles = (tiles) => [...inputTiles(tiles), ...faderTiles(tiles).map(t => ({ ...t, geom: geom(t) }))].sort((a, b) => a.addr - b.addr);

/** Every key on the board as {addr, key}, in chain order. */
export const keysOf = (tiles) => inputTiles(tiles).flatMap(t => Array.from({ length: t.keys ?? 0 }, (_, key) => ({ addr: t.addr, key })));

/** The button key `key` of tile `addr` presses, or 0. A key in a combo reports its lowest. */
export function btnOfKey(map, addr, key) {
  const b = (map?.bind ?? []).filter(e => e.addr === addr && e.key === key).map(e => e.btn).sort((a, b2) => a - b2);
  return b[0] ?? 0;
}

/** Button numbers in use: by a key, or by a knob turning (§15's cw/ccw). */
export function usedBtns(map) {
  return new Set([...(map?.bind ?? []).map(b => b.btn), ...(map?.enc ?? []).flatMap(e => [e.cw, e.ccw]).filter(Boolean)]);
}

/** The `n` lowest free button numbers, fewer if the 32 run out. */
export function freeBtns(map, n = 1) {
  const used = usedBtns(map), out = [];
  for (let b = 1; b <= BTN_MAX && out.length < n; b++) if (!used.has(b)) out.push(b);
  return out;
}

/**
 * The map with key `key` of tile `addr` pressing button `btn` and nothing
 * else (0: no button). Other keys on `btn` stay, so a group survives; the
 * key's own combo, if it had one, goes, since this screen sets one button.
 */
export function withKeyButton(map, addr, key, btn) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.bind = (m.bind ?? []).filter(e => !(e.addr === addr && e.key === key));
  if (btn) m.bind.push({ btn, addr, key });
  m.bind.sort((a, b) => a.btn - b.btn || a.addr - b.addr || a.key - b.key);
  return m;
}

/** The key's button, giving it the lowest free one first if it has none. -> [map, btn] (btn 0: none left) */
export function ensureKeyButton(map, addr, key) {
  const have = btnOfKey(map, addr, key);
  if (have) return [map, have];
  const [b] = freeBtns(map);
  return b ? [withKeyButton(map, addr, key, b), b] : [map, 0];
}

/**
 * The key's own button: one no other key presses. A key with none, or in a
 * group (§9.7, several keys on one button), is given the lowest free one,
 * keeping the colour it showed, so changing what it does leaves the rest of
 * its group alone. -> [map, btn] (btn 0: none left)
 */
export function ensureOwnButton(map, addr, key) {
  const have = btnOfKey(map, addr, key);
  const shared = have && (map?.bind ?? []).some(e => e.btn === have && !(e.addr === addr && e.key === key));
  if (have && !shared) return [map, have];
  const [b] = freeBtns(map);
  if (!b) return [map, 0];
  let m = withKeyButton(map, addr, key, b);
  const rgb = colourOf(map, have);
  if (rgb) m = withColour(m, b, rgb);
  return [m, b];
}

/** How a tile is called on every screen: its name (§9.5's `names`), else its address. */
export const tileTitle = (map, addr) => tileName(map, addr) || `Tile ${addr}`;

/** The effect button `btn`'s light runs (§13.3), 'solid' when none is set. */
export const effectOf = (map, btn) => map?.led?.btn?.[btn]?.fx ?? 'solid';
/** Whether the key flashes while held: §13.5's press feedback, on unless `press` is false; 'trail' is the colour trail. */
export const pressOf = (map, btn) => { const e = map?.led?.btn?.[btn]; return !e?.rgb ? false : e.press === false ? false : e.press === 'trail' ? 'trail' : true; };

/** The map with button `btn`'s light running `fx` ('solid' drops the field). Needs a colour first: §9.5 refuses an entry without one. */
export function withEffect(map, btn, fx) {
  const m = structuredClone(map);
  const e = m.led?.btn?.[btn];
  if (!e?.rgb) return map;
  if (fx && fx !== 'solid') e.fx = fx; else delete e.fx;
  return m;
}

/**
 * The map with button `btn` flashing while held (true), not (false), or the
 * colour trail ('trail'). A button with no colour gets a dark one (DARK), as
 * the classic app did: §9.5 needs an rgb in the entry, and dark shows nothing
 * until the key is pressed. Turning the flash off on a dark one drops it.
 */
export function withPress(map, btn, press) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  const e = m.led?.btn?.[btn];
  if (!e?.rgb || e.rgb === DARK) {
    if (press === false) { if (e) delete m.led.btn[btn]; return e ? m : map; }
    m.led = { ...(m.led ?? {}) };
    m.led.btn = { ...(m.led.btn ?? {}), [btn]: press === true ? { rgb: DARK } : { rgb: DARK, press } };
    return m;
  }
  if (press === true) delete e.press; else e.press = press;
  return m;
}

/** A light that is off until pressed: a button entry with only a press flash. */
export const DARK = '000000';

/** The press flash colour for the whole board (§13.5's top-level `press`), six hex digits; white when unset. */
export const pressColourOf = (map) => map?.led?.press ?? 'FFFFFF';

/** The map with the board's press flash colour `rgb`; white, the default, drops the field. */
export function withPressColour(map, rgb) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.led = { ...(m.led ?? {}) };
  if (!rgb || rgb.toUpperCase() === 'FFFFFF') delete m.led.press; else m.led.press = rgb.toUpperCase();
  return m;
}

/** A key's own light (§13's led.tile): what a key with no button shows. {rgb, fx} or null. */
export const ownLight = (map, addr, key) => map?.led?.tile?.[addr]?.[key] ?? null;

/** The map with key (addr, key)'s own light `rgb` ('' removes it) running `fx`. Only shown while the key has no button. */
export function withOwnLight(map, addr, key, rgb, fx) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.led = { ...(m.led ?? {}) };
  m.led.tile = { ...(m.led.tile ?? {}) };
  const book = { ...(m.led.tile[addr] ?? {}) };
  const cur = book[key] ?? {};
  if (!rgb && fx === undefined) delete book[key];
  else {
    const e = { ...cur, ...(rgb ? { rgb: rgb.toUpperCase() } : {}) };
    if (fx !== undefined) { if (fx && fx !== 'solid') e.fx = fx; else delete e.fx; }
    if (e.rgb) book[key] = e; else delete book[key];
  }
  if (Object.keys(book).length) m.led.tile[addr] = book; else delete m.led.tile[addr];
  return m;
}

/** A screen key that inverts its picture while it is held (§4.5's CFG_PRESS_INVERT, the map's disp.press). */
export const pressInverts = (map, addr) => map?.disp?.[addr]?.press === 'invert';

export function withPressInvert(map, addr, on) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.disp = { ...(m.disp ?? {}) };
  const { press, ...rest } = m.disp[addr] ?? {};
  if (on) m.disp[addr] = { ...rest, press: 'invert' };
  else if (Object.keys(rest).length) m.disp[addr] = rest;
  else delete m.disp[addr];
  if (!Object.keys(m.disp).length) delete m.disp;
  return m;
}

/** Tiles whose screen is a key's legend, so pressing the key can invert it: screenkey1. */
export const hasPressScreen = (t) => !!(t.cols && t.rows && (t.keys ?? 0) > 0);

/** The colour button `btn` lights (§13's led.btn), '' for none. */
export const colourOf = (map, btn) => { const c = (btn && map?.led?.btn?.[btn]?.rgb) || ''; return c === DARK ? '' : c; };

/** The map with button `btn` lit `rgb` (six hex digits), or unlit for ''. Its effect and press flash stay. */
export function withColour(map, btn, rgb) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.led = { ...(m.led ?? {}) };
  m.led.btn = { ...(m.led.btn ?? {}) };
  if (rgb) m.led.btn[btn] = { ...(m.led.btn[btn] ?? {}), rgb: rgb.toUpperCase() };
  else delete m.led.btn[btn];
  return m;
}

// ---- media pad (desk, §8.9) ----

/** What key `key` sends under desk, canonical, or ''. */
export const keyActionOf = (map, addr, key) => actionOf(map, btnOfKey(map, addr, key));

/** The map with the key, and only that key, sending `action` under desk. Throws when no button is left. */
export function withKeyAction(map, addr, key, action) {
  const [m, b] = ensureOwnButton(map, addr, key);
  if (!b) throw new Error('every button number is in use');
  return withAction(m, b, action);
}

/** The knob's entry in the map's enc section, or null. */
export const knobOf = (map, addr, idx) => (map?.enc ?? []).find(e => e.addr === addr && e.idx === idx) ?? null;

/** [clockwise, anticlockwise] actions the knob sends under desk. */
export function knobActions(map, addr, idx) {
  const e = knobOf(map, addr, idx);
  return [actionOf(map, e?.cw), actionOf(map, e?.ccw)];
}

/** The map with the knob sending `up` per click clockwise and `down` anticlockwise. */
export function withKnob(map, addr, idx, up, down) {
  let m = structuredClone(map ?? { v: 1, bind: [] });
  m.enc = m.enc ?? [];
  let e = m.enc.find(x => x.addr === addr && x.idx === idx);
  const spare = freeBtns(m, 2);
  if (!e) { e = { addr, idx }; m.enc.push(e); }
  e.cw = e.cw ?? spare.shift();
  e.ccw = e.ccw ?? spare.shift();
  if (!e.cw || !e.ccw) throw new Error('every button number is in use');
  m = withAction(withAction(m, e.cw, up), e.ccw, down);
  return m;
}

// The keys a fresh media pad starts on, in chain order, and its knob.
export const MEDIA_START = ['play_pause', 'next', 'prev', 'mute'];
export const MEDIA_KNOB = ['vol_up', 'vol_down'];

/**
 * A media pad's starting map: when no key sends anything yet, the first keys
 * get MEDIA_START in order; the first knob with nothing set becomes a volume
 * knob. A board that is already a media pad is left as it is, so choosing
 * Media pad again changes nothing.
 */
export function mediaStart(map, tiles) {
  let m = structuredClone(map ?? { v: 1, bind: [] });
  const keys = keysOf(tiles);
  if (!keys.some(({ addr, key }) => keyActionOf(m, addr, key)))
    keys.slice(0, MEDIA_START.length).forEach(({ addr, key }, i) => { m = withKeyAction(m, addr, key, MEDIA_START[i]); });
  const knob = inputTiles(tiles).find(t => (t.enc ?? 0) > 0);
  if (knob && !knobActions(m, knob.addr, 0).some(Boolean)) m = withKnob(m, knob.addr, 0, ...MEDIA_KNOB);
  return m;
}

// ---- robot gamepad (frc §8.4, xinput §8.5) ----

/**
 * Every key that has no button gets the lowest free one, in chain order: the
 * "usable before anyone touches a key" start. Keys already bound keep theirs.
 */
export function numberUnbound(map, tiles) {
  let m = map;
  for (const { addr, key } of keysOf(tiles)) if (!btnOfKey(m, addr, key)) [m] = ensureKeyButton(m, addr, key);
  return m;
}

/** -> {set, total}: how many keys have a button. */
export function boundCount(map, tiles) {
  const keys = keysOf(tiles);
  return { set: keys.filter(k => btnOfKey(map, k.addr, k.key)).length, total: keys.length };
}

// The FTC pad's buttons: §8.5's slots 1-16 (A..RT), the ones a key can press.
// 17-24 drive a stick to one end, which a key on a gamepad setup does not offer.
export const PAD_BUTTONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

/** The FTC SDK field a pad button reads as in an OpMode. */
export const SDK_FIELD = { 1: 'a', 2: 'b', 3: 'x', 4: 'y', 5: 'left_bumper', 6: 'right_bumper', 7: 'back', 8: 'start',
  9: 'left_stick_button', 10: 'right_stick_button', 11: 'dpad_up', 12: 'dpad_down', 13: 'dpad_left', 14: 'dpad_right',
  15: 'left_trigger', 16: 'right_trigger' };

/**
 * The robot code that reads button `btn`, a line for each way of saying it.
 * WPILib counts joystick buttons from 0 from 2027 and from 1 before, so FRC
 * gets both: the Driver Station sees the same button either way (PROTOCOL.md §8.4).
 */
export function codeFor(setup, btn) {
  if (!btn) return [];
  if (setup === 'ftc') {
    const f = SDK_FIELD[btn];
    if (!f) return [`// button ${btn} drives a stick to one end`];
    return [btn >= 15 ? `gamepad1.${f}   // 0.0 or 1.0 from a key` : `if (gamepad1.${f}) { … }`];
  }
  return [`panel.button(${btn - 1}).onTrue(…);   // WPILib 2027`, `panel.button(${btn}).onTrue(…);   // up to 2026`];
}

// ---- groups and combos (§9.7) ----

/** Every button key `key` presses, lowest first: more than one is a combo. */
export const keyBtns = (map, addr, key) =>
  (map?.bind ?? []).filter(e => e.addr === addr && e.key === key).map(e => e.btn).sort((a, b) => a - b);

/** The map with the key pressing exactly `btns` together (none: no button). Other keys on those buttons stay. */
export function withKeyButtons(map, addr, key, btns) {
  let m = withKeyButton(map, addr, key, 0);
  m.bind = [...m.bind, ...[...new Set(btns)].filter(Boolean).map(btn => ({ btn, addr, key }))]
    .sort((a, b) => a.btn - b.btn || a.addr - b.addr || a.key - b.key);
  return m;
}

/** The other keys that press button `btn` too: its group. */
export const groupOf = (map, btn, addr, key) =>
  (map?.bind ?? []).filter(e => e.btn === btn && !(e.addr === addr && e.key === key)).map(e => ({ addr: e.addr, key: e.key }));

/** The map with key (addr, key) no longer pressing `btn`, its other buttons kept. */
export const withoutFromButton = (map, btn, addr, key) => withKeyButtons(map, addr, key, keyBtns(map, addr, key).filter(b => b !== btn));

// FTC assigns a gamepad to the Driver Station by Start+A or Start+B (§8.5): one key can do it.
export const FTC_COMBOS = [{ btns: [1, 8], label: 'Start + A', note: 'makes this panel gamepad 1' },
                           { btns: [2, 8], label: 'Start + B', note: 'makes this panel gamepad 2' }];

// ---- big panels: many keys at once, and teaching by pressing ----

/** The buttons a setup hands out: an Xbox pad's 16 a key can press under FTC, all 32 under FRC. */
export const buttonPool = (setup) => (setup === 'ftc' ? PAD_BUTTONS : Array.from({ length: BTN_MAX }, (_, i) => i + 1));

/** Keys with no button, in chain order. */
export const unsetKeys = (map, tiles) => keysOf(tiles).filter(k => !btnOfKey(map, k.addr, k.key));

const inChain = (tiles, keys) => {
  const order = keysOf(tiles).map(k => `${k.addr},${k.key}`);
  return [...keys].sort((a, b) => order.indexOf(`${a.addr},${a.key}`) - order.indexOf(`${b.addr},${b.key}`));
};

/**
 * What numbering `keys` in order would give each, as [{addr, key, btn}]: the
 * lowest numbers in the setup's pool that no other key uses, the selected
 * keys' own buttons counting as free, in chain order. btn 0 when the pool
 * runs out. A plan, so the screen can say "they become 3, 4, 7" first.
 */
export function numberPlan(map, tiles, keys, setup) {
  const sel = new Set(keys.map(k => `${k.addr},${k.key}`));
  const used = new Set((map?.bind ?? []).filter(e => !sel.has(`${e.addr},${e.key}`)).map(e => e.btn));
  for (const e of map?.enc ?? []) { if (e.cw) used.add(e.cw); if (e.ccw) used.add(e.ccw); }
  const free = buttonPool(setup).filter(b => !used.has(b));
  return inChain(tiles, keys).map((k, i) => ({ ...k, btn: free[i] ?? 0 }));
}

/** The map with `keys` numbered in order, as numberPlan says; keys the pool cannot reach lose their button. */
export function withNumbered(map, tiles, keys, setup) {
  let m = map;
  for (const p of numberPlan(map, tiles, keys, setup)) m = withKeyButton(m, p.addr, p.key, p.btn);
  return m;
}

/** The map with none of `keys` pressing anything. */
export const withoutButtons = (map, keys) => keys.reduce((m, k) => withKeyButton(m, k.addr, k.key, 0), map);

/**
 * The map with every button `keys` press lit `rgb` ('' for off). A key's
 * light belongs to its button (§13), so the other keys on that button light
 * too; keys with no button are left as they are. -> [map, skipped]
 */
export function withKeysColour(map, keys, rgb) {
  const btns = [...new Set(keys.flatMap(k => keyBtns(map, k.addr, k.key)))];
  const skipped = keys.filter(k => !btnOfKey(map, k.addr, k.key)).length;
  return [btns.reduce((m, b) => withColour(m, b, rgb), map), skipped];
}

// ---- knobs on a robot panel (§15) ----

const encLive = (e) => e.axis || e.cw || e.ccw || e.trigger || e.midi;
function editKnob(map, addr, idx, fn) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.enc = m.enc ?? [];
  let e = m.enc.find(x => x.addr === addr && x.idx === idx);
  if (!e) { e = { addr, idx }; m.enc.push(e); }
  fn(e);
  m.enc = m.enc.filter(encLive);          // an entry that binds nothing is refused (§15.7)
  if (!m.enc.length) delete m.enc;
  return m;
}

/**
 * What a knob does on a robot panel: 'axis' (frc), 'trigger' (xinput counts
 * on LT or RT, §15.8), 'buttons' (a press of one button per click), or 'none'.
 */
export function knobUse(map, addr, idx, setup) {
  const e = knobOf(map, addr, idx);
  if (!e) return 'none';
  if (setup === 'ftc' && e.trigger) return 'trigger';
  if (setup !== 'ftc' && e.axis) return 'axis';
  return e.cw || e.ccw ? 'buttons' : 'none';
}

/** Who else holds axis `a` (an encoder or a stick), in words, or ''. */
export function axisTakenBy(map, a, addr, idx) {
  const o = axisOwner(map, a);
  if (!o || (o.kind !== 'stick' && o.addr === addr && o.idx === idx)) return '';
  return ownerName(o);
}
/** Who else is on trigger `tr` (§15.8, §19.4, §18.6), in words, or ''. */
export function triggerTakenBy(map, tr, addr, idx) {
  const other = (list) => (list ?? []).find(x => x.trigger === tr && !(x.addr === addr && (x.idx ?? 0) === idx));
  const e = other(map?.enc), s = other(map?.slider), v = (map?.count?.vars ?? []).find(x => x.trigger === tr);
  return e ? `${tileTitle(map, e.addr)}'s knob` : s ? `${tileTitle(map, s.addr)}'s slider` : v ? `the counter ${v.name}` : '';
}

/** The knob on frc axis `a` (0: off the axes). Refused (map unchanged) when something else holds it. */
export const withKnobAxis = (map, addr, idx, a) =>
  a && axisTakenBy(map, a, addr, idx) ? map : editKnob(map, addr, idx, e => { if (a) { e.axis = a; e.invert = e.invert ?? false; } else delete e.axis; });

/** The knob counting on trigger 'lt' or 'rt' under xinput (null: neither). Refused when another knob has it. */
export const withKnobTrigger = (map, addr, idx, tr) =>
  tr && triggerTakenBy(map, tr, addr, idx) ? map : editKnob(map, addr, idx, e => { if (tr) e.trigger = tr; else delete e.trigger; });

/** The knob pressing `cw` per click clockwise and `ccw` anticlockwise (0: none). */
export const withKnobButtons = (map, addr, idx, cw, ccw) =>
  editKnob(map, addr, idx, e => { if (cw) e.cw = cw; else delete e.cw; if (ccw) e.ccw = ccw; else delete e.ccw; });

/** Invert or scale (§15.4's counts per click), on a knob that has an axis. */
export const withKnobField = (map, addr, idx, field, value) =>
  editKnob(map, addr, idx, e => { if (value == null) delete e[field]; else e[field] = value; });

/** The slider on axis `a` (0: off the axes), or on a trigger (null: neither). Refused (map unchanged) when something else has it. */
export const withFaderAxis = (map, addr, a) => (a && axisTakenBy(map, a, addr, 0) ? map : withSliderAxis(map, addr, a));
export const withFaderTrigger = (map, addr, tr) => (tr && triggerTakenBy(map, tr, addr, 0) ? map : withSliderTrigger(map, addr, tr));

/** A sim rig's start: each slider with no axis takes a free one, the ones games call Slider and Dial first, X and Y last. */
export function simStart(map, tiles) {
  let m = map;
  for (const t of faderTiles(tiles)) {
    if (sliderAt(m, t.addr)?.axis) continue;
    const a = [7, 8, 3, 6, 5, 4, 2, 1].find(x => !axisOwner(m, x));
    if (a) m = withFaderAxis(m, t.addr, a);
  }
  return m;
}

export const SCALE_DEFAULT = 256;
// counts per click, in words: how many clicks take the axis from the middle to the end
export const SCALES = [[64, 'Fine'], [256, 'Normal'], [1024, 'Coarse'], [4096, 'Very coarse']];

// ---- sim rig (§8.11) ----

/** Every key's sim button and whether it is a toggle, by tile, in chain order. */
export function simRows(map, tiles) {
  const lay = simLayout(tiles);
  return inputTiles(tiles).map(t => ({
    addr: t.addr, name: t.geom.name,
    keys: Array.from({ length: t.keys ?? 0 }, (_, key) => {
      const btn = simKeyButton(lay, t.addr, key);
      return { key, btn, toggle: !!btn && isToggle(map, btn), hat: hatDirOf(map, btn) };
    }),
    knobs: Array.from({ length: t.enc ?? 0 }, (_, idx) => {
      const e = knobOf(map, t.addr, idx);
      return { idx, cw: simEncButton(lay, t.addr, idx, false), ccw: simEncButton(lay, t.addr, idx, true),
               axis: e?.axis ?? 0, invert: !!e?.invert, scale: e?.scale ?? SCALE_DEFAULT };
    }),
  }));
}

export { withToggle, withHatDir, HAT_DIRS };

// The names a game gives the sim's eight axes, §8.11's report order.
export const SIM_AXIS_NAMES = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz', 'Slider', 'Dial'];
export const SIM_AXIS_LIST = Array.from({ length: SIM_AXES }, (_, i) => i + 1);

/** The hat's four buttons (up, right, down, left; 0 for none) as the map has them. */
export const hatOf = (map) => map?.sim?.hat ?? [0, 0, 0, 0];

// An mx4 is laid out WASD (tilegeom.js): W up, A left, S down, D right.
const MX4_HAT = { up: 0, right: 3, down: 2, left: 1 };
/** A tile whose four keys make a hat as they sit: the mx4. */
export const isHatTile = (t) => t.type === 'mx4' && (t.keys ?? 0) === 4;

/** The map with tile `addr`'s four keys as the hat, each where it sits; whatever held the hat before leaves it. */
export function withTileHat(map, tiles, addr) {
  const lay = simLayout(tiles);
  let m = structuredClone(map ?? { v: 1, bind: [] });
  for (const b of hatOf(m)) if (b) m = withHatDir(m, b, null);
  for (const d of HAT_DIRS) {
    const b = simKeyButton(lay, addr, MX4_HAT[d]);
    if (b) m = withHatDir(m, b, d);
  }
  return m;
}

/** The hat direction(s) the pressed keys drive now: a set of 'up'... */
export function hatPressed(map, tiles) {
  const lay = simLayout(tiles), hat = hatOf(map), out = new Set();
  for (const t of tiles ?? []) for (const k of t.pressed ?? []) {
    const i = hat.indexOf(simKeyButton(lay, t.addr, k));
    if (i >= 0 && hat[i]) out.add(HAT_DIRS[i]);
  }
  return out;
}

// ---- joystick (§17) ----

/** Every stick on the board as {addr, idx}, in chain order. */
export const sticksOf = (tiles) => [...(tiles ?? [])].sort((a, b) => a.addr - b.addr)
  .flatMap(t => Array.from({ length: stickCount(t) }, (_, idx) => ({ addr: t.addr, idx })));

/**
 * A joystick's start: each stick with no axes gets the two lowest free ones
 * of 1-4, the axes both frc and sim report (§17.4), so it moves something in
 * a game or at the Driver Station straight away. A stick that has axes keeps
 * them. When fewer than two are free the stick takes the lowest pair, as
 * `bind stick` would, and whatever held them loses them.
 */
export function stickStart(map, tiles) {
  let m = map;
  for (const { addr, idx } of sticksOf(tiles)) {
    if (stickAt(m, addr, idx)?.x) continue;
    const free = [1, 2, 3, 4].filter(a => !axisOwner(m, a));
    const [x, y] = free.length >= 2 ? free : [1, 2];
    m = withStickAxes(m, addr, idx, x, y).map;
  }
  return m;
}

// ---- the board itself (Your board screen) ----

/** Display tiles that can be fitted upside down (§9.5's disp.rotate): disp1, disp2, disp3, disp4 (its touch zones turn too) and the seven-segment tiles. */
export const rotatable = (t) => ['disp1', 'disp2', 'disp3', 'disp4', 'seg2', 'seg4'].includes(t.type);
export const isUpsideDown = (map, addr) => map?.disp?.[addr]?.rotate === 180;

/** The map with tile `addr`'s screen upside down or not, keeping the rest of its `disp` entry. */
export function withUpsideDown(map, addr, on) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.disp = { ...(m.disp ?? {}) };
  const { rotate, ...rest } = m.disp[addr] ?? {};
  if (on) m.disp[addr] = { ...rest, rotate: 180 };
  else if (Object.keys(rest).length) m.disp[addr] = rest;
  else delete m.disp[addr];
  if (!Object.keys(m.disp).length) delete m.disp;
  return m;
}

/** Tile `t`'s debounce in ms: the map's override, else the module's default (§4.5). */
export const debounceOf = (map, t) => map?.debounce?.[t.addr] ?? defaultDebounce(t.type);

/** The map with tile `t` debounced `ms`; the default is no override at all, as map.c keeps it. */
export function withDebounce(map, t, ms) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.debounce = { ...(m.debounce ?? {}) };
  if (ms === defaultDebounce(t.type)) delete m.debounce[t.addr]; else m.debounce[t.addr] = ms;
  return m;
}

export { hasDebounce, defaultDebounce };

// ---- an LED bar's colours (§14.12) ----

/** LED `i` of a bar of `n`: the map's own colour for it ('#RRGGBB'), else its zone colour; `own` says which. */
export function barColourOf(map, addr, i, n) {
  const own = ownLight(map, addr, i)?.rgb;
  return own ? { css: `#${own}`, own: true } : { css: ledbarZone(i, n), own: false };
}

/** The map with LEDs `leds` of bar `addr` coloured `rgb`, or (rgb null) back to their zone colours. */
export const withBarColour = (map, addr, leds, rgb) =>
  leds.reduce((m, i) => withOwnLight(m, addr, i, rgb ?? '', rgb ? 'solid' : undefined), map);

// ---- MIDI controller (§8.10) ----

/** What key (addr, key) sends under midi, canonical ('note:36', 'cc:64@2'), or ''. */
export const keyMidiOf = (map, addr, key) => midiOf(map, btnOfKey(map, addr, key));

/** The map with the key sending `action` under midi ('' for nothing), on a button of its own as a media key is. */
export function withKeyMidi(map, addr, key, action) {
  const [m, b] = ensureOwnButton(map, addr, key);
  if (!b) throw new Error('every button number is in use');
  return withMidi(m, b, action);
}

/** What turning the knob sends: its relative CC (§8.10), or ''. */
export const knobMidiOf = (map, addr, idx) => knobOf(map, addr, idx)?.midi ?? '';
/** The knob sending relative CC `action` ('' for none). */
export const withKnobMidi = (map, addr, idx, action) => withKnobField(map, addr, idx, 'midi', action || null);

/** Under midi, what the knob's two direction buttons send, [clockwise, anticlockwise]: '' where none. */
export function knobNotesOf(map, addr, idx) {
  const e = knobOf(map, addr, idx);
  return [e?.cw ? midiOf(map, e.cw) : '', e?.ccw ? midiOf(map, e.ccw) : ''];
}

/**
 * The knob pressing its two direction buttons, a press per click, each
 * sending its own MIDI action (§8.10), instead of relative CC: the CC goes.
 * The buttons are the knob's own, or spare ones. '' for both, with no CC,
 * leaves the knob sending nothing.
 */
export function withKnobNotes(map, addr, idx, cw, ccw) {
  let m = structuredClone(withKnobMidi(map, addr, idx, ''));
  let e = (m.enc ?? []).find(x => x.addr === addr && x.idx === idx);
  if (!e && !cw && !ccw) return m;
  m.enc = m.enc ?? [];
  if (!e) { e = { addr, idx }; m.enc.push(e); }
  const spare = freeBtns(m, 2);
  e.cw = e.cw ?? spare.shift();
  e.ccw = e.ccw ?? spare.shift();
  if (!e.cw || !e.ccw) throw new Error('every button number is in use');
  return withMidi(withMidi(m, e.cw, cw), e.ccw, ccw);
}

// A drum pad's first note: 36 (C2 with middle C as C4), the General MIDI kick, where most pad controllers start.
export const MIDI_FIRST_NOTE = 36;
// Knobs start on CC 21 up: 20-31 are undefined in the MIDI spec, so no program reads them as something else.
export const MIDI_FIRST_KNOB_CC = 21;

/**
 * Every key a note in chain order from `first`, on channel `ch`, the knobs
 * left alone. A note past 127 is not given, and once the 32 buttons are used
 * up the keys after them send nothing. Replaces what the keys sent.
 */
export function withNotesInOrder(map, tiles, first = MIDI_FIRST_NOTE, ch = 1) {
  let m = map;
  keysOf(tiles).forEach(({ addr, key }, i) => {
    if (first + i > 127) return;
    const [m2, b] = ensureOwnButton(m, addr, key);
    if (b) m = withMidi(m2, b, formatMidi({ kind: 'note', num: first + i, ch }));
  });
  return m;
}

/** The first controller from 21 up that no knob or slider sends on channel 1, or 0 when there is none. */
export function freeCc(map) {
  let cc = MIDI_FIRST_KNOB_CC;
  while ([...(map?.enc ?? []), ...(map?.slider ?? [])].some(e => e.midi === `cc:${cc}`)) cc++;
  return cc <= 127 ? cc : 0;
}

/** A MIDI controller's start: when no key sends anything, notes from 36 up; each knob and slider with no CC one from 21 up. */
export function midiStart(map, tiles) {
  let m = structuredClone(map ?? { v: 1, bind: [] });
  if (!keysOf(tiles).some(({ addr, key }) => keyMidiOf(m, addr, key))) m = withNotesInOrder(m, tiles);
  for (const t of inputTiles(tiles)) for (let i = 0; i < (t.enc ?? 0); i++)
    if (!knobMidiOf(m, t.addr, i) && freeCc(m)) m = withKnobMidi(m, t.addr, i, `cc:${freeCc(m)}`);
  for (const t of faderTiles(tiles)) if (!sliderMidiOf(m, t.addr) && freeCc(m)) m = withSliderMidi(m, t.addr, `cc:${freeCc(m)}`);
  return m;
}

export { parseMidi, formatMidi };
