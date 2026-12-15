// Login and registration: an eye button next to every password field shows or hides what was typed.
// Without JavaScript the fields stay ordinary password fields and no button appears.
(() => {
  'use strict';

  const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
    + '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'
    + '<path class="slash" d="M4 20 20 4"/></svg>';

  document.querySelectorAll('input[type=password]').forEach((input) => {
    const label = input.labels[0] ? input.labels[0].textContent.trim() : 'Passwort';
    const wrap = document.createElement('div');
    wrap.className = 'password-field';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'password-toggle';
    button.innerHTML = EYE;
    button.setAttribute('aria-controls', input.id);

    function show(visible) {
      input.type = visible ? 'text' : 'password';
      button.classList.toggle('is-visible', visible);
      const text = `${label} ${visible ? 'verbergen' : 'anzeigen'}`;
      button.setAttribute('aria-label', text);
      button.title = text;
    }

    // Phones would otherwise capitalise or "correct" the password while it is visible.
    input.setAttribute('autocapitalize', 'none');
    input.setAttribute('autocorrect', 'off');
    input.spellcheck = false;

    const focused = document.activeElement === input;
    input.before(wrap);
    wrap.append(input, button);
    if (focused) input.focus();
    show(false);

    button.addEventListener('click', () => show(input.type === 'password'));
    // Hidden again before sending, so the browser treats it as a password and not as remembered text.
    if (input.form) input.form.addEventListener('submit', () => show(false));
  });
})();
