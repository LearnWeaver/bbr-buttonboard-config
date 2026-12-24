// 1 · What are you building? Five setups; picking one says what the board
// becomes and whether these tiles suit it, and Continue gives it a start so
// it works before anyone touches a key.
import { state, go, pushMap } from '../app.js';
import { SETUPS, keysOf, inputTiles, mediaStart, midiStart, numberUnbound, simStart, stickStart, PAD_BUTTONS, BTN_MAX, setupOfHello, setupWords } from '../model.js';
import { geom } from '../../src/tilegeom.js';
import { SIM_BUTTONS } from '../../src/sim.js';
import { esc } from '../ui.js';
import { updateNotice } from './fwlist.js';

const ICONS = {
  media: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>',
  robot: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V4"/><circle cx="9" cy="13" r="1.2"/><circle cx="15" cy="13" r="1.2"/><path d="M9.5 16.5h5"/>',
  sim: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M3.8 10.5h6"/><path d="M14.2 10.5h6"/><path d="M12 14.2v6"/>',
  midi: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v8"/><path d="M12 5v8"/><path d="M16 5v8"/><path d="M8 13v6"/><path d="M12 13v6"/><path d="M16 13v6"/>',
  stick: '<path d="M7 20h10"/><path d="M9 20l1-6h4l1 6"/><path d="M12 14V7"/><circle cx="12" cy="5" r="2.5"/>',
};

const CARDS = [
  ['media', 'Media pad', 'Volume knob, play and pause, shortcuts for your computer. Plugs in like a keyboard.', 'Windows · macOS · Linux · ChromeOS'],
  ['robot', 'Robot gamepad', 'A driver panel for FRC or FTC. Keys become controller buttons the Driver Station reads.', 'FRC Driver Station · FTC Driver Hub'],
  ['sim', 'Sim rig', 'A button box for racing or flight sims. Up to 128 buttons, toggles and knobs.', 'Any game with a controller menu'],
  ['stick', 'Joystick', 'A stick tile with buttons around it, for PC games or for driving a robot.', 'PC games · FRC Driver Station'],
  ['midi', 'MIDI controller', 'Pads that play notes and knobs that move controls in your music program. Keys light when the program sends their note back.', 'Ableton · Logic · FL Studio · GarageBand · any MIDI program'],
];

// what the side panel shows for each pick
let pick = null, robotKind = null;

const cardOf = (setup) => (setup === 'ftc' || setup === 'frc' ? 'robot' : setup);

function verdict(p, kind) {
  const keys = keysOf(state.tiles).length;
  const knobs = inputTiles(state.tiles).reduce((n, t) => n + (t.enc ?? 0), 0);
  const sticks = state.tiles.filter(t => t.type === 'stick1').length;
  const warn = [];
  if (!keys && p !== 'stick') warn.push('No tiles with keys are plugged in yet. You can still choose; the keys show up when you plug a tile in.');
  if (p === 'robot' && kind === 'ftc' && keys > PAD_BUTTONS.length)
    warn.push(`For FTC this is a lot of keys: an Xbox pad has ${PAD_BUTTONS.length} buttons a key can press, so ${keys - PAD_BUTTONS.length} of your ${keys} keys would share one. FRC numbers up to ${BTN_MAX}.`);
  if (p === 'robot' && kind === 'frc' && keys > BTN_MAX) warn.push(`FRC has ${BTN_MAX} buttons, so ${keys - BTN_MAX} keys would share one.`);
  if (p === 'sim' && keys + 2 * knobs > SIM_BUTTONS) warn.push(`Past button ${SIM_BUTTONS} keys send nothing in a sim.`);
  if (p === 'midi' && keys > BTN_MAX) warn.push(`A MIDI controller has ${BTN_MAX} buttons, so ${keys - BTN_MAX} keys would send nothing.`);
  if (p === 'stick' && !sticks) warn.push('No stick tile is plugged in. Plug a stick1 into the chain to use this setup.');
  const what = {
    media: 'The board shows up as a keyboard and mouse. Each key sends a media key or a shortcut, and a knob turns the volume.',
    robot: kind === 'ftc' ? 'The board is an Xbox controller to the FTC Driver Station. Each key is a controller button.'
                          : 'The board is a joystick with numbered buttons to the FRC Driver Station.',
    sim: 'The board is a game controller with up to 128 buttons. Games number them for you, so most rigs need no setup.',
    stick: 'A stick tile gives two axes, and the keys around it are buttons.',
    midi: 'The board is a MIDI device to your computer, with no driver. Each key sends a note, a controller or a program change, and each knob a controller.',
  }[p];
  const start = {
    media: 'We start the first keys on play/pause, next, previous and mute, and a knob on volume. Change any of them next.',
    robot: 'Every key gets a button straight away, numbered along the chain. You then change the few you care about.',
    sim: 'Every key already has its number. Next you can make switches into toggles.',
    stick: 'Next you check the stick and its buttons.',
    midi: 'We start the keys on notes from 36 upward, the General MIDI kick drum and where most drum pads start, and each knob on its own controller. Change any of them next.',
  }[p];
  return { what, start, warn };
}

