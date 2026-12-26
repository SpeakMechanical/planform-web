// Planform Annotations: what goes on a drawing besides the views. Parts lists (BOM) with balloons, read from an
// assembly's parts list (planform-asm.js bom()); GD&T feature control frames and datum symbols (ISO 1101);
// weld symbols (ISO 2553, system A); surface texture symbols (ISO 1302); revision tables; and the same
// annotations carried onto the 3D model (MBD), placed from the views they sit on.
// Every builder returns Planform 2D entities (paper mm, y up) with a layer key: 'annot', 'bom' or 'sheet'.
// No dependencies: Planform loads it as window.PlanformAnnot, node's tests with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformAnnot = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const r3 = v => Math.round(v * 1000) / 1000;
const P = (x, y) => ({ x: r3(x), y: r3(y) });
const CW = 0.6;                                     // character width, as a share of text height (monospace)
const textW = (s, h) => String(s).length * CW * h;
const line = (a, b, layer) => ({ t: 'line', a: P(a.x, a.y), b: P(b.x, b.y), layer });
const rect = (x0, y0, x1, y1, layer) => ({ t: 'poly', pts: [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)], closed: true, layer });
const text = (x, y, s, h, layer) => ({ t: 'text', p: P(x, y), s: String(s), h, rot: 0, layer });
// text centred in a box
const textIn = (x0, y0, w, hBox, s, h, layer) => text(x0 + (w - textW(s, h)) / 2, y0 + (hBox - h) / 2 + 0.15 * h, s, h, layer);
// a solid arrowhead at tip, pointing from `from` to tip
function arrow(tip, from, layer, len = 3) {
  const dx = tip.x - from.x, dy = tip.y - from.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, w = len / 3.2;
  const b = { x: tip.x - ux * len, y: tip.y - uy * len }, loop = [P(tip.x, tip.y), P(b.x - uy * w, b.y + ux * w), P(b.x + uy * w, b.y - ux * w)];
  return [{ t: 'poly', pts: loop, closed: true, layer }, { t: 'hatch', loops: [loop], ang: Math.atan2(uy, ux), sp: 0.25, layer }];
}

