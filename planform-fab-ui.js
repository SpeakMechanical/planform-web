// Planform Fab UI: sheet-metal parts (kind 'sheet', geometry in planform-sheet.js) and welded frames (kind
// 'frame', geometry in planform-frame.js) in Planform 3D: their Properties, edge picking for flanges, the unfold
// view with DXF export and the hand-off to Make, and the frame cut list. planform-3d.html calls
// PlanformFabUI.install(host) with the few internals it needs (see `host` there).
(function () {
'use strict';
const CSS = `
.fb-list{display:flex;flex-direction:column;gap:3px;margin:2px 0 4px}
.fb-edge{border:1px solid var(--rule);border-radius:4px;background:var(--paper)}
.fb-edge>summary{display:flex;align-items:center;gap:6px;padding:3px 6px;cursor:pointer;font-size:12.5px;list-style:none}
.fb-edge>summary::-webkit-details-marker{display:none}
.fb-edge>summary b{font-weight:500}
.fb-edge>summary span{flex:1;color:var(--muted)}
.fb-edge>summary button{border:1px solid var(--rule);background:var(--panel);border-radius:3px;font-size:11.5px;padding:0 6px}
.fb-edge.on{border-color:var(--accent)}
.fb-edge .props{padding:2px 6px 6px}
.fb-row{display:flex;gap:4px;flex-wrap:wrap;margin:4px 0}
.fb-row .btn{font-size:12px;padding:2px 8px}
.fb-pts{width:100%;min-height:64px;font-family:var(--f-mono);font-size:12px;border:1px solid var(--rule);border-radius:3px;background:var(--paper);padding:4px;resize:vertical}
.fb-cut{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
.fb-cut th{text-align:left;font-weight:500;color:var(--muted);border-bottom:1px solid var(--rule);padding:2px 3px}
.fb-cut td{border-bottom:1px solid var(--rule);padding:2px 3px}
.fb-cut td.n{text-align:right;font-family:var(--f-mono)}
.fb-warn{color:var(--warn,#b26b00);font-size:12px;margin:3px 0}
.fb-modal{position:fixed;inset:0;z-index:12;background:#0008;display:grid;place-items:center;padding:12px}
.fb-modal .sheet{background:var(--panel);border:1px solid var(--rule);border-radius:6px;width:min(1000px,100%);max-height:100%;display:flex;flex-direction:column;gap:8px;padding:12px;overflow:auto}
.fb-modal h3{margin:0;font-size:15px;display:flex;align-items:center;gap:8px}
.fb-modal h3 span{flex:1}
.fb-modal .fig{background:var(--paper);border:1px solid var(--rule);border-radius:4px;padding:8px;min-height:240px;max-height:60vh;display:grid;place-items:center;color:var(--ink)}
.fb-modal .fig svg{width:100%;height:100%;max-height:56vh}
.fb-modal table{border-collapse:collapse;font-size:12.5px}
.fb-modal td,.fb-modal th{padding:2px 8px;border-bottom:1px solid var(--rule);text-align:left}
`;
function install(H) {
  const SM = window.PlanformSheet, UF = window.PlanformUnfold, FR = window.PlanformFrame, THREE = H.THREE, { esc, fmt } = H;
  if (!SM || !FR || !UF) return null;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const S = { pick: null, overlay: null }; // pick: id of the sheet part whose edges are being picked
  const cache = new Map();
  const triangulate = (O, holes) => THREE.ShapeUtils.triangulateShape(O.map(p => new THREE.Vector2(p[0], p[1])), holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1]))));
  const sheetRes = o => { const k = JSON.stringify(o.params); let r = cache.get('s' + k); if (!r) { r = SM.build(o.params, { triangulate }); cache.set('s' + k, r); if (cache.size > 40) cache.delete(cache.keys().next().value); } return r; };
  const frameRes = o => { const k = JSON.stringify(o.params); let r = cache.get('f' + k); if (!r) { r = FR.build(o.params); cache.set('f' + k, r); if (cache.size > 40) cache.delete(cache.keys().next().value); } return r; };
  const toGeom = soup => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(soup, 3)); if (soup.length) H.smoothNormals(g, 30); else g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3)); return g; };
  function geom(o) {
    if (o.kind === 'sheet') { const r = sheetRes(o); return toGeom(o.params.flat ? SM.flatSoup(r, triangulate) : r.soup); }
    if (o.kind === 'frame') return toGeom(frameRes(o).soup);
    return new THREE.BufferGeometry();
  }
  const flatSoup = o => SM.flatSoup(sheetRes(o), triangulate);

  /* ---------- fields: numbers go through Planform 3D's size fields (so they can be bound to parameters) ---------- */
  const num = (id, v, lab, extra = '') => { const o = H.cur(), ex = o && o.ex && o.ex[id]; return `<label class="prop"><span>${lab}</span><input id="${id}" inputmode="decimal" value="${ex ? esc(ex) : fmt(v)}"${ex ? ` class="ex" title="= ${fmt(v)}"` : ''} ${extra}></label>`; };
  // set a numeric field; returns an error message or ''
  function fieldSet(o, id, v) {
    const p = o.params, k = id.slice(4);
    if (o.kind === 'sheet') {
      const m = /^f(\d+)-(\w+)$/.exec(k);
      if (m) {
        const f = (p.flanges || []).find(x => x.edge === +m[1]); if (!f) return 'That edge has no flange.';
        const key = m[2];
        if (key === 'h' && !(v >= 0)) return 'A flange length is zero or more.';
        if (key === 'angle' && !(v > 0 && v <= 180)) return 'A flange angle is more than 0° and at most 180°.';
        if ((key === 'in0' || key === 'in1' || key === 'hemLen' || key === 'hemGap') && v < 0) return 'This size is zero or more.';
        if (key === 'jat' || key === 'joff' || key === 'jang') {
          if (key === 'jang' && !(v > 0 && v < 180)) return 'A jog angle is more than 0° and less than 180°.';
          if (v < 0) return 'This size is zero or more.';
          f.jog = Object.assign({ at: 10, off: 10, angle: 90, out: true }, f.jog, { [{ jat: 'at', joff: 'off', jang: 'angle' }[key]]: v }); return '';
        }
        f[key] = v; return '';
      }
      let fm = /^fm(\d+)-(\w+)$/.exec(k);
      if (fm) {
        const f = (p.forms || [])[+fm[1]]; if (!f) return 'That form is gone.';
        if (['L', 'W', 'H', 'D'].includes(fm[2]) && !(v > 0)) return 'Sizes must be greater than zero.';
        if (fm[2] === 'd' && v < 0) return 'The hole is zero or more.';
        f[fm[2]] = v; return '';
      }
      if ((fm = /^lo-(\w+)$/.exec(k)) && p.loft) {
        const L = p.loft, key = fm[1];
        if (key === 'ox' || key === 'oy') { L[key] = v; return ''; }
        if (!(v > 0)) return 'Sizes must be greater than zero.';
        if (key === 'h') L.h = v; else if (key === 'n') L.n = Math.max(8, Math.min(256, Math.round(v)));
        else { const end = key[0] === 'b' ? 'bottom' : 'top', f = key.slice(1); L[end] = Object.assign({}, L[end], { [f]: v }); }
        return '';
      }
      if ((fm = /^mi(\d+)-(\w+)$/.exec(k))) {
        const M = (p.miters || [])[+fm[1]]; if (!M) return 'That miter flange is gone.';
        if (fm[2] === 'angle' && !(v > 0 && v <= 180)) return 'A flange angle is more than 0° and at most 180°.';
        if (v < 0) return 'This size is zero or more.';
        M[fm[2]] = v; return '';
      }
      if (k === 'crs') { if (v < 0) return 'This size is zero or more.'; p.corner = Object.assign({ type: 'none' }, p.corner, { size: v }); return ''; }
      if (k === 'k') { if (v < 0 || v > 1) return 'The K-factor is between 0 and 1 (0 takes it from the material).'; p.k = v; return ''; }
      if (k === 'r' || k === 'rw' || k === 'rd') { if (v < 0) return 'This size is zero or more.'; p[k] = v; return ''; }
      if (['t', 'w', 'd'].includes(k)) { if (!(v > 0)) return 'Sizes must be greater than zero.'; p[k] = v; return ''; }
    }
    if (o.kind === 'frame') {
      if (k === 'rot') { p.rot = v; return ''; }
      if (k === 'ou' || k === 'ov') { p.off = (p.off || [0, 0]).slice(); p.off[k === 'ou' ? 0 : 1] = v; return ''; }
      if (k === 'gap') { if (v < 0) return 'A weld gap is zero or more.'; p.gap = v; return ''; }
      if (k === 'wleg') { if (!(v > 0)) return 'A weld leg is more than zero.'; p.weld = Object.assign({}, p.weld, { leg: v }); return ''; }
      if (k === 'gus' || k === 'caps' || k === 'gusT' || k === 'tmax') { if (v < 0) return 'This size is zero or more.'; p[{ gus: 'gusset', caps: 'caps', gusT: 'gussetT', tmax: 'trimMax' }[k]] = v; return ''; }
    }
    return 'Unknown field.';
  }

  /* ---------- sheet metal ---------- */
  const SIDE = n => Math.abs(n[0]) > Math.abs(n[1]) ? (n[0] > 0 ? 'right' : 'left') : (n[1] > 0 ? 'back' : 'front');
  function loftProps(o) {
    const L = o.params.loft, r = sheetRes(o), end = (key, lab, sh) => `<label class="prop"><span>${lab}</span><select id="fabs-lo-${key}"><option value="rect"${sh.shape !== 'circle' ? ' selected' : ''}>Rectangle</option><option value="circle"${sh.shape === 'circle' ? ' selected' : ''}>Circle</option></select></label>` +
      (sh.shape === 'circle' ? num(`fab-lo-${key[0]}dia`, sh.dia || 100, 'Diameter (mm)') : num(`fab-lo-${key[0]}w`, sh.w || 100, 'Width X (mm)') + num(`fab-lo-${key[0]}d`, sh.d || 100, 'Depth Y (mm)'));
    return `<p class="sub">Lofted bend</p>${end('bottom', 'Bottom', L.bottom || {})}${end('top', 'Top', L.top || {})}${num('fab-lo-h', L.h, 'Height (mm)')}${num('fab-lo-ox', L.ox || 0, 'Top offset X (mm)')}${num('fab-lo-oy', L.oy || 0, 'Top offset Y (mm)')}${num('fab-lo-n', L.n || 48, 'Points round a circle')}
      <div class="fb-row"><button class="btn" data-fab="unfold">Unfold…</button><button class="btn" data-fab="flat" aria-pressed="${!!o.params.flat}">${o.params.flat ? 'Show folded' : 'Show flat'}</button><button class="btn" data-fab="unloft">Back to flanges</button></div>
      <div class="prop"><span>Flat size</span><output>${fmt(r.flat.size[0])} × ${fmt(r.flat.size[1])} mm</output></div><div class="prop"><span>Blank mass</span><output>${fmt(r.flat.mass)} kg</output></div>${r.warnings.map(w => `<p class="fb-warn">${esc(w)}</p>`).join('')}`;
  }
  function formProps(o) {
    const p = o.params, r = sheetRes(o);
    let h = `<p class="sub">Forming tools</p><div class="fb-list">`;
    (p.forms || []).forEach((f, i) => {
      const info = (r.forms || []).find(x => x.i === i), id = `fab-fm${i}-`, sz = f.type === 'dimple' ? [['D', 'Diameter'], ['H', 'Depth'], ['d', 'Pierced hole']] : [['L', 'Length'], ['W', 'Width'], ['H', 'Height']];
      h += `<details class="fb-edge on"${S.open === `${o.id}:m${i}` ? ' open' : ''} data-form="${i}"><summary><b>${esc(SM.FORM_LABEL[f.type])} ${i + 1}</b><span>at ${fmt(f.x)}, ${fmt(f.y)}${info ? ` · stretch ${fmt(info.stretch)} mm (${Math.round(info.strain * 100)}%)` : ''}</span><button data-fab="fmdel" data-i="${i}">Remove</button></summary><div class="props">
        ${num(id + 'x', f.x, 'X (mm)')}${num(id + 'y', f.y, 'Y (mm)')}${f.type === 'dimple' ? '' : num(id + 'ang', f.ang || 0, 'Turned (°)')}${sz.map(([key, lab]) => num(id + key, f[key], lab + ' (mm)')).join('')}
        <div class="prop"><span>Pressed</span><div class="seg" role="group" aria-label="Pressed up or down"><button data-fab="fmup" data-i="${i}" aria-pressed="${f.up !== false}">Up</button><button data-fab="fmdown" data-i="${i}" aria-pressed="${f.up === false}">Down</button></div></div></div></details>`;
    });
    return h + `</div><div class="fb-row"><select id="fabs-addform" aria-label="Add a forming tool"><option value="">Add a form…</option>${Object.entries(SM.FORM_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button class="btn" data-fab="loft" title="Turn this part into a lofted transition, e.g. square to round">Lofted bend</button></div>`;
  }
  // the kinds of edge flange: a plain one, one with a jog, a sketched cross-section, a sketched wall outline
  const FKINDS = { plain: 'Plain', jog: 'With a jog', profile: 'Sketched profile', shape: 'Sketched wall' };
  const flangeKind = f => Array.isArray(f.profile) && f.profile.length >= 2 ? 'profile' : Array.isArray(f.shape) && f.shape.length >= 2 ? 'shape' : f.jog && f.jog.off > 0 ? 'jog' : 'plain';
  const ptsField = (id, pts, hint) => `<p class="smsg">${esc(hint)}</p><textarea class="fb-pts" id="${id}" spellcheck="false" aria-label="${esc(hint)}">${(pts || []).map(q => q.map(fmt).join(', ')).join('\n')}</textarea>`;
  const readPts = v => { const pts = v.split(/\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[\s,;]+/).map(Number)); return pts.length >= 2 && pts.every(q => q.length >= 2 && q.slice(0, 2).every(Number.isFinite)) ? pts.map(q => [q[0], q[1]]) : null; };
  function cornerProps(o, r) {
    const p = o.params, c = Object.assign({ type: 'none', size: 0 }, p.corner);
    return `<p class="sub">Corner reliefs</p><label class="prop"><span>Where two flanges meet</span><select id="fabs-cr">${Object.entries(SM.CORNER_TYPES).map(([k, l]) => `<option value="${k}"${k === c.type ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${c.type !== 'none' ? num('fab-crs', c.size || 0, `Size (mm, 0 = 2(R + t) = ${fmt(2 * (p.r + p.t))})`) : ''}${(r.corners || []).length ? `<p class="smsg">${r.corners.length} corner${r.corners.length > 1 ? 's' : ''} relieved.</p>` : ''}`;
  }
  function miterProps(o) {
    const p = o.params, n = SM.baseOutline(p).length;
    let h = '<p class="sub">Miter flanges</p><div class="fb-list">';
    (p.miters || []).forEach((m, k) => {
      const id = `fab-mi${k}-`, prof = Array.isArray(m.profile) && m.profile.length >= 2;
      h += `<details class="fb-edge on"${S.open === `${o.id}:mi${k}` ? ' open' : ''} data-miter="${k}"><summary><b>Miter ${k + 1}</b><span>edges ${(m.edges || []).map(e => e + 1).join(', ')}${prof ? ' · sketched profile' : ` · ${fmt(m.h)} ${m.up === false ? 'down' : 'up'} ${fmt(m.angle)}°`}</span><button data-fab="midel" data-i="${k}">Remove</button></summary><div class="props">
        <div class="prop"><span>Along edges</span><div class="eacts">${Array.from({ length: n }, (_, e) => `<label style="font-size:12px"><input type="checkbox" id="fabs-mie-${k}-${e}"${(m.edges || []).includes(e) ? ' checked' : ''}> ${e + 1}</label>`).join(' ')}</div></div>
        <label class="prop"><span>Profile</span><select id="fabs-miprof-${k}"><option value=""${prof ? '' : ' selected'}>Length and angle</option><option value="sk"${prof ? ' selected' : ''}>Sketched</option></select></label>
        ${prof ? ptsField(`fabs-mipts-${k}`, m.profile, 'Profile points u, w (mm): the middle of the sheet, starting at the edge.') : num(id + 'h', m.h, 'Length (mm)') + num(id + 'angle', m.angle, 'Angle (°)') + `<div class="prop"><span>Bend</span><div class="seg" role="group" aria-label="Bend direction"><button data-fab="miup" data-i="${k}" aria-pressed="${m.up !== false}">Up</button><button data-fab="midown" data-i="${k}" aria-pressed="${m.up === false}">Down</button></div></div>`}
        ${num(id + 'gap', m.gap || 0, 'Gap at the mitres (mm)')}</div></details>`;
    });
    return h + '</div><div class="fb-row"><button class="btn" data-fab="miadd" title="A flange swept along a chain of edges, its corners mitred">Add miter flange</button></div>';
  }
  function sheetProps(o) {
    if (o.params.loft) return `<p class="sub">Sheet metal</p><label class="prop"><span>Material</span><select id="fabs-mat">${Object.entries(SM.MATERIALS).map(([key, m]) => `<option value="${key}"${key === o.params.mat ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>${num('fab-t', o.params.t, 'Thickness (mm)')}` + loftProps(o);
    const p = o.params, r = sheetRes(o), base = r.base, k = SM.resolve(p).k;
    let h = `<p class="sub">Sheet metal</p>
      <label class="prop"><span>Material</span><select id="fabs-mat">${Object.entries(SM.MATERIALS).map(([key, m]) => `<option value="${key}"${key === p.mat ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
      ${num('fab-t', p.t, 'Thickness (mm)')}${num('fab-r', p.r, 'Bend radius (mm)')}
      ${num('fab-k', p.k || 0, `K-factor${p.k > 0 ? '' : ` (0 = ${fmt(k)} from material)`}`)}`;
    h += `<p class="sub">Base flange</p>`;
    if (Array.isArray(p.outline) && p.outline.length >= 3) h += `<div class="prop"><span>Outline</span><output>${p.outline.length} edges${(p.holes || []).length ? `, ${p.holes.length} hole${p.holes.length > 1 ? 's' : ''}` : ''}</output></div>`;
    else h += num('fab-w', p.w, 'Width X (mm)') + num('fab-d', p.d, 'Depth Y (mm)');
    const srcs = sources(o);
    const solids = H.objs().filter(x => x !== o && !x.hole && x.kind !== 'sheet' && x.kind !== 'frame' && H.roots.get(x.id));
    h += `<div class="fb-row"><select id="fabs-base" aria-label="Take the base outline from"><option value="">Base from…</option>${srcs.map((s, i) => `<option value="${i}">${esc(s.label)}</option>`).join('')}<option value="rect">A rectangle</option></select>${solids.length ? `<select id="fabs-solid" aria-label="Convert a solid to sheet metal"><option value="">Convert a solid…</option>${solids.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>` : ''}</div>`;
    h += `<p class="sub">Edge flanges</p><div class="fb-row"><button class="btn${S.pick === o.id ? ' primary' : ''}" data-fab="pick">${S.pick === o.id ? 'Done picking' : 'Pick edges in the view'}</button><button class="btn" data-fab="unfold">Unfold…</button><button class="btn" data-fab="flat" aria-pressed="${!!p.flat}">${p.flat ? 'Show folded' : 'Show flat'}</button></div><div class="fb-list">`;
    base.forEach((a, i) => {
      const E = SM.edgeFrame(base, i), f = (p.flanges || []).find(x => x.edge === i), id = `fab-f${i}-`;
      const mk = (p.miters || []).findIndex(m => m && (m.edges || []).includes(i)), fk = f ? flangeKind(f) : '';
      const what = f ? (fk === 'profile' ? ` · sketched profile${f.hem ? ' + hem' : ''}` : fk === 'shape' ? ` · sketched wall${(n => n ? `, ${n} more wall${n > 1 ? 's' : ''} bent from it` : '')(kidCount(f))}${(f.holes || []).length ? `, ${f.holes.length} hole${f.holes.length > 1 ? 's' : ''}` : ''}` : ` · ${fmt(f.h)} ${f.up === false ? 'down' : 'up'} ${fmt(f.angle)}°${fk === 'jog' ? ' + jog' : ''}${f.hem ? ' + hem' : ''}`) : mk >= 0 ? ` · miter flange ${mk + 1}` : '';
      h += `<details class="fb-edge${f ? ' on' : ''}"${f && S.open === `${o.id}:${i}` ? ' open' : ''} data-edge="${i}"><summary><b>Edge ${i + 1}</b><span>${SIDE(E.n)}, ${fmt(E.L)} mm${what}</span>${mk >= 0 && !f ? '' : `<button data-fab="${f ? 'del' : 'add'}" data-e="${i}">${f ? 'Remove' : 'Add flange'}</button>`}</summary>`;
      if (f) h += `<div class="props"><label class="prop"><span>Kind</span><select id="fabs-fkind-${i}">${Object.entries(FKINDS).map(([k2, l]) => `<option value="${k2}"${k2 === fk ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        ${fk === 'profile' ? ptsField(`fabs-prof-${i}`, f.profile, 'Profile points u, w (mm): the middle of the sheet, corners as sharp corners, starting at the edge. The first leg against the base makes the first bend.') : fk === 'shape' ? ptsField(`fabs-shape-${i}`, f.shape, `Wall outline s, v (mm): s along the edge (0 to ${fmt(E.L)}), v up the wall from the bend. It starts and ends on the bend (v = 0).`) + num(id + 'angle', f.angle, 'Angle (°)')
          : num(id + 'h', f.h, 'Length (mm)') + num(id + 'angle', f.angle, 'Angle (°)')}
        ${fk === 'profile' ? '' : `<div class="prop"><span>Bend</span><div class="seg" role="group" aria-label="Bend direction"><button data-fab="up" data-e="${i}" aria-pressed="${f.up !== false}">Up</button><button data-fab="down" data-e="${i}" aria-pressed="${f.up === false}">Down</button></div></div>`}
        ${fk === 'jog' ? num(id + 'jat', f.jog.at, 'Jog at (mm up the flange)') + num(id + 'joff', f.jog.off, 'Jog offset (mm)') + num(id + 'jang', f.jog.angle || 90, 'Jog angle (°)') + `<div class="prop"><span>Jog steps</span><div class="seg" role="group" aria-label="Jog direction"><button data-fab="jout" data-e="${i}" aria-pressed="${f.jog.out !== false}">Out</button><button data-fab="jin" data-e="${i}" aria-pressed="${f.jog.out === false}">In</button></div></div>` : ''}
        ${fk === 'shape' ? '' : num(id + 'in0', f.in0 || 0, 'Set in at start (mm)') + num(id + 'in1', f.in1 || 0, 'Set in at end (mm)')}
        <label class="prop"><span>Relief</span><select id="fabs-relief-${i}"><option value="rect"${f.relief === 'rect' ? ' selected' : ''}>Rectangular</option><option value="round"${f.relief === 'round' ? ' selected' : ''}>Round</option><option value="none"${f.relief === 'none' ? ' selected' : ''}>None</option></select></label>
        ${fk === 'shape' ? '' : `<label class="prop"><span>Hem</span><select id="fabs-hem-${i}"><option value=""${!f.hem ? ' selected' : ''}>None</option><option value="closed"${f.hem === 'closed' ? ' selected' : ''}>Closed</option><option value="open"${f.hem === 'open' ? ' selected' : ''}>Open</option></select></label>
        ${f.hem ? num(id + 'hemLen', f.hemLen, 'Hem length (mm)') + (f.hem === 'open' ? num(id + 'hemGap', f.hemGap, 'Hem gap (mm)') : '') : ''}`}</div>`;
      h += '</details>';
    });
    h += `</div>${num('fab-rw', p.rw || 0, `Relief width (0 = t)`)}${num('fab-rd', p.rd || 0, `Relief depth (0 = R + t)`)}`;
    h += cornerProps(o, r) + miterProps(o);
    h += formProps(o);
    h += `<div class="prop"><span>Flat size</span><output>${fmt(r.flat.size[0])} × ${fmt(r.flat.size[1])} mm</output></div><div class="prop"><span>Blank mass</span><output>${fmt(r.flat.mass)} kg</output></div>`;
    h += r.warnings.map(w => `<p class="fb-warn">${esc(w)}</p>`).join('');
    return h;
  }
  // outlines this part can take its base (or frame paths) from: extrusions in this part, drawings in the workspace
  function sources(o) {
    const out = [];
    for (const x of H.objs()) if (x.kind === 'extrude' && x.params.loops.length) out.push({ label: `${x.name} (extrusion)`, loops: x.params.loops.map(L => ({ outer: L.outer, holes: L.holes || [] })), lines: [] });
    for (const d of drawings()) out.push(d);
    return out;
  }
  function drawings() {
    const out = [];
    let docs = []; try { docs = JSON.parse(localStorage.getItem('planform-docs')) || []; } catch (_) {}
    for (const d of docs) if (d && d.kind === 'drawing') {
      let doc = null; try { doc = JSON.parse(localStorage.getItem('planform-cad-v1-doc-' + d.id)); } catch (_) {}
      if (!doc || !Array.isArray(doc.ents)) continue;
      const skip = new Set((doc.layers || []).filter(l => /dim|constr|centre|center|hidden|text/i.test(l.name || '')).map(l => l.id));
      const loops = [], lines = [];
      for (const e of doc.ents) {
        if (skip.has(e.layer)) continue;
        if (e.t === 'line') lines.push([[e.a.x, e.a.y], [e.b.x, e.b.y]]);
        else if (e.t === 'poly' && e.pts && e.pts.length > 1) { const pts = e.pts.map(q => [q.x, q.y]); if (e.closed && pts.length > 2) loops.push(pts); else lines.push(pts); }
        else if (e.t === 'circle') loops.push(Array.from({ length: 32 }, (_, k) => [e.c.x + e.r * Math.cos(Math.PI * 2 * k / 32), e.c.y + e.r * Math.sin(Math.PI * 2 * k / 32)]));
      }
      // closed outlines: the largest is the outline, the ones inside it are holes
      const area = L => Math.abs(L.reduce((s, p, i) => { const q = L[(i + 1) % L.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
      loops.sort((a, b) => area(b) - area(a));
      const ls = loops.length ? [{ outer: loops[0], holes: loops.slice(1) }] : [];
      if (ls.length || lines.length) out.push({ label: `${d.name} (drawing)`, loops: ls, lines, allLoops: loops });
    }
    return out;
  }

  /* ---------- frames ---------- */
  function frameProps(o) {
    const p = o.params, r = frameRes(o), cur = FR.SECTIONS[p.profile] || FR.SECTIONS[FR.DEFAULTS.profile], fam = cur.family;
    let h = `<p class="sub">Frame members</p>
      <label class="prop"><span>Section</span><select id="fabs-fam">${FR.FAMILIES.map(f => `<option value="${f}"${f === fam ? ' selected' : ''}>${esc(FR.FAMILY_LABEL[f])}</option>`).join('')}</select></label>
      <label class="prop"><span>Size</span><select id="fabs-prof">${FR.byFamily(fam).map(s => `<option value="${esc(s.name)}"${s.name === cur.name ? ' selected' : ''}>${esc(s.name)} · ${s.mass} kg/m</option>`).join('')}</select></label>
      ${num('fab-rot', p.rot || 0, 'Rotation (°)')}${num('fab-ou', (p.off || [0, 0])[0], 'Offset across (mm)')}${num('fab-ov', (p.off || [0, 0])[1], 'Offset up (mm)')}
      <label class="prop"><span>Corners</span><select id="fabs-joint">${Object.entries(FR.JOINTS).map(([k, l]) => `<option value="${k}"${k === p.joint ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${num('fab-gap', p.gap || 0, 'Weld gap (mm)')}
      <label class="prop"><span>Welds</span><select id="fabs-weld">${Object.entries(FR.WELDS).map(([k, l]) => `<option value="${k}"${k === ((p.weld || {}).type || 'none') ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${(p.weld || {}).type === 'fillet' ? num('fab-wleg', (p.weld || {}).leg || 5, 'Fillet leg (mm)') : ''}
      ${num('fab-gus', p.gusset || 0, 'Corner gussets (mm, 0 = none)')}${p.gusset > 0 ? num('fab-gusT', p.gussetT || 6, 'Gusset thickness (mm)') : ''}
      ${num('fab-caps', p.caps || 0, 'End caps on open tubes (mm thick)')}
      <label class="prop"><span>Trim and extend ends</span><input type="checkbox" id="fabs-trim"${p.trim ? ' checked' : ''}></label>${p.trim ? num('fab-tmax', p.trimMax || 2000, 'Reach (mm)') : ''}`;
    h += `<p class="sub">Paths</p>`;
    (p.paths || []).forEach((path, i) => {
      h += `<details class="fb-edge on"${S.open === `${o.id}:p${i}` ? ' open' : ''} data-path="${i}"><summary><b>Path ${i + 1}</b><span>${path.pts.length} points${path.closed ? ', closed' : ''}${path.profile ? ' · ' + esc(path.profile) : ''}</span><button data-fab="pdel" data-p="${i}">Remove</button></summary><div class="props">
        <textarea class="fb-pts" id="fabs-pts-${i}" spellcheck="false" aria-label="Points of path ${i + 1}, one x, y, z per line">${path.pts.map(q => q.map(fmt).join(', ')).join('\n')}</textarea>
        <label class="prop"><span>Closed loop</span><input type="checkbox" id="fabs-closed-${i}"${path.closed ? ' checked' : ''}></label>
        <label class="prop"><span>Section</span><select id="fabs-pprof-${i}"><option value="">Same as the frame</option>${FR.FAMILIES.map(f => `<optgroup label="${esc(FR.FAMILY_LABEL[f])}">${FR.byFamily(f).map(s => `<option value="${esc(s.name)}"${s.name === path.profile ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>`).join('')}</select></label></div></details>`;
    });
    const srcs = sources(o);
    h += `<div class="fb-row"><button class="btn" data-fab="padd">Add path</button><select id="fabs-from" aria-label="Add paths from"><option value="">Paths from…</option>${srcs.map((s, i) => `<option value="${i}">${esc(s.label)}</option>`).join('')}</select></div>`;
    const corners = r.nodes.filter(n => n.count > 1 || n.tee);
    if (corners.length) {
      h += `<p class="sub">Joints</p><div class="fb-list">${corners.map(n => { const ov = (p.joints || {})[n.i] || {}; return `<div class="prop"><span>${n.tee ? 'Tee' : 'Corner'} at ${n.x.map(fmt).join(', ')}</span><div class="eacts"><select id="fabs-nj-${n.i}" aria-label="Joint type"><option value="">${esc(FR.JOINTS[p.joint])} (frame)</option>${Object.entries(FR.JOINTS).map(([k, l]) => `<option value="${k}"${ov.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select><select id="fabs-nw-${n.i}" aria-label="Weld at this joint"><option value="">${esc(FR.WELDS[(p.weld || {}).type || 'none'])} (frame)</option>${Object.entries(FR.WELDS).map(([k, l]) => `<option value="${k}"${ov.weld === k ? ' selected' : ''}>${l}</option>`).join('')}</select>${n.count > 1 ? `<button class="btn" data-fab="swap" data-n="${n.i}" title="Change which member runs through">Swap</button>` : ''}</div></div>`; }).join('')}</div>`;
    }
    const cl = FR.cutList(r);
    h += `<p class="sub">Cut list</p><table class="fb-cut"><thead><tr><th>Profile</th><th>Length</th><th>Ends</th><th>Qty</th><th>kg</th></tr></thead><tbody>${cl.rows.map(x => `<tr><td>${esc(x.profile)}</td><td class="n">${fmt(x.length)}</td><td>${esc(x.endA)} / ${esc(x.endB)}</td><td class="n">${x.qty}</td><td class="n">${fmt(x.total)}</td></tr>`).join('')}${cl.plates.map(x => `<tr><td>${esc(x.name)}</td><td></td><td></td><td class="n">${x.qty}</td><td class="n">${fmt(x.total)}</td></tr>`).join('')}${cl.welds.map(x => `<tr><td>${esc(x.name)}</td><td class="n">${fmt(x.length)}</td><td></td><td class="n">${x.count}</td><td class="n">${fmt(x.mass)}</td></tr>`).join('')}</tbody></table>
      <div class="prop"><span>Members · total length</span><output>${cl.count} · ${fmt(cl.length / 1000)} m</output></div><div class="prop"><span>Steel mass</span><output>${fmt(cl.mass)} kg</output></div>${cl.plates.length || cl.welds.length ? `<div class="prop"><span>With plates and welds</span><output>${fmt(cl.totalMass)} kg</output></div>` : ''}
      <div class="fb-row"><button class="btn" data-fab="csv">Cut list CSV</button>${window.PlanformPDF ? '<button class="btn" data-fab="cutpdf">Cut list PDF</button>' : ''}</div>`;
    if ((r.trimmed || []).length) h += `<p class="smsg">${r.trimmed.map(t => `Member ${t.member} ${t.by > 0 ? 'extended' : 'trimmed'} ${fmt(Math.abs(t.by))} mm to member ${t.to}`).join('; ')}.</p>`;
    h += r.warnings.map(w => `<p class="fb-warn">${esc(w)}</p>`).join('');
    return h;
  }

  const kidCount = f => (f.kids || []).reduce((n, k) => n + 1 + kidCount(k), 0);

  /* ---------- solid to sheet metal (planform-unfold.js) ---------- */
  const solidProps = o => o.std ? '' : `<div class="fb-row"><button class="btn" data-fab="unsolid" title="For a solid that is one folded sheet: even thickness, flat walls, straight bends. Makes a sheet-metal part with its flat pattern.">Convert to sheet metal…</button></div>`;
  function convertSolid(x, c = {}) {
    clearSpot(); const m = document.createElement('div'); m.className = 'fb-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Convert to sheet metal');
    const soup = H.partSoup(x), q = Object.assign({ r: null, k: 0, mat: 'crca', face: null }, c); let R = null;
    const row = (id, lab, v) => `<label class="prop"><span>${lab}</span><input data-c="${id}" inputmode="decimal" value="${v}"></label>`, s_ = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const draw = () => {
      R = UF.convert(soup, { face: q.face, r: q.r, k: q.k, mat: q.mat, triangulate });
      m.innerHTML = `<div class="sheet"><h3><span>Convert ${esc(x.name)} to sheet metal</span><button class="btn" data-x="close">Close</button></h3>
        ${R.ok ? `<div class="fig">${SM.toSVG(R.res)}</div><p class="smsg">${fmt(R.t)} mm sheet, ${s_(R.walls, 'wall')}, ${s_(R.bends, 'bend')}${R.rips.length ? `, ${s_(R.rips.length, 'corner')} cut open` : ''}. Flat ${fmt(R.res.flat.size[0])} × ${fmt(R.res.flat.size[1])} mm, K ${fmt(R.res.k)}, ${fmt(R.res.flat.mass)} kg. The outside size stays the same.</p>
          <p class="smsg">${!R.bends ? 'A flat plate: no bends.' : R.sharp ? `${R.sharp === R.bends ? 'The corners are sharp' : `${s_(R.sharp, 'corner')} ${R.sharp === 1 ? 'is' : 'are'} sharp`}, so they get the inside radius below.` : `The bends keep the radius they have${R.params.r ? ` (R ${fmt(R.params.r)})` : ''}.`} ${q.face ? 'The wall you picked stays flat.' : 'The largest wall stays flat; pick another if you like.'}</p>${R.notes.map(n => `<p class="fb-warn">${esc(n)}</p>`).join('')}`
        : `<p class="fb-warn" role="alert" style="font-size:13.5px">${esc(R.reason)}</p><p class="smsg">${R.at ? `At X ${fmt(R.at[0])}, Y ${fmt(R.at[1])}, Z ${fmt(R.at[2])}. ` : ''}Nothing was changed.</p>`}
        <div class="props">${row('r', 'Inside radius for sharp corners (mm)', q.r == null ? (R.ok ? fmt(R.t) : '') : fmt(q.r))}${row('k', 'K-factor (0 = from the material)', fmt(q.k))}
        <label class="prop"><span>Material</span><select data-c="mat">${Object.entries(SM.MATERIALS).map(([k, v]) => `<option value="${k}"${k === q.mat ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label></div>
        <div class="fb-row"><button class="btn primary" data-x="go"${R.ok ? '' : ' disabled'}>Convert</button><button class="btn" data-x="pick">Pick the fixed wall</button>${!R.ok && R.at ? '<button class="btn" data-x="spot">Show where</button>' : ''}</div></div>`;
    };
    draw(); document.body.appendChild(m);
    m.addEventListener('change', e => { const k = e.target.dataset.c; if (!k) return; const v = +e.target.value; if (k === 'mat') q.mat = e.target.value; else if (!Number.isFinite(v) || v < 0 || String(e.target.value).trim() === '') { if (k === 'r') q.r = null; } else q[k] = v; draw(); });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); m.remove(); } });
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-x]'), a = b ? b.dataset.x : e.target === m ? 'close' : ''; if (!a) return;
      if (a !== 'go' || R.ok) m.remove(); else return;
      if (a === 'pick') { S.conv = { id: x.id, c: q }; H.toast('Click the wall that stays flat. Esc cancels.'); }
      if (a === 'spot') spot(R.at);
      if (a !== 'go') return;
      const F = R.frame, M4 = new THREE.Matrix4().makeBasis(...[F.x, F.y, F.z].map(v => new THREE.Vector3(...v))), eu = new THREE.Euler().setFromRotationMatrix(M4), num6 = v => Math.round(v * 1e6) / 1e6 || 0;
      const place = { pos: F.o.map(num6), rot: [eu.x, eu.y, eu.z].map(v => num6(v * 180 / Math.PI)) }; H.pushUndo(); let o = q.target != null && H.byId(q.target);
      if (o) { o.params = R.params; o.ex = {}; Object.assign(o, place); } else o = H.addObj('sheet', Object.assign({ name: `${x.name} sheet`, color: x.color }, place), R.params);
      x.hidden = true; cache.clear(); H.refresh(); H.toast(`${x.name} is now ${o.name}, a ${fmt(R.t)} mm sheet part with ${s_(R.bends, 'bend')}. The solid is hidden, not deleted.`);
    });
  }
  function clearSpot() { if (S.spot) { H.scene.remove(S.spot); S.spot.geometry.dispose(); S.spot = null; H.requestRender(); } }
  function spot(p) { clearSpot(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); S.spot = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xd93025, size: 16, sizeAttenuation: false, depthTest: false })); S.spot.renderOrder = 5; H.scene.add(S.spot); H.requestRender(); H.toast('The red dot is where it stops being a sheet. Esc clears it.'); }

  function props(o) { return o.kind === 'sheet' ? sheetProps(o) : o.kind === 'frame' ? frameProps(o) : ''; }
  function badge(o) {
    if (o.kind === 'sheet') return `${fmt(o.params.t)} mm sheet`;
    if (o.kind === 'frame') { const r = frameRes(o); return `${r.members.length} members`; }
    return '';
  }
  const edit = (o, f) => { H.pushUndo(); f(o.params); cache.clear(); H.refresh(); };
  function onChange(e) {
    const t = e.target, o = H.cur(); if (!o || !t.id || !t.id.startsWith('fabs-')) return;
    const id = t.id.slice(5), v = t.value;
    if (o.kind === 'sheet') {
      if (id === 'mat') return edit(o, p => { p.mat = v; });
      if (id === 'addform' && v) return edit(o, p => { const b = SM.baseOutline(p), xs = b.map(q => q[0]), ys = b.map(q => q[1]); p.forms = (p.forms || []).concat([SM.newForm(v, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2)]); S.open = `${o.id}:m${p.forms.length - 1}`; });
      let lm = /^lo-(bottom|top)$/.exec(id);
      if (lm) return edit(o, p => { const cur = p.loft[lm[1]] || {}; p.loft[lm[1]] = v === 'circle' ? { shape: 'circle', dia: cur.dia || Math.min(cur.w || 100, cur.d || 100) } : { shape: 'rect', w: cur.w || cur.dia || 100, d: cur.d || cur.dia || 100 }; });
      if (id === 'solid' && v) {
        const x = H.byId(+v); if (!x) return;
        // a solid that is a folded sheet already is unfolded; a plain block becomes a tray round its outside
        if (!['box', 'extrude', 'prism'].includes(x.kind) || UF.convert(H.partSoup(x), { r: o.params.r, triangulate }).ok) return convertSolid(x, { target: o.id, r: o.params.r, k: o.params.k, mat: o.params.mat });
        let outline, hgt, holes = [];
        if (x.kind === 'box') { outline = [[-x.params.w / 2, -x.params.d / 2], [x.params.w / 2, -x.params.d / 2], [x.params.w / 2, x.params.d / 2], [-x.params.w / 2, x.params.d / 2]]; hgt = x.params.h; }
        else if (x.kind === 'prism') { const n = Math.max(3, x.params.sides | 0), R = x.params.dia / 2; outline = Array.from({ length: n }, (_, k) => [R * Math.sin(2 * Math.PI * k / n), -R * Math.cos(2 * Math.PI * k / n)]); hgt = x.params.h; }
        else { const L = x.params.loops[0]; outline = L.outer; holes = L.holes || []; hgt = x.params.h; }
        const conv = SM.fromSolid({ outline, h: hgt, holes }, { t: o.params.t, r: o.params.r, mat: o.params.mat, k: o.params.k });
        H.pushUndo(); o.params = conv.params; o.pos = x.pos.slice(); o.rot = x.rot.slice(); x.hidden = true; cache.clear(); H.refresh();
        H.toast(`${x.name} converted: a ${fmt(o.params.t)} mm tray with ${o.params.flanges.length} flanges, the same outside size. ${x.name} is hidden.${conv.warnings.length ? ' ' + conv.warnings.join(' ') : ''}`, !!conv.warnings.length);
        return;
      }
      let km = /^fkind-(\d+)$/.exec(id);
      if (km) return edit(o, p => {
        const f = p.flanges.find(x => x.edge === +km[1]); if (!f) return; S.open = `${o.id}:${km[1]}`;
        f.profile = null; f.shape = null; f.jog = null;
        const L = SM.edgeFrame(SM.baseOutline(p), f.edge).L;
        if (v === 'jog') f.jog = { at: Math.round(f.h / 3), off: Math.round(2 * (p.r + p.t / 2) + 2 * p.t), angle: 90, out: true };
        if (v === 'profile') f.profile = [[0, 0], [0, f.h || 25], [Math.max(10, Math.round((f.h || 25) / 2)), f.h || 25]];
        if (v === 'shape') { const a = Math.round(L * 0.1), b = Math.round(L * 0.9), hh = f.h || 25; f.shape = [[a, 0], [Math.round(L * 0.25), hh], [Math.round(L * 0.75), hh], [b, 0]]; }
      });
      if ((km = /^(prof|shape)-(\d+)$/.exec(id))) {
        const pts = readPts(v); if (!pts) { H.toast('Type at least two points, one u, v pair per line, in mm.', true); return H.refresh(false); }
        return edit(o, p => { const f = p.flanges.find(x => x.edge === +km[2]); if (f) f[km[1] === 'prof' ? 'profile' : 'shape'] = pts; S.open = `${o.id}:${km[2]}`; });
      }
      if (id === 'cr') return edit(o, p => { p.corner = Object.assign({ size: 0 }, p.corner, { type: v }); });
      if ((km = /^mie-(\d+)-(\d+)$/.exec(id))) return edit(o, p => { const M = p.miters[+km[1]], e = +km[2]; M.edges = t.checked ? [...new Set([...(M.edges || []), e])].sort((a, b) => a - b) : (M.edges || []).filter(x => x !== e); S.open = `${o.id}:mi${km[1]}`; });
      if ((km = /^miprof-(\d+)$/.exec(id))) return edit(o, p => { const M = p.miters[+km[1]]; M.profile = v ? [[0, 0], [0, M.h || 25]] : null; S.open = `${o.id}:mi${km[1]}`; });
      if ((km = /^mipts-(\d+)$/.exec(id))) {
        const pts = readPts(v); if (!pts) { H.toast('Type at least two points, one u, w pair per line, in mm.', true); return H.refresh(false); }
        return edit(o, p => { p.miters[+km[1]].profile = pts; S.open = `${o.id}:mi${km[1]}`; });
      }
      let m = /^(relief|hem)-(\d+)$/.exec(id);
      if (m) return edit(o, p => { const f = p.flanges.find(x => x.edge === +m[2]); if (f) f[m[1]] = v; S.open = `${o.id}:${m[2]}`; });
      if (id === 'base') {
        if (v === 'rect') return edit(o, p => { const b = SM.baseOutline(p); p.outline = null; p.holes = []; p.flanges = []; const xs = b.map(q => q[0]), ys = b.map(q => q[1]); p.w = Math.max(...xs) - Math.min(...xs); p.d = Math.max(...ys) - Math.min(...ys); });
        const s = sources(o)[+v]; if (!s || !s.loops.length) { H.toast('That has no closed outline to use as the base.', true); return H.refresh(false); }
        return edit(o, p => { p.outline = s.loops[0].outer.map(q => [q[0], q[1]]); p.holes = s.loops[0].holes.map(h => h.map(q => [q[0], q[1]])); p.flanges = []; H.toast(`Base taken from ${s.label}: ${p.outline.length} edges. Add flanges on its edges.`); });
      }
    }
    if (o.kind === 'frame') {
      if (id === 'fam') return edit(o, p => { p.profile = FR.byFamily(v)[Math.min(3, FR.byFamily(v).length - 1)].name; });
      if (id === 'prof') return edit(o, p => { p.profile = v; });
      if (id === 'joint') return edit(o, p => { p.joint = v; });
      if (id === 'weld') return edit(o, p => { p.weld = Object.assign({ leg: 5 }, p.weld, { type: v }); });
      if (id === 'trim') return edit(o, p => { p.trim = t.checked; });
      let wm = /^nw-(\d+)$/.exec(id);
      if (wm) return edit(o, p => { p.joints = Object.assign({}, p.joints); const j = Object.assign({}, p.joints[wm[1]]); if (v) j.weld = v; else delete j.weld; if (Object.keys(j).length) p.joints[wm[1]] = j; else delete p.joints[wm[1]]; });
      let m = /^pts-(\d+)$/.exec(id);
      if (m) {
        const pts = v.split(/\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[\s,;]+/).map(Number));
        if (pts.some(q => q.length < 2 || q.some(x => !Number.isFinite(x)))) { H.toast('Type one point per line: x, y, z in mm.', true); return H.refresh(false); }
        return edit(o, p => { p.paths[+m[1]].pts = pts.map(q => [q[0], q[1], q[2] || 0]); S.open = `${o.id}:p${m[1]}`; });
      }
      if ((m = /^closed-(\d+)$/.exec(id))) return edit(o, p => { p.paths[+m[1]].closed = t.checked; S.open = `${o.id}:p${m[1]}`; });
      if ((m = /^pprof-(\d+)$/.exec(id))) return edit(o, p => { if (v) p.paths[+m[1]].profile = v; else delete p.paths[+m[1]].profile; S.open = `${o.id}:p${m[1]}`; });
      if ((m = /^nj-(\d+)$/.exec(id))) return edit(o, p => { p.joints = Object.assign({}, p.joints); const j = Object.assign({}, p.joints[m[1]]); if (v) j.type = v; else delete j.type; if (Object.keys(j).length) p.joints[m[1]] = j; else delete p.joints[m[1]]; });
      if (id === 'from') {
        const s = sources(o)[+v]; if (!s) return;
        const paths = [...(s.allLoops || s.loops.map(L => L.outer)).map(L => ({ pts: L.map(q => [q[0], q[1], 0]), closed: true })), ...s.lines.map(L => ({ pts: L.map(q => [q[0], q[1], 0]), closed: false }))];
        if (!paths.length) { H.toast('That has no lines to place members on.', true); return H.refresh(false); }
        return edit(o, p => { p.paths = (p.paths || []).concat(paths); H.toast(`${paths.length} path${paths.length > 1 ? 's' : ''} added from ${s.label}.`); });
      }
    }
  }
  function onClick(e) {
    const b = e.target.closest('[data-fab]'), o = H.cur(); if (!b || !o) return;
    e.preventDefault();
    const a = b.dataset.fab, ei = +b.dataset.e;
    if (a === 'unsolid') return convertSolid(o);
    if (a === 'add') return edit(o, p => { p.flanges = (p.flanges || []).concat([SM.newFlange(ei, { h: Math.max(10, Math.round(5 * p.t + 10)) })]); S.open = `${o.id}:${ei}`; });
    if (a === 'del') return edit(o, p => { p.flanges = p.flanges.filter(f => f.edge !== ei); });
    if (a === 'up' || a === 'down') return edit(o, p => { const f = p.flanges.find(x => x.edge === ei); if (f) f.up = a === 'up'; S.open = `${o.id}:${ei}`; });
    if (a === 'flat') return edit(o, p => { p.flat = !p.flat; });
    if (a === 'jout' || a === 'jin') return edit(o, p => { const f = p.flanges.find(x => x.edge === ei); if (f && f.jog) f.jog.out = a === 'jout'; S.open = `${o.id}:${ei}`; });
    if (a === 'miadd') return edit(o, p => { const n = SM.baseOutline(p).length, used = new Set([...(p.flanges || []).map(f => f.edge), ...(p.miters || []).flatMap(m => m.edges || [])]); const edges = Array.from({ length: n }, (_, e) => e).filter(e => !used.has(e)); p.miters = (p.miters || []).concat([SM.newMiter(edges, { h: Math.max(10, Math.round(5 * p.t + 10)) })]); S.open = `${o.id}:mi${p.miters.length - 1}`; if (!edges.length) H.toast('Every edge already has a flange: tick the edges this miter flange runs along.'); });
    if (a === 'midel') return edit(o, p => { p.miters.splice(+b.dataset.i, 1); });
    if (a === 'miup' || a === 'midown') return edit(o, p => { p.miters[+b.dataset.i].up = a === 'miup'; S.open = `${o.id}:mi${b.dataset.i}`; });
    if (a === 'fmdel') return edit(o, p => { p.forms.splice(+b.dataset.i, 1); });
    if (a === 'fmup' || a === 'fmdown') return edit(o, p => { p.forms[+b.dataset.i].up = a === 'fmup'; S.open = `${o.id}:m${b.dataset.i}`; });
    if (a === 'loft') return edit(o, p => { p.loft = { bottom: { shape: 'rect', w: 300, d: 300 }, top: { shape: 'circle', dia: 150 }, h: 200, ox: 0, oy: 0, n: 48 }; p.flat = false; });
    if (a === 'unloft') return edit(o, p => { p.loft = null; });
    if (a === 'pick') { S.pick = S.pick === o.id ? null : o.id; updOverlay(); H.refresh(false); if (S.pick) H.toast('Click near an edge of the sheet to add or remove a flange there. Esc or Done picking ends.'); return; }
    if (a === 'unfold') return unfold(o);
    if (a === 'padd') return edit(o, p => { const last = (p.paths || []).slice(-1)[0], z = last ? Math.max(...last.pts.map(q => q[2])) + 500 : 0; p.paths = (p.paths || []).concat([{ pts: [[0, 0, z], [1000, 0, z]], closed: false }]); S.open = `${o.id}:p${p.paths.length - 1}`; });
    if (a === 'pdel') return edit(o, p => { p.paths.splice(+b.dataset.p, 1); p.joints = {}; });
    if (a === 'swap') return edit(o, p => { p.joints = Object.assign({}, p.joints); const j = Object.assign({}, p.joints[b.dataset.n]); j.swap = !j.swap; p.joints[b.dataset.n] = j; });
    if (a === 'cutpdf') { // the parts list as an A4 report (planform-pdf.js)
      const cl = FR.cutList(frameRes(o)), PDF = window.PlanformPDF, d = PDF.doc({ title: `${o.name} cut list` });
      const rows = [...cl.rows.map(x => [x.profile, fmt(x.length), `${x.endA} / ${x.endB}`, x.qty, fmt(x.total)]), ...cl.plates.map(x => [x.name, '', '', x.qty, fmt(x.total)]), ...cl.welds.map(x => [x.name, fmt(x.length), 'weld', x.count, fmt(x.mass)])];
      PDF.report(d, { title: `Cut list: ${o.name}`, subtitle: `${cl.count} members · ${fmt(cl.length / 1000)} m · ${fmt(cl.totalMass)} kg · ${new Date().toISOString().slice(0, 10)}`,
        blocks: [{ table: { cols: [{ label: 'Profile' }, { label: 'Length mm', w: 24, align: 'right' }, { label: 'Ends', w: 46 }, { label: 'Qty', w: 14, align: 'right' }, { label: 'kg', w: 20, align: 'right' }], rows, total: ['Total', fmt(cl.length), '', cl.count, fmt(cl.totalMass)] } }] });
      H.download(new Blob([d.bytes()], { type: 'application/pdf' }), H.safeName(o) + ' cut list.pdf'); H.toast(`Cut list PDF saved: ${rows.length} lines.`); return;
    }
    if (a === 'csv') { const cl = FR.cutList(frameRes(o)); H.download(new Blob([FR.toCSV(cl, `${o.name} cut list`)], { type: 'text/csv' }), H.safeName(o) + ' cut list.csv'); H.toast(`Cut list saved: ${cl.rows.length} lines, ${fmt(cl.mass)} kg.`); }
  }
  // keep a flange editor open while its fields change
  document.addEventListener('toggle', e => { const d = e.target; if (d.classList && d.classList.contains('fb-edge') && d.open) { const o = H.cur(); if (o) S.open = `${o.id}:${d.dataset.edge != null ? d.dataset.edge : d.dataset.form != null ? 'm' + d.dataset.form : d.dataset.miter != null ? 'mi' + d.dataset.miter : 'p' + d.dataset.path}`; } }, true);

  /* ---------- picking flange edges in the view ---------- */
  function updOverlay() {
    if (S.overlay) { H.scene.remove(S.overlay); S.overlay.geometry.dispose(); S.overlay = null; }
    const o = S.pick != null ? H.byId(S.pick) : null, root = o && H.roots.get(o.id);
    if (!o || !root || o.kind !== 'sheet') { S.pick = null; H.requestRender(); return; }
    const base = sheetRes(o).base, pts = [];
    base.forEach((a, i) => { const b = base[(i + 1) % base.length]; pts.push(a[0], a[1], o.params.t + 0.05, b[0], b[1], o.params.t + 0.05); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    S.overlay = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xe39b17, depthTest: false }));
    S.overlay.renderOrder = 3; root.updateMatrixWorld(true); S.overlay.matrixAutoUpdate = false; S.overlay.matrix.copy(root.userData.mesh.matrixWorld);
    H.scene.add(S.overlay); H.requestRender();
  }
  function click(e) {
    if (S.conv) { // the wall that stays flat
      const x = H.byId(S.conv.id), root = x && H.roots.get(x.id); if (!root) { S.conv = null; return false; }
      H.setRay(e); const hit = H.ray.intersectObject(root.userData.mesh, false)[0]; if (!hit) { H.toast(`Click a flat wall of ${x.name}, or press Esc.`, true); return true; }
      const c = S.conv.c; S.conv = null; c.face = { p: hit.point.toArray(), n: hit.face.normal.clone().transformDirection(root.userData.mesh.matrixWorld).toArray() }; convertSolid(x, c); return true;
    }
    if (S.pick == null) return false;
    if (H.selAllows && !H.selAllows('edge')) { H.toast(H.selRefusal('edge'), true); return true; } // the selection filter
    const o = H.byId(S.pick), root = o && H.roots.get(o.id); if (!root) { S.pick = null; updOverlay(); return false; }
    H.setRay(e); const hit = H.ray.intersectObject(root.userData.mesh, false)[0];
    if (!hit) { S.pick = null; updOverlay(); H.refresh(false); return false; }
    const lp = root.userData.mesh.worldToLocal(hit.point.clone()), base = sheetRes(o).base;
    let best = -1, bd = Infinity;
    base.forEach((a, i) => { const E = SM.edgeFrame(base, i), s = Math.max(0, Math.min(E.L, (lp.x - a[0]) * E.e[0] + (lp.y - a[1]) * E.e[1])), d = Math.hypot(lp.x - a[0] - E.e[0] * s, lp.y - a[1] - E.e[1] * s); if (d < bd) { bd = d; best = i; } });
    if (best < 0) return true;
    const had = (o.params.flanges || []).some(f => f.edge === best);
    edit(o, p => { p.flanges = had ? p.flanges.filter(f => f.edge !== best) : (p.flanges || []).concat([SM.newFlange(best, { h: Math.max(10, Math.round(5 * p.t + 10)) })]); S.open = `${o.id}:${best}`; });
    H.toast(had ? `Flange on edge ${best + 1} removed.` : `Flange added on edge ${best + 1}. Set its length and angle in Properties.`);
    updOverlay();
    return true;
  }
  function escape() { if (S.conv) { S.conv = null; H.toast('Cancelled.'); return true; } if (S.spot) { clearSpot(); return true; } if (S.pick == null) return false; S.pick = null; updOverlay(); H.refresh(false); return true; }

  /* ---------- unfold: the flat pattern, its bends, DXF and Make ---------- */
  function unfold(o) {
    const r = sheetRes(o), m = document.createElement('div'); m.className = 'fb-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Flat pattern');
    const rows = o.params.loft ? '' : r.flat.bends.map((b, i) => `<tr><td>${i + 1}</td><td>Edge ${b.wall ? b.wall.replace(/\./g, ' › ') : b.edge + 1}${b.kind === 'hem' ? ' hem' : b.kind === 'jog' ? ' jog' : ''}</td><td>${b.up ? 'Up' : 'Down'} ${fmt(b.angle)}°</td><td>R ${fmt(b.r)}</td><td>${fmt(b.allowance)} mm</td></tr>`).join('');
    m.innerHTML = `<div class="sheet"><h3><span>Flat pattern of ${esc(o.name)}</span><button class="btn" data-x="close">Close</button></h3>
      <div class="fig">${SM.toSVG(r)}</div>
      <p class="smsg">${fmt(r.flat.size[0])} × ${fmt(r.flat.size[1])} mm blank, ${fmt(r.t)} mm ${esc(SM.MATERIALS[r.mat] ? SM.MATERIALS[r.mat].label : '')}, K ${fmt(r.k)}, ${fmt(r.flat.mass)} kg. Green dashed lines bend up, red bend down.</p>
      ${(r.forms || []).length ? `<p class="smsg">${r.forms.map(f => `${esc(f.name)}: stretch ${fmt(f.stretch)} mm (${Math.round(f.strain * 100)}%)`).join(' · ')}. Slits are on the CUT layer, form outlines on FORM.</p>` : ''}
      ${o.params.loft ? `<p class="smsg">Developed by triangulation from ${r.loft.tris} triangles; roll or brake-press it in small steps. Sizes are of the sheet's middle surface.</p>` : rows ? `<table><thead><tr><th>#</th><th>Bend</th><th>Direction</th><th>Radius</th><th>Allowance</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="smsg">No bends yet: add a flange on an edge.</p>'}
      ${r.warnings.map(w => `<p class="fb-warn">${esc(w)}</p>`).join('')}
      <div class="fb-row"><button class="btn primary" data-x="dxf">DXF for cutting</button><button class="btn" data-x="laser">Laser / plasma in Make</button><button class="btn" data-x="cnc">CNC in Make</button></div></div>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.addEventListener('click', e => {
      if (e.target === m) return close();
      const b = e.target.closest('[data-x]'); if (!b) return;
      const x = b.dataset.x;
      if (x === 'close') return close();
      if (x === 'dxf') { H.download(new Blob([SM.toDXF(r, o.name)], { type: 'application/dxf' }), H.safeName(o) + ' flat.dxf'); H.toast('Flat pattern saved: CUT layer for the outline, BEND_UP and BEND_DOWN for the bend lines.'); return; }
      if (x === 'laser' || x === 'cnc') { close(); H.toMake(o, x); }
    });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    m.querySelector('[data-x="close"]').focus();
  }

  return { geom, props, solidProps, badge, fieldSet, onChange, onClick, click, escape, flatSoup, sheetRes, frameRes, state: S, unfold };
}
window.PlanformFabUI = { install };
})();
