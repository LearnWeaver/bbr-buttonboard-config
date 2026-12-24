// The robot extras, platform-free: Keep score (the map's `count` section,
// PROTOCOL.md §18) and the picture slots of a disp2 or screenkey1 (§14.9).
// The section itself is edited through web/src/count.js, so its checks and
// arithmetic are the ones the mock and the tests use.
import { withKey, withLights, withVar, withView, withCountCode, biobuzz, simpleTally, BIOBUZZ_JOBS, isCountEntry, countEntriesOf, nameOk,
         COUNT_MAX_VARS, COUNT_MAX_KEYS, COUNT_MAX_ACTIONS, COUNT_MAX_VIEWS, COUNT_MAX_LEDS } from '../src/count.js';
import { attrByte, inkPaperOf, ATTR_DOUBLE, NAMES as INK_NAMES } from '../src/dispattr.js';
import { bindsOf, textsOf, ledActionsOf, usedCodes, withBind, withoutBind, withText, withoutText, withLedAction, withoutLedAction,
         RUMBLE_CODE_MAX, MAP_JSON_MAX } from '../src/rumble.js';

export { BIOBUZZ_JOBS, nameOk, COUNT_MAX_VARS, COUNT_MAX_KEYS, COUNT_MAX_ACTIONS, COUNT_MAX_VIEWS, COUNT_MAX_LEDS };

const CAP_DISP_COLOR = 1 << 6;

/**
 * Text panels a counter view can go on: disp1, disp2, disp3, screenkey1, not
 * the seven-segment or LED-bar tiles. Display tiles first, the most lines
 * first (BIOBUZZ uses six), then screen keys, whose panel is a key's legend:
 * the first one is the one to suggest.
 */
export const textPanels = (tiles) => [...(tiles ?? [])]
  .filter(t => t.cols && t.rows && !t.seg && !t.ledbar)
  .sort((a, b) => ((a.keys ?? 0) > 0) - ((b.keys ?? 0) > 0) || b.rows - a.rows || a.addr - b.addr);

/** A seven-segment tile (§14.11) or an LED bar (§14.12): one row of digits or of LEDs. */
export const isSegTile = (t) => !!t?.seg;
export const isBarTile = (t) => !!t?.ledbar;

/**
 * Every tile a counter view can go on: the text panels as textPanels orders
 * them, then the seven-segment tiles, then the LED bars. count_step() draws a
 * view on any display tile; the digits and the bar just hold less.
 */
export const countPanels = (tiles) => [...textPanels(tiles),
  ...[...(tiles ?? [])].filter(t => t.cols && t.rows && isSegTile(t)).sort((a, b) => b.cols - a.cols || a.addr - b.addr),
  ...[...(tiles ?? [])].filter(t => t.cols && t.rows && isBarTile(t)).sort((a, b) => a.addr - b.addr)];

/** Tiles with a picture store: display tiles before screen keys, as textPanels. */
export const pictureTiles = (tiles) => [...(tiles ?? [])]
  .filter(t => (t.slots ?? 0) > 0 && t.pxW && t.pxH)
  .sort((a, b) => ((a.keys ?? 0) > 0) - ((b.keys ?? 0) > 0) || a.addr - b.addr);

export const isColourPanel = (t) => !!((t?.caps ?? 0) & CAP_DISP_COLOR);

// ---- starting from a game --------------------------------------------------

// The games Keep score can start from: the jobs a key does in each, in the order they are asked for.
export const GAMES = {
  biobuzz: { name: 'BIOBUZZ 2026-27', jobs: BIOBUZZ_JOBS,
    blurb: 'POLLEN and NECTAR fill a HIVE; TIP counts tips toward the ranking-point lines; the human player\'s NECTAR is counted too.' },
  simple: { name: 'A simple score', jobs: ['Add one', 'Undo'],
    blurb: 'One number, a key that adds one and a key that takes the last press back.' },
};

/**
 * The map with a game's counting set up on `keys` ({addr, key} per job, in
 * GAMES order) and shown on display `dispAddr` (0: none). `light` lets the
 * game light a key at a value, which needs an LED under it. Replaces any
 * counting the map had.
 */
export function startGame(map, game, keys, dispAddr, light, tile = null) {
  // the games' own views are laid out for a text panel; digits or a bar get withNewView's instead
  const small = isSegTile(tile) || isBarTile(tile);
  const m = game === 'biobuzz' ? biobuzz(map, keys, small ? 0 : dispAddr || 0, light)
    : simpleTally(map, keys[0], keys[1] ?? null, small ? 0 : dispAddr || 0);
  return small && dispAddr ? withNewView(m, dispAddr, tile) : m;
}

