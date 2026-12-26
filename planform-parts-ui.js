// Planform standard parts, the user side: the Standard part dialog (search, browse by category, set the standard,
// size, length, material and thread, see it turn in a preview, insert it), the Ctrl+K quick box ("m6 csk 16",
// Enter), Add fastener on a Part Design hole, and the props block of a placed part (change it later).
// Pages call install3d(host) (Planform 3D) or installAsm(host) (Planform Assembly). Needs planform-parts.js and
// its family files; uses the page's THREE for the preview when it has one.
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPartsUI = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const P = () => root.PlanformParts;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtLen = (L, inch) => inch ? `${P().inchLabel(L)} (${+L.toFixed(2)} mm)` : `${+L.toFixed(2)}`;
const RECENT_KEY = 'planform-parts-recent', FAV_KEY = 'planform-parts-favourites';
const load = k => { try { const v = JSON.parse(localStorage.getItem(k)); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } };
function remember(spec) { const k = P().keyOf(spec), r = load(RECENT_KEY).filter(x => x !== k); r.unshift(k); store(RECENT_KEY, r.slice(0, 12)); }

const CSS = `
.sp-sheet{width:min(980px,100%);height:min(640px,100%)}
.sp-body{display:grid;grid-template-columns:minmax(220px,300px) 1fr;gap:12px;min-height:0;flex:1}
.sp-left{display:flex;flex-direction:column;gap:6px;min-height:0}
.sp-left input{width:100%;box-sizing:border-box;border:1px solid var(--rule);background:var(--paper);color:var(--ink);border-radius:4px;padding:6px 8px;font:inherit}
.sp-list{overflow:auto;border:1px solid var(--rule);border-radius:4px;background:var(--paper);flex:1;min-height:120px}
.sp-list h3{margin:0;padding:6px 8px 2px;font:600 11px var(--f-mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.sp-list button{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--ink);padding:4px 10px;font:inherit;font-size:13px;cursor:pointer}
.sp-list button:hover,.sp-list button.on{background:var(--accent-soft)}
.sp-list button small{color:var(--muted);margin-left:6px}
.sp-right{display:grid;grid-template-columns:1fr 280px;gap:12px;min-height:0}
.sp-form{display:flex;flex-direction:column;gap:7px;font-size:13px}
.sp-form label{display:grid;grid-template-columns:96px 1fr;align-items:center;gap:8px}
.sp-form select,.sp-form input[type=number]{border:1px solid var(--rule);background:var(--paper);color:var(--ink);border-radius:4px;padding:3px 4px;font:inherit}
.sp-form .chk{display:flex;gap:6px;align-items:center;grid-template-columns:none}
.sp-prev{border:1px solid var(--rule);border-radius:4px;background:var(--paper);height:260px;position:relative;overflow:hidden}
.sp-prev canvas{width:100%;height:100%;display:block}
.sp-info{font-size:12.5px;line-height:1.5;color:var(--ink)}
.sp-info b{font-family:var(--f-mono);font-weight:600}
.sp-info .warn{color:var(--warn)}
.sp-foot{display:flex;gap:8px;justify-content:flex-end;align-items:center}
.sp-foot .hint{margin-right:auto}
.sp-fav{border:0;background:transparent;cursor:pointer;font-size:15px;color:var(--muted)}
.sp-fav.on{color:var(--warn)}
.sp-quick{position:fixed;left:50%;top:72px;transform:translateX(-50%);width:min(560px,92vw);background:var(--panel);border:1px solid var(--rule);border-radius:6px;box-shadow:0 8px 28px #0005;z-index:20;padding:8px}
.sp-quick input{width:100%;box-sizing:border-box;border:1px solid var(--accent);background:var(--paper);color:var(--ink);border-radius:4px;padding:8px 10px;font:15px var(--f-ui)}
.sp-quick ul{list-style:none;margin:6px 0 0;padding:0;max-height:300px;overflow:auto}
.sp-quick li{padding:5px 8px;border-radius:4px;font-size:13px;cursor:pointer}
.sp-quick li.on{background:var(--accent-soft)}
.sp-quick li small{display:block;color:var(--muted);font-size:11.5px}
.sp-quick p{margin:6px 2px 0;font-size:11.5px;color:var(--muted)}
.sp-card{border:1px solid var(--rule);border-radius:4px;padding:6px 8px;margin:4px 0 8px;font-size:12.5px;background:var(--paper)}
.sp-card b{font-family:var(--f-mono);font-weight:600}
@media (max-width:760px){.sp-body,.sp-right{grid-template-columns:1fr}.sp-prev{height:180px}}
`;