/* ---------- tables ---------- */
// cols: [{ t: header, w }]; rows: arrays of cells. Header at the bottom, first row just above it, growing
// upwards (ISO 7573 parts lists sit on the title block this way). Returns entities and the height used.
// opts.top: y0 is the table's top edge, the header is at the top and rows run down (a table placed on the sheet)
function table(cols, rows, x0, y0, opts = {}) {
  const rh = opts.rowH || 7, h = opts.h || 2.5, layer = opts.layer || 'bom', ents = [];
  const W = cols.reduce((s, c) => s + c.w, 0), n = rows.length + 1;
  if (opts.top) y0 -= n * rh;
  const y1 = y0 + n * rh, rowY = i => opts.top ? y1 - (i + 1) * rh : y0 + i * rh;
  ents.push(rect(x0, y0, x0 + W, y1, layer));
  for (let i = 1; i < n; i++) ents.push(line({ x: x0, y: y0 + i * rh }, { x: x0 + W, y: y0 + i * rh }, layer));
  let x = x0; for (let j = 0; j < cols.length - 1; j++) { x += cols[j].w; ents.push(line({ x, y: y0 }, { x, y: y1 }, layer)); }
  const cell = (j, i, s) => { let cx = x0; for (let k = 0; k < j; k++) cx += cols[k].w; const fit = fitText(String(s), cols[j].w - 2, h); ents.push(cols[j].left ? text(cx + 1.2, rowY(i) + (rh - h) / 2 + 0.15 * h, fit, h, layer) : textIn(cx, rowY(i), cols[j].w, rh, fit, h, layer)); };
  cols.forEach((c, j) => cell(j, 0, c.t));
  rows.forEach((r, i) => r.forEach((s, j) => { if (s !== '' && s != null) cell(j, i + 1, s); }));
  return { ents, w: W, h: n * rh };
}
const fitText = (s, w, h) => { const n = Math.max(1, Math.floor(w / (CW * h))); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/* ---------- parts list and balloons ---------- */
const BOM_COLS = [{ t: 'Item', w: 12 }, { t: 'Part', w: 70, left: true }, { t: 'Qty', w: 12 }, { t: 'Material', w: 50, left: true }, { t: 'Mass (g)', w: 36 }];
// b: what planform-asm.js bom() returns ({ rows: [{ item, name, qty, material, unitMass, totalMass }] })
function bomTable(b, x0, y0, opts = {}) {
  const g = v => v ? (Math.round(v * 10) / 10).toString() : '';
  const rows = b.rows.map(r => [r.item, r.name, r.qty, r.material || '', g(r.totalMass)]);
  return table(BOM_COLS, rows, x0, y0, { layer: 'bom', top: opts.top });
}

/* ---------- hole tables, cut lists and weld lists ---------- */
const HOLE_COLS = [{ t: 'Tag', w: 16 }, { t: 'X', w: 24 }, { t: 'Y', w: 24 }, { t: 'Size', w: 116, left: true }];
const num2 = v => String(+(+v).toFixed(2));
// holes: [{ tag, x, y, size }] (planform-views.js holeTableData)
function holeTable(holes, x0, y0, opts = {}) {
  return table(HOLE_COLS, holes.map(h => [h.tag, num2(h.x), num2(h.y), h.size]), x0, y0, { layer: 'tables', top: opts.top });
}
const CUT_COLS = [{ t: 'Item', w: 12 }, { t: 'Profile', w: 50, left: true }, { t: 'Length', w: 24 }, { t: 'End cuts', w: 34 }, { t: 'Qty', w: 14 }, { t: 'kg each', w: 22 }, { t: 'kg', w: 24 }];
// cl: planform-frame.js cutList() (rows, plates) as frameCutList() hands it over
function cutListTable(cl, x0, y0, opts = {}) {
  const rows = cl.rows.map(r => [r.item, r.profile, num2(r.length), `${r.endA} / ${r.endB}`, r.qty, num2(r.each), num2(r.total)])
    .concat((cl.plates || []).map(p => [p.item, p.name, '', '', p.qty, num2(p.each), num2(p.total)]));
  return table(CUT_COLS, rows, x0, y0, { layer: 'tables', top: opts.top });
}
const WELD_COLS = [{ t: 'Weld', w: 92, left: true }, { t: 'Count', w: 20 }, { t: 'Length (mm)', w: 40 }, { t: 'kg', w: 28 }];
function weldListTable(cl, x0, y0, opts = {}) {
  return table(WELD_COLS, (cl.welds || []).map(w => [w.name, w.count, num2(w.length), num2(w.mass)]), x0, y0, { layer: 'tables', top: opts.top });
}
// the frames of a part (its saved objects, groups nested) as one cut list with a point on each item's first member
// for its balloon, in the part's coordinates. FR is planform-frame.js. Objects carry pos and rot (degrees, XYZ order).
function frameCutList(objs, FR) {
  const D = Math.PI / 180, all = { members: [], plates: [], welds: [] }, at = new Map();
  const rotXYZ = (r, p) => { // three.js Euler 'XYZ': R = Rx Ry Rz
    const [a, b, c] = r.map(x => (+x || 0) * D), [x0, y0, z0] = p;
    const x1 = x0 * Math.cos(c) - y0 * Math.sin(c), y1 = x0 * Math.sin(c) + y0 * Math.cos(c), z1 = z0;
    const x2 = x1 * Math.cos(b) + z1 * Math.sin(b), z2 = -x1 * Math.sin(b) + z1 * Math.cos(b), y2 = y1;
    return [x2, y2 * Math.cos(a) - z2 * Math.sin(a), y2 * Math.sin(a) + z2 * Math.cos(a)];
  };
  const walk = (list, chain) => {
    for (const o of list || []) {
      if (!o || o.hidden || o.hole) continue;
      const here = chain.concat([o]), place = p => here.slice().reverse().reduce((q, x) => { const r = rotXYZ(x.rot || [0, 0, 0], q); return [0, 1, 2].map(i => r[i] + ((x.pos || [0, 0, 0])[i] || 0)); }, p);
      if (o.kind === 'group') walk(o.children, here);
      if (o.kind !== 'frame' || !o.params) continue;
      const res = FR.build(o.params);
      for (const m of res.members) { const id = all.members.length + 1; all.members.push(Object.assign({}, m, { id })); at.set(id, place([0, 1, 2].map(i => (m.a[i] + m.b[i]) / 2))); }
      all.plates.push(...(res.plates || [])); all.welds.push(...(res.welds || []));
    }
  };
  walk(objs, []);
  if (!all.members.length) return null;
  const cl = FR.cutList(all);
  return { rows: cl.rows, plates: cl.plates, welds: cl.welds, count: cl.count, length: cl.length, mass: cl.totalMass,
    anchors: cl.rows.map(r => ({ item: r.item, p: at.get(r.members[0]) || null })) };
}
// items: [{ item, anchor: {x,y} }] in paper mm; box: the view they point into. Balloons go on a ring round the
// view, each in the direction of its anchor, pushed apart so they never overlap.
function balloons(items, box, opts = {}) {
  const r = opts.r || 5, ents = [], out = [];
  if (!items.length) return { ents, placed: out };
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2, R = Math.hypot(box.x1 - box.x0, box.y1 - box.y0) / 2 + r + 6;
  const list = items.map(it => ({ it, a: Math.atan2(it.anchor.y - cy, it.anchor.x - cx) })).sort((p, q) => p.a - q.a);
  const minA = (2 * r + 2) / R;
  // spread: sweep twice so the gap holds all the way round
  for (let pass = 0; pass < 3; pass++) for (let i = 1; i < list.length; i++) if (list[i].a - list[i - 1].a < minA) list[i].a = list[i - 1].a + minA;
  if (list.length > 1 && list[0].a + 2 * Math.PI - list[list.length - 1].a < minA) { const over = minA - (list[0].a + 2 * Math.PI - list[list.length - 1].a); list.forEach((x, i) => { x.a -= over * i / (list.length - 1); }); }
  for (const { it, a } of list) {
    const c = { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) }, an = it.anchor, d = Math.hypot(c.x - an.x, c.y - an.y) || 1;
    const edge = { x: c.x + (an.x - c.x) / d * r, y: c.y + (an.y - c.y) / d * r };
    ents.push({ t: 'circle', c: P(c.x, c.y), r, layer: 'annot' });
    ents.push(line(an, edge, 'annot'));
    ents.push({ t: 'circle', c: P(an.x, an.y), r: 0.6, layer: 'annot' });
    ents.push(textIn(c.x - r, c.y - r, 2 * r, 2 * r, it.item, 3.5, 'annot'));
    out.push({ item: it.item, c: P(c.x, c.y), anchor: P(an.x, an.y) });
  }
  return { ents, placed: out };
}

