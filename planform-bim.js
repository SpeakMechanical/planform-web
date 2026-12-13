// Planform BIM: walls, doors and windows, slabs and stairs, as a small building model.
// The model is plain JSON (millimetres, degrees). This file turns it into
//   - Planform 3D parts (toParts): a group per wall with its openings cut out as holes, door leaves,
//     window panes, slabs and stairs, each tagged with `bim` so the model can be read back (fromParts);
//   - Planform 2D drawings: a plan cut through the walls (plan) and elevations (elevation);
//   - a quantities list (quantities, toCSV): wall areas, concrete and brick volumes, openings.
// Walls meeting at their ends are joined: two walls get a mitred corner, three or more meet at a point,
// and a wall ending on the middle of another stops at its face (a T join).
// No dependencies, so the workspace loads it as window.PlanformBIM and node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformBIM = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const TOL = 1; // mm: wall ends closer than this are the same point
const D2R = Math.PI / 180;
const COLORS = { brick: '#b86b4b', concrete: '#a8aaa6', block: '#c9c4b8', timber: '#a7784a', door: '#8b5a2b', glass: '#9fd3ef', stair: '#9a9c98' };
const DEFAULTS = {
  wall: { t: 200, h: 2800, z: 0, mat: 'brick' },
  door: { w: 900, h: 2100, sill: 0 },
  window: { w: 1200, h: 1200, sill: 900 },
  slab: { t: 150, z: 0, mat: 'concrete' },
  stair: { w: 1000, steps: 16, rise: 175, going: 250, z: 0, mat: 'concrete' },
};

/* ---------- vectors ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = a => Math.hypot(a[0], a[1]);
const unit = a => { const L = len(a); return L ? [a[0] / L, a[1] / L] : [1, 0]; };
const perp = a => [-a[1], a[0]]; // 90° anticlockwise
const r3 = v => Math.round(v * 1000) / 1000;
// where the line p + s·d meets the line q + r·e (null when parallel)
function meet(p, d, q, e) {
  const c = cross(d, e); if (Math.abs(c) < 1e-9) return null;
  return add(p, mul(d, cross(sub(q, p), e) / c));
}
function area(P) { let a = 0; for (let i = 0; i < P.length; i++) a += cross(P[i], P[(i + 1) % P.length]); return a / 2; }

/* ---------- model ---------- */
// fill in defaults and ids; returns a new model, the input is left alone
function normalize(m) {
  m = m || {};
  const out = { walls: [], openings: [], slabs: [], stairs: [] };
  const used = new Set(), id = (x, p, i) => { let s = x && String(x); if (!s || used.has(s)) { let k = i + 1; while (used.has(p + k)) k++; s = p + k; } used.add(s); return s; };
  (m.walls || []).forEach((w, i) => out.walls.push(Object.assign({}, DEFAULTS.wall, w, { id: id(w.id, 'W', i), a: [+w.a[0], +w.a[1]], b: [+w.b[0], +w.b[1]] })));
  (m.openings || []).forEach((o, i) => { const type = o.type === 'window' ? 'window' : 'door'; out.openings.push(Object.assign({ type }, DEFAULTS[type], o, { type, id: id(o.id, type === 'door' ? 'D' : 'N', i) })); });
  (m.slabs || []).forEach((s, i) => out.slabs.push(Object.assign({}, DEFAULTS.slab, s, { id: id(s.id, 'S', i), pts: s.pts.map(p => [+p[0], +p[1]]) })));
  (m.stairs || []).forEach((s, i) => out.stairs.push(Object.assign({ dir: 0 }, DEFAULTS.stair, s, { id: id(s.id, 'ST', i), at: [+s.at[0], +s.at[1]] })));
  return out;
}
// problems that would make the model wrong: short walls, openings off their wall or overlapping
function check(model) {
  const m = normalize(model), errs = [];
  for (const w of m.walls) {
    if (len(sub(w.b, w.a)) < TOL) errs.push(`${w.id}: the wall has no length.`);
    if (!(w.t > 0 && w.h > 0)) errs.push(`${w.id}: thickness and height must be more than zero.`);
  }
  const byWall = new Map(m.walls.map(w => [w.id, w]));
  for (const o of m.openings) {
    const w = byWall.get(o.wall);
    if (!w) { errs.push(`${o.id}: no wall ${o.wall}.`); continue; }
    const L = len(sub(w.b, w.a));
    if (o.at - o.w / 2 < -1e-6 || o.at + o.w / 2 > L + 1e-6) errs.push(`${o.id}: the opening runs past the end of ${w.id}.`);
    if (o.sill < 0 || o.sill + o.h > w.h + 1e-6) errs.push(`${o.id}: the opening is taller than ${w.id}.`);
    for (const q of m.openings) if (q !== o && q.wall === o.wall && m.openings.indexOf(q) > m.openings.indexOf(o) && Math.abs(q.at - o.at) < (q.w + o.w) / 2 - 1e-6) errs.push(`${o.id} and ${q.id} overlap.`);
  }
  for (const s of m.slabs) if (s.pts.length < 3 || Math.abs(area(s.pts)) < 1) errs.push(`${s.id}: a slab needs three or more corners around an area.`);
  return errs;
}

