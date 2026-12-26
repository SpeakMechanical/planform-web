// Planform Scan UI: the Mesh panel of Planform 3D for imported STL, OBJ and PLY parts (scan to solid).
// The maths is planform-scan.js; this file only drives the page. planform-3d.html calls
// PlanformScanUI.install(host) with the few internals it needs, and adds props(o) to a mesh part's Properties.
//   Mesh      watertight report; repair, decimate and smooth (each makes new mesh data, so Undo brings the old back)
//   Fit       segment by normals or curvature, fit each region, show its RMS error; a fit becomes a datum or a feature
//   Section   cut with XY, XZ, YZ or a fitted plane, fit lines and arcs, make an editable sketch in a body
//   Solid     the mesh as a ScanSolid feature, faceted or with exact planes and cylinders where the fits close up
//   Deviation colour a body by its distance from the scan
(function () {
'use strict';
const CSS = `
.sc-box{border-top:1px solid var(--rule);margin-top:6px;padding-top:4px}
.sc-row{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:3px 0}
.sc-row input{width:56px}.sc-row select{max-width:150px}
.sc-row button{border:1px solid var(--rule);background:var(--paper);border-radius:3px;padding:2px 7px;font-size:12px}
.sc-row button:hover{border-color:var(--accent)}
.sc-rep{font-size:12px;margin:2px 0}.sc-rep.bad{color:var(--err)}.sc-rep.ok{color:var(--ok,#2a7)}
.sc-fits{list-style:none;margin:2px 0;padding:0;font-size:12px;display:flex;flex-direction:column;gap:2px;max-height:180px;overflow:auto}
.sc-fits li{display:flex;gap:4px;align-items:center}.sc-fits li span{flex:1;min-width:0}
.sc-fits li i{width:10px;height:10px;border-radius:2px;flex:none}
.sc-fits button{border:none;background:none;color:var(--accent);padding:0 3px;font-size:12px}
`;
function install(H) {
  const SC = window.PlanformScan, BODY = window.PlanformBody, THREE = H.THREE, esc = H.esc, fmt = H.fmt;
  if (!SC || !BODY) return null;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const ov = new THREE.Group(); H.scene.add(ov);
  const st = new Map(); // mesh id -> { mesh, report, seg, fits, by, angle, sec }
  const ui = { by: 'normals', angle: 20, keep: 50, iters: 5, plane: 'XY', offset: 0, target: '', exact: true, devOf: null };
  const COLS = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#76b7b2', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'];

  function data(o) {
    let s = st.get(o.params.mid);
    if (!s) {
      const soup = H.getMesh(o.params.mid); if (!soup) return null;
      const k = o.params.scale > 0 ? o.params.scale : 1, mesh = SC.weld(k === 1 ? soup : soup.map(v => v * k), 1e-6);
      s = { mesh, report: SC.report(mesh) }; st.set(o.params.mid, s);
    }
    return s;
  }
  function setMesh(o, mesh, msg) { // new mesh data under a new id, so Undo brings back the old
    H.pushUndo();
    const mid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), soup = SC.toSoup(mesh), r = SC.report(mesh);
    H.keepMesh(mid, soup); o.params = Object.assign({}, o.params, { mid, tris: mesh.T.length, scale: 1, open: r.openEdges });
    st.set(mid, { mesh, report: r }); clearOv(); H.refresh(); H.toast(`${msg} ${SC.describe(r)}.`, !r.watertight);
  }
  const bodies = () => H.objs().filter(b => b.kind === 'body');
  function target(o) { // the body features go into: the one picked, or a new one placed where the scan is
    let b = ui.target ? H.byId(+ui.target) : null;
    if (!b || b.kind !== 'body') { b = H.makeObj('body', { name: `${o.name} rebuilt` }); b.pos = o.pos.slice(); b.rot = o.rot.slice(); H.objs().push(b); ui.target = String(b.id); }
    return b;
  }
  function addFeatures(o, feats, msg) {
    H.pushUndo(); const b = target(o);
    // ids from the body itself, so they never clash with features already there
    const map = new Map(), tmp = { features: b.params.features.slice() };
    for (const f of feats) { const nf = BODY.newFeature(tmp, f.type); map.set(f.id, nf.id); tmp.features.push(nf); }
    for (const f of feats) {
      f.id = map.get(f.id);
      if (f.sketch && map.has(f.sketch)) f.sketch = map.get(f.sketch);
      if (f.support && f.support.datum && map.has(f.support.datum)) f.support = { datum: map.get(f.support.datum) };
      b.params.features.push(f);
    }
    H.refresh(); H.toast(`${msg} → ${b.name}.`);
  }

  /* ---------- overlays ---------- */
  function clearOv() { for (const c of [...ov.children]) { ov.remove(c); c.geometry && c.geometry.dispose(); c.material && c.material.dispose(); } H.requestRender(); }
  function place(o, obj) { const r = H.roots.get(o.id); if (r) { r.updateMatrixWorld(true); obj.matrixAutoUpdate = false; obj.matrix.copy(r.matrixWorld); } }
  function showRegions(o, s) {
    clearOv(); const pos = [], col = [], c = new THREE.Color();
    s.mesh.T.forEach((t, f) => { c.set(COLS[s.seg.of[f] % COLS.length]); for (const v of t) { pos.push(...s.mesh.V[v]); col.push(c.r, c.g, c.b); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1 })); place(o, m); ov.add(m); H.requestRender();
  }
  function showSection(o, sec) {
    const a = []; for (const l of sec.loops) for (let i = 1; i < l.pts3.length + (l.closed ? 1 : 0); i++) a.push(...l.pts3[i - 1], ...l.pts3[i % l.pts3.length]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    const L = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xd64545, depthTest: false })); L.renderOrder = 5; place(o, L); ov.add(L); H.requestRender();
  }
  function showDeviation(o, b, s) {
    const run = H.bodyRun(b); if (!run || !run.soup.length) return H.toast(`${b.name} has no solid to compare yet.`, true);
    const D = SC.deviation(run.soup, s.mesh), range = Math.max(D.max, 1e-3), col = [];
    for (const d of D.d) col.push(...SC.devColour(d, range));
    clearOv(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(run.soup, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2 })); place(b, m); ov.add(m); H.requestRender();
    ui.dev = { max: D.max, rms: D.rms, mean: D.mean, name: b.name };
  }

  /* ---------- Properties ---------- */
  function props(o) {
    const s = data(o); if (!s) return '';
    const r = s.report, bl = bodies();
    let h = `<div class="sc-box"><p class="sub">Mesh</p>
      <p class="sc-rep ${r.watertight ? 'ok' : 'bad'}">${esc(SC.describe(r))}</p>
      <div class="sc-row"><button data-sc="repair" title="Drop degenerate, duplicate and non-manifold faces, wind them one way and outward, fill holes">Repair</button>
        <button data-sc="decimate" title="Quadric error decimation">Decimate to</button><input id="sc-keep" value="${ui.keep}" aria-label="Percent of triangles to keep">%
        <button data-sc="smooth" title="Taubin smoothing: takes noise off without shrinking">Smooth</button><input id="sc-iters" value="${ui.iters}" aria-label="Smoothing passes">×</div>
      <p class="sub">Segment and fit</p>
      <div class="sc-row"><select id="sc-by"><option value="normals"${ui.by === 'normals' ? ' selected' : ''}>By normals</option><option value="curvature"${ui.by === 'curvature' ? ' selected' : ''}>By curvature</option></select>
        <input id="sc-angle" value="${ui.angle}" aria-label="Edge angle">° <button data-sc="segment">Segment and fit</button>${s.seg ? '<button data-sc="clear">Hide</button>' : ''}</div>`;
    if (s.fits) h += `<ul class="sc-fits">${s.fits.map((F, k) => `<li><i style="background:${COLS[k % COLS.length]}"></i><span title="${esc(SC.fitText(F))}">${k + 1}. ${esc(SC.fitText(F))} · RMS ${Number.isFinite(F.rms) ? fmt(F.rms) : '–'} mm</span>${F.kind === 'plane' ? `<button data-sc="datum" data-k="${k}">Datum</button>` : ''}${F.kind === 'cylinder' ? `<button data-sc="datum" data-k="${k}">Axis</button><button data-sc="feature" data-k="${k}">Feature</button>` : ''}${F.kind === 'cone' || F.kind === 'sphere' ? `<button data-sc="datum" data-k="${k}">Datum</button>` : ''}${F.kind === 'freeform' && F.surface ? `<button data-sc="feature" data-k="${k}" title="A Freeform surface through the fitted B-spline, its control net editable">Surface</button>` : ''}</li>`).join('')}</ul>`;
    const planes = (s.fits || []).map((F, k) => F.kind === 'plane' ? `<option value="r${k}"${ui.plane === 'r' + k ? ' selected' : ''}>Region ${k + 1} plane</option>` : '').join('');
    h += `<p class="sub">Section to sketch</p>
      <div class="sc-row"><select id="sc-plane">${['XY', 'XZ', 'YZ'].map(p => `<option${ui.plane === p ? ' selected' : ''}>${p}</option>`).join('')}${planes}</select>
        <span>at</span><input id="sc-off" value="${fmt(ui.offset)}" aria-label="Offset along the plane's normal"> <button data-sc="section" title="Cut the mesh, fit lines and arcs, and make an editable sketch">Make sketch</button></div>
      <p class="sub">Into body</p>
      <div class="sc-row"><select id="sc-target"><option value="">New body</option>${bl.map(b => `<option value="${b.id}"${String(b.id) === ui.target ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
        <button data-sc="solid" title="The whole mesh as a solid (ScanSolid)">Mesh to solid</button>
        <label title="Fitted planes and cylinders become exact faces where they close up"><input type="checkbox" id="sc-exact"${ui.exact ? ' checked' : ''}> exact faces</label></div>
      <div class="sc-row"><button data-sc="deviation" title="Colour the body by its distance from this scan"${bl.length ? '' : ' disabled'}>Deviation map</button>${ui.dev ? `<output>${esc(ui.dev.name)}: max ${fmt(ui.dev.max)} mm, RMS ${fmt(ui.dev.rms)} mm</output>` : ''}</div></div>`;
    return h;
  }
  const num = (id, d) => { const el = document.getElementById(id); const v = el ? H.readNum(el.value) : null; return v == null ? d : v; };
  function onChange(e) {
    const id = e.target.id; if (!/^sc-/.test(id)) return;
    if (id === 'sc-by') ui.by = e.target.value; if (id === 'sc-plane') ui.plane = e.target.value; if (id === 'sc-target') ui.target = e.target.value;
    if (id === 'sc-exact') ui.exact = e.target.checked; if (id === 'sc-angle') ui.angle = num(id, 20); if (id === 'sc-off') ui.offset = num(id, 0);
    if (id === 'sc-keep') ui.keep = num(id, 50); if (id === 'sc-iters') ui.iters = num(id, 5);
  }
  function segmentFit(o, s) {
    s.seg = SC.segment(s.mesh, { by: ui.by, angle: ui.angle }); s.fits = SC.fitRegions(s.mesh, s.seg);
    return s;
  }
  function onClick(e) {
    const btn = e.target.closest('[data-sc]'); if (!btn) return;
    const o = H.cur(); if (!o || o.kind !== 'mesh') return;
    const s = data(o); if (!s) return H.toast('The mesh data is missing from this browser.', true);
    ['sc-angle', 'sc-off', 'sc-keep', 'sc-iters'].forEach(id => onChange({ target: document.getElementById(id) || { id: '' } }));
    const what = btn.dataset.sc, k = +btn.dataset.k;
    try {
      if (what === 'repair') { const R = SC.repair(s.mesh), L = R.log; return setMesh(o, R.mesh, `Repaired: ${L.holes} hole${L.holes === 1 ? '' : 's'} filled, ${L.flipped} face${L.flipped === 1 ? '' : 's'} turned, ${L.duplicates + L.degenerate + L.nonManifold} bad face${L.duplicates + L.degenerate + L.nonManifold === 1 ? '' : 's'} dropped.`); }
      if (what === 'decimate') { const D = SC.decimate(s.mesh, s.mesh.T.length * Math.max(1, Math.min(100, ui.keep)) / 100); return setMesh(o, D.mesh, `Decimated to ${D.mesh.T.length.toLocaleString()} triangles.`); }
      if (what === 'smooth') return setMesh(o, SC.smooth(s.mesh, { iterations: Math.max(1, Math.round(ui.iters)) }), 'Smoothed.');
      if (what === 'segment') { segmentFit(o, s); showRegions(o, s); H.refresh(false); return H.toast(`${s.seg.regions.length} regions: ${['plane', 'cylinder', 'sphere', 'cone', 'freeform'].map(t => [t, s.fits.filter(F => F.kind === t).length]).filter(x => x[1]).map(x => `${x[1]} ${x[0]}${x[1] > 1 ? 's' : ''}`).join(', ')}.`); }
      if (what === 'clear') { delete s.seg; delete s.fits; clearOv(); return H.refresh(false); }
      if (what === 'datum' || what === 'feature') {
        const F = s.fits[k], { P, N } = SC.regionPoints(s.mesh, s.seg.regions[k].faces), b = ui.target ? H.byId(+ui.target) : null;
        return addFeatures(o, SC.featuresFromFit(BODY, b && b.kind === 'body' ? b.params : { features: [] }, F, { asFeature: what === 'feature', points: P, normals: N, name: `Region ${k + 1} ${F.kind}` }), what === 'feature' ? `Region ${k + 1}: ${SC.fitText(F)} as a feature` : `Region ${k + 1}: a datum`);
      }
      if (what === 'section') {
        let plane, opt = {};
        if (/^r\d+$/.test(ui.plane)) { const F = s.fits && s.fits[+ui.plane.slice(1)]; if (!F) throw new Error('Segment and fit first'); plane = { o: F.o.map((v, i) => v + F.n[i] * ui.offset), n: F.n }; }
        else { const Fr = BODY.frameOfPlane(ui.plane); plane = { o: Fr.n.map(v => v * ui.offset), n: Fr.n, u: Fr.u }; opt = { plane: ui.plane, offset: ui.offset }; }
        const sec = SC.section(s.mesh, plane); if (!sec.loops.length) throw new Error('The plane misses the mesh: change the offset');
        const outs = SC.fitSection(sec); clearOv(); showSection(o, sec);
        const n = outs.reduce((a, l) => a + l.prims.length, 0);
        return addFeatures(o, SC.featuresFromSection(BODY, { features: [] }, sec, outs, opt), `Section: ${n} line${n === 1 ? '' : 's'}, arcs and circles in a sketch`);
      }
      if (what === 'solid') {
        let faces = null, mesh = s.mesh, F = null, note = '';
        if (ui.exact) { if (!s.fits) segmentFit(o, s); const X = SC.exactSolid(s.mesh, s.seg, s.fits); if (X.ok) { faces = X.faces; mesh = X.mesh; F = s.seg.of; } else note = ` Faceted: ${X.why}.`; }
        const b = ui.target ? H.byId(+ui.target) : null, f = SC.solidFeature(BODY, b && b.kind === 'body' ? b.params : { features: [] }, mesh, { faces, file: o.name });
        if (F) f.mesh.F = Array.from(F);
        if (!s.report.watertight) note += ' The mesh is not watertight: Repair it first, or the exact kernel may not close it.';
        return addFeatures(o, [f], `${faces ? `Solid with ${faces.length} exact faces` : 'Faceted solid'} from ${mesh.T.length.toLocaleString()} triangles.${note}`);
      }
      if (what === 'deviation') {
        const b = (ui.target && H.byId(+ui.target)) || bodies()[bodies().length - 1]; if (!b) throw new Error('Make a body first');
        showDeviation(o, b, s); H.refresh(false); return;
      }
    } catch (err) { H.toast(err.message, true); }
  }
  return { props, onChange, onClick, clear: clearOv, state: st };
}
window.PlanformScanUI = { install };
})();