// an assembly ready to draw: comps [{ part, pose }], soups { partId: triangles in the part's own frame },
// info { partId: { name, density, material } }; A is planform-asm.js (its transformSoup, volume and bom).
// Returns the placed triangles, the parts list, and a point on each listed part for its balloon.
function assembly(comps, soups, info, A) {
  const placed = [], vol = {}, anchors = new Map(), tris = new Map(); let at = 0;
  for (const c of comps) {
    if (c.suppressed) continue;
    const S = soups[c.part]; if (!S || !S.length) continue;
    const W = A.transformSoup(S, c.pose || { p: [0, 0, 0], q: [0, 0, 0, 1] }); placed.push(W);
    // the triangles of each part's first instance in the soup, so its balloon can find a face of it that shows
    if (!tris.has(c.part)) tris.set(c.part, [at / 9, W.length / 9]); at += W.length;
    if (vol[c.part] == null) vol[c.part] = Math.abs(A.volume(S));
    if (!anchors.has(c.part)) { let x = 0, y = 0, z = 0; const n = W.length / 3; for (let i = 0; i < W.length; i += 3) { x += W[i]; y += W[i + 1]; z += W[i + 2]; } anchors.set(c.part, [x / n, y / n, z / n]); }
  }
  const parts = {}; for (const id of Object.keys(info)) parts[id] = Object.assign({ vol: vol[id] || 0 }, info[id]);
  const b = A.bom(comps, parts);
  let n = 0; for (const W of placed) n += W.length; const soup = new Float32Array(n); let o = 0; for (const W of placed) { soup.set(W, o); o += W.length; }
  return { soup, bom: { rows: b.rows, qty: b.qty, mass: b.mass, anchors: b.rows.map(r => ({ item: r.item, part: r.part, p: anchors.get(r.part) || null, tris: tris.get(r.part) || null })) } };
}

