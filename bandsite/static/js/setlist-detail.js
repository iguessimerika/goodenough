// Setlist page: drag and drop between sets. Saving in the background comes from live.js.
(() => {
  'use strict';

  const { live } = window;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let sortables = [];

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
          live.say('Das Lied ist schon in diesem Set.');
          return;
        }
        if (event.from === event.to && event.oldDraggableIndex === event.newDraggableIndex) return;
        const section = item.closest('[data-live]');
        const data = new FormData();
        data.set('csrf_token', item.querySelector('[name=csrf_token]').value);
        data.set('set_id', event.to.dataset.setId);
        const next = nextSong(item);
        if (next) data.set('before_id', next.dataset.id);
        const saved = await live.save(section, item.querySelector('form').dataset.place, data);
        if (!saved) oldList.insertBefore(item, oldNext); // back to where it was
      },
    }));
  }
  setUpSorting();
  document.addEventListener('live:start', () => sortables.forEach((s) => s.option('disabled', true)));
  document.addEventListener('live:end', setUpSorting); // the lists may have been replaced

  // ------------------------------------------------------------ links to a section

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