function core(host) {
  const doc = root.document, THREE = host.THREE || root.THREE;
  if (!doc.getElementById('sp-css')) { const st = doc.createElement('style'); st.id = 'sp-css'; st.textContent = CSS; doc.head.appendChild(st); }
  const modal = doc.createElement('div');
  modal.className = 'modal'; modal.id = 'mStdPart'; modal.hidden = true; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'spTitle');
  modal.innerHTML = `<div class="sheet sp-sheet">
    <div class="mhead"><h2 id="spTitle">Standard part</h2><button class="btn" data-sp="close" aria-label="Close">✕</button></div>
    <div class="sp-body">
      <div class="sp-left"><input id="spSearch" type="search" placeholder="Type a part: m6 csk 16, m8 nyloc, 1/4 bsw hex 1&quot;" aria-label="Search standard parts" autocomplete="off"><div class="sp-list" id="spList" role="listbox"></div></div>
      <div class="sp-right">
        <div class="sp-form" id="spForm"></div>
        <div><div class="sp-prev" id="spPrev"></div><div class="sp-info" id="spInfo" aria-live="polite"></div></div>
      </div>
    </div>
    <div class="sp-foot"><p class="hint">Made from the standard's dimension tables. Threads are drawn and noted unless you model them.</p>
      <button class="btn" data-sp="save" hidden>Save to library</button><button class="btn" data-sp="close">Cancel</button><button class="btn primary" data-sp="ok" id="spOk">Insert</button></div>
  </div>`;
  doc.body.appendChild(modal);
  const $ = id => doc.getElementById(id);
  let spec = null, made = null, onDone = null, timer = 0, picked = -1, hits = [];

  /* ---- the list: search results, or favourites, recent and every family by category ---- */
  function renderList() {
    const t = $('spSearch').value.trim(), cat = P().catalog();
    let h = '';
    if (t) {
      hits = P().query(t, { limit: 10 });
      if (hits.length) h += `<h3>Parts</h3>` + hits.map((r, i) => `<button data-hit="${i}" class="${i === picked ? 'on' : ''}">${esc(r.label)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</button>`).join('');
      const fams = P().search(t);
      if (fams.length) h += `<h3>Families</h3>` + fams.map(id => { const f = P().family(id); return `<button data-fam="${id}">${esc(f.label)}<small>${esc(f.standards.slice(0, 2).join(', '))}</small></button>`; }).join('');
      if (!h) h = `<h3>Nothing found</h3><p class="hint" style="padding:4px 10px">Try a size and a type, like m6 allen 20, or browse with the box empty.</p>`;
    } else {
      hits = [];
      const fav = load(FAV_KEY).map(k => P().parseKey(k)).filter(Boolean), rec = load(RECENT_KEY).map(k => P().parseKey(k)).filter(Boolean);
      const specRow = (s, tag) => `<button data-key="${esc(P().keyOf(s))}">${esc(P().name(s))}<small>${tag}</small></button>`;
      if (fav.length) h += `<h3>Favourites</h3>` + fav.map(s => specRow(s, '★')).join('');
      if (rec.length) h += `<h3>Recent</h3>` + rec.slice(0, 6).map(s => specRow(s, '')).join('');
      for (const c of cat) h += `<h3>${esc(c.category)}</h3>` + c.items.map(i => `<button data-fam="${i.id}" class="${spec && spec.family === i.id ? 'on' : ''}">${esc(i.label)}<small>${esc(i.standards[0])}</small></button>`).join('');
    }
    $('spList').innerHTML = h;
  }
  /* ---- the form for the chosen part ---- */
  function renderForm() {
    if (!spec) { $('spForm').innerHTML = '<p class="hint">Pick a part on the left, or type one.</p>'; return; }
    const Pp = P(), fam = Pp.family(spec.family), o = Pp.normal(spec, true), M = Pp.MATERIALS;
    const opt = (v, l, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`;
    const inch = fam.thread === 'inch';
    let h = `<p style="margin:0;font-weight:600">${esc(fam.label)} <button class="sp-fav${load(FAV_KEY).includes(Pp.keyOf(o)) ? ' on' : ''}" data-sp="fav" title="Favourite" aria-label="Favourite">★</button></p>`;
    h += `<label>Standard <select data-f="std">${fam.standards.map(s => opt(s, s, o.std)).join('')}</select></label>`;
    let sizes = []; try { sizes = fam.sizes(o); } catch (_) { /* a standard with no sizes */ }
    h += `<label>Size <select data-f="size">${sizes.map(s => opt(s, inch ? s + '"' : s, o.size)).join('')}</select></label>`;
    if (fam.lengths) {
      const Ls = Pp.lengthsOf(o);
      h += `<label>Length${inch ? '' : ' (mm)'} <select data-f="length"${o.custom ? ' disabled' : ''}>${Ls.map(L => opt(L, fmtLen(L, inch), o.length)).join('')}${Ls.includes(o.length) ? '' : opt(o.length, fmtLen(o.length, inch) + ' (custom)', o.length)}</select></label>`;
      h += `<label class="chk"><input type="checkbox" data-f="custom"${o.custom ? ' checked' : ''}> Custom length</label>`;
      if (o.custom) h += `<label>Custom (mm) <input type="number" data-f="clen" min="0.5" step="0.5" value="${o.length}"></label>`;
    }
    h += `<label>Material <select data-f="material">${fam.materials.map(m => opt(m, M[m] ? M[m].label : m, o.material)).join('')}</select></label>`;
    const grades = (M[o.material] && M[o.material].grades) || [];
    if (grades.length || o.grade) h += `<label>Grade <select data-f="grade">${[...new Set([o.grade, ...grades].filter(Boolean))].map(g => opt(g, g, o.grade)).join('')}</select></label>`;
    if (made && made.threads && made.threads.length) h += `<label class="chk"><input type="checkbox" data-f="thread"${o.thread === 'modelled' ? ' checked' : ''}> Model the thread (helical cut, for 3D printing)</label>`;
    $('spForm').innerHTML = h;
  }
  function renderInfo() {
    if (!made) { $('spInfo').innerHTML = ''; return; }
    $('spInfo').innerHTML = `<b>${esc(made.designation)}</b><br>${esc(made.material)} · ${made.mass < 1000 ? made.mass + ' g' : +(made.mass / 1000).toFixed(3) + ' kg'} · ${+made.volume.toFixed(1)} mm³` +
      made.warnings.map(w => `<br><span class="warn">${esc(w)}</span>`).join('');
  }
  function rebuild(now) {
    clearTimeout(timer);
    const go = () => {
      try { made = P().make(spec); spec = Object.assign({}, made.spec); $('spOk').disabled = false; }
      catch (e) { made = null; $('spInfo').innerHTML = `<span class="warn">${esc(e.message)}</span>`; $('spOk').disabled = true; renderForm(); return; }
      renderForm(); renderInfo(); preview.show(made);
    };
    if (now) go(); else timer = setTimeout(go, 90);
  }
  function choose(s) { spec = Object.assign({}, s); made = null; rebuild(true); renderList(); }
  function chooseFamily(id) { const f = P().family(id); choose(Object.assign({ family: id }, f.defaults)); }

  /* ---- events ---- */
  $('spSearch').addEventListener('input', () => { picked = 0; renderList(); if (hits[0]) choose(hits[0].spec); });
  $('spSearch').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!hits.length) return; picked = (picked + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; renderList(); choose(hits[picked].spec); }
    else if (e.key === 'Enter') { e.preventDefault(); if (made) finish(); }
  });
  $('spList').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.hit != null) { picked = +b.dataset.hit; choose(hits[picked].spec); }
    else if (b.dataset.fam) chooseFamily(b.dataset.fam);
    else if (b.dataset.key) { const s = P().parseKey(b.dataset.key); if (s) choose(s); }
  });
  $('spForm').addEventListener('change', e => {
    const k = e.target.dataset.f; if (!k || !spec) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'custom') { spec.custom = v || undefined; }
    else if (k === 'clen') { const L = +v; if (L > 0) spec.length = L; }
    else if (k === 'thread') spec.thread = v ? 'modelled' : 'cosmetic';
    else if (k === 'length') spec.length = +v;
    else if (k === 'material') { spec.material = v; const M = P().MATERIALS[v]; if (M && !M.grades.includes(spec.grade)) spec.grade = M.grades[0] || ''; }
    else if (k === 'std' || k === 'size') {
      spec[k] = v; const fam = P().family(spec.family);
      if (fam.lengths && spec.length) { const fit = P().fitLength(spec, spec.length); spec.length = fit.length; }
      if (k === 'std') { try { const sizes = fam.sizes(P().normal(Object.assign({}, spec, { size: fam.defaults.size }), true)); if (!sizes.includes(String(spec.size))) spec.size = sizes.includes(fam.defaults.size) ? fam.defaults.size : sizes[0]; } catch (_) { /* keep */ } }
    } else spec[k] = v;
    rebuild(false);
  });
  modal.addEventListener('click', e => {
    if (e.target === modal) return close();
    const b = e.target.closest('[data-sp]'); if (!b) return;
    if (b.dataset.sp === 'close') close();
    else if (b.dataset.sp === 'ok') finish();
    else if (b.dataset.sp === 'save' && made && host.saveToLibrary) host.saveToLibrary(made);
    else if (b.dataset.sp === 'fav' && made) { const k = made.key, f = load(FAV_KEY); store(FAV_KEY, f.includes(k) ? f.filter(x => x !== k) : [k, ...f].slice(0, 30)); renderForm(); }
  });
  function finish() { if (!made || !onDone) return; const m = made, cb = onDone; remember(m.spec); close(); cb(m); }
  function close() { modal.hidden = true; preview.stop(); }
  function open(opts = {}) {
    onDone = opts.onDone || host.insert;
    $('spTitle').textContent = opts.title || 'Standard part';
    $('spOk').textContent = opts.ok || 'Insert';
    modal.querySelector('[data-sp="save"]').hidden = !host.saveToLibrary;
    $('spSearch').value = opts.text || ''; picked = 0; made = null;
    spec = opts.spec ? Object.assign({}, opts.spec) : null;
    modal.hidden = false; renderList();
    if (opts.text) { hits = P().query(opts.text); if (hits[0] && !spec) spec = Object.assign({}, hits[0].spec); renderList(); }
    if (!spec) chooseFamily('socket-cap'); else rebuild(true);
    preview.start();
    setTimeout(() => $('spSearch').focus(), 0);
  }

  /* ---- the preview: the part's own triangles, turning slowly ---- */
  const preview = (() => {
    if (!THREE) return { show() {}, start() {}, stop() {} };
    let R = null, scene, cam, mesh, raf = 0, ang = 0.6, drag = null;
    function init() {
      const box = $('spPrev');
      R = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      R.setPixelRatio(Math.min(2, root.devicePixelRatio || 1)); box.appendChild(R.domElement);
      scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(30, 1, 0.1, 10000);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.1)); const d = new THREE.DirectionalLight(0xffffff, 1.1); d.position.set(2, -3, 4); scene.add(d);
      R.domElement.addEventListener('pointerdown', e => { drag = e.clientX; R.domElement.setPointerCapture(e.pointerId); });
      R.domElement.addEventListener('pointermove', e => { if (drag != null) { ang += (e.clientX - drag) * 0.01; drag = e.clientX; } });
      R.domElement.addEventListener('pointerup', () => { drag = null; });
    }
    function show(m) {
      if (!R) init();
      if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(m.soup, 3)); g.computeVertexNormals(); g.computeBoundingSphere();
      mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: m.color, metalness: 0.35, roughness: 0.45, flatShading: false }));
      scene.add(mesh);
      const s = g.boundingSphere; mesh.userData.c = s.center.clone(); mesh.userData.r = s.radius || 1;
    }
    function frame() {
      raf = root.requestAnimationFrame(frame); if (!mesh) return;
      const box = $('spPrev'), w = box.clientWidth || 280, h = box.clientHeight || 260;
      if (R.domElement.width !== Math.round(w * R.getPixelRatio())) { R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
      if (drag == null) ang += 0.006;
      const c = mesh.userData.c, d = mesh.userData.r * 3.6;
      cam.up.set(0, 0, 1); cam.position.set(c.x + d * Math.cos(ang), c.y + d * Math.sin(ang), c.z + d * 0.55); cam.lookAt(c);
      R.render(scene, cam);
    }
    return { show, start() { if (!raf && R) frame(); else if (!raf) { init(); frame(); } }, stop() { if (raf) root.cancelAnimationFrame(raf); raf = 0; } };
  })();

  /* ---- the quick box (Ctrl+K) ---- */
  const quickBox = doc.createElement('div');
  quickBox.className = 'sp-quick'; quickBox.hidden = true; quickBox.setAttribute('role', 'dialog'); quickBox.setAttribute('aria-label', 'Insert a standard part');
  quickBox.innerHTML = `<input type="text" placeholder="m6 csk 16 · m8 nyloc · 6204 · 1/4 bsw hex 1&quot;" aria-label="Standard part" autocomplete="off"><ul role="listbox"></ul><p>Enter inserts · ↑↓ choose · Tab opens the full dialog · Esc closes</p>`;
  doc.body.appendChild(quickBox);
  const qIn = quickBox.querySelector('input'), qList = quickBox.querySelector('ul');
  let qHits = [], qOn = 0;
  function qRender() {
    qHits = P().query(qIn.value, { limit: 8 });
    qList.innerHTML = qHits.map((r, i) => `<li role="option" data-i="${i}" class="${i === qOn ? 'on' : ''}" aria-selected="${i === qOn}">${esc(r.label)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</li>`).join('') || (qIn.value.trim() ? '<li>Nothing matches yet: add a size, like m6, or a word, like csk</li>' : '');
  }
  function qGo(i) {
    const r = qHits[i]; if (!r) return;
    let m; try { m = P().make(r.spec); } catch (e) { return host.toast ? host.toast(e.message, true) : null; }
    remember(m.spec); qHide(); host.insert(m);
  }
  qIn.addEventListener('input', () => { qOn = 0; qRender(); });
  qIn.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); qHide(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (qHits.length) { qOn = (qOn + (e.key === 'ArrowDown' ? 1 : -1) + qHits.length) % qHits.length; qRender(); } }
    else if (e.key === 'Enter') { e.preventDefault(); qGo(qOn); }
    else if (e.key === 'Tab') { e.preventDefault(); const t = qIn.value; qHide(); open({ text: t, spec: qHits[qOn] && qHits[qOn].spec }); }
    e.stopPropagation();
  });
  qList.addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) qGo(+li.dataset.i); });
  qIn.addEventListener('blur', () => setTimeout(() => { if (doc.activeElement !== qIn) quickBox.hidden = true; }, 150));
  // hide and let go of the keyboard, so the page's own shortcuts (Ctrl+K again, Delete...) work at once
  function qHide() { quickBox.hidden = true; if (doc.activeElement === qIn) qIn.blur(); }
  function quick() { quickBox.hidden = false; qIn.value = ''; qOn = 0; qRender(); qIn.focus(); }

  return { open, close, quick, isOpen: () => !modal.hidden || !quickBox.hidden };
}

/* =================== Planform 3D =================== */
// host: { THREE, makeObj, pushUndo, refresh, toast, objs(), sel, target(), byId, localMatrix(o), bodyRun(o), props: element }
function install3d(host) {
  const THREE = host.THREE;
  const quatFromZ = n => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...n).normalize());
  const eulerDeg = q => { const e = new THREE.Euler().setFromQuaternion(q, 'XYZ'); return [e.x, e.y, e.z].map(v => Math.round(v * 180 / Math.PI * 1000) / 1000); };
  function place(m, at) {
    const d = P().object3d(m.spec), o = host.makeObj('body', { name: d.name, color: d.color });
    o.params = d.params; o.std = d.std;
    if (at) { o.pos = at.pos; o.rot = at.rot; } else { const t = host.target(); o.pos = [Math.round(t.x), Math.round(t.y), Math.max(0, -(m.refs.tip ? m.refs.tip.p[2] : 0))]; }
    return o;
  }
  const ui = core({
    THREE, toast: host.toast,
    insert(m) { host.pushUndo(); const o = place(m); host.objs().push(o); host.sel.clear(); host.sel.add(o.id); host.refresh(); host.toast(`${m.designation} added${m.warnings.length ? ' (' + m.warnings[0] + ')' : ''}.`); },
  });
  // the props block of a placed standard part
  function propsHtml(o) {
    const s = o.std; if (!s) return '';
    return `<div class="sp-card"><b>${esc(s.designation)}</b><br>${esc(s.material)} · ${s.mass} g<br><button class="btn" data-sp-edit="${o.id}" style="margin-top:6px">Change size…</button></div>`;
  }
  function edit(o) {
    ui.open({ spec: o.std.spec, title: 'Change standard part', ok: 'Apply', onDone(m) {
      host.pushUndo(); const d = P().object3d(m.spec);
      o.params = d.params; o.std = d.std; o.name = d.name; host.refresh(); host.toast(`Now ${m.designation}.`);
    } });
  }
  // Add fastener on a hole feature: one screw per hole centre, seated and pointing out of the hole
  function addFastener(o, fid) {
    const r = host.bodyRun(o), R = r && r.results[fid], f = o.params.features.find(x => x.id === fid);
    if (!R || !R.ok || !R.centres || !R.centres.length) return host.toast('Rebuild the hole first: it has no centres yet.', true);
    const F = root.PlanformPartsFasteners, U = R.axis, size = f.size || 'M6';
    let d = 6; try { d = root.PlanformStandards.threadSpec(size).d; } catch (_) { /* metric default */ }
    // how far the part goes along the drill direction from the first centre: the plate's thickness for a through hole
    const A = R.centres[0]; let thick = 0;
    for (let i = 0; i < r.soup.length; i += 3) { const t = (r.soup[i] - A[0]) * U[0] + (r.soup[i + 1] - A[1]) * U[1] + (r.soup[i + 2] - A[2]) * U[2]; if (t > thick) thick = t; }
    const depth = R.depth || thick, kind = R.kind;
    const spec = kind === 'csink' ? { family: 'socket-csk', size, length: R.depth ? depth : thick + 1.5 * d }
      : kind === 'cbore' ? { family: 'socket-cap', size, length: R.depth ? depth - R.cbDepth : thick - R.cbDepth + 1.5 * d }
      : kind === 'tapped' ? { family: 'socket-cap', size, length: Math.max(6, Math.min(depth, 1.5 * d) + 0) }
      : F.forHole({ kind: 'simple', size, depth: thick });
    if (kind === 'pipe') return host.toast('Pipe taps take a fitting: insert one from Standard part.', true);
    ui.open({ spec, title: `Fastener for ${f.name}`, ok: R.centres.length > 1 ? `Insert ${R.centres.length}` : 'Insert', onDone(m) {
      host.pushUndo();
      const M = host.localMatrix(o), qBody = new THREE.Quaternion().setFromRotationMatrix(M), out = new THREE.Vector3(...U).negate();
      const q = qBody.clone().multiply(quatFromZ(out.toArray())), seatDepth = kind === 'cbore' ? R.cbDepth : 0;
      const made = R.centres.map((c, i) => {
        const p = new THREE.Vector3(c[0] + U[0] * seatDepth, c[1] + U[1] * seatDepth, c[2] + U[2] * seatDepth).applyMatrix4(M);
        const so = place(m, { pos: p.toArray().map(v => Math.round(v * 1e6) / 1e6), rot: eulerDeg(q) }); if (R.centres.length > 1) so.name += ` (${i + 1})`; return so;
      });
      host.objs().push(...made); host.sel.clear(); made.forEach(x => host.sel.add(x.id)); host.refresh();
      host.toast(`${made.length} × ${m.designation} in ${f.name}.`);
    } });
  }
  host.props.addEventListener('click', e => {
    const b = e.target.closest('[data-sp-edit],[data-sp-hole]'); if (!b) return;
    if (b.dataset.spEdit) { const o = host.byId(+b.dataset.spEdit); if (o && o.std) edit(o); }
    else { const o = host.objs().find(x => x.kind === 'body' && x.params.features.some(f => f.id === b.dataset.spHole) && host.sel.has(x.id)); if (o) addFastener(o, b.dataset.spHole); }
  });
  return Object.assign({}, ui, { propsHtml, edit, addFastener });
}

/* =================== Planform Assembly =================== */
// host: { insert(key), toast }: standard parts go in as 'sp:' components that planform-hardware.js makes
function installAsm(host) {
  const ui = core({ THREE: host.THREE, toast: host.toast, insert(m) { host.insert(m.key); host.toast && host.toast(`${m.designation} added.`); }, saveToLibrary: host.saveToLibrary });
  return ui;
}

return { install3d, installAsm, core };
});