/* ---------- GD&T (ISO 1101) ---------- */
const GDT = {
  STR: { s: '⏤', name: 'Straightness', datums: false }, FLAT: { s: '⏥', name: 'Flatness', datums: false },
  CIRC: { s: '○', name: 'Roundness', datums: false }, CYL: { s: '⌭', name: 'Cylindricity', datums: false },
  PROF: { s: '⌒', name: 'Line profile' }, PROS: { s: '⌓', name: 'Surface profile' },
  PAR: { s: '∥', name: 'Parallelism', datums: true }, PERP: { s: '⊥', name: 'Perpendicularity', datums: true }, ANG: { s: '∠', name: 'Angularity', datums: true },
  POS: { s: '⌖', name: 'Position' }, CONC: { s: '◎', name: 'Concentricity', datums: true }, SYM: { s: '⌯', name: 'Symmetry', datums: true },
  RUN: { s: '↗', name: 'Circular run-out', datums: true }, TRUN: { s: '⌰', name: 'Total run-out', datums: true },
};
const MOD = { M: 'Ⓜ', L: 'Ⓛ' };
// 'POS Ø0.1 M A B C' -> { sym, tol, dia, mod, datums }
function parseFCF(str) {
  const tk = String(str).trim().toUpperCase().replace(/Ø\s*/g, 'Ø').split(/[\s,|]+/).filter(Boolean);
  const sym = tk.shift(); if (!GDT[sym]) throw new Error(`Start with a characteristic: ${Object.keys(GDT).join(', ')}.`);
  let t = tk.shift() || ''; const dia = /^(Ø|DIA)/.test(t); t = t.replace(/^(Ø|DIA)/, '');
  if (!/^\d*\.?\d+$/.test(t)) throw new Error('Give the tolerance as a number, such as 0.1 or Ø0.05.');
  let mod = ''; if (tk[0] === 'M' || tk[0] === 'L') mod = tk.shift();
  const datums = tk.filter(x => /^[A-Z]$/.test(x));
  if (datums.length !== tk.length) throw new Error('Datums are single letters, such as A B C.');
  if (datums.length > 3) throw new Error('A frame takes at most three datums.');
  if (GDT[sym].datums === false && datums.length) throw new Error(`${GDT[sym].name} is a form tolerance: it takes no datums.`);
  if (GDT[sym].datums === true && !datums.length) throw new Error(`${GDT[sym].name} needs a datum.`);
  return { sym, tol: t, dia, mod, datums };
}
const fcfText = f => [GDT[f.sym].s, `${f.dia ? 'Ø' : ''}${f.tol}${f.mod ? ' ' + MOD[f.mod] : ''}`, ...f.datums].join(' | ');
// a feature control frame with its left middle at `at`, and a leader with an arrow to `to` (optional)
function fcf(f, at, to) {
  const H = 7, h = 3.5, ents = [], cells = [GDT[f.sym].s, `${f.dia ? 'Ø' : ''}${f.tol}${f.mod ? MOD[f.mod] : ''}`, ...f.datums];
  let x = at.x; const y0 = at.y - H / 2;
  cells.forEach((s, i) => { const w = i === 0 ? 8 : i === 1 ? Math.max(12, textW(s, h) + 4) : 8; ents.push(rect(x, y0, x + w, y0 + H, 'annot')); ents.push(textIn(x, y0, w, H, s, h, 'annot')); x += w; });
  if (to) { ents.push(line(at, to, 'annot')); ents.push(...arrow(to, at, 'annot')); }
  return { ents, w: x - at.x, cells };
}
// a datum feature symbol: filled triangle on the feature at `at`, box with the letter at `box`
function datum(letter, at, box) {
  const ents = [], dx = box.x - at.x, dy = box.y - at.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  const tri = [P(at.x - uy * 1.8, at.y + ux * 1.8), P(at.x + uy * 1.8, at.y - ux * 1.8), P(at.x + ux * 3, at.y + uy * 3)];
  ents.push({ t: 'poly', pts: tri, closed: true, layer: 'annot' }, { t: 'hatch', loops: [tri], ang: 0, sp: 0.25, layer: 'annot' });
  const S = 7, c = { x: box.x + ux * S / 2, y: box.y + uy * S / 2 };
  ents.push(line({ x: at.x + ux * 3, y: at.y + uy * 3 }, box, 'annot'));
  ents.push(rect(c.x - S / 2, c.y - S / 2, c.x + S / 2, c.y + S / 2, 'annot'), textIn(c.x - S / 2, c.y - S / 2, S, S, letter, 3.5, 'annot'));
  return { ents };
}

