// Keywords page: change the order of a keyword's values by dragging, or with the arrow keys on the handle.
// Saving in the background comes from live.js.
(() => {
  'use strict';

  const { live } = window;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let sortables = [];

  // While dragging, the list also holds the floating copy of the value: that one doesn't count.
  function nextValue(item) {
    let next = item.nextElementSibling;
    while (next && next.dataset.id === item.dataset.id) next = next.nextElementSibling;
    return next;
  }

  // The item is already at its new place on the page; puts it back if saving fails.
  async function savePlace(item, oldNext, focusId) {
    const list = item.parentElement;
    const data = new FormData();
    data.set('csrf_token', item.querySelector('[name=csrf_token]').value);
    const next = nextValue(item);
    if (next) data.set('before_id', next.dataset.id);
    const saved = await live.save(item.closest('[data-live]'), item.dataset.place, data, focusId);
    if (!saved) list.insertBefore(item, oldNext);
  }

  function setUpSorting() {
    sortables.forEach((s) => s.destroy());
    sortables = [];
    if (!window.Sortable) return;
    document.documentElement.classList.add('can-drag');
    let oldNext = null;
    sortables = [...document.querySelectorAll('.kw-sortable')].map((list) => new window.Sortable(list, {
      handle: '.drag-handle',
      draggable: 'li',
      animation: reduceMotion.matches ? 0 : 150,
      // Same behaviour with mouse, finger and pen instead of the browser's own drag and drop.
      forceFallback: true,
      fallbackTolerance: 3,
      ghostClass: 'drag-slot',
      fallbackClass: 'drag-moving',
      onStart(event) {
        oldNext = nextValue(event.item);
        document.body.classList.add('is-dragging');
      },
      onEnd(event) {
        document.body.classList.remove('is-dragging');
        if (event.oldDraggableIndex !== event.newDraggableIndex) savePlace(event.item, oldNext);
      },
    }));
  }
  setUpSorting();
  document.addEventListener('live:start', () => sortables.forEach((s) => s.option('disabled', true)));
  document.addEventListener('live:end', setUpSorting); // the list may have been replaced

  document.addEventListener('keydown', (event) => {
    const handle = event.target.closest('.kw-sortable .drag-handle');
    if (!handle || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    if (handle.closest('[aria-busy]')) return; // still saving the last step
    const item = handle.closest('li');
    const neighbour = event.key === 'ArrowLeft' ? item.previousElementSibling : item.nextElementSibling;
    if (!neighbour) return;
    const oldNext = item.nextElementSibling;
    if (event.key === 'ArrowLeft') neighbour.before(item);
    else neighbour.after(item);
    savePlace(item, oldNext, handle.id);
  });
})();