/** Counting from nothing: one counter, `score`, and nothing yet that changes or shows it. Replaces any counting. */
export const startEmpty = (map) => withVar(withoutCounting(map), 'score', { name: 'score' });

/** The map with no counting at all: the section and the codes that set it go. */
export function withoutCounting(map) {
  const m = structuredClone(map ?? { v: 1, bind: [] });
  delete m.count;
  m.rumble = (m.rumble ?? []).filter(e => !isCountEntry(e));
  return m;
}

// ---- what each key does, as sentences ----------------------------------------

/**
 * Every counting key as a job: {addr, key, undo, steps: [{op: 'add'|'set', n, var}], lights: [{var, at, rgb}]}.
 * Lights are the rules on the key's own LED (index = key, as §18.4 numbers them).
 */
export function jobsOf(map) {
  const c = map?.count ?? {};
  return (c.keys ?? []).map(k => ({
    addr: k.addr, key: k.key, undo: k.do === 'undo',
    steps: k.do === 'undo' ? [] : k.do.map(a => ('add' in a ? { op: 'add', n: a.n, var: a.add } : { op: 'set', n: a.n, var: a.set })),
    lights: (c.leds ?? []).filter(q => q.addr === k.addr && q.led === k.key).map(q => ({ var: q.var, at: q.at, rgb: q.rgb })),
  }));
}

/** The map with step `i` of the key's job changed to `n` (an add of 0 is kept: it is still a step). */
export function withStepAmount(map, addr, key, i, n) {
  const entry = (map?.count?.keys ?? []).find(k => k.addr === addr && k.key === key);
  if (!entry || entry.do === 'undo' || !entry.do[i]) return map;
  const doList = entry.do.map((a, j) => (j === i ? { ...a, n } : a));
  return withKey(map, addr, key, { addr, key, do: doList });
}

/** The map with light rule `i` of the key's LED reaching at `at` instead. */
export function withLightAt(map, addr, key, i, at) {
  const rules = jobsOf(map).find(j => j.addr === addr && j.key === key)?.lights ?? [];
  if (!rules[i]) return map;
  return withLights(map, addr, key, rules.map((q, j) => (j === i ? { ...q, at } : q)));
}

/**
 * The map with the job on key `from` moved to key `to`, with the lights on
 * its LED. Refused (map unchanged) when `to` already has a job.
 */
export function withJobMoved(map, from, to) {
  const c = map?.count ?? {};
  const entry = (c.keys ?? []).find(k => k.addr === from.addr && k.key === from.key);
  if (!entry || (c.keys ?? []).some(k => k.addr === to.addr && k.key === to.key)) return map;
  const lights = jobsOf(map).find(j => j.addr === from.addr && j.key === from.key).lights;
  let m = withKey(map, from.addr, from.key, null);
  m = withKey(m, to.addr, to.key, { ...entry, addr: to.addr, key: to.key });
  m = withLights(m, from.addr, from.key, []);
  return lights.length ? withLights(m, to.addr, to.key, lights) : m;
}

// ---- the robot's part ----------------------------------------------------------

/** What the robot does with the counts: {reads: [{var, trigger}], codes: [{code, reset, sets: [{var, n}]}]}. */
export function robotPart(map) {
  const reads = (map?.count?.vars ?? []).filter(v => v.trigger).map(v => ({ var: v.name, trigger: v.trigger }));
  const byCode = new Map();
  for (const e of countEntriesOf(map)) {
    const c = byCode.get(e.code) ?? { code: e.code, reset: false, sets: [] };
    if (e.count === 'reset') c.reset = true; else c.sets.push({ var: e.count, n: e.set });
    byCode.set(e.code, c);
  }
  return { reads, codes: [...byCode.values()].sort((a, b) => a.code - b.code) };
}

/** The chips a display row can take: each counter's value, and what is left to its goal when it has one. */
export function rowChips(map) {
  return (map?.count?.vars ?? []).flatMap(v => [
    { label: v.name, tok: `{${v.name}}` },
    ...(v.full ? [{ label: `${v.name} · left to goal`, tok: `{${v.name}:left}` }] : []),
  ]);
}

