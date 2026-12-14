// Sheet music editor: shows the PDF (PDF.js) and lets the band draw and write on it together.
// All coordinates are normalised to the page (0 to 1), so they fit at any zoom level.
(() => {
  'use strict';

  const root = document.getElementById('editor');
  const pagesEl = document.getElementById('pages');
  const messageEl = document.getElementById('ed-message');
  const statusEl = document.getElementById('ed-status');
  const saveButton = document.getElementById('ed-save');
  const fileUrl = root.dataset.file;
  const saveUrl = root.dataset.save;
  const csrf = root.dataset.csrf;
  let version = parseInt(root.dataset.version, 10) || 0;

  let data;
  try { data = JSON.parse(document.getElementById('annot-data').textContent); } catch (e) { data = null; }
  if (!data || typeof data !== 'object' || typeof data.pages !== 'object' || !data.pages) data = { pages: {} };

  const state = { tool: 'pen', color: '#d62828', zoom: 1, dirty: false, saving: false, fingerDraws: false };
  try { state.fingerDraws = localStorage.getItem('editor.fingerDraws') === '1'; } catch (e) { /* ignore */ }
  const pages = {};
  const history = [];
  let pdf = null;

  const PEN_WIDTH = 0.0028;
  const MARKER_WIDTH = 0.02;
  const TEXT_SIZE = 0.022;
  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 3;
  const DRAW_TOOLS = ['pen', 'marker', 'eraser'];
  const isDrawTool = () => DRAW_TOOLS.includes(state.tool);

  function pageData(n) {
    const key = String(n);
    if (!data.pages[key]) data.pages[key] = { strokes: [], texts: [] };
    const p = data.pages[key];
    if (!Array.isArray(p.strokes)) p.strokes = [];
    if (!Array.isArray(p.texts)) p.texts = [];
    return p;
  }

  function setStatus(text, isError) {
    statusEl.textContent = text;
    statusEl.style.color = isError ? '#ff9aa8' : '';
  }

  function markDirty() {
    state.dirty = true;
    setStatus('Nicht gespeichert');
  }

  // ---------------------------------------------------------------- tools

  function setTool(tool) {
    state.tool = tool;
    root.dataset.tool = tool;
    document.querySelectorAll('button[data-tool]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
  }
  document.querySelectorAll('button[data-tool]').forEach((b) =>
    b.addEventListener('click', () => setTool(b.dataset.tool)));

  document.querySelectorAll('button[data-color]').forEach((b) =>
    b.addEventListener('click', () => {
      state.color = b.dataset.color;
      document.querySelectorAll('button[data-color]').forEach((x) =>
        x.setAttribute('aria-pressed', String(x === b)));
    }));

  const fingerButton = document.getElementById('ed-finger');
  function setFingerDraws(on) {
    state.fingerDraws = on;
    root.dataset.finger = on ? 'draw' : 'scroll';
    fingerButton.setAttribute('aria-pressed', String(on));
    try { localStorage.setItem('editor.fingerDraws', on ? '1' : '0'); } catch (e) { /* ignore */ }
  }
  fingerButton.addEventListener('click', () => setFingerDraws(!state.fingerDraws));
  setFingerDraws(state.fingerDraws);
  setTool(state.tool);

  const viewCenter = () => [window.innerWidth / 2, window.innerHeight / 2];
  document.getElementById('ed-undo').addEventListener('click', undo);
  document.getElementById('ed-zoom-in').addEventListener('click', () => zoomTo(state.zoom + 0.15, ...viewCenter()));
  document.getElementById('ed-zoom-out').addEventListener('click', () => zoomTo(state.zoom - 0.15, ...viewCenter()));
  saveButton.addEventListener('click', save);

  // ---------------------------------------------------------------- pages

  function createPage(n, page) {
    const frame = document.createElement('div');
    frame.className = 'page';
    frame.dataset.page = String(n);
    const pdfCanvas = document.createElement('canvas');
    const ink = document.createElement('canvas');
    ink.className = 'ink';
    const textLayer = document.createElement('div');
    textLayer.className = 'text-layer';
    frame.append(pdfCanvas, ink, textLayer);
    pagesEl.append(frame);
    pages[n] = { page, frame, pdfCanvas, ink, textLayer, w: 0, h: 0, dpr: 1, task: null, viewport: null };
    bindText(n);
  }

  // Sets the size of a page right away (so scroll positions can be restored) and redraws the ink.
  function layoutPage(n) {
    const p = pages[n];
    const base = p.page.getViewport({ scale: 1 });
    const available = Math.max(280, pagesEl.clientWidth - 24);
    const cssScale = (available / base.width) * state.zoom;
    const dpr = window.devicePixelRatio || 1;
    const viewport = p.page.getViewport({ scale: cssScale * dpr });
    p.dpr = dpr;
    p.viewport = viewport;
    p.w = viewport.width / dpr;
    p.h = viewport.height / dpr;

    if (p.task) { try { p.task.cancel(); } catch (e) { /* ignore */ } p.task = null; }
    for (const c of [p.pdfCanvas, p.ink]) {
      c.width = Math.round(viewport.width);
      c.height = Math.round(viewport.height);
      c.style.width = p.w + 'px';
      c.style.height = p.h + 'px';
    }
    p.frame.style.width = p.w + 'px';
    p.frame.style.height = p.h + 'px';
    drawInk(n);
    buildNotes(n);
  }

  async function paintPage(n) {
    const p = pages[n];
    p.task = p.page.render({ canvasContext: p.pdfCanvas.getContext('2d'), viewport: p.viewport });
    try {
      await p.task.promise;
    } catch (e) {
      if (!e || e.name !== 'RenderingCancelledException') throw e;
    }
  }

  let renderGeneration = 0;
  async function renderAll(afterLayout) {
    const generation = ++renderGeneration;
    for (const n of Object.keys(pages)) layoutPage(Number(n));
    if (afterLayout) afterLayout();
    for (const n of Object.keys(pages)) {
      if (generation !== renderGeneration) return;
      await paintPage(Number(n));
    }
  }

  // ---------------------------------------------------------------- zoom

  // Remembers which spot of which page sits at (x, y) on screen, so it can be put back after zooming.
  function anchorAt(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const p of Object.values(pages)) {
      const r = p.frame.getBoundingClientRect();
      const distance = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (distance < bestDistance) { best = { frame: p.frame, r }; bestDistance = distance; }
    }
    if (!best) return null;
    return { frame: best.frame, fx: (x - best.r.left) / best.r.width, fy: (y - best.r.top) / best.r.height };
  }

  // Zooms so that the spot under (x, y) ends up under (toX, toY) – by default it stays where it is.
  function zoomTo(value, x, y, toX = x, toY = y) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
    if (next === state.zoom) { window.scrollBy(x - toX, y - toY); return; }
    const anchor = anchorAt(x, y);
    state.zoom = next;
    renderAll(() => {
      if (!anchor) return;
      const r = anchor.frame.getBoundingClientRect();
      window.scrollBy(r.left + anchor.fx * r.width - toX, r.top + anchor.fy * r.height - toY);
    });
  }

  // While pinching, the pages are only scaled with CSS; the sharp re-render happens when the fingers let go.
  // Call before the preview starts (while the pages are not transformed yet).
  function previewOrigin(x, y) {
    const r = pagesEl.getBoundingClientRect();
    return (x - r.left) + 'px ' + (y - r.top) + 'px';
  }
  function previewZoom(origin, ratio, dx = 0, dy = 0) {
    pagesEl.style.transformOrigin = origin;
    pagesEl.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + ratio + ')';
  }
  function clearPreview() {
    pagesEl.style.transform = '';
    pagesEl.style.transformOrigin = '';
  }
  const clampRatio = (ratio) => Math.min(MAX_ZOOM / state.zoom, Math.max(MIN_ZOOM / state.zoom, ratio));

  // Ctrl + mouse wheel (and pinching on a laptop touchpad, which browsers report the same way) zooms the sheet.
  let wheelZoom = null;
  window.addEventListener('wheel', (e) => {
    stopInertia();
    if (!e.ctrlKey || !pdf) return;
    e.preventDefault();
    if (!wheelZoom) wheelZoom = { ratio: 1, x: e.clientX, y: e.clientY, origin: previewOrigin(e.clientX, e.clientY), timer: null };
    const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    wheelZoom.ratio = clampRatio(wheelZoom.ratio * Math.exp(-step * 0.002));
    previewZoom(wheelZoom.origin, wheelZoom.ratio);
    clearTimeout(wheelZoom.timer);
    wheelZoom.timer = setTimeout(() => {
      const { ratio, x, y } = wheelZoom;
      wheelZoom = null;
      clearPreview();
      zoomTo(state.zoom * ratio, x, y);
    }, 180);
  }, { passive: false });

  // ---------------------------------------------------------------- drawing

  function paintStroke(ctx, stroke, p) {
    const W = p.ink.width;
    const H = p.ink.height;
    if (!stroke.points.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke.color;
    ctx.globalAlpha = stroke.tool === 'marker' ? 0.35 : 1;
    ctx.lineWidth = stroke.width * W;
    ctx.beginPath();
    stroke.points.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x * W, y * H); else ctx.lineTo(x * W, y * H);
    });
    if (stroke.points.length === 1) {
      const [x, y] = stroke.points[0];
      ctx.lineTo(x * W + 0.01, y * H);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawInk(n) {
    const p = pages[n];
    const ctx = p.ink.getContext('2d');
    ctx.clearRect(0, 0, p.ink.width, p.ink.height);
    for (const stroke of pageData(n).strokes) paintStroke(ctx, stroke, p);
  }

  function pointFrom(e, canvas) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  function distanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hits(stroke, px, py, radius, p) {
    const pts = stroke.points.map(([x, y]) => [x * p.w, y * p.h]);
    const r = radius + (stroke.width * p.w) / 2;
    if (pts.length === 1) return Math.hypot(pts[0][0] - px, pts[0][1] - py) <= r;
    for (let i = 1; i < pts.length; i++) {
      if (distanceToSegment(px, py, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= r) return true;
    }
    return false;
  }

  function dropFromHistory(obj) {
    const i = history.findIndex((h) => h.obj === obj);
    if (i >= 0) history.splice(i, 1);
  }

  function erase(n, pt) {
    const p = pages[n];
    const strokes = pageData(n).strokes;
    const px = pt[0] * p.w;
    const py = pt[1] * p.h;
    for (let i = strokes.length - 1; i >= 0; i--) {
      if (hits(strokes[i], px, py, 10, p)) {
        const [removed] = strokes.splice(i, 1);
        dropFromHistory(removed);
        drawInk(n);
        markDirty();
        return;
      }
    }
  }

  // ---------------------------------------------------------------- input
  // Pen and mouse draw. Fingers scroll (one finger) and zoom (two fingers), so on a tablet you can
  // write with the pen and move the sheet with your hand without switching tools. With
  // "Mit Finger zeichnen" switched on, one finger draws too and two fingers still scroll and zoom.

  const touches = new Map(); // finger pointerId -> { x, y }
  let stroke = null;         // the line (or eraser drag) in progress
  let pan = null;            // one-finger scrolling
  let pinch = null;          // two-finger scrolling + zooming
  let inertiaFrame = 0;

  function startStroke(e, n, byTouch) {
    const canvas = pages[n].ink;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const pt = pointFrom(e, canvas);
    stroke = { id: e.pointerId, n, canvas, byTouch, current: null };
    if (state.tool === 'eraser') { erase(n, pt); return; }
    stroke.current = {
      tool: state.tool,
      color: state.color,
      width: state.tool === 'marker' ? MARKER_WIDTH : PEN_WIDTH,
      points: [pt],
    };
    pageData(n).strokes.push(stroke.current);
    drawInk(n);
  }

  function moveStroke(e) {
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const list = events.length ? events : [e];
    if (!stroke.current) {
      for (const ev of list) erase(stroke.n, pointFrom(ev, stroke.canvas));
      return;
    }
    for (const ev of list) stroke.current.points.push(pointFrom(ev, stroke.canvas));
    drawInk(stroke.n);
  }

  function finishStroke() {
    if (stroke.current) {
      history.push({ n: stroke.n, kind: 'stroke', obj: stroke.current });
      markDirty();
    }
    stroke = null;
  }

  // A second finger landed: the first finger was not drawing after all.
  function dropStroke() {
    if (stroke.current) {
      const list = pageData(stroke.n).strokes;
      const i = list.indexOf(stroke.current);
      if (i >= 0) list.splice(i, 1);
      drawInk(stroke.n);
    }
    stroke = null;
  }

  function stopInertia() {
    if (inertiaFrame) cancelAnimationFrame(inertiaFrame);
    inertiaFrame = 0;
  }

  function glide(vx, vy) {
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(40, now - last);
      last = now;
      window.scrollBy(-vx * dt, -vy * dt);
      const decay = Math.pow(0.95, dt / 16);
      vx *= decay;
      vy *= decay;
      inertiaFrame = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
    };
    inertiaFrame = requestAnimationFrame(step);
  }

  function fingerPair() {
    const [a, b] = [...touches.values()];
    return { a, b, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.ed-bar')) return;
    stopInertia();
    const frame = e.target.closest('.page');
    const n = frame ? Number(frame.dataset.page) : null;
    const onInk = e.target.classList.contains('ink');

    if (e.pointerType !== 'touch') {
      // Pen or mouse: draws. A palm resting on the screen is ignored while the pen writes.
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!isDrawTool() || !onInk || stroke) return;
      touches.clear();
      pan = null;
      if (pinch) { pinch = null; clearPreview(); }
      startStroke(e, n, false);
      return;
    }

    if (stroke && !stroke.byTouch) return; // palm while the pen is writing
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touches.size === 1) {
      if (state.fingerDraws && isDrawTool() && onInk) { startStroke(e, n, true); return; }
      if (state.tool === 'text' && e.target.closest('.note')) return; // place the cursor in a note
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), vx: 0, vy: 0 };
    } else if (touches.size === 2) {
      if (stroke && stroke.byTouch) dropStroke();
      pan = null;
      const f = fingerPair();
      pinch = { d0: f.d, x0: f.x, y0: f.y, ratio: 1, x: f.x, y: f.y, origin: previewOrigin(f.x, f.y) };
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (stroke && e.pointerId === stroke.id) { moveStroke(e); return; }
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinch && touches.size >= 2) {
      const f = fingerPair();
      pinch.ratio = clampRatio(f.d / pinch.d0);
      pinch.x = f.x;
      pinch.y = f.y;
      previewZoom(pinch.origin, pinch.ratio, f.x - pinch.x0, f.y - pinch.y0);
    } else if (pan && pan.id === e.pointerId) {
      const now = performance.now();
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      const dt = Math.max(8, now - pan.t);
      const limit = (v) => Math.max(-4, Math.min(4, v)); // px per ms
      window.scrollBy(-dx, -dy);
      pan.vx = limit(pan.vx * 0.6 + (dx / dt) * 0.4);
      pan.vy = limit(pan.vy * 0.6 + (dy / dt) * 0.4);
      pan.x = e.clientX;
      pan.y = e.clientY;
      pan.t = now;
    }
  });

  function pointerEnd(e) {
    const wasTouch = touches.delete(e.pointerId);
    if (stroke && e.pointerId === stroke.id) { finishStroke(); return; }
    if (!wasTouch) return;

    if (pinch) {
      if (touches.size >= 2) return;
      const { ratio, x0, y0, x, y } = pinch;
      pinch = null;
      clearPreview();
      if (Math.abs(ratio - 1) > 0.03) zoomTo(state.zoom * ratio, x0, y0, x, y);
      else window.scrollBy(x0 - x, y0 - y);
      // the finger still down only scrolls once it is lifted and put down again
    } else if (pan && pan.id === e.pointerId) {
      const recent = performance.now() - pan.t < 60;
      if (e.type === 'pointerup' && recent && Math.hypot(pan.vx, pan.vy) > 0.15) glide(pan.vx, pan.vy);
      pan = null;
    }
  }
  window.addEventListener('pointerup', pointerEnd);
  window.addEventListener('pointercancel', pointerEnd);

  // iPad/Android: a long press with the pen must not start a text selection, the magnifier or the copy menu.
  root.addEventListener('touchstart', (e) => {
    if (isDrawTool() && e.target.classList && e.target.classList.contains('ink')) e.preventDefault();
  }, { passive: false });
  root.addEventListener('contextmenu', (e) => {
    if (isDrawTool() && !e.target.closest('.ed-bar')) e.preventDefault();
  });

  // ---------------------------------------------------------------- text notes

  function removeNote(n, t, el) {
    const list = pageData(n).texts;
    const i = list.indexOf(t);
    if (i >= 0) list.splice(i, 1);
    dropFromHistory(t);
    el.remove();
  }

  function createNote(n, t) {
    const el = document.createElement('div');
    el.className = 'note';
    el.contentEditable = 'true';
    el.spellcheck = false;
    el.textContent = t.text;
    el.style.left = t.x * 100 + '%';
    el.style.top = t.y * 100 + '%';
    el.style.color = t.color;
    el.style.fontSize = Math.max(8, t.size * pages[n].w) + 'px';
    el.addEventListener('input', () => { t.text = el.innerText.slice(0, 1000); markDirty(); });
    el.addEventListener('blur', () => {
      if (!el.innerText.trim()) { removeNote(n, t, el); markDirty(); }
    });
    el.addEventListener('click', () => {
      if (state.tool === 'eraser') { removeNote(n, t, el); markDirty(); }
    });
    return el;
  }

  function buildNotes(n) {
    const p = pages[n];
    p.textLayer.replaceChildren();
    for (const t of pageData(n).texts) p.textLayer.append(createNote(n, t));
  }

  function bindText(n) {
    const layer = pages[n].textLayer;
    layer.addEventListener('click', (e) => {
      if (state.tool !== 'text' || e.target !== layer) return;
      const r = layer.getBoundingClientRect();
      const t = {
        x: (e.clientX - r.left) / r.width,
        y: (e.clientY - r.top) / r.height,
        text: '',
        color: state.color,
        size: TEXT_SIZE,
      };
      pageData(n).texts.push(t);
      history.push({ n, kind: 'text', obj: t });
      const el = createNote(n, t);
      layer.append(el);
      el.focus();
    });
  }

  function undo() {
    const h = history.pop();
    if (!h) return;
    const pd = pageData(h.n);
    if (h.kind === 'stroke') {
      const i = pd.strokes.indexOf(h.obj);
      if (i >= 0) pd.strokes.splice(i, 1);
      drawInk(h.n);
    } else {
      const i = pd.texts.indexOf(h.obj);
      if (i >= 0) pd.texts.splice(i, 1);
      buildNotes(h.n);
    }
    markDirty();
  }

  // ---------------------------------------------------------------- saving

  async function save() {
    if (state.saving) return;
    state.saving = true;
    saveButton.disabled = true;
    setStatus('Speichert …');
    try {
      const response = await fetch(saveUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
        body: JSON.stringify({ version, annotations: data }),
      });
      if (response.status === 409) {
        setStatus('Jemand anderes hat zwischendurch gespeichert. Lade die Seite neu – deine Änderungen sind noch nicht gespeichert.', true);
        return;
      }
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        setStatus('Speichern fehlgeschlagen: ' + (failure.error || response.status), true);
        return;
      }
      const result = await response.json();
      version = result.version;
      state.dirty = false;
      setStatus('Gespeichert');
    } catch (e) {
      setStatus('Speichern fehlgeschlagen. Prüf deine Verbindung.', true);
    } finally {
      state.saving = false;
      saveButton.disabled = false;
    }
  }

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  // Only notes and form fields may be selected; everything else on this page is for drawing.
  document.addEventListener('selectstart', (e) => {
    const t = e.target.nodeType === 1 ? e.target : e.target.parentElement;
    if (!t || !t.closest('.note, input, textarea, select')) e.preventDefault();
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    if (e.key === 's' || e.key === 'S') { e.preventDefault(); save(); return; }
    const typing = document.activeElement && document.activeElement.isContentEditable;
    if ((e.key === 'z' || e.key === 'Z') && !typing) { e.preventDefault(); undo(); }
  });

  let lastWidth = pagesEl.clientWidth;
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (pdf && pagesEl.clientWidth !== lastWidth) {
        lastWidth = pagesEl.clientWidth;
        renderAll();
      }
    }, 250);
  });

  // ---------------------------------------------------------------- start

  async function start() {
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      pdf = await pdfjsLib.getDocument({ url: fileUrl, withCredentials: true }).promise;
    } catch (e) {
      console.error(e);
      messageEl.textContent = 'Die Noten konnten nicht geladen werden. Lade die Seite neu oder lade stattdessen das PDF herunter.';
      return;
    }
    messageEl.hidden = true;
    for (let n = 1; n <= pdf.numPages; n++) createPage(n, await pdf.getPage(n));
    await renderAll();
  }

  start();
})();
