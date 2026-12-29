// Which firmware each part of the board should run, from the site's own
// manifest (web/firmware/README.md, IMPLEMENTATION.md §79). Platform-free,
// so the tests run it against the same manifest the Firmware screen reads.
import { semverCmp } from '../src/util.js';

/**
 * The newest image for `tile` at protocol `proto`, and what to do with it:
 * {img, newer, state} where state is 'update', 'current', 'none' (no image
 * for this tile) or 'away' (not online, so not now). An RGB tile reports its
 * plain sibling's type, so the LED count has to match as well: the wrong
 * image drops a tile's LEDs or drives a pin a plain board never wired.
 */
export function tileFirmware(tile, manifest, proto = 1, lastLeds = null) {
  if (tile.state === 'boot') return stuckFirmware(tile, manifest, proto, lastLeds);
  const imgs = imagesFor(tile, manifest, proto);
  const img = imgs[0] ?? null;
  const newer = !!img && semverCmp(img.fw, tile.fw) > 0;
  const state = tile.state !== 'online' ? 'away' : !img ? 'none' : newer ? 'update' : 'current';
  return { img, newer, state };
}

/**
 * Every image this tile could run, newest first: its type, its LED count, the
 * board's protocol (a newer-protocol image is never offered, so a tile is not
 * put past its main module), and never a bench build for another bus speed
 * (`busDiv` other than 1: the tile could not answer on a default bus).
 */
export const imagesFor = (tile, manifest, proto = 1) => (manifest?.images ?? [])
  .filter(i => i.type === tile.type && i.proto === proto && (i.leds ?? 0) === (tile.leds ?? 0) && (i.busDiv ?? 1) === 1)
  .sort((a, b) => semverCmp(b.fw, a.fw));

/**
 * A tile an update left in its bootloader (state 'boot', PROTOCOL.md §7): it
 * has no application, so it keeps its address and type but reports 0 LEDs,
 * and an RGB tile given the plain image would lose its lights. `lastLeds` is
 * the count it reported while it ran, when known. State 'rescue' with the
 * newest image for that count; 'ask' with `choices`, one image per LED count
 * the site has for the type, when the count is unknown and it matters;
 * 'none' when there is no image for the type at all.
 */
function stuckFirmware(tile, manifest, proto, lastLeds) {
  if (lastLeds != null) {
    const img = imagesFor({ ...tile, leds: lastLeds }, manifest, proto)[0] ?? null;
    return { img, newer: !!img, state: img ? 'rescue' : 'none' };
  }
  const counts = [...new Set((manifest?.images ?? []).filter(i => i.type === tile.type).map(i => i.leds ?? 0))].sort((a, b) => b - a);
  const choices = counts.map(n => imagesFor({ ...tile, leds: n }, manifest, proto)[0]).filter(Boolean);
  if (choices.length === 1) return { img: choices[0], newer: true, state: 'rescue' };
  return choices.length ? { img: null, newer: true, state: 'ask', choices } : { img: null, newer: false, state: 'none' };
}

/** The tile's other versions, as [{img, rel}] with rel 'newer', 'same' or 'older' than what it runs. */
export const tileVersions = (tile, manifest, proto = 1) => imagesFor(tile, manifest, proto)
  .map(img => { const c = semverCmp(img.fw, tile.fw); return { img, rel: c > 0 ? 'newer' : c < 0 ? 'older' : 'same' }; });

/**
 * The main module versions the site may hold, newest first, as {fw, file}.
 * The manifest names only the latest; make_manifest.py names every one
 * `bb_main-<fw>.uf2`, and a release's tiles and main module share its
 * version, so the versions the tile images carry are candidates, and so are
 * `mains`, since a release may be the main module alone. The screen checks each file is there before offering it.
 */
export function mainVersions(manifest) {
  const fws = new Set((manifest?.images ?? []).map(i => i.fw));
  if (manifest?.main?.fw) fws.add(manifest.main.fw);
  for (const fw of manifest?.mains ?? []) fws.add(fw);
  return [...fws].sort((a, b) => semverCmp(b, a)).map(fw => ({ fw, file: `bb_main-${fw}.uf2` }));
}

/** The main module's release: {img, newer}, or null when the manifest has none. */
export function mainFirmware(hello, manifest) {
  const m = manifest?.main;
  if (!m || !hello?.fw) return null;
  return { img: m, newer: semverCmp(m.fw, hello.fw) > 0 };
}

/**
 * The release for a tile that updates over its own USB socket, not the bus
 * (dmx1, an RP2040): {img, newer}, or null when the site has none for it.
 */
export function usbFirmware(tile, manifest, proto = 1) {
  const m = Object.hasOwn(manifest?.uf2 ?? {}, tile.type) ? manifest.uf2[tile.type] : null;
  if (!m || m.proto !== proto || !tile.fw) return null;
  return { img: m, newer: semverCmp(m.fw, tile.fw) > 0 };
}

/** Tiles an "update everything" pass would flash, in chain order: a stuck one too, unless its LED count must be asked. */
export const tilesToUpdate = (tiles, manifest, proto, ledsOf = () => null) =>
  [...(tiles ?? [])].sort((a, b) => a.addr - b.addr)
    .filter(t => ['update', 'rescue'].includes(tileFirmware(t, manifest, proto, ledsOf(t)).state));

/**
 * What each tile last said it had, by its full UID: the LED count a stuck
 * tile can no longer report. `seen` is a stored record (or null), returned
 * updated with every running tile in `tiles`.
 */
export function rememberLeds(seen, tiles) {
  const out = { ...(seen ?? {}) };
  for (const t of tiles ?? []) if (t.state === 'online' && t.uidFull && Number.isInteger(t.leds)) out[t.uidFull] = t.leds;
  return out;
}

/** A tile the main module cannot name ("unknown", §5) needs newer main module firmware, not tile firmware. */
export const needsNewerMain = (tiles) => (tiles ?? []).some(t => t.type === 'unknown');