/* ---------- welds (ISO 2553, system A) ---------- */
const WELDS = { FILLET: 'Fillet', I: 'Square butt', V: 'Single-V butt', BEVEL: 'Single-bevel butt', PLUG: 'Plug or slot', SPOT: 'Spot' };
// 'FILLET a5 100 ARROW ALL FIELD' -> { type, size, length, side: 'arrow' | 'other' | 'both', all, field }
function parseWeld(str) {
  const tk = String(str).trim().split(/\s+/).filter(Boolean); const w = { type: '', size: '', length: '', side: 'arrow', all: false, field: false };
  for (const t of tk) {
    const U = t.toUpperCase();
    if (WELDS[U] && !w.type) w.type = U;
    else if (U === 'ARROW' || U === 'OTHER' || U === 'BOTH') w.side = U.toLowerCase();
    else if (U === 'ALL') w.all = true; else if (U === 'FIELD') w.field = true;
    else if (!w.size && /^[azs]?\d*\.?\d+$/i.test(t)) w.size = t;
    else if (!w.length && /^[\d.×x()\s]+$/i.test(t)) w.length = t;
    else throw new Error(`Not understood: ${t}. Use a type (${Object.keys(WELDS).join(', ')}), a size such as a5, a length, ARROW, OTHER or BOTH, ALL, FIELD.`);
  }
  if (!w.type) throw new Error(`Start with a weld type: ${Object.keys(WELDS).join(', ')}.`);
  return w;
}
// the arrow points at `to` (the joint); the reference line starts at `at` and runs right
function weld(w, to, at) {
  const ents = [], L = 34, ref = { x: at.x, y: at.y }, end = { x: at.x + L, y: at.y }, gapD = 1.5;
  ents.push(line(to, ref, 'annot'), ...arrow(to, ref, 'annot'), line(ref, end, 'annot'));
  // the dashed identification line: below the solid one, except for symmetric (both sides) welds
  if (w.side !== 'both') ents.push(Object.assign(line({ x: ref.x, y: ref.y - gapD }, { x: end.x, y: end.y - gapD }, 'annot'), { dash: true }));
  const sx = ref.x + 14, sides = w.side === 'both' ? [1, -1] : w.side === 'arrow' ? [1] : [-1];
  for (const s of sides) {
    const yb = s > 0 ? ref.y : w.side === 'both' ? ref.y : ref.y - gapD, Y = k => yb + s * k;
    switch (w.type) {
      case 'FILLET': ents.push({ t: 'poly', pts: [P(sx - 2, Y(0)), P(sx + 2, Y(0)), P(sx - 2, Y(4))], closed: true, layer: 'annot' }); break;
      case 'I': ents.push(line({ x: sx - 1, y: Y(0) }, { x: sx - 1, y: Y(3) }, 'annot'), line({ x: sx + 1, y: Y(0) }, { x: sx + 1, y: Y(3) }, 'annot')); break;
      case 'V': ents.push({ t: 'poly', pts: [P(sx - 2.3, Y(4)), P(sx, Y(0)), P(sx + 2.3, Y(4))], closed: false, layer: 'annot' }); break;
      case 'BEVEL': ents.push(line({ x: sx - 1.5, y: Y(0) }, { x: sx - 1.5, y: Y(4) }, 'annot'), line({ x: sx - 1.5, y: Y(0) }, { x: sx + 2, y: Y(4) }, 'annot')); break;
      case 'PLUG': ents.push(rect(sx - 2, Math.min(Y(0), Y(2.5)), sx + 2, Math.max(Y(0), Y(2.5)), 'annot')); break;
      case 'SPOT': ents.push({ t: 'circle', c: P(sx, Y(2)), r: 2, layer: 'annot' }); break;
    }
    const ty = s > 0 ? yb + 0.6 : yb - 3.1;
    if (w.size) ents.push(text(sx - 3.5 - textW(w.size, 2.5), ty, w.size, 2.5, 'annot'));
    if (w.length) ents.push(text(sx + 3.5, ty, w.length, 2.5, 'annot'));
  }
  if (w.all) ents.push({ t: 'circle', c: P(ref.x, ref.y), r: 1.6, layer: 'annot' });
  if (w.field) { ents.push(line(ref, { x: ref.x, y: ref.y + 6 }, 'annot')); ents.push({ t: 'poly', pts: [P(ref.x, ref.y + 6), P(ref.x + 3.5, ref.y + 5), P(ref.x, ref.y + 4)], closed: true, layer: 'annot' }); }
  return { ents, sides };
}
const weldText = w => [WELDS[w.type], w.size, w.length, w.side !== 'arrow' ? w.side + ' side' : '', w.all ? 'all round' : '', w.field ? 'site weld' : ''].filter(Boolean).join(' ');