/* ---------- wall joins ---------- */
// For every wall: its footprint (anticlockwise, with a tag on each edge: side, cap, join), the wall's
// frame (a, e along, n across to the left) and the T joins that end on its faces.
function joinWalls(walls) {
  const W = walls.map(w => { const e = unit(sub(w.b, w.a)); return { w, a: w.a, b: w.b, e, n: perp(e), L: len(sub(w.b, w.a)), h: w.t / 2, ends: [null, null], abut: [] }; });
  // cluster the ends into nodes
  const nodes = [];
  W.forEach((x, i) => [x.a, x.b].forEach((p, k) => {
    let nd = nodes.find(n => len(sub(n.p, p)) < TOL);
    if (!nd) nodes.push(nd = { p, at: [] });
    nd.at.push({ i, k, d: k === 0 ? x.e : mul(x.e, -1) }); // d: along the wall, away from the node
  }));
  for (const nd of nodes) {
    const P = nd.p;
    if (nd.at.length === 1) { // a free end, or a T: this end lands on the middle of another wall
      const { i, k, d } = nd.at[0], x = W[i];
      let face = null;
      for (let j = 0; j < W.length && !face; j++) {
        if (j === i) continue;
        const y = W[j], u = dot(sub(P, y.a), y.e), v = dot(sub(P, y.a), y.n);
        if (u > TOL && u < y.L - TOL && Math.abs(v) <= y.h + TOL) {
          const far = k === 0 ? x.b : x.a, side = Math.sign(dot(sub(far, y.a), y.n)) || 1; // the face of y that x stands on
          if (Math.abs(dot(d, y.n)) < 1e-6) continue; // parallel: not a T
          face = { j, side, p: add(y.a, mul(y.n, side * y.h)), dir: y.e };
        }
      }
      const right = mul(perp(d), -1); // with d pointing into the wall, perp(d) is the wall's anticlockwise side
      if (face) {
        const c1 = meet(add(P, mul(perp(d), x.h)), d, face.p, face.dir), c2 = meet(add(P, mul(right, x.h)), d, face.p, face.dir);
        x.ends[k] = { ccw: c1, cw: c2, tag: 'join', node: null };
        const y = W[face.j], us = [c1, c2].map(c => dot(sub(c, y.a), y.e)).sort((a, b) => a - b);
        y.abut.push({ side: face.side, u0: us[0], u1: us[1] });
      } else x.ends[k] = { ccw: add(P, mul(perp(d), x.h)), cw: add(P, mul(right, x.h)), tag: 'cap', node: null };
      continue;
    }
    // two or more: sort round the node, and join each wall's anticlockwise face to the next one's clockwise face
    const at = nd.at.map(o => Object.assign({}, o, { ang: Math.atan2(o.d[1], o.d[0]) })).sort((p, q) => p.ang - q.ang);
    const corner = at.map(() => ({}));
    for (let s = 0; s < at.length; s++) {
      const A = at[s], B = at[(s + 1) % at.length], ha = W[A.i].h, hb = W[B.i].h;
      const pa = add(P, mul(perp(A.d), ha)), pb = add(P, mul(perp(B.d), -hb));
      let c = meet(pa, A.d, pb, B.d);
      if (!c || len(sub(c, P)) > 20 * Math.max(ha, hb)) c = Math.abs(ha - hb) < 1e-9 ? pa : null; // straight on, or a needle-sharp angle
      if (!c) c = add(P, mul(unit(add(perp(A.d), mul(perp(B.d), -1))), Math.max(ha, hb)));
      corner[s].ccw = c; corner[(s + 1) % at.length].cw = c;
    }
    at.forEach((o, s) => { W[o.i].ends[o.k] = { ccw: corner[s].ccw, cw: corner[s].cw, tag: 'join', node: at.length > 2 ? P : null }; });
  }
  // footprint: right side a→b, (node), left side b→a, (node)
  for (const x of W) {
    const [A, B] = x.ends, poly = [], tags = [];
    // at end a, looking into the wall (along e), the anticlockwise face is the left one
    const Ra = A.cw, La = A.ccw, Rb = B.ccw, Lb = B.cw;
    poly.push(Ra); tags.push('right');
    poly.push(Rb); tags.push(B.tag);
    if (B.node) { poly.push(B.node); tags.push(B.tag); }
    poly.push(Lb); tags.push('left');
    poly.push(La); tags.push(A.tag);
    if (A.node) { poly.push(A.node); tags.push(A.tag); }
    x.poly = poly; x.tags = tags; x.area = area(poly);
  }
  return W;
}

