// The map's `dmx` section (PROTOCOL.md §20.7): keys that play scenes on a DMX
// tile, and a fader that is its brightness. Checked as firmware/core/map.c
// checks it, so the mock and a page refuse what the board would.
// Platform-free: no DOM. The client is only used through `dmxInfo`.

export const DMX_MAX_KEYS = 16;        // MAP_DMX_KEYS
export const DMX_MAX_HOLDS = 8;
export const FOG_HOLD = 0;             // the lighting app stores fog as hold 0
const ALL = 255;                       // DMX_SCENE_NONE: release every scene

const uint = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const plain = (o) => typeof o === 'object' && o !== null && !Array.isArray(o);
const only = (o, fields) => Object.keys(o).every(k => fields.includes(k));

/** `do` read into {op, n, cue}, or null when it is not one the board takes. */
export function parseDo(d) {
  if (d === 'blackout') return { op: 'blackout' };
  if (d === 'release') return { op: 'release', n: ALL };
  if (!plain(d)) return null;
  const ops = Object.keys(d).filter(k => k !== 'cue');
  if (ops.length !== 1 || !['go', 'next', 'back', 'release', 'hold'].includes(ops[0])) return null;
  const op = ops[0], n = d[op];
  if (!uint(n, 0, op === 'hold' ? DMX_MAX_HOLDS - 1 : 254)) return null;
  if ('cue' in d && (op !== 'go' || !uint(d.cue, 0, 254))) return null;
  return { op, n, ...(d.cue ? { cue: d.cue } : {}) };
}

/** map.c's rule for the section -> {err, addr, key} or {canonical} (undefined: no section). */
export function dmxCheck(dmx, tiles = []) {
  if (dmx === undefined) return {};
  const bad = (addr, key) => ({ err: 'dmx', ...(addr ? { addr, key: key ?? 0 } : {}) });
  if (!plain(dmx) || !only(dmx, ['keys', 'level'])) return bad();
  const there = (a) => tiles.find(t => t.addr === a && t.state !== 'cached');
  const keys = dmx.keys ?? [], out = {};
  if (!Array.isArray(keys) || keys.length > DMX_MAX_KEYS) return bad();
  const seen = new Set();
  for (const k of keys) {
    if (!plain(k) || !only(k, ['addr', 'key', 'tile', 'do'])) return bad();
    if (!uint(k.addr, 1, 31) || !uint(k.key, 0, 15) || !parseDo(k.do) || (k.tile !== undefined && !uint(k.tile, 1, 31))) return bad(k.addr, k.key);
    if (seen.has(`${k.addr},${k.key}`)) return bad(k.addr, k.key);
    seen.add(`${k.addr},${k.key}`);
    if (there(k.addr) && k.key >= (there(k.addr).keys ?? 0)) return bad(k.addr, k.key);
    if (k.tile && there(k.tile) && !there(k.tile).dmx) return bad(k.addr, k.key);
  }
  if (keys.length) out.keys = keys;
  if (dmx.level !== undefined) {
    const l = dmx.level;
    if (!plain(l) || !only(l, ['addr', 'axis', 'tile']) || !uint(l.addr, 1, 31) || !uint(l.axis, 0, 3)) return bad();
    if (l.tile !== undefined && !uint(l.tile, 1, 31)) return bad(l.addr);
    if (there(l.addr) && l.axis >= (there(l.addr).axes ?? 0)) return bad(l.addr);
    out.level = l;
  }
  return { canonical: Object.keys(out).length ? out : undefined };
}

/** The DMX tiles, in address order. */
export const dmxTiles = (tiles) => (tiles ?? []).filter(t => t.dmx).sort((a, b) => a.addr - b.addr);

