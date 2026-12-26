// Planform Tools: the Route, Mould, Cost and Check panel of Planform 3D. It drives planform-route.js,
// planform-mould.js, planform-tooling.js, planform-cost.js and planform-check.js and shows their results as overlays in the
// scene (they are previews, not model objects, so nothing here changes the part). Planform 3D calls
// PlanformToolsUI.install(host) once; host gives it the scene and a few internals (see install below).
(function (root) {
'use strict';
const RT = root.PlanformRoute, MD = root.PlanformMould, CS = root.PlanformCost, CK = root.PlanformCheck, MK = root.PlanformMake, CAM = root.PlanformCAM, TL = root.PlanformTooling;

const CSS = `.tl-tabs{display:flex;gap:2px;margin-bottom:8px;border-bottom:1px solid var(--rule)}
.tl-tabs button{flex:1;border:0;background:none;padding:5px 2px;font-size:12.5px;color:var(--muted);cursor:pointer;border-bottom:2px solid transparent}
.tl-tabs button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--accent)}
.tl label.prop{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 0;font-size:12.5px}
.tl label.prop>span{color:var(--muted)}.tl select,.tl input[type=number],.tl input[type=text]{width:9.5em;font-size:12.5px;padding:2px 4px;border:1px solid var(--rule);border-radius:3px;background:var(--paper);color:var(--ink)}
.tl textarea{width:100%;box-sizing:border-box;font-family:var(--f-mono,monospace);font-size:11.5px;min-height:70px;border:1px solid var(--rule);border-radius:3px;background:var(--paper);color:var(--ink);padding:4px}
.tl table{width:100%;border-collapse:collapse;font-size:11.5px;margin-top:6px}.tl td,.tl th{padding:2px 3px;border-bottom:1px solid var(--rule);text-align:left}.tl td.n{text-align:right;font-variant-numeric:tabular-nums}
.tl .res{margin-top:8px}.tl .big{font-size:15px;font-weight:600}.tl .w{color:var(--warn)}.tl .e{color:var(--err)}.tl .ok{color:var(--ok)}
.tl .find{display:block;width:100%;text-align:left;border:1px solid var(--rule);background:var(--paper);border-radius:4px;padding:5px 7px;margin:4px 0;font-size:12px;cursor:pointer;color:var(--ink)}
.tl .find b{display:block;font-weight:600}.tl .find.error{border-left:3px solid var(--err)}.tl .find.warn{border-left:3px solid var(--warn)}.tl .find.ok{border-left:3px solid var(--ok)}
.tl .lg{display:flex;gap:10px;font-size:11.5px;margin-top:4px}.tl .lg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}`;

function install(h) {
  if (!RT || !MD || !CS || !CK) return null;
  const { THREE, esc, fmt } = h;
  const st = Object.assign({ tab: 'route', pts: '0,0,0\n400,0,0\n400,300,0\n400,300,200', std: 'IS1239', size: 'DN25', cls: 'M', sch: '40', od: 25, t: 2, mat: 'ms', mode: 'bent', radius: '', fs: '', fe: '',
    harness: 'J1: 0,0,0\nT: 300,0,0\nJ2: 300,400,0\nJ3: 600,0,0\nS1: J1-T\nS2: T-J2\nS3: T-J3\nW1: J1>J2 1.5 red\nW2: J1>J3 1.5 black\nW3: J2>J3 2.5 blue',
    pull: '+Z', minDraft: 1, shrink: 0.5, margin: 30, ejectD: 5, ejectN: 0, pinAngle: 18, gap: 0.1, gst: 18, inter: 'intra', shop: '', drawno: '', laser: 'auto', bends: 0, bsetups: 1, blen: 0, rules: 'general', minWall: '' }, load());
  function load() { try { return JSON.parse(localStorage.getItem('planform-tools-ui')) || {}; } catch (_) { return {}; } }
  const keep = () => { try { const s = Object.assign({}, st); delete s.res; localStorage.setItem('planform-tools-ui', JSON.stringify(s)); } catch (_) {} };
  const css = document.createElement('style'); css.textContent = CSS; document.head.appendChild(css);
  // the panel goes above Controls
  const sect = document.createElement('div'); sect.className = 'sect tl'; sect.id = 'tools-sect';
  sect.innerHTML = '<h2>Tools <span class="scount">route · mould · cost · check</span></h2><div class="tl-tabs" role="tablist"></div><div id="tl-body"></div>';
  const side = document.getElementById('side'), controls = [...side.querySelectorAll('.sect')].find(s => /Controls/.test(s.textContent)) || null;
  side.insertBefore(sect, controls);
  const body = sect.querySelector('#tl-body'), tabs = sect.querySelector('.tl-tabs');
  const TABS = { route: 'Route', mould: 'Mould', cost: 'Cost', check: 'Check' };
  let res = {};

  /* ---------- overlays ---------- */
  const overlay = new THREE.Group(); overlay.name = 'tools-overlay'; h.scene.add(overlay);
  const clear = () => { for (const c of [...overlay.children]) { overlay.remove(c); c.geometry && c.geometry.dispose(); } h.requestRender(); };
  const meshOf = (P, color, opts = {}) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from(P), 3));
    if (opts.colors) g.setAttribute('color', new THREE.Float32BufferAttribute(opts.colors, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: opts.colors ? 0xffffff : color, vertexColors: !!opts.colors, transparent: opts.opacity < 1, opacity: opts.opacity ?? 1, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: opts.over ? -2 : 1, polygonOffsetUnits: opts.over ? -2 : 1, depthWrite: !(opts.opacity < 1), roughness: 0.6 }));
    if (opts.offset) m.position.set(...opts.offset);
    m.renderOrder = opts.over ? 3 : 1; overlay.add(m); return m;
  };
  const linesOf = (polylines, color, closed) => {
    for (const L of polylines) {
      const g = new THREE.BufferGeometry().setFromPoints((closed ? L.concat([L[0]]) : L).map(p => new THREE.Vector3(...p)));
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, depthTest: false })); l.renderOrder = 5; overlay.add(l);
    }
  };

  /* ---------- the part's triangles ---------- */
  function soup(list) {
    const parts = (list || targets()).map(o => h.partSoup(o)), n = parts.reduce((s, p) => s + p.length, 0), P = new Float64Array(n);
    let k = 0; for (const p of parts) { P.set(p, k); k += p.length; } return P;
  }
  function targets() {
    const all = h.objs().filter(o => !o.hole && !o.hidden && h.roots.get(o.id));
    const picked = all.filter(o => h.sel.has(o.id));
    return picked.length ? picked : all;
  }
  const download = (text, name, type = 'text/csv') => h.download(new Blob([text], { type }), name);
  function stl(P, name) { // binary STL
    const n = P.length / 9, buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf); dv.setUint32(80, n, true);
    for (let t = 0; t < n; t++) { const o = 84 + 50 * t; for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + 4 * k, P[9 * t + k], true); }
    h.download(new Blob([buf], { type: 'model/stl' }), name);
  }

  /* ---------- helpers ---------- */
  const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label ?? v)}</option>`;
  const sel = (id, label, options, cur) => `<label class="prop"><span>${label}</span><select data-k="${id}">${options.map(o => Array.isArray(o) ? opt(o[0], cur, o[1]) : opt(o, cur)).join('')}</select></label>`;
  const num = (id, label, v, step = 'any') => `<label class="prop"><span>${label}</span><input type="number" step="${step}" data-k="${id}" value="${esc(v)}"></label>`;
  const msgs = r => (r.errors || []).map(e => `<p class="smsg err">${esc(e)}</p>`).join('') + (r.warnings || []).map(w => `<p class="smsg w">${esc(w)}</p>`).join('');
  const table = (rows, cols) => `<table><thead><tr>${cols.map(c => `<th>${esc(c[1])}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => { const v = r[c[0]]; return typeof v === 'number' ? `<td class="n">${fmt(v)}</td>` : `<td>${esc(v ?? '')}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
  const PULLS = { '+Z': [0, 0, 1], '−Z': [0, 0, -1], '+X': [1, 0, 0], '−X': [-1, 0, 0], '+Y': [0, 1, 0], '−Y': [0, -1, 0] };

  /* ---------- route ---------- */
  function routeSpec() { return st.std === 'IS1239' ? { std: 'IS1239', size: st.size, cls: st.cls } : st.std === 'ASME' ? { std: 'ASME', size: st.size, sch: st.sch } : { std: 'tube', od: +st.od, t: +st.t }; }
  function parsePts(text) { return text.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => { const v = l.split(/[\s,;]+/).map(Number); if (v.length < 3 || v.some(x => !Number.isFinite(x))) throw new Error(`"${l}" is not a point x, y, z`); return v.slice(0, 3); }); }
  function parseHarness(text) {
    const nodes = {}, segments = [], wires = [];
    for (const raw of text.split(/\n+/)) {
      const l = raw.trim(); if (!l) continue; let m;
      if ((m = /^(\w+)\s*:\s*(\w+)\s*>\s*(\w+)\s+([\d.]+)\s*(\w*)$/.exec(l))) wires.push({ id: m[1], from: m[2], to: m[3], gauge: +m[4], color: m[5] });
      else if ((m = /^(\w+)\s*:\s*(\w+)\s*-\s*(\w+)$/.exec(l))) segments.push({ id: m[1], a: m[2], b: m[3] });
      else if ((m = /^(\w+)\s*:\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)$/.exec(l))) nodes[m[1]] = [+m[2], +m[3], +m[4]];
      else throw new Error(`Harness line "${l}" is not a point (J1: x, y, z), a segment (S1: J1-J2) or a wire (W1: J1>J2 1.5 red)`);
    }
    return { nodes, segments, wires };
  }
  function renderRoute() {
    const sizes = st.std === 'IS1239' ? Object.keys(RT.IS1239) : st.std === 'ASME' ? Object.keys(RT.B3610) : [];
    if (sizes.length && !sizes.includes(st.size)) st.size = sizes[st.std === 'IS1239' ? 2 : 2];
    let html = `<p class="smsg">Points of the 3D sketch, one x, y, z per line (mm). Corners get bends.</p><textarea data-k="pts" aria-label="Route points">${esc(st.pts)}</textarea>
${sel('std', 'Standard', [['IS1239', 'IS 1239 pipe'], ['ASME', 'ASME B36.10 pipe'], ['tube', 'Tube (any size)']], st.std)}
${sizes.length ? sel('size', 'Size', sizes.map(s => [s, st.std === 'ASME' ? `NPS ${s}"` : s]), st.size) : num('od', 'Outside Ø', st.od) + num('t', 'Wall', st.t)}
${st.std === 'IS1239' ? sel('cls', 'Class', [['L', 'Light'], ['M', 'Medium'], ['H', 'Heavy']], st.cls) : st.std === 'ASME' ? sel('sch', 'Schedule', ['40', '80'], st.sch) : ''}
${sel('mat', 'Material', Object.entries(RT.MATERIALS).map(([k, m]) => [k, m.label]), st.mat)}
${sel('mode', 'Corners', [['bent', 'Bent from the tube'], ['fitted', 'Butt-weld elbows']], st.mode)}
${num('radius', 'Bend radius (blank: auto)', st.radius)}
${sel('fs', 'Start', [['', 'Plain end'], ['WN', 'Weld-neck flange'], ['SO', 'Slip-on flange']], st.fs)}${sel('fe', 'End', [['', 'Plain end'], ['WN', 'Weld-neck flange'], ['SO', 'Slip-on flange']], st.fe)}
<div class="sbtns"><button class="btn" data-a="route">Build route</button><button class="btn" data-a="clear">Clear</button></div>`;
    const r = res.route;
    if (r) html += `<div class="res"><div class="big">${fmt(r.length)} mm</div><p class="smsg">${esc(r.pipe.label)}, ${r.mode === 'bent' ? `bent at R${fmt(r.radius)}` : 'with elbows'}; ${r.bends.length} bend${r.bends.length === 1 ? '' : 's'} (${fmt(r.bendLength)} mm of arc); ${fmt(r.mass)} kg</p>${msgs(r)}
${r.mode === 'bent' && r.lra.length ? '<p class="sub">Bending table (LRA)</p>' + table(r.lra.map(x => ({ b: x.bend ?? 'end', L: x.length, R: x.rotation, A: x.angle })), [['b', 'Bend'], ['L', 'Feed mm'], ['R', 'Rotate °'], ['A', 'Bend °']]) : ''}
<p class="sub">Cut list</p>${table(RT.cutList(r), [['item', 'Item'], ['length', 'Length mm'], ['note', 'Note']])}
<p class="sub">Bill of materials</p>${table(RT.bom([r]), [['item', 'Item'], ['spec', 'Size'], ['qty', 'Qty'], ['unit', '']])}
<div class="sbtns"><button class="btn" data-a="routecsv">Cut list CSV</button><button class="btn" data-a="bomcsv">BOM CSV</button></div></div>`;
    html += `<p class="sub" style="margin-top:14px">Electrical harness</p><p class="smsg">Points <code>J1: x, y, z</code>, segments <code>S1: J1-J2</code>, wires <code>W1: J1>J2 1.5 red</code> (mm², IS 694).</p>
<textarea data-k="harness" aria-label="Harness">${esc(st.harness)}</textarea><div class="sbtns"><button class="btn" data-a="harness">Route harness</button></div>`;
    const hr = res.harness;
    if (hr) html += `<div class="res">${msgs(hr)}${table(hr.segments.map(s => ({ id: s.id, L: s.length, n: s.wires.length, d: s.diameter })), [['id', 'Segment'], ['L', 'Length'], ['n', 'Wires'], ['d', 'Bundle Ø']])}
<p class="sub">Wire cut list</p>${table(RT.cutList(hr), [['item', 'Wire'], ['spec', 'Size'], ['length', 'Cut mm']])}<div class="sbtns"><button class="btn" data-a="wirecsv">Wire list CSV</button></div></div>`;
    return html;
  }
  function buildRoute() {
    const r = RT.route({ points: parsePts(st.pts), spec: routeSpec(), material: st.mat, mode: st.mode, radius: st.radius === '' ? 0 : +st.radius, flanges: { start: st.fs || undefined, end: st.fe || undefined } });
    res.route = r; clear();
    meshOf(RT.sweep(r.path, r.pipe.od / 2, r.pipe.od / 2 - r.pipe.t, 24), 0x6f8fb0);
    linesOf([r.path], 0xd9730d);
    h.requestRender();
  }
  function buildHarness() {
    const hr = RT.harness(parseHarness(st.harness)); res.harness = hr; clear();
    for (const s of hr.segments) if (s.wires.length) meshOf(RT.sweep(s.pts, s.diameter / 2, 0, 12), 0x333333);
    h.requestRender();
  }

  /* ---------- mould ---------- */
  const KIND = { slider: 'Slider', lifter: 'Lifter' }, way = d => { const k = d.map(Math.abs), i = k.indexOf(Math.max(...k)); return k[i] > 0.999 ? (d[i] > 0 ? '+' : '−') + 'XYZ'[i] : `(${d.map(v => fmt(v)).join(', ')})`; };
  function renderMould() {
    let html = `${sel('pull', 'Pull direction', Object.keys(PULLS), st.pull)}${num('minDraft', 'Minimum draft °', st.minDraft)}
${sel('shrinkMat', 'Shrinkage of', [['', 'Custom'], ...Object.entries(MD.SHRINK).map(([k, v]) => [k, `${k.toUpperCase()} ${fmt(v * 100)} %`])], st.shrinkMat || '')}${num('shrink', 'Shrinkage %', st.shrink)}${num('margin', 'Block margin mm', st.margin)}
<div class="sbtns"><button class="btn" data-a="draft">Draft analysis</button><button class="btn" data-a="parting">Parting line</button>${TL ? '<button class="btn" data-a="under">Undercuts</button>' : ''}<button class="btn" data-a="split">Core &amp; cavity</button><button class="btn" data-a="clear">Clear</button></div>`;
    const d = res.draft, pl = res.parting, sp = res.split, un = res.under, t = res.tool, bs = res.base, pk = res.pockets;
    if (d) html += `<div class="res"><div class="lg"><span><i style="background:rgb(46,158,77)"></i>positive ${fmt(d.area.positive / 100)} cm²</span><span><i style="background:rgb(212,48,38)"></i>negative ${fmt(d.area.negative / 100)} cm²</span><span><i style="background:rgb(230,179,26)"></i>needs draft ${fmt(d.area.requires / 100)} cm²</span></div></div>`;
    if (pl) html += `<div class="res"><p class="smsg">Parting line ${fmt(pl.length)} mm in ${pl.loops.length} loop${pl.loops.length === 1 ? '' : 's'}${pl.flat ? `, flat at ${fmt(pl.height)} mm along the pull` : ''}.</p>${msgs(pl)}</div>`;
    if (un) html += `<div class="res" id="tl-under">${un.length ? `<p class="smsg">${un.length} undercut${un.length > 1 ? 's' : ''}, in red. The arrows show how to free ${un.length > 1 ? 'them' : 'it'}.</p>` + un.map((u, i) => `<button class="find ${u.stuck ? 'error' : 'warn'}" data-u="${i}"><b>Undercut ${u.id}</b>${u.actions.map(a => `${KIND[a.kind]} towards ${way(a.dir)}: ${fmt(a.depth)} mm deep, moves ${fmt(a.travel)} mm`).join('<br>') || 'Nothing straight frees it'}${u.note ? `<br>${esc(u.note)}` : ''}</button>`).join('') : '<p class="smsg ok">No undercuts: the two halves let go of every face.</p>'}</div>`;
    if (sp) html += `<div class="res"><p class="smsg">Block ${sp.block.hi.map((v, i) => fmt(v - sp.block.lo[i])).join(' × ')} mm, part ${fmt(sp.partVolume / 1000)} cm³ at ${fmt(sp.shrink * 100)} % shrinkage.</p>
${table([{ k: 'Cavity', v: sp.cavity.volume / 1000 }, { k: 'Core', v: sp.core.volume / 1000 }, { k: 'Core + cavity', v: (sp.core.volume + sp.cavity.volume) / 1000 }, { k: 'Block − part', v: (sp.block.volume - sp.partVolume) / 1000 }], [['k', ''], ['v', 'cm³']])}${msgs(sp)}
<div class="sbtns"><button class="btn" data-a="cavstl">Cavity STL</button><button class="btn" data-a="corestl">Core STL</button></div></div>`;
    if (TL) {
      html += `<p class="sub" style="margin-top:14px">Working mould</p><p class="smsg">Core and cavity with sliders, lifters and ejector pins, then the plates round them.</p>${num('ejectD', 'Ejector pin Ø mm', st.ejectD)}${num('ejectN', 'Pins (0: choose for me)', st.ejectN, 1)}${num('pinAngle', 'Angled pin °', st.pinAngle)}
<div class="sbtns"><button class="btn primary" data-a="tool">Build the mould</button>${t ? '<button class="btn" data-a="base">Add the mould base</button>' : ''}</div>`;
      if (t) html += `<div class="res" id="tl-tool"><p class="smsg">Block ${t.block.hi.map((v, i) => fmt(v - t.block.lo[i])).join(' × ')} mm, ejector stroke ${fmt(t.stroke)} mm${t.shutoffs ? `, ${t.shutoffs} opening${t.shutoffs > 1 ? 's' : ''} shut off` : ''}.</p>
${table([{ k: 'Cavity', v: fmt(t.cavity.volume / 1000) }, { k: 'Core', v: fmt(t.core.volume / 1000) }, ...t.sliders.map(q => ({ k: `Slider ${q.undercut}, ${way(q.dir)}`, v: fmt(q.volume / 1000), n: `moves ${fmt(q.travel)} mm${q.pin ? `, pin Ø${q.pin.d} at ${fmt(q.angle)}°, wedge ${fmt(q.heel)}°` : ''}` })), ...t.lifters.map(q => ({ k: `Lifter ${q.undercut}, ${way(q.dir)}`, v: fmt(q.volume / 1000), n: `moves ${fmt(q.travel)} mm, leans ${fmt(q.angle)}°` })), { k: `${t.pins.length} ejector pins`, v: '', n: `Ø${fmt(t.pins[0] ? t.pins[0].d : 0)} mm` }], [['k', ''], ['v', 'cm³'], ['n', '']])}${msgs(t)}${t.notes.map(n => `<p class="smsg">${esc(n)}</p>`).join('')}
<div class="sbtns"><button class="btn" data-a="toolstl">STL of each piece</button><button class="btn" data-a="toolparts">Add as parts</button></div></div>`;
      if (bs) html += `<div class="res" id="tl-base"><div class="big">${bs.size.map(v => fmt(v)).join(' × ')} mm</div><p class="smsg">General sizes, not a maker’s catalogue. Check them against the base you buy. No runner, gate or cooling is drawn.</p>${table(bs.bom, [['item', 'Item'], ['size', 'Size'], ['qty', 'Qty']])}${msgs(bs)}<div class="sbtns"><button class="btn" data-a="basecsv">Parts list CSV</button><button class="btn" data-a="basestl">STL of each piece</button></div></div>`;
      html += `<p class="sub" style="margin-top:14px">Electrodes</p><p class="smsg">Ribs and bosses leave pockets in the steel. The deep, narrow ones are burnt with an electrode.</p>${num('gap', 'Spark gap mm a side', st.gap)}<div class="sbtns"><button class="btn" data-a="pockets">Find pockets</button></div>`;
      if (pk) html += `<div class="res" id="tl-pockets">${pk.length ? pk.map((q, i) => `<button class="find ${q.spark ? 'warn' : 'ok'}" data-p="${i}"><b>${q.side === 'core' ? 'Core' : 'Cavity'} pocket ${q.id}</b>${fmt(q.depth)} mm deep, ${fmt(q.width)} mm wide: ${q.spark ? 'needs an electrode' : 'can be milled'}</button>`).join('') : '<p class="smsg">No pockets with a flat end.</p>'}</div>`;
      const e = res.electrode; if (e) html += `<div class="res" id="tl-elec"><p class="smsg">Electrode for pocket ${e.id}: ${e.size.map(v => fmt(v)).join(' × ')} mm, ${fmt(e.volume / 1000)} cm³, ${fmt(e.gap)} mm smaller all round.</p><div class="sbtns"><button class="btn" data-a="elecstl">Electrode STL</button><button class="btn" data-a="elecpart">Add as a part</button></div></div>`;
    }
    return html;
  }
  const arrow = (at, dir, len, color) => { const a = new THREE.ArrowHelper(new THREE.Vector3(...dir), new THREE.Vector3(...at), len, color, len * 0.3, len * 0.18); for (const m of [a.line, a.cone]) { m.material.depthTest = false; m.renderOrder = 6; } overlay.add(a); };
  const solid = () => { const P = soup(); if (!P.length) throw new Error('There is no solid to work on.'); return P; };
  const shrinkOf = () => (+st.shrink || 0) / 100, pullOf = () => PULLS[st.pull] || [0, 0, 1];
  const show = () => { if (h.fitTo) h.fitTo(overlay); h.requestRender(); }; // step back so all of it is in view
  function showTool() { // opened up: the cavity lifted off, the core dropped, sliders and lifters moved out
    const t = res.tool, pull = pullOf(), gap = (t.block.hi[2] - t.block.lo[2]) * 0.6, off = (d, k) => d.map(v => v * k), add = (a, b) => a.map((v, i) => v + b[i]); clear();
    meshOf(t.partTris, 0xd9730d);
    meshOf(t.cavity.tris, 0x5c9cff, { opacity: 0.45, offset: off(pull, gap) }); meshOf(t.core.tris, 0x45c486, { opacity: 0.45, offset: off(pull, -gap) });
    for (const q of t.sliders) { meshOf(q.tris, 0xb06bd6, { offset: off(q.dir, q.travel + 10) }); if (q.pinTris) meshOf(q.pinTris, 0x8a8f98, { offset: off(pull, gap) }); }
    for (const q of t.lifters) meshOf(q.tris, 0xd6b13b, { offset: add(off(pull, -gap), off(q.dir, q.travel)) });
    for (const q of t.pins) meshOf(q.tris, 0x8a8f98, { offset: off(pull, -gap) });
    show();
  }
  function showBase() {
    const b = res.base, t = res.tool, COL = { 'Guide pin': 0x8a8f98, 'Guide bush': 0xc79a3a, 'Return pin': 0x8a8f98, 'Ejector pin': 0xd9730d }; clear();
    for (const p of b.parts) meshOf(p.tris, p.kind === 'plate' ? 0x9fb2c8 : COL[p.name] || 0x565b63, p.kind === 'plate' ? { opacity: 0.35 } : {});
    meshOf(t.cavity.tris, 0x5c9cff, { opacity: 0.5 }); meshOf(t.core.tris, 0x45c486, { opacity: 0.5 }); for (const q of [...t.sliders, ...t.lifters]) meshOf(q.tris, 0xb06bd6); show();
  }
  function mould(kind) {
    const P = solid(), pull = pullOf(); clear();
    if (kind === 'draft') { const d = res.draft = MD.draft(P, pull, +st.minDraft || 1); meshOf(P, 0, { colors: d.colors, over: true }); }
    if (kind === 'parting') { const pl = res.parting = MD.partingLine(P, pull); linesOf(pl.loops.map(L => L.pts), 0xd9730d, true); const s = MD.partingSurface(P, pull, { margin: +st.margin || 20 }); meshOf(s.tris, 0x9b4dca, { opacity: 0.35 }); }
    if (kind === 'under') { res.under = TL.undercuts(P, pull); showUnder(-1); }
    if (kind === 'split') { // along the parting line where that closes up, else at a flat plane
      let sp; try { if (!TL) throw 0; sp = TL.build(P, pull, { shrink: shrinkOf(), margin: +st.margin || 20, eject: false, sides: false }); } catch (_) { sp = MD.split(P, pull, { shrink: shrinkOf(), margin: +st.margin || 20 }); }
      res.split = sp; const gap = (sp.block.hi[2] - sp.block.lo[2]) * 0.6, off = k => pull.map(v => v * k);
      meshOf(sp.cavity.tris, 0x5c9cff, { opacity: 0.55, offset: off(gap) }); meshOf(sp.core.tris, 0x45c486, { opacity: 0.55, offset: off(-gap) });
    }
    if (kind === 'tool') { res.base = null; res.tool = TL.build(P, pull, { shrink: shrinkOf(), margin: +st.margin || 30, ejectD: +st.ejectD || 5, ejectN: +st.ejectN || 0, pinAngle: Math.max(8, Math.min(25, +st.pinAngle || 18)) }); showTool(); }
    if (kind === 'base') { if (!res.tool) mould('tool'); res.base = TL.base(res.tool); showBase(); }
    if (kind === 'pockets') { res.pockets = TL.pockets(P, pull); res.electrode = null; for (const q of res.pockets) arrow(q.at.map((v, i) => v + q.dir[i] * 12), q.dir.map(v => -v), 11, q.spark ? 0xd93025 : 0x2e9e4d); }
    h.requestRender();
  }
  function showUnder(k) { clear(); res.under.forEach((u, i) => { if (k >= 0 && i !== k) return; meshOf(u.tris, 0xd93025, { over: true }); for (const a of u.actions) arrow(u.at, a.dir, Math.max(15, a.travel * 2.5), a.kind === 'slider' ? 0x9b4dca : 0xd6a100); }); h.requestRender(); }
  function electrode(i) { const q = res.pockets[i]; clear(); const e = res.electrode = Object.assign(TL.electrode(solid(), q, { shrink: shrinkOf(), gap: Math.max(0.01, +st.gap || 0.1) }), { id: q.id }); meshOf(e.tris, 0xc7743a); h.requestRender(); }
  const toolPieces = () => { const t = res.tool; return [['Cavity', t.cavity.tris, '#5c9cff'], ['Core', t.core.tris, '#45c486'], ...t.sliders.map((q, i) => [`Slider ${i + 1}`, q.tris, '#b06bd6']), ...t.lifters.map((q, i) => [`Lifter ${i + 1}`, q.tris, '#d6b13b'])]; };
  function zipStl(list, name) { // one binary STL each, in one zip file
    const seen = {}, files = list.map(([n, P]) => { seen[n] = (seen[n] || 0) + 1; return { name: `${n}${seen[n] > 1 ? ' ' + seen[n] : ''}.stl`.replace(/[\\/:*?"<>|]+/g, '_'), data: new Uint8Array(root.PlanformMesh.toSTL(P)) }; });
    h.download(new Blob([CAM.zipStored(files)], { type: 'application/zip' }), name);
  }

  /* ---------- cost ---------- */
  // The estimate itself is planform-dfm.js, the same as the live one in the Part section; here a laser or plasma toolpath gives the exact time.
  // Milling stays with the workshop figures: Make's toolpaths use a small machine's light cuts, which take several times as long.
  // Process, quantity, cutter, bends and shop rates are the shared store's (planform-dfm-ui.js); the material is the part's.
  const D = root.PlanformDFM, X = h.dfm, S = X && X.store, LSM = root.PlanformMaterials;
  let facts = { sig: '' }, paths = new Map();
  const partMat = () => X.material(), matLabel = () => partMat().label;
  const setMaterial = () => again();
  // something the estimate depends on changed: work it out again if that is quick, or ask for a new one
  function again() {
    const a = document.activeElement, at = a && body.contains(a) && (a.dataset.k || a.dataset.rate || a.dataset.setup || a.dataset.price), open = [...body.querySelectorAll('details')].map(d => d.open);
    if (res.cost) { try { const q = plan(); if (q.path && !paths.has(q.path)) delete res.cost; else cost(); } catch (_) { delete res.cost; } }
    if (st.tab !== 'cost') return; render(); body.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
    if (at) { const el = [...body.querySelectorAll('input,select')].find(x => [x.dataset.k, x.dataset.rate, x.dataset.setup, x.dataset.price].includes(at) && (!a.dataset.setup || x.dataset.setup)); if (el) el.focus(); }
  }
  function renderCost() {
    const P = S.part, shop = S.shop, m = partMat(), own = m.cost && m.key !== m.cost ? [{ key: m.key, label: m.label, std: m.std, rate: +shop.prices[m.key] || m.rate || (D.costMat(m, shop) || {}).rate, own: !!shop.prices[m.key] }] : [];
    const plist = own.concat(CS.prices(shop.prices)), sheet = targets().length === 1 && targets()[0].kind === 'sheet', now = P.process || (res.cost && res.cost.process) || '';
    let html = `<label class="prop df-by"><span>Material</span><select data-k="mat">${LSM.options(LSM.store(m), localStorage, esc)}</select></label>
${sel('process', 'Made by', [['', 'Automatic'], ...Object.entries(D.PROCESSES).map(([k, p]) => [k, p.label])], P.process)}${num('qty', 'Quantity', P.qty, 1)}
${!now || now === 'laser' ? sel('cutter', 'Cutter', [['laser', 'Laser'], ['plasma', 'Plasma']], P.cutter) + (sheet ? '<p class="smsg">Bends are counted from the part.</p>' : `${num('bends', 'Bends in a flat plate', P.bends, 1)}${P.bends > 0 ? num('bendSetups', 'Bend set-ups', P.bendSetups, 1) + num('bendLength', 'Longest bend line mm', P.bendLength || '') : ''}`) : ''}
${num('gst', 'GST %', st.gst)}${sel('inter', 'Supply', [['intra', 'Within the state (CGST + SGST)'], ['inter', 'To another state (IGST)']], st.inter)}
<details class="tl-prices"><summary>Shop rates (₹)</summary><table><tr><th>Machine</th><th>₹/hour</th><th>Set-up</th></tr>${Object.keys(CS.RATES).map(k => `<tr><td>${esc(CS.LABELS[k])}</td><td><input type="number" min="0" data-rate="${k}" value="${shop.rates[k] ?? CS.RATES[k]}" style="width:5em"${shop.rates[k] != null ? ' class="ok"' : ''}></td><td><input type="number" min="0" data-setup="${k}" value="${shop.setup[k] ?? CS.SETUP[k]}" style="width:5em"${shop.setup[k] != null ? ' class="ok"' : ''}></td></tr>`).join('')}</table>
<div class="sbtns"><button class="btn" data-a="resetrates">Reset to typical rates</button></div></details>
<details class="tl-prices"><summary>Material price list (₹/kg)</summary><table><tr><th>Grade</th><th>Standard</th><th>₹/kg</th></tr>${plist.map(x => `<tr><td>${esc(x.label)}</td><td>${esc(x.std || '')}</td><td><input type="number" min="0" step="0.5" data-price="${esc(x.key)}" value="${x.rate}" style="width:5.5em"${x.own ? ' class="ok"' : ''}></td></tr>`).join('')}</table>
<div class="sbtns"><button class="btn" data-a="resetprices">Reset to typical prices</button></div></details>
<div class="sbtns"><button class="btn" data-a="cost">Estimate cost</button></div>`;
    const e = res.cost;
    if (e) {
      const t = e.tax;
      html += `<div class="res"><div class="big">${CS.inr(e.unit)} per part</div><p class="smsg">${CS.inr(e.total)} for ${e.qty}, ${CS.dur(e.seconds)} machine time each. ${esc(D.PROCESSES[e.process].label)}, ${esc(matLabel())}.</p>
${table(e.lines.map(l => ({ item: l.item, detail: l.detail, amt: CS.inr(l.amount) })), [['item', ''], ['detail', ''], ['amt', '₹/part']])}
${t ? table([{ item: 'Taxable value', amt: CS.inr(t.taxable) }, ...(t.interState ? [{ item: `IGST ${CS.fmt(t.rate * 100)} %`, amt: CS.inr(t.igst) }] : [{ item: `CGST ${CS.fmt(t.rate * 50)} %`, amt: CS.inr(t.cgst) }, { item: `SGST ${CS.fmt(t.rate * 50)} %`, amt: CS.inr(t.sgst) }]), { item: 'Total with GST', amt: CS.inr(t.grand) }], [['item', 'Batch'], ['amt', '₹']]) : ''}
${(e.notes || []).map(n => `<p class="smsg">${esc(n)}</p>`).join('')}
${window.PlanformPDF ? `<label class="prop"><span>Job shop (for the RFQ)</span><input type="text" data-k="shop" value="${esc(st.shop || '')}"></label><label class="prop"><span>Drawing number</span><input type="text" data-k="drawno" value="${esc(st.drawno || '')}"></label>
<div class="sbtns"><button class="btn" data-a="costpdf">Cost report PDF</button><button class="btn primary" data-a="rfq">RFQ pack (.zip)</button></div>
<p class="smsg">The RFQ pack has the drawing as PDF, a STEP model when the desktop kernel is running, the DXF flat pattern of a plate or sheet-metal part, quantities and this estimate.</p>` : ''}</div>`;
    }
    return html;
  }
  // what is about to be costed: the solids, their facts, the process, and the toolpath it would need
  function plan() {
    const list = targets(); if (!list.length) throw new Error('There is no solid to cost.');
    const sig = X.sig(list), m = partMat(); if (facts.sig !== sig) { const p = X.part(list); if (!p) throw new Error('There is no solid to cost.'); facts = { sig, F: D.analyse(p) }; paths = new Map(); }
    const o = S.opts(m), first = D.classify(facts.F, o)[0], key = o.process || (first && first.key); if (!key) throw new Error(`Planform has no shop figures for ${m.label}.`);
    const no = D.refuses(key, m); if (no) throw new Error(no);
    return { list, F: facts.F, o, key, m, path: key === 'laser' ? `${o.cutter}|${m.key}` : '' };
  }
  function cost() {
    const { list, F, o, key, m, path } = plan(), cm = D.costMat(m, S.shop); let t = null;
    if (path && !paths.has(path)) {
      let job = null, note = '';
      try {
        const lz = F.laser(), th = F.sheet ? F.sheet.t : lz.info.thickness; if (th && lz.profile) job = CAM.laser(lz.profile, Object.assign(CAM.laserDefaults(cm, th, o.cutter), { cutter: o.cutter }));
        if (job && job.error) { note = job.error; job = null; }
      } catch (err) { job = null; note = `Toolpath failed (${err.message}): time estimated from the shape.`; }
      paths.set(path, { job, note });
    }
    t = paths.get(path) || {};
    const e = D.estimate(key, F, Object.assign(o, { job: t.job, gst: (+st.gst >= 0 ? +st.gst : 18) / 100, interState: st.inter === 'inter' })); if (e.none) throw new Error(e.none);
    if (t.note) e.notes.push(t.note);
    res.cost = Object.assign(e, { list, lz: key === 'laser' ? F.laser() : null });
  }
  /* ---------- reports and the RFQ pack (planform-pdf.js, planform-plot.js, planform-dxf.js, planform-pack.js) ---------- */
  const partName = () => { const l = res.cost && res.cost.list || targets(), t = (document.title || '').replace(/ [–-] .*$/, ''); return (l.length === 1 ? l[0].name : !/^Planform( 3D)?$/.test(t) && t) || 'Part'; };
  const today = () => new Date().toISOString().slice(0, 10);
  function costPdfBytes() {
    const PDF = root.PlanformPDF, e = res.cost, d = PDF.doc({ title: 'Cost estimate ' + partName() });
    PDF.report(d, CS.reportSpec(e, { part: partName(), drawing: st.drawno, date: today(), std: partMat().std, notes: e.notes })); return d.bytes();
  }
  // the part's drawing (front, top, side and iso views on an ISO sheet, planform-views.js) as a PDF page
  function drawingPdf(list) {
    const PV = root.PlanformViews, PL = root.PlanformPlot, PDF = root.PlanformPDF; if (!PV || !PL) return null;
    const doc = PV.makeDrawing(soup(list), { name: partName(), material: matLabel(), number: st.drawno || '', date: today() });
    const d = PDF.doc({ title: partName() }); PDF.drawing(d, PL.fromDrawing(doc)); return d.bytes();
  }
  // the flat pattern: a sheet-metal part unfolded (bend lines kept), or a flat plate's cut profile
  function flatDxf(list) {
    const PL = root.PlanformPlot, DX = root.PlanformDXF, SM = root.PlanformSheet; if (!PL || !DX) return null;
    if (list.length === 1 && list[0].kind === 'sheet' && SM) { try { return DX.write(PL.fromFlat(SM.build(list[0].params))); } catch (_) {} }
    const lz = res.cost && res.cost.lz; if (lz && lz.profile && lz.profile.length) return DX.write(PL.fromFlat(lz.profile));
    return null;
  }
  async function rfq() {
    const e = res.cost; if (!e) throw new Error('Estimate the cost first.');
    const list = e.list || targets(), name = partName();
    let step = null, why = '';
    if (api.extras && api.extras.step) { try { const r = await api.extras.step(); step = r && r.text; why = r && r.why || ''; } catch (err) { why = /fetch|network/i.test(err.message) ? 'the Planform server is not running; the desktop app starts it' : err.message; } }
    const pack = CS.rfq({ name, est: e, meta: { drawing: st.drawno, shop: st.shop, date: today() }, pdf: drawingPdf(list), dxf: flatDxf(list), step, stepWhy: why, estimatePdf: costPdfBytes() });
    if (!pack.zip) throw new Error('The zip writer (planform-pack.js) did not load.');
    h.download(new Blob([pack.zip], { type: 'application/zip' }), `${name.replace(/[\\/:*?"<>|]+/g, '_')} RFQ.zip`);
    h.toast(`RFQ pack saved: ${Object.keys(pack.files).length} files.${pack.missing.length ? ' Not included: ' + pack.missing.map(x => x.replace(/ \(.*$/, '')).join(', ') + ' (see README.txt).' : ''}`, false);
  }

  /* ---------- check ---------- */
  function renderCheck() {
    let html = `${sel('rules', 'Rule set', Object.entries(CK.RULESETS).map(([k, r]) => [k, r.label]), st.rules)}${num('minWall', 'Minimum wall mm (blank: rule set)', st.minWall)}
<div class="sbtns"><button class="btn" data-a="check">Run Design Checker</button><button class="btn" data-a="clear">Clear marks</button></div>`;
    const r = res.check;
    if (r) html += `<div class="res"><p class="smsg">${r.count.error} error${r.count.error === 1 ? '' : 's'}, ${r.count.warn} warning${r.count.warn === 1 ? '' : 's'}, ${r.count.ok} passed. Click a finding to select what it is about.</p>
${r.findings.map((f, i) => `<button class="find ${f.level}" data-f="${i}"><b>${esc(f.title)}</b>${esc(f.ruleLabel)}${f.detail ? ' · ' + esc(f.detail) : ''}</button>`).join('') || '<p class="smsg ok">Nothing to report.</p>'}</div>`;
    return html;
  }
  function summary() {
    const parts = [];
    for (const o of h.objs().filter(x => !x.hidden && !x.hole && h.roots.get(x.id))) {
      const p = { id: o.id, name: o.name, soup: h.partSoup(o), holes: [], sketches: [] };
      // holes: cylinders cut out of groups, and the round faces Part Design pockets and grooves leave
      const walk = (x, top) => { if (x.hole && x.kind === 'cyl') p.holes.push({ d: +h.val(x.params.dia), name: x.name, ref: { kind: 'part', id: top.id } }); for (const c of x.children || []) walk(c, top); };
      walk(o, o);
      if (o.kind === 'body' && h.bodyRun) {
        try {
          const run = h.bodyRun(o), feats = o.params.features, seen = new Set();
          for (const [name, m] of Object.entries(run.meta || {})) {
            const fid = name.split(/[:#]/)[0], f = feats.find(x => x.id === fid);
            if (!f || !/pocket|groove/.test(f.type) || m.kind !== 'cyl' || seen.has(fid + m.r)) continue;
            seen.add(fid + m.r); p.holes.push({ d: 2 * m.r, name: f.name, ref: { kind: 'feature', id: o.id, fid } });
          }
          for (const f of feats) { const R = run.results[f.id]; if (f.type === 'sketch' && R && R.sketch && !f.suppressed) p.sketches.push({ name: f.name, dof: R.sketch.dof, ok: R.ok, redundant: R.sketch.redundant, ref: { kind: 'feature', id: o.id, fid: f.id } }); }
        } catch (_) {}
      }
      parts.push(p);
    }
    return { parts };
  }
  function check() {
    const over = {}; if (st.minWall !== '' && +st.minWall > 0) over.minWall = { min: +st.minWall };
    res.check = CK.run(summary(), st.rules, over); clear();
  }
  function showFinding(f) {
    clear();
    if (f.ref && (f.ref.kind === 'part' || f.ref.kind === 'feature')) {
      if (f.ref.fid && h.focusFeature) h.focusFeature(f.ref.id, f.ref.fid); else h.select(f.ref.id);
      if (f.marks && f.marks.length) {
        const o = h.objs().find(x => x.id === f.ref.id), P = o && h.partSoup(o); if (!P) return;
        const out = []; for (const t of f.marks) for (let k = 0; k < 9; k++) out.push(P[9 * t + k]);
        meshOf(out, 0xd93025, { over: true, opacity: 0.85 });
      }
    }
    h.requestRender();
  }

  /* ---------- panel ---------- */
  function render() {
    tabs.innerHTML = Object.entries(TABS).map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${st.tab === k}">${l}</button>`).join('');
    try { body.innerHTML = { route: renderRoute, mould: renderMould, cost: renderCost, check: renderCheck }[st.tab](); }
    catch (err) { body.innerHTML = `<p class="smsg err">${esc(err.message)}</p>`; }
  }
  tabs.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; st.tab = b.dataset.tab; keep(); clear(); render(); });
  body.addEventListener('change', e => {
    const pk = e.target.dataset.price;
    if (pk) { const p = Object.assign({}, S.shop.prices), v = +e.target.value; if (v > 0 && v !== (CS.MATERIALS[pk] || {}).rate) p[pk] = v; else delete p[pk]; return S.setShop({ prices: p }); }
    const rk = e.target.dataset.rate || e.target.dataset.setup;
    if (rk) { const w = e.target.dataset.rate ? 'rates' : 'setup', T = w === 'rates' ? CS.RATES : CS.SETUP, p = Object.assign({}, S.shop[w]), v = parseFloat(e.target.value); if (v >= 0 && v !== T[rk]) p[rk] = v; else delete p[rk]; return S.setShop({ [w]: p }); }
    const k = e.target.dataset.k; if (!k) return; const v = parseFloat(e.target.value);
    if (k === 'mat') return X.setMaterial(e.target.value);
    if (k === 'process' || k === 'cutter') return S.setPart({ [k]: e.target.value });
    if (k === 'qty') return S.setPart({ qty: Math.max(1, Math.min(1e6, Math.round(v) || 1)) });
    if (k === 'bends' || k === 'bendSetups' || k === 'bendLength') return S.setPart({ [k]: Math.max(k === 'bendSetups' ? 1 : 0, k === 'bendLength' ? v || 0 : Math.round(v) || 0) });
    st[k] = e.target.value;
    if (k === 'shrinkMat' && MD.SHRINK[st.shrinkMat]) st.shrink = MD.SHRINK[st.shrinkMat] * 100;
    keep();
    if ((k === 'gst' || k === 'inter') && res.cost) { try { cost(); } catch (_) {} return render(); }
    if (e.target.tagName === 'SELECT') render();
  });
  body.addEventListener('input', e => { const k = e.target.dataset.k; if (k && e.target.tagName === 'TEXTAREA') { st[k] = e.target.value; keep(); } });
  body.addEventListener('click', e => {
    const u = e.target.closest('[data-u]'); if (u) return showUnder(+u.dataset.u);
    const pk = e.target.closest('[data-p]'); if (pk) { try { electrode(+pk.dataset.p); } catch (err) { return h.toast(err.message, true); } return render(); }
    const f = e.target.closest('[data-f]'); if (f) return showFinding(res.check.findings[+f.dataset.f]);
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    try {
      if (a === 'clear') { res = {}; clear(); }
      else if (a === 'route') buildRoute();
      else if (a === 'harness') buildHarness();
      else if (a === 'routecsv') return download(RT.csv(RT.cutList(res.route), ['item', 'spec', 'length', 'note']), 'route-cut-list.csv');
      else if (a === 'bomcsv') return download(RT.csv(RT.bom([res.route, res.harness].filter(Boolean)), ['item', 'spec', 'qty', 'unit']), 'route-bom.csv');
      else if (a === 'wirecsv') return download(RT.csv(RT.cutList(res.harness), ['item', 'spec', 'length', 'note']), 'harness-wire-list.csv');
      else if (['draft', 'parting', 'split', 'under', 'tool', 'base', 'pockets'].includes(a)) {
        if (['split', 'under', 'tool', 'base'].includes(a)) { b.disabled = true; b.textContent = 'Working…'; setTimeout(() => { try { mould(a); } catch (err) { h.toast(err.message, true); } render(); }, 30); return; }
        mould(a);
      }
      else if (a === 'toolstl') return zipStl([...toolPieces(), ...res.tool.pins.map(p => ['Ejector pin', p.tris])], 'mould pieces.zip');
      else if (a === 'basestl') return zipStl([...toolPieces(), ...res.base.parts.map(p => [p.name, p.tris])], 'mould base.zip');
      else if (a === 'toolparts') { h.addMeshes(toolPieces()); clear(); }
      else if (a === 'basecsv') return download(RT.csv(res.base.bom, ['item', 'size', 'qty']), 'mould-base-parts.csv');
      else if (a === 'elecstl') return stl(res.electrode.tris, `electrode-${res.electrode.id}.stl`);
      else if (a === 'elecpart') { h.addMeshes([[`Electrode ${res.electrode.id}`, res.electrode.tris, '#c7743a']]); clear(); }
      else if (a === 'cavstl') return stl(res.split.cavity.tris, 'cavity.stl');
      else if (a === 'corestl') return stl(res.split.core.tris, 'core.stl');
      else if (a === 'cost') cost();
      else if (a === 'resetprices') return S.setShop({ prices: {} });
      else if (a === 'resetrates') return S.setShop({ rates: {}, setup: {} });
      else if (a === 'costpdf') { if (!res.cost) cost(); return h.download(new Blob([costPdfBytes()], { type: 'application/pdf' }), `${partName().replace(/[\\/:*?"<>|]+/g, '_')} cost estimate.pdf`); }
      else if (a === 'rfq') { b.disabled = true; b.textContent = 'Packing…'; rfq().catch(err => h.toast(err.message, true)).finally(() => render()); return; }
      else if (a === 'check') check();
    } catch (err) { h.toast(err.message, true); return; }
    render();
  });
  // extras planform-3d.html adds after install: { step: async () => ({ text, why }) }
  if (S) S.sub(again);
  const showTab = tab => { st.tab = tab; keep(); clear(); render(); sect.scrollIntoView({ block: 'start' }); };
  const api = { render, clear, setMaterial, show: showTab, extras: null, get state() { return st; }, get results() { return res; }, run: { buildRoute, mould, cost, check, summary } };
  render();
  return api;
}
root.PlanformToolsUI = { install };
})(typeof self !== 'undefined' ? self : this);
