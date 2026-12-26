// Planform Plot: a Planform 2D drawing (layers + entities) turned into plain plotting primitives per layer, the
// one model both the PDF writer (planform-pdf.js) and the DXF writer (planform-dxf.js) draw from.
//
//   fromDrawing({ layers, ents, views? }, opts) -> plot
//   plot = { frame: { x0, y0, w, h }, sheet: 'A3' | null, bbox, layers: [{ name, color, lt, lw, vis, items }] }
//   items: { t: 'line', a, b } | { t: 'poly', pts, closed } | { t: 'circle', c, r } | { t: 'arc', c, r, a0, a1 }
//          | { t: 'spline', deg, knots, ctrl, pts } | { t: 'text', p, h, s, rot, align } | { t: 'solid', pts }
//          points are [x, y] in mm; an item may carry its own lw (hatch lines are narrower than their layer)
//
// Dimensions, radius dimensions and leaders are exploded the same way Planform 2D draws them (3.5 mm text,
// 3 mm filled arrowheads); hatches become their lines. Construction geometry and hidden layers are left out.
// Line weights follow ISO 128 line group 0.5: visible outlines and the sheet frame wide (0.5 mm), everything
// else narrow (0.25 mm); a layer's own lw wins.
// No dependencies besides planform-sketch.js for B-splines (optional): window.PlanformPlot, or require().
(function (root, factory) {
  const SK = typeof module === 'object' && module.exports ? (() => { try { return require('./planform-sketch.js'); } catch (_) { return null; } })() : root.PlanformSketch;
  const DR = typeof module === 'object' && module.exports ? (() => { try { return require('./planform-draft.js'); } catch (_) { return null; } })() : root.PlanformDraft;
  const m = factory(SK, DR);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPlot = m;
})(typeof self !== 'undefined' ? self : this, function (SK, DR) {
'use strict';

const SHEETS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
const WEIGHTS = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2];   // ISO 128-20 line widths, mm
const DIM_H = 3.5, DIM_AR = 3, TAU = 2 * Math.PI, D2R = Math.PI / 180;

// ISO 128 weight for a layer by its name and linetype
function isoWeight(l) {
  if (l && +l.lw > 0) return +l.lw;
  const nm = String((l && l.name) || '').toLowerCase();
  if (/^(0|outline|outlines|visible|visible edges|cut|profile)$/.test(nm)) return 0.5;
  if (/^(sheet|frame|border)$/.test(nm)) return 0.5;
  if (l && (l.lt === 'hidden' || l.lt === 'center' || l.lt === 'phantom')) return 0.25;
  if (/dim|annot|note|label|hatch|text|parts list|bom|center|centre|hidden|external|bend/.test(nm)) return 0.25;
  return 0.35;
}

const P = (x, y) => ({ x, y });
const A = p => [p.x, p.y];
const mid = (a, b) => P((a.x + b.x) / 2, (a.y + b.y) / 2);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const normA = a => { a %= TAU; return a < 0 ? a + TAU : a; };
const fmt = v => { const r = Math.round(v * 100) / 100; return String(Object.is(r, -0) ? 0 : r); };

/* ---------- the same geometry Planform 2D draws (planform-cad.html) ---------- */
// a dimension's text: its own label if it has one, else the measured value with any text before (pre, such as
// '4× ') and after it (post, such as ' THRU')
const dimText = (e, v) => e.label != null && e.label !== '' ? String(e.label) : (e.pre || '') + v + (e.post || '');
function dimGeom(e) {
  const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, L = Math.hypot(dx, dy) || 1e-9;
  const u = P(dx / L, dy / L), n = P(-u.y, u.x), sg = e.d >= 0 ? 1 : -1;
  const off = (p, k) => P(p.x + n.x * k, p.y + n.y * k);
  const p1 = off(e.a, e.d), p2 = off(e.b, e.d);
  let ang = Math.atan2(u.y, u.x);
  if (ang > Math.PI / 2 + 1e-6) ang -= Math.PI; else if (ang <= -Math.PI / 2 + 1e-6) ang += Math.PI;
  const up = P(-Math.sin(ang), Math.cos(ang)), m = mid(p1, p2);
  return { u, L, p1, p2, ang, e1: [off(e.a, sg * 1.5), off(p1, sg * 2)], e2: [off(e.b, sg * 1.5), off(p2, sg * 2)],
    tp: P(m.x + up.x * 0.9, m.y + up.y * 0.9), label: dimText(e, fmt(L * (e.k || 1))) };
}
function rdimGeom(e) {
  const d = dist(e.p, e.c), u = d > 1e-9 ? P((e.p.x - e.c.x) / d, (e.p.y - e.c.y) / d) : P(1, 0);
  const q = P(e.c.x + u.x * e.r, e.c.y + u.y * e.r), q2 = P(e.c.x - u.x * e.r, e.c.y - u.y * e.r);
  const s = e.dia ? q2 : e.c, end = d > e.r ? e.p : q;
  const label = dimText(e, (e.dia ? 'Ø' : 'R') + fmt((e.dia ? 2 * e.r : e.r) * (e.k || 1))), right = u.x >= 0;
  return { u, q, q2, s, end, label, tp: P(end.x + (right ? 1 : -1), end.y + 0.6), align: right ? 'left' : 'right' };
}
function leaderGeom(e) {
  const [a, b] = e.pts, right = b.x >= a.x, land = P(b.x + (right ? 3 : -3), b.y);
  return { land, tp: P(land.x + (right ? 1 : -1), land.y - e.h * 0.35), align: right ? 'left' : 'right' };
}
function hatchSegs(e) {
  const c = Math.cos(e.ang || 0), s = Math.sin(e.ang || 0);
  const R = p => P(p.x * c + p.y * s, -p.x * s + p.y * c), Ri = p => P(p.x * c - p.y * s, p.x * s + p.y * c);
  const loops = e.loops.map(L => L.map(R)); let y0 = Infinity, y1 = -Infinity;
  for (const L of loops) for (const p of L) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const out = []; if (!(e.sp > 0) || (y1 - y0) / e.sp > 5000) return out;
  for (let y = Math.ceil(y0 / e.sp) * e.sp; y <= y1; y += e.sp) {
    const xs = [];
    for (const L of loops) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)); }
    xs.sort((m, k) => m - k);
    for (let k = 0; k + 1 < xs.length; k += 2) out.push([Ri(P(xs[k], y)), Ri(P(xs[k + 1], y))]);
  }
  return out;
}
const arrow = (tip, ux, uy) => {
  const b = P(tip.x + ux * DIM_AR, tip.y + uy * DIM_AR), w = DIM_AR / 3.2;
  return { t: 'solid', pts: [A(tip), [b.x - uy * w, b.y + ux * w], [b.x + uy * w, b.y - ux * w]] };
};