// ---- counting from nothing ----------------------------------------------------------
//
// Every edit goes through count.js (withVar, withKey, withView, withLights,
// withCountCode), whose names are map.c's: a counter is a `var`, a key's job
// its `do`. These only decide the starting values and keep within §18's caps.

const varsOf = (map) => map?.count?.vars ?? [];
const jobEntry = (map, addr, key) => (map?.count?.keys ?? []).find(k => k.addr === addr && k.key === key);

/** The map with a new counter, named `count`, `count2`, ... -> [map, name]; [map, ''] at the cap. */
export function withNewCounter(map) {
  const vs = varsOf(map);
  if (vs.length >= COUNT_MAX_VARS) return [map, ''];
  const taken = new Set(vs.map(v => v.name));
  let name = 'count', n = 1;
  while (taken.has(name)) name = `count${++n}`;
  return [withVar(map, name, { name }), name];
}

/**
 * The map with counter `name`'s `field` set ('name', 'init', 'max', 'full',
 * 'unit', 'trigger'; null removes an optional one). Refused (map unchanged)
 * when the result breaks a rule the board would: a bad or taken name, a start
 * past the stop, a goal past the stop.
 */
export function withCounterField(map, name, field, value) {
  const v = varsOf(map).find(x => x.name === name);
  if (!v) return map;
  const next = { ...v };
  if (value == null || value === '') delete next[field]; else next[field] = value;
  const max = next.max ?? 255;
  if (field === 'name' && (!nameOk(value) || (value !== name && varsOf(map).some(x => x.name === value)))) return map;
  if ((next.init ?? 0) > max || (next.full !== undefined && next.full > max)) return map;
  return withVar(map, name, next);
}

/** The map without counter `name`, and everything that named it (count.js removes the steps, rows, lights and codes). */
export const withoutCounter = (map, name) => withVar(map, name, null);

/** Which counter holds trigger 'lt' or 'rt' (§18.6), or a knob: '' when it is free for `name`. */
export function triggerHolder(map, tr, name) {
  const v = varsOf(map).find(x => x.trigger === tr && x.name !== name);
  if (v) return v.name;
  return (map?.enc ?? []).some(e => e.trigger === tr) ? 'a knob' : (map?.slider ?? []).some(e => e.trigger === tr) ? 'a slider' : '';
}

/** The map with key (addr, key) given a job: add 1 to the first counter. Refused when it has one, or at the cap. */
export function withNewJob(map, addr, key) {
  const vs = varsOf(map);
  if (!vs.length || jobEntry(map, addr, key) || (map?.count?.keys ?? []).length >= COUNT_MAX_KEYS) return map;
  return withKey(map, addr, key, { addr, key, do: [{ add: vs[0].name, n: 1 }] });
}

/** The map without the key's job, and the lights on its LED. */
export const withoutJob = (map, addr, key) => withLights(withKey(map, addr, key, null), addr, key, []);

/** The key's job as an undo key (true) or back to adding one to the first counter (false). */
export function withJobUndo(map, addr, key, undo) {
  if (!jobEntry(map, addr, key)) return map;
  return withKey(map, addr, key, { addr, key, do: undo ? 'undo' : [{ add: varsOf(map)[0].name, n: 1 }] });
}

/**
 * The map with step `i` of the key's job replaced by {op, var, n}, or removed
 * (null; the last step cannot go, remove the job instead). A counter may be in
 * a job once, so a step naming one another step has is refused; `put` is
 * clamped to the counter's stop.
 */
export function withJobStep(map, addr, key, i, step) {
  const e = jobEntry(map, addr, key);
  if (!e || e.do === 'undo') return map;
  const list = e.do.map(a => ({ ...a }));
  if (step == null) { if (list.length < 2) return map; list.splice(i, 1); }
  else {
    if (list.some((a, j) => j !== i && (a.add ?? a.set) === step.var)) return map;
    const v = varsOf(map).find(x => x.name === step.var);
    if (!v) return map;
    const n = step.op === 'set' ? Math.max(0, Math.min(v.max ?? 255, step.n)) : Math.max(-255, Math.min(255, step.n));
    list[i] = step.op === 'set' ? { set: step.var, n } : { add: step.var, n };
  }
  return withKey(map, addr, key, { addr, key, do: list });
}