// keep the part of a tagged polygon on one side of a line (Sutherland–Hodgman); cut edges are tagged 'jamb'
function clip(poly, tags, keep, cut) {
  const P = [], T = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], ip = keep(p), iq = keep(q);
    if (ip) { P.push(p); T.push(tags[i]); }
    if (ip && !iq) { P.push(cut(p, q)); T.push('jamb'); } // from where it leaves, along the cut to where it comes back
    if (!ip && iq) { P.push(cut(p, q)); T.push(tags[i]); }
  }
  return { poly: P, tags: T };
}
// a wall's footprint cut into pieces between its openings (what a plan section shows as solid wall)
function wallPieces(x, openings) {
  const ops = openings.slice().sort((p, q) => p.at - q.at), cuts = [];
  let lo = -Infinity;
  for (const o of ops) { cuts.push([lo, o.at - o.w / 2]); lo = o.at + o.w / 2; }
  cuts.push([lo, Infinity]);
  const U = p => dot(sub(p, x.a), x.e), at = u => (p, q) => { const a = U(p), b = U(q), t = (u - a) / (b - a); return add(p, mul(sub(q, p), t)); };
  const out = [];
  for (const [u0, u1] of cuts) {
    let r = { poly: x.poly, tags: x.tags };
    if (u0 > -Infinity) r = clip(r.poly, r.tags, p => U(p) >= u0 - 1e-9, at(u0));
    if (u1 < Infinity) r = clip(r.poly, r.tags, p => U(p) <= u1 + 1e-9, at(u1));
    if (r.poly.length >= 3 && Math.abs(area(r.poly)) > 1e-6) out.push(r);
  }
  return out;
}

/* ---------- 3D: Planform 3D parts ---------- */
// ids: a function returning the next free part id. Returns root parts (objs) for planform-3d.html.
function toParts(model, ids) {
  const m = normalize(model);
  let n = 1; ids = ids || (() => n++);
  const W = joinWalls(m.walls), objs = [];
  const base = (kind, name, extra) => Object.assign({ id: ids(), name, kind, params: {}, pos: [0, 0, 0], rot: [0, 0, 0], color: '#8aa4bf', hole: false, hidden: false }, extra);
  for (const x of W) {
    const w = x.w, deg = Math.atan2(x.e[1], x.e[0]) / D2R;
    const body = base('extrude', `${w.id} body`, { params: { h: w.h, loops: [{ outer: x.poly.map(p => [r3(p[0]), r3(p[1])]), holes: [] }] }, pos: [0, 0, w.z], color: COLORS[w.mat] || COLORS.brick });
    const holes = m.openings.filter(o => o.wall === w.id).map(o => {
      const c = add(w.a, mul(x.e, o.at));
      return base('box', `${o.id} opening`, { params: { w: o.w, d: w.t + 40, h: o.h }, pos: [r3(c[0]), r3(c[1]), w.z + o.sill], rot: [0, 0, r3(deg)], hole: true, bim: { el: o.id, role: 'cut' } });
    });
    objs.push(base('group', `Wall ${w.id}`, { children: [body, ...holes], color: body.color, bim: { el: w.id, role: 'wall' } }));
    for (const o of m.openings.filter(q => q.wall === w.id)) {
      const c = add(w.a, mul(x.e, o.at)), door = o.type === 'door';
      objs.push(base('box', `${door ? 'Door' : 'Window'} ${o.id}`, {
        params: door ? { w: o.w - 20, d: 40, h: o.h - 10 } : { w: o.w - 40, d: 24, h: o.h - 40 },
        pos: [r3(c[0]), r3(c[1]), w.z + o.sill + (door ? 0 : 20)], rot: [0, 0, r3(deg)],
        color: door ? COLORS.door : COLORS.glass, bim: { el: o.id, role: o.type },
      }));
    }
  }
  for (const s of m.slabs) {
    const P = area(s.pts) < 0 ? s.pts.slice().reverse() : s.pts;
    objs.push(base('extrude', `Slab ${s.id}`, { params: { h: s.t, loops: [{ outer: P.map(p => [r3(p[0]), r3(p[1])]), holes: [] }] }, pos: [0, 0, s.z - s.t], color: COLORS[s.mat] || COLORS.concrete, bim: { el: s.id, role: 'slab' } }));
  }
  for (const s of m.stairs) {
    const f = [Math.cos(s.dir * D2R), Math.sin(s.dir * D2R)];
    const steps = [];
    for (let i = 0; i < s.steps; i++) {
      const c = add(s.at, mul(f, (i + 0.5) * s.going));
      steps.push(base('box', `Step ${i + 1}`, { params: { w: s.going, d: s.w, h: (i + 1) * s.rise }, pos: [r3(c[0]), r3(c[1]), s.z], rot: [0, 0, r3(s.dir)] }));
    }
    objs.push(base('group', `Stair ${s.id}`, { children: steps, color: COLORS.stair, bim: { el: s.id, role: 'stair' } }));
  }
  if (objs.length) objs[0].bim = Object.assign({}, objs[0].bim, { model: m }); // the whole model rides on the first part
  return objs;
}
// the model a part document was built from (null if none), and the parts that are not from it
function fromParts(objs) {
  const host = (objs || []).find(o => o.bim && o.bim.model);
  return host ? normalize(host.bim.model) : null;
}
const isBIM = o => !!(o && o.bim);

