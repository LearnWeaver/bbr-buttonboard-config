// The site's firmware list (firmware/manifest.json), fetched once a visit
// and shared: the Firmware screen uses it, and the start screen and Your board
// use it to say when there is something to update.
import { render as rerender, state, lastLeds } from '../app.js';
import { tilesToUpdate, mainFirmware } from '../firmware.js';

// beside the page, so relative to it
export const FW = 'firmware/';

let manifest = null, err = '', loading = null;

/** The list, or null while it loads; the first call starts the load and redraws the screen when it lands. */
export function manifestNow() {
  if (!manifest && !loading) {
    loading = fetch(`${FW}manifest.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`the list of firmware answered ${r.status}`); return r.json(); })
      .then(m => { manifest = m; err = ''; }, e => { err = e.message; manifest = {}; })
      .finally(() => { loading = null; rerender(); });
  }
  return manifest;
}

export const manifestErr = () => err;

/**
 * A line saying what has newer firmware, linking to the Firmware screen, or ''
 * when nothing does (or the list has not arrived yet).
 */
export function updateNotice() {
  const m = manifestNow();
  if (!m || !state.hello) return '';
  const tiles = tilesToUpdate(state.tiles, m, state.hello.proto ?? 1, lastLeds).length;
  const main = !!mainFirmware(state.hello, m)?.newer;
  if (!tiles && !main) return '';
  const what = [main ? 'The main module' : '', tiles ? `${tiles} tile${tiles > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ');
  return `<p class="notice update"><span>${what} ${(main ? 1 : 0) + tiles > 1 ? 'have' : 'has'} newer firmware.</span><a class="button" href="#firmware">Update</a></p>`;
}
