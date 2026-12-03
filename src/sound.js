// Piezo sound (PROTOCOL.md §16): a tile whose `tiles` entry carries
// `sound: true` (a buzz1). The map's `sound` section keeps each sounder's
// volume, which the module sends it whenever it joins (§16.5); the tunes are
// tools/buttonboard/sound.py's, since §16.5 keeps named sounds out of the
// firmware. Platform-free, so the tests and the mock use it too.

export const FREQ_MIN = 100;
export const FREQ_MAX = 10000;
export const MAX_NOTES = 23;
export const VOLUME_DEFAULT = 255;

// [notes, repeat]: (Hz, ms) pairs, 0 Hz a rest; repeat 0 is until stopped.
export const TUNES = {
  tick:    [[[3000, 20]], 1],
  beep:    [[[2700, 60]], 1],
  ok:      [[[2100, 60], [2700, 90]], 1],
  confirm: [[[2100, 60], [2700, 90]], 1],
  error:   [[[2700, 120], [0, 60], [1400, 240]], 1],
  warn:    [[[2400, 80], [0, 60], [2400, 80]], 1],
  bind:    [[[2400, 40], [0, 30], [3200, 60]], 1],
  lost:    [[[1400, 200], [0, 80], [1400, 200]], 1],
  alarm:   [[[2700, 150], [0, 120]], 0],
};

/** The `sound <addr> play ...` line for a tune. */
export function tuneLine(addr, name) {
  const [notes, repeat] = TUNES[name];
  return `sound ${addr} play ${notes.map(([f, ms]) => `${f}:${ms}`).join(',')} repeat ${repeat}`;
}

/** A sounder's volume: the one in the map, else the tile's own default. */
export function volumeOf(map, addr) {
  const v = map?.sound?.[addr];
  return Number.isInteger(v) ? v : VOLUME_DEFAULT;
}

/** The map with tile `addr`'s volume set. Kept even at the default, as map.c keeps what it is given. */
export function withVolume(map, addr, volume) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.sound = { ...(m.sound ?? {}), [addr]: volume };
  return m;
}

/**
 * map.c's check of a `sound` section: { err: 'sound' } for a fault, or
 * { canonical }, the section as the module would hand it back.
 */
export function soundCheck(s) {
  if (s === undefined) return { canonical: undefined };
  if (typeof s !== 'object' || s === null || Array.isArray(s)) return { err: 'sound' };
  const canonical = {};
  for (const [k, v] of Object.entries(s)) {
    const addr = /^\d+$/.test(k) ? +k : NaN;
    if (!(addr >= 1 && addr <= 31) || !Number.isInteger(v) || v < 0 || v > 255) return { err: 'sound' };
    canonical[addr] = v;
  }
  return { canonical: Object.keys(canonical).length ? canonical : undefined };
}