export function render(root) {
  if (pick == null) { pick = cardOf(state.setup) ?? 'media'; robotKind = state.setup === 'frc' ? 'frc' : 'ftc'; }
  const now = setupOfHello(state.hello);
  const v = verdict(pick, robotKind);
  const tiles = [...state.tiles].sort((a, b) => a.addr - b.addr);
  root.innerHTML = `
    ${updateNotice()}
    <section class="intro">
      <h1>What are you building?</h1>
      <p class="lead">Pick the one that sounds like your project. We set the board up for it, and you only see the options that matter. Nothing is kept until you save.</p>
    </section>
    <div class="split">
      <div class="cards">
        ${CARDS.map(([id, name, blurb, where]) => `
        <button class="card setup ${pick === id ? 'sel' : ''}" data-pick="${id}" aria-pressed="${pick === id}">
          <span class="icon ${id}"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[id]}</svg></span>
          <span class="setup-name">${name}</span>
          <span class="setup-blurb">${blurb}</span>
          <span class="setup-where">${where}${now && cardOf(now) === id ? ' · <strong>this board now</strong>' : ''}</span>
        </button>`).join('')}
      </div>
      <aside class="card panel">
        <button class="primary big" id="go">Set up my ${pick === 'robot' ? 'gamepad' : esc(setupWords(pick))}</button>
        <span class="eyebrow">You picked</span>
        <h2>${pick === 'robot' ? 'Robot gamepad' : esc(SETUPS[pick].name)}</h2>
        ${pick === 'robot' ? `
        <div class="seg" role="radiogroup" aria-label="Competition">
          <button role="radio" aria-checked="${robotKind === 'ftc'}" class="${robotKind === 'ftc' ? 'on' : ''}" data-kind="ftc"><strong>FTC</strong><small>An Xbox pad</small></button>
          <button role="radio" aria-checked="${robotKind === 'frc'}" class="${robotKind === 'frc' ? 'on' : ''}" data-kind="frc"><strong>FRC</strong><small>A joystick</small></button>
        </div>` : ''}
        <p>${v.what}</p>
        <div>
          <span class="label">Your tiles</span>
          <div class="chips">${tiles.length ? tiles.map(t => `<span class="chip ${t.keys || t.enc ? 'blue' : ''}">${esc(geom(t).name)}</span>`).join('') : '<span class="muted small">none yet</span>'}</div>
        </div>
        ${v.warn.map(w => `<p class="notice small">${esc(w)}</p>`).join('')}
        <p class="muted small">${v.start}</p>
      </aside>
    </div>`;

  root.onclick = async (e) => {
    const el = e.target.closest('[data-pick],[data-kind],#go');
    if (!el) return;
    if (el.dataset.pick) { pick = el.dataset.pick; return render(root); }
    if (el.dataset.kind) { robotKind = el.dataset.kind; return render(root); }
    const setup = pick === 'robot' ? robotKind : pick;
    state.setup = setup;
    const start = setup === 'media' ? (m) => mediaStart(m, state.tiles)
                : setup === 'ftc' || setup === 'frc' ? (m) => numberUnbound(m, state.tiles)
                : setup === 'sim' ? (m) => simStart(m, state.tiles)
                : setup === 'stick' ? (m) => stickStart(m, state.tiles)
                : setup === 'midi' ? (m) => midiStart(m, state.tiles) : null;
    if (start) await pushMap(start);
    go(setup);
  };
}