/* ---------- entities -> items ---------- */
function items(e, ctx = {}) {
  const dx = draftItems(e, ctx); if (dx) return dx;
  switch (e.t) {
    case 'line': return [{ t: 'line', a: A(e.a), b: A(e.b) }];
    case 'circle': return [{ t: 'circle', c: A(e.c), r: e.r }];
    case 'arc': return [{ t: 'arc', c: A(e.c), r: e.r, a0: normA(e.a0), a1: normA(e.a1) }];
    case 'poly': return [{ t: 'poly', pts: e.pts.map(A), closed: !!e.closed }];
    case 'text': return [{ t: 'text', p: A(e.p), h: e.h || 3.5, s: String(e.s), rot: e.rot || 0, align: e.align || 'left' }];
    case 'spline': {
      const deg = SK ? SK.splineDeg(e) : Math.min(3, e.ctrl.length - 1), knots = SK ? SK.splineKnots(e) : null;
      const pts = SK ? SK.sampleSpline(e, 24).map(A) : e.ctrl.map(A);
      return [{ t: 'spline', deg, knots, ctrl: e.ctrl.map(A), pts }];
    }
    case 'dim': {
      const d = dimGeom(e);
      return [{ t: 'line', a: A(d.e1[0]), b: A(d.e1[1]), solid: true }, { t: 'line', a: A(d.e2[0]), b: A(d.e2[1]), solid: true }, { t: 'line', a: A(d.p1), b: A(d.p2), solid: true },
        arrow(d.p1, d.u.x, d.u.y), arrow(d.p2, -d.u.x, -d.u.y), { t: 'text', p: A(d.tp), h: DIM_H, s: d.label, rot: d.ang, align: 'center' }];
    }
    case 'rdim': {
      const d = rdimGeom(e), out = [{ t: 'line', a: A(d.s), b: A(d.end), solid: true }, arrow(d.q, -d.u.x, -d.u.y)];
      if (e.dia) out.push(arrow(d.q2, d.u.x, d.u.y));
      out.push({ t: 'text', p: A(d.tp), h: DIM_H, s: d.label, rot: 0, align: d.align });
      return out;
    }
    case 'leader': {
      const d = leaderGeom(e), [a, b] = e.pts, L = dist(a, b) || 1;
      return [{ t: 'poly', pts: [A(a), A(b), A(d.land)], closed: false, solid: true }, arrow(a, (b.x - a.x) / L, (b.y - a.y) / L),
        { t: 'text', p: A(d.tp), h: e.h || 3.5, s: String(e.s), rot: 0, align: d.align }];
    }
    case 'hatch': return hatchSegs(e).map(([a, b]) => ({ t: 'line', a: A(a), b: A(b), lw: 0.18, solid: true }));
  }
  return [];
}