/** The map with one more step on the key's job: add 1 to a counter it does not touch yet. Refused at four, or when none is left. */
export function withJobStepAdded(map, addr, key) {
  const e = jobEntry(map, addr, key);
  if (!e || e.do === 'undo' || e.do.length >= COUNT_MAX_ACTIONS) return map;
  const free = varsOf(map).find(v => !e.do.some(a => (a.add ?? a.set) === v.name));
  return free ? withKey(map, addr, key, { addr, key, do: [...e.do, { add: free.name, n: 1 }] }) : map;
}

/** The map with light rule `i` on the key's LED replaced by {var, at, rgb, fx?}, or removed (null). */
export function withJobLight(map, addr, key, i, rule) {
  const rules = jobsOf(map).find(j => j.addr === addr && j.key === key)?.lights ?? [];
  const next = rules.map(q => ({ ...q }));
  if (rule == null) next.splice(i, 1); else next[i] = rule;
  return withLights(map, addr, key, next);
}

/** The map with a light added to the key's LED: the first counter, from 1, yellow. Refused at the cap of light rules. */
export function withJobLightAdded(map, addr, key) {
  const all = map?.count?.leds ?? [];
  if (all.length >= COUNT_MAX_LEDS || !varsOf(map).length) return map;
  const rules = jobsOf(map).find(j => j.addr === addr && j.key === key)?.lights ?? [];
  const v = varsOf(map)[0];
  let at = 1;
  while (rules.some(q => q.var === v.name && q.at === at)) at++;
  return withLights(map, addr, key, [...rules, { var: v.name, at, rgb: 'FFFF00' }]);
}

/**
 * The map with counts shown on tile `addr`: on a text panel its first counter
 * on the first line, in tall letters; on digits the first counter's number
 * alone; on an LED bar the first counter with a goal, filling toward it.
 * Refused at the cap, and on a bar when no counter has a goal.
 */
export function withNewView(map, addr, tile = null) {
  const views = map?.count?.views ?? [];
  const v = varsOf(map)[0];
  if (!v || views.length >= COUNT_MAX_VIEWS || views.some(w => w.addr === addr)) return map;
  if (isBarTile(tile)) { const g = varsOf(map).find(x => x.full); return g ? withView(map, addr, { bar: g.name }) : map; }
  if (isSegTile(tile)) return withView(map, addr, { rows: [`{${v.name}}`] });
  return withView(map, addr, { rows: [`${v.name.toUpperCase()} {${v.name}}`], attrs: [2] });
}

export const withoutView = (map, addr) => withView(map, addr, null);

/**
 * The view on `addr` with a fill bar for counter `name` on line `row`, or no
 * bar (name null). Needs a counter with a goal (§18.4); the bar's line must
 * be empty, so a line with words on it is refused.
 */
export function withViewBar(map, addr, name, row = 0) {
  const w = (map?.count?.views ?? []).find(x => x.addr === addr);
  if (!w) return map;
  const { bar, row: _r, col, width, ...rest } = w;
  if (name == null) return rest.rows?.some(Boolean) ? withView(map, addr, rest) : map;
  const v = varsOf(map).find(x => x.name === name);
  if (!v?.full || rest.rows?.[row]) return map;
  return withView(map, addr, { ...rest, bar: name, ...(row ? { row } : {}) });
}

/** The map with code `code` doing {reset, sets: [{var, n}]} to the counters, or nothing to them (both empty). */
export const withCountCodeDoes = (map, code, reset, sets) =>
  withCountCode(map, code, [...(reset ? [{ count: 'reset' }] : []), ...sets.map(s => ({ count: s.var, set: s.n }))]);

// ---- pictures ---------------------------------------------------------------------

/** The robot codes that show slot `slot` of tile `addr` (§8.8's legend bindings). */
export const codesShowing = (map, addr, slot) => bindsOf(map).filter(e => e.addr === addr && e.slot === slot).map(e => e.code);

/** The lowest empty slot by `info` (slot -> {empty}), or -1. Unknown slots count as empty only when nothing is known. */
export function firstEmpty(info, count) {
  for (let n = 0; n < count; n++) if (info.get(n)?.empty) return n;
  return -1;
}

/** Words for a slot's size and format. */
export const slotWords = (i) => (!i ? 'not checked' : i.empty ? 'empty'
  : `${i.fmt === 'rgb565' ? 'Full colour' : 'Two colours'} · ${(i.len / 1024).toFixed(i.len < 10240 ? 1 : 0)} KB`);

// ---- scenes: what one robot code does to the whole panel (§8.8) --------------
//
// A scene is a code, 1-15: the picture it puts on a display, the words it
// writes on others, the colours it gives keys. The map has no names for
// them, so the screen keeps a name per code in the browser; the code is
// what is real.

