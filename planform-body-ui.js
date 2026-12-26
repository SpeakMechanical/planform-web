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
.pd-dt{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:4px}
.pd-dt input{min-width:0;width:100%}
`;
const ICON = {
  sketch: '<path d="M2 12l3-1 7-7-2-2-7 7z"/><path d="M8.5 3.5l2 2"/>',
  sketch3d: '<path d="M2 12V6l5-4 5 3v6"/><path d="M2 12l5-3 5 2M7 9V2" stroke-dasharray="1.5 1.2"/>', // Track Q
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
  eqcurve: '<path d="M1.5 11c2-8 4-8 5.5-4s3.5 4 5.5-4"/><path d="M2 2.5h3M3.5 1v3" stroke-width=".9"/>',
  projcurve: '<path d="M2 4h10" stroke-dasharray="1.5 1"/><path d="M2 11c3-3 7-3 10 0"/><path d="M7 4.5v4M5.8 7.3L7 8.5l1.2-1.2"/>',
  compcurve: '<path d="M1.5 11.5L6 7"/><path d="M6 7c2-2 4-2 6.5-.5"/><circle cx="6" cy="7" r="1.1"/>',
  curvepattern: '<path d="M1.5 12c3-8 8-9 11-9" stroke-dasharray="1.5 1"/><rect x="1.5" y="9" width="2.5" height="2.5"/><rect x="5" y="4.5" width="2.5" height="2.5"/><rect x="9.5" y="2" width="2.5" height="2.5"/>',
  sketchpattern: '<circle cx="3" cy="4" r="1"/><circle cx="10" cy="3" r="1"/><circle cx="6" cy="10" r="1"/><rect x="2" y="3" width="2" height="2"/><rect x="9" y="2" width="2" height="2"/><rect x="5" y="9" width="2" height="2"/>',
  tablepattern: '<path d="M1.5 2.5h11v9h-11zM1.5 5.5h11M1.5 8.5h11M5.5 2.5v9"/>',
  fillpattern: '<path d="M1.5 1.5h11v11h-11z"/><circle cx="4.5" cy="4.5" r=".9"/><circle cx="9.5" cy="4.5" r=".9"/><circle cx="7" cy="7" r=".9"/><circle cx="4.5" cy="9.5" r=".9"/><circle cx="9.5" cy="9.5" r=".9"/>',
  movebody: '<path d="M2 6h5v5H2z"/><path d="M7 8.5h5M10.5 7l1.5 1.5-1.5 1.5M4.5 6V1.5M3 3l1.5-1.5L6 3"/>',
  scalebody: '<path d="M1.5 7.5h5v5h-5z"/><path d="M1.5 1.5h11v11" stroke-dasharray="1.5 1"/><path d="M6.5 7.5L12 2M9 2h3v3"/>',
  dome: '<path d="M1.5 12h11v-2h-11zM2.5 10c0-5 9-5 9 0"/>',
  shell: '<path d="M2 4v8h10V4"/><path d="M4 4v6h6V4"/>',
  draft: '<path d="M3 12l2-10h4l2 10z"/>',
  hole: '<path d="M1.5 3h11v9.5h-11z"/><path d="M4 3v3h2v6.5M10 3v3H8v6.5"/>',
  thread: '<path d="M4 2h6v10H4z"/><path d="M4 4l6-1M4 7l6-1M4 10l6-1"/>',
  combine: '<circle cx="5" cy="7" r="3.5"/><circle cx="9" cy="7" r="3.5"/>',
  split: '<rect x="2" y="2" width="10" height="10"/><path d="M1 7h12" stroke-dasharray="2 1"/>',
  ruled: '<path d="M2 3h10M2 11h10M3 3v8M6 3v8M9 3v8"/>',
  boundary: '<path d="M2 11c3-6 7-6 10 0M2 6c3-4 7-4 10 0"/>',
  fill: '<path d="M2 10l3-7 7 2-2 7z" fill="currentColor" fill-opacity=".25"/>',
  freeform: '<path d="M2 10c2-3 4-5 5-2s3 1 5-3"/><circle cx="2" cy="10" r="1"/><circle cx="7" cy="8" r="1"/><circle cx="12" cy="5" r="1"/><path d="M7 8V3" stroke-dasharray="1.2 1"/>',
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
  // shape tools (planform-shape.js)
  splitline: '<rect x="2" y="2" width="10" height="10"/><path d="M2 7c3-2 7 2 10 0"/>',
  wrap: '<ellipse cx="7" cy="3" rx="4.5" ry="1.5"/><path d="M2.5 3v8c0 2 9 2 9 0V3"/><path d="M5 6h3v3H5z"/>',
  indent: '<path d="M1.5 8h3a2.5 2.5 0 0 0 5 0h3v4h-11z"/><circle cx="7" cy="5.5" r="2.5"/>',
  flex: '<path d="M2 12V7a5 5 0 0 1 5-5h5M5 12V7a2 2 0 0 1 2-2h5"/>',
  deform: '<path d="M1.5 11c3 0 3-7 5.5-7s2.5 7 5.5 7"/><path d="M7 2v3"/>',
};
const GROUPS = [
  ['Solids', ['sketch', 'sketch3d', 'pad', 'pocket', 'revolution', 'groove', 'sweep', 'loft', 'rib']],
  ['Curves', ['helix', 'eqcurve', 'projcurve', 'compcurve']],
  ['Dress-up', ['fillet', 'chamfer', 'shell', 'draft', 'hole', 'thread', 'dome']],
  ['Patterns', ['linear', 'polar', 'mirror', 'curvepattern', 'sketchpattern', 'tablepattern', 'fillpattern']],
  ['Bodies', ['combine', 'split', 'movebody', 'scalebody', 'import']],
  ['Surfaces', ['ruled', 'boundary', 'fill', 'freeform', 'offsetsurf', 'knit', 'trim', 'untrim', 'thicken']],
  ['Direct edit', ['moveface', 'offsetface', 'deleteface']],
  ['Shape', ['splitline', 'wrap', 'indent', 'flex', 'deform']],
  ['Reference', ['dplane', 'daxis', 'dpoint', 'dcsys']],
];
const DATUMS = ['dplane', 'daxis', 'dpoint', 'dcsys'];
const ADDS = ['sketch', 'pad', 'pocket', 'revolution', 'groove', 'fillet', 'chamfer', 'linear', 'polar', 'mirror'];
const PATTERNS = ['linear', 'polar', 'mirror', 'curvepattern', 'sketchpattern', 'tablepattern', 'fillpattern'];
const CURVES = ['sketch', 'helix', 'eqcurve', 'projcurve', 'compcurve'];
const SOLIDS = ['pad', 'pocket', 'revolution', 'groove', 'sweep', 'loft', 'rib', 'hole'];
const FACE_LISTS = { shell: 'Faces to open', draft: 'Faces to draft', moveface: 'Faces to move', offsetface: 'Faces to offset', deleteface: 'Faces to delete' };
const HANDLE_KEYS = { length: 'Length', length2: 'Second length', angle: 'Angle', r: 'Radius', d: 'Distance', t: 'Thickness', depth: 'Depth', height: 'Height' };
// a freeform control point's move: handle key 'mv:i,j:axis', kept in f.moves['i,j'][axis]
const hkLabel = k => HANDLE_KEYS[k] || (/^mv:/.test(k) ? `Point ${k.split(':')[1]} ${'XYZ'[+k.split(':')[2]]}` : k);
const hdGet = (f, k) => { const m = /^mv:(\d+,\d+):(\d)$/.exec(k); return m ? +(((f.moves || {})[m[1]] || [])[+m[2]] || 0) : +f[k]; };
function hdSet(f, k, v) { const m = /^mv:(\d+,\d+):(\d)$/.exec(k); if (!m) { f[k] = v; return; } const mv = Object.assign({}, f.moves), a = (mv[m[1]] || [0, 0, 0]).slice(); a[+m[2]] = v; mv[m[1]] = a; f.moves = mv; }
const COND_KINDS = [['none', 'None'], ['normal', 'Normal to the curve plane'], ['tangent', 'Tangent (G1)'], ['curvature', 'Curvature (G2)']];
const FILL_KINDS = [['contact', 'Contact'], ['tangent', 'Tangent'], ['curvature', 'Curvature']];
const REF_LAYER = 90;
const TOLD = new Set(['diameter', 'length', 'distance', 'pointline', 'hdistance', 'vdistance']); // sketch dimensions that can carry a tolerance
/* ---------- track O fillets (planform-fillet.js): menu entries and icons ---------- */
GROUPS.find(g => g[0] === 'Dress-up')[1].splice(1, 0, 'vfillet', 'facefillet', 'fullround');
Object.assign(ICON, {
  vfillet: '<path d="M2 12V9a7 7 0 0 1 7-7h3"/><path d="M2 12h10" stroke-dasharray="1.5 1.5"/>',
  facefillet: '<path d="M2 13V7a5 5 0 0 1 5-5h6"/><circle cx="7" cy="7" r="2.2"/>',
  fullround: '<path d="M4 13V7a3 3 0 0 1 6 0v6"/><path d="M1 13h12"/>',
});

function install(H) {
  const THREE = H.THREE, BODY = window.PlanformBody, SK = window.PlanformSketch, esc = H.esc, fmt = H.fmt;
  const clone = o => JSON.parse(JSON.stringify(o));
  if (!BODY) return null;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  // st.bid/st.fid: the feature open in Properties; st.pick: { kind: 'face' | 'edges', bid, fid, pre, mesh? }
  const st = { bid: null, fid: null, pick: null, hover: null, runs: new Map(), pres: new Map(), ana: { mode: 'none', combs: false, a: '', b: '' } };
  const ov = new THREE.Group(); H.scene.add(ov);
  let S3UI = null; // Track Q: the 3D sketch editor and sketch pictures (planform-sketch3d-ui.js), installed at the end
  const CURVES = ['sketch', 'helix', 'sketch3d']; // Track Q: the features a path, guide or surface curve can be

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
  // sketch text needs the fonts: ask the page for them, and rebuild once they are in
  const hasText = o => o.params.features.some(f => f.type === 'sketch' && f.sk && (f.sk.ents || []).some(e => e.t === 'text'));
  function fontKey(o) { if (!hasText(o)) return ''; const ok = BODY.fontsReady && BODY.fontsReady(); if (!ok && H.loadFonts) H.loadFonts(); return ok ? '|fonts' : '|nofonts'; }
  function extKey(o) { const d = driven(o); return JSON.stringify(d.body) + (usesOutside(o) && H.extSig ? '|' + H.extSig(o) : '') + fontKey(o); }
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
  // a size with its tolerance beside it (planform-fits.js): kept in f.tol under the field's own key
  const FT = window.PlanformFits;
  const withTol = (key, inner, name) => FT ? `<span class="pd-dt">${inner}<input data-ptol="${esc(key)}" value="${esc((curF.tol || {})[key] || '')}" placeholder="Tolerance" aria-label="Tolerance of ${esc(name)}" title="Like H7 for a hole, g6 for a shaft, ±0.1 or +0.2/-0.1. It goes on the drawing and into the cost. Empty: the general tolerance." spellcheck="false" autocomplete="off"></span>` : inner;
  function tolNote(o, f, r) {
    if (!FT || !f.tol || !Object.keys(f.tol).length) return '';
    let T; try { T = FT.partTols(r, driven(o).body.features); } catch (_) { return ''; } const seen = new Set(), rows = [];
    for (const t of T.tols) if (t.ref.fid === f.id && !seen.has(t.ref.key)) { seen.add(t.ref.key); const v = t.kind === 'dia' ? t.d : t.v; rows.push(`${t.kind === 'dia' ? 'Ø' : ''}${fmt(v)} ${t.text}: ${+(v + t.lo).toFixed(4)} to ${+(v + t.up).toFixed(4)} mm`); }
    for (const b of T.bad) if (b.fid === f.id) rows.push(b.error);
    return rows.map(x => `<p class="pd-note">${esc(x)}</p>`).join('');
  }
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
    h += anaPanel(o, r);
    return h;
  }
  // surface analysis: zebra stripes, curvature map and combs over the body, and continuity between two faces
  function anaPanel(o, r) {
    const A = st.ana, sel2 = (k, v, opts) => `<select data-pan="${k}">${opts.map(([x, l]) => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    let h = `<p class="sub">Surface analysis</p>` + lab('Show', sel2('mode', A.mode, [['none', 'Nothing'], ['zebra', 'Zebra stripes'], ['mean', 'Mean curvature'], ['gauss', 'Gaussian curvature']]), 'Zebra stripes are reflections: they run on smoothly across a G2 join, kink at G1 and break at G0')
      + `<label class="prop"><span>Curvature combs</span><input type="checkbox" data-pan="combs"${A.combs ? ' checked' : ''} style="width:auto;justify-self:start"></label>`;
    const an = A.mode === 'mean' || A.mode === 'gauss' ? anaData(o) : null;
    if (an) h += `<p class="pd-note">${A.mode === 'mean' ? 'Mean' : 'Gaussian'} curvature from blue (${an.range.toPrecision(2)}) through white (0) to red (+${an.range.toPrecision(2)}) ${A.mode === 'mean' ? '1/mm' : '1/mm²'}</p>`;
    const faces = [...(r.sheets || []).map(x => [x.id, x.name + ' (surface)']), ...r.faces.filter(n => !(r.sheets || []).some(x => x.polys.length && x.polys[0].tag === n)).map(n => [n, BODY.label(o.params, n)])];
    if (faces.length > 1) {
      const opts = [['', '(pick)'], ...faces];
      h += lab('Continuity of', sel2('a', A.a, opts)) + lab('with', sel2('b', A.b, opts));
      if (A.a && A.b && A.a !== A.b) {
        let c = null, err = ''; try { c = BODY.checkContinuity(r, A.a, A.b, o.params) || BODY.checkContinuity(r, A.b, A.a, o.params); } catch (x) { err = x.message; }
        h += `<p class="pd-note${c && c.level !== 'none' ? '' : ' err'}">${err ? esc(err) : c ? esc(contText(c)) : 'They do not share an edge.'}</p>`;
      }
    }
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
        if (dims.length) h += `<p class="sub">Dimensions</p>` + dims.map(c => { const ex = f.ex && f.ex['dim:' + c.cid]; return `<label class="prop"><span title="${esc(dimLabel(c, ents))}">${esc(dimLabel(c, ents))}</span>${(x => TOLD.has(c.t) ? withTol('dim:' + c.cid, x, dimLabel(c, ents)) : x)(`<input data-pdim="${c.cid}" inputmode="decimal" value="${ex ? esc(ex) : fmt(c.v)}"${ex ? ` class="pd-bound" title="${esc(ex)}: driven by a parameter table"` : ''}>`)}</label>`; }).join('');
        h += extBlock(o, f, R);
        break;
      }
      case 'pad': case 'pocket': {
        const cut = f.type === 'pocket', ext = f.extent && f.extent !== 'length' ? f.extent : cut && f.through ? 'through' : !cut && f.midplane ? 'mid' : 'length';
        const ends = [['length', 'Length'], ['mid', 'Symmetric to the sketch'], ['two', 'Two directions'], ...(cut ? [['through', 'Through all']] : []), ['next', 'Up to the next face'], ['upto', 'Up to a face']];
        h += `<label class="prop"><span>Sketch</span>${sel('sketch', f.sketch, sketchOpts)}</label>` + lab('End', sel('extent', ext, ends));
        if (['length', 'mid', 'two'].includes(ext)) h += lab(ext === 'mid' ? 'Total length (mm)' : 'Length (mm)', ext === 'two' ? num('length', f.length) : withTol('length', num('length', f.length), 'the length'));
        if (ext === 'two') h += lab('Second length (mm)', num('length2', f.length2), 'The other way from the sketch');
        if (ext === 'upto') h += `<p class="sub">Up to</p>` + faceList(o, f, 'upto', true);
        if (ext === 'upto' || ext === 'next') h += lab('Stop short by (mm)', num('uptoOffset', f.uptoOffset), 'Ends this far before the face; less than 0 goes past it');
        if (ext === 'next' && R.upto) h += `<p class="pd-note">Goes up to ${esc(BODY.label(o.params, R.upto))}</p>`;
        h += chk('reversed', f.reversed, 'Reversed') + lab('Start offset (mm)', num('offset', f.offset), 'Starts this far from the sketch plane, along its normal')
          + lab('Taper (°)', num('taper', f.taper), 'Draft while extruding: more than 0 narrows it, less than 0 flares it')
          + lab('Thin wall (mm)', num('thin', f.thin), '0 = solid. A wall this thick along the outlines; open outlines can be used too');
        if (+f.thin > 0) h += lab('Wall side', sel('thinSide', f.thinSide || 'out', [['out', 'Outside the outline'], ['in', 'Inside the outline'], ['mid', 'Both sides']]));
        break;
      }
      case 'revolution': case 'groove': {
        h += `<label class="prop"><span>Sketch</span>${sel('sketch', f.sketch, sketchOpts)}</label>`;
        const s = r.sketches[f.sketch], lines = s ? s.ents.filter(e => e.t === 'line') : [];
        const axes = [['V', 'Sketch V axis'], ['H', 'Sketch H axis'], ...lines.map(e => [String(e.id), `Line ${e.id}${BODY.isConstruction(e, (feat(o, f.sketch) || {}).sk && feat(o, f.sketch).sk.layers) ? ' (construction)' : ''}`])];
        h += `<label class="prop"><span>Axis</span>${sel('axis', f.axis, axes)}</label><label class="prop"><span>Angle (°)</span>${num('angle', f.angle)}</label>` + chk('reversed', f.reversed, 'Reversed')
          + lab('Thin wall (mm)', num('thin', f.thin), '0 = solid. A wall this thick along the outlines; an open line can be used too');
        if (+f.thin > 0) h += lab('Wall side', sel('thinSide', f.thinSide || 'out', [['out', 'Outside the outline'], ['in', 'Inside the outline'], ['mid', 'Both sides']]));
        break;
      }
      case 'fillet': case 'chamfer': {
        const key = f.type === 'fillet' ? 'r' : 'd', picking = st.pick && st.pick.kind === 'edges' && st.pick.fid === f.id;
        h += `<label class="prop"><span>${f.type === 'fillet' ? 'Radius' : 'Size'} (mm)</span>${num(key, f[key])}</label>
          <div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickedges">${picking ? 'Done picking' : 'Pick edges'}</button><output>${f.edges.length} edge${f.edges.length === 1 ? '' : 's'}</output></div>`;
        if (f.edges.length) h += `<ul class="pd-list">${f.edges.map((k, i) => `<li><span title="${esc(k)}">${esc(BODY.label(o.params, k))}</span><button data-pedel="${i}" title="Drop this edge" aria-label="Drop this edge">×</button></li>`).join('')}</ul>`;
        break;
      }
      case 'vfillet': case 'facefillet': case 'fullround': h += filletEditor(o, f, R); break; // track O
      case 'linear': case 'polar': case 'mirror': case 'curvepattern': case 'sketchpattern': case 'tablepattern': case 'fillpattern': {
        const all = o.params.features.slice(0, o.params.features.indexOf(f)), before = all.filter(x => SOLIDS.includes(x.type));
        const byBody = (f.bodies || []).length > 0, pre = preRun(o, f.id), solidOpts = (pre.solids || []).map(x => [x.id, x.name]);
        h += lab('Repeat', sel('patof', byBody ? 'bodies' : 'features', [['features', 'Features'], ['bodies', 'Whole bodies']]));
        if (byBody) h += `<p class="sub">Bodies to ${f.type === 'mirror' ? 'mirror' : 'repeat'}</p>` + checks('bodies', f.bodies, solidOpts, 'There is no body yet.') + chk('newBodies', f.newBodies, 'Copies as bodies of their own');
        else h += `<p class="sub">Features to ${f.type === 'mirror' ? 'mirror' : 'repeat'}</p><div class="pd-chk">${before.length ? before.map(x => `<label><input type="checkbox" data-pfeat="${esc(x.id)}"${f.features.includes(x.id) ? ' checked' : ''}> ${esc(x.name)}</label>`).join('') : '<span class="empty">Add a pad, pocket, revolution or groove first.</span>'}</div>`;
        const lineDatums = datumsBefore(o, f, ['axis', 'csys']).map(x => [x.id, x.name]), dirs = ['X', 'Y', 'Z', '-X', '-Y', '-Z'].map(d => [d, d]).concat(lineDatums);
        if (f.type === 'linear') {
          h += `<label class="prop"><span>Direction</span>${sel('dir', f.dir, dirs)}</label><label class="prop"><span>Length (mm)</span>${num('length', f.length)}</label><label class="prop"><span>Occurrences</span>${num('count', f.count, 'inputmode="numeric"')}</label>`;
          h += lab('Second direction', sel('dir2', f.dir2 || '', [['', '(none)'], ...dirs]));
          if (f.dir2) h += lab('Second length (mm)', num('length2', f.length2)) + lab('Occurrences', num('count2', f.count2 || 2, 'data-pint="1" inputmode="numeric"'));
        }
        const pathOpts = [['', '(pick a curve)'], ...all.filter(x => CURVES.includes(x.type)).map(x => [x.id, x.name])];
        if (f.type === 'curvepattern') h += lab('Along', sel('path', f.path, pathOpts)) + lab('Occurrences', num('count', f.count, 'inputmode="numeric"')) + lab('Spacing (mm)', num('spacing', f.spacing), '0 = spread evenly over the whole curve') + lab('Copies', sel('align', f.align || 'tangent', [['tangent', 'Turn with the curve'], ['none', 'Keep their direction']]));
        if (f.type === 'sketchpattern') { h += lab('Points of', sel('sketch', f.sketch, [['', '(pick a sketch)'], ...all.filter(x => x.type === 'sketch').map(x => [x.id, x.name])]), 'Its points and circle centres; the seed sits on the first') ; const sk = r.sketches[f.sketch]; if (sk) h += `<p class="pd-note">${sk.points.length} point${sk.points.length === 1 ? '' : 's'}: a copy on each but the first</p>`; }
        if (f.type === 'tablepattern') h += lab('Copies, from the seed', `<textarea data-prows="1" rows="4" spellcheck="false" placeholder="x, y, z on each line">${esc((f.rows || []).map(q => q.map(v => fmt(+v)).join(', ')).join('\n'))}</textarea>`, 'One copy per line: how far it is from the seed in x, y, z (mm)');
        if (f.type === 'fillpattern') h += `<p class="sub">Face to fill</p>` + faceList(o, f, 'face', true) + lab('Spacing (mm)', num('spacing', f.spacing)) + lab('Layout', sel('layout', f.layout || 'square', [['square', 'Square grid'], ['stagger', 'Staggered (hexagonal)']])) + lab('Grid angle (°)', num('angle', f.angle)) + lab('Margin (mm)', num('margin', f.margin), 'Room kept between each copy and the edge of the face');
        if (f.type === 'polar') h += `<label class="prop"><span>Axis</span>${sel('axis', f.axis, dirs.slice(0, 3).concat(lineDatums))}</label><label class="prop"><span>Angle (°)</span>${num('angle', f.angle)}</label><label class="prop"><span>Occurrences</span>${num('count', f.count, 'inputmode="numeric"')}</label>`;
        if (f.type === 'mirror') h += `<label class="prop"><span>Plane</span>${sel('plane', f.plane, [['YZ', 'YZ plane'], ['XZ', 'XZ plane'], ['XY', 'XY plane'], ...datumsBefore(o, f, ['plane', 'csys']).map(x => [x.id, x.name])])}</label>`;
        const onDatum = o.params.features.some(x => x.id === (f.type === 'polar' ? f.axis : f.plane));
        if (!onDatum && (f.type === 'polar' || f.type === 'mirror')) h += `<p class="sub">${f.type === 'polar' ? 'Axis through' : 'Plane through'}</p>`;
        if ((f.type === 'polar' || f.type === 'mirror') && !onDatum) h += `<div class="trio">${(f.origin || [0, 0, 0]).map((v, i) => num('origin-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
        if (f.type !== 'mirror') h += lab('Leave out', `<input data-pskip="1" value="${esc((f.skip || []).join(', '))}" placeholder="e.g. 3, 5">`, 'Occurrence numbers to skip; the seed is 1');
        if (R.copies != null) h += `<p class="pd-note">${R.copies} cop${R.copies === 1 ? 'y' : 'ies'}${R.of > R.copies ? ` (${R.of - R.copies} left out)` : ''}</p>`;
        break;
      }
      case 'sketch3d': h += S3UI ? S3UI.props(o, f, r, R) : '<p class="smsg err">planform-sketch3d-ui.js is not loaded.</p>'; break; // Track Q
      case 'sweep': case 'loft': case 'rib': case 'helix': case 'hole': case 'thread': case 'shell': case 'draft': case 'combine': case 'split':
      case 'ruled': case 'boundary': case 'fill': case 'freeform': case 'offsetsurf': case 'knit': case 'trim': case 'untrim': case 'thicken':
      case 'moveface': case 'offsetface': case 'deleteface': case 'import':
      case 'movebody': case 'scalebody': case 'dome': case 'eqcurve': case 'projcurve': case 'compcurve':
      case 'dplane': case 'daxis': case 'dpoint': case 'dcsys':
        h += moreBlock(o, f, r, R, sketchOpts);
        break;
      case 'splitline': case 'wrap': case 'indent': case 'flex': case 'deform': h += shapeBlock(o, f, r, R, sketchOpts); break;
    }
    h += tolNote(o, f, r);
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
  const getRef = (f, key) => { const m = /^(points|planes)-(\d)$/.exec(key), d = /^(start|end)\.(\w+)$/.exec(key); return m ? (f[m[1]] || [])[+m[2]] : d ? (f[d[1]] || {})[d[2]] : f[key]; };
  function setRef(f, key, v) { const m = /^(points|planes)-(\d)$/.exec(key), d = /^(start|end)\.(\w+)$/.exec(key); if (m) { f[m[1]] = (f[m[1]] || ['', '', '']).slice(); f[m[1]][+m[2]] = v; } else if (d) f[d[1]] = Object.assign({ kind: 'none', face: '', w: 1 }, f[d[1]], { [d[2]]: v }); else f[key] = v; }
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
    const pathOpts = [['', '(pick a path)'], ...before.filter(x => CURVES.includes(x.type)).map(x => [x.id, x.name])];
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
        if (f.kind === 'simple') h += lab('Diameter (mm)', withTol('d', num('d', f.d), 'the hole'), '0 = from the standard');
        else if (f.kind === 'cbore' || f.kind === 'csink') h += lab('Hole tolerance', withTol('d', `<output>Ø${fmt(R.d || 0)}</output>`, 'the hole'));
        if (f.kind === 'cbore') h += lab('C\u2019bore Ø (mm)', num('cbore', f.cbore), '0 = from the standard') + lab('C\u2019bore depth (mm)', num('cbDepth', f.cbDepth), '0 = from the standard');
        if (f.kind === 'csink') h += lab('C\u2019sink Ø (mm)', num('csink', f.csink), '0 = from the standard');
        h += chk('reversed', f.reversed, 'Drill the other way');
        if (R.spec) h += `<p class="pd-note">${esc(R.spec.standard)}: ${['hole', 'drill', 'cbore', 'depth', 'csink', 'threadDepth'].filter(k => R.spec[k] != null).map(k => `${k} ${fmt(R.spec[k])}`).join(' · ')}</p>`;
        const sk = r.sketches[f.sketch]; if (sk) h += `<p class="pd-note">${sk.points.length} hole${sk.points.length === 1 ? '' : 's'} (circle centres in ${esc((feat(o, f.sketch) || {}).name || '')})</p>`;
        if (typeof window !== 'undefined' && window.PlanformPartsUI && R.ok && f.kind !== 'pipe') h += `<button class="btn" data-sp-hole="${esc(f.id)}" title="Put the matching standard screw in every hole">Add fastener…</button>`;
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
      case 'boundary': h += `<p class="sub">Curves, in order</p>` + checks('sections', f.sections, before.filter(x => CURVES.includes(x.type)).map(x => [x.id, x.name]), 'Add two sketches with a curve each.') + condBlock(o, f, R, pre, 'start') + condBlock(o, f, R, pre, 'end'); break;
      case 'fill': h += fillBlock(o, f, R, pre, sketchOpts.concat(before.filter(x => x.type === 'sketch3d').map(x => [x.id, x.name]))); break;
      case 'freeform': h += freeformBlock(o, f, R, pre); break;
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
      case 'movebody': case 'scalebody': {
        const mv = f.type === 'movebody';
        h += `<p class="sub">Bodies</p>` + checks('bodies', f.bodies || [], solidOpts, 'There is no body yet.');
        if (mv) {
          const axes = [['X', 'X'], ['Y', 'Y'], ['Z', 'Z'], ...datumsBefore(o, f, ['axis', 'csys']).map(x => [x.id, x.name])];
          h += `<p class="sub">Move by (mm)</p><div class="trio">${(f.move || [0, 0, 0]).map((v, i) => num('move-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`
            + lab('Turn about', sel('axis', f.axis || 'Z', axes)) + lab('Angle (°)', num('angle', f.angle));
          if (!o.params.features.some(x => x.id === f.axis)) h += `<p class="sub">Axis through</p><div class="trio">${(f.origin || [0, 0, 0]).map((v, i) => num('origin-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
          h += '<p class="pd-note">It turns first, then moves.</p>';
        } else {
          h += chk('uniform', f.uniform !== false, 'The same in x, y and z');
          if (f.uniform !== false) h += lab('Scale', num('factor', f.factor), '2 = twice as big');
          else h += `<p class="sub">Scale in x, y, z</p><div class="trio">${(f.factors || [1, 1, 1]).map((v, i) => num('factors-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
          h += lab('About', sel('about', f.about || 'origin', [['origin', 'A point'], ['center', 'The middle of the bodies']]));
          if ((f.about || 'origin') === 'origin') h += `<div class="trio">${(f.origin || [0, 0, 0]).map((v, i) => num('origin-' + i, v, `aria-label="${'XYZ'[i]}"`)).join('')}</div>`;
        }
        h += chk('copy', f.copy, mv ? 'Copy (keep the original)' : 'Scale a copy (keep the original)');
        break;
      }
      case 'dome':
        h += `<p class="sub">Flat face</p>` + faceList(o, f, 'face', true) + lab('Height (mm)', num('height', f.height), 'Less than 0 presses it in');
        if (R.radius) h += `<p class="pd-note">A sphere of radius ${fmt(R.radius)} mm, kept to the face's outline</p>`;
        break;
      case 'eqcurve': {
        const txt = (key, v, tip) => lab(key, `<input data-pf="${key}" data-ptxt="1" value="${esc(v == null ? '' : v)}" spellcheck="false">`, tip);
        h += txt('x', f.x, 'mm, a formula in t') + txt('y', f.y, 'mm, a formula in t') + txt('z', f.z, 'mm, a formula in t')
          + txt('t0', f.t0, 't starts at (a number or formula, e.g. 0)') + txt('t1', f.t1, 't ends at (e.g. 2*pi)') + lab('Points', num('n', f.n, 'data-pint="1" inputmode="numeric"'), 'How many pieces the curve is made of');
        h += '<p class="pd-note">t, pi, e, + − * / ^ and sin cos tan asin acos atan atan2 sqrt abs exp ln log min max. Angles are in radians.</p>';
        if (R.length) h += `<div class="prop"><span>Length</span><output>${fmt(R.length)} mm</output></div>`;
        break;
      }
      case 'projcurve':
        h += lab('Sketch', sel('sketch', f.sketch, sketchOpts), 'Projected along its normal onto the face') + `<p class="sub">Onto the face</p>` + faceList(o, f, 'face', true);
        if (R.length) h += `<div class="prop"><span>Length</span><output>${fmt(R.length)} mm</output></div>`;
        break;
      case 'compcurve':
        h += `<p class="sub">Curves to join, end to end</p>` + checks('curves', f.curves || [], before.filter(x => CURVES.includes(x.type)).map(x => [x.id, x.name]), 'Make two curves first: sketches, helices or other curves.');
        if (R.length) h += `<div class="prop"><span>Length</span><output>${fmt(R.length)} mm</output></div>`;
        break;
      case 'import':
        h += `<label class="prop"><span>STEP file</span><input type="file" accept=".step,.stp" data-pfile="1"></label>`;
        if (f.file) h += `<p class="pd-note">${esc(f.file)}${f.mesh ? ` · ${f.mesh.F ? new Set(f.mesh.F).size : 0} faces` : ' · not read yet'}</p>`;
        h += '<p class="pd-note">Needs the Planform kernel (desktop app or local server) to read the file. Its faces can then be moved, offset or deleted.</p>';
        break;
    }
    if (R.handles && R.handles.length) h += `<p class="pd-note">Drag the ${R.handles.map(x => hkLabel(x.key).toLowerCase()).join(', ')} handle in the view to change it.</p>`;
    return h;
  }

  /* ---------- track O fillets (planform-fillet.js): editors ---------- */
  function filletEditor(o, f, R) {
    let h = '';
    if (f.type === 'vfillet') {
      const picking = st.pick && st.pick.kind === 'edges' && st.pick.fid === f.id && !st.pick.key;
      h += lab('Start radius (mm)', num('r0', f.r0)) + lab('End radius (mm)', num('r1', f.r1))
        + lab('Radii along it', `<input data-pref="stations" placeholder="0.5:4, 0.8:5" value="${esc(f.stations || '')}">`, 'Radii at points along the chain of edges: t:r, t the fraction of its length (0 the start, 1 the end)')
        + chk('smooth', f.smooth, 'Smooth blend between radii')
        + lab('Setback (mm)', num('setback', f.setback), 'Where three of its edges meet at a corner, the rounds swell over this distance so the corner blends smoothly. 0: off');
      h += `<div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickedges">${picking ? 'Done picking' : 'Pick edges'}</button><output>${f.edges.length} edge${f.edges.length === 1 ? '' : 's'}</output></div>`;
      if (f.edges.length) h += `<ul class="pd-list">${f.edges.map((k, i) => `<li><span title="${esc(k)}">${esc(BODY.label(o.params, k))}</span><button data-pedel="${i}" title="Drop this edge" aria-label="Drop this edge">×</button></li>`).join('')}</ul>`;
      h += '<p class="pd-note">Edges joined end to end share one law along the chain; picked in order from its start.</p>';
      if (R.radii && R.radii.length) h += `<p class="pd-note">${R.radii.map(x => `R${fmt(x.r0)} → R${fmt(x.r1)}`).join(' · ')}</p>`;
    } else if (f.type === 'facefillet') {
      h += `<p class="sub">First faces</p>` + faceList(o, f, 'faces') + `<p class="sub">Second faces</p>` + faceList(o, f, 'faces2');
      h += lab('Size by', sel('mode', f.mode || 'ball', [['ball', 'Radius'], ['chord', 'Chord width'], ['hold', 'Hold line']]));
      if ((f.mode || 'ball') === 'ball') h += lab('Radius (mm)', num('r', f.r));
      if (f.mode === 'chord') h += lab('Chord width (mm)', num('w', f.w), 'The distance between the round\'s two tangent lines');
      if (f.mode === 'hold') {
        const picking = st.pick && st.pick.fid === f.id && st.pick.key === 'hold';
        h += lab('Hold line', `<output>${f.hold ? esc(BODY.label(o.params, f.hold)) : '(pick an edge on the first faces)'}</output>`)
          + `<div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickref" data-pkey="hold" data-pkind="edges">${picking ? 'Picking… (Esc)' : 'Pick the hold line'}</button></div>`;
      }
      if (R.radius) h += `<p class="pd-note">R${fmt(R.radius)}</p>`;
      h += '<p class="pd-note">The ball rolls between the two sets, which need not share an edge. Flat and cylindrical faces.</p>';
    } else {
      h += `<p class="sub">Side face</p>` + faceList(o, f, 'side1', true) + `<p class="sub">Centre face</p>` + faceList(o, f, 'center', true) + `<p class="sub">Other side face</p>` + faceList(o, f, 'side2', true);
      if (R.radius) h += `<p class="pd-note">R${fmt(R.radius)}, from the faces</p>`;
    }
    return h;
  }

  /* ---------- editors of the shape tools (planform-shape.js): split line, wrap, indent, flex, deform ---------- */
  const SIDES = ['X', 'Y', 'Z', '-X', '-Y', '-Z'].map(d => [d, d]);
  function shapeBlock(o, f, r, R, sketchOpts) {
    const pre = preRun(o, f.id), solidOpts = (pre.solids || []).map(x => [x.id, x.name]), K = BODY.FEATURES[f.type];
    const before = o.params.features.slice(0, o.params.features.indexOf(f)), curveOpts = [['', '(pick a sketch)'], ...before.filter(x => x.type === 'sketch' || x.type === 'helix').map(x => [x.id, x.name])];
    const every = lab('Body', sel('main', f.main, [['', '(every body)'], ...solidOpts]));
    let h = '';
    switch (f.type) {
      case 'splitline':
        h += lab('Split by', sel('mode', f.mode, [['plane', 'A plane'], ['sketch', 'A sketch projected onto the faces'], ['silhouette', 'The silhouette along a pull direction']]));
        if (f.mode === 'sketch') h += lab('Sketch', sel('sketch', f.sketch, sketchOpts), 'Its closed outlines are projected along its normal');
        else if (f.mode === 'silhouette') h += lab('Pull direction', sel('dir', f.dir, SIDES));
        else h += lab('Plane', sel('plane', f.plane, planes)) + lab('Offset (mm)', num('offset', f.offset));
        h += `<p class="sub">Faces to split</p>` + faceList(o, f, 'faces') + (f.faces && f.faces.length ? '' : '<p class="pd-note">None picked: every face it crosses.</p>');
        if (R.split) h += `<p class="pd-note">${R.split} face${R.split === 1 ? '' : 's'} split. The new faces can be picked by a draft, fillet or appearance.</p>`;
        break;
      case 'wrap':
        h += lab('Sketch', sel('sketch', f.sketch, sketchOpts), 'On a plane parallel to the axis of the face (or to a flat face)') + `<p class="sub">Face</p>` + faceList(o, f, 'face', true)
          + lab('Type', sel('mode', f.mode, [['emboss', 'Emboss (raised)'], ['deboss', 'Deboss (cut in)'], ['scribe', 'Scribe (split the face)']]));
        if (f.mode !== 'scribe') h += lab(f.mode === 'deboss' ? 'Depth (mm)' : 'Height (mm)', num('h', f.h));
        h += chk('flip', f.flip, 'Other side of the face');
        if (R.surface) h += `<p class="pd-note">Unrolled onto a ${R.surface === 'cyl' ? 'cylinder' : R.surface === 'cone' ? 'cone' : 'flat face'}${R.span ? `, ${fmt(R.span * 180 / Math.PI)}° round` : ''}. Exact in EXACT: the outline is drawn in the face's own parameters.</p>`;
        break;
      case 'indent':
        h += lab('Target body', sel('main', f.main, [['', '(the first body)'], ...solidOpts])) + `<p class="sub">Tool body</p>` + checks('tools', f.tools, solidOpts.filter(([id]) => id !== f.main), 'Make a tool body first (tick New body on a pad).')
          + lab('Thickness (mm)', num('t', f.t), 'The wall the target grows round the tool') + lab('Clearance (mm)', num('c', f.c), 'The gap left between the tool and the target');
        break;
      case 'flex':
        h += lab('Type', sel('mode', f.mode, [['bend', 'Bend'], ['twist', 'Twist'], ['taper', 'Taper'], ['stretch', 'Stretch']])) + every
          + `<p class="sub">Triad</p>` + lab('Flex axis (Z)', sel('axis', f.axis, SIDES.slice(0, 3))) + lab('Bend towards (X)', sel('dir', f.dir, SIDES))
          + `<div class="trio">${(f.origin || [0, 0, 0]).map((v, k) => num('origin-' + k, v, `aria-label="Origin ${'XYZ'[k]}"`)).join('')}</div>`
          + lab('Trim plane 1 (mm)', num('t0', f.t0), 'Along the flex axis from the origin: nothing below it moves') + lab('Trim plane 2 (mm)', num('t1', f.t1), 'Past it the rest follows rigidly');
        if (f.mode === 'bend' || f.mode === 'twist') h += lab('Angle (°)', num('angle', f.angle));
        if (f.mode === 'taper') h += lab('Ratio at plane 2', num('ratio', f.ratio));
        if (f.mode === 'stretch') h += lab('Stretch (mm)', num('d', f.d));
        if (f.mode === 'bend' && f.angle && f.t1 > f.t0) h += `<p class="pd-note">Bend radius ${fmt((f.t1 - f.t0) / (f.angle * Math.PI / 180))} mm at the axis.</p>`;
        break;
      case 'deform':
        h += lab('Type', sel('mode', f.mode, [['point', 'Point (pull a point)'], ['curve', 'Curve to curve']])) + every;
        if (f.mode === 'curve') h += lab('Initial curve', sel('a', f.a, curveOpts)) + lab('Target curve', sel('b', f.b, curveOpts));
        else h += refField(o, f, 'point', 'point', 'Point') + lab('Direction', sel('dir', f.dir, [['normal', 'Normal to the face'], ...SIDES])) + lab('Distance (mm)', num('d', f.d));
        h += lab('Radius (mm)', num('r', f.r), 'How far round the change fades out');
        if (R.moved) h += `<p class="pd-note">The point moves ${fmt(Math.hypot(...R.moved.to.map((v, k) => v - R.moved.from[k])))} mm.</p>`;
        break;
    }
    const faceted = K.faceted === true || (K.faceted === 'clearance' && +f.c > 0);
    if (faceted) h += `<p class="pd-note"><b>Faceted result.</b> OpenCASCADE has no exact ${f.type === 'indent' ? 'offset with clearance' : f.type}: in EXACT the body is sewn from ${R.faceted ? fmt(R.faceted) + ' ' : ''}flat triangles into a closed solid, so booleans, STEP and drawings still work, but its faces are not smooth surfaces.</p>`;
    return h;
  }
  function shapeDefaults(f, type, sks, pre, r) {
    if (type === 'wrap' || type === 'splitline') f.sketch = (sks[sks.length - 1] || {}).id || '';
    if (type === 'splitline' && f.sketch) f.mode = 'sketch';
    if (type === 'indent') { const so = pre.solids || []; f.main = (so[0] || {}).id || ''; f.tools = so.slice(1, 2).map(x => x.id); }
    if (type === 'flex' && r.polys.length) { // the trim planes at the ends of the body along Z
      const b = r.soup.reduce((a, v, i) => { const k = i % 3; a[k] = Math.min(a[k], v); a[k + 3] = Math.max(a[k + 3], v); return a; }, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      f.origin = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, b[2]].map(v => Math.round(v * 1000) / 1000); f.t0 = 0; f.t1 = Math.round((b[5] - b[2]) * 1000) / 1000;
    }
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
    if (type === 'sweep') { const paths = before.filter(x => CURVES.includes(x.type)); f.path = paths.length ? paths[paths.length - 1].id : ''; f.sketch = (sks.filter(x => x.id !== f.path).pop() || {}).id || ''; }
    if (type === 'loft' || type === 'boundary') f.sections = sks.slice(-2).map(x => x.id);
    if (type === 'ruled') { f.a = (sks[sks.length - 2] || {}).id || ''; f.b = (sks[sks.length - 1] || {}).id || ''; }
    const pre = r.results[(before[before.length - 1] || {}).id] || {};
    if (['offsetsurf', 'trim', 'untrim', 'thicken'].includes(type)) f.sheet = ((pre.sheets || []).slice(-1)[0] || {}).id || '';
    if (type === 'knit') f.sheets = (pre.sheets || []).map(x => x.id);
    if (type === 'combine') { const so = pre.solids || []; f.main = (so[0] || {}).id || ''; f.tools = so.slice(1).map(x => x.id); }
    shapeDefaults(f, type, sks, pre, r);
    if (PATTERNS.includes(type)) { const s = selF && SOLIDS.includes(selF.type) ? selF : before.filter(x => SOLIDS.includes(x.type)).pop(); f.features = s ? [s.id] : []; }
    if (type === 'curvepattern') { const c = before.filter(x => CURVES.includes(x.type) && x !== lastSketch).pop() || before.filter(x => CURVES.includes(x.type)).pop(); f.path = c ? c.id : ''; }
    if (type === 'sketchpattern') f.sketch = lastSketch ? lastSketch.id : '';
    if (type === 'projcurve') f.sketch = lastSketch ? lastSketch.id : '';
    if (type === 'movebody' || type === 'scalebody') { const so = pre.solids || []; f.bodies = so.length ? [so[so.length - 1].id] : []; }
    if (type === 'polar' && r.polys.length) { // round the middle of the body by default
      const b = r.soup.reduce((a, v, i) => { const k = i % 3; a[k] = Math.min(a[k], v); a[k + 3] = Math.max(a[k + 3], v); return a; }, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      f.origin = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, 0].map(v => Math.round(v * 1000) / 1000);
    }
    if (type === 'dplane' && r.edges.length) { f.mode = 'offset'; f.ref = 'XY'; }
    change(o, () => { F.splice(at, 0, f); if (rb) o.params.rollback = f.id; st.bid = o.id; st.fid = f.id; });
    if (type === 'sketch') { if (run(o).results[f.id] && preRun(o, f.id).polys.length) startPick(o, f, 'face'); else openSketch(o, f); }
    if (type === 'fillet' || type === 'chamfer') startPick(o, f, 'edges');
    if (type === 'vfillet') startPick(o, f, 'edges'); else if (type === 'facefillet') startPick(o, f, 'faces', 'faces'); // track O
    if (FACE_LISTS[type]) startPick(o, f, 'faces', 'faces');
    if (type === 'thread' || type === 'dome' || type === 'fillpattern' || type === 'projcurve') startPick(o, f, 'faces', 'face', true);
    if (type === 'wrap' && !f.face) startPick(o, f, 'faces', 'face', true);
    if (type === 'sketch3d' && S3UI) S3UI.start(o, f); // Track Q
  }
  /* ---------- advanced surfacing editors (planform-nurbs.js) ---------- */
  const contText = c => !c ? '' : `${c.level === 'none' ? 'Not touching' : c.level} · gap ${fmt(c.gap)} mm · angle ${(+c.angle).toFixed(3)}°${c.curvature != null ? ` · curvature Δ ${(+c.curvature).toPrecision(2)} 1/mm` : ''}`;
  const faceName = (o, pre, v) => { const sh = (pre.sheets || []).find(x => x.id === v); return sh ? sh.name : BODY.label(o.params, v); };
  // a boundary surface's first or last curve: None, Normal, Tangent or Curvature to a face, with a weight
  function condBlock(o, f, R, pre, end) {
    const c = Object.assign({ kind: 'none', face: '', w: 1 }, f[end]), which = end === 'start' ? 'First' : 'Last', key = end + '.face';
    let h = `<p class="sub">${which} curve</p>` + lab('Condition', `<select data-pcond="${end}" data-pcf="kind">${COND_KINDS.map(([v, l]) => `<option value="${v}"${c.kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`, 'Tangent: the surface leaves the curve in the face\'s tangent plane. Curvature: its curvature across the edge matches the face too');
    if (c.kind === 'tangent' || c.kind === 'curvature') {
      const opts = [['', '(pick a face)'], ...(pre.sheets || []).map(x => [x.id, x.name + ' (surface)'])]; if (c.face && !opts.some(x => x[0] === c.face)) opts.push([c.face, faceName(o, pre, c.face)]);
      const picking = st.pick && st.pick.fid === f.id && st.pick.key === key;
      h += lab('Face', `<select data-pcond="${end}" data-pcf="face">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === c.face ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`)
        + `<div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickfaces" data-pkey="${key}" data-psingle="1">${picking ? 'Picking… (Esc)' : 'Pick a face'}</button></div>`;
    }
    if (c.kind !== 'none') h += lab('Weight', `<input data-pcond="${end}" data-pcf="w" inputmode="decimal" value="${fmt(c.w == null ? 1 : +c.w)}">`, 'How far the condition reaches into the surface: 1 is the natural length, more makes it fuller');
    const rc = R.cont && R.cont[end];
    if (rc) h += `<p class="pd-note${rc.level === 'none' ? ' err' : ''}">Measured: ${esc(contText(rc))}</p>`;
    return h;
  }
  const fillEdgeLabel = (o, pre, k) => { const m = /^(.+):open:(\d+)$/.exec(k); if (m) { const sh = (pre.sheets || []).find(x => x.id === m[1]); return `${sh ? sh.name : m[1]} open edge ${+m[2] + 1}`; } const g = o.params.features.find(x => x.id === k); return g ? g.name : BODY.label(o.params, k); };
  function fillBlock(o, f, R, pre, sketchOpts) {
    const E = f.edges || [], picking = st.pick && st.pick.kind === 'edges' && st.pick.fid === f.id;
    let h = '';
    if (!E.length) h += lab('Boundary sketch', sel('sketch', f.sketch, sketchOpts), 'A sketch with a closed outline. Or pick edges of solids and surfaces below');
    h += `<p class="sub">Boundary edges</p><div class="eacts"><button class="btn${picking ? ' primary' : ''}" data-pa="pickfill">${picking ? 'Done picking' : 'Pick edges'}</button><output>${E.length} edge${E.length === 1 ? '' : 's'}</output></div>`;
    if (E.length) h += `<ul class="pd-list">${E.map((k, i) => `<li><span title="${esc(k)}">${esc(fillEdgeLabel(o, pre, k))}</span><select data-pfc="${esc(k)}" aria-label="Condition at this edge" style="width:auto">${FILL_KINDS.map(([v, l]) => `<option value="${v}"${((f.conds || {})[k] || 'contact') === v ? ' selected' : ''}>${l}</option>`).join('')}</select><button data-pedel="${i}" title="Drop this edge" aria-label="Drop this edge">×</button></li>`).join('')}</ul>`;
    else h += '<p class="pd-note">Pick edges that go all the way round a gap: edges of solids, open edges of surfaces, or both.</p>';
    if (E.length) {
      h += lab('Through points', `<input data-ppts="1" value="${esc((f.points || []).map(p => p.map(x => fmt(x)).join(', ')).join('; '))}" placeholder="x, y, z; x, y, z">`, 'Constraint points the fill passes through: x, y, z in mm, separated by semicolons');
      h += chk('solid', f.solid, 'Make a solid with the surfaces round it');
      if (R.fill) h += `<p class="pd-note">${['', 'Contact', 'Tangent', 'Curvature'][R.fill.order] || ''} plate, ${R.fill.rings} rings${R.fill.fit ? `; exact surface fitted to within ${fmt(R.fill.fit.max)} mm, its edge within ${fmt(R.fill.fit.edge)} mm` : ''}</p>`;
    }
    return h;
  }
  function freeformBlock(o, f, R, pre) {
    const nurbsSheets = (pre.sheets || []).filter(x => x.nurbs).map(x => [x.id, x.name]);
    let h = lab('Start from', sel('sheet', f.sheet || '', [['', 'A plane or flat face'], ...nurbsSheets]), 'Reshaping a surface replaces it');
    if (!f.sheet) h += refField(o, f, 'base', 'plane', 'Plane or face') + lab('Offset (mm)', num('offset', f.offset)) + lab('Width (mm)', num('w', f.w)) + lab('Height (mm)', num('h', f.h));
    h += `<p class="sub">Control net</p>` + lab('Points across', num('nu', f.nu, 'inputmode="numeric"')) + lab('Points along', num('nv', f.nv, 'inputmode="numeric"')) + lab('Degree', num('deg', f.deg, 'inputmode="numeric"'), '1 to 5: 3 is smooth (G2)')
      + lab('Symmetry', sel('sym', f.sym || 'none', [['none', 'None'], ['u', 'Mirror across'], ['v', 'Mirror along'], ['uv', 'Both']]))
      + lab('Smoothing', num('smooth', f.smooth), '0 to 1: moves spread to the neighbouring points');
    const net = R.net || [], pts = []; net.forEach((row, i) => row.forEach((_, j) => pts.push(`${i},${j}`)));
    h += lab('Active point', sel('active', f.active || '', [['', '(click one in the view)'], ...pts.map(k => [k, `Point ${k}${(f.moves || {})[k] ? ' (moved)' : ''}`])]));
    if (f.active && pts.includes(f.active)) {
      const mv = (f.moves || {})[f.active] || [0, 0, 0];
      h += `<div class="trio">${[0, 1, 2].map(a => `<input data-pmv="${a}" inputmode="decimal" aria-label="Move ${'XYZ'[a]} (mm)" value="${fmt(+mv[a] || 0)}">`).join('')}</div>`;
      h += `<div class="eacts"><button class="btn" data-pa="mvreset">Reset this point</button><button class="btn" data-pa="mvresetall">Reset all</button></div>`;
    }
    h += '<p class="pd-note">Click a control point in the view, then drag its X, Y and Z arrows or type its move.</p>';
    return h;
  }
  function onChange(e) {
    const o = cur(), t = e.target; if (!o) return false;
    if (t.dataset.pb) { const v = parseInt(t.value, 10); if (v >= 16 && v <= 256) change(o, () => { o.params.seg = v; }); else { H.toast('Segments per turn: 16 to 256.', true); H.refresh(false); } return true; }
    if (t.dataset.pan) { st.ana[t.dataset.pan] = t.type === 'checkbox' ? t.checked : t.value; H.refresh(false); updOverlay(); return true; }
    const f = feat(o, st.fid); if (!f) return false;
    if (t.dataset.pcond) {
      const end = t.dataset.pcond, k = t.dataset.pcf; let v = t.value;
      if (k === 'w') { v = H.readNum(t.value); if (!(v > 0)) { H.toast('The weight is a number above 0.', true); H.refresh(false); return true; } }
      change(o, () => setRef(f, end + '.' + k, v)); return true;
    }
    if (t.dataset.pfc) { const k = t.dataset.pfc; change(o, () => { f.conds = Object.assign({}, f.conds, { [k]: t.value }); if (t.value === 'contact') delete f.conds[k]; }); return true; }
    if (t.dataset.ppts) {
      const raw = t.value.trim(), P = raw ? raw.split(';').map(x => x.split(',').map(y => H.readNum(y))) : [];
      if (P.some(q => q.length !== 3 || q.some(y => y == null))) { H.toast('Type points as x, y, z; x, y, z.', true); H.refresh(false); return true; }
      change(o, () => { f.points = P; }); return true;
    }
    if (t.dataset.pmv) { const v = H.readNum(t.value); if (v == null) { H.refresh(false); return true; } change(o, () => hdSet(f, `mv:${f.active}:${t.dataset.pmv}`, v)); return true; }
    if (S3UI && f.type === 'sketch3d' && S3UI.onChange(o, e)) return true; // Track Q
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
    if (t.dataset.ptol) {
      const key = t.dataset.ptol, v = t.value.trim(), set = g => { g.tol = Object.assign({}, g.tol); if (v) g.tol[key] = v; else delete g.tol[key]; if (!Object.keys(g.tol).length) delete g.tol; };
      if (v) {
        let bad = null; try { FT.parse(v); const F = clone(driven(o).body.features), g = F.find(x => x.id === f.id); set(g); bad = (FT.partTols(run(o), F).bad.find(b => b.fid === f.id && b.key === key) || {}).error; } catch (err) { bad = err.message; }
        if (bad) { H.toast(bad, true); H.refresh(false); return true; }
      }
      change(o, () => set(f)); return true;
    }
    if (t.dataset.pdim) {
      const v = H.readNum(t.value); if (v == null || !(v > 0) && t.value.trim() !== '0') { H.toast(`Can't use “${t.value.trim()}” as a dimension.`, true); H.refresh(false); return true; }
      change(o, () => { const c = f.sk.cons.find(k => k.cid === +t.dataset.pdim); if (c) c.v = v; const s = BODY.solveSketch(f.sk); if (s.status.ok) f.sk.ents = s.ents; });
      return true;
    }
    if (t.dataset.pskip) {
      const v = t.value.split(/[\s,;]+/).filter(Boolean).map(x => parseInt(x, 10));
      if (v.some(x => !(x >= 2))) { H.toast('Leave out: occurrence numbers from 2 up (the seed is 1), e.g. 3, 5.', true); H.refresh(false); return true; }
      change(o, () => { f.skip = [...new Set(v)].sort((a, b) => a - b); }); return true;
    }
    if (t.dataset.prows) {
      const rows = t.value.split(/\n/).map(x => x.trim()).filter(Boolean).map(x => x.split(/[\s,;]+/).map(v => H.readNum(v)));
      if (rows.some(q => q.length !== 3 || q.some(v => v == null))) { H.toast('Each line needs three numbers: x, y, z.', true); H.refresh(false); return true; }
      change(o, () => { f.rows = rows; }); return true;
    }
    if (t.dataset.pf === 'extent') { change(o, () => { f.extent = t.value; f.through = false; f.midplane = false; }); return true; }
    if (t.dataset.pf === 'patof') {
      change(o, () => {
        if (t.value === 'bodies') { const so = (preRun(o, f.id).solids || []); f.bodies = so.length ? [so[so.length - 1].id] : []; }
        else f.bodies = [];
      });
      if (t.value === 'bodies' && !(f.bodies || []).length) H.toast('There is no body before it to repeat.', true);
      return true;
    }
    if (t.dataset.ptxt) { change(o, () => { f[t.dataset.pf] = t.value.trim(); }); return true; }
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
    if (['sketch', 'axis', 'dir', 'dir2', 'plane', 'path', 'guide', 'a', 'b', 'sheet', 'main', 'kind', 'size', 'fit', 'standard', 'pipe', 'pipeKind', 'mode', 'keep', 'neutral', 'ref', 'edge', 'point', 'origin', 'x', 'z', 'thinSide', 'align', 'layout', 'about', 'main', 'sym', 'active'].includes(k)) { change(o, () => { f[k] = t.value; if (k === 'main' && f.tools) f.tools = f.tools.filter(x => x !== t.value); }); return true; }
    const v = H.readNum(t.value); if (v == null) { H.toast(`Can't use “${t.value.trim()}”.`, true); H.refresh(false); return true; }
    const arr = /^(origin|xyz|move|factors)-(\d)$/.exec(k);
    if (arr) { change(o, () => { f[arr[1]] = (Array.isArray(f[arr[1]]) ? f[arr[1]] : arr[1] === 'factors' ? [1, 1, 1] : [0, 0, 0]).slice(); f[arr[1]][+arr[2]] = v; }); return true; }
    change(o, () => { f[k] = k === 'count' || t.dataset.pint ? Math.round(v) : v; });
    return true;
  }
  function onClick(e) {
    const o = cur(); if (!o) return false;
    const add = e.target.closest('[data-padd]'); if (add) { addFeature(o, add.dataset.padd); return true; }
    if (S3UI && S3UI.onClick(o, e)) return true; // Track Q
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
    else if (a === 'pickfill') st.pick && st.pick.kind === 'edges' ? endPick(true) : startPick(o, f, 'edges', 'edges', false);
    else if (a === 'mvreset') change(o, () => { const mv = Object.assign({}, f.moves); delete mv[f.active]; f.moves = mv; });
    else if (a === 'mvresetall') change(o, () => { f.moves = {}; });
    else if (a === 'pickfaces') st.pick && st.pick.kind === 'faces' && st.pick.key === b.dataset.pkey ? endPick(true) : startPick(o, f, 'faces', b.dataset.pkey, !!b.dataset.psingle);
    return true;
  }

  /* ---------- picking faces and edges in the viewport ---------- */
  function startPick(o, f, kind, key, single, point) {
    endPick();
    const pre = preRun(o, f.id);
    if (kind === 'faces' && !pre.soup.length) { H.toast('There are no faces before this feature to pick.', true); return; }
    if (kind === 'face' && !pre.polys.length) { H.toast('There is no solid before this sketch yet: put it on a plane.', true); return; }
    const edges = kind === 'edges' && f.type === 'fill' ? pre.edges.concat(...(pre.sheets || []).map(sh => BODY.sheetBoundaries(sh))) : pre.edges;
    if (kind === 'edges' && !edges.length) { H.toast('There are no edges before this feature to pick.', true); return; }
    st.pick = { kind, bid: o.id, fid: f.id, pre, key, single, point, edges };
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
    if (H.selAllows && !H.selAllows('face')) return null; // the selection filter
    const P = st.pick, r = rootOf(P.bid); if (!r) return null;
    H.setRay(e); P.mesh.matrixWorld.copy(r.userData.mesh.matrixWorld);
    const hit = H.ray.intersectObject(P.mesh, false)[0]; return hit ? P.pre.faces[P.pre.faceOf[hit.faceIndex]] : null;
  }
  function edgeAt(e) {
    if (H.selAllows && !H.selAllows('edge')) return null; // the selection filter
    const P = st.pick, r = rootOf(P.bid); if (!r) return null;
    const rc = H.canvas.getBoundingClientRect(), mx = e.clientX - rc.left, my = e.clientY - rc.top, v = new THREE.Vector3();
    const scr = p => { v.set(p[0], p[1], p[2]).applyMatrix4(r.matrixWorld).project(H.cam); return [(v.x + 1) / 2 * rc.width, (1 - v.y) / 2 * rc.height, v.z]; };
    let best = null, bd = 9;
    for (const ed of P.edges || P.pre.edges) {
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
    if (S3UI && S3UI.pointerMove(e)) return true; // Track Q
    if (!st.pick) return false;
    const h = st.pick.kind === 'edges' ? edgeAt(e) : faceAt(e);
    if (h !== st.hover) { st.hover = h; H.coords(h ? BODY.label(H.byId(st.pick.bid).params, h) : ''); updOverlay(); }
    return true;
  }
  function click(e) {
    if (S3UI && S3UI.click(e)) return true; // Track Q
    if (!st.pick) return false;
    const o = H.byId(st.pick.bid), f = o && feat(o, st.pick.fid); if (!f) { endPick(true); return true; }
    if (st.pick.kind === 'faces') {
      let name = faceAt(e); if (!name) return true;
      const P = st.pick, shp = (P.pre.sheets || []).find(x => x.polys.some(q => q.tag === name)); if (shp && /^(start|end)\./.test(P.key)) name = shp.id;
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
  function netAt(e) { // the freeform control point under the mouse: 'i,j'
    const o = cur(), f = o && feat(o, st.fid), r = o && rootOf(o.id), R = f && f.type === 'freeform' && run(o).results[f.id]; if (!R || !R.net || !r) return null;
    const rc = H.canvas.getBoundingClientRect(), mx = e.clientX - rc.left, my = e.clientY - rc.top, v = new THREE.Vector3();
    let best = null, bd = 10;
    R.net.forEach((row, i) => row.forEach((p, j) => { v.set(...p).applyMatrix4(r.matrixWorld).project(H.cam); const d = Math.hypot((v.x + 1) / 2 * rc.width - mx, (1 - v.y) / 2 * rc.height - my); if (v.z < 1 && d < bd) { bd = d; best = `${i},${j}`; } }));
    return best;
  }
  function onDown(e) {
    if (e.button !== 0 || st.pick) return;
    const hd = handleAt(e);
    if (!hd) { const k = netAt(e); if (k) { e.stopImmediatePropagation(); e.preventDefault(); const o = cur(), f = feat(o, st.fid); if (f.active !== k) change(o, () => { f.active = k; }); } return; }
    const o = cur(), f = o && feat(o, st.fid); if (!f) return;
    if (f.ex && f.ex[hd.key]) { H.toast(`${f.name}: its ${hkLabel(hd.key).toLowerCase()} is driven by ${f.ex[hd.key]}. Change the table, or type a number to unbind it.`, true); e.stopImmediatePropagation(); return; }
    const s0 = along(e, hd); if (s0 == null) return;
    e.stopImmediatePropagation(); e.preventDefault();
    H.pushUndo(); st.drag = { h: hd, s0, v0: hdGet(f, hd.key), o, f, raf: 0 };
    window.addEventListener('pointermove', onDrag, true); window.addEventListener('pointerup', onUp, true);
  }
  function onDrag(e) {
    const D = st.drag; if (!D) return; e.stopImmediatePropagation();
    const s = along(e, D.h); if (s == null) return;
    let v = D.v0 + (s - D.s0) * D.h.k; v = Math.max(D.h.min, v); v = Math.round(v * (e.shiftKey ? 1 : 10)) / (e.shiftKey ? 1 : 10);
    if (v === hdGet(D.f, D.h.key)) return;
    hdSet(D.f, D.h.key, v); H.coords(`${D.f.name}: ${hkLabel(D.h.key).toLowerCase()} ${fmt(v)}${D.h.key === 'angle' ? '°' : ' mm'} (Shift: whole numbers)`);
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

  function escape() { if (st.pick) { endPick(true); return true; } if (S3UI && S3UI.escape()) return true; return false; }

  /* ---------- overlay: the open feature's sketch, and what is being picked ---------- */
  function clearOv() { for (const c of [...ov.children]) { ov.remove(c); c.geometry && c.geometry.dispose(); c.material && c.material.dispose(); } H.requestRender(); }
  function updOverlay() {
    clearOv();
    if (S3UI) S3UI.pictures(); // Track Q: sketch pictures on every visible body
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
      for (const e of st.pick.edges || st.pick.pre.edges) line(e.pts, picked.has(e.key) ? T.accent : e.key === st.hover ? T.ink : T.muted, false, picked.has(e.key) ? 2.2 : e.key === st.hover ? 1.6 : 0);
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
    // the open freeform's control net
    const RN = f && f.type === 'freeform' && res.results[f.id];
    if (RN && RN.net) {
      const net = RN.net; net.forEach(row => line(row, T.muted, true)); for (let j = 0; j < net[0].length; j++) line(net.map(row => row[j]), T.muted, true);
      net.forEach((row, i) => row.forEach((p, j) => { const on = f.active === `${i},${j}`, sg = new THREE.SphereGeometry((on ? 4.5 : 3) * px, 10, 8), sm = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: on ? T.accent : T.ink, depthTest: false, transparent: true, opacity: 0.9 })); sm.position.set(...p); sm.renderOrder = 14; sm.updateMatrix(); ov.add(sm); }));
    }
    anaOverlay(o, res, line, T);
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
    if (S3UI) S3UI.overlay(o, f, res, line, px); // Track Q: the 3D sketch's points, picks, snap and plane
    for (const c of ov.children) { c.matrixAutoUpdate = false; c.updateMatrixWorld(true); }
    ov.updateMatrixWorld(true);
    H.requestRender();
  }

  /* ---------- surface analysis display ---------- */
  // per vertex: position, normal and curvature. B-spline surfaces are evaluated exactly; everything else from the mesh
  function anaData(o) {
    const r = run(o), NB = window.PlanformNurbs; if (!NB) return null;
    if (st.anaCache && st.anaCache.r === r) return st.anaCache.d;
    const P = [], N = [], K = [], Hm = [], T = [];
    const nurbsTags = new Set();
    for (const sh of r.sheets || []) if (sh.nurbs) {
      sh.polys.forEach(q => nurbsTags.add(q.tag));
      const n = 40, base = P.length;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { const fr = NB.surfaceFrame(sh.nurbs, i / n, j / n); P.push(fr.p); N.push(fr.n); K.push(fr.K); Hm.push(fr.H); }
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = base + i * (n + 1) + j, b = a + n + 1; T.push([a, b, a + 1], [a + 1, b, b + 1]); }
    }
    // the rest, welded face by face (so sharp edges stay sharp)
    const S = r.soup, map = new Map(), base = P.length, TT = [];
    for (let t = 0; t < S.length / 9; t++) {
      const face = r.faces[r.faceOf[t]]; if (nurbsTags.has(face)) continue;
      const tri = [0, 1, 2].map(k => { const v = [S[t * 9 + k * 3], S[t * 9 + k * 3 + 1], S[t * 9 + k * 3 + 2]], key = face + '|' + v.map(x => Math.round(x * 1e5)).join(','); let id = map.get(key); if (id == null) { id = base + map.size; map.set(key, id); P.push(v); } return id; });
      TT.push(tri);
    }
    if (TT.length) {
      const loc = P.slice(base), mc = NB.meshCurvature(loc, TT.map(tr => tr.map(x => x - base))), nn = loc.map(() => [0, 0, 0]);
      for (const [a, b, c] of TT) { const A = P[a], B = P[b], C = P[c], fn = cross3([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]); for (const x of [a, b, c]) for (let k = 0; k < 3; k++) nn[x - base][k] += fn[k]; }
      nn.forEach((v, k) => { N.push(norm3(v)); K.push(mc[k].K); Hm.push(mc[k].H); });
      T.push(...TT);
    }
    const pct = V => { const a = V.map(Math.abs).filter(x => isFinite(x)).sort((x, y) => x - y); return Math.max(1e-9, a[Math.floor(a.length * 0.95)] || 0); };
    const d = { P, N, K, H: Hm, T, rangeK: pct(K), rangeH: pct(Hm) };
    st.anaCache = { r, d };
    return Object.assign(d, { range: st.ana.mode === 'gauss' ? d.rangeK : d.rangeH });
  }
  const ZEBRA_VS = 'varying vec3 vN; varying vec3 vP; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = mv.xyz; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }';
  const ZEBRA_FS = 'varying vec3 vN; varying vec3 vP; void main() { vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; vec3 r = reflect(normalize(vP), n); float s = step(0.5, fract(r.y * 5.0)); gl_FragColor = vec4(vec3(mix(0.06, 0.96, s)), 1.0); }';
  function anaOverlay(o, res, line, T) {
    const A = st.ana, NB = window.PlanformNurbs; if (!NB) return;
    if (A.mode !== 'none') {
      const d = anaData(o); if (d && d.T.length) {
        const g = new THREE.BufferGeometry(), pos = new Float32Array(d.P.length * 3), nor = new Float32Array(d.P.length * 3);
        d.P.forEach((p, k) => { pos.set(p, k * 3); nor.set(d.N[k], k * 3); });
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(d.T.flat());
        let m;
        if (A.mode === 'zebra') m = new THREE.ShaderMaterial({ vertexShader: ZEBRA_VS, fragmentShader: ZEBRA_FS, side: THREE.DoubleSide });
        else {
          const V = A.mode === 'gauss' ? d.K : d.H, rg = A.mode === 'gauss' ? d.rangeK : d.rangeH, col = new Float32Array(d.P.length * 3);
          V.forEach((x, k) => { const t = Math.max(-1, Math.min(1, (x || 0) / rg)), c = t < 0 ? [1 + t * 0.8, 1 + t * 0.6, 1] : [1, 1 - t * 0.75, 1 - t * 0.8]; col.set(c, k * 3); });
          g.setAttribute('color', new THREE.BufferAttribute(col, 3));
          m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
        }
        Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
        const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 11; mesh.matrixAutoUpdate = false; ov.add(mesh);
      }
    }
    if (A.combs) {
      // curvature combs along the edges and middle lines of every B-spline surface: teeth point away from the centre of curvature
      const curves = []; for (const sh of res.sheets || []) if (sh.nurbs) curves.push(...NB.boundaryCurves(sh.nurbs), NB.isoCurve(sh.nurbs, 'u', 0.5), NB.isoCurve(sh.nurbs, 'v', 0.5));
      const samp = curves.map(c => Array.from({ length: 61 }, (_, k) => { const u = k / 60, [p, d1, d2] = NB.curveDerivs(c, u, 2), L = Math.hypot(...d1) || 1, kv = cross3(cross3(d1, d2), d1).map(x => x / L ** 4); return { p, kv }; }));
      const kmax = Math.max(0, ...samp.flat().map(s1 => Math.hypot(...s1.kv)));
      if (kmax > 1e-9) {
        const all = samp.flat().map(s1 => s1.p), size = Math.max(...[0, 1, 2].map(k => Math.max(...all.map(p => p[k])) - Math.min(...all.map(p => p[k])))) || 1, sc = 0.15 * size / kmax;
        for (const S1 of samp) {
          const tips = S1.map(({ p, kv }) => [p[0] - kv[0] * sc, p[1] - kv[1] * sc, p[2] - kv[2] * sc]);
          S1.forEach(({ p }, k) => { if (k % 2 === 0) line([p, tips[k]], T.muted, false); }); line(tips, T.accent, false);
        }
      }
    }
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
    const state = { ents: sk.ents, layers: sk.layers, curLayer: sk.layers.some(l => l.id === sk.curLayer) ? sk.curLayer : 2, nextId, cons: sk.cons || [], nextCid: Math.max(sk.nextCid || 1, ...(sk.cons || []).map(c => c.cid + 1)), pictures: sk.pictures || [] }; // Track Q: sketch pictures
    for (const k of ['blocks', 'dimstyles', 'dimstyle']) if (sk[k]) state[k] = sk[k]; // Planform 2D drafting: blocks and dimension styles
    try { localStorage.setItem(key, JSON.stringify(state)); } catch (_) { H.toast('The browser would not store the sketch for editing.', true); return; }
    const where = sup.face ? BODY.label(o.params, sup.face) : `${sup.plane || 'XY'} plane`;
    const m = document.createElement('div'); m.className = 'pd-sk';
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Sketch editor"><div class="mhead"><h2>${esc(o.name)} › ${esc(f.name)} <span style="text-transform:none;letter-spacing:0;font-weight:400;font-size:13px;color:var(--muted)">on ${esc(where)}</span></h2>
      <div class="eacts" style="margin:0"><button class="btn" data-sk="cancel">Cancel</button><button class="btn primary" data-sk="done">Close sketch</button></div></div>
      <p class="hint">Draw closed outlines on continuous layers (Outline, 0); a Center or Hidden layer makes construction lines, which can be a revolution axis. Add constraints with the Sketcher tools; their dimensions stay editable in Properties. The origin of the sketch is the origin of the ${sup.face ? 'body, dropped onto the face' : 'plane'}.</p>
      <iframe title="Sketch" src="planform-cad.html?doc=${doc}&embed=sketch${H.docUnits && H.docUnits() === 'in' ? '&units=in' : ''}"></iframe></div>`;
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
        if (Array.isArray(s.pictures) && s.pictures.length) ff.sk.pictures = s.pictures; // Track Q: sketch pictures (never geometry)
        for (const k of ['blocks', 'dimstyles']) if (s[k] && Object.keys(s[k]).length) ff.sk[k] = s[k]; // Planform 2D drafting
        if (s.dimstyle) ff.sk.dimstyle = s.dimstyle;
        if (ff.sk.ents.some(x => x.t === 'insert')) H.toast('Block inserts make no outline for features: EXPLODE them in the sketch to use their lines.');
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
    H.addObj(o); st.bid = o.id; st.fid = s.id; H.refresh();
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

  // Track Q: the 3D sketch editor and sketch pictures
  S3UI = window.PlanformSketch3DUI ? window.PlanformSketch3DUI.install(H, { run, preRun, change, feat, st, rootOf, lab, updOverlay, endPick }) : null;
  return { feats: o => driven(o).body.features, geom, treeRows, badge, props, focus, onChange, onClick, pointerMove, click, escape, updOverlay, newBody, run, extKey, usesOutside,
    picking: () => !!st.pick || !!(S3UI && S3UI.editing()), openSketch, example, state: st, renderMode: on => S3UI && S3UI.renderMode(on) };
}
window.PlanformBodyUI = { install };
})();