function itemPts(it) {
  switch (it.t) {
    case 'line': return [it.a, it.b];
    case 'poly': case 'solid': return it.tess || it.pts;
    case 'spline': case 'ellipse': return it.pts;
    case 'insert': return [it.p];
    case 'circle': case 'arc': case 'dot': return [[it.c[0] - it.r, it.c[1] - it.r], [it.c[0] + it.r, it.c[1] + it.r]];
    case 'text': { const w = it.s.length * 0.6 * it.h; return [it.p, [it.p[0] + (it.align === 'right' ? -w : w), it.p[1] + it.h]]; }
  }
  return [];
}

// the smallest ISO sheet (landscape) that holds w × h with a 10 mm margin, or null
function fitSheet(w, h) {
  for (const k of ['A4', 'A3', 'A2', 'A1', 'A0']) { const [W, H] = SHEETS[k]; if (w + 20 <= W && h + 20 <= H) return k; }
  return null;
}

// doc: { layers, ents, views?: { sheet } }  opts: { sheet: 'A3' | 'fit' | 'extents', keep(e) }
// A drawing made from a part (views.sheet) is drawn in paper mm already: the frame is its sheet. A loose drawing
// is drawn at 1:1 in model mm: it is centred on the smallest sheet it fits ('fit', the default) or cropped to
// its extents plus 5 mm ('extents', or when it is bigger than A0).
function fromDrawing(doc, opts = {}) {
  const lmap = new Map(), out = [];
  for (const l of doc.layers || []) { const L = { id: l.id, name: String(l.name), color: l.color || 'ink', lt: l.lt || 'cont', lw: isoWeight(l), vis: l.vis !== false, items: [] }; lmap.set(l.id, L); out.push(L); }
  if (!out.length) { const L = { id: 0, name: '0', color: 'ink', lt: 'cont', lw: 0.5, vis: true, items: [] }; lmap.set(0, L); out.push(L); }
  const keep = opts.keep || (e => !e.construction && !e.ext);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  // blocks (planform-draft.js): opts.blocks 'keep' leaves inserts as inserts with plot.blocks their definitions (DXF);
  // otherwise each insert is drawn as the entities it places (PDF), each on its own layer
  const ctx = { blocks: doc.blocks || {}, dimstyles: doc.dimstyles || null, keepBlocks: opts.blocks === 'keep' && !!DR };
  const grow = it => { for (const p of itemPts(it)) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } };
  for (const e0 of doc.ents || []) {
    const kept = ctx.keepBlocks && e0.t === 'insert' && ctx.blocks[e0.name], list = DR && e0.t === 'insert' ? DR.insertEnts(e0, ctx.blocks) : [e0];
    if (kept) { const L = lmap.get(e0.layer) || out[0]; if (!L.vis || !keep(e0)) continue; L.items.push(...items(e0, ctx)); }
    for (const e of list) {
      const L = lmap.get(e.layer) || out[0]; if (!L.vis || !keep(e)) continue;
      for (const it of items(e, Object.assign({}, ctx, { keepBlocks: false }))) { if (!kept) L.items.push(it); grow(it); }
    }
  }
  if (!isFinite(x0)) { x0 = 0; y0 = 0; x1 = 100; y1 = 100; }
  const bbox = { x0, y0, x1, y1 };
  const vs = doc.views && SHEETS[doc.views.sheet] ? doc.views.sheet : null;
  let sheet, frame;
  if (vs) { sheet = vs; frame = { x0: 0, y0: 0, w: SHEETS[vs][0], h: SHEETS[vs][1] }; }
  else {
    sheet = SHEETS[opts.sheet] ? opts.sheet : opts.sheet === 'extents' ? null : fitSheet(x1 - x0, y1 - y0);
    if (sheet) { const [W, H] = SHEETS[sheet]; frame = { x0: (x0 + x1) / 2 - W / 2, y0: (y0 + y1) / 2 - H / 2, w: W, h: H }; }
    else frame = { x0: x0 - 5, y0: y0 - 5, w: x1 - x0 + 10, h: y1 - y0 + 10 };
  }
  const plot = { frame, sheet, bbox, layers: out };
  if (ctx.keepBlocks) plot.blocks = Object.entries(ctx.blocks).map(([name, def]) => ({ name, base: A(def.base || P(0, 0)),
    items: def.ents.filter(keep).flatMap(e => items(e, ctx).map(it => Object.assign(it, { layer: (lmap.get(e.layer) || { name: '0' }).name }))) }));
  if (doc.dimstyles) plot.dimstyles = Object.values(doc.dimstyles);
  return plot;
}