/* ---------- surface texture (ISO 1302) ---------- */
// 'Ra 1.6' (material removal allowed), 'Ra 0.8 REMOVE' (required), 'Rz 6.3 NOREMOVE' (not allowed)
function parseSurface(str) {
  const tk = String(str).trim().split(/\s+/).filter(Boolean); const o = { param: 'Ra', value: '', removal: 'any' };
  for (const t of tk) {
    const U = t.toUpperCase();
    if (/^R[AZQT]$/.test(U)) o.param = 'R' + U[1].toLowerCase();
    else if (U === 'REMOVE' || U === 'MACHINED') o.removal = 'required';
    else if (U === 'NOREMOVE' || U === 'NOMACHINE') o.removal = 'prohibited';
    else if (/^\d*\.?\d+$/.test(t)) o.value = t;
    else throw new Error(`Not understood: ${t}. Use such as Ra 1.6, REMOVE or NOREMOVE.`);
  }
  if (!o.value) throw new Error('Give a roughness value, such as Ra 1.6.');
  return o;
}
// the symbol's point touches the surface at `at`
function surface(o, at) {
  const ents = [], sh = 5, lh = 10, c60 = Math.cos(Math.PI / 3), s60 = Math.sin(Math.PI / 3);
  const S = { x: at.x - sh / s60 * c60, y: at.y + sh }, Lg = { x: at.x + lh / s60 * c60, y: at.y + lh };
  ents.push(line(at, S, 'annot'), line(at, Lg, 'annot'));
  if (o.removal === 'required') ents.push(line(S, { x: at.x + sh / s60 * c60, y: at.y + sh }, 'annot'));
  if (o.removal === 'prohibited') ents.push({ t: 'circle', c: P(at.x, at.y + sh * 0.62), r: sh * 0.36, layer: 'annot' });
  const lab = `${o.param} ${o.value}`, end = { x: Lg.x + Math.max(10, textW(lab, 2.5) + 2), y: Lg.y };
  ents.push(line(Lg, end, 'annot'), text(Lg.x + 1, Lg.y + 0.8, lab, 2.5, 'annot'));
  return { ents };
}
const surfaceText = o => `${o.param} ${o.value}${o.removal === 'required' ? ', machined' : o.removal === 'prohibited' ? ', no material removal' : ''}`;

/* ---------- revision table ---------- */
const REV_COLS = [{ t: 'Rev', w: 12 }, { t: 'Description', w: 98, left: true }, { t: 'Date', w: 30 }, { t: 'By', w: 40, left: true }];
function revTable(revs, x0, y0) {
  // latest at the top, nearest the header... ISO 7200 lists revisions upwards from the title block
  return table(REV_COLS, revs.map(r => [r.rev, r.desc, r.date || '', r.by || '']), x0, y0, { layer: 'sheet' });
}
const nextRev = revs => { const last = revs.length ? revs[revs.length - 1].rev : ''; if (!last) return 'A'; const n = last.charCodeAt(0) + 1; return String.fromCharCode(n === 73 || n === 79 ? n + 1 : n); }; // no I or O

