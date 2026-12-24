// Sliders (PROTOCOL.md §19): the map's `slider` section and a fader's
// position, as firmware/core/map.c and sliderout.c have them.
// Platform-free: no DOM, no client.
import { canonicalMidi } from './midi.js';

// shared/protocol.h. test_web.mjs reads the header and checks every one.
export const SLIDER_CAL_LO = 0;
export const SLIDER_CAL_HI = 65535;
export const SLIDER_END_BAND = 3;
export const SLIDER_CAL_MIN_TRAVEL = 16384;
export const SLIDER_MAX = 8;            // MAP_SLIDER_MAX

const uint = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** Fader tiles, in address order: one axis, where a stick has two (§19.2). */
export const faderTiles = (tiles) => (tiles ?? []).filter(t => t.axes === 1).sort((a, b) => a.addr - b.addr);

export const sliderAt = (map, addr, idx = 0) => (map?.slider ?? []).find(s => s.addr === addr && (s.idx ?? 0) === idx);
export const sliderMidiOf = (map, addr) => sliderAt(map, addr)?.midi ?? '';

/** §19.3: a raw reading as a position, 0 to 65535. */
export function sliderPosition(raw, s) {
  const [lo, hi] = s?.cal ?? [SLIDER_CAL_LO, SLIDER_CAL_HI];
  const e = Math.floor((hi - lo) * SLIDER_END_BAND / 100), a = lo + e, b = hi - e;
  const p = raw <= a ? 0 : raw >= b ? 65535 : Math.floor((raw - a) * 65535 / (b - a));
  return s?.invert ? 65535 - p : p;
}
/** The position as the 0 to 127 a controller carries. */
export const sliderValue = (raw, s) => sliderPosition(raw, s) >> 9;

function edit(map, addr, fn) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.slider = m.slider ?? [];
  let s = m.slider.find(x => x.addr === addr && (x.idx ?? 0) === 0);
  if (!s) {
    if (m.slider.length >= SLIDER_MAX) throw new Error(`the board takes ${SLIDER_MAX} sliders`);
    s = { addr, idx: 0, invert: false }; m.slider.push(s);
  }
  fn(s);
  // an entry with nothing of its own goes; one with a calibration or a sense stays
  m.slider = m.slider.filter(x => x.midi || x.axis || x.trigger || x.invert || x.cal);
  if (!m.slider.length) delete m.slider;
  return m;
}
/** The map with the fader sending controller `action` ('cc:20@2'), '' for nothing. */
export const withSliderMidi = (map, addr, action) => edit(map, addr, s => { if (action) s.midi = action; else delete s.midi; });
/** On axis `a` (1 to 8, 0 for none), or on trigger 'lt' or 'rt' (null for none). The caller checks nothing else has it. */
export const withSliderAxis = (map, addr, a) => edit(map, addr, s => { if (a) s.axis = a; else delete s.axis; });
export const withSliderTrigger = (map, addr, tr) => edit(map, addr, s => { if (tr) s.trigger = tr; else delete s.trigger; });
export const withSliderInvert = (map, addr, on) => edit(map, addr, s => { s.invert = !!on; });

/** map.c's check of the section, against the rest of `map` for shared axes and triggers -> {err, addr, key} or {canonical}. */
export function sliderCheck(sec, map = {}) {
  if (sec === undefined) return {};
  if (!Array.isArray(sec) || sec.length > SLIDER_MAX) return { err: 'slider' };
  const out = [], seen = new Set();
  const axes = new Set([...(map.enc ?? []).map(e => e.axis), ...(map.stick ?? []).flatMap(e => [e.x, e.y])].filter(Boolean));
  const trigs = new Set((map.enc ?? []).map(e => e.trigger).filter(Boolean));
  for (const s of sec) {
    if (typeof s !== 'object' || s === null || Array.isArray(s)) return { err: 'slider' };
    const idx = s.idx ?? 0, bad = { err: 'slider', addr: s.addr, key: idx };
    const midi = s.midi === undefined ? '' : typeof s.midi === 'string' ? canonicalMidi(s.midi) : null;
    if (!uint(s.addr, 1, 31) || !uint(idx, 0, 3) || seen.has(`${s.addr},${idx}`) || midi === null || (midi && !midi.startsWith('cc:'))
      || (s.axis !== undefined && !uint(s.axis, 1, 8)) || (s.trigger !== undefined && (!['lt', 'rt'].includes(s.trigger) || trigs.has(s.trigger)))
      || (s.invert !== undefined && typeof s.invert !== 'boolean')
      || (s.cal !== undefined && !(Array.isArray(s.cal) && s.cal.length === 2 && s.cal.every(v => uint(v, 0, 65535)) && s.cal[0] < s.cal[1]))) return bad;
    if (axes.has(s.axis)) return { err: 'dup_axis', btn: s.axis, addr: s.addr, key: idx };
    seen.add(`${s.addr},${idx}`);
    if (s.axis) axes.add(s.axis);
    if (s.trigger) trigs.add(s.trigger);
    out.push({ addr: s.addr, idx, ...(s.axis ? { axis: s.axis } : {}), ...(s.trigger ? { trigger: s.trigger } : {}), ...(midi ? { midi } : {}), invert: !!s.invert, ...(s.cal ? { cal: [...s.cal] } : {}) });
  }
  return { canonical: out.length ? out : undefined };
}
