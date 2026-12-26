// The first-use tutorial: a guided lesson inside the workspace (planform.html). A card says what to do, a ring marks
// the real button, and the lesson moves on by itself once the person has done it. It makes one part from start to
// finish: a sketch, a pad, a hole and a drawing.
//
// The step is never counted; it is worked out from the documents as they are now (`current`), so Undo, a cancelled
// sketch, a closed tab or a reload cannot leave the lesson pointing at the wrong thing.
//
//   STEPS     the lesson: { id, title, text(s), at(s) → where the ring goes, done(s), auto(ui) for "Do it for me" }
//   facts()   what the steps look at, from the registry and the documents' saved JSON
//   mount()   the card and the ring
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.PlanformTour = make(); })(typeof self !== 'undefined' ? self : this, () => {
'use strict';
const KEY = 'planform-tour';

/* ---------- what has been done so far ---------- */
const closed = ents => (ents || []).some(e => (e.t === 'poly' && e.closed) || e.t === 'circle') || (ents || []).filter(e => e.t === 'line').length >= 3;
const round = ents => (ents || []).some(e => e.t === 'circle');
// raw: { docs, active, since, docId, acks, read(d) → a document's saved data, sketch → the open sketch editor's data or
// null, tool → its running tool, picking → waiting for a face, sw → SolidWorks mouse }
function facts(raw) {
  const mine = raw.docs.filter(d => d.created >= raw.since), parts = mine.filter(d => d.kind === 'part');
  const part = parts.find(d => d.id === raw.active) || parts.find(d => d.id === raw.docId) || parts[0] || null;
  const data = part ? raw.read(part) : null, body = ((data && data.objs) || []).find(o => o.kind === 'body') || null;
  const F = body ? body.params.features : [], sketches = F.filter(f => f.type === 'sketch'), ents = f => (f && f.sk && f.sk.ents) || [];
  const pad = F.find(f => f.type === 'pad') || null, s2 = pad ? sketches.find(f => F.indexOf(f) > F.indexOf(pad)) || null : null;
  return { part, body, s1: sketches[0] || null, pad, s2, pocket: F.find(f => f.type === 'pocket') || null, ents,
    drawing: part ? mine.find(d => d.kind === 'drawing' && d.created >= part.created) || null : null,
    here: !!part && raw.active === part.id, sketch: raw.sketch || null, tool: raw.tool || '', picking: !!raw.picking,
    unit: data && data.docUnits === 'in' ? 'in' : 'mm', sw: !!raw.sw, acks: raw.acks || {} };
}

/* ---------- the lesson ---------- */
// at(s) is [page, selector, ...others to try]: page 'ws' the workspace, 'part' the part's page, 'sketch' the sketch editor
const CLOSE = ['part', '.pd-sk [data-sk="done"]'];
const EDIT = '[data-pa="edit"]', sketchAt = (s, f, at) => s.sketch ? at : ['part', EDIT, `.pd-row[data-fid="${f ? f.id : ''}"]`, '#tree'];
const reopen = 'The sketch is closed. Click its row under Objects, then <b>Edit sketch…</b> in Properties to go on.';
const STEPS = [
  { id: 'new', title: 'Start a part', at: () => ['ws', '#cNewPart'], done: s => !!s.part, auto: ui => ui.click('ws', '#cNewPart'),
    text: () => 'Let’s make a plate with a hole in it, then its drawing. Click <b>New Part</b>.' },
  { id: 'body', title: 'Open Part Design', at: () => ['part', '#t-body'], done: s => !!s.body, auto: ui => ui.click('part', '#t-body'),
    text: () => 'Parts are built from sketches and features. Click <b>Part Design</b> on the left to start a body. Its first sketch opens straight away.' },
  { id: 'rect', title: 'Pick the rectangle tool', at: s => sketchAt(s, s.s1, ['sketch', '#tool-RECT']), done: s => s.tool === 'RECT' || (s.sketch && closed(s.sketch.ents)) || closed(s.ents(s.s1)), auto: ui => ui.click('sketch', '#tool-RECT'),
    text: s => s.sketch ? 'This is the sketch editor: a flat page where you draw the outline. Click the <b>Rectangle</b> tool.' : reopen },
  { id: 'outline', title: 'Draw the outline', at: s => sketchAt(s, s.s1, ['sketch', '#cin']), done: s => (s.sketch && closed(s.sketch.ents)) || closed(s.ents(s.s1)), auto: ui => ui.type('REC', '0,0', '80,50'),
    text: s => s.sketch ? `Type the two corners in the command line for an exact size. Type <kbd>0,0</kbd> and press Enter, then <kbd>80,50</kbd> and press Enter. You can also click two points on the page.` : reopen },
  { id: 'close1', title: 'Close the sketch', at: s => sketchAt(s, s.s1, CLOSE), done: s => closed(s.ents(s.s1)) && !(s.sketch && !s.pad), auto: ui => ui.click('part', CLOSE[1]),
    text: s => s.sketch ? 'The outline is closed, so it can become a solid. Click <b>Close sketch</b>.' : reopen },
  { id: 'pad', title: 'Give it thickness', lost: true, at: () => ['part', '[data-padd="pad"]', '#tree .row'], done: s => !!s.pad, auto: ui => ui.click('part', '[data-padd="pad"]'),
    text: () => 'A <b>Pad</b> pushes a sketch out into a solid. Click <b>Pad</b> in Properties.' },
  { id: 'length', title: 'Change a size', at: s => ['part', '[data-pf="length"]', `.pd-row[data-fid="${s.pad ? s.pad.id : ''}"]`], done: s => !!s.pad && +s.pad.length !== 10, auto: ui => ui.set('[data-pf="length"]', '15'),
    text: s => `Every size stays editable. Change <b>Length</b> to <kbd>15</kbd> ${s.unit} and press Enter. If you don’t see Length, click <b>Pad</b> under Objects.` },
  { id: 'look', title: 'Look around', at: () => ['part', '[data-view="fit"]'], ack: true, done: s => !!s.acks.look || !!s.s2, next: 'Next',
    text: s => `Click <b>FIT</b> to see the whole plate. ${s.sw ? 'Drag with the middle button to turn it, hold Ctrl as well to slide it,' : 'Drag with the left button to turn it, with the right button to slide it,'} and roll the wheel to zoom.` },
  { id: 'sketch2', title: 'Sketch the hole', lost: true, at: () => ['part', '[data-padd="sketch"]', '#tree .row'], done: s => !!s.s2, auto: ui => ui.click('part', '[data-padd="sketch"]'),
    text: () => 'The hole needs a sketch of its own. Click <b>Sketch</b> in Properties.' },
  { id: 'face', title: 'Pick the top face', at: s => s.picking ? ['part', '#vp'] : ['part', '[data-pa="pickface"]', `.pd-row[data-fid="${s.s2 ? s.s2.id : ''}"]`], done: s => !!s.s2 && !!((s.s2.support || {}).face || s.ents(s.s2).length || s.sketch || s.pocket), auto: ui => ui.topFace(),
    text: s => s.picking ? 'Click the <b>top face</b> of the plate. The sketch will sit on it.' : 'Click <b>Pick a flat face</b>, then click the top of the plate.' },
  { id: 'circle', title: 'Draw a circle', at: s => sketchAt(s, s.s2, s.tool === 'CIRCLE' ? ['sketch', '#cin'] : ['sketch', '#tool-CIRCLE']), done: s => (s.sketch && round(s.sketch.ents)) || round(s.ents(s.s2)), auto: ui => ui.type('C', '40,25', '10'),
    text: s => !s.sketch ? reopen : s.tool === 'CIRCLE' ? 'Type the centre <kbd>40,25</kbd> and press Enter, then the radius <kbd>10</kbd> and press Enter.' : 'The dashed lines are the edges of the plate. Click the <b>Circle</b> tool.' },
  { id: 'close2', title: 'Close the sketch', at: s => sketchAt(s, s.s2, CLOSE), done: s => round(s.ents(s.s2)) && !(s.sketch && !s.pocket), auto: ui => ui.click('part', CLOSE[1]),
    text: s => s.sketch ? 'Click <b>Close sketch</b> to go back to the plate.' : reopen },
  { id: 'pocket', title: 'Cut the hole', lost: true, at: () => ['part', '[data-padd="pocket"]', '#tree .row'], done: s => !!s.pocket, auto: ui => ui.click('part', '[data-padd="pocket"]'),
    text: () => 'A <b>Pocket</b> is the opposite of a pad: it cuts the sketch away. Click <b>Pocket</b>.' },
  { id: 'through', title: 'Go all the way through', at: s => ['part', '[data-pf="extent"]', `.pd-row[data-fid="${s.pocket ? s.pocket.id : ''}"]`], done: s => !!s.pocket && (s.pocket.extent === 'through' || !!s.pocket.through), auto: ui => ui.set('[data-pf="extent"]', 'through'),
    text: () => 'Set <b>End</b> to <b>Through all</b>. The hole then goes through the plate even if you make it thicker later.' },
  { id: 'drawing', title: 'Make the drawing', at: () => ['ws', '#cMakeDrawing'], done: s => !!s.drawing, auto: ui => ui.click('ws', '#cMakeDrawing'),
    text: () => 'Now click <b>Make Drawing</b>. Planform lays out the views, dimensions and title block from the part.' },
  { id: 'end', title: 'That’s the whole workflow', anywhere: true, at: () => null, ack: true, done: s => !!s.acks.end, next: 'Finish',
    text: () => 'You made a part and its drawing. Both are saved on this computer and listed on Home. Good things to try next:<ul><li><kbd>Ctrl</kbd>+<kbd>K</kbd> in a part, then type <i>M6 CSK 16</i>, for a ready-made screw.</li><li><b>New Assembly</b> to put parts together.</li><li><b>Export</b> in a part for STL, 3MF and more.</li></ul>' },
];
// the step to show for these facts: the first one not done, or null when the lesson is over
const current = s => STEPS.find(x => !x.done(s)) || null;

/* ---------- the card and the ring ---------- */
const CSS = `
.tour-ring{position:fixed;z-index:40;border:2px solid var(--accent);border-radius:6px;box-shadow:0 0 0 4px var(--accent-soft);pointer-events:none;animation:tour-pulse 1.6s ease-in-out infinite}
@keyframes tour-pulse{50%{box-shadow:0 0 0 9px var(--accent-soft)}}
.tour{position:fixed;z-index:41;width:min(320px,calc(100vw - 24px));padding:14px 16px 12px;background:var(--panel);border:1px solid var(--accent);border-radius:8px;box-shadow:0 8px 30px #0004;font-size:13.5px;line-height:1.5}
.tour h2{margin:0 0 4px;font-family:var(--f-display);font-size:17px;font-weight:600}
.tour p{margin:0} .tour ul{margin:6px 0 0;padding-left:18px}
.tour kbd{font:12.5px var(--f-mono);padding:0 5px;border:1px solid var(--rule);border-radius:3px;background:var(--paper)}
.tour-n{color:var(--muted);font-size:12px}
.tour-b{display:flex;align-items:center;gap:8px;margin-top:12px} .tour-b i{flex:1}
.tour button{border:1px solid var(--rule);background:var(--paper);border-radius:4px;padding:4px 11px}
.tour button.pri{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
.tour button.txt{border-color:transparent;background:none;color:var(--muted);padding:4px 2px}
@media (prefers-reduced-motion:reduce){.tour-ring{animation:none}}`;

// ws: { docs(), active(), read(d), frame(id) → the document's iframe, storage }
function mount(ws) {
  const LS = ws.storage, load = () => { try { return JSON.parse(LS.getItem(KEY)) || {}; } catch (_) { return {}; } };
  let st = load(), card = null, ring = null, timer = 0, shown = '', scrolled = null, els = {};
  const keep = () => { try { LS.setItem(KEY, JSON.stringify(st)); } catch (_) {} };
  const inner = f => { try { return f && f.contentDocument; } catch (_) { return null; } };

  function look() { // the facts now, and the pages the ring can point into
    const raw = { docs: ws.docs(), active: ws.active(), since: st.since, docId: st.docId, acks: st.acks, read: ws.read };
    try { raw.sw = /^solidworks/.test(LS.getItem('planform-mouse') || ''); } catch (_) {}
    let s = facts(raw);
    const pf = s.part && s.here ? ws.frame(s.part.id) : null, part = inner(pf), sf = part && part.querySelector('.pd-sk iframe'), sketch = inner(sf);
    if (sf) { // the sketch editor saves as you draw, under its own key
      const id = new URLSearchParams(sf.src.split('?')[1]).get('doc'), on = sketch && sketch.querySelector('#tools [aria-pressed="true"]');
      raw.sketch = ws.readKey('planform-cad-v1-doc-' + id) || { ents: [] }; raw.tool = on ? on.dataset.cmd : '';
    }
    raw.picking = !!(part && part.querySelector('[data-pa="pickface"][aria-pressed="true"]'));
    s = facts(raw);
    els = { ws: { doc: document, frames: [] }, part: { doc: part, frames: [pf] }, sketch: { doc: sketch, frames: [pf, sf] } };
    if (s.part && s.part.id !== st.docId) { st.docId = s.part.id; keep(); }
    return s;
  }
  const seen = el => el && el.getClientRects().length > 0;
  function find(at) { // the first selector that is on screen, and the page it is in
    if (!at) return null;
    const pg = els[at[0]]; if (!pg || !pg.doc || pg.doc.readyState !== 'complete') return null; // a page still loading would lose the click
    for (const q of at.slice(1)) { const el = [...pg.doc.querySelectorAll(q)].find(seen); if (el) return { el, pg, other: q !== at[1] }; }
    return null;
  }
  // the box of an element in the workspace window, cut to the panels it scrolls in; null when scrolled out of sight
  function box(t) {
    const win = t.el.ownerDocument.defaultView, r = t.el.getBoundingClientRect(); let b = [r.left, r.top, r.right, r.bottom], side = null; // side: the panel it is in, which the card keeps clear of
    const cut = c => { b = [Math.max(b[0], c[0]), Math.max(b[1], c[1]), Math.min(b[2], c[2]), Math.min(b[3], c[3])]; };
    for (let p = t.el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(win.getComputedStyle(p).overflowY)) { const q = p.getBoundingClientRect(); cut([q.left, q.top, q.right, q.bottom]); if (!side) side = [q.left, q.right]; }
    cut([0, 0, win.innerWidth, win.innerHeight]);
    for (const f of t.pg.frames.slice().reverse()) { const q = f.getBoundingClientRect(), x = q.left + f.clientLeft, y = q.top + f.clientTop; b = [b[0] + x, b[1] + y, b[2] + x, b[3] + y]; if (side) side = side.map(v => v + x); }
    b.side = side && side[1] - side[0] < innerWidth / 2 ? side : [b[0], b[2]];
    return b[2] - b[0] > 4 && b[3] - b[1] > 4 ? b : null;
  }
  // bring it into view inside its own panel (scrollIntoView would also move the pages around it)
  function reveal(el) {
    const win = el.ownerDocument.defaultView;
    for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(win.getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) {
      const a = el.getBoundingClientRect(), b = p.getBoundingClientRect();
      if (a.top < b.top + 8 || a.bottom > b.bottom - 8) p.scrollTop += a.top - b.top - (b.height - a.height) / 3;
      return;
    }
  }

  // "Do it for me": works the same buttons and command line the person would
  // (when the ring is on the way back to the step, such as Edit sketch… or a row under Objects, it takes that first)
  function doIt(step) { const at = step.at(look()), t = find(at); return t && (t.other || at[1] === EDIT) ? t.el.click() : step.auto(ui); }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const ui = {
    click(page, q) { const t = find([page, q]); if (t) t.el.click(); },
    set(q, v) { const t = find(['part', q]); if (!t) return; t.el.value = v; t.el.dispatchEvent(new (t.el.ownerDocument.defaultView.Event)('change', { bubbles: true })); },
    async type(...lines) {
      for (const line of lines) { const t = find(['sketch', '#cin']); if (!t) return; const W = t.el.ownerDocument.defaultView; t.el.focus(); t.el.value = line; t.el.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await wait(250); }
    },
    async topFace() { // look straight down on the plate, then click the middle of the view
      if (!look().picking) { ui.click('part', '[data-pa="pickface"]'); await wait(200); }
      ui.click('part', '[data-view="top"]'); await wait(700); ui.click('part', '[data-view="fit"]'); await wait(700);
      const t = find(['part', '#vp']); if (!t) return;
      const W = t.el.ownerDocument.defaultView, r = t.el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' };
      t.el.dispatchEvent(new W.PointerEvent('pointermove', o)); t.el.dispatchEvent(new W.PointerEvent('pointerdown', Object.assign({ buttons: 1 }, o))); t.el.dispatchEvent(new W.PointerEvent('pointerup', o)); t.el.dispatchEvent(new W.MouseEvent('click', o));
      ui.click('part', '[data-view="iso"]');
    },
  };

  function place(b, big, lost) {
    const W = innerWidth, H = innerHeight, w = card.offsetWidth, h = card.offsetHeight, g = 14, inX = x => Math.max(12, Math.min(W - w - 12, x)), inY = y => Math.max(12, Math.min(H - h - 12, y));
    let x = lost ? 64 : W - w - 24, y = H - h - 48; // lost: its button is scrolled out of sight, so stay off the panels
    if (b && big) { x = b[0] + 16; y = b[3] - h - 16; } // the view itself: sit in its corner
    else if (b) {
      if (b[2] - b[0] > W / 2) { x = b[2] - w; y = b[1] - h - g; } // a wide bar: above its right end
      else if (b.side[1] + g + w < W - 12) { x = b.side[1] + g; y = b[1] - 8; }
      else if (b.side[0] - g - w > 12) { x = b.side[0] - g - w; y = b[1] - 8; }
      else { x = b[0]; y = b[3] + g + h < H ? b[3] + g : b[1] - h - g; }
    }
    card.style.left = inX(x) + 'px'; card.style.top = inY(y) + 'px';
  }
  function build() {
    if (!document.getElementById('tour-css')) { const c = document.createElement('style'); c.id = 'tour-css'; c.textContent = CSS; document.head.appendChild(c); }
    if (!card) { card = document.createElement('section'); card.className = 'tour'; card.setAttribute('aria-label', 'Tutorial'); document.body.appendChild(card); card.addEventListener('click', onClick); }
    if (!ring) { ring = document.createElement('div'); ring.className = 'tour-ring'; ring.hidden = true; document.body.appendChild(ring); }
  }
  function clear() { clearInterval(timer); timer = 0; if (card) card.remove(); if (ring) ring.remove(); card = ring = null; shown = ''; scrolled = null; }
  function draw(key, html) { if (key === shown) return; shown = key; card.innerHTML = html; }

  let busy = false, now = null, back = 0; // back: when the facts first pointed to an earlier step than the one shown
  function tick() {
    if (!st.on) return clear();
    const s = look(), step = current(s); if (!step) return stop(true);
    // a part is saved a moment after a change (closing a sketch, say), and until then the facts are one step behind:
    // go back only when they stay there, or "Do it for me" would be pressed for a step that is already done
    if (now && STEPS.indexOf(step) < STEPS.indexOf(now)) { back = back || Date.now(); if (Date.now() - back < 1000) return; }
    back = 0; now = step;
    build();
    // off in another tab (or on Home) with the part still to do: point at the part's tab first
    const away = s.part && !s.here && !step.anywhere, at = away ? ['ws', `[data-tab="${s.part.id}"]`, '[data-tab="home"]'] : step.at(s), t = find(at);
    const text = away ? 'The lesson goes on in your part. Click its tab, or open it from Home.' : step.lost && t && t.other ? 'Click the body under <b>Objects</b> to see its features again.' : step.text(s);
    const n = STEPS.indexOf(step) + 1;
    draw(step.id + '|' + text + busy, `<span class="tour-n">Tutorial · step ${n} of ${STEPS.length}</span><div role="status"><h2>${away ? 'Go back to your part' : step.title}</h2><p>${text}</p></div>
      <div class="tour-b"><button class="txt" data-tour="stop">${step.id === 'end' ? 'Start again' : 'Leave tutorial'}</button><i></i>${step.next && !away ? `<button class="pri" data-tour="ack">${step.next}</button>` : away || !step.auto ? '' : `<button data-tour="auto"${busy ? ' disabled' : ''}>Do it for me</button>`}</div>`);
    const big = !!t && t.el.tagName === 'CANVAS';
    if (t && scrolled !== t.el) { scrolled = t.el; reveal(t.el); } // once for each thing it points at, so the panel stays free to scroll
    const b = t ? box(t) : null;
    ring.hidden = !b; if (b) { const m = big ? -3 : 3; Object.assign(ring.style, { left: b[0] - m + 'px', top: b[1] - m + 'px', width: b[2] - b[0] + 2 * m + 'px', height: b[3] - b[1] + 2 * m + 'px' }); }
    place(b, big, !!t);
  }
  async function onClick(e) {
    const b = e.target.closest('[data-tour]'); if (!b) return; const a = b.dataset.tour;
    if (a === 'start') return start();
    if (a === 'later') { st.seen = true; keep(); return clear(); }
    if (a === 'stop') { if (now && now.id === 'end') return start(true); st.on = false; keep(); clear(); return ws.changed && ws.changed(); }
    if (a === 'ack' && now) { st.acks[now.id] = 1; keep(); return tick(); }
    if (a === 'auto' && now && now.auto && !busy) { busy = true; try { await doIt(now); await wait(450); } finally { busy = false; tick(); } }
  }
  function run() { clear(); timer = setInterval(tick, 200); tick(); }
  // start, or go on with a lesson that was left (again: from the beginning, with a new part)
  function start(again) {
    if (again || !st.since || st.finished || !ws.docs().some(d => d.id === st.docId)) st = { since: Date.now(), acks: {} };
    now = null; st.on = true; st.seen = true; keep(); run();
  }
  function stop(finished) { st.on = false; if (finished) st.finished = true; keep(); clear(); if (ws.changed) ws.changed(); }
  // the very first time Planform opens, offer the lesson; never to someone who already has documents
  function invite() {
    if (st.on) return run();
    if (st.seen || ws.docs().length || innerWidth < 760) return;
    build(); shown = 'invite';
    card.innerHTML = `<div role="status"><h2>New to Planform?</h2><p>Make your first part in a few minutes. The tutorial shows you which buttons to press.</p></div><div class="tour-b"><i></i><button data-tour="later">Not now</button><button class="pri" data-tour="start">Start the tutorial</button></div>`;
    place(null);
  }
  window.addEventListener('resize', () => { if (st.on) tick(); else if (card) place(null); });
  return { start, stop, invite, tick, get step() { return now && now.id; }, get state() { return st; }, resumable: () => !!st.since && !st.finished && ws.docs().some(d => d.id === st.docId) };
}
return { KEY, STEPS, facts, current, mount };
});
