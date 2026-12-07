// Planform Body UI: the Part Design mode of Planform 3D (feature tree, feature editors, face and edge picking,
// sketch display and the sketch editor). The geometry is planform-body.js; this file only drives the page.
// planform-3d.html calls PlanformBodyUI.install(host) with the few internals it needs (see `host` there).
(function () {
'use strict';
const CSS = `
.row.pd-row{cursor:pointer;opacity:1}
.row.pd-row.pd-sel{background:var(--accent-soft);box-shadow:inset 2px 0 0 var(--accent)}
.row.pd-row.pd-off .nm{text-decoration:line-through;opacity:.6}
.row.pd-row .bd.pd-err{color:var(--err);opacity:1;font-weight:600}
.row.pd-row .bd.pd-warn{color:var(--warn);opacity:1}
.pd-ic{width:14px;height:14px;display:grid;place-items:center}
.pd-ic svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.4}
.pd-add{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 2px}
.pd-add button{border:1px solid var(--rule);background:var(--paper);border-radius:3px;padding:2px 7px;font-size:12px}
.pd-add button:hover{border-color:var(--accent)}
.pd-list{list-style:none;margin:2px 0;padding:0;display:flex;flex-direction:column;gap:2px;font-size:12.5px}
.pd-list li{display:flex;align-items:center;gap:6px}
.pd-list li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pd-list button{border:none;background:none;color:var(--muted);padding:0 4px}
.pd-chk{display:flex;flex-direction:column;gap:2px;font-size:12.5px}
.pd-chk label{display:flex;gap:6px;align-items:center}
.pd-sk{position:fixed;inset:0;z-index:11;background:#0008;display:grid;place-items:center;padding:12px}
.pd-sk .sheet{width:min(1280px,100%);height:100%;max-height:100%;padding:10px;gap:8px}
.pd-sk iframe{flex:1;width:100%;border:1px solid var(--rule);border-radius:4px;background:var(--paper)}
`;
const ICON = {
  sketch: '<path d="M2 12l3-1 7-7-2-2-7 7z"/><path d="M8.5 3.5l2 2"/>',
  pad: '<path d="M2 9h8v3H2zM2 9l2-2h8l-2 2M12 7v3l-2 2"/><path d="M7 5V1.5M5.5 3L7 1.5 8.5 3"/>',
  pocket: '<path d="M1.5 6h11v6.5h-11z"/><path d="M5 6v3h4V6"/>',
  revolution: '<path d="M7 1v12" stroke-dasharray="1.5 1.5"/><path d="M7 3h3l1 3-1 5H7"/>',
  groove: '<path d="M7 1v12" stroke-dasharray="1.5 1.5"/><path d="M7 2h4v4h-2v2h2v4H7"/>',
  fillet: '<path d="M2 12V7a5 5 0 0 1 5-5h5"/>',
  chamfer: '<path d="M2 12V6l4-4h6"/>',
  linear: '<rect x="1" y="5" width="3.5" height="3.5"/><rect x="5.3" y="5" width="3.5" height="3.5"/><rect x="9.6" y="5" width="3.5" height="3.5"/>',
  polar: '<circle cx="7" cy="7" r="5" stroke-dasharray="1.5 1.5"/><circle cx="7" cy="2" r="1.3"/><circle cx="11.3" cy="9.5" r="1.3"/><circle cx="2.7" cy="9.5" r="1.3"/>',
  mirror: '<path d="M7 1v12" stroke-dasharray="1.5 1.5"/><path d="M5 3L2 7l3 4zM9 3l3 4-3 4z"/>',
};
const ADDS = ['sketch', 'pad', 'pocket', 'revolution', 'groove', 'fillet', 'chamfer', 'linear', 'polar', 'mirror'];
const SOLIDS = ['pad', 'pocket', 'revolution', 'groove'];
const REF_LAYER = 90;

function install(H) {
  const THREE = H.THREE, BODY = window.PlanformBody, SK = window.PlanformSketch, esc = H.esc, fmt = H.fmt;
  const clone = o => JSON.parse(JSON.stringify(o));
  if (!BODY) return null;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  // st.bid/st.fid: the feature open in Properties; st.pick: { kind: 'face' | 'edges', bid, fid, pre, mesh? }
  const st = { bid: null, fid: null, pick: null, hover: null, runs: new Map(), pres: new Map() };
  const ov = new THREE.Group(); H.scene.add(ov);

  /* ---------- rebuilds ---------- */
  const segOf = o => Math.max(16, Math.min(256, (o.params.seg | 0) || 48));
  function run(o) {
    const k = JSON.stringify(o.params); let r = st.runs.get(k);
    if (!r) { if (st.runs.size > 30) st.runs.clear(); r = BODY.rebuild(o.params, { seg: segOf(o) }); st.runs.set(k, r); }
    return r;
  }
  function preRun(o, fid) { // the body as it is just before feature fid
    const F = o.params.features, i = F.findIndex(f => f.id === fid);
    const k = JSON.stringify(o.params) + '|' + fid; let r = st.pres.get(k);
    if (!r) { if (st.pres.size > 10) st.pres.clear(); r = i <= 0 ? BODY.rebuild({ features: [] }) : BODY.rebuild(o.params, { seg: segOf(o), upto: F[i - 1].id }); st.pres.set(k, r); }
    return r;
  }
  function geom(o) {
    const r = run(o), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(r.soup, 3));
    if (r.soup.length) H.smoothNormals(g, 30); else g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    const a = []; for (const e of r.edges) for (let i = 1; i < e.pts.length; i++) a.push(...e.pts[i - 1], ...e.pts[i]);
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    g.userData.edges = eg;
    return g;
  }
  const exactErrors = o => { const x = H.exactRes(o); return (x && x.errors) || {}; };
  const feat = (o, fid) => o.params.features.find(f => f.id === fid);
  const cur = () => { const o = st.bid != null ? H.byId(st.bid) : null; return o && o.kind === 'body' && H.sel.has(o.id) ? o : null; };

  /* ---------- tree ---------- */
  function statusOf(o, f) {
    const R = run(o).results[f.id] || {}, xe = exactErrors(o)[f.id];
    if (f.suppressed) return ['off', '', 'Suppressed'];
    if (!R.ok) return ['⚠', 'pd-err', R.error];
    if (xe) return ['⚠', 'pd-err', 'Exact geometry: ' + xe];
    if (R.warn) return ['!', 'pd-warn', R.warn];
    if (f.type === 'sketch' && R.sketch && R.sketch.dof) return [`${R.sketch.dof} dof`, '', `${R.sketch.dof} degrees of freedom left: add constraints to fix the sketch fully`];
    return ['', '', ''];
  }
  function treeRows(o) {
    return o.params.features.map(f => {
      const [b, cls, tip] = statusOf(o, f), on = st.bid === o.id && st.fid === f.id;
      return `<div class="row child pd-row${on ? ' pd-sel' : ''}${f.suppressed ? ' pd-off' : ''}" data-id="${o.id}" data-fid="${esc(f.id)}" role="button" tabindex="0" title="${esc(tip)}"><span class="pd-ic"><svg viewBox="0 0 14 14">${ICON[f.type] || ''}</svg></span><span class="nm">${esc(f.name)}</span><span class="bd ${cls}">${esc(b)}</span><span></span></div>`;
    }).join('');
  }
  function badge(o) { const r = run(o), n = o.params.features.filter(f => !f.suppressed && (!(r.results[f.id] || {}).ok || exactErrors(o)[f.id])).length; return n ? `⚠ ${n}` : `${o.params.features.length} feat.`; }
  function focus(bid, fid) { endPick(); st.bid = bid; st.fid = fid; }

  /* ---------- properties ---------- */
  const num = (key, v, extra = '') => `<input data-pf="${key}" inputmode="decimal" value="${fmt(+v || 0)}" ${extra}>`;
  const chk = (key, v, lab) => `<label class="prop"><span>${lab}</span><input type="checkbox" data-pf="${key}"${v ? ' checked' : ''} style="width:auto;justify-self:start"></label>`;
  const sel = (key, v, opts) => `<select data-pf="${key}">${opts.map(([val, lab]) => `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
  const sketchesBefore = (o, f) => { const F = o.params.features, i = F.indexOf(f); return F.slice(0, i < 0 ? F.length : i).filter(x => x.type === 'sketch'); };
  function dimLabel(c, ents) {
    const T = SK && SK.TYPES[c.t], name = r => { const e = ents.find(x => x.id === r.id); return e ? `${e.t} ${e.id}` : `#${r.id}`; };
    return `${T ? T.label : c.t} (${c.refs.map(name).join(', ')})`;
  }
  function props(o) {
    const r = run(o), F = o.params.features, f = st.bid === o.id ? feat(o, st.fid) : null;
    const bad = F.filter(x => !x.suppressed && !(r.results[x.id] || {}).ok);
    let h = `<p class="sub">Part Design body</p>
      <div class="pd-add" role="group" aria-label="Add a feature">${ADDS.map(t => `<button data-padd="${t}" title="Add a ${BODY.FEATURES[t].label} after the selected feature">${BODY.FEATURES[t].label.replace('Pattern', '')}</button>`).join('')}</div>`;
    if (bad.length) h += `<p class="smsg err">${bad.length} feature${bad.length > 1 ? 's' : ''} failed: ${bad.map(x => `<b>${esc(x.name)}</b>`).join(', ')}. The features after a failed one are rebuilt without it.</p>`;
    if (!F.length || (F.length === 1 && F[0].type === 'sketch' && !F[0].sk.ents.length)) h += `<div class="sbtns"><button class="btn" data-pa="example">Load the example plate</button></div>`;
    if (f) h += featureBlock(o, f, r);
    else h += `<p class="smsg">Click a feature under ${esc(o.name)} in Objects to edit it. Changing a feature rebuilds everything after it.</p>`;
    h += `<p class="sub">Body</p><label class="prop"><span title="Facets per full turn of round faces on the mesh (the exact kernel ignores this)">Segments per turn</span>${num('seg', segOf(o), 'data-pb="1" inputmode="numeric"')}</label>`;
    return h;
  }
  function featureBlock(o, f, r) {
    const R = r.results[f.id] || {}, K = BODY.FEATURES[f.type], xe = exactErrors(o)[f.id];
    let h = `<p class="sub">${esc(f.name)} · ${esc(K.label)}</p>`;
    if (f.suppressed) h += '<p class="smsg">Suppressed: left out of the rebuild.</p>';
    else if (!R.ok) h += `<p class="smsg err">${esc(R.error)}</p>`;
    else if (R.warn) h += `<p class="smsg">${esc(R.warn)}</p>`;
    if (xe) h += `<p class="smsg err">Exact geometry: ${esc(xe)}</p>`;
    h += `<div class="props"><label class="prop"><span>Name</span><input data-pf="name" value="${esc(f.name)}"></label>`;
    const sketchOpts = [['', '(pick a sketch)'], ...sketchesBefore(o, f).map(s => [s.id, s.name])];
    switch (f.type) {
      case 'sketch': {
        const sup = f.support || { plane: 'XY' }, onFace = !!sup.face;
        const opts = [['XY', 'XY plane'], ['XZ', 'XZ plane'], ['YZ', 'YZ plane']]; if (onFace) opts.push(['face', 'Face: ' + BODY.label(o.params, sup.face)]);
        h += `<label class="prop"><span>On</span>${sel('support', onFace ? 'face' : sup.plane, opts)}</label>
          <div class="eacts"><button class="btn" data-pa="pickface"${st.pick && st.pick.kind === 'face' ? ' aria-pressed="true"' : ''}>${st.pick && st.pick.kind === 'face' ? 'Picking… (Esc)' : 'Pick a flat face'}</button><button class="btn primary" data-pa="edit">Edit sketch…</button></div>
          <label class="prop"><span>Offset (mm)</span>${num('offset', f.offset)}</label>`;
        const S = R.sketch;
        if (S) h += `<div class="prop"><span>Profiles</span><output>${S.profiles} closed${S.open ? `, ${S.open} open` : ''}</output></div>
          <div class="prop"><span>Constraints</span><output>${S.constraints}${S.dof != null ? ` · ${S.dof ? S.dof + ' dof left' : 'fully constrained'}` : ''}${S.redundant ? ' · redundant' : ''}</output></div>`;
        const ents = (r.sketches[f.id] && r.sketches[f.id].ents) || f.sk.ents;
        const dims = (f.sk.cons || []).filter(c => SK && SK.TYPES[c.t] && (SK.TYPES[c.t].value === 'length' || SK.TYPES[c.t].value === 'angle'));
        if (dims.length) h += `<p class="sub">Dimensions</p>` + dims.map(c => `<label class="prop"><span title="${esc(dimLabel(c, ents))}">${esc(dimLabel(c, ents))}</span><input data-pdim="${c.cid}" inputmode="decimal" value="${fmt(c.v)}"></label>`).join('');
        break;
      }
      case 'pad': case 'pocket':
        h += `<label class="prop"><span>Sketch</span>${sel('sketch', f.sketch, sketchOpts)}</label>`;
        if (f.type === 'pocket') h += chk('through', f.through, 'Through all');
        if (!(f.type === 'pocket' && f.through)) h += `<label class="prop"><span>Length (mm)</span>${num('length', f.length)}</label>`;
        h += chk('reversed', f.reversed, 'Reversed');
        if (f.type === 'pad') h += chk('midplane', f.midplane, 'Symmetric to plane');
        break;
      case 'revolution': case 'groove': {
        h += `<label class="prop"><span>Sketch</span>${sel('sketch', f.sketch, sketchOpts)}</label>`;
        const s = r.sketches[f.sketch], lines = s ? s.ents.filter(e => e.t === 'line') : [];
        const axes = [['V', 'Sketch V axis'], ['H', 'Sketch H axis'], ...lines.map(e => [String(e.id), `Line ${e.id}${BODY.isConstruction(e, (feat(o, f.sketch) || {}).sk && feat(o, f.sketch).sk.layers) ? ' (construction)' : ''}`])];
        h += `<label class="prop"><span>Axis</span>${sel('axis', f.axis, axes)}</label><label class="prop"><span>Angle (°)</span>${num('angle', f.angle)}</label>` + chk('reversed', f.reversed, 'Reversed');
        break;
      }
      case 'fillet': case 'chamfer': {
        const key = f.type === 'fillet' ? 'r' : 'd', picking = st.pick && st.pick.kind === 'edges' && st.pick.fid === f.id;
        h += `<label class="prop"><span>${f.type === 'fillet' ? 'Radius' : 'Size'} (mm)</span>${num(key, f[key])}</label>
          <div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickedges">${picking ? 'Done picking' : 'Pick edges'}</button><output>${f.edges.length} edge${f.edges.length === 1 ? '' : 's'}</output></div>`;
        if (f.edges.length) h += `<ul class="pd-list">${f.edges.map((k, i) => `<li><span title="${esc(k)}">${esc(BODY.label(o.params, k))}</span><button data-pedel="${i}" title="Drop this edge" aria-label="Drop this edge">×</button></li>`).join('')}</ul>`;
        break;
      }
      case 'linear': case 'polar': case 'mirror': {
        const before = o.params.features.slice(0, o.params.features.indexOf(f)).filter(x => SOLIDS.includes(x.type));
        h += `<p class="sub">Features to ${f.type === 'mirror' ? 'mirror' : 'repeat'}</p><div class="pd-chk">${before.length ? before.map(x => `<label><input type="checkbox" data-pfeat="${esc(x.id)}"${f.features.includes(x.id) ? ' checked' : ''}> ${esc(x.name)}</label>`).join('') : '<span class="empty">Add a pad, pocket, revolution or groove first.</span>'}</div>`;
        const dirs = ['X', 'Y', 'Z', '-X', '-Y', '-Z'].map(d => [d, d]);
        if (f.type === 'linear') h += `<label class="prop"><span>Direction</span>${sel('dir', f.dir, dirs)}</label><label class="prop"><span>Length (mm)</span>${num('length', f.length)}</label><label class="prop"><span>Occurrences</span>${num('count', f.count, 'inputmode="numeric"')}</label>`;
        if (f.type === 'polar') h += `<label class="prop"><span>Axis</span>${sel('axis', f.axis, dirs.slice(0, 3))}</label><label class="prop"><span>Angle (°)</span>${num('angle', f.angle)}</label><label class="prop"><span>Occurrences</span>${num('count', f.count, 'inputmode="numeric"')}</label>`;
        if (f.type === 'mirror') h += `<label class="prop"><span>Plane</span>${sel('plane', f.plane, [['YZ', 'YZ plane'], ['XZ', 'XZ plane'], ['XY', 'XY plane']])}</label>`;
        h += `<p class="sub">${f.type === 'polar' ? 'Axis through' : f.type === 'mirror' ? 'Plane through' : ''}</p>`;
        if (f.type !== 'linear') h += `<div class="trio">${(f.origin || [0, 0, 0]).map((v, i) => num('origin-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
        break;
      }
    }
    if (R.ok && !f.suppressed && R.volume != null && f.type !== 'sketch') h += `<div class="prop"><span>Volume after it</span><output>${fmt(R.volume / 1000)} cm³</output></div>`;
    const i = o.params.features.indexOf(f), deps = BODY.dependents(o.params, f.id);
    h += `</div><div class="eacts"><button class="btn" data-pa="up"${i ? '' : ' disabled'} title="Move up in the history">↑</button><button class="btn" data-pa="down"${i < o.params.features.length - 1 ? '' : ' disabled'} title="Move down in the history">↓</button>
      <button class="btn" data-pa="suppress">${f.suppressed ? 'Unsuppress' : 'Suppress'}</button><button class="btn" data-pa="delete" title="${deps.length ? `${deps.length} later feature${deps.length > 1 ? 's' : ''} use${deps.length > 1 ? '' : 's'} it` : ''}">Delete</button><button class="btn" data-pa="close">Close</button></div>`;
    return h;
  }

  /* ---------- editing ---------- */
  function change(o, fn) { H.pushUndo(); fn(); H.refresh(); }
  function addFeature(o, type) {
    const F = o.params.features, at = st.bid === o.id && feat(o, st.fid) ? F.indexOf(feat(o, st.fid)) + 1 : F.length;
    const f = BODY.newFeature(o.params, type), before = F.slice(0, at), r = run(o);
    const lastSketch = before.filter(x => x.type === 'sketch').pop(), selF = feat(o, st.fid);
    if (SOLIDS.includes(type)) f.sketch = selF && selF.type === 'sketch' ? selF.id : lastSketch ? lastSketch.id : '';
    if (['linear', 'polar', 'mirror'].includes(type)) { const s = selF && SOLIDS.includes(selF.type) ? selF : before.filter(x => SOLIDS.includes(x.type)).pop(); f.features = s ? [s.id] : []; }
    if (type === 'polar' && r.polys.length) { // round the middle of the body by default
      const b = r.soup.reduce((a, v, i) => { const k = i % 3; a[k] = Math.min(a[k], v); a[k + 3] = Math.max(a[k + 3], v); return a; }, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      f.origin = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, 0].map(v => Math.round(v * 1000) / 1000);
    }
    change(o, () => { F.splice(at, 0, f); st.bid = o.id; st.fid = f.id; });
    if (type === 'sketch') { if (run(o).results[f.id] && preRun(o, f.id).polys.length) startPick(o, f, 'face'); else openSketch(o, f); }
    if (type === 'fillet' || type === 'chamfer') startPick(o, f, 'edges');
  }
  function onChange(e) {
    const o = cur(), t = e.target; if (!o) return false;
    if (t.dataset.pb) { const v = parseInt(t.value, 10); if (v >= 16 && v <= 256) change(o, () => { o.params.seg = v; }); else { H.toast('Segments per turn: 16 to 256.', true); H.refresh(false); } return true; }
    const f = feat(o, st.fid); if (!f) return false;
    if (t.dataset.pdim) {
      const v = H.readNum(t.value); if (v == null || !(v > 0) && t.value.trim() !== '0') { H.toast(`Can't use “${t.value.trim()}” as a dimension.`, true); H.refresh(false); return true; }
      change(o, () => { const c = f.sk.cons.find(k => k.cid === +t.dataset.pdim); if (c) c.v = v; const s = BODY.solveSketch(f.sk); if (s.status.ok) f.sk.ents = s.ents; });
      return true;
    }
    if (t.dataset.pfeat) { change(o, () => { const id = t.dataset.pfeat; f.features = t.checked ? [...new Set([...f.features, id])] : f.features.filter(x => x !== id); f.features.sort((a, b) => o.params.features.findIndex(x => x.id === a) - o.params.features.findIndex(x => x.id === b)); }); return true; }
    const k = t.dataset.pf; if (!k) return false;
    if (k === 'name') { change(o, () => { f.name = t.value.trim() || f.name; }); return true; }
    if (t.type === 'checkbox') { change(o, () => { f[k] = t.checked; }); return true; }
    if (k === 'support') {
      if (t.value === 'face') return true;
      change(o, () => { f.support = { plane: t.value }; }); return true;
    }
    if (['sketch', 'axis', 'dir', 'plane'].includes(k)) { change(o, () => { f[k] = t.value; }); return true; }
    const v = H.readNum(t.value); if (v == null) { H.toast(`Can't use “${t.value.trim()}”.`, true); H.refresh(false); return true; }
    if (k.startsWith('origin-')) { change(o, () => { f.origin = (f.origin || [0, 0, 0]).slice(); f.origin[+k.slice(7)] = v; }); return true; }
    change(o, () => { f[k] = k === 'count' ? Math.round(v) : v; });
    return true;
  }
  function onClick(e) {
    const o = cur(); if (!o) return false;
    const add = e.target.closest('[data-padd]'); if (add) { addFeature(o, add.dataset.padd); return true; }
    const del = e.target.closest('[data-pedel]'); const f = feat(o, st.fid);
    if (del && f) { change(o, () => { f.edges.splice(+del.dataset.pedel, 1); }); if (st.pick) updOverlay(); return true; }
    const b = e.target.closest('[data-pa]'); if (!b) return false;
    const a = b.dataset.pa, F = o.params.features;
    if (a === 'example') { change(o, () => { o.params.features = example(); st.bid = o.id; st.fid = null; }); H.fitSel(); return true; }
    if (!f) return true;
    const i = F.indexOf(f);
    if (a === 'up' && i > 0) change(o, () => { F.splice(i, 1); F.splice(i - 1, 0, f); });
    else if (a === 'down' && i < F.length - 1) change(o, () => { F.splice(i, 1); F.splice(i + 1, 0, f); });
    else if (a === 'suppress') change(o, () => { f.suppressed = !f.suppressed; });
    else if (a === 'delete') { endPick(); const deps = BODY.dependents(o.params, f.id); change(o, () => { F.splice(i, 1); st.fid = null; }); H.toast(`${f.name} deleted.${deps.length ? ` ${deps.length} feature${deps.length > 1 ? 's' : ''} used it and will show what broke.` : ''} Ctrl+Z brings it back.`); }
    else if (a === 'close') { endPick(); st.fid = null; H.refresh(false); }
    else if (a === 'edit') openSketch(o, f);
    else if (a === 'pickface') st.pick && st.pick.kind === 'face' ? endPick(true) : startPick(o, f, 'face');
    else if (a === 'pickedges') st.pick && st.pick.kind === 'edges' ? endPick(true) : startPick(o, f, 'edges');
    return true;
  }

  /* ---------- picking faces and edges in the viewport ---------- */
  function startPick(o, f, kind) {
    endPick();
    const pre = preRun(o, f.id);
    if (kind === 'face' && !pre.polys.length) { H.toast('There is no solid before this sketch yet: put it on a plane.', true); return; }
    if (kind === 'edges' && !pre.edges.length) { H.toast('There are no edges before this feature to pick.', true); return; }
    st.pick = { kind, bid: o.id, fid: f.id, pre };
    if (kind === 'face') {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pre.soup, 3));
      st.pick.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      H.toast('Click a flat face for the sketch. Esc to stop.');
    } else H.toast('Click edges to add or drop them. Esc or Done picking when finished.');
    st.hover = null; H.canvas.style.cursor = 'crosshair'; H.refresh(false);
  }
  function endPick(render) { if (!st.pick) return; if (st.pick.mesh) st.pick.mesh.geometry.dispose(); st.pick = null; st.hover = null; H.canvas.style.cursor = ''; clearOv(); if (render) H.refresh(false); }
  const rootOf = id => H.roots.get(id);
  function faceAt(e) {
    const P = st.pick, r = rootOf(P.bid); if (!r) return null;
    H.setRay(e); P.mesh.matrixWorld.copy(r.userData.mesh.matrixWorld);
    const hit = H.ray.intersectObject(P.mesh, false)[0]; return hit ? P.pre.faces[P.pre.faceOf[hit.faceIndex]] : null;
  }
  function edgeAt(e) {
    const P = st.pick, r = rootOf(P.bid); if (!r) return null;
    const rc = H.canvas.getBoundingClientRect(), mx = e.clientX - rc.left, my = e.clientY - rc.top, v = new THREE.Vector3();
    const scr = p => { v.set(p[0], p[1], p[2]).applyMatrix4(r.matrixWorld).project(H.cam); return [(v.x + 1) / 2 * rc.width, (1 - v.y) / 2 * rc.height, v.z]; };
    let best = null, bd = 9;
    for (const ed of P.pre.edges) {
      const S = ed.pts.map(scr);
      for (let i = 0; i + 1 < S.length; i++) {
        const a = S[i], b = S[i + 1]; if (a[2] > 1 || b[2] > 1) continue;
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((mx - a[0]) * dx + (my - a[1]) * dy) / L2)) : 0;
        const d = Math.hypot(a[0] + dx * t - mx, a[1] + dy * t - my); if (d < bd) { bd = d; best = ed.key; }
      }
    }
    return best;
  }
  function pointerMove(e) {
    if (!st.pick) return false;
    const h = st.pick.kind === 'face' ? faceAt(e) : edgeAt(e);
    if (h !== st.hover) { st.hover = h; H.coords(h ? BODY.label(H.byId(st.pick.bid).params, h) : ''); updOverlay(); }
    return true;
  }
  function click(e) {
    if (!st.pick) return false;
    const o = H.byId(st.pick.bid), f = o && feat(o, st.pick.fid); if (!f) { endPick(true); return true; }
    if (st.pick.kind === 'face') {
      const name = faceAt(e); if (!name) return true;
      const fi = BODY.faceInfo(st.pick.pre.polys, name);
      if (!fi || !fi.flat) { H.toast(`${BODY.label(o.params, name)} is not flat: pick a flat face.`, true); return true; }
      endPick();
      change(o, () => { f.support = { face: name }; f.offset = f.offset || 0; });
      H.toast(`${f.name} is on ${BODY.label(o.params, name)}.`);
      if (!f.sk.ents.length) openSketch(o, f);
    } else {
      const k = edgeAt(e); if (!k) return true;
      change(o, () => { f.edges = f.edges.includes(k) ? f.edges.filter(x => x !== k) : [...f.edges, k]; });
      updOverlay();
    }
    return true;
  }
  function escape() { if (st.pick) { endPick(true); return true; } return false; }

  /* ---------- overlay: the open feature's sketch, and what is being picked ---------- */
  function clearOv() { for (const c of [...ov.children]) { ov.remove(c); c.geometry && c.geometry.dispose(); c.material && c.material.dispose(); } H.requestRender(); }
  function updOverlay() {
    clearOv();
    const o = cur(), r = o && rootOf(o.id); if (!o || !r || !r.visible) return;
    r.updateMatrixWorld(true); ov.matrixAutoUpdate = false; ov.matrix.copy(r.matrixWorld); ov.matrixWorld.copy(r.matrixWorld);
    const T = H.T(), px = H.pxAt(new THREE.Box3().setFromObject(r).getCenter(new THREE.Vector3())) || 0.1;
    const line = (pts, col, dashed, w) => {
      const g = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p)));
      const m = dashed ? new THREE.LineDashedMaterial({ color: col, dashSize: 6 * px, gapSize: 4 * px, depthTest: false, transparent: true }) : new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.95 });
      const L = new THREE.Line(g, m); if (dashed) L.computeLineDistances(); L.renderOrder = 12; L.matrixAutoUpdate = false; ov.add(L);
      if (w) { const tg = H.tubeGeom({ pts, closed: false }, w * px), tm = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.9 })); tm.renderOrder = 13; ov.add(tm); }
    };
    const f = feat(o, st.fid), res = run(o);
    // the sketch of the open feature (or the sketch itself), drawn on top
    const sid = f && (f.type === 'sketch' ? f.id : f.sketch);
    const R = sid && res.results[sid];
    if (R && R.wires && !(st.pick && st.pick.kind === 'face')) for (const w of R.wires) line(w.pts, T.accent, w.construction);
    if (st.pick && st.pick.kind === 'edges') {
      const pf = feat(o, st.pick.fid), picked = new Set(pf ? pf.edges : []);
      for (const e of st.pick.pre.edges) line(e.pts, picked.has(e.key) ? T.accent : e.key === st.hover ? T.ink : T.muted, false, picked.has(e.key) ? 2.2 : e.key === st.hover ? 1.6 : 0);
    }
    if (st.pick && st.pick.kind === 'face' && st.hover) {
      const P = st.pick.pre, a = [], k = P.faces.indexOf(st.hover);
      P.faceOf.forEach((fi, t) => { if (fi === k) a.push(...P.soup.slice(t * 9, t * 9 + 9)); });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: T.accent, transparent: true, opacity: 0.45, depthTest: false, side: THREE.DoubleSide })); m.renderOrder = 12; m.matrixAutoUpdate = false; ov.add(m);
    }
    for (const c of ov.children) { c.matrixAutoUpdate = false; c.updateMatrixWorld(true); }
    ov.updateMatrixWorld(true);
    H.requestRender();
  }

  /* ---------- the sketch editor: Planform 2D in a frame ---------- */
  function openSketch(o, f) {
    endPick();
    const doc = 'pd-' + Math.random().toString(36).slice(2, 9), key = 'planform-cad-v1-doc-' + doc;
    const sk = clone(f.sk || BODY.emptySketch());
    sk.ents = (sk.ents || []).filter(e => e.layer !== REF_LAYER); sk.layers = (sk.layers || []).filter(l => l.id !== REF_LAYER);
    let nextId = Math.max(sk.nextId || 1, ...sk.ents.map(e => e.id + 1));
    // the edges of the face it sits on, as reference lines (not kept)
    const sup = f.support || {};
    if (sup.face) {
      const pre = preRun(o, f.id), R = run(o).results[f.id], Fm = R && R.frame;
      if (Fm) {
        const to2 = p => { const d = [p[0] - Fm.o[0], p[1] - Fm.o[1], p[2] - Fm.o[2]]; return { x: d[0] * Fm.u[0] + d[1] * Fm.u[1] + d[2] * Fm.u[2], y: d[0] * Fm.v[0] + d[1] * Fm.v[1] + d[2] * Fm.v[2] }; };
        const refs = [];
        for (const e of pre.edges) if (e.a === sup.face || e.b === sup.face) for (let i = 1; i < e.pts.length; i++) { const a = to2(e.pts[i - 1]), b = to2(e.pts[i]); if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-6) refs.push({ id: nextId++, t: 'line', layer: REF_LAYER, a, b }); }
        if (refs.length) { sk.layers.push({ id: REF_LAYER, name: 'Face edges (reference, not kept)', color: '#8896a5', vis: true, lt: 'hidden' }); sk.ents.push(...refs); }
      }
    }
    const state = { ents: sk.ents, layers: sk.layers, curLayer: sk.layers.some(l => l.id === sk.curLayer) ? sk.curLayer : 2, nextId, cons: sk.cons || [], nextCid: Math.max(sk.nextCid || 1, ...(sk.cons || []).map(c => c.cid + 1)) };
    try { localStorage.setItem(key, JSON.stringify(state)); } catch (_) { H.toast('The browser would not store the sketch for editing.', true); return; }
    const where = sup.face ? BODY.label(o.params, sup.face) : `${sup.plane || 'XY'} plane`;
    const m = document.createElement('div'); m.className = 'pd-sk';
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Sketch editor"><div class="mhead"><h2>${esc(o.name)} › ${esc(f.name)} <span style="text-transform:none;letter-spacing:0;font-weight:400;font-size:13px;color:var(--muted)">on ${esc(where)}</span></h2>
      <div class="eacts" style="margin:0"><button class="btn" data-sk="cancel">Cancel</button><button class="btn primary" data-sk="done">Close sketch</button></div></div>
      <p class="hint">Draw closed outlines on continuous layers (Outline, 0); a Center or Hidden layer makes construction lines, which can be a revolution axis. Add constraints with the Sketcher tools; their dimensions stay editable in Properties. The origin of the sketch is the origin of the ${sup.face ? 'body, dropped onto the face' : 'plane'}.</p>
      <iframe title="Sketch" src="planform-cad.html?doc=${doc}&embed=sketch"></iframe></div>`;
    document.body.appendChild(m);
    const frame = m.querySelector('iframe'), target = location.origin === 'null' ? '*' : location.origin;
    const close = () => { window.removeEventListener('message', onMsg); window.removeEventListener('keydown', onKey, true); m.remove(); try { localStorage.removeItem(key); localStorage.removeItem(key + '-sim'); } catch (_) {} };
    const onMsg = e => {
      if (e.source !== frame.contentWindow || !e.data || e.data.type !== 'planform:sketch') return;
      const s = e.data.sk; close();
      change(o, () => {
        const ff = feat(o, f.id); if (!ff) return;
        ff.sk = { ents: s.ents.filter(x => x.layer !== REF_LAYER), cons: s.cons, layers: s.layers.filter(l => l.id !== REF_LAYER), curLayer: s.curLayer, nextId: s.nextId, nextCid: s.nextCid };
        if (SK) ff.sk.cons = SK.prune(ff.sk.ents, ff.sk.cons);
        st.bid = o.id; st.fid = f.id;
      });
    };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); } };
    window.addEventListener('message', onMsg); window.addEventListener('keydown', onKey, true);
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-sk]'); if (!b) return;
      if (b.dataset.sk === 'cancel') return close();
      frame.contentWindow.postMessage({ type: 'planform:sketch-get' }, target);
    });
  }

  /* ---------- a new body, and the example ---------- */
  function newBody() {
    const o = H.makeObj('body'); o.pos = [0, 0, 0];
    const s = BODY.newFeature(o.params, 'sketch'); o.params.features.push(s);
    H.addObj(o); st.bid = o.id; st.fid = s.id; H.refresh(false);
    H.toast('New body. Draw its first sketch, or load the example plate from Properties.');
    openSketch(o, s);
  }
  let cid = 0;
  function example() {
    const C = (t, refs, extra = {}) => ({ cid: ++cid, t, refs, ...extra }), L = (id, ax, ay, bx, by) => ({ id, t: 'line', layer: 2, a: { x: ax, y: ay }, b: { x: bx, y: by } });
    cid = 0;
    const rect = { ents: [L(1, 0, 0, 100, 0), L(2, 100, 0, 100, 60), L(3, 100, 60, 0, 60), L(4, 0, 60, 0, 0)], cons: [
      C('coincident', [{ id: 1, k: 'b' }, { id: 2, k: 'a' }]), C('coincident', [{ id: 2, k: 'b' }, { id: 3, k: 'a' }]), C('coincident', [{ id: 3, k: 'b' }, { id: 4, k: 'a' }]), C('coincident', [{ id: 4, k: 'b' }, { id: 1, k: 'a' }]),
      C('horizontal', [{ id: 1 }]), C('horizontal', [{ id: 3 }]), C('vertical', [{ id: 2 }]), C('vertical', [{ id: 4 }]), C('lock', [{ id: 1, k: 'a' }], { v: [0, 0] }), C('length', [{ id: 1 }], { v: 100 }), C('length', [{ id: 2 }], { v: 60 })] };
    const body = { features: [] }, add = (t, e) => { const f = BODY.newFeature(body, t, e); body.features.push(f); return f; };
    const s1 = add('sketch', { name: 'Base sketch', sk: Object.assign(BODY.emptySketch(), rect, { nextId: 5, nextCid: cid + 1 }) });
    const pad = add('pad', { name: 'Plate', sketch: s1.id, length: 10 });
    const hc = cid;
    const s2 = add('sketch', { name: 'Hole sketch', support: { face: `${pad.id}:end` }, sk: Object.assign(BODY.emptySketch(), { ents: [{ id: 1, t: 'circle', layer: 2, c: { x: 68, y: 30 }, r: 5 }], cons: [C('diameter', [{ id: 1 }], { v: 10 }), C('lock', [{ id: 1, k: 'c' }], { v: [68, 30] })], nextId: 2, nextCid: hc + 3 }) });
    const pk = add('pocket', { name: 'Hole', sketch: s2.id, through: true });
    add('polar', { name: 'Hole circle', features: [pk.id], axis: 'Z', origin: [50, 30, 0], count: 6 });
    add('fillet', { name: 'Corner rounds', edges: [[1, 2], [2, 3], [3, 4], [1, 4]].map(([a, b]) => `${pad.id}:side:${a}|${pad.id}:side:${b}`), r: 8 });
    return body.features;
  }

  return { geom, treeRows, badge, props, focus, onChange, onClick, pointerMove, click, escape, updOverlay, newBody, run,
    picking: () => !!st.pick, openSketch, example, state: st };
}
window.PlanformBodyUI = { install };
})();