/** What key (addr, key) does to the lights: {op, n, cue, tile}, or null. */
export function lightJob(map, addr, key) {
  const e = (map?.dmx?.keys ?? []).find(k => k.addr === addr && k.key === key);
  const d = e && parseDo(e.do);
  return d ? { ...d, ...(e.tile ? { tile: e.tile } : {}) } : null;
}
export const lightKeys = (map) => (map?.dmx?.keys ?? []).length;

const tidy = (m, dmx) => {
  if (!dmx.keys?.length) delete dmx.keys;
  if (Object.keys(dmx).length) m.dmx = dmx; else delete m.dmx;
  return m;
};

/** The map with key (addr, key) doing `job` ({op, n}, null for nothing) on DMX tile `tile`. Throws when all 16 are used. */
export function withLightJob(map, addr, key, job, tile) {
  const m = structuredClone(map ?? { v: 1, bind: [] }), dmx = { ...(m.dmx ?? {}) };
  const keys = [...(dmx.keys ?? [])], at = keys.findIndex(k => k.addr === addr && k.key === key);
  if (!job) { if (at >= 0) keys.splice(at, 1); }
  else {
    if (at < 0 && keys.length >= DMX_MAX_KEYS) throw new Error(`the board takes ${DMX_MAX_KEYS} lighting keys`);
    const todo = job.op === 'blackout' ? 'blackout' : job.op === 'release' && (job.n ?? ALL) === ALL ? 'release'
      : { [job.op]: job.n, ...(job.op === 'go' && job.cue ? { cue: job.cue } : {}) };
    const e = { addr, key, ...(tile ? { tile } : {}), do: todo };
    if (at >= 0) keys[at] = e; else keys.push(e);
    keys.sort((a, b) => a.addr - b.addr || a.key - b.key);
  }
  dmx.keys = keys;
  return tidy(m, dmx);
}

/** The map with fader tile `addr` (0 for none) as the brightness of DMX tile `tile`. */
export function withFader(map, addr, tile) {
  const m = structuredClone(map ?? { v: 1, bind: [] }), dmx = { ...(m.dmx ?? {}) };
  if (addr) dmx.level = { addr, axis: 0, ...(tile ? { tile } : {}) }; else delete dmx.level;
  return tidy(m, dmx);
}

/** A job in words; `sceneName(n)` is the scene's name, or '' for one that is not on the tile. */
export function lightText(job, sceneName = () => '') {
  if (!job) return '';
  const name = job.n === undefined ? '' : sceneName(job.n) || `Scene ${job.n} (not on the tile)`;
  switch (job.op) {
    case 'go': return job.cue ? `${name}, step ${job.cue + 1}` : name;
    case 'next': return `Next step of ${name}`;
    case 'back': return `Step back in ${name}`;
    case 'release': return job.n === ALL ? 'Freeze' : `Freeze ${name}`;
    case 'blackout': return 'Blackout';
    case 'hold': return job.n === FOG_HOLD ? 'Hold for fog' : `Hold ${job.n + 1} while pressed`;
    default: return '';
  }
}

/**
 * The scenes on DMX tile `addr`: [{n, name, cues, loop}], numbers with no name
 * left out (the lighting app leaves one where a scene was deleted). [] for a
 * tile with none. Its `fog` is true when the show has a hold for fog. The board asks the tile one scene at a time and says `busy`
 * while it has something else to wait for.
 */
export async function readScenes(client, addr, wait = (ms) => new Promise(r => setTimeout(r, ms))) {
  const out = Object.assign([], { fog: false });
  for (let n = 0, count = 1, tries = 0; n < count;) {
    let r;
    try { r = await client.dmxInfo(addr, n); } catch (e) {
      if (e.message === 'tile') return [];                       // the tile's word for "no show"
      if ((e.message === 'busy' || e.message === 'timeout') && ++tries < 20) { await wait(50); continue; }
      throw e;
    }
    tries = 0;
    count = r.scenes;
    if (r.fog) out.fog = true;
    if (r.name) out.push({ n, name: r.name, cues: r.cues, loop: !!r.loop });
    n++;
  }
  return out;
}
