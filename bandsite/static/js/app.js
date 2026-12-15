// Member area: "are you sure?" questions, sticky header and the "Nach oben" button on the song and setlist pages.
(() => {
  'use strict';

  // <form data-confirm="…"> or <button data-confirm="…">. Names and titles belong in this attribute, not in an
  // inline confirm('…'): an apostrophe in the name would break that script and delete without asking.
  document.addEventListener('submit', (event) => {
    const button = event.submitter;
    const question = (button && button.dataset.confirm) || event.target.dataset.confirm;
    if (question && !window.confirm(question)) event.preventDefault();
  });

  const topbar = document.querySelector('.topbar');
  const toTop = document.getElementById('to-top');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // The header height changes when the tabs wrap; anchors use it so they don't land under the header.
  function measure() {
    if (topbar) document.documentElement.style.setProperty('--topbar-h', topbar.offsetHeight + 'px');
  }
  measure();
  if (topbar && 'ResizeObserver' in window) new ResizeObserver(measure).observe(topbar);

  // Keeps the button above the bar for selected songs when that bar is on screen.
  // Returns false when there is no room left between that bar and the header.
  function lift() {
    const bar = document.querySelector('.bulk-bar:not([hidden])');
    let px = 0;
    if (bar) {
      const r = bar.getBoundingClientRect();
      if (r.top < window.innerHeight && r.bottom > 0) px = Math.max(0, window.innerHeight - r.top);
    }
    toTop.style.setProperty('--to-top-lift', px + 'px');
    const headerBottom = topbar ? topbar.getBoundingClientRect().bottom : 0;
    return window.innerHeight - px - toTop.offsetHeight - 24 > headerBottom + 8;
  }

  let ticking = false;
  function update() {
    ticking = false;
    const y = window.scrollY;
    if (topbar) topbar.classList.toggle('is-scrolled', y > 4);
    if (toTop) {
      const far = y >= Math.max(400, window.innerHeight * 0.8);
      toTop.hidden = !(far && lift());
    }
  }
  function schedule() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  document.addEventListener('change', schedule); // selecting songs shows or hides the bulk bar
  update();

  if (toTop) {
    toTop.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      // Keyboard and screen reader users continue at the top of the page, not on the hidden button.
      const heading = document.querySelector('main h1');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    });
  }
})();