/* ---------- 2D: drawings for Planform 2D ---------- */
const LAYERS = () => [
  { id: 1, name: '0', color: 'ink', vis: true, lt: 'cont' }, { id: 2, name: 'Outline', color: 'ink', vis: true, lt: 'cont' },
  { id: 3, name: 'Center', color: '#d64545', vis: true, lt: 'center' }, { id: 4, name: 'Dimensions', color: '#16a08e', vis: true, lt: 'cont' },
  { id: 5, name: 'Hidden', color: '#c4880f', vis: true, lt: 'hidden' }, { id: 6, name: 'Notes', color: 'ink', vis: true, lt: 'cont' },
  { id: 7, name: 'Hatch', color: '#8a6d5a', vis: true, lt: 'cont' },
];
function drawing(ents) {
  ents.forEach((e, i) => { e.id = i + 1; });
  return { app: 'planform-cad', version: 1, units: 'mm', layers: LAYERS(), ents, nextId: ents.length + 1, curLayer: 2 };
}
const pt = p => ({ x: r3(p[0]), y: r3(p[1]) });
const line = (a, b, layer = 2) => ({ t: 'line', layer, a: pt(a), b: pt(b) });

// cut a segment list along one line by intervals to leave out (u from p0 along dir)
function minus(u0, u1, gaps) {
  let segs = [[Math.min(u0, u1), Math.max(u0, u1)]];
  for (const [g0, g1] of gaps) segs = segs.flatMap(([a, b]) => (g1 <= a + 1e-6 || g0 >= b - 1e-6) ? [[a, b]] : [[a, g0], [g1, b]].filter(([p, q]) => q - p > 1e-6));
  return segs;
}

