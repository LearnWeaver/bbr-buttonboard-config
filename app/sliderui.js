// What every screen that sets a slider shares (PROTOCOL.md §19): where it is
// now, which end is which, setting its ends, and noticing a board too old to
// know sliders. Used by midi.js, sim.js and robot.js.
import { state, pushMap, refreshMap, setStatus, render as rerender } from './app.js';
import { faderTiles, sliderAt, sliderValue, sliderPosition, withSliderInvert } from '../src/slider.js';

let calibrating = null;     // the address of the slider being moved end to end

const rawOf = (t) => t.axisRaw?.[0] ?? 0;
/** A slider's position in the words of its setup: 0..127, a percentage, or an axis's -1 to 1. */
export function sliderReads(t, as) {
  const s = sliderAt(state.map, t.addr), p = sliderPosition(rawOf(t), s) / 65535;
  return as === 'midi' ? `${sliderValue(rawOf(t), s)} of 127` : as === 'axis' ? (2 * p - 1).toFixed(2) : `${Math.round(100 * p)} %`;
}

/** Moves the drawn sliders and their readings without a rebuild. */
export function tickSliders(root) {
  for (const t of faderTiles(state.tiles)) {
    const at = sliderPosition(rawOf(t), sliderAt(state.map, t.addr)) / 655.35;
    for (const el of root.querySelectorAll(`[data-fader="${t.addr}"] i`)) el.style.left = `${at}%`;
    for (const el of root.querySelectorAll(`[data-slpos="${t.addr}"]`)) el.textContent = sliderReads(t, el.dataset.as);
  }
}

export const sliderNow = (t, as) => `<strong class="mono" data-slpos="${t.addr}" data-as="${as}">${sliderReads(t, as)}</strong>`;

/** Swap the ends, and set them: the same for every setup. */
export function sliderSettings(t) {
  const s = sliderAt(state.map, t.addr), id = `data-sladdr="${t.addr}"`;
  return `
    <label class="talls"><input type="checkbox" data-slinv ${id} ${s?.invert ? 'checked' : ''}> Swap the ends</label>
    ${calibrating === t.addr ? `<p class="notice small">Move the slider all the way to both ends, then press Done.</p>
      <div class="row"><button class="primary" data-slcal="done" ${id}>Done</button><button data-slcal="cancel" ${id}>Cancel</button></div>`
      : `<button class="link" data-slcal="start" ${id}>${s?.cal ? 'Set its ends again' : 'Not reaching the ends? Set them'}</button>`}`;
}

const OLD = "This board's firmware does not know this about sliders yet. Update the main module, then try again.";

/**
 * pushMap for a slider. Older firmware drops the section, or a field of it,
 * without a word (§10), so the map that came back is compared with the one sent.
 */
export async function pushSlider(addr, fn, msg) {
  const want = sliderAt(fn(structuredClone(state.map)), addr);
  await pushMap(fn, msg);
  const got = sliderAt(state.map, addr);
  if (state.status?.cls === 'fault') return;
  if (want && ['midi', 'axis', 'trigger', 'invert'].some(k => (want[k] || null) !== (got?.[k] || null))) { setStatus(OLD, 'fault'); rerender(); }
}

async function calibrate(what, addr) {
  try {
    if (what === 'start') { await state.client.sliderCal(addr); calibrating = addr; return rerender(); }
    calibrating = null;
    if (what === 'cancel') { await state.client.sliderCalCancel(); return rerender(); }
    await state.client.sliderCalDone();
    await refreshMap();
    setStatus('The slider now reaches both ends');
  } catch (e) {
    setStatus(e.message === 'range' ? 'It did not move far enough. Start again, and go all the way to both ends.'
      : e.message === 'lost' ? 'The slider stopped answering. Check its cable.'
      : what === 'start' && e.message === 'args' ? OLD : `Not set: ${e.message}`, 'fault');
  }
  rerender();
}

/** Leaving with a calibration running would leave the slider at rest. */
export function leaveSliders() {
  if (!calibrating) return;
  calibrating = null;
  state.client?.sliderCalCancel().catch(() => { /* closing the port drops it too */ });
}

/** The shared controls' clicks: true when `el` was one of them. */
export function sliderClick(target) {
  const el = target.closest('[data-slcal]');
  if (el) calibrate(el.dataset.slcal, +el.dataset.sladdr);
  return !!el;
}
export function sliderChange(el) {
  if (!('slinv' in el.dataset)) return false;
  const on = el.checked, a = +el.dataset.sladdr;
  pushSlider(a, m => withSliderInvert(m, a, on), on ? 'The ends are swapped' : 'The ends are back as they were');
  return true;
}