/* ---------- Planform 2D drafting (planform-draft.js): ellipses, arc segments, filled shapes, inserts, styled and
   ordinate dimensions. Items: { t: 'ellipse', c, rx, ry, rot, a0?, a1?, pts }, a poly with bulge (and tess, its
   points along the arcs), { t: 'dot', c, r } (a filled circle), { t: 'insert', name, p, k, rot, mx } ---------- */
function draftItems(e, ctx) {
  if (!DR) return null;
  switch (e.t) {
    case 'ellipse': return [Object.assign({ t: 'ellipse', c: A(e.c), rx: e.rx, ry: e.ry, rot: e.rot || 0, pts: DR.ellPts(e).map(A) }, DR.isEllArc(e) ? { a0: e.a0, a1: e.a1 } : {})];
    case 'poly':
      if (e.fill && e.pts.length >= 3 && e.pts.length <= 4) return [{ t: 'solid', pts: e.pts.map(A) }];
      if (DR.hasBulge(e)) return [{ t: 'poly', pts: e.pts.map(A), closed: !!e.closed, bulge: e.pts.map((_, i) => e.bulge[i] || 0), tess: DR.polyTess(e).map(A), fill: !!e.fill }];
      return e.fill ? [{ t: 'poly', pts: e.pts.map(A), closed: true, fill: true }] : null;
    case 'circle': return e.fill ? [{ t: 'dot', c: A(e.c), r: e.r }] : null;
    case 'insert':
      if (ctx.keepBlocks) return [{ t: 'insert', name: e.name, p: A(e.p), k: e.k || 1, rot: e.rot || 0, mx: !!e.mx }];
      return DR.insertEnts(e, ctx.blocks || {}).flatMap(c => items(c, ctx));
    case 'dim': case 'rdim': case 'odim': {
      const pr = DR.prims(e, ctx); if (!pr) return null;
      return pr.flatMap(x => items(x, ctx)).map(it => { if (it.t === 'line' || it.t === 'poly') it.solid = true; return it; });
    }
  }
  return null;
}

// a plot of a flat pattern from planform-sheet.js (res.flat) or cut segments [[x1, y1, x2, y2]] (planform-make.js)
function fromFlat(src, opts = {}) {
  const cut = { name: 'CUT', color: 'ink', lt: 'cont', lw: 0.5, vis: true, items: [] };
  const up = { name: 'BEND_UP', color: '#1a9a4a', lt: 'hidden', lw: 0.25, vis: true, items: [] };
  const down = { name: 'BEND_DOWN', color: '#c0392b', lt: 'phantom', lw: 0.25, vis: true, items: [] };
  const notes = { name: 'BEND_NOTES', color: '#8896a5', lt: 'cont', lw: 0.25, vis: true, items: [] };
  const form = { name: 'FORM', color: '#2a6fd6', lt: 'hidden', lw: 0.25, vis: true, items: [] };
  if (Array.isArray(src)) for (const [ax, ay, bx, by] of src) cut.items.push({ t: 'line', a: [ax, ay], b: [bx, by] });
  else {
    const f = src.flat || src;
    for (const L of [f.outline, ...(f.holes || [])]) if (L && L.length) cut.items.push({ t: 'poly', pts: L.map(p => [p[0], p[1]]), closed: true });
    for (const [a, b] of f.cuts || []) cut.items.push({ t: 'line', a: [a[0], a[1]], b: [b[0], b[1]] });
    for (const L of f.marks || []) form.items.push({ t: 'poly', pts: L.map(p => [p[0], p[1]]), closed: true });
    for (const b of f.bends || []) {
      (b.up ? up : down).items.push({ t: 'line', a: [b.a[0], b.a[1]], b: [b.b[0], b.b[1]] });
      const mx = (b.a[0] + b.b[0]) / 2, my = (b.a[1] + b.b[1]) / 2, ang = Math.atan2(b.b[1] - b.a[1], b.b[0] - b.a[0]);
      notes.items.push({ t: 'text', p: [mx, my + 1], h: 2.5, s: `${b.up ? 'UP' : 'DOWN'} ${fmt(b.angle)}° R${fmt(b.r)}${b.kind === 'hem' ? ' HEM' : ''}`, rot: ang, align: 'center' });
    }
  }
  const layers = [cut, up, down, notes, form].filter(l => l.items.length || l === cut);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const L of layers) for (const it of L.items) for (const p of itemPts(it)) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  if (!isFinite(x0)) { x0 = y0 = 0; x1 = y1 = 100; }
  const m = opts.margin ?? 10;
  return { frame: { x0: x0 - m, y0: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m }, sheet: null, bbox: { x0, y0, x1, y1 }, layers };
}

return { SHEETS, WEIGHTS, DIM_H, DIM_AR, D2R, dimText, isoWeight, fromDrawing, fromFlat, fitSheet, items, draftItems, dimGeom, rdimGeom, leaderGeom, hatchSegs };
});
