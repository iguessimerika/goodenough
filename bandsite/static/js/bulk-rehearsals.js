// Rehearsal overview: select several rehearsals and say yes or no to all of them at once.
(() => {
  'use strict';

  const form = document.getElementById('bulk-form');
  if (!form) return;
  const boxes = Array.from(document.querySelectorAll('input[name="rehearsal_ids"][form="bulk-form"]'));
  const all = document.getElementById('bulk-all');
  const count = document.getElementById('bulk-count');
  const no = document.getElementById('bulk-no');

  function update() {
    const selected = boxes.filter((b) => b.checked);
    form.hidden = selected.length === 0;
    count.textContent = selected.length === 1 ? '1 Probe ausgewählt' : selected.length + ' Proben ausgewählt';
    all.checked = selected.length === boxes.length;
    all.indeterminate = selected.length > 0 && selected.length < boxes.length;
    boxes.forEach((b) => b.closest('.rehearsal').classList.toggle('is-selected', b.checked));

    // app.js asks this question before the form is sent.
    const late = selected.filter((b) => b.dataset.late).map((b) => b.dataset.late);
    if (late.length) {
      no.dataset.confirm = `Für ${late.join(', ')} ist die Frist schon vorbei. Wenn du jetzt absagst, bringst du nächstes Mal Essen mit. Trotzdem absagen?`;
    } else {
      delete no.dataset.confirm;
    }
  }

  function selectAll(checked) {
    boxes.forEach((b) => { b.checked = checked; });
    update();
  }

  boxes.forEach((b) => b.addEventListener('change', update));
  all.addEventListener('change', () => selectAll(all.checked));
  document.getElementById('bulk-clear').addEventListener('click', () => selectAll(false));
  window.addEventListener('pageshow', update); // the browser may restore ticks when you come back
  update();
})();
