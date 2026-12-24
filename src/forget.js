// `forget <addr>` (PROTOCOL.md §9.2, rev 0.61): a tile that has left the bus
// for good. The board drops its address-cache entry and everything the map
// kept for that address; this is the map half, as firmware/core/map.c's
// map_forget_addr() does it, so the mock forgets the same way and a page can
// say beforehand what will go. Platform-free.

const without = (obj, addr) => {
  if (!obj || !(String(addr) in obj)) return obj;
  const { [addr]: _gone, ...rest } = obj;
  return Object.keys(rest).length ? rest : undefined;
};
const set = (m, key, v) => { if (v === undefined) delete m[key]; else m[key] = v; };

/** The map with every reference to tile `addr` gone. Buttons stay, with whatever else presses them. */
export function withoutTile(map, addr) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  m.bind = (m.bind ?? []).filter(e => e.addr !== addr);
  for (const k of ['debounce', 'disp', 'heartbeat', 'sound', 'names']) set(m, k, without(m[k], addr));
  if (m.led) set(m.led, 'tile', without(m.led.tile, addr));
  // a button's LED action follows the button, which stays
  if (m.rumble) m.rumble = m.rumble.filter(e => !('addr' in e) || e.addr !== addr);
  for (const k of ['enc', 'stick', 'slider']) if (m[k]) { m[k] = m[k].filter(e => e.addr !== addr); if (!m[k].length) delete m[k]; }
  if (m.count) {
    for (const k of ['keys', 'views', 'leds']) if (m.count[k]) { m.count[k] = m.count[k].filter(e => e.addr !== addr); if (!m.count[k].length) delete m.count[k]; }
  }
  if (m.dmx) {                 // the key's tile or the DMX tile it plays on, and the fader the same
    if (m.dmx.keys) { m.dmx.keys = m.dmx.keys.filter(e => e.addr !== addr && e.tile !== addr); if (!m.dmx.keys.length) delete m.dmx.keys; }
    if (m.dmx.level && (m.dmx.level.addr === addr || m.dmx.level.tile === addr)) delete m.dmx.level;
    if (!Object.keys(m.dmx).length) delete m.dmx;
  }
  return m;
}

/**
 * `replace <old> <new>` (§9.2): every reference to address `a` becomes `b`
 * and the other way round, as firmware/core/map.c's map_swap_addr() does it.
 * A button's own LED action follows the button and is left alone.
 */
export function withTilesSwapped(map, a, b) {
  if (a === b) return map;
  const m = structuredClone(map ?? { v: 1, bind: [] });
  const sw = (x) => (x === a ? b : x === b ? a : x);
  const swapKeys = (obj) => {
    if (!obj) return obj;
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[String(sw(+k))] = v;
    return out;
  };
  for (const e of m.bind ?? []) e.addr = sw(e.addr);
  for (const k of ['debounce', 'disp', 'heartbeat', 'sound', 'names']) if (m[k]) m[k] = swapKeys(m[k]);
  if (m.led?.tile) m.led.tile = swapKeys(m.led.tile);
  for (const e of m.rumble ?? []) if ('addr' in e && !('btn' in e)) e.addr = sw(e.addr);
  for (const k of ['enc', 'stick', 'slider']) for (const e of m[k] ?? []) e.addr = sw(e.addr);
  for (const k of ['keys', 'views', 'leds']) for (const e of m.count?.[k] ?? []) e.addr = sw(e.addr);
  for (const e of [...(m.dmx?.keys ?? []), ...(m.dmx?.level ? [m.dmx.level] : [])]) { e.addr = sw(e.addr); if (e.tile) e.tile = sw(e.tile); }
  return m;
}

/** What the map keeps for tile `addr`, in words, for the question before forgetting it. */
export function tileUses(map, addr) {
  const out = [];
  const btns = new Set((map?.bind ?? []).filter(e => e.addr === addr).map(e => e.btn));
  if (btns.size) out.push(`${btns.size} button${btns.size > 1 ? 's' : ''} on its keys`);
  if (map?.names?.[addr]) out.push(`its name "${map.names[addr]}"`);
  const lights = Object.keys(map?.led?.tile?.[addr] ?? {}).length;
  if (lights) out.push(`${lights} key light${lights > 1 ? 's' : ''}`);
  const codes = new Set((map?.rumble ?? []).filter(e => e.addr === addr && !('btn' in e)).map(e => e.code));
  if (codes.size) out.push(`its part in ${codes.size} scene${codes.size > 1 ? 's' : ''}`);
  const knobs = (map?.enc ?? []).filter(e => e.addr === addr).length + (map?.stick ?? []).filter(e => e.addr === addr).length
    + (map?.slider ?? []).filter(e => e.addr === addr).length;
  if (knobs) out.push(`${knobs} knob, stick or slider setting${knobs > 1 ? 's' : ''}`);
  const counting = ['keys', 'views', 'leds'].reduce((n, k) => n + (map?.count?.[k] ?? []).filter(e => e.addr === addr).length, 0);
  if (counting) out.push('its part in keeping score');
  const lights2 = [...(map?.dmx?.keys ?? []), ...(map?.dmx?.level ? [map.dmx.level] : [])].filter(e => e.addr === addr || e.tile === addr).length;
  if (lights2) out.push(`${lights2} lighting key${lights2 > 1 ? 's' : ''} or slider${lights2 > 1 ? 's' : ''}`);
  if (['debounce', 'disp', 'heartbeat', 'sound'].some(k => map?.[k]?.[addr] !== undefined)) out.push('its own settings');
  return out;
}
