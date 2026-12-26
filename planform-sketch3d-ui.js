// Planform Sketch 3D UI: the 3D sketch editor of Planform 3D (draw points, lines, three-point arcs and splines in
// space, snap to the part, Tab through the XY, YZ and ZX planes, add constraints and dimensions) and the display of
// sketch pictures on their sketch planes. The maths is planform-sketch3d.js and planform-picture.js; Part Design
// (planform-body-ui.js) installs this with the few internals it needs and calls its hooks.
(function () {
'use strict';
const CSS = `
.s3-tools{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}
.s3-tools button{border:1px solid var(--rule);background:var(--paper);border-radius:3px;padding:2px 8px;font-size:12px}
.s3-tools button[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.s3-plane{font:600 12px ui-monospace,Consolas,monospace;border:1px solid var(--accent);color:var(--accent);border-radius:3px;padding:1px 6px}
`;
const TOOLS = [['select', 'Select'], ['point', 'Point'], ['line', 'Line'], ['arc', 'Arc'], ['spline', 'Spline']];
const HINT = {
  select: 'Click points, curves or a flat face to pick them for a constraint. Del removes what is picked.',
  point: 'Click to place points.',
  line: 'Click to start, click again for each corner. Enter or Esc ends the chain. Tab changes the plane.',
  arc: 'Click the start, the end, then a point on the arc.',
  spline: 'Click the control points; Enter or Esc makes the spline.',
};

function install(H, A) {
  const THREE = H.THREE, S3 = window.PlanformSketch3D, PIC = window.PlanformPicture, BODY = window.PlanformBody, esc = H.esc, fmt = H.fmt;
  if (!S3) return null;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  // ed: the 3D sketch open for editing { bid, fid, tool, plane, chain (point ids being drawn), hover, picked }
  let ed = null, rendering = false;
  const sk3Of = f => { if (!f.sk3) f.sk3 = S3.emptySketch3d(); return f.sk3; };
  const editing = (o, f) => !!ed && o && f && ed.bid === o.id && ed.fid === f.id;
  // the open 3D sketch, while it is still the feature open in Properties (opening another one closes it)
  const cur = () => { if (!ed) return null; const o = H.byId(ed.bid), f = o && A.feat(o, ed.fid); if (!f || A.st.fid !== ed.fid || A.st.bid !== ed.bid) { ed = null; H.canvas.style.cursor = ''; return null; } return { o, f }; };

  // planes named by a 3D sketch's plane constraints, resolved from the body as it is before the sketch
  function planeResolver(o, f) {
    const pre = A.preRun(o, f.id);
    return ref => {
      const d = pre.datums && pre.datums[ref]; if (d && d.n) return { o: d.o, n: d.n };
      const fi = BODY.faceInfo(pre.polys, ref); if (fi && fi.flat) return { o: fi.plane.n.map(v => v * fi.plane.w), n: fi.plane.n };
      return null;
    };
  }
  // after an edit: move the points to where the constraints put them (when they can all hold)
  function settle(o, f) { const sk = sk3Of(f); try { const s = S3.solve(sk, { plane: planeResolver(o, f) }); if (s.ok) sk.pts = s.pts; return s; } catch (err) { return { ok: false, error: err.message }; } }
  function edit(o, f, fn) { A.change(o, () => { fn(sk3Of(f)); settle(o, f); }); }

  /* ---------- Properties ---------- */
  function props(o, f, r, R) {
    const S = R.sketch || {}, sk = sk3Of(f), on = editing(o, f);
    let h = `<div class="prop"><span>Curves</span><output>${S.curves || 0}${R.length ? ` · ${fmt(R.length)} mm` : ''}</output></div>`;
    h += `<div class="prop"><span>Constraints</span><output>${S.constraints || 0}${S.dof != null ? ` · ${S.dof ? S.dof + ' dof left' : 'fully constrained'}` : ''}</output></div>`;
    h += `<div class="eacts"><button class="btn${on ? '' : ' primary'}" data-s3="toggle">${on ? 'Close 3D sketch' : 'Edit 3D sketch'}</button></div>`;
    if (on) {
      h += `<div class="s3-tools" role="group" aria-label="3D sketch tools">${TOOLS.map(([t, l]) => `<button data-s3tool="${t}" aria-pressed="${ed.tool === t}">${l}</button>`).join('')}</div>`;
      h += `<div class="eacts"><span>Plane</span><button class="s3-plane" data-s3="plane" title="Tab cycles XY, YZ and ZX">${ed.plane}</button><span class="pd-note">Tab</span></div>`;
      h += `<p class="pd-note">${esc(HINT[ed.tool])} Snaps to points, vertices, edges, faces and datums.</p>`;
      const P = ed.picked;
      h += `<p class="sub">Picked (${P.length})</p>`;
      if (P.length) h += `<ul class="pd-list">${P.map((x, i) => `<li><span>${esc(pickLabel(o, sk, x))}</span><button data-s3unpick="${i}" aria-label="Drop it">×</button></li>`).join('')}</ul>`;
      const kinds = P.map(x => kindOf(sk, x)), fits = t => { const need = S3.CONS[t].picks; return t === 'onplane' ? kinds.length >= 1 && kinds.some(k => k === 'plane') && kinds.some(k => k !== 'plane') : need.length === kinds.length && need.every((k, i) => k === kinds[i] || (k === 'point' && kinds[i] === 'point')); };
      h += `<div class="s3-tools" role="group" aria-label="Add a constraint">${Object.entries(S3.CONS).map(([t, c]) => `<button data-s3con="${t}"${fits(t) ? '' : ' disabled'}>${c.label}</button>`).join('')}</div>`;
      h += `<div class="eacts"><button class="btn" data-s3="del"${P.length ? '' : ' disabled'}>Delete picked</button><button class="btn" data-s3="unpick"${P.length ? '' : ' disabled'}>Clear picks</button></div>`;
      h += `<p class="pd-note">Plane: pick points or a curve with a flat face (or use the plane below).</p>` + A.lab('On plane', `<select data-s3plane="1"><option value="">(add On plane…)</option>${planeOpts(o, f).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`);
      const one = P.length === 1 && kindOf(sk, P[0]) === 'point' ? sk.pts.find(p => p.id === P[0].id) : null;
      if (one) h += `<p class="sub">Point ${one.id}</p><div class="trio">${one.p.map((v, k) => `<input data-s3xyz="${k}" inputmode="decimal" value="${fmt(v)}" aria-label="${'XYZ'[k]}">`).join('')}</div>`;
    }
    if (sk.cons.length) {
      h += `<p class="sub">Constraints</p><ul class="pd-list">${sk.cons.map(c => { const T = S3.CONS[c.t], val = T && T.value === 'length' || T && T.value === 'angle';
        return `<li><span title="${esc(consLabel(o, sk, c))}">${esc(consLabel(o, sk, c))}</span>${val ? `<input data-s3dim="${c.cid}" inputmode="decimal" value="${fmt(c.v)}" style="width:64px" aria-label="${esc(T.label)}">` : ''}<button data-s3cdel="${c.cid}" aria-label="Delete constraint">×</button></li>`; }).join('')}</ul>`;
    }
    if (!sk.pts.length && !on) h += '<p class="pd-note">Empty. Edit it to draw lines, arcs and splines in space; a sweep, loft or surface can then follow it.</p>';
    return h;
  }
  function planeOpts(o, f) {
    const F = o.params.features, i = F.indexOf(f);
    return [['XY', 'XY plane'], ['YZ', 'YZ plane'], ['ZX', 'ZX plane'], ...F.slice(0, i).filter(x => x.type === 'dplane' && !x.suppressed).map(x => [x.id, x.name])];
  }
  const kindOf = (sk, x) => x.face ? 'plane' : sk.pts.some(p => p.id === x.id) ? 'point' : ((sk.ents.find(e => e.id === x.id) || {}).t === 'line' ? 'line' : 'curve');
  function pickLabel(o, sk, x) { if (x.face) return 'Face ' + BODY.label(o.params, x.face); const e = sk.ents.find(q => q.id === x.id); return e ? `${e.t} ${e.id}` : `point ${x.id}`; }
  function consLabel(o, sk, c) {
    const T = S3.CONS[c.t], n = id => { const e = sk.ents.find(q => q.id === id); return e ? `${e.t} ${id}` : `point ${id}`; };
    const where = c.t === 'onplane' ? ` on ${/^(XY|YZ|ZX|XZ)$/.test(c.ref) ? c.ref : BODY.label(o.params, c.ref) || c.ref}` : '';
    return `${T ? T.label : c.t} (${(c.refs || []).map(n).join(', ')})${where}${c.t === 'angle' ? ' °' : c.t === 'length' || c.t === 'distance' ? ' mm' : ''}`;
  }
  function onClick(o, e) {
    const f = ed && A.feat(o, ed.fid), t = e.target;
    const b = t.closest('[data-s3]');
    if (b) {
      const g = A.feat(o, A.st.fid); if (!g) return true;
      if (b.dataset.s3 === 'toggle') { if (editing(o, g)) close(); else start(o, g); return true; }
      if (!f) return true;
      if (b.dataset.s3 === 'plane') { cyclePlane(); return true; }
      if (b.dataset.s3 === 'unpick') { ed.picked = []; H.refresh(false); return true; }
      if (b.dataset.s3 === 'del') { const ids = ed.picked.filter(x => !x.face).map(x => x.id); ed.picked = []; edit(o, f, sk => ids.forEach(id => S3.remove(sk, id))); return true; }
    }
    const tb = t.closest('[data-s3tool]'); if (tb && f) { finishChain(); ed.tool = tb.dataset.s3tool; H.canvas.style.cursor = ed.tool === 'select' ? '' : 'crosshair'; H.refresh(false); return true; }
    const up = t.closest('[data-s3unpick]'); if (up && f) { ed.picked.splice(+up.dataset.s3unpick, 1); H.refresh(false); return true; }
    const cd = t.closest('[data-s3cdel]'); if (cd) { const g = A.feat(o, A.st.fid); if (g && g.sk3) edit(o, g, sk => { sk.cons = sk.cons.filter(c => c.cid !== +cd.dataset.s3cdel); }); return true; }
    const cb = t.closest('[data-s3con]'); if (cb && f) { addConstraint(o, f, cb.dataset.s3con); return true; }
    return false;
  }
  function onChange(o, e) {
    const t = e.target, g = A.feat(o, A.st.fid); if (!g || g.type !== 'sketch3d') return false;
    if (t.dataset.s3dim) { const v = H.readNum(t.value); if (v == null) { H.toast(`Can't use “${t.value.trim()}”.`, true); H.refresh(false); return true; } edit(o, g, sk => { const c = sk.cons.find(k => k.cid === +t.dataset.s3dim); if (c) c.v = v; }); return true; }
    if (t.dataset.s3xyz && ed) { const v = H.readNum(t.value), id = ed.picked[0] && ed.picked[0].id; if (v == null) { H.refresh(false); return true; } edit(o, g, sk => { const p = sk.pts.find(q => q.id === id); if (p) p.p[+t.dataset.s3xyz] = v; }); return true; }
    if (t.dataset.s3plane) { if (!t.value || !ed) return true; const refs = ed.picked.filter(x => !x.face).map(x => x.id); if (!refs.length) { H.toast('Pick the points or curves to put on the plane first.', true); H.refresh(false); return true; } ed.picked = []; edit(o, g, sk => refs.forEach(r => S3.addCons(sk, 'onplane', [r], { ref: t.value }))); return true; }
    return false;
  }
  function addConstraint(o, f, t) {
    const sk = sk3Of(f), P = ed.picked, T = S3.CONS[t];
    if (t === 'onplane') {
      const face = P.find(x => x.face), refs = P.filter(x => !x.face).map(x => x.id);
      ed.picked = []; edit(o, f, s => refs.forEach(r => S3.addCons(s, 'onplane', [r], { ref: face.face }))); return;
    }
    const refs = P.map(x => x.id), extra = {};
    if (T.value) { const v = S3.measure(sk, { t, refs }); if (v == null) return; extra.v = Array.isArray(v) ? v.map(x => Math.round(x * 1e6) / 1e6) : Math.round(v * 1e4) / 1e4; }
    ed.picked = [];
    edit(o, f, s => S3.addCons(s, t, refs, extra));
    const s = run().results[f.id]; if (s && !s.ok) H.toast(`${T.label}: ${s.error}. Ctrl+Z takes it back.`, true);
  }
  const run = () => { const c = cur(); return A.run(c.o); };

  /* ---------- editing in the viewport ---------- */
  function start(o, f) { A.endPick && A.endPick(); ed = { bid: o.id, fid: f.id, tool: sk3Of(f).pts.length ? 'select' : 'line', plane: 'XY', chain: [], hover: null, picked: [] }; H.canvas.style.cursor = ed.tool === 'select' ? '' : 'crosshair'; H.toast('3D sketch: ' + HINT[ed.tool] + ' Esc to close.'); H.refresh(false); }
  function close() { finishChain(); ed = null; H.canvas.style.cursor = ''; H.refresh(false); }
  function cyclePlane() { if (!ed) return; ed.plane = S3.nextPlane(ed.plane); H.coords(`3D sketch plane: ${ed.plane}`); H.refresh(false); }
  // the anchor the drawing plane passes through: the last point drawn, else the one under the cursor, else the origin
  function anchor(sk) { const id = ed.chain[ed.chain.length - 1]; const p = id != null && sk.pts.find(q => q.id === id); return p ? p.p : [0, 0, 0]; }
  function rayOf(e, r) {
    H.setRay(e);
    const inv = new THREE.Matrix4().copy(r.matrixWorld).invert(), o = H.ray.ray.origin.clone().applyMatrix4(inv), d = H.ray.ray.direction.clone().transformDirection(inv);
    return { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z] };
  }
  // what is under the cursor: a point of the sketch, a vertex, edge or face of the body, a datum, or the active plane
  function snapAt(e) {
    const c = cur(); if (!c) return null;
    const r = A.rootOf(c.o.id); if (!r) return null;
    const ray = rayOf(e, r), res = A.run(c.o), pre = A.preRun(c.o, c.f.id), sk = sk3Of(c.f), solved = (res.results[c.f.id] && res.results[c.f.id].pts) || sk.pts;
    const pxAt = p => H.pxAt(new THREE.Vector3(...p).applyMatrix4(r.matrixWorld)) || 0.1;
    const own = solved.map(p => ({ p: p.p, kind: 'point', ref: p.id }));
    const verts = []; for (const ed0 of pre.edges || []) { verts.push({ p: ed0.pts[0], kind: 'vertex', ref: ed0.key + '@0' }); if (!ed0.closed) verts.push({ p: ed0.pts[ed0.pts.length - 1], kind: 'vertex', ref: ed0.key + '@1' }); }
    const datums = [], dedges = [];
    for (const [id, d] of Object.entries(pre.datums || {})) { if (d.kind === 'point') datums.push({ p: d.p, kind: 'datum', ref: id }); else if (d.kind === 'axis') { const L = 500; dedges.push({ pts: [d.o.map((v, k) => v - d.d[k] * L), d.o.map((v, k) => v + d.d[k] * L)], kind: 'datum', ref: id }); } else if (d.o) datums.push({ p: d.o, kind: 'datum', ref: id }); }
    let face = null;
    if (pre.soup && pre.soup.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pre.soup, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); m.matrixWorld.copy(r.matrixWorld);
      const hit = H.ray.intersectObject(m, false)[0]; g.dispose();
      if (hit) { const p = hit.point.clone().applyMatrix4(new THREE.Matrix4().copy(r.matrixWorld).invert()); face = { p: [p.x, p.y, p.z], ref: pre.faces[pre.faceOf[hit.faceIndex]] }; }
    }
    // a plane face picked for On plane: in Select, a click on a flat face away from the sketch picks the face
    const plane = S3.planeThrough(ed.plane, anchor(sk));
    const s = S3.snap(ray, { points: own.concat(verts, datums), edges: (pre.edges || []).map(x => ({ pts: x.pts, ref: x.key, kind: 'edge' })).concat(dedges), face: ed.tool === 'select' ? null : face, plane }, { px: pxAt, tol: 9 });
    if (ed.tool === 'select') {
      // in Select: the nearest sketch point, else the nearest sketch curve, else a face
      const pt = s && s.kind === 'point' ? s : null; if (pt) return { kind: 'point', id: pt.ref, p: pt.p };
      const curves = (res.results[c.f.id] && res.results[c.f.id].wires) || []; let best = null;
      for (const w of curves) for (let i = 1; i < w.pts.length; i++) { const h = S3.segRay(w.pts[i - 1], w.pts[i], ray.o, ray.d), dd = h.dist / pxAt(h.p); if (dd < 8 && (!best || dd < best.dd)) best = { kind: 'ent', id: w.id, p: h.p, dd }; }
      if (best) return best;
      return face ? { kind: 'face', face: face.ref, p: face.p } : null;
    }
    return s;
  }
  function pointerMove(e) {
    if (!ed || !cur()) return false;
    const h = snapAt(e); ed.hover = h;
    H.coords(h ? `${h.kind === 'ent' ? 'curve' : h.kind}${h.p ? `  X ${h.p[0].toFixed(2)}  Y ${h.p[1].toFixed(2)}  Z ${h.p[2].toFixed(2)}` : ''}  · plane ${ed.plane}` : `3D sketch · plane ${ed.plane}`);
    A.updOverlay(); return true;
  }
  // a click: put down a point (reusing a sketch point under the cursor), or pick in Select
  function click(e) {
    const c = cur(); if (!ed || !c) return false;
    const h = snapAt(e); if (!h) return true;
    const { o, f } = c;
    if (ed.tool === 'select') {
      const x = h.kind === 'face' ? { face: h.face } : { id: h.id };
      if (h.kind === 'face') { const fi = BODY.faceInfo(A.preRun(o, f.id).polys, h.face); if (!fi || !fi.flat) { H.toast('Pick a flat face for On plane.', true); return true; } }
      const at = ed.picked.findIndex(q => q.face ? q.face === x.face : q.id === x.id);
      if (at >= 0) ed.picked.splice(at, 1); else ed.picked.push(x);
      H.refresh(false); return true;
    }
    const reuse = h.kind === 'point' ? h.ref : null;
    A.change(o, () => {
      const s = sk3Of(A.feat(o, f.id)), id = reuse != null && s.pts.some(p => p.id === reuse) ? reuse : S3.addPoint(s, h.p);
      if (ed.tool === 'point') { if (reuse == null) s.ents.push({ id: S3.newId(s), t: 'point', p: id }); return; }
      ed.chain.push(id);
      if (ed.tool === 'line' && ed.chain.length >= 2) {
        const a = ed.chain[ed.chain.length - 2], b = id; if (a === b) { ed.chain.pop(); return; }
        const L = S3.newId(s); s.ents.push({ id: L, t: 'line', a, b, plane: ed.plane });
        const pa = s.pts.find(p => p.id === a).p, pb = s.pts.find(p => p.id === b).p, al = S3.autoAlong(pa, pb);
        if (al) S3.addCons(s, al, [L]);
      }
      if (ed.tool === 'arc' && ed.chain.length === 3) { const [a, b, m] = ed.chain; s.ents.push({ id: S3.newId(s), t: 'arc', a, m, b, plane: ed.plane }); ed.chain = [b]; ed.arcFrom = b; }
      settle(o, A.feat(o, f.id));
    });
    return true;
  }
  function finishChain() {
    const c = cur(); if (!ed || !c) return;
    if (ed.tool === 'spline' && ed.chain.length >= 2) { const ids = ed.chain.slice(); A.change(c.o, () => { const s = sk3Of(A.feat(c.o, c.f.id)); s.ents.push({ id: S3.newId(s), t: 'spline', pts: ids, deg: Math.min(3, ids.length - 1) }); }); }
    ed.chain = []; ed.arcFrom = null;
  }
  function escape() {
    if (!ed) return false;
    if (ed.chain.length) { finishChain(); H.refresh(false); return true; }
    if (ed.picked.length) { ed.picked = []; H.refresh(false); return true; }
    close(); return true;
  }
  // keys while a 3D sketch is open: Tab turns the plane, Enter ends a chain, Delete removes what is picked
  document.addEventListener('keydown', e => {
    if (!ed || !cur()) return;
    const ae = document.activeElement; if (ae && ['INPUT', 'SELECT', 'TEXTAREA'].includes(ae.tagName)) return;
    if (e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); cyclePlane(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); finishChain(); H.refresh(false); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && ed.picked.length) { e.preventDefault(); e.stopImmediatePropagation(); const c = cur(), ids = ed.picked.filter(x => !x.face).map(x => x.id); ed.picked = []; edit(c.o, c.f, sk => ids.forEach(id => S3.remove(sk, id))); }
  }, true);

  /* ---------- overlay: points, what is picked, the snap, the rubber band and the plane ---------- */
  function overlay(o, f, res, line, px) {
    if (!f || f.type !== 'sketch3d') return;
    const T = H.T(), R = res.results[f.id] || {}, pts = R.pts || sk3Of(f).pts, on = editing(o, f);
    const picked = new Set(on ? ed.picked.filter(x => !x.face).map(x => x.id) : []);
    const mark = (p, col, s) => { const d = s * px; line([[p[0] - d, p[1], p[2]], [p[0] + d, p[1], p[2]]], col); line([[p[0], p[1] - d, p[2]], [p[0], p[1] + d, p[2]]], col); line([[p[0], p[1], p[2] - d], [p[0], p[1], p[2] + d]], col); };
    for (const p of pts) mark(p.p, picked.has(p.id) ? T.accent : T.ink, picked.has(p.id) ? 6 : 4);
    for (const w of R.wires || []) if (picked.has(w.id)) line(w.pts, T.accent, false, 2.4);
    if (!on) return;
    const h = ed.hover;
    if (h && h.p) mark(h.p, T.accent, 7);
    const last = ed.chain.length && pts.find(p => p.id === ed.chain[ed.chain.length - 1]);
    if (last && h && h.p && ed.tool !== 'select') line([last.p, h.p], T.accent, true);
    // the active plane: a square through the anchor
    const pl = S3.planeThrough(ed.plane, last ? last.p : (h && h.p) || [0, 0, 0]), s = 40 * px, q = (a, b) => pl.o.map((v, k) => v + pl.u[k] * a * s + pl.v[k] * b * s);
    line([q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), q(-1, -1)], T.muted, true);
  }

  /* ---------- sketch pictures on their sketch planes ---------- */
  const picGroup = new THREE.Group(); picGroup.name = 'sketch-pictures'; H.scene.add(picGroup);
  const tex = new Map(); // src → texture, loaded once
  function texOf(src) {
    let t = tex.get(src); if (t) return t;
    t = new THREE.TextureLoader().load(src, () => H.requestRender()); if ('colorSpace' in t && THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; else if (THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
    if (tex.size > 40) { for (const v of tex.values()) v.dispose(); tex.clear(); }
    tex.set(src, t); return t;
  }
  function pictures() {
    for (const c of [...picGroup.children]) { picGroup.remove(c); c.geometry.dispose(); c.material.dispose(); }
    if (rendering || !PIC) { H.requestRender(); return; }
    for (const [id, r] of H.roots) {
      const o = H.byId(id); if (!o || o.kind !== 'body' || !r.visible) continue;
      const pics = o.params.features.filter(f => f.type === 'sketch' && !f.suppressed && f.sk && Array.isArray(f.sk.pictures) && f.sk.pictures.length);
      if (!pics.length) continue;
      const res = A.run(o); r.updateMatrixWorld(true);
      for (const f of pics) {
        const R = res.results[f.id]; if (!R || !R.frame) continue;
        for (const p of PIC.clean(f.sk.pictures)) {
          if (!p.src) continue;
          const C = PIC.corners3(p, R.frame), g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute([...C[0], ...C[1], ...C[2], ...C[0], ...C[2], ...C[3]], 3));
          g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
          const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: texOf(p.src), transparent: true, opacity: p.opacity, side: THREE.DoubleSide, depthWrite: false }));
          m.matrixAutoUpdate = false; m.matrix.copy(r.matrixWorld); m.renderOrder = 5; m.raycast = () => {}; m.userData.picture = true;
          picGroup.add(m);
        }
      }
    }
    H.requestRender();
  }
  // rendering to an image leaves the pictures out
  function renderMode(on) { rendering = !!on; pictures(); }

  return { props, onClick, onChange, pointerMove, click, escape, overlay, pictures, renderMode, start, close, editing: () => !!ed, state: () => ed };
}
window.PlanformSketch3DUI = { install };
})();
