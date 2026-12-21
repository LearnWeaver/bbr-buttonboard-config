// The Extras step's own bar: the robot extras, the panel designer, and the way past them.
export const extrasNav = (on) => `
  <nav class="extras" aria-label="Extras">
    <span class="muted small">Optional extras:</span>
    <a href="#pictures" class="${on === 'pictures' ? 'on' : ''}" ${on === 'pictures' ? 'aria-current="page"' : ''}>Pictures</a>
    <a href="#score" class="${on === 'score' ? 'on' : ''}" ${on === 'score' ? 'aria-current="page"' : ''}>Keep score</a>
    <a href="#scenes" class="${on === 'scenes' ? 'on' : ''}" ${on === 'scenes' ? 'aria-current="page"' : ''}>Scenes</a>
    <a href="#designer" class="${on === 'designer' ? 'on' : ''}" ${on === 'designer' ? 'aria-current="page"' : ''}>Panel designer</a>
    <a href="#save" class="skip">Skip extras</a>
  </nav>`;
