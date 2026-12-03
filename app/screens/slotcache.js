// What this visit knows about each picture tile's slots (§14.9), shared by
// Pictures and Scenes: INFO answers, and a thumbnail for every picture this
// page has stored or read back. The map holds no pictures, so a slot nobody
// has looked at this visit shows its format and size only.
import { state } from '../app.js';

export const info = new Map();       // addr -> Map(slot -> {empty, fmt, attr, len})
export const thumbs = new Map();     // `${addr}:${slot}` -> data URL
const running = new Map();    // addr -> the check in flight

export const infoOf = (addr) => { if (!info.has(addr)) info.set(addr, new Map()); return info.get(addr); };
export const isChecked = (t) => infoOf(t.addr).size >= t.slots;

/**
 * INFO every slot of tile `t`, once a visit; `progress(n)` after each. Rejects
 * as dispSlotInfo does. A second call while a check runs gets that same check,
 * never a promise that settles at once: a screen that redraws when the check
 * settles would otherwise redraw, ask again and redraw for ever.
 */
export function checkSlots(t, progress = () => {}) {
  if (isChecked(t)) return Promise.resolve();
  if (running.has(t.addr)) return running.get(t.addr);
  const job = (async () => {
    const m = infoOf(t.addr);
    for (let n = 0; n < t.slots; n++) {
      const r = await state.client.dispSlotInfo(t.addr, n);
      m.set(n, r.empty ? { empty: true } : { empty: false, fmt: r.fmt, attr: r.attr, len: r.len });
      progress(n + 1);
    }
  })().finally(() => running.delete(t.addr));
  running.set(t.addr, job);
  return job;
}

/** Whether a check of tile `addr` is running. */
export const isChecking = (addr) => running.has(addr);
