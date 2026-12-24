// 3 · Save, and replug when the board is changing what it is. The USB mode
// (§8.3) only changes on replug, so the replug step shows only then; FTC's
// xinput also takes away the config port this page talks over, and says so
// before it happens.
import { state, setStatus, render as rerender, refreshMap } from '../app.js';
import { SETUPS, tileTitle, keysOf, btnOfKey, keyActionOf, knobActions, inputTiles, setupOfHello, keyMidiOf, knobMidiOf, setupWords } from '../model.js';
import { midiText } from '../../src/midi.js';
import { faderTiles, sliderAt, sliderMidiOf } from '../../src/slider.js';
import { actionText } from '../../src/desk.js';
import { slotOf } from '../../src/xpad.js';
import { esc } from '../ui.js';
import { lightJob } from '../../src/dmx.js';
import { jobWords } from './lighting.js';

let step = 'review';

// every visit starts at the review, whatever the last one ended on
export function enter() { step = 'review'; }

const WHAT = { desk: 'a keyboard and mouse', xinput: 'an Xbox pad', frc: 'an FRC joystick', sim: 'a game controller', midi: 'a MIDI device' };

function summary(setup) {
  const rows = [];
  if (setup === 'media') {
    for (const { addr, key } of keysOf(state.tiles)) rows.push([`${tileTitle(state.map, addr)} · key ${key + 1}`, actionText(keyActionOf(state.map, addr, key))]);
    for (const t of inputTiles(state.tiles)) for (let i = 0; i < (t.enc ?? 0); i++) {
      const [u, d] = knobActions(state.map, t.addr, i);
      if (u || d) rows.push([`${tileTitle(state.map, t.addr)} · turning knob ${i + 1}`, `${actionText(u)} / ${actionText(d)}`]);
    }
  } else if (setup === 'midi') {
    for (const { addr, key } of keysOf(state.tiles)) rows.push([`${tileTitle(state.map, addr)} · key ${key + 1}`, midiText(keyMidiOf(state.map, addr, key))]);
    for (const t of inputTiles(state.tiles)) for (let i = 0; i < (t.enc ?? 0); i++) {
      const v = knobMidiOf(state.map, t.addr, i);
      if (v) rows.push([`${tileTitle(state.map, t.addr)} · turning knob ${i + 1}`, `${midiText(v)}, relative`]);
    }
    for (const t of faderTiles(state.tiles)) rows.push([`${tileTitle(state.map, t.addr)} · moving the slider`, midiText(sliderMidiOf(state.map, t.addr))]);
  } else if (setup === 'ftc' || setup === 'frc') {
    for (const { addr, key } of keysOf(state.tiles)) {
      const b = btnOfKey(state.map, addr, key);
      rows.push([`${tileTitle(state.map, addr)} · key ${key + 1}`, b ? (setup === 'ftc' ? slotOf(b) : `Button ${b}`) : 'no button']);
    }
  } else {
    rows.push(['Buttons', 'numbered along the chain']);
  }
  if (['ftc', 'frc', 'sim'].includes(setup)) for (const t of faderTiles(state.tiles)) {
    const s = sliderAt(state.map, t.addr);
    const v = setup === 'ftc' ? { lt: 'Left trigger', rt: 'Right trigger' }[s?.trigger] : s?.axis && (setup === 'sim' || s.axis <= 4) ? `Axis ${s.axis}` : '';
    rows.push([`${tileTitle(state.map, t.addr)} · moving the slider`, v || 'nothing']);
  }
  for (const { addr, key } of state.map?.dmx?.keys ?? []) rows.push([`${tileTitle(state.map, addr)} · key ${key + 1}, lights`, jobWords(lightJob(state.map, addr, key))]);
  if (state.map?.dmx?.level) rows.push([`${tileTitle(state.map, state.map.dmx.level.addr)}, lights`, 'Brightness']);
  return rows;
}

export function render(root) {
  const setup = state.setup ?? setupOfHello(state.hello) ?? 'frc';
  const target = SETUPS[setup]?.usb ?? 'frc';
  const was = state.hello.usbSaved ?? state.hello.usb;
  const change = was !== target;

  if (step === 'review') root.innerHTML = `
    <section class="narrow">
      <h1>Ready to save your ${esc(setupWords(setup))}</h1>
      <p class="lead">Here is what will be written to the board.</p>
      <div class="card list">
        ${summary(setup).map(([k, v]) => `<div class="list-row"><span class="grow muted">${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}
        <div class="list-row"><span class="grow muted">The board shows up as</span><strong>${WHAT[target]}</strong></div>
      </div>
      ${change ? `<p class="notice">Right now this board is ${WHAT[was] ?? was}. It becomes ${WHAT[target]} once you unplug it and plug it back in; we walk you through it.</p>` : ''}
      ${target === 'xinput' && change ? `<p class="notice"><strong>After that this page cannot reach the board.</strong> As an Xbox pad it has no config port. To change it again, hold the CFG button while you plug it in.</p>` : ''}
      <div class="foot">
        <a href="#${setup.startsWith('stick') ? 'stick' : setup === 'ftc' || setup === 'frc' ? 'scenes' : setup}">Back to editing</a>
        <button class="primary big" id="save">Save to the board</button>
      </div>
    </section>`;

  if (step === 'replug') root.innerHTML = `
    <section class="narrow center">
      <span class="chip ok"><span class="dot"></span>Saved on the board</span>
      <h1>Now unplug it and plug it back in</h1>
      <p class="lead">The board decides whether it is a keyboard, a gamepad, a joystick or a MIDI device at the moment it is plugged in. You only do this when it changes.</p>
      ${target === 'xinput' ? '<p class="muted">It will not come back to this page: that is expected for an Xbox pad. Test it in the FTC Driver Station.</p>'
        : '<p class="muted">Then connect again to check it, or just close this page: the board keeps its setup without it.</p>'}
      <button class="primary big" id="done">I have plugged it back in</button>
    </section>`;

  if (step === 'done') root.innerHTML = `
    <section class="narrow center">
      <span class="tick" aria-hidden="true"></span>
      <h1>It is ${WHAT[target]} now</h1>
      <p class="lead">Try a key to check. You can close this page; the board keeps its setup without it.</p>
      <div class="row"><a class="button big" href="#choose" id="again">Change something</a></div>
    </section>`;

  root.onclick = async (e) => {
    const el = e.target.closest('#save,#done,#again');
    if (!el) return;
    if (el.id === 'again') return;
    if (el.id === 'done') { step = 'done'; return rerender(); }
    el.disabled = true;
    try {
      if (change) await state.client.usb(target);
      await state.client.save();
      state.hello = await state.client.hello();
      await refreshMap();
      setStatus('Saved');
      step = change ? 'replug' : 'done';
    } catch (err) {
      setStatus(err.message === 'args' ? `This board's firmware has no ${target} mode: update the main module first, from Your board's Firmware page` : `Save failed: ${err.message}`, 'fault');
    }
    rerender();
  };
}