// plan: a horizontal section through the walls, looking down (openings shown at any height)
function plan(model, opts = {}) {
  const m = normalize(model), W = joinWalls(m.walls), ents = [];
  for (const x of W) {
    const ops = m.openings.filter(o => o.wall === x.w.id);
    const U = p => dot(sub(p, x.a), x.e);
    for (const piece of wallPieces(x, ops)) {
      if (opts.hatch !== false) ents.push({ t: 'hatch', layer: 7, loops: [piece.poly.map(pt)], ang: (x.w.mat === 'concrete' ? 135 : 45) * D2R, sp: x.w.mat === 'concrete' ? 60 : 100 });
      piece.poly.forEach((p, i) => {
        const q = piece.poly[(i + 1) % piece.poly.length], tag = piece.tags[i];
        if (tag === 'join') return; // inside the joined walls
        if (tag === 'left' || tag === 'right') { // faces: leave gaps where another wall stands against this one
          const side = tag === 'left' ? 1 : -1, gaps = x.abut.filter(g => g.side === side).map(g => [g.u0, g.u1]);
          const v = dot(sub(p, x.a), x.n);
          for (const [a, b] of minus(U(p), U(q), gaps)) ents.push(line(add(x.a, add(mul(x.e, a), mul(x.n, v))), add(x.a, add(mul(x.e, b), mul(x.n, v)))));
          return;
        }
        ents.push(line(p, q)); // free ends and opening jambs
      });
    }
    for (const o of ops) {
      const u0 = o.at - o.w / 2, u1 = o.at + o.w / 2, P = (u, v) => add(x.a, add(mul(x.e, u), mul(x.n, v)));
      if (o.type === 'door') {
        const side = o.side === 'right' ? -1 : 1, hinge = o.hinge === 'end' ? u1 : u0, sweep = o.hinge === 'end' ? -1 : 1;
        const h = P(hinge, side * x.h), tip = add(h, mul(x.n, side * o.w));
        ents.push(line(h, tip, 2));
        const aLeaf = Math.atan2(tip[1] - h[1], tip[0] - h[0]), closed = P(hinge + sweep * o.w, side * x.h), aShut = Math.atan2(closed[1] - h[1], closed[0] - h[0]);
        const ccw = cross(sub(closed, h), sub(tip, h)) > 0; // the swing runs anticlockwise from shut to open
        const norm = a => (a % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        ents.push({ t: 'arc', layer: 6, c: pt(h), r: o.w, a0: r3(norm(ccw ? aShut : aLeaf)), a1: r3(norm(ccw ? aLeaf : aShut)) });
      } else for (const v of [x.h, -x.h, x.h / 3, -x.h / 3]) ents.push(line(P(u0, v), P(u1, v), Math.abs(v) < x.h ? 6 : 2));
      const flip = x.e[0] < -1e-9 || (Math.abs(x.e[0]) <= 1e-9 && x.e[1] < 0), dir = flip ? mul(x.e, -1) : x.e; // text reads left to right, or upwards
      ents.push({ t: 'text', layer: 6, p: pt(P(flip ? o.at + o.w / 2 : o.at - o.w / 2, -x.h - 250)), s: `${o.id} ${o.w}×${o.h}`, h: 120, rot: r3(Math.atan2(dir[1], dir[0])) });
    }
  }
  for (const s of m.slabs) s.pts.forEach((p, i) => ents.push(line(p, s.pts[(i + 1) % s.pts.length], 5)));
  for (const s of m.stairs) {
    const f = [Math.cos(s.dir * D2R), Math.sin(s.dir * D2R)], n = perp(f), run = s.steps * s.going;
    const C = (u, v) => add(s.at, add(mul(f, u), mul(n, v)));
    [[C(0, -s.w / 2), C(run, -s.w / 2)], [C(run, -s.w / 2), C(run, s.w / 2)], [C(run, s.w / 2), C(0, s.w / 2)], [C(0, s.w / 2), C(0, -s.w / 2)]].forEach(([a, b]) => ents.push(line(a, b)));
    for (let i = 1; i < s.steps; i++) ents.push(line(C(i * s.going, -s.w / 2), C(i * s.going, s.w / 2)));
    ents.push({ t: 'poly', layer: 6, closed: false, pts: [C(s.going / 2, 0), C(run - s.going / 2, 0)].map(pt) });
    ents.push({ t: 'poly', layer: 6, closed: false, pts: [C(run - s.going * 1.2, -s.w / 8), C(run - s.going / 2, 0), C(run - s.going * 1.2, s.w / 8)].map(pt) });
    ents.push({ t: 'text', layer: 6, p: pt(C(s.going / 2, -s.w / 2 - 250)), s: `${s.id} UP ${s.steps}R`, h: 120, rot: 0 });
  }
  const box = extent(W.flatMap(x => x.poly).concat(m.slabs.flatMap(s => s.pts)));
  if (box && opts.dims !== false) {
    ents.push({ t: 'dim', layer: 4, a: pt([box[0], box[1]]), b: pt([box[2], box[1]]), d: -600 });
    ents.push({ t: 'dim', layer: 4, a: pt([box[2], box[1]]), b: pt([box[2], box[3]]), d: -600 });
  }
  if (box) ents.push({ t: 'text', layer: 6, p: pt([box[0], box[1] - 1300]), s: opts.title || 'PLAN', h: 250, rot: 0 });
  return drawing(ents);
}
function extent(P) {
  if (!P.length) return null;
  const xs = P.map(p => p[0]), ys = P.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// elevation from one side: front looks north (+y), back south, left east (+x), right west
const SIDES = {
  front: { u: [1, 0], label: 'FRONT ELEVATION' }, back: { u: [-1, 0], label: 'BACK ELEVATION' },
  left: { u: [0, -1], label: 'LEFT ELEVATION' }, right: { u: [0, 1], label: 'RIGHT ELEVATION' },
};
function elevation(model, side = 'front') {
  const m = normalize(model), W = joinWalls(m.walls), S = SIDES[side] || SIDES.front, ents = [];
  const U = p => dot(p, S.u), span = P => { const u = P.map(U); return [Math.min(...u), Math.max(...u)]; };
  const rect = (u0, u1, z0, z1, layer = 2) => [[u0, z0], [u1, z0], [u1, z1], [u0, z1]].forEach((p, i, A) => ents.push(line(p, A[(i + 1) % 4], layer)));
  const all = [];
  for (const x of W) {
    const [u0, u1] = span(x.poly); rect(u0, u1, x.w.z, x.w.z + x.w.h); all.push(u0, u1);
    const facing = Math.abs(dot(x.e, S.u)) > 1e-6; // a wall seen end-on shows no openings
    if (facing) for (const o of m.openings.filter(q => q.wall === x.w.id)) {
      const c = U(add(x.a, mul(x.e, o.at))), hw = Math.abs(dot(x.e, S.u)) * o.w / 2, z = x.w.z + o.sill;
      rect(c - hw, c + hw, z, z + o.h);
      if (o.type === 'window') ents.push(line([c - hw, z + o.h / 2], [c + hw, z + o.h / 2], 6), line([c, z], [c, z + o.h], 6));
      else ents.push(line([c - hw * 0.8, z + o.h * 0.5], [c - hw * 0.65, z + o.h * 0.5], 6));
    }
  }
  for (const s of m.slabs) { const [u0, u1] = span(s.pts); rect(u0, u1, s.z - s.t, s.z); all.push(u0, u1); }
  for (const s of m.stairs) {
    const f = [Math.cos(s.dir * D2R), Math.sin(s.dir * D2R)], n = perp(f);
    for (let i = 0; i < s.steps; i++) {
      const P = [[i * s.going, -s.w / 2], [(i + 1) * s.going, -s.w / 2], [(i + 1) * s.going, s.w / 2], [i * s.going, s.w / 2]].map(([a, b]) => add(s.at, add(mul(f, a), mul(n, b))));
      const [u0, u1] = span(P); if (u1 - u0 > 1e-6) rect(u0, u1, s.z + i * s.rise, s.z + (i + 1) * s.rise, 5);
    }
  }
  if (all.length) {
    const lo = Math.min(...all) - 1000, hi = Math.max(...all) + 1000;
    ents.push(line([lo, 0], [hi, 0], 2));
    ents.push({ t: 'text', layer: 6, p: pt([lo + 1000, -700]), s: S.label, h: 250, rot: 0 });
  }
  return drawing(ents);
}

/* ---------- quantities ---------- */
// m, m² and m³ from mm. Wall areas are one face, centre-line length × height, less the openings;
// volumes come from the joined footprints, so corners are not counted twice.
function quantities(model) {
  const m = normalize(model), W = joinWalls(m.walls), rows = [];
  const tot = { concrete: 0, brick: 0, block: 0, timber: 0, wallArea: 0, openingArea: 0, doors: 0, windows: 0 };
  const M = 1e-3, M2 = 1e-6, M3 = 1e-9;
  for (const x of W) {
    const w = x.w, ops = m.openings.filter(o => o.wall === w.id);
    const gross = x.L * w.h, open = ops.reduce((s, o) => s + o.w * o.h, 0);
    const vol = Math.abs(x.area) * w.h - ops.reduce((s, o) => s + o.w * o.h * w.t, 0);
    rows.push({ element: w.id, type: 'Wall', material: w.mat, count: 1, length: x.L * M, height: w.h * M, area: gross * M2, openings: open * M2, net: (gross - open) * M2, volume: vol * M3 });
    tot[w.mat] = (tot[w.mat] || 0) + vol * M3; tot.wallArea += (gross - open) * M2; tot.openingArea += open * M2;
  }
  for (const o of m.openings) {
    rows.push({ element: o.id, type: o.type === 'door' ? 'Door' : 'Window', material: o.type === 'door' ? 'timber' : 'glass', count: 1, length: o.w * M, height: o.h * M, area: o.w * o.h * M2, openings: null, net: null, volume: null });
    tot[o.type === 'door' ? 'doors' : 'windows']++;
  }
  for (const s of m.slabs) {
    const a = Math.abs(area(s.pts)), vol = a * s.t;
    rows.push({ element: s.id, type: 'Slab', material: s.mat, count: 1, length: null, height: s.t * M, area: a * M2, openings: null, net: null, volume: vol * M3 });
    tot[s.mat] = (tot[s.mat] || 0) + vol * M3;
  }
  for (const s of m.stairs) {
    const vol = s.w * s.going * s.rise * s.steps * (s.steps + 1) / 2; // solid steps: step i is i risers tall
    rows.push({ element: s.id, type: 'Stair', material: s.mat, count: s.steps, length: s.steps * s.going * M, height: s.steps * s.rise * M, area: s.w * s.steps * s.going * M2, openings: null, net: null, volume: vol * M3 });
    tot[s.mat] = (tot[s.mat] || 0) + vol * M3;
  }
  return { rows, totals: tot };
}
const CSV_COLS = [['element', 'Element'], ['type', 'Type'], ['material', 'Material'], ['count', 'Count'], ['length', 'Length (m)'], ['height', 'Height (m)'],
  ['area', 'Area (m2)'], ['openings', 'Openings (m2)'], ['net', 'Net area (m2)'], ['volume', 'Volume (m3)']];
function toCSV(q) {
  const cell = v => v == null ? '' : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const lines = [CSV_COLS.map(c => c[1]).join(',')];
  for (const r of q.rows) lines.push(CSV_COLS.map(([k]) => cell(r[k])).join(','));
  const t = q.totals;
  lines.push('', 'Totals');
  lines.push(`Concrete volume (m3),${cell(t.concrete)}`, `Brick volume (m3),${cell(t.brick)}`);
  if (t.block) lines.push(`Block volume (m3),${cell(t.block)}`);
  lines.push(`Wall area net of openings (m2),${cell(t.wallArea)}`, `Openings area (m2),${cell(t.openingArea)}`, `Doors,${t.doors}`, `Windows,${t.windows}`);
  return lines.join('\r\n') + '\r\n';
}

/* ---------- a sample: a small one-room house with a partition ---------- */
function sample() {
  return normalize({
    walls: [
      { id: 'W1', a: [0, 0], b: [8000, 0] }, { id: 'W2', a: [8000, 0], b: [8000, 6000] },
      { id: 'W3', a: [8000, 6000], b: [0, 6000] }, { id: 'W4', a: [0, 6000], b: [0, 0] },
      { id: 'W5', a: [4000, 0], b: [4000, 6000], t: 100, mat: 'block' },
    ],
    openings: [
      { id: 'D1', type: 'door', wall: 'W1', at: 1500 }, { id: 'D2', type: 'door', wall: 'W5', at: 4500, w: 800 },
      { id: 'N1', type: 'window', wall: 'W1', at: 6000, w: 1500 }, { id: 'N2', type: 'window', wall: 'W3', at: 2000 },
      { id: 'N3', type: 'window', wall: 'W3', at: 6000 }, { id: 'N4', type: 'window', wall: 'W2', at: 3000, w: 1000 },
    ],
    slabs: [{ id: 'S1', pts: [[-100, -100], [8100, -100], [8100, 6100], [-100, 6100]], t: 150, z: 0 }],
    stairs: [{ id: 'ST1', at: [400, 4800], dir: 0, w: 900, steps: 14, rise: 200, going: 240 }],
  });
}

/* ---------- the Building panel in the workspace (browser only) ---------- */
// opts: { el, api (planform-script.js API), toast(msg, err) }. Edits a working copy of the model; Build writes it
// into the active part document (or a new one) as parts, and the drawing and CSV buttons work from it.
const FIELDS = {
  wall: [['a', 'Start x, y', 'pt', [0, 0]], ['b', 'End x, y', 'pt', [4000, 0]], ['t', 'Thickness', 'n'], ['h', 'Height', 'n'], ['z', 'Base level', 'n'], ['mat', 'Material', ['brick', 'concrete', 'block', 'timber']]],
  door: [['wall', 'Wall', 'wall'], ['at', 'Centre from wall start', 'n', 1000], ['w', 'Width', 'n'], ['h', 'Height', 'n'], ['sill', 'Sill', 'n'], ['side', 'Opens to', ['left', 'right']], ['hinge', 'Hinge', ['start', 'end']]],
  window: [['wall', 'Wall', 'wall'], ['at', 'Centre from wall start', 'n', 1000], ['w', 'Width', 'n'], ['h', 'Height', 'n'], ['sill', 'Sill', 'n']],
  slab: [['pts', 'Corners x, y; x, y; …', 'pts', [[0, 0], [4000, 0], [4000, 3000], [0, 3000]]], ['t', 'Thickness', 'n'], ['z', 'Top level', 'n'], ['mat', 'Material', ['concrete', 'timber']]],
  stair: [['at', 'Foot x, y', 'pt', [0, 0]], ['dir', 'Direction (°)', 'n', 0], ['w', 'Width', 'n'], ['steps', 'Risers', 'n'], ['rise', 'Rise', 'n'], ['going', 'Going', 'n'], ['z', 'Base level', 'n']],
};
const LIST = { wall: 'walls', door: 'openings', window: 'openings', slab: 'slabs', stair: 'stairs' };
function summary(kind, e) {
  const f = v => Math.round(v * 10) / 10;
  if (kind === 'wall') return `(${e.a.map(f)}) → (${e.b.map(f)}) · ${e.t} thick · ${e.h} high · ${e.mat}`;
  if (kind === 'door' || kind === 'window') return `${kind} in ${e.wall} at ${e.at} · ${e.w} × ${e.h}${kind === 'window' ? ` · sill ${e.sill}` : ''}`;
  if (kind === 'slab') return `${e.pts.length} corners · ${e.t} thick · top at ${e.z}`;
  return `${e.steps} × ${e.rise} rise, ${e.going} going · ${e.w} wide · ${e.dir}°`;
}
function mountPanel(opts) {
  const { el, api } = opts, toast = opts.toast || (() => {});
  const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let model = normalize({}), target = null, kind = 'wall';
  el.innerHTML = `<div class="bim-sheet" role="dialog" aria-modal="true" aria-labelledby="bimTitle">
    <div class="bim-head"><h2 id="bimTitle">Building</h2><span class="bim-doc"></span><span class="bim-grow"></span><button class="lnk" data-b="sample">Sample house</button><button class="lnk" data-b="json">Edit as JSON</button><button class="lnk" data-b="close">Close</button></div>
    <div class="bim-body">
      <div class="bim-list" aria-label="Elements"></div>
      <form class="bim-add" autocomplete="off"><div class="bim-kinds" role="tablist">${Object.keys(FIELDS).map(k => `<button type="button" role="tab" data-k="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div><div class="bim-fields"></div><button class="lnk pri" type="submit">Add</button></form>
      <textarea class="bim-json" spellcheck="false" hidden aria-label="Building model as JSON"></textarea>
    </div>
    <p class="bim-msg" role="status"></p>
    <div class="bim-foot"><button class="lnk pri" data-b="build">Build in 3D</button><button class="lnk" data-b="plan">Plan drawing</button>
      <select class="bim-side" aria-label="Elevation side">${Object.keys(SIDES).map(k => `<option value="${k}">${k[0].toUpperCase() + k.slice(1)}</option>`).join('')}</select><button class="lnk" data-b="elev">Elevation drawing</button>
      <button class="lnk" data-b="csv">Quantities CSV</button></div></div>`;
  const $ = s => el.querySelector(s), msg = (t, err) => { const m = $('.bim-msg'); m.textContent = t || ''; m.classList.toggle('err', !!err); };
  function renderList() {
    const rows = [];
    for (const k of ['wall', 'door', 'window', 'slab', 'stair']) for (const e of model[LIST[k]]) if (LIST[k] !== 'openings' || e.type === k) rows.push(`<div class="bim-row"><b>${esc(e.id)}</b><span>${esc(summary(k, e))}</span><button class="lnk" type="button" data-del="${esc(e.id)}" aria-label="Delete ${esc(e.id)}">Delete</button></div>`);
    $('.bim-list').innerHTML = rows.join('') || '<p class="bim-empty">No walls yet. Add one with the form, or start from the sample house.</p>';
    const errs = check(model); msg(errs.join(' '), errs.length > 0);
  }
  function renderForm() {
    el.querySelectorAll('[data-k]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.k === kind)));
    const d = Object.assign({}, DEFAULTS[kind] || {}), walls = model.walls.map(w => w.id);
    $('.bim-fields').innerHTML = FIELDS[kind].map(([k, label, type, def]) => {
      const v = def !== undefined ? def : d[k];
      const inp = Array.isArray(type) ? `<select name="${k}">${type.map(o => `<option${o === v ? ' selected' : ''}>${o}</option>`).join('')}</select>`
        : type === 'wall' ? `<select name="${k}">${walls.map(w => `<option>${esc(w)}</option>`).join('')}</select>`
        : `<input name="${k}" inputmode="decimal" value="${esc(type === 'pts' ? v.map(p => p.join(', ')).join('; ') : type === 'pt' ? v.join(', ') : v)}">`;
      return `<label><span>${label}</span>${inp}</label>`;
    }).join('');
    $('.bim-add [type=submit]').disabled = (kind === 'door' || kind === 'window') && !walls.length;
  }
  const num = s => { const v = parseFloat(String(s).replace(',', '.')); if (!Number.isFinite(v)) throw new Error(`“${s}” is not a number.`); return v; };
  const pair = s => { const p = String(s).split(/[,\s]+/).filter(Boolean).map(num); if (p.length !== 2) throw new Error(`“${s}” should be two numbers: x, y.`); return p; };
  $('.bim-add').addEventListener('submit', e => {
    e.preventDefault();
    try {
      const f = new FormData(e.target), spec = kind === 'door' || kind === 'window' ? { type: kind } : {};
      for (const [k, , type] of FIELDS[kind]) { const v = f.get(k); spec[k] = type === 'n' ? num(v) : type === 'pt' ? pair(v) : type === 'pts' ? String(v).split(';').map(pair) : v; }
      const next = JSON.parse(JSON.stringify(model)); next[LIST[kind]].push(spec);
      model = normalize(next); renderList(); renderForm();
      if (kind === 'wall') { const last = model.walls[model.walls.length - 1]; e.target.elements.a.value = last.b.join(', '); }
    } catch (err) { msg(err.message, true); }
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.k) { kind = b.dataset.k; renderForm(); return; }
    if (b.dataset.del) { const id = b.dataset.del; for (const k of ['walls', 'openings', 'slabs', 'stairs']) model[k] = model[k].filter(x => x.id !== id); model.openings = model.openings.filter(o => o.wall !== id); renderList(); renderForm(); return; }
    const act = b.dataset.b; if (!act) return;
    try {
      if (act === 'close') return close();
      if (act === 'sample') { model = sample(); renderList(); renderForm(); return; }
      if (act === 'json') {
        const ta = $('.bim-json');
        if (ta.hidden) { ta.value = JSON.stringify(model, null, 1); ta.hidden = false; $('.bim-add').hidden = true; b.textContent = 'Use JSON'; }
        else { model = normalize(JSON.parse(ta.value)); ta.hidden = true; $('.bim-add').hidden = false; b.textContent = 'Edit as JSON'; renderList(); renderForm(); }
        return;
      }
      const errs = check(model); if (errs.length) return msg(errs.join(' '), true);
      if (!model.walls.length && !model.slabs.length && !model.stairs.length) return msg('Add a wall, slab or stair first.', true);
      const doc = await build();
      if (act === 'build') toast(`Built ${model.walls.length} walls, ${model.openings.length} openings, ${model.slabs.length} slabs and ${model.stairs.length} stairs in ${doc.name}.`);
      if (act === 'plan' || act === 'elev') { close(); const d = await doc.bimDrawing(act === 'plan' ? 'plan' : $('.bim-side').value); toast(`Made ${d.name}.`); }
      if (act === 'csv') { const q = doc.quantities(); api.download(`${doc.name} quantities.csv`, q.csv, 'text/csv'); toast(`Quantities: ${Math.round(q.totals.concrete * 100) / 100} m³ concrete, ${Math.round(q.totals.brick * 100) / 100} m³ brick, ${q.totals.doors + q.totals.windows} openings.`); }
    } catch (err) { msg(err.message || String(err), true); }
  });
  async function build() {
    let doc = target && api.docs().some(d => d.id === target.id) ? target : null;
    if (!doc) { doc = await api.newDoc('part', 'Building'); target = doc; $('.bim-doc').textContent = `in ${doc.name}`; }
    doc.setBIM(model); return doc;
  }
  function open() {
    const a = api.active(); target = a && a.kind === 'part' ? a : null;
    const m = target && target.bim(); model = m || normalize({});
    $('.bim-doc').textContent = target ? `in ${target.name}` : '(a new part document is made when you build)';
    renderList(); renderForm(); el.hidden = false; const first = el.querySelector('input,select'); if (first) first.focus();
  }
  function close() { el.hidden = true; }
  el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  return { open, close, get model() { return model; } };
}

return { mountPanel, DEFAULTS, COLORS, normalize, check, joinWalls, wallPieces, toParts, fromParts, isBIM, plan, elevation, quantities, toCSV, sample, SIDES };
});
