// Fake main module for UI development. Implements enough of PROTOCOL.md §9
// to drive every screen: three tiles, a map with one group, random key
// presses, and bind mode that "presses" a key after a second.
// TILESM_CMD_QUEUE, and the slot period the host simulator measures on a
// four-tile chain (firmware/host/test/test_sim_integration.c).
import { crc16Running } from '../util.js';
import { defaultDebounce } from '../tilegeom.js';
import { namesCheck } from '../names.js';
import { hidCheck } from '../desk.js';
import { midiCheck, encMidiCheck } from '../midi.js';
import { simCheck, SIM_AXES } from '../sim.js';
import { heartbeatCheck } from '../heartbeat.js';
import { soundCheck } from '../sound.js';
import { withoutTile, withTilesSwapped } from '../forget.js';
import { sliderCheck, SLIDER_CAL_MIN_TRAVEL } from '../slider.js';
import { dmxCheck } from '../dmx.js';
import { countCheck, initialValues, pressKey, applyCountRumble } from '../count.js';
import { decodeXinputOut, rumblePacket, playerPacket, sdkByte, validateBinds,
         bindsOf, textsOf, isLedEntry, isTextEntry, applyLedActions, liveTileKey, mapFits } from '../rumble.js';
import { stickAt, stickOutput, withStickAxes, withStickSide, withoutStickOutputs,
         STICK_CAL_MIN_TRAVEL, STICK_DEADZONE_MAX } from '../stick.js';

// How often the fake stick moves, and how far a push goes from rest. 28000
// raw is most of a real RKJXV's travel either way of a 32768 centre, and well
// past STICK_CAL_MIN_TRAVEL, so a calibration run here can pass.
const STICK_STEP_MS = 50;
const STICK_REACH = 28000;

/**
 * map_validate()'s `stick` and `dup_axis` rules (firmware/core/map.c), so a
 * map this page builds is refused here when the board would refuse it.
 * Returns the error name or null.
 */
function stickMapError(m) {
  const sticks = m.stick ?? [];
  if (!Array.isArray(sticks) || sticks.length > 8) return 'stick';             // MAP_STICK_MAX
  const uint = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const enc = (m.enc ?? []).filter(e => e.axis);
  for (let i = 0; i < enc.length; i++)
    if (enc.slice(0, i).some(o => o.axis === enc[i].axis)) return 'dup_axis';
  for (let i = 0; i < sticks.length; i++) {
    const s = sticks[i];
    if (typeof s !== 'object' || s === null || Array.isArray(s)) return 'stick';
    const idx = s.idx ?? 0, x = s.x ?? 0, y = s.y ?? 0;
    if (!uint(s.addr, 31) || s.addr < 1 || !uint(idx, 1) || !uint(x, SIM_AXES) || !uint(y, SIM_AXES)) return 'stick';
    if (!x !== !y || (x && x === y)) return 'stick';
    if (s.xinput !== undefined && s.xinput !== 'left' && s.xinput !== 'right') return 'stick';
    for (const f of ['invertX', 'invertY']) if (s[f] !== undefined && typeof s[f] !== 'boolean') return 'stick';
    if (s.deadzone !== undefined && !uint(s.deadzone, STICK_DEADZONE_MAX)) return 'stick';
    if (s.cal !== undefined) {
      if (!Array.isArray(s.cal) || s.cal.length !== 6 || !s.cal.every(v => uint(v, 65535))) return 'stick';
      for (let a = 0; a < 2; a++) if (!(s.cal[3 * a] < s.cal[3 * a + 1] && s.cal[3 * a + 1] < s.cal[3 * a + 2])) return 'stick';
    }
    for (const o of sticks.slice(0, i)) {
      if (o.addr === s.addr && (o.idx ?? 0) === idx) return 'stick';
      if (s.xinput && o.xinput === s.xinput) return 'stick';
      if (x && [o.x, o.y].some(v => v === x || v === y)) return 'dup_axis';
    }
    if (x && enc.some(e => e.axis === x || e.axis === y)) return 'dup_axis';
  }
  return null;
}

// map.c's emit order for one stick entry: absent x/y, xinput and deadzone are
// left out, the inverts are always there.
const canonicalStick = (s) => ({
  addr: s.addr, idx: s.idx ?? 0,
  ...(s.x ? { x: s.x, y: s.y } : {}),
  ...(s.xinput ? { xinput: s.xinput } : {}),
  invertX: !!s.invertX, invertY: !!s.invertY,
  ...(s.deadzone !== undefined ? { deadzone: s.deadzone } : {}),
  ...(s.cal ? { cal: [...s.cal] } : {}),
});

const AUX_QUEUE_DEPTH = 8;
// RUMBLE_ACT_MIN_US from firmware/core/lineproto.h, in the milliseconds a
// browser counts in. One SHOW per 50 ms, which is also the SDK's own drain
// interval: both ends of the wire agree that newest wins and the floor is the
// same (§8.8).
const RUMBLE_ACT_MIN_MS = 50;
// §14.9's flash is busy for tens of ms after an erase and ~0.7 ms after a page
// program, and it NAKs rather than blocking -- the tile keeps answering POLL
// throughout, which is why the store is a separate part at all.
const FLASH_ERASE_MS = 30;
const FLASH_PROGRAM_MS = 0.7;
// FMT 0x02 is two bytes a pixel; FMT 0x01 is §14.8's 1 bpp encoding.
const SLOT_FMT = { '1bpp': 1, rgb565: 2 };
const SLOT_READ_MAX = 4;    // READ returns 1..4 bytes: what fits inside T_RESP_MAX (§14.9, rev 0.66)
const AUX_SLOT_MS = 6;