/* ---------- MBD: the drawing's annotations on the 3D model ---------- */
// a paper point on view v -> model point on the view's front plane, lifted towards the viewer
function toModel(v, p, lift = 0) {
  let u = (p.x - v.ox) / v.s, w = (p.y - v.oy) / v.s;
  let du = 0, dw = 0; // every break before the point gives back the length it took out (planform-views.js unbreak)
  for (const b of v.breaks || []) { const sh = b.sh != null ? b.sh : b.b - b.a - b.g; if (b.axis === 'u' && u > b.a + b.g) du += sh; if (b.axis === 'v' && w > b.a + b.g) dw += sh; }
  u += du; w += dw;
  const B = v.basis, depth = (v.front || 0) + lift;
  return [0, 1, 2].map(i => r3(u * B.u[i] + w * B.v[i] - depth * B.d[i]));
}
// a dimension's text as Planform 2D shows it: its own label, else text before (pre) + value + text after (post)
const dimText = (e, v) => e.label != null && e.label !== '' ? String(e.label) : (e.pre || '') + v + (e.post || '');
function viewOf(list, p, pad = 6) { return list.find(v => v.basis && p.x >= v.x0 - pad && p.x <= v.x1 + pad && p.y >= v.y0 - pad && p.y <= v.y1 + pad) || null; }
// doc: a Planform 2D drawing with views (planform-views.js). Dimensions and annotations on the principal views
// become { kind, text, at (on the part), label (where the text goes), a, b (for lengths) } in model mm.
function pmiFromDrawing(doc, fmt = v => String(Math.round(v * 100) / 100)) {
  const meta = doc.views; if (!meta || !meta.list) return [];
  const list = meta.list.filter(v => v.basis && ['front', 'top', 'side', 'back', 'bottom'].includes(v.name)), out = [];
  for (const e of doc.ents) {
    if (e.t === 'dim') {
      const v = viewOf(list, e.a); if (!v || viewOf(list, e.b) !== v) continue;
      const a = toModel(v, e.a, 1), b = toModel(v, e.b, 1), L = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, n = Math.hypot(dx, dy) || 1, off = { x: (e.a.x + e.b.x) / 2 - dy / n * e.d, y: (e.a.y + e.b.y) / 2 + dx / n * e.d };
      out.push({ kind: 'dim', text: dimText(e, fmt(L)), a, b, at: a, label: toModel(v, off, 1), view: v.name });
    } else if (e.t === 'rdim') {
      const v = viewOf(list, e.c); if (!v) continue;
      out.push({ kind: 'dim', text: dimText(e, (e.dia ? 'Ø' : 'R') + fmt((e.dia ? 2 : 1) * e.r * (e.k || 1 / v.s))), at: toModel(v, { x: e.c.x + (e.p.x - e.c.x) / (Math.hypot(e.p.x - e.c.x, e.p.y - e.c.y) || 1) * e.r, y: e.c.y + (e.p.y - e.c.y) / (Math.hypot(e.p.x - e.c.x, e.p.y - e.c.y) || 1) * e.r }, 1), label: toModel(v, e.p, 1), view: v.name });
    } else if (e.annSpec) {
      const s = e.annSpec, v = viewOf(list, s.to || s.at); if (!v) continue;
      out.push({ kind: s.kind, text: s.text, at: toModel(v, s.to || s.at, 1), label: toModel(v, s.at, 1), view: v.name });
    }
  }
  return out;
}
// three.js objects for a PMI list: leaders and dimension lines, with text that faces the camera
function pmiGroup(THREE, list, opts = {}) {
  const g = new THREE.Group(); g.name = 'pmi';
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const it of list) for (const p of [it.at, it.label, it.a, it.b]) if (p) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
  const ext = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 100;
  const size = opts.size || Math.max(2, ext / 35), col = opts.color || '#16a08e', pos = [];
  for (const it of list) {
    if (it.a && it.b) pos.push(...it.a, ...it.b);
    pos.push(...it.at, ...it.label);
    const c = document.createElement('canvas'), x = c.getContext('2d'), px = 48;
    x.font = `${px}px "IBM Plex Mono", Consolas, monospace`; const w = Math.ceil(x.measureText(it.text).width) + 16;
    c.width = w; c.height = px + 16; x.font = `${px}px "IBM Plex Mono", Consolas, monospace`;
    x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = col; x.textBaseline = 'middle'; x.fillText(it.text, 8, c.height / 2);
    const tex = new THREE.CanvasTexture(c), sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sp.scale.set(size * c.width / c.height, size, 1); sp.position.set(...it.label); sp.renderOrder = 10; sp.userData.pmi = it; g.add(sp);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const ls = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: col, depthTest: false })); ls.renderOrder = 10; g.add(ls);
  return g;
}

return { arrow, table, bomTable, BOM_COLS, HOLE_COLS, holeTable, CUT_COLS, cutListTable, WELD_COLS, weldListTable, frameCutList, balloons, assembly, GDT, parseFCF, fcf, fcfText, datum, WELDS, parseWeld, weld, weldText,
  parseSurface, surface, surfaceText, revTable, nextRev, toModel, pmiFromDrawing, pmiGroup };
});
