// songr: one suggested song after another. Swipe the card, press a half of the screen or use the arrow keys.
(() => {
  'use strict';

  const root = document.getElementById('songr');
  const songs = JSON.parse(document.getElementById('songr-data').textContent);
  if (!songs.length) return;

  const $ = (id) => document.getElementById('songr-' + id);
  const card = $('card');
  const noteField = $('note');
  const undoButton = $('undo');
  const toast = document.getElementById('toast');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const SWIPE = 110; // pixels until a swipe counts
  const log = [];    // one entry per decided song: { decision, phase, note, previous, noteId, foreign }
  let current = 0;
  let busy = false;
  let toastTimer;

  function say(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  // ------------------------------------------------------------ what is on screen

  function showVideo(song) {
    if (!song.video) {
      const link = element('a', 'Auf YouTube suchen');
      link.href = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(song.artist + ' ' + song.title);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const text = element('p', 'Für dieses Lied ist kein Video eingetragen. ');
      text.append(link);
      $('video').replaceChildren(text);
      return;
    }
    // A new iframe every time: changing its src would fill the browser's back button.
    const frame = document.createElement('iframe');
    frame.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(song.video) + '?rel=0&playsinline=1';
    frame.title = 'YouTube-Video: ' + song.title;
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    $('video').replaceChildren(frame);
  }

  function showEnd() {
    $('video').replaceChildren(); // stops the music
    $('log').replaceChildren(...log.map((entry, i) => {
      const item = element('li');
      const text = element('div');
      const link = element('a', songs[i].title);
      link.href = songs[i].url;
      text.append(link, element('p', entry.note || songs[i].artist));
      item.append(text, element('span', entry.phase, 'songr-phase' + (entry.decision === 'yes' && !entry.foreign ? ' is-yes' : '')));
      return item;
    }));
  }

  function show() {
    const done = current >= songs.length;
    card.hidden = $('halves').hidden = $('progress').hidden = done;
    $('end').hidden = !done;
    root.classList.toggle('is-done', done);
    const last = log[log.length - 1];
    undoButton.disabled = !last || last.foreign;
    const next = songs.slice(current + 1, current + 5);
    $('next').hidden = !next.length;
    $('next-list').replaceChildren(...next.map((song) => {
      const item = element('li');
      item.append(element('strong', song.title), element('span', song.artist));
      return item;
    }));
    if (done) { showEnd(); return; }

    const song = songs[current];
    $('count').textContent = (current + 1) + ' / ' + songs.length;
    $('bar').style.width = ((current + 1) / songs.length * 100) + '%';
    $('title').textContent = song.title;
    $('artist').textContent = song.artist;
    $('mood').textContent = song.mood || '';
    $('by').textContent = song.by ? (song.mood ? ' · ' : '') + 'Vorschlag von ' + song.by : '';
    $('info').textContent = song.information || '';
    $('notes').replaceChildren(...song.notes.map((note) => {
      const item = element('li');
      item.append(element('strong', (note.by || 'Ehemaliges Mitglied') + ': '), note.text);
      return item;
    }));
    noteField.value = song.draft || '';
    showVideo(song);
    card.querySelector('.songr-body').scrollTop = 0;
  }

  // pull: -1 (no) … 0 … 1 (yes); the half on that side grows with it
  function place(x, animate) {
    const pull = Math.max(-1, Math.min(1, x / SWIPE));
    root.classList.toggle('is-animated', animate && !calm.matches);
    root.style.setProperty('--x', x + 'px');
    root.style.setProperty('--tilt', (x / 45) + 'deg');
    root.style.setProperty('--grow-yes', 1 + Math.max(0, pull) * 1.6);
    root.style.setProperty('--grow-no', 1 + Math.max(0, -pull) * 1.6);
  }

  // ------------------------------------------------------------ saving

  async function post(url, data) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': root.dataset.csrf },
      body: JSON.stringify(data),
      credentials: 'same-origin',
    });
    const isJson = (response.headers.get('Content-Type') || '').includes('application/json');
    // Signed out or session expired: the server answers with a normal page instead.
    if (response.redirected || !isJson || (!response.ok && response.status !== 409)) throw new Error('not saved');
    return { ok: response.ok, ...(await response.json()) };
  }

  async function decide(decision) {
    if (busy || current >= songs.length) return;
    busy = true;
    const song = songs[current];
    const note = noteField.value.trim();
    song.draft = noteField.value;
    place((decision === 'yes' ? 1 : -1) * (window.innerWidth / 2 + card.offsetWidth), true);
    const flown = new Promise((resolve) => { setTimeout(resolve, calm.matches ? 0 : 300); });
    try {
      const [answer] = await Promise.all([post(song.decide, { decision, note }), flown]);
      if (answer.ok) {
        log.push({ decision, note, phase: answer.phase, previous: answer.previous, noteId: answer.note_id });
      } else {
        log.push({ decision, phase: answer.phase || 'Ohne Phase', foreign: true });
        say('„' + song.title + '“ hat schon jemand anderes entschieden (' + (answer.phase || 'ohne Phase') + '). Das bleibt so' + (note ? ', deine Notiz ist nicht gespeichert.' : '.'));
      }
      current += 1;
      place(0, false);
      show();
      if (current >= songs.length) $('end').querySelector('h2').focus();
    } catch (_) {
      await flown;
      place(0, true);
      say('Nicht gespeichert. Prüf deine Verbindung oder lade die Seite neu.');
    } finally {
      busy = false;
    }
  }

  async function undo() {
    const last = log[log.length - 1];
    if (busy || !last || last.foreign) return;
    busy = true;
    if (current < songs.length) songs[current].draft = noteField.value;
    try {
      const answer = await post(songs[current - 1].undo, { decision: last.decision, previous: last.previous, note_id: last.noteId });
      if (answer.ok) {
        log.pop();
        current -= 1;
        show();
      } else {
        last.foreign = true;
        undoButton.disabled = true;
        say('Die Phase wurde inzwischen geändert, deshalb geht Rückgängig hier nicht mehr.');
      }
    } catch (_) {
      say('Nicht rückgängig gemacht. Prüf deine Verbindung oder lade die Seite neu.');
    } finally {
      busy = false;
    }
  }

  // ------------------------------------------------------------ buttons, keys, notes

  $('yes').addEventListener('click', () => decide('yes'));
  $('no').addEventListener('click', () => decide('no'));
  undoButton.addEventListener('click', undo);
  document.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.target === noteField) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); decide('yes'); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); decide('no'); }
  });
  document.querySelectorAll('[data-note]').forEach((button) => {
    button.addEventListener('click', () => {
      const text = noteField.value.trim();
      noteField.value = ((text ? text + ', ' : '') + button.dataset.note).slice(0, noteField.maxLength);
    });
  });

  // ------------------------------------------------------------ swiping

  let start = null; // { id, x, y, moving }

  card.addEventListener('pointerdown', (event) => {
    if (busy || !event.isPrimary || event.button !== 0 || event.target.closest('a, button, textarea, label')) return;
    start = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
  });
  card.addEventListener('pointermove', (event) => {
    if (!start || event.pointerId !== start.id) return;
    const x = event.clientX - start.x;
    if (!start.moving) {
      if (Math.abs(x) < 8 || Math.abs(x) < Math.abs(event.clientY - start.y)) return;
      start.moving = true;
      card.setPointerCapture(start.id);
    }
    place(x, false);
  });
  function drop(event) {
    if (!start || event.pointerId !== start.id) return;
    const x = event.clientX - start.x;
    const moved = start.moving;
    start = null;
    if (!moved || busy) return;
    if (event.type === 'pointerup' && Math.abs(x) >= SWIPE) decide(x > 0 ? 'yes' : 'no');
    else place(0, true);
  }
  card.addEventListener('pointerup', drop);
  card.addEventListener('pointercancel', drop);

  show();
})();
