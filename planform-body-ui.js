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
.pd-grp{margin:2px 0 0;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.pd-note{font-size:12px;color:var(--muted);margin:2px 0}
.row.pd-row.pd-rolled{opacity:.45}
.row.pd-row.pd-rolled .nm{font-style:italic}
.row.pd-rb{cursor:grab;min-height:10px;padding-top:0;padding-bottom:0}
.row.pd-rb .nm{border-top:3px solid var(--accent);height:0;align-self:center;font-size:0;color:transparent}
.row.pd-rb:focus-visible .nm,.row.pd-rb:hover .nm{border-top-width:4px}
.row.pd-row.pd-dropb{box-shadow:inset 0 2px 0 var(--accent)}
.row.pd-row.pd-dropa{box-shadow:inset 0 -2px 0 var(--accent)}
.pd-probs{border:1px solid var(--rule);border-left:3px solid var(--err);border-radius:3px;padding:4px 6px;margin:4px 0}
.pd-probs.pd-warns{border-left-color:var(--warn)}
.pd-probs ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:12.5px}
.pd-probs li{display:flex;flex-direction:column;gap:1px}
.pd-probs .pd-pn{border:none;background:none;padding:0;text-align:left;font-weight:600;color:var(--ink);cursor:pointer}
.pd-probs .pd-pn.error::before{content:'⚠ ';color:var(--err)}
.pd-probs .pd-pn.warn::before{content:'! ';color:var(--warn)}
.pd-probs .pd-dep{color:var(--muted)}
.pd-probs .pd-pa{display:flex;gap:4px}
.pd-probs .pd-pa button{border:1px solid var(--rule);background:var(--paper);border-radius:3px;padding:1px 6px;font-size:12px}
input.pd-bound{color:var(--accent)}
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
  sweep: '<path d="M2 12c0-6 4-10 10-10"/><circle cx="2.5" cy="11" r="1.6"/>',
  loft: '<rect x="1.5" y="9" width="11" height="3.5"/><rect x="4.5" y="1.5" width="5" height="2.5"/><path d="M1.5 9L4.5 4M12.5 9L9.5 4"/>',
  rib: '<path d="M2 12V2M2 12h10"/><path d="M2 6l6 6" stroke-width="2.2"/>',
  helix: '<path d="M3 2c8 0 8 3 0 3s-8 3 0 3 8 3 0 3"/>',
  shell: '<path d="M2 4v8h10V4"/><path d="M4 4v6h6V4"/>',
  draft: '<path d="M3 12l2-10h4l2 10z"/>',
  hole: '<path d="M1.5 3h11v9.5h-11z"/><path d="M4 3v3h2v6.5M10 3v3H8v6.5"/>',
  thread: '<path d="M4 2h6v10H4z"/><path d="M4 4l6-1M4 7l6-1M4 10l6-1"/>',
  combine: '<circle cx="5" cy="7" r="3.5"/><circle cx="9" cy="7" r="3.5"/>',
  split: '<rect x="2" y="2" width="10" height="10"/><path d="M1 7h12" stroke-dasharray="2 1"/>',
  ruled: '<path d="M2 3h10M2 11h10M3 3v8M6 3v8M9 3v8"/>',
  boundary: '<path d="M2 11c3-6 7-6 10 0M2 6c3-4 7-4 10 0"/>',
  fill: '<path d="M2 10l3-7 7 2-2 7z" fill="currentColor" fill-opacity=".25"/>',
  offsetsurf: '<path d="M2 10c3-4 7-4 10 0M2 6c3-4 7-4 10 0" />',
  knit: '<path d="M2 7h10M7 2v10"/><path d="M4 5l2 2-2 2M10 5L8 7l2 2"/>',
  trim: '<path d="M2 10c3-6 7-6 10 0"/><path d="M8 1v12" stroke-dasharray="1.5 1.5"/>',
  untrim: '<path d="M2 10c3-6 7-6 10 0"/><path d="M5 2l4 4M9 2L5 6"/>',
  thicken: '<path d="M2 9c3-4 7-4 10 0v2c-3-4-7-4-10 0z"/>',
  moveface: '<rect x="2" y="6" width="10" height="6"/><path d="M7 5V1M5.5 2.5L7 1l1.5 1.5"/>',
  offsetface: '<rect x="2" y="6" width="10" height="6"/><path d="M2 4h10" stroke-dasharray="1.5 1.5"/>',
  deleteface: '<rect x="2" y="4" width="10" height="8"/><path d="M5 6l4 4M9 6l-4 4"/>',
  import: '<path d="M7 1v8M4 6l3 3 3-3M2 11v2h10v-2"/>',
  dplane: '<path d="M1.5 10l3-6h8l-3 6z"/>',
  daxis: '<path d="M2 12L12 2" stroke-dasharray="2 1.2"/>',
  dpoint: '<path d="M7 3v8M3 7h8"/><circle cx="7" cy="7" r="1.6"/>',
  dcsys: '<path d="M3 11V3M3 11h8M3 11l4-3"/>',
};
const GROUPS = [
  ['Solids', ['sketch', 'pad', 'pocket', 'revolution', 'groove', 'sweep', 'loft', 'rib', 'helix']],
  ['Dress-up', ['fillet', 'chamfer', 'shell', 'draft', 'hole', 'thread']],
  ['Patterns', ['linear', 'polar', 'mirror']],
  ['Bodies', ['combine', 'split', 'import']],
  ['Surfaces', ['ruled', 'boundary', 'fill', 'offsetsurf', 'knit', 'trim', 'untrim', 'thicken']],
  ['Direct edit', ['moveface', 'offsetface', 'deleteface']],
  ['Reference', ['dplane', 'daxis', 'dpoint', 'dcsys']],
];
const DATUMS = ['dplane', 'daxis', 'dpoint', 'dcsys'];
const ADDS = ['sketch', 'pad', 'pocket', 'revolution', 'groove', 'fillet', 'chamfer', 'linear', 'polar', 'mirror'];
const SOLIDS = ['pad', 'pocket', 'revolution', 'groove', 'sweep', 'loft', 'rib', 'hole'];
const FACE_LISTS = { shell: 'Faces to open', draft: 'Faces to draft', moveface: 'Faces to move', offsetface: 'Faces to offset', deleteface: 'Faces to delete' };
const HANDLE_KEYS = { length: 'Length', angle: 'Angle', r: 'Radius', d: 'Distance', t: 'Thickness', depth: 'Depth' };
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
  // the body as rebuilt: values bound to parameter tables worked out (planform-params.js driveBody), up to the
  // rollback bar, with edges of other bodies and in-context parts from the page (H.extSource)
  const PP = () => window.PlanformParams;
  function driven(o) {
    if (!PP() || !PP().driveBody || !o.params.features.some(f => f.ex && Object.keys(f.ex).length)) return { body: o.params, errors: [] };
    try { return PP().driveBody(o.params); } catch (_) { return { body: o.params, errors: [] }; }
  }
  const usesOutside = o => o.params.features.some(f => (f.ext || []).some(x => x.kind === 'body' || x.kind === 'ghost'));
  const extOpts = o => ({ ext: (x, F) => H.extSource ? H.extSource(o, x, F) : null });
  function extKey(o) { const d = driven(o); return JSON.stringify(d.body) + (usesOutside(o) && H.extSig ? '|' + H.extSig(o) : ''); }
  function run(o) {
    const k = extKey(o); let r = st.runs.get(k);
    if (!r) {
      if (st.runs.size > 30) st.runs.clear();
      const d = driven(o), P = d.body, ri = BODY.rollbackIndex(P);
      r = ri < 0 ? BODY.rebuild({ features: [] }) : BODY.rebuild(P, Object.assign({ seg: segOf(o), upto: ri < P.features.length - 1 ? P.features[ri].id : undefined }, extOpts(o)));
      r.bindErrors = d.errors; st.runs.set(k, r);
    }
    return r;
  }
  function preRun(o, fid) { // the body as it is just before feature fid
    const F = o.params.features, i = F.findIndex(f => f.id === fid);
    const k = extKey(o) + '|' + fid; let r = st.pres.get(k);
    if (!r) { if (st.pres.size > 10) st.pres.clear(); r = i <= 0 ? BODY.rebuild({ features: [] }) : BODY.rebuild(driven(o).body, Object.assign({ seg: segOf(o), upto: F[i - 1].id }, extOpts(o))); st.pres.set(k, r); }
    return r;
  }
  const rolled = (o, f) => o.params.features.indexOf(f) > BODY.rollbackIndex(o.params);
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
  const cur = () => { // the open body: the one a feature is open in, or else the one body selected
    let o = st.bid != null ? H.byId(st.bid) : null;
    if (!(o && o.kind === 'body' && H.sel.has(o.id)) && H.sel.size === 1) o = H.byId([...H.sel][0]);
    return o && o.kind === 'body' && H.sel.has(o.id) ? o : null;
  };

  /* ---------- tree ---------- */
  function statusOf(o, f) {
    const R = run(o).results[f.id] || {}, xe = exactErrors(o)[f.id];
    if (f.suppressed) return ['off', '', 'Suppressed'];
    if (rolled(o, f)) return ['', '', 'Rolled back: drag the rollback bar below it to rebuild it'];
    if (!R.ok) return ['⚠', 'pd-err', R.error];
    if (xe) return ['⚠', 'pd-err', 'Exact geometry: ' + xe];
    if (R.warn) return ['!', 'pd-warn', R.warn];
    if (f.type === 'sketch' && R.sketch && R.sketch.dof) return [`${R.sketch.dof} dof`, '', `${R.sketch.dof} degrees of freedom left: add constraints to fix the sketch fully`];
    return ['', '', ''];
  }
  // the feature tree is the timeline: drag a feature to reorder it, drag the rollback bar to rebuild only what is above it
  function treeRows(o) {
    const F = o.params.features, ri = BODY.rollbackIndex(o.params);
    const bar = `<div class="row child pd-rb" draggable="true" data-id="${o.id}" data-rb="1" role="separator" tabindex="0" aria-label="Rollback bar: Alt+Up and Alt+Down move it" title="Rollback bar: drag it up to rebuild only the features above it. New features go in here."><span></span><span class="nm">rollback</span><span></span><span></span></div>`;
    return (ri < 0 ? bar : '') + F.map((f, i) => {
      const [b, cls, tip] = statusOf(o, f), on = st.bid === o.id && st.fid === f.id;
      return `<div class="row child pd-row${on ? ' pd-sel' : ''}${f.suppressed ? ' pd-off' : ''}${i > ri ? ' pd-rolled' : ''}" draggable="true" data-id="${o.id}" data-fid="${esc(f.id)}" role="button" tabindex="0" title="${esc(tip || 'Drag to move it in the history')}"><span class="pd-ic"><svg viewBox="0 0 14 14">${ICON[f.type] || ''}</svg></span><span class="nm">${esc(f.name)}</span><span class="bd ${cls}">${esc(b)}</span><span></span></div>` + (i === ri ? bar : '');
    }).join('');
  }
  // drag and drop in the tree
  let drag = null;
  const rowOf = e => e.target && e.target.closest ? e.target.closest('.pd-row[data-fid]') : null;
  const clearDrop = () => document.querySelectorAll('.pd-dropb,.pd-dropa').forEach(r => r.classList.remove('pd-dropb', 'pd-dropa'));
  const upper = (e, r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; };
  document.addEventListener('dragstart', e => {
    const r = e.target && e.target.closest ? e.target.closest('.pd-row[data-fid], .pd-rb') : null; if (!r) return;
    drag = { bid: r.dataset.id, fid: r.dataset.fid || null };
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.fid || 'rollback');
  });
  document.addEventListener('dragover', e => { if (!drag) return; const r = rowOf(e); clearDrop(); if (!r || r.dataset.id !== drag.bid) return; e.preventDefault(); r.classList.add(upper(e, r) ? 'pd-dropb' : 'pd-dropa'); });
  document.addEventListener('drop', e => {
    if (!drag) return; const r = rowOf(e), d = drag; drag = null; clearDrop();
    if (!r || r.dataset.id !== d.bid) return; e.preventDefault();
    const o = H.byId(+d.bid) || H.byId(d.bid); if (o) dropOn(o, d.fid, r.dataset.fid, upper(e, r));
  });
  document.addEventListener('dragend', () => { drag = null; clearDrop(); });
  // keyboard: Alt+Up / Alt+Down on a feature moves it, on the rollback bar moves the bar
  document.addEventListener('keydown', e => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const r = e.target && e.target.closest ? e.target.closest('.pd-row[data-fid], .pd-rb') : null; if (!r) return;
    const o = H.byId(+r.dataset.id) || H.byId(r.dataset.id); if (!o) return; e.preventDefault();
    const F = o.params.features, up = e.key === 'ArrowUp';
    if (r.dataset.rb) { const ri = BODY.rollbackIndex(o.params) + (up ? -1 : 1); setRollback(o, ri); }
    else { const i = F.findIndex(f => f.id === r.dataset.fid); moveTo(o, r.dataset.fid, i + (up ? -1 : 1)); }
    setTimeout(() => { const q = document.querySelector(r.dataset.rb ? `.pd-rb[data-id="${r.dataset.id}"]` : `.pd-row[data-fid="${r.dataset.fid}"][data-id="${r.dataset.id}"]`); if (q) q.focus(); }, 0);
  });
  function setRollback(o, ri) {
    const F = o.params.features; ri = Math.max(-1, Math.min(F.length - 1, ri));
    if (ri === BODY.rollbackIndex(o.params)) return;
    endPick(); change(o, () => { o.params.rollback = ri >= F.length - 1 ? '' : ri < 0 ? '^' : F[ri].id; });
    H.toast(ri >= F.length - 1 ? 'Rolled forward: every feature is rebuilt.' : `Rolled back: ${F.length - 1 - ri === 1 ? '1 feature after the bar is' : `${F.length - 1 - ri} features after the bar are`} left out. New features go in at the bar.`);
  }
  function moveTo(o, fid, to) {
    const F = o.params.features; if (to < 0 || to >= F.length) return;
    const c = BODY.canMove(o.params, fid, to); if (!c.ok) { H.toast(c.reason + '.', true); return; }
    if (c.same) return;
    const bad = r => new Set(o.params.features.filter(f => !f.suppressed && r.results[f.id] && !r.results[f.id].ok).map(f => f.id));
    const was = bad(run(o)), rb = o.params.rollback;
    change(o, () => { o.params.features = BODY.moveFeature(o.params, fid, to); o.params.rollback = rb; });
    const now = [...bad(run(o))].filter(id => !was.has(id));
    if (now.length) H.toast(`Moved; ${now.map(id => feat(o, id).name).join(', ')} now fail${now.length > 1 ? '' : 's'}: ${run(o).results[now[0]].error} Ctrl+Z moves it back.`, true);
  }
  function dropOn(o, fid, target, before) {
    const F = o.params.features, ti = F.findIndex(f => f.id === target); if (ti < 0) return;
    if (!fid) return setRollback(o, before ? ti - 1 : ti);
    const i = F.findIndex(f => f.id === fid); let to = before ? ti : ti + 1; if (i < to) to--;
    moveTo(o, fid, to);
  }
  function badge(o) { const r = run(o), n = o.params.features.filter(f => !f.suppressed && r.results[f.id] && (!r.results[f.id].ok || exactErrors(o)[f.id])).length; return n ? `⚠ ${n}` : `${o.params.features.length} feat.`; }
  function focus(bid, fid) { endPick(); st.bid = bid; st.fid = fid; }

  /* ---------- properties ---------- */
  let curF = null; // the feature whose fields are being written: a field bound to a parameter shows its formula
  const num = (key, v, extra = '') => { const ex = curF && curF.ex && curF.ex[key]; return `<input data-pf="${key}" inputmode="decimal" value="${ex ? esc(ex) : fmt(+v || 0)}"${ex ? ` class="pd-bound" title="${esc(ex)}: driven by a parameter table. Type a number to unbind it."` : ''} ${extra}>`; };
  const chk = (key, v, lab) => `<label class="prop"><span>${lab}</span><input type="checkbox" data-pf="${key}"${v ? ' checked' : ''} style="width:auto;justify-self:start"></label>`;
  const sel = (key, v, opts) => `<select data-pf="${key}">${opts.map(([val, lab]) => `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
  const sketchesBefore = (o, f) => { const F = o.params.features, i = F.indexOf(f); return F.slice(0, i < 0 ? F.length : i).filter(x => x.type === 'sketch'); };
  function dimLabel(c, ents) {
    const T = SK && SK.TYPES[c.t], name = r => { const e = ents.find(x => x.id === r.id); return e ? `${e.t} ${e.id}` : `#${r.id}`; };
    return `${T ? T.label : c.t} (${c.refs.map(name).join(', ')})`;
  }
  function props(o) {
    curF = null;
    const r = run(o), F = o.params.features, f = st.bid === o.id ? feat(o, st.fid) : null;
    const bad = F.filter(x => !x.suppressed && !(r.results[x.id] || {}).ok);
    let h = `<p class="sub">Part Design body</p>
      ${GROUPS.map(([g, ts]) => `<p class="pd-grp">${g}</p><div class="pd-add" role="group" aria-label="Add a feature: ${g}">${ts.map(t => `<button data-padd="${t}" title="Add a ${BODY.FEATURES[t].label} ${BODY.insertIndex(o.params) < F.length ? 'at the rollback bar' : 'after the selected feature'}">${BODY.FEATURES[t].label.replace(/Pattern|Surface$/, '').replace(/([a-z])([A-Z])/g, '$1 $2')}</button>`).join('')}</div>`).join('')}`;
    void bad; h += problemPanel(o, r);
    if (!F.length || (F.length === 1 && F[0].type === 'sketch' && !F[0].sk.ents.length)) h += `<div class="sbtns"><button class="btn" data-pa="example">Load the example plate</button></div>`;
    if (f) h += featureBlock(o, f, r);
    else h += `<p class="smsg">Click a feature under ${esc(o.name)} in Objects to edit it. Changing a feature rebuilds everything after it.</p>`;
    h += `<p class="sub">Body</p><label class="prop"><span title="Facets per full turn of round faces on the mesh (the exact kernel ignores this)">Segments per turn</span>${num('seg', segOf(o), 'data-pb="1" inputmode="numeric"')}</label>`;
    return h;
  }
  // every failed or warned feature in one list: what went wrong in plain words, and what depends on it
  function problemPanel(o, r) {
    const P = BODY.problems(o.params, r, exactErrors(o)), be = r.bindErrors || [];
    if (!P.length && !be.length) return '';
    const errs = P.filter(p => p.level === 'error').length + be.length;
    const items = P.map(p => `<li><button class="pd-pn ${p.level}" data-pgo="${esc(p.id)}" title="Open ${esc(p.name)}">${esc(p.name)}</button><span>${esc(p.reason)}</span>`
      + (p.dependents.length ? `<span class="pd-dep">Used by ${p.dependents.map(d => esc(d.name) + (d.failed ? ' (fails too)' : '')).join(', ')}</span>` : '')
      + `<span class="pd-pa"><button data-pgo="${esc(p.id)}">Edit</button>${p.sketch ? `<button data-pgosk="${esc(p.sketch)}">Edit sketch</button>` : ''}</span></li>`)
      .concat(be.map(b => `<li><button class="pd-pn error" data-pgo="${esc(b.fid)}">${esc(b.name)}</button><span>${esc(b.key.replace(/^dim:/, 'dimension '))} = ${esc(b.raw)}: ${esc(b.error)}. It keeps its last value.</span><span class="pd-pa"><button data-pgo="${esc(b.fid)}">Edit</button></span></li>`));
    return `<div class="pd-probs${errs ? '' : ' pd-warns'}" role="region" aria-label="Rebuild errors"><p class="sub" style="margin-top:0">${errs ? `Rebuild errors (${errs})` : `Warnings (${P.length})`}</p><ul>${items.join('')}</ul>${errs ? '<p class="pd-note">Features after a failed one are rebuilt without it.</p>' : ''}</div>`;
  }
  function featureBlock(o, f, r) {
    curF = f;
    const R = r.results[f.id] || {}, K = BODY.FEATURES[f.type], xe = exactErrors(o)[f.id];
    let h = `<p class="sub">${esc(f.name)} · ${esc(K.label)}</p>`;
    if (f.suppressed) h += '<p class="smsg">Suppressed: left out of the rebuild.</p>';
    else if (rolled(o, f)) h += '<p class="smsg">Rolled back: below the rollback bar, so it is not rebuilt. Drag the bar below it in Objects.</p>';
    else if (!R.ok) h += `<p class="smsg err">${esc(R.error)}</p>`;
    else if (R.warn) h += `<p class="smsg">${esc(R.warn)}</p>`;
    if (xe) h += `<p class="smsg err">Exact geometry: ${esc(xe)}</p>`;
    h += `<div class="props"><label class="prop"><span>Name</span><input data-pf="name" value="${esc(f.name)}"></label>`;
    const sketchOpts = [['', '(pick a sketch)'], ...sketchesBefore(o, f).map(s => [s.id, s.name])];
    switch (f.type) {
      case 'sketch': {
        const sup = f.support || { plane: 'XY' }, onFace = !!sup.face;
        const opts = [['XY', 'XY plane'], ['XZ', 'XZ plane'], ['YZ', 'YZ plane'], ...datumsBefore(o, f, ['plane', 'csys']).map(x => ['datum:' + x.id, x.name])]; if (onFace) opts.push(['face', 'Face: ' + BODY.label(o.params, sup.face)]);
        h += `<label class="prop"><span>On</span>${sel('support', onFace ? 'face' : sup.datum ? 'datum:' + sup.datum : sup.plane, opts)}</label>
          <div class="eacts"><button class="btn" data-pa="pickface"${st.pick && st.pick.kind === 'face' ? ' aria-pressed="true"' : ''}>${st.pick && st.pick.kind === 'face' ? 'Picking… (Esc)' : 'Pick a flat face'}</button><button class="btn primary" data-pa="edit">Edit sketch…</button></div>
          <label class="prop"><span>Offset (mm)</span>${num('offset', f.offset)}</label>`;
        const S = R.sketch;
        if (S) h += `<div class="prop"><span>Profiles</span><output>${S.profiles} closed${S.open ? `, ${S.open} open` : ''}</output></div>
          <div class="prop"><span>Constraints</span><output>${S.constraints}${S.dof != null ? ` · ${S.dof ? S.dof + ' dof left' : 'fully constrained'}` : ''}${S.redundant ? ' · redundant' : ''}</output></div>`;
        const ents = (r.sketches[f.id] && r.sketches[f.id].ents) || f.sk.ents;
        const dims = (f.sk.cons || []).filter(c => SK && SK.TYPES[c.t] && (SK.TYPES[c.t].value === 'length' || SK.TYPES[c.t].value === 'angle'));
        if (dims.length) h += `<p class="sub">Dimensions</p>` + dims.map(c => { const ex = f.ex && f.ex['dim:' + c.cid]; return `<label class="prop"><span title="${esc(dimLabel(c, ents))}">${esc(dimLabel(c, ents))}</span><input data-pdim="${c.cid}" inputmode="decimal" value="${ex ? esc(ex) : fmt(c.v)}"${ex ? ` class="pd-bound" title="${esc(ex)}: driven by a parameter table"` : ''}></label>`; }).join('');
        h += extBlock(o, f, R);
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
        const lineDatums = datumsBefore(o, f, ['axis', 'csys']).map(x => [x.id, x.name]), dirs = ['X', 'Y', 'Z', '-X', '-Y', '-Z'].map(d => [d, d]).concat(lineDatums);
        if (f.type === 'linear') h += `<label class="prop"><span>Direction</span>${sel('dir', f.dir, dirs)}</label><label class="prop"><span>Length (mm)</span>${num('length', f.length)}</label><label class="prop"><span>Occurrences</span>${num('count', f.count, 'inputmode="numeric"')}</label>`;
        if (f.type === 'polar') h += `<label class="prop"><span>Axis</span>${sel('axis', f.axis, dirs.slice(0, 3).concat(lineDatums))}</label><label class="prop"><span>Angle (°)</span>${num('angle', f.angle)}</label><label class="prop"><span>Occurrences</span>${num('count', f.count, 'inputmode="numeric"')}</label>`;
        if (f.type === 'mirror') h += `<label class="prop"><span>Plane</span>${sel('plane', f.plane, [['YZ', 'YZ plane'], ['XZ', 'XZ plane'], ['XY', 'XY plane'], ...datumsBefore(o, f, ['plane', 'csys']).map(x => [x.id, x.name])])}</label>`;
        const onDatum = o.params.features.some(x => x.id === (f.type === 'polar' ? f.axis : f.plane));
        if (!onDatum) h += `<p class="sub">${f.type === 'polar' ? 'Axis through' : f.type === 'mirror' ? 'Plane through' : ''}</p>`;
        if (f.type !== 'linear' && !onDatum) h += `<div class="trio">${(f.origin || [0, 0, 0]).map((v, i) => num('origin-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
        break;
      }
      case 'sweep': case 'loft': case 'rib': case 'helix': case 'hole': case 'thread': case 'shell': case 'draft': case 'combine': case 'split':
      case 'ruled': case 'boundary': case 'fill': case 'offsetsurf': case 'knit': case 'trim': case 'untrim': case 'thicken':
      case 'moveface': case 'offsetface': case 'deleteface': case 'import':
      case 'dplane': case 'daxis': case 'dpoint': case 'dcsys':
        h += moreBlock(o, f, r, R, sketchOpts);
        break;
    }
    if (R.ok && !f.suppressed && R.volume != null && f.type !== 'sketch') h += `<div class="prop"><span>Volume after it</span><output>${fmt(R.volume / 1000)} cm³</output></div>`;
    const i = o.params.features.indexOf(f), deps = BODY.dependents(o.params, f.id);
    h += `</div><div class="eacts"><button class="btn" data-pa="up"${i ? '' : ' disabled'} title="Move up in the history">↑</button><button class="btn" data-pa="down"${i < o.params.features.length - 1 ? '' : ' disabled'} title="Move down in the history">↓</button>
      <button class="btn" data-pa="suppress">${f.suppressed ? 'Unsuppress' : 'Suppress'}</button><button class="btn" data-pa="delete" title="${deps.length ? `${deps.length} later feature${deps.length > 1 ? 's' : ''} use${deps.length > 1 ? '' : 's'} it` : ''}">Delete</button><button class="btn" data-pa="close">Close</button></div>`;
    return h;
  }


  /* ---------- editors of the SolidWorks-style features ---------- */
  const lab = (t, inner, tip = '') => `<label class="prop"><span${tip ? ` title="${esc(tip)}"` : ''}>${t}</span>${inner}</label>`;
  const checks = (key, chosen, items, empty) => items.length ? `<div class="pd-chk">${items.map(([id, name]) => `<label><input type="checkbox" data-plist="${key}" value="${esc(id)}"${chosen.includes(id) ? ' checked' : ''}> ${esc(name)}</label>`).join('')}</div>` : `<span class="empty">${empty}</span>`;
  const planes = [['XY', 'XY plane'], ['XZ', 'XZ plane'], ['YZ', 'YZ plane']];
  function faceList(o, f, key, single) {
    const picking = st.pick && st.pick.kind === 'faces' && st.pick.fid === f.id && st.pick.key === key, list = single ? (f[key] ? [f[key]] : []) : f[key] || [];
    let h = `<div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickfaces" data-pkey="${key}"${single ? ' data-psingle="1"' : ''}>${picking ? 'Done picking' : single ? 'Pick a face' : 'Pick faces'}</button><output>${list.length} face${list.length === 1 ? '' : 's'}</output></div>`;
    if (list.length) h += `<ul class="pd-list">${list.map((k, i) => `<li><span title="${esc(k)}">${esc(BODY.label(o.params, k))}</span><button data-pfdel="${i}" data-pkey="${key}" title="Drop this face" aria-label="Drop this face">×</button></li>`).join('')}</ul>`;
    return h;
  }
  const datumsBefore = (o, f, kinds) => { const F = o.params.features, i = F.indexOf(f); return F.slice(0, i < 0 ? F.length : i).filter(x => DATUMS.includes(x.type) && !x.suppressed && kinds.includes(BODY.FEATURES[x.type].datum)); };
  const getRef = (f, key) => { const m = /^(points|planes)-(\d)$/.exec(key); return m ? (f[m[1]] || [])[+m[2]] : f[key]; };
  function setRef(f, key, v) { const m = /^(points|planes)-(\d)$/.exec(key); if (m) { f[m[1]] = (f[m[1]] || ['', '', '']).slice(); f[m[1]][+m[2]] = v; } else f[key] = v; }
  function refName(o, v) {
    if (Array.isArray(v)) return v.map(x => fmt(+x)).join(', ');
    const g = o.params.features.find(x => x.id === v); if (g) return g.name;
    const [k, t] = String(v).split('@'); return BODY.label(o.params, k) + (t != null ? ` at ${fmt(+t)}` : '');
  }
  // a reference to a plane, line or point: the standard ones, datums before the feature, or a picked face or edge
  function refField(o, f, key, kind, title, optional) {
    const v = getRef(f, key), coords = kind === 'point' && (Array.isArray(v) || /^\s*-?[\d.]+\s*,/.test(v || ''));
    const base = kind === 'plane' ? [['XY', 'XY plane'], ['XZ', 'XZ plane'], ['YZ', 'YZ plane']] : kind === 'line' ? [['X', 'X axis'], ['Y', 'Y axis'], ['Z', 'Z axis']] : [];
    const ds = datumsBefore(o, f, kind === 'plane' ? ['plane', 'csys'] : kind === 'line' ? ['axis', 'csys'] : ['point', 'axis', 'plane', 'csys']).map(x => [x.id, x.name]);
    const opts = [['', optional ? '(none)' : '(pick)'], ...base, ...ds, ...(kind === 'point' ? [['@xyz', 'Coordinates…']] : [])];
    if (v && !coords && !opts.some(x => x[0] === v)) opts.push([v, refName(o, v)]);
    const picking = st.pick && st.pick.fid === f.id && st.pick.key === key;
    const pickKind = kind === 'plane' ? 'faces' : kind === 'line' ? 'edges' : 'edges';
    let h = lab(title, `<select data-pref="${key}">${opts.map(([val, l]) => `<option value="${esc(val)}"${(coords ? val === '@xyz' : String(val) === String(v || '')) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
    h += `<div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickref" data-pkey="${key}" data-pkind="${pickKind}"${kind === 'point' ? ' data-ppoint="1"' : ''}>${picking ? 'Picking… (Esc)' : kind === 'plane' ? 'Pick a flat face' : kind === 'line' ? 'Pick an edge' : 'Pick an edge'}</button></div>`;
    if (coords) h += lab('x, y, z (mm)', `<input data-pxyz="${key}" value="${esc(Array.isArray(v) ? v.join(', ') : v)}">`);
    if (kind === 'point' && typeof v === 'string' && v.includes('@')) h += lab('Fraction along', `<input data-pat="${key}" inputmode="decimal" value="${fmt(+v.split('@')[1])}">`, '0 the start of the edge, 1 its end');
    return h;
  }
  // a sketch's external references: projected edges that follow their source
  function extBlock(o, f, R) {
    const st0 = new Map((R.ext || []).map(x => [x.id, x])), L = f.ext || [], picking = k => st.pick && st.pick.fid === f.id && st.pick.key === 'ext' && st.pick.kind === k;
    let h = `<p class="sub">External references</p>`;
    if (L.length) h += `<ul class="pd-list">${L.map((x, i) => { const s1 = st0.get(x.id); return `<li><span title="${esc(BODY.extLabel(o.params, x))}">${s1 && !s1.ok ? '⚠ ' : ''}${esc(BODY.extLabel(o.params, x))}${s1 && s1.ok ? ` · ${s1.n} outline${s1.n === 1 ? '' : 's'}` : ''}</span><label title="Construction: for constraints and reference only, not a profile"><input type="checkbox" data-pextc="${i}"${x.construction ? ' checked' : ''}> constr.</label><button data-pexdel="${i}" title="Drop this reference" aria-label="Drop this reference">×</button></li>`; }).join('')}</ul>`;
    else h += '<p class="pd-note">Project edges of this part, another body or a part shown in context into the sketch. They follow their source.</p>';
    const srcs = H.extSources ? H.extSources(o) : [];
    h += `<div class="eacts"><button class="btn${picking('edges') ? ' primary' : ''}" data-pa="pickext" data-pkind="edges">${picking('edges') ? 'Done picking' : 'Project edges'}</button><button class="btn${picking('faces') ? ' primary' : ''}" data-pa="pickext" data-pkind="faces">${picking('faces') ? 'Done picking' : 'Project a face'}</button></div>`;
    if (srcs.length) h += lab('Project', `<select data-pexadd="1"><option value="">(another body or in-context part)</option>${srcs.map((x, i) => `<option value="${i}">${esc(x.label)}</option>`).join('')}</select>`, 'Its outline where it touches the sketch plane, or else its section by that plane');
    return h;
  }
  function moreBlock(o, f, r, R, sketchOpts) {
    const pre = preRun(o, f.id), before = o.params.features.slice(0, o.params.features.indexOf(f));
    const pathOpts = [['', '(pick a path)'], ...before.filter(x => x.type === 'sketch' || x.type === 'helix').map(x => [x.id, x.name])];
    const sheetOpts = [['', '(pick a surface)'], ...(pre.sheets || []).map(x => [x.id, x.name])];
    const solidOpts = (pre.solids || []).map(x => [x.id, x.name]);
    const ST = window.PlanformStandards, sizes = ST && ST.SIZES ? ST.SIZES : ['M10'];
    let h = '';
    const newBody = () => chk('newBody', f.newBody, 'New body (do not merge)');
    switch (f.type) {
      case 'dplane': {
        h += lab('Made', sel('mode', f.mode, [['offset', 'Offset from a plane or face'], ['angle', 'At an angle through an edge'], ['points', 'Through three points'], ['normal', 'Normal to an edge, at a point']]));
        if (f.mode === 'offset' || f.mode === 'angle') h += refField(o, f, 'ref', 'plane', f.mode === 'angle' ? 'From plane' : 'Plane or face');
        if (f.mode === 'offset') h += lab('Offset (mm)', num('offset', f.offset));
        if (f.mode === 'angle' || f.mode === 'normal') h += refField(o, f, 'edge', 'line', 'Edge or axis');
        if (f.mode === 'angle') h += lab('Angle (°)', num('angle', f.angle), 'Turned about the edge from the plane, right hand about the edge direction');
        if (f.mode === 'normal') h += refField(o, f, 'point', 'point', 'Through point', true) + (f.point ? '' : lab('Along the edge', num('at', f.at), '0 its start, 1 its end; mm along an axis'));
        if (f.mode === 'points') h += [0, 1, 2].map(k => refField(o, f, 'points-' + k, 'point', `Point ${k + 1}`)).join('');
        h += chk('flip', f.flip, 'Flip the normal');
        if (R.datum) h += `<p class="pd-note">Normal ${R.datum.n.map(v => fmt(v)).join(', ')} through ${R.datum.o.map(v => fmt(v)).join(', ')}</p>`;
        break;
      }
      case 'daxis':
        h += lab('Made', sel('mode', f.mode, [['edge', 'Along an edge, axis or round face'], ['points', 'Through two points'], ['planes', 'Where two planes meet'], ['normal', 'Normal to a plane, through a point']]));
        if (f.mode === 'edge') h += refField(o, f, 'edge', 'line', 'Edge or face');
        if (f.mode === 'points') h += refField(o, f, 'a', 'point', 'From') + refField(o, f, 'b', 'point', 'To');
        if (f.mode === 'planes') h += refField(o, f, 'planes-0', 'plane', 'First plane') + refField(o, f, 'planes-1', 'plane', 'Second plane');
        if (f.mode === 'normal') h += refField(o, f, 'ref', 'plane', 'Plane') + refField(o, f, 'point', 'point', 'Through point');
        if (R.datum) h += `<p class="pd-note">Direction ${R.datum.d.map(v => fmt(v)).join(', ')} through ${R.datum.o.map(v => fmt(v)).join(', ')}</p>`;
        break;
      case 'dpoint':
        h += lab('Made', sel('mode', f.mode, [['coords', 'At coordinates'], ['ref', 'On an edge, face or datum'], ['intersect', 'Where a line meets a plane']]));
        if (f.mode === 'coords') h += `<div class="trio">${(f.xyz || [0, 0, 0]).map((v, i) => num('xyz-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
        if (f.mode === 'ref') h += refField(o, f, 'ref', 'point', 'Point');
        if (f.mode === 'intersect') h += refField(o, f, 'axis', 'line', 'Line') + refField(o, f, 'plane', 'plane', 'Plane');
        if (R.datum) h += `<p class="pd-note">At ${R.datum.p.map(v => fmt(v)).join(', ')}</p>`;
        break;
      case 'dcsys':
        h += refField(o, f, 'origin', 'point', 'Origin', true) + refField(o, f, 'z', 'line', 'Z along') + refField(o, f, 'x', 'line', 'X towards') + lab('Turn about Z (°)', num('angle', f.angle));
        h += '<p class="pd-note">A sketch can sit on its XY plane; patterns can use its Z axis.</p>';
        break;
      case 'sweep':
        h += lab('Profile', sel('sketch', f.sketch, sketchOpts)) + lab('Path', sel('path', f.path, pathOpts), 'A sketch with one open or closed curve, or a helix') + lab('Guide curve', sel('guide', f.guide, [['', '(none)'], ...pathOpts.slice(1)]), 'Scales the profile with its distance from the path')
          + lab('Twist (°)', num('twist', f.twist)) + chk('cut', f.cut, 'Cut (remove material)') + newBody();
        break;
      case 'loft':
        h += `<p class="sub">Sections, in order</p>` + checks('sections', f.sections, before.filter(x => x.type === 'sketch').map(x => [x.id, x.name]), 'Add two sketches with one closed outline each.')
          + lab('Guide curve', sel('guide', f.guide, [['', '(none)'], ...pathOpts.slice(1)])) + chk('ruled', f.ruled, 'Ruled (straight between sections)') + chk('cut', f.cut, 'Cut (remove material)') + newBody();
        break;
      case 'rib':
        h += lab('Sketch', sel('sketch', f.sketch, sketchOpts), 'An open line between walls, on a plane across them') + lab('Thickness (mm)', num('t', f.t)) + chk('flip', f.flip, 'Other side of the line');
        break;
      case 'helix':
        h += lab('Axis normal to', sel('plane', f.plane, planes)) + `<p class="sub">Centre</p><div class="trio">${(f.origin || [0, 0, 0]).map((v, i) => num('origin-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`
          + lab('Radius (mm)', num('r', f.r)) + lab('End radius (mm)', num('r2', f.r2), '0 = same as the radius; a different one makes a taper, or with pitch 0 a spiral')
          + lab('Pitch (mm)', num('pitch', f.pitch)) + lab('Turns', num('turns', f.turns)) + lab('Start angle (°)', num('start', f.start)) + chk('ccw', f.ccw !== false, 'Counter-clockwise (right hand)');
        if (R.length) h += `<div class="prop"><span>Length</span><output>${fmt(R.length)} mm</output></div>`;
        break;
      case 'hole': {
        const kinds = [['simple', 'Hole (clearance, ISO 273)'], ['cbore', 'Counterbore (ISO 4762 screw)'], ['csink', 'Countersink (ISO 10642, 90°)'], ['tapped', 'Tapped (ISO 262)'], ['pipe', 'Pipe tap (G / Rc)']];
        h += lab('Placed at', sel('sketch', f.sketch, sketchOpts), 'Every circle centre in the sketch is a hole') + lab('Type', sel('kind', f.kind, kinds)) + lab('Standard', sel('standard', f.standard, [['ISO', 'ISO'], ['IS', 'IS (IS 1367 / IS 4218)']]));
        if (f.kind === 'pipe') h += lab('Size', sel('pipe', f.pipe, (ST && ST.PIPE ? Object.keys(ST.PIPE) : ['1/4']).map(x => [x, x]))) + lab('Thread', sel('pipeKind', f.pipeKind, [['G', 'G parallel (ISO 228-1)'], ['Rc', 'Rc taper (ISO 7-1 / IS 554)']]));
        else h += lab('Size', sel('size', f.size, sizes.map(x => [x, x])));
        if (['simple', 'cbore', 'csink'].includes(f.kind)) h += lab('Fit', sel('fit', f.fit, [['fine', 'Close (H12)'], ['medium', 'Normal (H13)'], ['coarse', 'Loose (H14)']]));
        h += chk('through', f.through, 'Through all');
        if (!f.through) h += lab('Depth (mm)', num('depth', f.depth)) + chk('tip', f.tip !== false, '118° drill point');
        if (f.kind === 'tapped' || f.kind === 'pipe') h += lab('Thread depth (mm)', num('threadDepth', f.threadDepth), '0 = from the table') + chk('modelled', f.modelled, 'Model the thread (helical cut)');
        if (f.kind === 'simple') h += lab('Diameter (mm)', num('d', f.d), '0 = from the standard');
        if (f.kind === 'cbore') h += lab('C\u2019bore Ø (mm)', num('cbore', f.cbore), '0 = from the standard') + lab('C\u2019bore depth (mm)', num('cbDepth', f.cbDepth), '0 = from the standard');
        if (f.kind === 'csink') h += lab('C\u2019sink Ø (mm)', num('csink', f.csink), '0 = from the standard');
        h += chk('reversed', f.reversed, 'Drill the other way');
        if (R.spec) h += `<p class="pd-note">${esc(R.spec.standard)}: ${['hole', 'drill', 'cbore', 'depth', 'csink', 'threadDepth'].filter(k => R.spec[k] != null).map(k => `${k} ${fmt(R.spec[k])}`).join(' · ')}</p>`;
        const sk = r.sketches[f.sketch]; if (sk) h += `<p class="pd-note">${sk.points.length} hole${sk.points.length === 1 ? '' : 's'} (circle centres in ${esc((feat(o, f.sketch) || {}).name || '')})</p>`;
        break;
      }
      case 'thread':
        h += `<p class="sub">Round face</p>` + faceList(o, f, 'face', true) + lab('Size', sel('size', f.size, sizes.map(x => [x, x]))) + lab('Standard', sel('standard', f.standard, [['ISO', 'ISO 262'], ['IS', 'IS 4218']]))
          + lab('Type', sel('mode', f.mode, [['cosmetic', 'Cosmetic (note and drawing symbol)'], ['modelled', 'Modelled (helical cut)']])) + lab('Length (mm)', num('length', f.length), '0 = the whole face') + chk('reversed', f.reversed, 'Start at the other end');
        if (R.note) h += `<p class="pd-note">Callout: <b>${esc(R.note)}</b></p>`;
        break;
      case 'shell': h += faceList(o, f, 'faces') + lab('Thickness (mm)', num('t', f.t)) + chk('outward', f.outward, 'Shell outward'); break;
      case 'draft': {
        const isPlane = !f.neutral || ['XY', 'XZ', 'YZ'].includes(f.neutral);
        h += faceList(o, f, 'faces') + lab('Neutral plane', sel('neutral', isPlane ? f.neutral || 'XY' : 'face', [...planes, ...(isPlane ? [] : [['face', 'Face: ' + BODY.label(o.params, f.neutral)]])]))
          + `<div class="eacts"><button class="btn" data-pa="pickfaces" data-pkey="neutral" data-psingle="1">Pick a neutral face</button></div>`;
        if (isPlane) h += lab('Plane offset (mm)', num('offset', f.offset));
        h += lab('Angle (°)', num('angle', f.angle)) + chk('reversed', f.reversed, 'Reverse the pull direction');
        break;
      }
      case 'combine':
        h += lab('Operation', sel('mode', f.mode, [['add', 'Add'], ['subtract', 'Subtract'], ['common', 'Common']])) + lab('Main body', sel('main', f.main, [['', '(pick a body)'], ...solidOpts]))
          + `<p class="sub">Tool bodies</p>` + checks('tools', f.tools, solidOpts.filter(([id]) => id !== f.main), 'Make two bodies first (tick New body on a pad).');
        break;
      case 'split': h += lab('Plane', sel('plane', f.plane, planes)) + lab('Offset (mm)', num('offset', f.offset)) + lab('Keep', sel('keep', f.keep, [['both', 'Both bodies'], ['above', 'The side above'], ['below', 'The side below']])); break;
      case 'ruled': {
        const cOpts = [['', '(pick a curve)'], ...pathOpts.slice(1)];
        h += lab('First curve', sel('a', f.a, cOpts)) + lab('Second curve', sel('b', f.b, cOpts));
        break;
      }
      case 'boundary': h += `<p class="sub">Curves, in order</p>` + checks('sections', f.sections, before.filter(x => x.type === 'sketch' || x.type === 'helix').map(x => [x.id, x.name]), 'Add two sketches with a curve each.'); break;
      case 'fill': h += lab('Boundary', sel('sketch', f.sketch, sketchOpts), 'A sketch with a closed outline'); break;
      case 'offsetsurf': h += lab('Surface', sel('sheet', f.sheet, sheetOpts)) + lab('Distance (mm)', num('d', f.d)); break;
      case 'knit': h += `<p class="sub">Surfaces</p>` + checks('sheets', f.sheets, (pre.sheets || []).map(x => [x.id, x.name]), 'Make surfaces first.') + chk('solid', f.solid !== false, 'Make a solid if they close up'); if (R.closed === false) h += '<p class="pd-note">They do not close up yet.</p>'; break;
      case 'trim': h += lab('Surface', sel('sheet', f.sheet, sheetOpts)) + lab('Trim with', sel('plane', f.plane, planes)) + lab('Offset (mm)', num('offset', f.offset)) + chk('flip', f.flip, 'Keep the other side'); break;
      case 'untrim': h += lab('Surface', sel('sheet', f.sheet, sheetOpts)); break;
      case 'thicken': h += lab('Surface', sel('sheet', f.sheet, sheetOpts)) + lab('Thickness (mm)', num('t', f.t)) + chk('both', f.both, 'Both sides') + chk('reversed', f.reversed, 'Other side') + newBody(); break;
      case 'moveface': case 'offsetface':
        h += faceList(o, f, 'faces') + lab('Distance (mm)', num('d', f.d), 'Along the face normal: + adds material, − removes it');
        break;
      case 'deleteface':
        h += faceList(o, f, 'faces') + '<p class="pd-note">The gap heals over (OpenCASCADE defeaturing with EXACT on). On the mesh, the feature that made a face is undone.</p>';
        break;
      case 'import':
        h += `<label class="prop"><span>STEP file</span><input type="file" accept=".step,.stp" data-pfile="1"></label>`;
        if (f.file) h += `<p class="pd-note">${esc(f.file)}${f.mesh ? ` · ${f.mesh.F ? new Set(f.mesh.F).size : 0} faces` : ' · not read yet'}</p>`;
        h += '<p class="pd-note">Needs the Planform kernel (desktop app or local server) to read the file. Its faces can then be moved, offset or deleted.</p>';
        break;
    }
    if (R.handles && R.handles.length) h += `<p class="pd-note">Drag the ${R.handles.map(x => (HANDLE_KEYS[x.key] || x.key).toLowerCase()).join(', ')} handle in the view to change it.</p>`;
    return h;
  }

  /* ---------- editing ---------- */
  function change(o, fn) { H.pushUndo(); fn(); H.refresh(); }
  function addFeature(o, type) {
    const F = o.params.features, rb = BODY.insertIndex(o.params) < F.length; // the rollback bar is up: new features go in at it
    const at = rb ? BODY.insertIndex(o.params) : st.bid === o.id && feat(o, st.fid) ? F.indexOf(feat(o, st.fid)) + 1 : F.length;
    const f = BODY.newFeature(o.params, type), before = F.slice(0, at), r = run(o);
    const lastSketch = before.filter(x => x.type === 'sketch').pop(), selF = feat(o, st.fid);
    const sks = before.filter(x => x.type === 'sketch');
    if (SOLIDS.includes(type) || ['rib', 'fill', 'hole'].includes(type)) f.sketch = selF && selF.type === 'sketch' ? selF.id : lastSketch ? lastSketch.id : '';
    if (type === 'sweep') { const paths = before.filter(x => x.type === 'sketch' || x.type === 'helix'); f.path = paths.length ? paths[paths.length - 1].id : ''; f.sketch = (sks.filter(x => x.id !== f.path).pop() || {}).id || ''; }
    if (type === 'loft' || type === 'boundary') f.sections = sks.slice(-2).map(x => x.id);
    if (type === 'ruled') { f.a = (sks[sks.length - 2] || {}).id || ''; f.b = (sks[sks.length - 1] || {}).id || ''; }
    const pre = r.results[(before[before.length - 1] || {}).id] || {};
    if (['offsetsurf', 'trim', 'untrim', 'thicken'].includes(type)) f.sheet = ((pre.sheets || []).slice(-1)[0] || {}).id || '';
    if (type === 'knit') f.sheets = (pre.sheets || []).map(x => x.id);
    if (type === 'combine') { const so = pre.solids || []; f.main = (so[0] || {}).id || ''; f.tools = so.slice(1).map(x => x.id); }
    if (['linear', 'polar', 'mirror'].includes(type)) { const s = selF && SOLIDS.includes(selF.type) ? selF : before.filter(x => SOLIDS.includes(x.type)).pop(); f.features = s ? [s.id] : []; }
    if (type === 'polar' && r.polys.length) { // round the middle of the body by default
      const b = r.soup.reduce((a, v, i) => { const k = i % 3; a[k] = Math.min(a[k], v); a[k + 3] = Math.max(a[k + 3], v); return a; }, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      f.origin = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, 0].map(v => Math.round(v * 1000) / 1000);
    }
    if (type === 'dplane' && r.edges.length) { f.mode = 'offset'; f.ref = 'XY'; }
    change(o, () => { F.splice(at, 0, f); if (rb) o.params.rollback = f.id; st.bid = o.id; st.fid = f.id; });
    if (type === 'sketch') { if (run(o).results[f.id] && preRun(o, f.id).polys.length) startPick(o, f, 'face'); else openSketch(o, f); }
    if (type === 'fillet' || type === 'chamfer') startPick(o, f, 'edges');
    if (FACE_LISTS[type]) startPick(o, f, 'faces', 'faces');
    if (type === 'thread') startPick(o, f, 'faces', 'face', true);
  }
  function onChange(e) {
    const o = cur(), t = e.target; if (!o) return false;
    if (t.dataset.pb) { const v = parseInt(t.value, 10); if (v >= 16 && v <= 256) change(o, () => { o.params.seg = v; }); else { H.toast('Segments per turn: 16 to 256.', true); H.refresh(false); } return true; }
    const f = feat(o, st.fid); if (!f) return false;
    // a formula bound to a parameter table (=Params.Width): kept in f.ex, worked out at every rebuild
    const bkey = t.dataset.pdim ? 'dim:' + t.dataset.pdim : t.dataset.pf;
    if (bkey && PP() && PP().isBound(t.value) && t.type !== 'checkbox' && t.tagName !== 'SELECT' && bkey !== 'name') {
      const raw = t.value.trim(), probe = PP().driveBody({ features: [Object.assign(clone(f), { ex: { [bkey]: raw } })] });
      if (probe.errors.length) { H.toast(`${raw}: ${probe.errors[0].error}`, true); H.refresh(false); return true; }
      change(o, () => { f.ex = Object.assign({}, f.ex, { [bkey]: raw }); });
      return true;
    }
    if (bkey && f.ex && f.ex[bkey] != null) { delete f.ex[bkey]; if (!Object.keys(f.ex).length) delete f.ex; }
    if (t.dataset.pref) {
      const key = t.dataset.pref; if (t.value === '@xyz') { change(o, () => setRef(f, key, '0, 0, 0')); return true; }
      change(o, () => setRef(f, key, t.value)); return true;
    }
    if (t.dataset.pxyz) {
      const v = t.value.split(',').map(x => H.readNum(x)); if (v.length !== 3 || v.some(x => x == null)) { H.toast('Type three numbers: x, y, z.', true); H.refresh(false); return true; }
      change(o, () => setRef(f, t.dataset.pxyz, v.join(','))); return true;
    }
    if (t.dataset.pat) { const v = H.readNum(t.value), key = t.dataset.pat; if (v == null) { H.refresh(false); return true; } change(o, () => setRef(f, key, String(getRef(f, key)).split('@')[0] + '@' + v)); return true; }
    if (t.dataset.pextc) { change(o, () => { f.ext[+t.dataset.pextc].construction = t.checked; }); return true; }
    if (t.dataset.pexadd) {
      const x = (H.extSources ? H.extSources(o) : [])[+t.value]; if (!x) return true;
      change(o, () => { const L = f.ext || []; f.ext = L.concat(Object.assign({ id: Math.max(0, ...L.map(e => e.id)) + 1, construction: false }, x.ref)); });
      return true;
    }
    if (t.dataset.pdim) {
      const v = H.readNum(t.value); if (v == null || !(v > 0) && t.value.trim() !== '0') { H.toast(`Can't use “${t.value.trim()}” as a dimension.`, true); H.refresh(false); return true; }
      change(o, () => { const c = f.sk.cons.find(k => k.cid === +t.dataset.pdim); if (c) c.v = v; const s = BODY.solveSketch(f.sk); if (s.status.ok) f.sk.ents = s.ents; });
      return true;
    }
    if (t.dataset.plist) { const key = t.dataset.plist, id = t.value; change(o, () => { const L = f[key] || []; f[key] = t.checked ? [...new Set([...L, id])] : L.filter(x => x !== id); if (key !== 'tools') f[key].sort((a, b) => o.params.features.findIndex(x => x.id === a) - o.params.features.findIndex(x => x.id === b)); }); return true; }
    if (t.dataset.pfile) { const file = t.files && t.files[0]; if (file) importStep(o, f, file); return true; }
    if (t.dataset.pfeat) { change(o, () => { const id = t.dataset.pfeat; f.features = t.checked ? [...new Set([...f.features, id])] : f.features.filter(x => x !== id); f.features.sort((a, b) => o.params.features.findIndex(x => x.id === a) - o.params.features.findIndex(x => x.id === b)); }); return true; }
    const k = t.dataset.pf; if (!k) return false;
    if (k === 'name') { change(o, () => { f.name = t.value.trim() || f.name; }); return true; }
    if (t.type === 'checkbox') { change(o, () => { f[k] = t.checked; }); return true; }
    if (k === 'support') {
      if (t.value === 'face') return true;
      change(o, () => { f.support = t.value.startsWith('datum:') ? { datum: t.value.slice(6) } : { plane: t.value }; }); return true;
    }
    if (k === 'neutral' && t.value === 'face') return true;
    if (['sketch', 'axis', 'dir', 'plane', 'path', 'guide', 'a', 'b', 'sheet', 'main', 'kind', 'size', 'fit', 'standard', 'pipe', 'pipeKind', 'mode', 'keep', 'neutral', 'ref', 'edge', 'point', 'origin', 'x', 'z'].includes(k)) { change(o, () => { f[k] = t.value; if (k === 'main' && f.tools) f.tools = f.tools.filter(x => x !== t.value); }); return true; }
    const v = H.readNum(t.value); if (v == null) { H.toast(`Can't use “${t.value.trim()}”.`, true); H.refresh(false); return true; }
    const arr = /^(origin|xyz)-(\d)$/.exec(k);
    if (arr) { change(o, () => { f[arr[1]] = (Array.isArray(f[arr[1]]) ? f[arr[1]] : [0, 0, 0]).slice(); f[arr[1]][+arr[2]] = v; }); return true; }
    change(o, () => { f[k] = k === 'count' ? Math.round(v) : v; });
    return true;
  }
  function onClick(e) {
    const o = cur(); if (!o) return false;
    const add = e.target.closest('[data-padd]'); if (add) { addFeature(o, add.dataset.padd); return true; }
    const go = e.target.closest('[data-pgo]'); if (go) { endPick(); st.bid = o.id; st.fid = go.dataset.pgo; H.refresh(false); return true; }
    const gosk = e.target.closest('[data-pgosk]'); if (gosk) { const g = feat(o, gosk.dataset.pgosk); if (g) { st.bid = o.id; st.fid = g.id; openSketch(o, g); } return true; }
    const xd = e.target.closest('[data-pexdel]'); if (xd && feat(o, st.fid)) { const g = feat(o, st.fid); change(o, () => { g.ext.splice(+xd.dataset.pexdel, 1); }); return true; }
    const del = e.target.closest('[data-pedel]'); const f = feat(o, st.fid);
    if (del && f) { change(o, () => { f.edges.splice(+del.dataset.pedel, 1); }); if (st.pick) updOverlay(); return true; }
    const fd = e.target.closest('[data-pfdel]');
    if (fd && f) { const key = fd.dataset.pkey; change(o, () => { if (Array.isArray(f[key])) f[key].splice(+fd.dataset.pfdel, 1); else f[key] = ''; }); if (st.pick) updOverlay(); return true; }
    const b = e.target.closest('[data-pa]'); if (!b) return false;
    const a = b.dataset.pa, F = o.params.features;
    if (a === 'example') { change(o, () => { o.params.features = example(); st.bid = o.id; st.fid = null; }); H.fitSel(); return true; }
    if (!f) return true;
    const i = F.indexOf(f);
    if (a === 'up' && i > 0) moveTo(o, f.id, i - 1);
    else if (a === 'down' && i < F.length - 1) moveTo(o, f.id, i + 1);
    else if (a === 'suppress') change(o, () => { f.suppressed = !f.suppressed; });
    else if (a === 'delete') { endPick(); const deps = BODY.dependents(o.params, f.id); change(o, () => { F.splice(i, 1); st.fid = null; }); H.toast(`${f.name} deleted.${deps.length ? ` ${deps.length} feature${deps.length > 1 ? 's' : ''} used it and will show what broke.` : ''} Ctrl+Z brings it back.`); }
    else if (a === 'close') { endPick(); st.fid = null; H.refresh(false); }
    else if (a === 'edit') openSketch(o, f);
    else if (a === 'pickface') st.pick && st.pick.kind === 'face' ? endPick(true) : startPick(o, f, 'face');
    else if (a === 'pickedges') st.pick && st.pick.kind === 'edges' ? endPick(true) : startPick(o, f, 'edges');
    else if (a === 'pickref') st.pick && st.pick.key === b.dataset.pkey ? endPick(true) : startPick(o, f, b.dataset.pkind, b.dataset.pkey, true, !!b.dataset.ppoint);
    else if (a === 'pickext') st.pick && st.pick.key === 'ext' && st.pick.kind === b.dataset.pkind ? endPick(true) : startPick(o, f, b.dataset.pkind, 'ext', false);
    else if (a === 'pickfaces') st.pick && st.pick.kind === 'faces' && st.pick.key === b.dataset.pkey ? endPick(true) : startPick(o, f, 'faces', b.dataset.pkey, !!b.dataset.psingle);
    return true;
  }

  /* ---------- picking faces and edges in the viewport ---------- */
  function startPick(o, f, kind, key, single, point) {
    endPick();
    const pre = preRun(o, f.id);
    if (kind === 'faces' && !pre.soup.length) { H.toast('There are no faces before this feature to pick.', true); return; }
    if (kind === 'face' && !pre.polys.length) { H.toast('There is no solid before this sketch yet: put it on a plane.', true); return; }
    if (kind === 'edges' && !pre.edges.length) { H.toast('There are no edges before this feature to pick.', true); return; }
    st.pick = { kind, bid: o.id, fid: f.id, pre, key, single, point };
    if (kind === 'face' || kind === 'faces') {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pre.soup, 3));
      st.pick.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      H.toast(kind === 'face' ? 'Click a flat face for the sketch. Esc to stop.' : single ? 'Click a face. Esc to stop.' : 'Click faces to add or drop them. Esc or Done picking when finished.');
    } else H.toast(single ? 'Click an edge. Esc to stop.' : 'Click edges to add or drop them. Esc or Done picking when finished.');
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
    const h = st.pick.kind === 'edges' ? edgeAt(e) : faceAt(e);
    if (h !== st.hover) { st.hover = h; H.coords(h ? BODY.label(H.byId(st.pick.bid).params, h) : ''); updOverlay(); }
    return true;
  }
  function click(e) {
    if (!st.pick) return false;
    const o = H.byId(st.pick.bid), f = o && feat(o, st.pick.fid); if (!f) { endPick(true); return true; }
    if (st.pick.kind === 'faces') {
      const name = faceAt(e); if (!name) return true;
      const P = st.pick;
      if (P.key === 'ext') { change(o, () => toggleExt(f, 'face', name)); updOverlay(); return true; }
      if (P.single) { endPick(); change(o, () => setRef(f, P.key, name)); H.toast(`${f.name}: ${BODY.label(o.params, name)}.`); }
      else { change(o, () => { const L = f[P.key] || []; f[P.key] = L.includes(name) ? L.filter(x => x !== name) : [...L, name]; }); updOverlay(); }
      return true;
    }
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
      const P = st.pick;
      if (P.key === 'ext') { change(o, () => toggleExt(f, 'edge', k)); updOverlay(); return true; }
      if (P.single) { endPick(); change(o, () => setRef(f, P.key, P.point ? k + '@0.5' : k)); H.toast(`${f.name}: ${BODY.label(o.params, k)}.`); return true; }
      change(o, () => { f.edges = f.edges.includes(k) ? f.edges.filter(x => x !== k) : [...f.edges, k]; });
      updOverlay();
    }
    return true;
  }
  function toggleExt(f, kind, key) {
    const L = f.ext || [], at = L.findIndex(x => x.kind === kind && x.key === key);
    f.ext = at >= 0 ? L.filter((_, i) => i !== at) : L.concat({ id: Math.max(0, ...L.map(x => x.id)) + 1, kind, key, construction: false });
  }
  const pickedOf = (pf, key) => { if (!pf) return []; if (key === 'ext') return (pf.ext || []).map(x => x.key).filter(Boolean); const v = getRef(pf, key || 'edges'); return (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).split('@')[0]); };
  /* ---------- Instant3D: drag a handle to change a depth, radius, thickness or angle ---------- */
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm3 = a => { const L = Math.hypot(...a) || 1; return a.map(x => x / L); };
  function handleAt(e) {
    const o = cur(), r = o && rootOf(o.id); if (!r || !st.handles || !st.handles.length) return null;
    const rc = H.canvas.getBoundingClientRect(), mx = e.clientX - rc.left, my = e.clientY - rc.top, v = new THREE.Vector3();
    let best = null, bd = 12;
    for (const hd of st.handles) { v.set(...hd.tip).applyMatrix4(r.matrixWorld).project(H.cam); const d = Math.hypot((v.x + 1) / 2 * rc.width - mx, (1 - v.y) / 2 * rc.height - my); if (d < bd) { bd = d; best = hd; } }
    return best;
  }
  function along(e, hd) { // where the mouse ray passes closest to the handle's line, as a distance along it
    const o = cur(), r = rootOf(o.id); H.setRay(e);
    const inv = new THREE.Matrix4().copy(r.matrixWorld).invert(), ro = H.ray.ray.origin.clone().applyMatrix4(inv), rd = H.ray.ray.direction.clone().transformDirection(inv);
    const P = new THREE.Vector3(...hd.p), D = new THREE.Vector3(...hd.d), w = P.clone().sub(ro), b = D.dot(rd), den = 1 - b * b;
    if (Math.abs(den) < 1e-6) return null;
    return (b * rd.dot(w) - D.dot(w)) / den;
  }
  function onDown(e) {
    if (e.button !== 0 || st.pick) return;
    const hd = handleAt(e); if (!hd) return;
    const o = cur(), f = o && feat(o, st.fid); if (!f) return;
    if (f.ex && f.ex[hd.key]) { H.toast(`${f.name}: its ${(HANDLE_KEYS[hd.key] || hd.key).toLowerCase()} is driven by ${f.ex[hd.key]}. Change the table, or type a number to unbind it.`, true); e.stopImmediatePropagation(); return; }
    const s0 = along(e, hd); if (s0 == null) return;
    e.stopImmediatePropagation(); e.preventDefault();
    H.pushUndo(); st.drag = { h: hd, s0, v0: +f[hd.key], o, f, raf: 0 };
    window.addEventListener('pointermove', onDrag, true); window.addEventListener('pointerup', onUp, true);
  }
  function onDrag(e) {
    const D = st.drag; if (!D) return; e.stopImmediatePropagation();
    const s = along(e, D.h); if (s == null) return;
    let v = D.v0 + (s - D.s0) * D.h.k; v = Math.max(D.h.min, v); v = Math.round(v * (e.shiftKey ? 1 : 10)) / (e.shiftKey ? 1 : 10);
    if (v === D.f[D.h.key]) return;
    D.f[D.h.key] = v; H.coords(`${D.f.name}: ${(HANDLE_KEYS[D.h.key] || D.h.key).toLowerCase()} ${fmt(v)}${D.h.key === 'angle' ? '°' : ' mm'} (Shift: whole numbers)`);
    if (!D.raf) D.raf = requestAnimationFrame(() => { D.raf = 0; H.refresh(); });
  }
  function onUp(e) {
    const D = st.drag; if (!D) return; e.stopImmediatePropagation();
    window.removeEventListener('pointermove', onDrag, true); window.removeEventListener('pointerup', onUp, true);
    st.drag = null; H.refresh();
  }
  H.canvas.addEventListener('pointerdown', onDown, true);

  /* ---------- STEP import: the kernel reads the file and tessellates it once ---------- */
  async function importStep(o, f, file) {
    const text = await file.text();
    change(o, () => { f.step = text; f.file = file.name; f.mesh = null; if (/^Imported/.test(f.name)) f.name = file.name.replace(/\.(step|stp)$/i, ''); });
    if (!H.kernelPost) { H.toast('Reading STEP needs the Planform kernel (desktop app or local server).', true); return; }
    try {
      const r = await H.kernelPost({ plan: [{ fid: f.id, op: 'import', step: text, as: f.id }] }, '/api/kernel/body');
      if (r.errors && r.errors[f.id]) throw new Error(r.errors[f.id]);
      const P = r.part.positions, F = new Array(P.length / 9).fill(0); r.part.faces.forEach((fc, k) => { for (let t = fc.start; t < fc.start + fc.count; t++) F[t] = k; });
      change(o, () => { const ff = feat(o, f.id); if (ff) ff.mesh = { P, F }; });
      H.toast(`${file.name}: ${r.part.faces.length} faces, ${fmt(r.volume / 1000)} cm³.`);
    } catch (err) { H.toast(`Could not read ${file.name}: ${err.message}`, true); }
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
    const RW = f && f.type !== 'sketch' && res.results[f.id]; if (RW && RW.wires) for (const w of RW.wires) line(w.pts, T.accent, w.construction);
    if (st.pick && st.pick.kind === 'edges') {
      const pf = feat(o, st.pick.fid), picked = new Set(pickedOf(pf, st.pick.key));
      for (const e of st.pick.pre.edges) line(e.pts, picked.has(e.key) ? T.accent : e.key === st.hover ? T.ink : T.muted, false, picked.has(e.key) ? 2.2 : e.key === st.hover ? 1.6 : 0);
    }
    const tint = (P, name, opacity) => {
      const a = [], k = P.faces.indexOf(name); if (k < 0) return;
      P.faceOf.forEach((fi, t) => { if (fi === k) a.push(...P.soup.slice(t * 9, t * 9 + 9)); });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: T.accent, transparent: true, opacity, depthTest: false, side: THREE.DoubleSide })); m.renderOrder = 12; m.matrixAutoUpdate = false; ov.add(m);
    };
    if (st.pick && (st.pick.kind === 'face' || st.pick.kind === 'faces') && st.hover) tint(st.pick.pre, st.hover, 0.45);
    if (st.pick && st.pick.kind === 'faces') for (const n of pickedOf(feat(o, st.pick.fid), st.pick.key)) tint(st.pick.pre, n, 0.3);
    // datums: every plane, line, point and system above the rollback bar, dashed; the open one in the accent colour
    for (const g of o.params.features) { const RG = res.results[g.id]; if (DATUMS.includes(g.type) && RG && RG.ok && RG.wires && (!f || g.id !== f.id)) for (const w of RG.wires) line(w.pts, T.muted, w.construction); }
    // cosmetic threads: the thread's other diameter as dashed circles at both ends, joined by dashed lines
    for (const th of res.threads || []) {
      const U = th.d, ref = Math.abs(U[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], X = norm3(cross3(U, ref)), Y = cross3(U, X), rr = (th.internal ? th.major : th.minor) / 2, L = th.length == null ? 0 : th.length;
      const ring = t => Array.from({ length: 49 }, (_, i) => { const a = i / 48 * Math.PI * 2; return [0, 1, 2].map(k => th.o[k] + U[k] * t + rr * (Math.cos(a) * X[k] + Math.sin(a) * Y[k])); });
      line(ring(0), T.accent, true); if (L) { line(ring(L), T.accent, true); for (const a of [0, Math.PI / 2, Math.PI, 1.5 * Math.PI]) line([0, L].map(t => [0, 1, 2].map(k => th.o[k] + U[k] * t + rr * (Math.cos(a) * X[k] + Math.sin(a) * Y[k]))), T.accent, true); }
    }
    // Instant3D: drag handles of the open feature
    st.handles = [];
    const RF = f && res.results[f.id];
    if (RF && RF.handles && !st.pick) for (const hd of RF.handles) {
      const L = 28 * px, tip = [0, 1, 2].map(k => hd.p[k] + hd.d[k] * L);
      line([hd.p, tip], T.accent, false, st.drag && st.drag.h.key === hd.key ? 2.4 : 1.6);
      const sg = new THREE.SphereGeometry(5 * px, 16, 12), sm = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: T.accent, depthTest: false, transparent: true, opacity: 0.95 }));
      sm.position.set(...tip); sm.renderOrder = 14; sm.matrixAutoUpdate = false; sm.updateMatrix(); ov.add(sm);
      st.handles.push(Object.assign({}, hd, { tip }));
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
    // projected external references, shown for reference (they are made again from their source at every rebuild)
    const xs = (run(o).sketches[f.id] || {}).extEnts || [];
    if (xs.length) {
      if (!sk.layers.some(l => l.id === REF_LAYER)) sk.layers.push({ id: REF_LAYER, name: 'References (not kept)', color: '#8896a5', vis: true, lt: 'hidden' });
      for (const x of xs) { const P = x.closed ? x.pts.concat([x.pts[0]]) : x.pts; for (let i = 1; i < P.length; i++) sk.ents.push({ id: nextId++, t: 'line', layer: REF_LAYER, a: { x: P[i - 1].x, y: P[i - 1].y }, b: { x: P[i].x, y: P[i].y } }); }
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

  return { geom, treeRows, badge, props, focus, onChange, onClick, pointerMove, click, escape, updOverlay, newBody, run, extKey, usesOutside,
    picking: () => !!st.pick, openSketch, example, state: st };
}
window.PlanformBodyUI = { install };
})();
