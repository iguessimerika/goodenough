// Setlist page: drag and drop between sets, and forms that save without reloading the page.
//
// Every form inside a [data-live] section is sent in the background. The server answers with the normal
// page, and only that section is replaced from it. So the page works the same without this script.
(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const toast = document.getElementById('toast');
  let sortables = [];
  let busy = false;
  let toastTimer;

  function say(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
  }

  // ------------------------------------------------------------ saving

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
    sortables.forEach((s) => s.option('disabled', true));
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
      setUpSorting();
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

  // ------------------------------------------------------------ drag and drop

  const hasSong = (list, songId, except) =>
    [...list.children].some((li) => li !== except && li.dataset.songId === songId);

  // While dragging, the list also holds the floating copy of the song: that one doesn't count.
  function nextSong(item) {
    let next = item.nextElementSibling;
    while (next && next.dataset.id === item.dataset.id) next = next.nextElementSibling;
    return next;
  }

  function dropPoint(event) {
    const point = (event.changedTouches && event.changedTouches[0]) || event;
    return { x: point.clientX, y: point.clientY };
  }

  function setUpSorting() {
    sortables.forEach((s) => s.destroy());
    sortables = [];
    if (!window.Sortable) return;
    const lists = [...document.querySelectorAll('.set-songs.sortable')];
    document.documentElement.classList.add('can-drag');
    let origin = null;

    sortables = lists.map((list) => new window.Sortable(list, {
      handle: '.drag-handle',
      draggable: 'li',
      animation: reduceMotion.matches ? 0 : 150,
      // Same behaviour with mouse, finger and pen instead of the browser's own drag and drop.
      forceFallback: true,
      fallbackTolerance: 3,
      scrollSensitivity: 110, // starts scrolling before the song disappears under the sticky header
      scrollSpeed: 14,
      emptyInsertThreshold: 24,
      ghostClass: 'drag-slot',
      fallbackClass: 'drag-moving',
      group: {
        name: 'songs',
        put: (to, _from, item) => !hasSong(to.el, item.dataset.songId, item), // a set has each song once
      },
      onStart(event) {
        origin = { list: event.from, next: nextSong(event.item) };
        document.body.classList.add('is-dragging');
        lists.forEach((other) => {
          if (other !== event.from && hasSong(other, event.item.dataset.songId)) other.classList.add('is-blocked');
        });
      },
      async onEnd(event) {
        document.body.classList.remove('is-dragging');
        const { x, y } = dropPoint(event.originalEvent);
        const blocked = lists.some((other) => {
          const box = other.getBoundingClientRect();
          return other.classList.contains('is-blocked')
            && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
        });
        lists.forEach((other) => other.classList.remove('is-blocked'));
        const { item } = event;
        const { list: oldList, next: oldNext } = origin;
        if (blocked) { // dropped on a set that already has the song: nothing should move
          oldList.insertBefore(item, oldNext);
          say('Das Lied ist schon in diesem Set.');
          return;
        }
        if (event.from === event.to && event.oldDraggableIndex === event.newDraggableIndex) return;
        const section = item.closest('[data-live]');
        const data = new FormData();
        data.set('csrf_token', item.querySelector('[name=csrf_token]').value);
        data.set('set_id', event.to.dataset.setId);
        const next = nextSong(item);
        if (next) data.set('before_id', next.dataset.id);
        const saved = await save(section, item.querySelector('form').dataset.place, data);
        if (!saved) oldList.insertBefore(item, oldNext); // back to where it was
      },
    }));
  }
  setUpSorting();

  // ------------------------------------------------------------ small menus and links to a section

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

  function openLinkedSection() {
    const id = window.location.hash.slice(1);
    if (id !== 'checklist' && id !== 'retro') return;
    const section = document.getElementById(id);
    section.querySelector('details').open = true;
    section.scrollIntoView();
  }
  window.addEventListener('hashchange', openLinkedSection);
  openLinkedSection();
})();
