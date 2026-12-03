// Before anything: plug in and connect. Web Serial needs a click to show its
// port list, so this cannot happen on load.
import { connectBoard, setStatus, render as rerender, isMock } from '../app.js';
import { SerialTransport } from '../../src/transport/serial.js';

export function render(root) {
  const supported = isMock || SerialTransport.supported();
  root.innerHTML = `
    <section class="gate">
      <h1>Set up your Button Board</h1>
      <p class="lead">Plug the main module into this computer with a USB cable, then connect.</p>
      ${supported ? `
      <div class="row">
        <button class="primary big" id="connect">Connect the board</button>
        ${isMock ? '<span class="muted">Running against the demo board</span>'
                 : '<a class="button big" href="?mock=1">Try the demo board</a>'}
      </div>` : `
      <p class="notice">This page needs Web Serial, which Chrome, Edge and Opera have on a desktop computer.
        Firefox, Safari and phones cannot talk to the board.</p>`}
      <div class="card note">
        <strong>Set up for FTC already?</strong>
        A board in Xbox pad mode does not show up in the list. Hold its CFG button while you plug it in, and it will.
      </div>
    </section>`;
  const b = root.querySelector('#connect');
  if (b) b.onclick = async () => {
    b.disabled = true;
    try { await connectBoard(); }
    catch (e) {
      // closing the port list without choosing is not a fault worth a red line
      setStatus(e.name === 'NotFoundError' ? '' : `Could not connect: ${e.message}`, 'fault');
      rerender();
    }
  };
}
