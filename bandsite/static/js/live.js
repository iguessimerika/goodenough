// Saves forms without reloading the page, shows short messages, and closes small menus.
//
// Every form inside a [data-live] element is sent in the background. The server answers with the normal
// page, and only that element (found by its id) is replaced from it. So pages work the same without this script.
(() => {
  'use strict';

  const toast = document.getElementById('toast');
  let busy = false;
  let toastTimer;

  function say(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
  }

  function replaceSection(section, fresh, focusId) {
    const wasOpen = new Map();
    section.querySelectorAll('details[id]').forEach((d) => wasOpen.set(d.id, d.open));
    section.innerHTML = fresh.innerHTML;
    section.querySelectorAll('details[id]').forEach((d) => {
      if (wasOpen.has(d.id)) d.open = wasOpen.get(d.id);
    });
    let target = focusId && document.getElementById(focusId);
    // An arrow button is disabled once the song is at the end: go on with its neighbour.
    if (target && target.disabled) target = target.parentElement.querySelector('button:not([disabled])');
    if (target) target.focus({ preventScroll: true });
  }

  // Returns true when the server answered and the section shows the saved state.
  async function save(section, url, data, focusId) {
    if (busy) return false;
    busy = true;
    section.setAttribute('aria-busy', 'true');
    document.dispatchEvent(new Event('live:start'));
    try {
      const response = await fetch(url, { method: 'POST', body: data, credentials: 'same-origin' });
      if (response.status >= 500) throw new Error('server');
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      const fresh = page.getElementById(section.id);
      if (!fresh) { // signed out, or someone else deleted it: show what the server has now
        window.location.reload();
        return true;
      }
      replaceSection(section, fresh, focusId);
      const messages = [...page.querySelectorAll('.flash')].map((m) => m.textContent.trim());
      if (messages.length) say(messages.join(' '));
      return true;
    } catch (_) {
      say('Nicht gespeichert. Prüf deine Verbindung und versuch es noch einmal.');
      return false;
    } finally {
      busy = false;
      section.removeAttribute('aria-busy');
      document.dispatchEvent(new Event('live:end'));
    }
  }

  document.addEventListener('submit', (event) => {
    const form = event.target;
    const button = event.submitter;
    const section = form.closest('[data-live]');
    if (!section || event.defaultPrevented) return; // app.js asked first and the answer was no
    event.preventDefault();
    const data = new FormData(form);
    if (button && button.name) data.set(button.name, button.value);
    const url = button && button.hasAttribute('formaction') ? button.formAction : form.action;
    save(section, url, data, form.dataset.focus || (document.activeElement && document.activeElement.id));
  });

  // <select data-reload="name">: shows the page for the chosen value (?name=…, "none" for the empty option).
  document.addEventListener('change', (event) => {
    const name = event.target.dataset.reload;
    if (!name) return;
    const url = new URL(window.location.href);
    url.searchParams.set(name, event.target.value || 'none');
    window.location.replace(url);
  });

  document.addEventListener('click', (event) => {
    document.querySelectorAll('details.menu[open]').forEach((menu) => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll('details.menu[open]').forEach((menu) => {
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  });

  window.live = { save, say };
})();