export class MockTransport {
  static supported() { return true; }
  // The one thing a screen may legitimately ask about the transport: the
  // rumble injector below exists here and nowhere else, so Configure offers
  // its control only against the fake board.
  isMock = true;
  /** `touch` adds a disp4, which the demo board leaves out until there is one to buy. */
  constructor({ touch = false } = {}) {
    this.lineCb = () => {};
    this.usb = 'frc';
    this.pixel = true;                     // §8.6 status pixel
    this.tiles = [
      { addr: 1, type: 'mx9',  uid: 'A3F2C1', uidFull: '1E2F3A4B5C6D7E8FA3F2C1'.slice(0,20), fw: '1.0.1', proto: 1, keys: 9, leds: 9, caps: 7, state: 'online', crcErr: 0, missed: 0, lastSeen: 3, pressed: [], debounce: 5 },
      { addr: 2, type: 'arc4', uid: '77B01E', uidFull: '00112233445566777B01E0'.slice(0,20), fw: '1.0.1', proto: 1, keys: 4, leds: 0, caps: 3, state: 'online', crcErr: 2, missed: 1, lastSeen: 1, pressed: [], debounce: 20 },
      { addr: 3, type: 'mx9',  uid: '0C9D42', uidFull: 'AABBCCDDEEFF00110C9D42'.slice(0,20), fw: '1.0.0', proto: 1, keys: 9, leds: 0, caps: 3, state: 'lost',   crcErr: 14, missed: 88, lastSeen: 4021, pressed: [], debounce: 5 },
      // CAP_BOOTLOADER | CAP_DEBOUNCE | CAP_ENCODER = 11 (PROTOCOL.md §5, §15)
      { addr: 4, type: 'enc2', uid: '7C11B0', uidFull: 'BEEF00112233445566AA'.slice(0,20), fw: '1.0.0', proto: 1, keys: 2, leds: 0, enc: 2, encPos: [0, 0], caps: 11, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      // CAP_BOOTLOADER | CAP_DEBOUNCE | CAP_DISPLAY | CAP_DISP_COLOR = 83: the
      // colour key of §14.7, whose panel geometry comes from the descriptor.
      // A mono panel as well as the colour one: the two take different paths
      // through the display UI, since a tile without CAP_DISP_COLOR refuses
      // every colour bit (§14.7) and must not be offered them.
      { addr: 6, type: 'disp1', uid: 'D19A02', uidFull: 'D19A0200112233445566'.slice(0,20), fw: '0.1.0', proto: 1, keys: 0, leds: 0, caps: 19, cols: 21, rows: 4, state: 'online', crcErr: 0, missed: 0, lastSeen: 3, pressed: [], debounce: 20 },
      // `slots` is the §14.9 advertisement: a picture store is a part on the
      // tile, not a capability bit, so its absence is the answer to "can this
      // tile keep a picture?" exactly as pxW/pxH answer "can it take one?".
      { addr: 5, type: 'screenkey1', uid: '5C7E01', uidFull: 'C0FFEE00112233445566'.slice(0,20), fw: '0.1.0', proto: 1, keys: 1, leds: 0, caps: 83, cols: 10, rows: 8, pxW: 128, pxH: 128, slots: 32, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 8 },
      // RGB builds of mx4 and mx1 are the same TYPE with CAP_LEDS and an LED
      // per key (board_mx4.h, board_mx1.h): caps 7 = BOOTLOADER | DEBOUNCE | LEDS.
      { addr: 7, type: 'mx4', uid: '4A11C7', uidFull: '4A11C700112233445566'.slice(0,20), fw: '0.1.0', proto: 1, keys: 4, leds: 4, caps: 7, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      { addr: 8, type: 'mx1', uid: '1B0D58', uidFull: '1B0D5800112233445566'.slice(0,20), fw: '0.1.0', proto: 1, keys: 1, leds: 1, caps: 7, state: 'online', crcErr: 0, missed: 0, lastSeen: 3, pressed: [], debounce: 5 },
      // The 1.8" colour display (board_disp2.h): no keys, 160 x 128 landscape,
      // 13 x 8 cells of the 12x16 font, a picture store like screenkey1's.
      { addr: 9, type: 'disp2', uid: 'D2C0A9', uidFull: 'D2C0A900112233445566'.slice(0,20), fw: '0.1.0', proto: 1, keys: 0, leds: 0, caps: 83, cols: 13, rows: 8, pxW: 160, pxH: 128, slots: 32, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      // One thumbstick (§17): CAP_BOOTLOADER | CAP_DEBOUNCE | CAP_ANALOG = 131,
      // what the first real stick1 reported. It rests off centre, as that one
      // did, so an uncalibrated stick visibly reads a small deflection.
      { addr: 10, type: 'stick1', uid: '5735FF', uidFull: '313756393832D65735FF'.slice(0,20), fw: '0.2.0', proto: 1, keys: 1, leds: 0, caps: 131, axes: 2, axisRaw: [31374, 31625], stick: [[0, 0]], state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      // A piezo sounder (§16): CAP_BOOTLOADER | CAP_DEBOUNCE | CAP_BUZZER = 35,
      // no keys, and `sound` is the advertisement.
      { addr: 11, type: 'buzz1', uid: 'B2201F', uidFull: 'B2201F00112233445566'.slice(0,20), fw: '0.4.1', proto: 1, keys: 0, leds: 0, enc: 0, caps: 35, sound: true, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 20 },
      // Four seven-segment digits (§14.11), a sixteen-LED bar (§14.12) and two digits:
      // one-row display tiles with no keys, CAP_DISPLAY with `seg` or `ledbar`
      // as the master reports them. The bar's LEDs are a strip too (CAP_LEDS).
      { addr: 12, type: 'seg4', uid: '5E6400', uidFull: '5E640000112233445566'.slice(0,20), fw: '0.4.1', proto: 1, keys: 0, leds: 0, enc: 0, caps: 19, cols: 4, rows: 1, seg: true, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      { addr: 13, type: 'bar16', uid: 'BA1600', uidFull: 'BA160000112233445566'.slice(0,20), fw: '0.4.1', proto: 1, keys: 0, leds: 16, enc: 0, caps: 23, cols: 16, rows: 1, ledbar: true, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      // A tile that left the bus and stays in the address cache (§8.2), as an
      // unplugged one does 3 s after it is lost: what `forget` is for.
      { addr: 15, type: 'mx6', uid: '6A0C15', uidFull: '6A0C1500112233445566'.slice(0,20), fw: '1.0.1', proto: 1, keys: 0, leds: 0, caps: 3, state: 'cached', crcErr: 0, missed: 0, lastSeen: null, pressed: [], debounce: 5 },
      // the two-digit twin of the seg4 above (§14.11), so both widths show
      { addr: 14, type: 'seg2', uid: '5E6200', uidFull: '5E620000112233445566'.slice(0,20), fw: '0.4.1', proto: 1, keys: 0, leds: 0, enc: 0, caps: 19, cols: 2, rows: 1, seg: true, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 5 },
      // A DMX tile (§20): CAP_BOOTLOADER and, in the second byte, CAP2_DMX. Its scenes are dmxShow below.
      { addr: 16, type: 'dmx1', uid: 'D3A101', uidFull: 'D3A10100112233445566'.slice(0,20), fw: '0.5.3', proto: 1, keys: 0, leds: 0, enc: 0, caps: 3, dmx: true, scene: null, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [] },
      // One fader (§19)
      { addr: 17, type: 'slider1', uid: '51DE01', uidFull: '51DE0100112233445566'.slice(0,20), fw: '0.5.3', proto: 1, keys: 0, leds: 0, enc: 0, caps: 131, axes: 1, axisRaw: [32768], state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [] },
    ];
    if (touch) this.tiles.push({ addr: 18, type: 'disp4', uid: 'D40001', uidFull: '00000000D40001D40001', fw: '0.6.0', proto: 1, keys: 16, leds: 0, enc: 0, caps: 80, cols: 20, rows: 8, pxW: 240, pxH: 240, slots: 128, draw: true, state: 'online', crcErr: 0, missed: 0, lastSeen: 2, pressed: [], debounce: 0 });
    // The show on the DMX tile, by scene number; the gap is one deleted in the lighting app.
    this.dmxFog = true;                  // the show's hold 0 is fog
    this.dmxShow = [['Bright white', 1], ['Lights off', 1], ['Red', 1], ['', 1], ['Blue', 1], ['Colour fade', 3, true], ['Head circles', 1]]
      .map(([name, cues, loop]) => ({ name, cues, loop: !!loop }));
    this.map = { v: 1, name: 'mock layout', bind: [
      { btn: 1, addr: 1, key: 0 }, { btn: 1, addr: 1, key: 1 }, { btn: 1, addr: 1, key: 3 }, { btn: 1, addr: 1, key: 4 },   // 2x2 group
      { btn: 2, addr: 1, key: 2 }, { btn: 7, addr: 2, key: 0 }, { btn: 8, addr: 2, key: 1 },
    ], enc: [
      { axis: 1, addr: 4, idx: 0, invert: false, cw: 9, ccw: 10 },
    ],
    // No rumble bindings to start with (§8.8): a code with no entry does
    // nothing, and the panel is the place those get bound by doing.
    rumble: [], debounce: {}, led: { brightness: 64, press: 'FFFFFF', btn: { 1: { rgb: 'FF8800' }, 7: { rgb: '0040FF', fx: 'blink' } }, tile: {} } };
    this.saved = JSON.stringify(this.map);
    this.bindPending = null;
    this.test = 'off';
    this.xfer = null;   // {addr, total, done, crc}
    // The auxiliary command queue, modelled because its absence is what let a
    // client ship that could not send a picture: every `disp` costs a slot in
    // a queue TILESM_CMD_QUEUE deep that drains one command per poll cycle
    // (§3.2), so a caller that sends more than a handful of lines in a row is
    // told `busy` and has to wait. A mock that always says ok teaches the
    // opposite lesson.
    this.auxQueue = 0;
    setInterval(() => { if (this.auxQueue) this.auxQueue--; }, AUX_SLOT_MS);
    // Picture stores, §14.9. `${addr}:${slot}` -> a committed picture, and
    // `writing` is the at-most-one transfer in flight. The two are separate
    // because the commit is the whole point: BEGIN erases the slot, DATA fills
    // a buffer nobody can see, and only END puts the header on the front of
    // it. Anything that stops in between leaves the slot EMPTY.
    this.slots = new Map();
    this.writing = null;      // {addr, slot, fmt, attr, bytes:[], crc, limit}
    // The flash's own backpressure, which is not the aux queue's: ~0.7 ms
    // after a page program and tens of ms after the erase BEGIN starts (§14.9).
    // Modelled because a client that only ever met a full command queue has
    // not met the answer BEGIN gives while the erase runs.
    this.flashBusyUntil = 0;
    // The pending rumble code and the rate limit on acting (§8.8). One code,
    // overwritten by each new packet, because a flood must collapse to the
    // newest — the same buffer lineproto.c keeps, for the same reason.
    this.rumbleCode = 0;
    this.rumbleNextAt = 0;
    this.rumbleTimer = null;
    // The live LED layer of §13.5, by button: what `led <btn>` and a rumble
    // code's LED actions write and `led reset` clears. There is no command
    // that reads it back, so only tests look at it -- but a rumble LED action
    // is only checkable against a layer it can land in.
    this.ledLive = new Map();      // btn, or `tile:<addr>:<led>` -> {rgb, fx}
    // The stick (§17): where it rests, a push in progress, and the module's
    // own `stick cal` state, which widens from every reading as lineproto.c's
    // does — not from the 250 ms `tiles` poll a page sees.
    this.stickRest = [31374, 31625];
    this.stickPush = null;         // {angle, until}
    this.stickCal = null;          // {addr, idx, v:[lo,mid,hi, lo,mid,hi]}
    this.stickT = 0;
    this._countInit();
    setInterval(() => this._tick(), 400);
    setInterval(() => this._stickStep(), STICK_STEP_MS);
  }

  /**
   * Move the fake stick and recompute what the module would report: the raw
   * readings, then §17.3's output through the map's entry. Idle it sits at
   * rest with a little noise; now and then it is pushed somewhere; while a
   * calibration runs it is swept round the whole edge, which is what the page
   * asks a person to do.
   */
  _stickStep() {
    this._sliderStep();
    const t = this.tiles.find(x => x.axes === 2);
    if (!t || t.state !== 'online') return;
    const now = performance.now();
    this.stickT += STICK_STEP_MS;
    let angle = null;
    if (this.stickCal) angle = this.stickT / 400;
    else if (this.stickPush && now < this.stickPush.until) angle = this.stickPush.angle;
    else if (Math.random() < 0.01) this.stickPush = { angle: Math.random() * 2 * Math.PI, until: now + 600 };
    const clamp = (v) => Math.max(0, Math.min(65535, Math.round(v)));
    const noise = () => (Math.random() - 0.5) * 300;
    t.axisRaw = angle === null
      ? [clamp(this.stickRest[0] + noise()), clamp(this.stickRest[1] + noise())]
      : [clamp(this.stickRest[0] + STICK_REACH * Math.cos(angle)), clamp(this.stickRest[1] + STICK_REACH * Math.sin(angle))];
    const c = this.stickCal;
    if (c && c.addr === t.addr) for (let a = 0; a < 2; a++) {
      c.v[3 * a] = Math.min(c.v[3 * a], t.axisRaw[a]);
      c.v[3 * a + 2] = Math.max(c.v[3 * a + 2], t.axisRaw[a]);
    }
    // §17.3: centred in bind mode and while this stick is being calibrated.
    const held = this.bindPending || (c && c.addr === t.addr);
    t.stick = [held ? [0, 0] : stickOutput(t.axisRaw, stickAt(this.map, t.addr, 0), this.usb)];
  }

  // The fake fader creeps up and down between stops a little short of the
  // ends, as a real track's are; a calibration sweeps it quickly.
  _sliderStep() {
    const t = this.tiles.find(x => x.axes === 1);
    if (!t || t.state !== 'online') return;
    this.sliderT = (this.sliderT ?? 0) + STICK_STEP_MS * (this.sliderCal ? 8 : 1);
    t.axisRaw = [Math.round(32768 + 31500 * Math.sin(this.sliderT / 3000))];
    const c = this.sliderCal;
    if (c) { c.lo = Math.min(c.lo, t.axisRaw[0]); c.hi = Math.max(c.hi, t.axisRaw[0]); }
  }

  // `slider cal …` (§19.5), as lineproto.c's cmd_slider answers it.
  _sliderCal(a, ok, err) {
    if (a[0] !== 'cal' || a.length < 2) return err('args');
    if (a[1] === 'cancel' && a.length === 2) { this.sliderCal = this.stickCal = null; return ok(); }
    if (a[1] === 'done' && a.length === 2) {
      const c = this.sliderCal;
      if (!c) return err('args');
      this.sliderCal = null;
      if (this.tiles.find(x => x.addr === c.addr)?.state !== 'online') return err('lost');
      if (c.hi - c.lo < SLIDER_CAL_MIN_TRAVEL) return err('range');
      this.map.slider = this.map.slider ?? [];
      let s = this.map.slider.find(x => x.addr === c.addr && x.idx === c.idx);
      if (!s) { s = { addr: c.addr, idx: c.idx, invert: false }; this.map.slider.push(s); }
      s.cal = [c.lo, c.hi];
      return ok({ addr: c.addr, idx: c.idx, cal: s.cal });
    }
    const t = this.tiles.find(x => x.addr === +a[1]), idx = a.length > 2 ? +a[2] : 0;
    if (a.length > 3 || !t || !(idx >= 0 && idx < (t.axes ?? 0))) return err('args');
    if (t.state !== 'online') return err('lost');
    this.stickCal = null;
    this.sliderCal = { addr: t.addr, idx, lo: t.axisRaw[idx], hi: t.axisRaw[idx] };
    return ok({ cal: 'started' });
  }

  // `stick cal …` (§17.6), as lineproto.c's cmd_stick answers it.
  _stickCal(a, ok, err) {
    if (a[0] !== 'cal' || a.length < 2) return err('args');
    if (a[1] === 'cancel' && a.length === 2) { this.stickCal = null; return ok(); }
    if (a[1] === 'done' && a.length === 2) {
      const c = this.stickCal;
      if (!c) return err('args');
      this.stickCal = null;
      const t = this.tiles.find(x => x.addr === c.addr);
      if (!t || t.state !== 'online') return err('lost');
      for (let ax = 0; ax < 2; ax++) {
        const [lo, mid, hi] = c.v.slice(3 * ax, 3 * ax + 3);
        if (mid - lo < STICK_CAL_MIN_TRAVEL || hi - mid < STICK_CAL_MIN_TRAVEL) return err('range', { axis: ax ? 'y' : 'x' });
      }
      this.map.stick = this.map.stick ?? [];
      let s = stickAt(this.map, c.addr, c.idx);
      if (!s) { s = { addr: c.addr, idx: c.idx, invertX: false, invertY: false }; this.map.stick.push(s); }
      s.cal = [...c.v];
      return ok({ addr: c.addr, idx: c.idx, cal: s.cal });
    }
    const addr = +a[1], idx = a.length > 2 ? +a[2] : 0;
    if (a.length > 3 || !(addr >= 1 && addr <= 31) || !(idx === 0 || idx === 1)) return err('args');
    const t = this.tiles.find(x => x.addr === addr);
    if (!t || 2 * idx + 1 >= (t.axes ?? 0)) return err('args');               // no such stick
    if (t.state !== 'online') return err('lost');
    // The page tells the person to let go first; the fake person does.
    this.stickPush = null;
    t.axisRaw = [...this.stickRest];
    const r = t.axisRaw.slice(2 * idx, 2 * idx + 2);
    this.sliderCal = null;
    this.stickCal = { addr, idx, v: [r[0], r[0], r[0], r[1], r[1], r[1]] };
    return ok({ cal: 'started' });
  }
  onLine(cb) { this.lineCb = cb; }
  async open() {}
  async close() {}
  _emit(obj) { setTimeout(() => this.lineCb(JSON.stringify(obj)), 5); }

  /**
   * Feed the XInput OUT endpoint, the way a Driver Station does (§8.5, §8.8).
   *
   * `left` and `right` are the SDK's doubles, 0..1, converted here with the
   * SDK's own arithmetic rather than with a byte handed in ready-made: the
   * question this fake exists to answer is whether `rumble(c / 15.0, 0, ms)`
   * comes back out as code c, and a mock given the byte cannot answer it.
   * `rumbleBytes` is the raw form, for showing what an arbitrary motor value
   * decodes to.
   *
   * **Where this is less real than the board, stated rather than hidden.** On
   * hardware the OUT endpoint exists only in the `xinput` personality, and
   * `desc_xinput.c` is single-interface today — so a real board that can
   * receive a rumble has no config channel to report it on until Phase 0.5
   * lands the CDC composite §8.3 reserves for it. This mock reports in every
   * personality, because the alternative is a bind-by-doing flow that cannot
   * be exercised at all. Everything else here is the board's own behaviour:
   * the decode, the 50 ms floor, newest-wins, and the silence on a binding
   * that cannot be honoured.
   */
  rumble(left, right = 0) { this.xinputOut(rumblePacket(sdkByte(left), sdkByte(right))); }
  rumbleBytes(left, right = 0) { this.xinputOut(rumblePacket(left, right)); }
  playerLed(n) { this.xinputOut(playerPacket(n)); }

  xinputOut(bytes) {
    const p = decodeXinputOut(bytes);
    if (p.kind === 'motor') {
      // Every decoded packet is reported, bound or not: that is what lets a
      // config app bind by doing, as §9.6's bind mode does for keys.
      this._emit({ ev: 'rumble', left: p.left, right: p.right, code: p.code });
      // Code 0 is never an action, and does not cancel a code already
      // pending either — that code was a deliberate request and a stop says
      // nothing about it (§8.8).
      if (p.code) {
        // A code's LED actions land at once, outside the SHOW window
        // (§8.8 rev 0.33), as lineproto.c's rumble_leds() does.
        applyLedActions(this.map, p.code, this.ledLive);
        // and its count entries (§18.5), reset first, clearing undo
        const cv = applyCountRumble(this.map, this.countVals, p.code);
        if (cv) { this.countUndo = []; this._countWrite(cv); }
        this.rumbleCode = p.code;
        this._rumbleService();
      }
    } else if (p.kind === 'player' && p.n) {
      this._emit({ ev: 'player', n: p.n });
    }
    // Anything else is swallowed, as §8.5 already says.
  }

  /**
   * Act on the newest code, at most one SHOW per 50 ms — `rumble_service()`.
   *
   * Nothing here is ever reported as an error. A code with no entry, an entry
   * whose tile is absent or has no picture store, a slot the tile does not
   * have, a slot that was never filled: all do nothing, silently, because a
   * match is not the place to report a configuration error (§8.8). A mock
   * that answered back would teach a client to expect an answer that a board
   * in `xinput` has no channel to give.
   */
  _rumbleService() {
    if (!this.rumbleCode) return;
    const now = performance.now();
    if (now < this.rumbleNextAt) return this._rumbleLater(this.rumbleNextAt - now);
    const b = bindsOf(this.map).find(x => x.code === this.rumbleCode);
    const t = b && this.tiles.find(x => x.addr === b.addr);
    if (b && t && t.state === 'online' && t.slots && b.slot < t.slots) {
      // A SHOW costs an auxiliary slot like every other display op, so a full
      // queue leaves the code pending rather than dropping it.
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return this._rumbleLater(AUX_SLOT_MS);
      this.auxQueue++;
      // §14.9 already makes the tile refuse SHOW on an empty slot, and the
      // refusal has no carrier: the glass keeps whatever was on it.
      if (this.slots.has(`${b.addr}:${b.slot}`)) t.showing = b.slot;
    }
    // Messages (rev 0.36): CLEAR, the rows the panel has, SHOW. The firmware
    // feeds those steps through the queue as it drains; the mock, which does
    // not model the steps, just puts the result on the glass.
    for (const e of textsOf(this.map, { code: this.rumbleCode })) {
      const tt = this.tiles.find(x => x.addr === e.addr);
      if (!tt || tt.state !== 'online' || !tt.rows) continue;
      delete tt.showing;
      tt.text = Array.from({ length: tt.rows }, (_, r) => (e.rows[r] ?? '').slice(0, tt.cols));
    }
    this.rumbleCode = 0;
    this.rumbleNextAt = now + RUMBLE_ACT_MIN_MS;
  }

  // ---- counters, §18 --------------------------------------------------------
  // count.c's state: values and the undo stack. Reset by every `map set`.
  _countInit() {
    this.countVals = initialValues(this.map.count);
    this.countUndo = [];
  }

  // New values, with a `count` event for each one that changed (§18.7).
  _countWrite(vals) {
    for (const [name, v] of Object.entries(vals))
      if (this.countVals[name] !== v) this._emit({ ev: 'count', name, v });
    this.countVals = vals;
  }

  /** A press edge on (addr, key), as the bus would deliver it: what count.c does with it. */
  pressCount(addr, key) {
    if (this.bindPending) return;                                   // §18.3: not in bind mode
    const t = this.tiles.find(x => x.addr === addr);
    if (!t || t.state !== 'online') return;
    const r = pressKey(this.map.count, this.countVals, this.countUndo, addr, key);
    if (!r) return;
    this.countUndo = r.undo;
    this._countWrite(r.values);
  }

  _rumbleLater(ms) {
    if (this.rumbleTimer) return;
    this.rumbleTimer = setTimeout(() => { this.rumbleTimer = null; this._rumbleService(); }, Math.max(1, ms));
  }

  _tick() {
    const t = this.tiles[Math.random() < 0.5 ? 0 : 1];
    const before = t.pressed;
    t.pressed = Math.random() < 0.5 ? [Math.floor(Math.random() * t.keys)] : [];
    for (const k of t.pressed) if (!before.includes(k)) this.pressCount(t.addr, k);
    for (const x of this.tiles) if (x.state === 'online') x.lastSeen = Math.floor(Math.random() * 5);
    const e = this.tiles.find(x => x.enc);
    if (e && Math.random() < 0.5) {
      const i = Math.floor(Math.random() * e.enc);
      // §15.4: a click moves the position by the entry's scale, 256 if unset
      const scale = this.map.enc?.find(x => x.addr === e.addr && x.idx === i)?.scale ?? 256;
      e.encPos[i] = Math.max(-32768, Math.min(32767, e.encPos[i] + (Math.random() < 0.5 ? -scale : scale)));
    }
  }

  /**
   * `disp <addr> slot <n> …` — the picture store of §14.9.
   *
   * Strict on purpose. Every rule below is one the firmware enforces and one a
   * client can get wrong quietly:
   *
   *   - **ascending offsets.** `OFF` must equal the number of bytes already
   *     accepted. A repeat of the LAST chunk is acknowledged and discarded,
   *     because `busy` flow control means a sender repeats itself; anything
   *     else is `args`. A picture with a stripe missing is worse than a
   *     refusal, and only the offset check can tell the two apart.
   *   - **the header is written last.** BEGIN drops the slot; DATA fills a
   *     buffer nobody can see; only a passing END publishes it. So a store
   *     that stops anywhere in between — a closed tab, a CRC mismatch, an
   *     ERASE — leaves the slot EMPTY, never a picture with a hole in it.
   *   - **the CRC is checked.** END compares CRC-16/CCITT-FALSE over every
   *     accepted byte, the same function `shared/crc.h` computes. A mismatch
   *     is `crc` and empties the slot.
   *   - **`busy` from two sources.** The auxiliary queue, as everywhere else,
   *     and the flash itself while an erase or a program runs.
   *
   * Stricter than the module in one way worth knowing: `disp` is
   * fire-and-forget, so a real board ACKs a line the moment it is queued and
   * the tile's own NAK -- a bad offset, a failed CRC, a SHOW on an empty slot
   * -- never reaches the config channel. This mock answers with the tile's
   * verdict instead, which is the only way a client's handling of it can be
   * exercised at all. A client must therefore treat these refusals as real
   * and must not depend on getting one.
   */
  _slot(t, a, ok, err, aux) {
    // The store is a part on the tile, so its absence is the whole answer.
    if (!t.slots) return err('args');
    const n = +a[2];
    if (!Number.isInteger(n) || n < 0 || n >= t.slots) return err('args');
    const op = a[3];
    const key = `${t.addr}:${n}`;
    const w = this.writing;
    const mine = w && w.addr === t.addr && w.slot === n;
    // The flash NAKs while it is busy; the arguments are still checked first,
    // exactly as the aux queue is checked last — a malformed line is `args`
    // whether or not the flash happens to be mid-erase.
    const flashBusy = () => performance.now() < this.flashBusyUntil;

    if (op === 'begin') {
      if (a.length !== 6) return err('args');
      const fmt = SLOT_FMT[a[4]], attr = +a[5];
      if (!fmt) return err('args');
      if (!Number.isInteger(attr) || attr < 0 || attr > 255) return err('args');
      // ATTR applies to 1 bpp only; RGB565 carries its colour in the pixels
      // and must be given a zero attribute (§14.9).
      if (fmt === 2 && attr !== 0) return err('args');
      if (fmt === 1) {
        if (attr & 2) return err('args');                                   // DOUBLE means nothing here
        if ((attr & 0xFC) && !(t.caps & (1 << 6))) return err('args');      // §14.7
      }
      if (flashBusy()) return err('busy');
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      // The erase happens now and the commit does not: whatever was in the
      // slot is gone from this moment, and nothing replaces it until END.
      this.slots.delete(key);
      if (t.showing === n) delete t.showing;
      const limit = fmt === 2 ? t.pxW * t.pxH * 2 : (t.pxW / 8) * t.pxH;
      this.writing = { addr: t.addr, slot: n, fmt, attr, len: 0, last: null, crc: 0xFFFF, limit };
      this.flashBusyUntil = performance.now() + FLASH_ERASE_MS;
      return aux();
    }

    if (op === 'data') {
      if (a.length !== 6) return err('args');
      const off = +a[4], hex = a[5] ?? '';
      if (!Number.isInteger(off) || off < 0) return err('args');
      if (!hex.length || hex.length % 2 || hex.length / 2 > 64) return err('args');
      if (!/^[0-9A-Fa-f]+$/.test(hex)) return err('hex');
      if (!mine) return err('args');                       // no BEGIN armed this slot
      // A repeat of the chunk just accepted: acknowledged and thrown away, so
      // a sender that could not tell whether its last line landed may simply
      // send it again.
      if (w.last !== null && off === w.last) return ok();
      if (off !== w.len) return err('args');               // ascending, no gaps
      const nb = hex.length / 2;
      if (off + nb > w.limit) return err('args');
      if (flashBusy()) return err('busy');
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      const bytes = new Uint8Array(nb);
      for (let i = 0; i < nb; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
      // CRCed as they arrive: §14.9 compares a running value at END rather
      // than reading 32 KB back, which would halt the tile past T_LOST.
      // `crc16Running` rather than `crc16CcittFalse(bytes, w.crc)` so a stale
      // cached util.js fails the import loudly instead of folding every chunk
      // from 0xFFFF and blaming the picture -- see util.js.
      w.crc = crc16Running(w.crc, bytes);
      w.last = off;
      w.len += nb;
      (w.data ??= []).push(bytes);
      this.flashBusyUntil = performance.now() + FLASH_PROGRAM_MS;
      return aux();
    }

    if (op === 'end') {
      if (a.length !== 5) return err('args');
      const want = +a[4];
      if (!Number.isInteger(want) || want < 0 || want > 0xFFFF) return err('args');
      if (!mine) return err('args');
      if (flashBusy()) return err('busy');
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      this.writing = null;
      if (want !== w.crc) {
        // `flash` is §9.2's code for "it did not read back as it was sent",
        // the one FLASH_PAGE already spends on the same failure. Empty, not
        // partial: the header was never written, so the slot reads 0xFF the
        // way an erased block does.
        this.auxQueue++;
        return err('flash', { slot: n, crc: w.crc });
      }
      const data = new Uint8Array(w.len);
      let at = 0;
      for (const c of w.data ?? []) { data.set(c, at); at += c.length; }
      this.slots.set(key, { fmt: w.fmt, attr: w.attr, len: w.len, crc: w.crc, data });
      return aux();
    }

    // INFO and READ (§14.9 rev 0.35): the header, and the bytes, back. Both
    // are refused on a slot mid-transfer -- ERR_BAD_STATE at the tile, which
    // the module reports as `tile` -- and while the flash is busy.
    if (op === 'info' || op === 'read') {
      let off = 0, len = 0;
      if (op === 'info' && a.length !== 4) return err('args');
      if (op === 'read') {
        if (a.length !== 6) return err('args');
        off = +a[4]; len = +a[5];
        if (!Number.isInteger(off) || off < 0 || off > 0xFFFF) return err('args');
        if (!Number.isInteger(len) || len < 1 || len > SLOT_READ_MAX) return err('args');
      }
      if (mine) return err('tile', { nak: 3 });
      if (flashBusy()) return err('busy');
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      const stored = this.slots.get(key);
      if (op === 'info') {
        this.auxQueue++;
        if (!stored) return ok({ slot: n, empty: true });
        return ok({ slot: n, empty: false, fmt: stored.fmt === 2 ? 'rgb565' : '1bpp',
                    attr: stored.attr, len: stored.len, crc: stored.crc });
      }
      if (!stored || off + len > stored.len) return err('args', { nak: 4 });
      this.auxQueue++;
      const hex = [...stored.data.subarray(off, off + len)]
        .map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
      return ok({ slot: n, off, hex });
    }

    if (op === 'show') {
      if (a.length !== 4) return err('args');
      const stored = this.slots.get(key);
      if (!stored) return err('args');          // SHOW on an empty slot, §14.9
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      t.showing = n;                            // owns the panel until CLEAR
      return aux();
    }

    // Part of a stored picture, or a sharp one in a zone (§14.10, §14.13).
    if (op === 'rect') {
      const [x, y, w, h] = a.slice(4).map(Number);
      if (a.length !== 8 || !t.draw || ![x, y, w, h].every(v => Number.isInteger(v) && v >= 0)
        || !w || !h || x + w > t.pxW || y + h > t.pxH || !this.slots.has(key)) return err('args');
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      return aux();
    }

    if (op === 'erase') {
      if (a.length !== 4) return err('args');
      if (flashBusy()) return err('busy');
      if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
      this.slots.delete(key);
      if (mine) this.writing = null;
      if (t.showing === n) delete t.showing;
      this.flashBusyUntil = performance.now() + FLASH_ERASE_MS;
      return aux();
    }
    return err('args');
  }

  async write(s) {
    // Only the line ending comes off. Trailing spaces are SIGNIFICANT (§14.4):
    // they are how a client erases what a longer string left in a display row,
    // and the firmware's parser keeps them (lineproto.c drops \r and nothing
    // else). Trimming here made blank rows fail against the mock alone.
    const line = s.replace(/[\r\n]+$/, ''); const [cmd, ...a] = line.trim().split(' ');
    // Everything after the first n space-separated tokens, verbatim — the rule
    // §14.4 states for `<text…>`.
    const rest = (n) => { let i = 0; for (let k = 0; k < n; k++) { i = line.indexOf(' ', i); if (i < 0) return ''; i++; } return line.slice(i); };
    const ok = (o = {}) => this._emit({ ok: true, ...o });
    const err = (e, o = {}) => this._emit({ ok: false, err: e, ...o });
    if (this.xfer) {   // hex chunk lines during a flash transfer (§9.4)
      if (!/^[0-9A-Fa-f]*$/.test(line) || line.length % 2) { this.xfer = null; return err('hex'); }
      const x = this.xfer; x.done += line.length / 2;
      this._emit({ ev: 'progress', addr: x.addr, done: x.done, total: x.total });
      if (x.done >= x.total) {
        const t = this.tiles.find(t => t.addr === x.addr);
        this.xfer = null;
        setTimeout(() => { t.state = 'online'; t.fw = x.fw; this._emit({ ev: 'tile', addr: t.addr, state: 'online' }); ok({ addr: t.addr, fw: t.fw }); }, 300);
      }
      return;
    }
    switch (cmd) {
      case 'hello': return ok({ product: 'BBR Button Board', fw: '0.1.0-mock', proto: 1, serial: 'E66138528F0B1234', hw: 'A', mapValid: true, tiles: this.tiles.length, mode: 'run', usb: this.usb, usbSaved: this.usb, pixel: this.pixel });
      case 'tiles': return ok({ tiles: this.tiles });
      case 'stats': return ok({ uptime: 12345, pollCycleUs: 4310, bindMode: !!this.bindPending, test: this.test, fault: this.tiles.some(t => t.state === 'lost'), power: { budget: 450, worst: 388, brightness: 64 } });
      case 'map':
        if (a[0] === 'get') return ok({ map: this.map, dirty: JSON.stringify(this.map) !== this.saved });
        if (a[0] === 'set') {
          let m;
          try { m = JSON.parse(line.slice(8)); } catch { return err('args'); }
          // §9.5's rule for the rumble section, refused the way the module
          // refuses it. A UI that lets two entries share a code has to find
          // out somewhere, and a mock that accepts one is the reason it
          // would find out on hardware instead.
          // map.c: a trigger is lt or rt, and each has at most one encoder (§15.6 rev 0.37)
          const trig = (m.enc ?? []).map(e => e.trigger).filter(x => x !== undefined);
          if (trig.some(x => x !== 'lt' && x !== 'rt') || new Set(trig).size !== trig.length) return err('enc');
          // map.c (§8.10): an encoder's midi is a CC only, handed back canonical
          for (const e of m.enc ?? []) {
            if (e.midi === undefined) continue;
            const c = encMidiCheck(e.midi);
            if (c === null) return err('enc');
            if (c) e.midi = c; else delete e.midi;
          }
          // map.c: sticks (§17.6), and frc axes unique across encoders and sticks
          const stickErr = stickMapError(m);
          if (stickErr) return err(stickErr);
          if (m.stick?.length) m.stick = m.stick.map(canonicalStick); else delete m.stick;
          const bad = validateBinds(m.rumble);
          if (bad) return err(bad);
          // map.c (§18, rev 0.60): the count section and the rumble entries
          // that set it, checked together since one names the other. They
          // come back last in the canonical rumble section, below.
          const cnt = countCheck(m);
          if (cnt.err) return err(cnt.err, { ...(cnt.name ? { name: cnt.name } : {}), ...(cnt.addr ? { addr: cnt.addr } : {}) });
          // map.c: debounce keys are tile addresses 1..31, values 1..255 ms.
          for (const [addr, ms] of Object.entries(m.debounce ?? {}))
            if (!(+addr >= 1 && +addr <= 31) || !Number.isInteger(ms) || ms < 1 || ms > 255) return err('debounce');
          // map.c: disp keys are tile addresses, each an object whose press
          // is "invert" or "off"; "off" is no entry in the canonical form.
          if (m.disp !== undefined) {
            if (typeof m.disp !== 'object' || Array.isArray(m.disp)) return err('disp');
            const disp = {};
            for (const [addr, e] of Object.entries(m.disp)) {
              if (!(+addr >= 1 && +addr <= 31) || typeof e !== 'object' || e === null || Array.isArray(e)) return err('disp');
              if (e.press !== undefined && e.press !== 'invert' && e.press !== 'off') return err('disp');
              if (e.rotate !== undefined && e.rotate !== 0 && e.rotate !== 180) return err('disp');   // rev 0.52
              const d = { ...(e.press === 'invert' ? { press: 'invert' } : {}), ...(e.rotate === 180 ? { rotate: 180 } : {}) };
              if (Object.keys(d).length) disp[addr] = d;
            }
            if (Object.keys(disp).length) m.disp = disp; else delete m.disp;
          }
          // map.c: names keys are tile addresses, each up to 16 printable
          // characters (rev 0.44); an empty one is no entry.
          const names = namesCheck(m.names);
          if (names.err) return err(names.err, names.addr ? { addr: names.addr } : {});
          if (names.canonical) m.names = names.canonical; else delete m.names;
          // map.c: heartbeat keys are tile addresses, each "on" or "off"
          // (rev 0.48); "on" is the default and is no entry.
          const hb = heartbeatCheck(m.heartbeat);
          if (hb.err) return err(hb.err);
          if (hb.canonical) m.heartbeat = hb.canonical; else delete m.heartbeat;
          // map.c: sound keys are tile addresses, each a volume 0-255 (§16.5)
          const snd = soundCheck(m.sound);
          if (snd.err) return err(snd.err);
          if (snd.canonical) m.sound = snd.canonical; else delete m.sound;
          // map.c: hid keys are logical buttons, each one desk action
          // (§8.9, rev 0.49), handed back canonical; an empty one is no entry.
          const hid = hidCheck(m.hid);
          if (hid.err) return err(hid.err, hid.btn ? { btn: hid.btn } : {});
          if (hid.canonical) m.hid = hid.canonical; else delete m.hid;
          const sim = simCheck(m.sim);                   // map.c (§8.11)
          if (sim.err) return err(sim.err);
          if (sim.canonical) m.sim = sim.canonical; else delete m.sim;
          const sl = sliderCheck(m.slider, m);            // map.c (§19.5)
          if (sl.err) return err(sl.err, sl.addr ? { addr: sl.addr, key: sl.key } : {});
          if (sl.canonical) m.slider = sl.canonical; else delete m.slider;
          const dmx = dmxCheck(m.dmx, this.tiles);       // map.c (§20.7)
          if (dmx.err) return err(dmx.err, dmx.addr ? { addr: dmx.addr, key: dmx.key } : {});
          if (dmx.canonical) m.dmx = dmx.canonical; else delete m.dmx;
          const midi = midiCheck(m.midi);                // map.c (§8.10)
          if (midi.err) return err(midi.err, midi.btn ? { btn: midi.btn } : {});
          if (midi.canonical) m.midi = midi.canonical; else delete m.midi;
          // map.c's canonical emit: legends, then messages, then LED
          // actions, each in the order given; hex upper case, 000000 as
          // `off`, `fx` only when it is not solid and never on `map`, and a
          // message's `attrs` only when one of them is set.
          if (Array.isArray(m.rumble)) {
            const led = (e) => {
              const rgb = e.rgb === 'map' || e.rgb === 'off' ? e.rgb : e.rgb.toUpperCase() === '000000' ? 'off' : e.rgb.toUpperCase();
              const at = 'btn' in e ? { btn: e.btn } : { addr: e.addr, led: e.led };   // rev 0.38: a tile LED
              return { code: e.code, ...at, rgb, ...(rgb !== 'map' && e.fx && e.fx !== 'solid' ? { fx: e.fx } : {}) };
            };
            const text = (e) => ({ code: e.code, addr: e.addr, rows: e.rows, ...((e.attrs ?? []).some(Boolean) ? { attrs: e.attrs } : {}) });
            m.rumble = [...bindsOf(m), ...m.rumble.filter(isTextEntry).map(text), ...m.rumble.filter(isLedEntry).map(led)];
          }
          // map.c (§18, rev 0.60): the count section and the rumble entries
          // that set it, checked together since one names the other; count
          // entries come last in the canonical rumble section
          if (cnt.canonical && Object.keys(cnt.canonical).length) m.count = cnt.canonical; else delete m.count;
          if (cnt.rumble.length) m.rumble = [...(m.rumble ?? []), ...cnt.rumble];
          // §9.1: a map whose canonical form will not fit one flash record
          // is refused here rather than at `save`.
          if (!mapFits(m)) return err('line_too_long');
          this.map = m;
          this._countInit();
          // lineproto.c: a tile reports its override, or its type's default.
          for (const t of this.tiles) t.debounce = m.debounce?.[t.addr] ?? defaultDebounce(t.type);
          return ok({ dirty: true });
        }
        return err('args');
      case 'save': this.saved = JSON.stringify(this.map); return ok({ saved: true });
      case 'count': {                                  // §18.7
        const vars = (this.map.count?.vars ?? []).map(v => v.name);
        if (a.length === 0) return ok({ count: { ...this.countVals } });
        if (a[0] === 'reset' && a.length === 1) { this._countWrite(initialValues(this.map.count)); this.countUndo = []; return ok(); }
        if (a[0] === 'undo' && a.length === 1) {
          if (!this.countUndo.length) return ok({ undone: false });
          const top = this.countUndo.pop();
          this._countWrite({ ...this.countVals, ...top });
          return ok({ undone: true });
        }
        if (a[0] === 'set' && a.length === 3 && vars.includes(a[1]) && /^\d+$/.test(a[2]) && +a[2] <= 255) {
          const max = this.map.count.vars.find(v => v.name === a[1]).max ?? 255;
          this.countUndo = [];
          this._countWrite({ ...this.countVals, [a[1]]: Math.min(max, +a[2]) });
          return ok();
        }
        return err('args');
      }
      case 'enc': {
        if (a[0] !== 'zero') return err('args');
        const t = this.tiles.find(x => x.enc);
        if (!t) return ok();
        if (a.length === 1) { t.encPos = t.encPos.map(() => 0); return ok(); }
        const e = this.map.enc?.find(x => x.axis === +a[1]);
        if (e && e.addr === t.addr) t.encPos[e.idx] = 0;
        return ok();
      }
      case 'stick': return this._stickCal(a, ok, err);
      case 'slider': return this._sliderCal(a, ok, err);
      case 'bind': {
        if (a[0] === 'cancel') { this.bindPending = null; return ok(); }
        if (a[0] === 'stick') {                             // §17.6: waits for a deflection
          const side = a.length === 2 && (a[1] === 'left' || a[1] === 'right') ? a[1] : null;
          const x = +a[1], y = +a[2];
          const axes = a.length === 3 && [x, y].every(v => Number.isInteger(v) && v >= 1 && v <= 8) && x !== y;
          if (!side && !axes) return err('args');
          this._emit({ ev: 'fault', on: true, why: 'bind' });
          this.bindPending = setTimeout(() => {
            const t = this.tiles.find(v => v.axes && v.state === 'online');
            this.bindPending = null;
            if (!t) return;                                 // the board would time out; the client does
            // The person "pushes" it, past half deflection: that is the event.
            this.stickPush = { angle: Math.PI / 2, until: performance.now() + 600 };
            this._emit({ ev: 'stick', addr: t.addr, idx: 0 });
            this.map = side ? withStickSide(this.map, t.addr, 0, side).map : withStickAxes(this.map, t.addr, 0, x, y).map;
            if (this.map.stick) this.map.stick = this.map.stick.map(canonicalStick);
            this._emit({ ev: 'fault', on: false, why: 'none' });
            ok({ addr: t.addr, idx: 0, ...(side ? { xinput: side } : { x, y }) });
          }, 1000);
          return;
        }
        if (a[0] === 'axis') {                              // §15.7
          const axis = +a[1];
          if (!(axis >= 1 && axis <= 8)) return err('args');
          this._emit({ ev: 'fault', on: true, why: 'bind' });
          this.bindPending = setTimeout(() => {
            const t = this.tiles.find(x => x.enc);
            const idx = Math.floor(Math.random() * t.enc);
            // map_bind_axis: the axis leaves whoever had it, and the encoder
            // keeps its other fields (direction buttons, trigger). A stick
            // that had it loses both axes and keeps its side (rev 0.43).
            this.map.enc = (this.map.enc ?? []).map(x => x.axis === axis ? { ...x, axis: undefined } : x)
              .filter(x => x.axis || x.cw || x.ccw || x.trigger);
            for (const s of this.map.stick ?? []) if (s.x === axis || s.y === axis) { delete s.x; delete s.y; }
            const cur = this.map.enc.find(x => x.addr === t.addr && x.idx === idx);
            if (cur) cur.axis = axis; else this.map.enc.push({ axis, addr: t.addr, idx, invert: false });
            this._emit({ ev: 'enc', addr: t.addr, idx, dir: 1 });
            this._emit({ ev: 'fault', on: false, why: 'none' });
            this.bindPending = null;
            ok({ axis, addr: t.addr, idx });
          }, 1000);
          return;
        }
        if (a[0]?.includes('+')) {                          // a combo, §9.7
          const btns = a[0].split('+').map(Number);
          if (a.length !== 1 || btns.length < 2 || new Set(btns).size !== btns.length ||
              !btns.every(n => Number.isInteger(n) && n >= 1 && n <= 32)) return err('args');
          this._emit({ ev: 'fault', on: true, why: 'bind' });
          this.bindPending = setTimeout(() => {
            const t = this.tiles[0]; const key = Math.floor(Math.random() * t.keys);
            this.map.bind = this.map.bind.filter(b => !(b.addr === t.addr && b.key === key));
            for (const btn of btns) this.map.bind.push({ btn, addr: t.addr, key });
            this._emit({ ev: 'key', addr: t.addr, key });
            this._emit({ ev: 'fault', on: false, why: 'none' });
            this.bindPending = null;
            ok({ btns: [...btns].sort((x, y) => x - y), addr: t.addr, key });
          }, 1000);
          return;
        }
        const btn = +a[0], add = a[1] === 'add';
        if (!(btn >= 1 && btn <= 32)) return err('args');
        this._emit({ ev: 'fault', on: true, why: 'bind' });
        this.bindPending = setTimeout(() => {
          const t = this.tiles[0]; const key = Math.floor(Math.random() * t.keys);
          this.map.bind = this.map.bind.filter(b => !(b.addr === t.addr && b.key === key) && (add || b.btn !== btn));
          this.map.bind.push({ btn, addr: t.addr, key });
          this._emit({ ev: 'key', addr: t.addr, key });
          this._emit({ ev: 'fault', on: false, why: 'none' });
          this.bindPending = null;
          ok({ btn, addr: t.addr, key, sources: this.map.bind.filter(b => b.btn === btn).length });
        }, 1000);
        return;
      }
      case 'unbind': {
        if (a[0] === 'stick') {                             // map_unbind_stick: calibration kept
          const addr = +a[1], idx = a.length > 2 ? +a[2] : 0;
          if (a.length < 2 || a.length > 3 || !(addr >= 1 && addr <= 31) || !(idx === 0 || idx === 1)) return err('args');
          this.map = withoutStickOutputs(this.map, addr, idx);
          return ok();
        }
        if (a[0] === 'axis') {
          // map_unbind_axis: an entry that still has buttons or a trigger stays
          this.map.enc = (this.map.enc ?? []).map(x => x.axis === +a[1] ? { ...x, axis: undefined } : x)
            .filter(x => x.axis || x.cw || x.ccw || x.trigger);
          return ok();
        }
        const btn = +a[0];
        this.map.bind = this.map.bind.filter(b => b.btn !== btn || (a.length === 3 && !(b.addr === +a[1] && b.key === +a[2])));
        return ok({ sources: this.map.bind.filter(b => b.btn === btn).length });
      }
      case 'flash': {
        const t = this.tiles.find(t => t.addr === +a[0]);
        if (!t || t.state !== 'online') return err('tile');
        t.state = 'boot'; this._emit({ ev: 'tile', addr: t.addr, state: 'boot' });
        // pretend the image's version is one patch newer than what is installed
        const v = t.fw.split('.').map(Number); v[2]++;
        this.xfer = { addr: t.addr, total: +a[1], done: 0, crc: a[2], fw: v.join('.') };
        return ok({ ready: true, chunk: 64 });
      }
      case 'test': {                                   // §9.10
        if (this.bindPending) return err('busy');
        const [mode, arg] = a;
        // §8.9: under desk every test button would be an action
        if ((this.usb === 'desk' || this.usb === 'midi') && !(mode === 'off' && a.length === 1)) return err('usb');
        if (mode === 'off'  && a.length === 1) { this.test = 'off'; return ok({ test: 'off' }); }
        if (mode === 'all'  && a.length === 1) { this.test = 'all'; return ok({ test: 'all' }); }
        if (mode === 'walk' && a.length <= 2) {
          const ms = a.length === 2 ? +arg : 250;
          if (!(ms >= 50 && ms <= 5000)) return err('args');
          this.test = 'walk'; return ok({ test: 'walk', ms });
        }
        if (mode === 'hold' && a.length === 2) {
          const btn = +arg;
          if (!(btn >= 1 && btn <= 32)) return err('args');
          this.test = 'hold'; return ok({ test: 'hold', btn });
        }
        return err('args');
      }
      // Display (§14.4). Validated the way the module validates, so the UI's
      // refusal paths get exercised without a tile: the geometry is the
      // descriptor's, and colour is refused on a panel without bit 6 of caps.
      case 'disp': {
        const t = this.tiles.find(x => x.addr === +a[0]);
        if (!t || !t.cols) return err('args');
        const sub = a[1];
        // Every op below queues a frame for the tile, so every one of them
        // can be refused -- but only after its arguments pass, the way the
        // module refuses: a malformed line never reaches the queue, so it
        // gets `args` whether or not there is room.
        const aux = () => {
          if (this.auxQueue >= AUX_QUEUE_DEPTH) return err('busy');
          this.auxQueue++;
          return ok();
        };
        // CLEAR is what takes the panel back from a picture, stored or
        // streamed (§14.8, §14.9).
        if (sub === 'clear') { delete t.showing; return aux(); }
        if (sub === 'show') return aux();
        if (sub === 'contrast') {
          const v = +a[2];
          return Number.isInteger(v) && v >= 0 && v <= 255 ? aux() : err('args');
        }
        if (sub === 'slot') return this._slot(t, a, ok, err, aux);
        if (sub === 'draw' && a[2] === 'fill') {       // §14.10: up to 16 rectangles, all on the panel
          const hex = a[4] ?? '';
          if (!t.draw || a.length !== 5 || !/^[0-9A-Fa-f]{4}$/.test(a[3])) return err('args');
          if (!hex.length || hex.length % 8 || hex.length > 128) return err('args');
          if (!/^[0-9A-Fa-f]+$/.test(hex)) return err('hex');
          for (const r of hex.match(/.{8}/g)) {
            const [x, y, w, h] = r.match(/../g).map(v => parseInt(v, 16));
            if (!w || !h || x + w > t.pxW || y + h > t.pxH) return err('args');
          }
          return aux();
        }
        if (sub === 'image') {                        // §14.8
          if (!t.pxW || !t.pxH) return err('args');
          const row = +a[2], attr = +a[3], hex = a[4] ?? '';
          const stride = t.pxW / 8;
          if (!(row >= 0 && row < t.pxH)) return err('args');
          if (!(attr >= 0 && attr <= 255) || (attr & 2)) return err('args');
          if ((attr & 0xFC) && !(t.caps & (1 << 6))) return err('args');
          if (!hex.length || hex.length % 2 || hex.length / 2 > 64) return err('args');
          if (!/^[0-9A-Fa-f]+$/.test(hex)) return err('hex');
          const nb = hex.length / 2;
          if (nb % stride || row + nb / stride > t.pxH) return err('args');
          return aux();
        }
        if (sub === 'text' || sub === 'bar') {
          const row = +a[2], col = +a[3];
          if (!(row >= 0 && row < t.rows) || !(col >= 0 && col < t.cols)) return err('args');
          if (sub === 'bar') {
            const w = +a[4], v = +a[5];
            return w > 0 && w <= t.cols && v >= 0 && v <= 255 ? aux() : err('args');
          }
          const attr = +a[4];
          if (!(attr >= 0 && attr <= 255)) return err('args');
          if ((attr & 0xFC) && !(t.caps & (1 << 6))) return err('args');   // §14.7
          const text = rest(6);            // after `disp <addr> text <row> <col> <attr>`
          if (!text || text.length > 64) return err('args');
          if ([...text].some(c => c < ' ' || c > '~')) return err('args');
          return aux();
        }
        // The short form: `disp <addr> <row> <text...>`, col 0, no attributes.
        const row = +sub;
        if (!(row >= 0 && row < t.rows)) return err('args');
        return aux();
      }
      case 'sound': {                                  // §16.5, as strict as the module
        if (a[0] === 'all') return a.length === 2 && a[1] === 'stop' ? ok() : err('args');
        const t = this.tiles.find(x => x.addr === +a[0]);
        if (!t?.sound || a.length < 2) return err('args');
        if (a[1] === 'stop') return a.length === 2 ? ok() : err('args');
        if (a[1] === 'volume') {
          if (a.length !== 3 || !/^\d+$/.test(a[2]) || +a[2] > 255) return err('args');
          this.map = { ...this.map, sound: { ...(this.map.sound ?? {}), [t.addr]: +a[2] } };
          return ok();
        }
        const hz = (f) => f === 0 || (f >= 100 && f <= 10000);
        const dur = (ms) => ms >= 1 && ms <= 2550;
        if (a[1] === 'play') {
          const notes = (a[2] ?? '').split(',');
          const good = (n) => /^\d+:\d+$/.test(n) && hz(+n.split(':')[0]) && dur(+n.split(':')[1]);
          const rep = a.length === 5 && a[3] === 'repeat' && /^\d+$/.test(a[4]) && +a[4] <= 255;
          if ((a.length !== 3 && !rep) || notes.length > 23 || !notes.every(good)) return err('args');
          return ok();
        }
        return a.length === 3 && /^\d+$/.test(a[1]) && /^\d+$/.test(a[2]) && +a[1] !== 0 && hz(+a[1]) && dur(+a[2])
          ? ok() : err('args');
      }
      case 'dmx': {                                    // §20.7
        const t = a[0] === 'all' ? null : this.tiles.find(x => x.addr === +a[0]);
        if (a.length < 2 || (a[0] !== 'all' && !t?.dmx)) return err('args');
        const num = (s) => /^\d+$/.test(s ?? '') && +s <= 255;
        if (a[1] === 'info') {
          if (!t || a.length !== 3 || !num(a[2])) return err('args');
          if (!this.dmxShow.length) return err('tile', { nak: 3 });
          const s = this.dmxShow[+a[2]];
          return s ? ok({ scene: +a[2], ...s, ...(this.dmxFog ? { fog: true } : {}), scenes: this.dmxShow.length }) : err('args');
        }
        if (a[1] === 'go') {
          if ((a.length !== 3 && a.length !== 4) || !a.slice(2).every(num)) return err('args');
          for (const x of t ? [t] : this.tiles.filter(y => y.dmx)) if (this.dmxShow[+a[2]]) { x.scene = +a[2]; x.cue = +(a[3] ?? 0); }
          return ok();
        }
        if (['next', 'back', 'release', 'blackout', 'level', 'hold', 'lost'].includes(a[1])) return ok();
        return err('args');
      }
      case 'led': {
        // The per-button form, `led tile` (keyed as applyLedActions keys a
        // tile LED) and `reset`/`all` touch the layer this fake keeps.
        if (a[0] === 'reset' || a[0] === 'all') { this.ledLive.clear(); return ok(); }
        if (a[0] === 'tile') {
          const addr = +a[1], led = +a[2];
          if (!(addr >= 1 && addr <= 31 && led >= 0 && led <= 31 && a[3])) return err('args');
          if (a[3] !== 'off' && !/^[0-9a-fA-F]{6}$/.test(a[3])) return err('args');
          this.ledLive.set(liveTileKey(addr, led), { rgb: a[3] === 'off' ? '000000' : a[3].toUpperCase(),
                                                     fx: ['blink', 'fast', 'breathe'].find(f => a.includes(f)) ?? 'solid' });
          return ok();
        }
        const btn = +a[0];
        if (Number.isInteger(btn) && btn >= 1 && btn <= 32 && a[1]) {
          if (a[1] !== 'off' && !/^[0-9a-fA-F]{6}$/.test(a[1])) return err('args');
          this.ledLive.set(btn, { rgb: a[1] === 'off' ? '000000' : a[1].toUpperCase(),
                                  fx: ['blink', 'fast', 'breathe'].find(f => a.includes(f)) ?? 'solid' });
        }
        return ok();
      }
      case 'power': return ok({ budget: +a[1] });
      case 'usb':
        if (a.length !== 1 || !['frc', 'xinput', 'desk', 'midi', 'sim'].includes(a[0])) return err('args');
        this.usb = a[0]; return ok({ usb: a[0], pending: true });
      case 'pixel':
        if (a.length !== 1 || !['on', 'off'].includes(a[0])) return err('args');
        this.pixel = a[0] === 'on';
        return ok({ pixel: this.pixel });
      // §9.2: every tile drops to cached and the ones still there come back,
      // with an event at each step as the module sends them.
      case 'rescan': {
        if (a.length) return err('args');
        const back = this.tiles.filter(t => t.state !== 'cached' && t.state !== 'lost');
        for (const t of this.tiles) if (t.state !== 'cached') { t.state = 'cached'; this._emit({ ev: 'tile', addr: t.addr, state: 'cached' }); }
        setTimeout(() => { for (const t of back) { t.state = 'online'; this._emit({ ev: 'tile', addr: t.addr, state: 'online' }); } }, 150);
        return ok();
      }
      // §9.2 rev 0.61: only a tile that has left; its entry and its map go
      case 'forget': {
        const addr = +a[0];
        if (a.length !== 1 || !/^\d+$/.test(a[0]) || addr < 1 || addr > 31) return err('args');
        const t = this.tiles.find(x => x.addr === addr);
        if (!t || t.state !== 'cached') return err('tile');
        this.tiles = this.tiles.filter(x => x !== t);
        this.map = withoutTile(this.map, addr);
        return ok();
      }
      // §9.2: the tile at <new> takes <old>'s address. Settings follow the tile at <old>: inherited from a
      // gone one, or traded with one still answering (rev 0.62). <old>'s identity keeps <new>'s place.
      case 'replace': {
        const [o, n] = a.map(Number);
        if (a.length !== 2 || !(o >= 1 && o <= 31 && n >= 1 && n <= 31) || o === n) return err('args');
        const nt = this.tiles.find(x => x.addr === n), ot = this.tiles.find(x => x.addr === o);
        if (!nt || nt.state !== 'online') return err('tile');
        const answering = ot?.state === 'online';
        nt.addr = o;
        if (ot) { ot.addr = n; if (!answering) ot.state = 'cached'; }
        this.tiles.sort((x, y) => x.addr - y.addr);
        if (answering) this.map = withTilesSwapped(this.map, o, n);
        return ok();
      }
      case 'reset': case 'boot': return ok();
      default: return err('unknown');
    }
  }
}