/** Codes that are scenes: a picture, words or a key colour. Codes that only set counters are Keep score's. */
export function sceneCodes(map) {
  const codes = new Set([...bindsOf(map), ...textsOf(map), ...ledActionsOf(map)].map(e => e.code));
  return [...codes].sort((a, b) => a - b);
}

/** Codes Keep score uses, so a new scene does not take one. */
export const countCodes = (map) => [...new Set(countEntriesOf(map).map(e => e.code))].sort((a, b) => a - b);

/** The lowest code nothing uses, or 0 when all fifteen are taken. */
export function nextSceneCode(map) {
  const used = new Set(usedCodes(map));
  for (let c = 1; c <= RUMBLE_CODE_MAX; c++) if (!used.has(c)) return c;
  return 0;
}

/** What code `code` does: {picture: {addr, slot}|null, texts: [{addr, rows, attrs}], lights: [{btn}|{addr, led}, rgb, fx]}. */
export function sceneOf(map, code) {
  const b = bindsOf(map).find(e => e.code === code);
  return {
    picture: b ? { addr: b.addr, slot: b.slot } : null,
    texts: textsOf(map, { code }).map(e => ({ addr: e.addr, rows: e.rows, attrs: e.attrs ?? e.rows.map(() => 0) })),
    lights: ledActionsOf(map, { code }).map(e => ({ ...('btn' in e ? { btn: e.btn } : { addr: e.addr, led: e.led }), rgb: e.rgb, fx: e.fx ?? 'solid' })),
  };
}

const withRumble = (map, fn) => { const m = structuredClone(map ?? { v: 1, bind: [] }); m.rumble = fn(m.rumble ?? []); if (!m.rumble.length) delete m.rumble; return m; };

/** The scene shows picture `slot` on tile `addr`, or no picture (slot null). One picture a code: §8.8. Words on that tile go. */
export const withScenePicture = (map, code, addr, slot) =>
  withRumble(map, l => (slot == null ? withoutBind(l, code) : withBind(l, code, addr, slot)));

/** The scene writes `rows` (with `attrs`) on tile `addr`, or nothing there (rows null). A picture on that tile goes. */
export const withSceneText = (map, code, addr, rows, attrs = []) =>
  withRumble(map, l => (rows == null || !rows.some(Boolean) ? withoutText(l, code, addr) : withText(l, code, addr, rows, attrs)));

/** The scene lights `target` ({btn} or {addr, led}) `rgb` with `fx`, or leaves it its usual colour (rgb null). */
export const withSceneLight = (map, code, target, rgb, fx = 'solid') =>
  withRumble(map, l => (rgb == null ? withoutLedAction(l, code, target.btn ?? target) : withLedAction(l, code, target.btn ?? target, rgb, fx)));

/** The map with nothing on code `code` but what sets counters. */
export function withoutScene(map, code) {
  let m = map;
  const s = sceneOf(map, code);
  if (s.picture) m = withScenePicture(m, code, s.picture.addr, null);
  for (const t of s.texts) m = withSceneText(m, code, t.addr, null);
  for (const q of s.lights) m = withSceneLight(m, code, q, null);
  return m;
}

/** A Java constant for a scene's name: "Intake" -> SCENE_INTAKE. */
export function sceneConst(name, code) {
  const w = String(name ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return w ? `SCENE_${/^[0-9]/.test(w) ? '_' : ''}${w}` : `SCENE_${code}`;
}

/** How much of the board's map store the map takes, 0..1 (§9.5's MAP_JSON_MAX). Messages are what fill it. */
export const mapRoom = (map) => JSON.stringify(map ?? {}).length / MAP_JSON_MAX;

// ---- a line's look on a display (§14.7) -------------------------------------
//
// One ATTR byte a line: letter and background colour from the panel's eight,
// and double height. A mono panel refuses every colour bit, so it is offered
// white on black and black on white only, which need none.

export { INK_NAMES };

/** A line's look from its ATTR: {ink, paper, tall}, colours by name. */
export const lineLook = (attr) => ({ ...inkPaperOf(attr ?? 0), tall: !!((attr ?? 0) & ATTR_DOUBLE) });

/** The ATTR for a look, or null for black on black, which cannot be drawn. */
export function lineAttr({ ink = 'white', paper = 'black', tall = false } = {}) {
  try { return attrByte({ ink, paper, double: tall }); } catch { return null; }
}
