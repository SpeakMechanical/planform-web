// Planform hardware library: standard bolts, nuts, screws, washers, bearings, pins, circlips and keys,
// generated as closed triangle meshes from the sizes in planform-standards.js. Threads are cosmetic: the
// threaded length is a separate, darker chunk at the nominal diameter.
// Each item's own frame: Z is its axis. Bolts and screws have the underside of the head at z = 0, the head
// above and the shank going down to z = −L. Nuts and washers sit on z = 0 and rise to their height.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./planform-standards.js'));
  else root.PlanformHardware = factory(root.PlanformStandards);
})(typeof self !== 'undefined' ? self : this, function (S) {
'use strict';

const TAU = Math.PI * 2, N = 48; // segments round; a multiple of 6 and 8 so hex corners fall on samples
const STEEL = { material: 'Steel', density: 7.85 };
const COL = { bright: '#b9c0c7', thread: '#8f979f', black: '#4a4f55', blackThread: '#3a3e43', bearing: '#c9ced4', shield: '#7d858f', brass: '#c8a64b' };

/* ---------- mesh builders: arrays of 9 numbers per triangle ---------- */
function vol(P) {
  let V = 0;
  for (let i = 0; i < P.length; i += 9) V += (P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6])) / 6;
  return V;
}
// make a closed shell face outward (positive volume) by flipping every triangle if needed
function outward(P) {
  if (vol(P) >= 0) return P;
  for (let i = 0; i < P.length; i += 9) for (let k = 0; k < 3; k++) { const t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; }
  return P;
}
const tri = (out, a, b, c) => {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-12) return; // degenerate: on the axis
  out.push(...a, ...b, ...c);
};
const quad = (out, a, b, c, d) => { tri(out, a, b, c); tri(out, a, c, d); };
// a solid of revolution about Z: profile is a closed polygon of [r, z] points (r ≥ 0)
function revolve(profile, n = N) {
  const out = [], ang = Array.from({ length: n + 1 }, (_, i) => TAU * (i % n) / n);
  const at = ([r, z], a) => [r * Math.cos(a), r * Math.sin(a), z];
  for (let e = 0; e < profile.length; e++) {
    const p = profile[e], q = profile[(e + 1) % profile.length];
    for (let i = 0; i < n; i++) quad(out, at(p, ang[i]), at(q, ang[i]), at(q, ang[i + 1]), at(p, ang[i + 1]));
  }
  return outward(out);
}
// a prism between z0 and z1 whose outline is R(θ) round the axis, with an optional hole of outline r(θ)
function polarPrism(R, r, z0, z1, n = N) {
  const out = [], pt = (f, i, z) => { const a = TAU * (i % n) / n, k = f(a); return [k * Math.cos(a), k * Math.sin(a), z]; };
  for (let i = 0; i < n; i++) {
    const j = i + 1, s0i = pt(R, i, z0), s0j = pt(R, j, z0), s1i = pt(R, i, z1), s1j = pt(R, j, z1);
    quad(out, s0i, s0j, s1j, s1i); // outside wall
    if (r) {
      const h0i = pt(r, i, z0), h0j = pt(r, j, z0), h1i = pt(r, i, z1), h1j = pt(r, j, z1);
      quad(out, h1i, s1i, s1j, h1j); quad(out, h0i, h0j, s0j, s0i); quad(out, h0j, h0i, h1i, h1j);
    } else { tri(out, [0, 0, z1], s1i, s1j); tri(out, [0, 0, z0], s0j, s0i); }
  }
  return outward(out);
}
// across-flats s, flats facing ±X, corners at 30° + k·60°
const hex = s => a => { const t = ((a % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3) - Math.PI / 6; return (s / 2) / Math.cos(t); };
const round = d => () => d / 2;
// a convex polygon [[x, y], …] (anticlockwise) extruded from z0 to z1
function prism(poly, z0, z1) {
  const out = [], m = poly.length, cx = poly.reduce((s, p) => s + p[0], 0) / m, cy = poly.reduce((s, p) => s + p[1], 0) / m;
  for (let i = 0; i < m; i++) {
    const p = poly[i], q = poly[(i + 1) % m];
    quad(out, [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]);
    tri(out, [cx, cy, z1], [p[0], p[1], z1], [q[0], q[1], z1]); tri(out, [cx, cy, z0], [q[0], q[1], z0], [p[0], p[1], z0]);
  }
  return outward(out);
}
// a flat ring from radius r0 to r1, z0 to z1, open by `gap` radians at +X (a circlip)
function openRing(r0, r1, z0, z1, gap, n = N) {
  const out = [], a0 = gap / 2, a1 = TAU - gap / 2, P = (r, a, z) => [r * Math.cos(a), r * Math.sin(a), z];
  for (let i = 0; i < n; i++) {
    const a = a0 + (a1 - a0) * i / n, b = a0 + (a1 - a0) * (i + 1) / n;
    quad(out, P(r0, a, z1), P(r1, a, z1), P(r1, b, z1), P(r0, b, z1)); quad(out, P(r0, a, z0), P(r0, b, z0), P(r1, b, z0), P(r1, a, z0));
    quad(out, P(r1, a, z0), P(r1, b, z0), P(r1, b, z1), P(r1, a, z1)); quad(out, P(r0, b, z0), P(r0, a, z0), P(r0, a, z1), P(r0, b, z1));
  }
  quad(out, P(r0, a0, z0), P(r1, a0, z0), P(r1, a0, z1), P(r0, a0, z1)); quad(out, P(r1, a1, z0), P(r0, a1, z0), P(r0, a1, z1), P(r1, a1, z1));
  return outward(out);
}
// a torus round Z: tube radius t, centre-line radius R, centred at height z
const torus = (R, t, z, n = 24) => revolve(Array.from({ length: n }, (_, i) => [R + t * Math.cos(-TAU * i / n), z + t * Math.sin(-TAU * i / n)]), N);
const moved = (P, dx, dy, dz) => { for (let i = 0; i < P.length; i += 3) { P[i] += dx; P[i + 1] += dy; P[i + 2] += dz; } return P; };
// turn about X by 90°: Y → Z
const upright = P => { for (let i = 0; i < P.length; i += 3) { const y = P[i + 1], z = P[i + 2]; P[i + 1] = -z; P[i + 2] = y; } return P; };

/* ---------- the catalogue ---------- */
const SIZE_OK = s => S.SIZES.includes(s);
const lengths = (lo, hi) => S.BOLT_LENGTHS.filter(L => L >= lo && L <= hi);
// a shank from z = 0 down to −L, radius d/2, threaded over the last b mm, with a 45° chamfer of p at the tip
function shank(d, L, b, p, plain, thread) {
  const r = d / 2, c = Math.min(p, r * 0.5), tb = Math.min(b, L), z1 = -(L - tb);
  const chunks = [];
  if (L - tb > 1e-6) chunks.push({ P: revolve([[0, 0], [0, z1], [r, z1], [r, 0]]), color: plain });
  chunks.push({ P: revolve([[0, z1], [0, -L], [r - c, -L], [r, -L + c], [r, z1]]), color: thread });
  return chunks;
}
const TYPES = {
  hexBolt: {
    label: 'Hex bolt', standards: ['ISO 4014', 'ISO 4017', 'IS 1364'], sizes: S.SIZES, lengths: size => lengths(S.METRIC[size].d * 1.5, 200),
    defaults: { std: 'ISO 4017', size: 'M10', length: 40 },
    name: o => `Hex ${o.std === 'ISO 4014' ? 'bolt' : 'screw'} ${o.std} ${o.size}×${o.length}`,
    build(o) {
      const m = S.METRIC[o.size], h = S.HEX_BOLT[o.size], full = o.std === 'ISO 4017';
      const b = full ? o.length : S.threadLength(m.d, o.length);
      return [{ P: polarPrism(hex(h.s), null, 0, h.k), color: COL.bright }, ...shank(m.d, o.length, b, m.p, COL.bright, COL.thread)];
    },
  },
  socketCap: {
    label: 'Socket head cap screw', standards: ['ISO 4762', 'IS 2269'], sizes: S.SIZES, lengths: size => lengths(S.METRIC[size].d * 1.2, 200),
    defaults: { std: 'ISO 4762', size: 'M8', length: 25 },
    name: o => `Socket head cap screw ${o.std} ${o.size}×${o.length}`,
    build(o) {
      const m = S.METRIC[o.size], h = S.SHCS[o.size], t = h.k * 0.55; // socket depth
      const b = o.length > 6 * m.d ? 2 * m.d + 12 : o.length;
      return [{ P: polarPrism(round(h.dk), null, 0, h.k - t), color: COL.black }, { P: polarPrism(round(h.dk), hex(h.s), h.k - t, h.k), color: COL.black },
        ...shank(m.d, o.length, b, m.p, COL.black, COL.blackThread)];
    },
  },
  hexNut: {
    label: 'Hex nut', standards: ['ISO 4032', 'IS 1364'], sizes: S.SIZES, defaults: { std: 'ISO 4032', size: 'M10' },
    name: o => `Hex nut ${o.std} ${o.size}`,
    // the bore is modelled at the nominal diameter, as the bolt is, so a nut on its bolt does not show as interference
    build(o) { const m = S.METRIC[o.size], h = S.HEX_NUT[o.size]; return [{ P: polarPrism(hex(h.s), round(m.d), 0, h.m), color: COL.bright }]; },
  },
  washer: {
    label: 'Plain washer', standards: ['ISO 7089', 'IS 2016'], sizes: S.SIZES, defaults: { std: 'ISO 7089', size: 'M10' },
    name: o => `Washer ${o.std} ${o.size}`,
    build(o) { const w = S.WASHER[o.size]; return [{ P: polarPrism(round(w.d2), round(w.d1), 0, w.h), color: COL.bright }]; },
  },
  bearing: {
    label: 'Deep-groove ball bearing', standards: ['ISO 15', 'IS 6455'], sizes: Object.keys(S.BEARINGS), defaults: { std: 'ISO 15', size: '6204' },
    name: o => `Ball bearing ${o.size}-2Z (${S.BEARINGS[o.size].d}×${S.BEARINGS[o.size].D}×${S.BEARINGS[o.size].B})`,
    build(o) {
      const { d, D, B } = S.BEARINGS[o.size], w = (D - d) / 2, ri = d / 2 + w * 0.3, ro = D / 2 - w * 0.3, c = Math.min(0.6, w * 0.08), z = 0.4;
      const ringP = (a, b) => [[a + c, 0], [b - c, 0], [b, c], [b, B - c], [b - c, B], [a + c, B], [a, B - c], [a, c]];
      return [{ P: revolve(ringP(d / 2, ri)), color: COL.bearing }, { P: revolve(ringP(ro, D / 2)), color: COL.bearing },
        { P: polarPrism(round(2 * ro), round(2 * ri), z, z + 0.4), color: COL.shield }, { P: polarPrism(round(2 * ro), round(2 * ri), B - z - 0.4, B - z), color: COL.shield }];
    },
  },
  dowel: {
    label: 'Dowel pin', standards: ['ISO 8734', 'ISO 2338', 'IS 2393'], sizes: S.DOWELS.map(String), lengths: size => lengths(+size * 2, Math.max(+size * 2, Math.min(200, +size * 10))),
    defaults: { std: 'ISO 8734', size: '6', length: 30 },
    name: o => `Dowel pin ${o.std} ${o.size}×${o.length}`,
    build(o) { const r = +o.size / 2, c = Math.min(0.3 + +o.size * 0.1, r * 0.5), L = o.length; return [{ P: revolve([[0, 0], [0, -L], [r - c, -L], [r, -L + c], [r, -c], [r - c, 0]]), color: COL.bright }]; },
  },
  splitPin: {
    label: 'Split pin', standards: ['ISO 1234', 'IS 549'], sizes: Object.keys(S.SPLIT_PINS), lengths: size => lengths(+size * 3, +size * 20),
    defaults: { std: 'ISO 1234', size: '4', length: 32 },
    name: o => `Split pin ${o.std} ${o.size}×${o.length}`,
    build(o) {
      const p = S.SPLIT_PINS[o.size], r = p.d / 2, L = o.length;
      const legs = [-1, 1].map(s => ({ P: moved(revolve([[0, 0], [0, -L + (s > 0 ? p.a : 0)], [r / 2, -L + (s > 0 ? p.a : 0)], [r / 2, 0]], 16), s * r / 2, 0, 0), color: COL.bright }));
      return [...legs, { P: upright(moved(torus(p.c / 2 - r / 2, r / 2, 0, 12), 0, 0, 0)).map((v, i) => i % 3 === 2 ? v + p.c / 2 - r / 2 : v), color: COL.bright }];
    },
  },
  circlipExt: {
    label: 'External circlip (shaft)', standards: ['DIN 471'], sizes: Object.keys(S.CIRCLIP_EXT), defaults: { std: 'DIN 471', size: '20' },
    name: o => `Circlip DIN 471 for ${o.size} mm shaft`,
    build(o) { const c = S.CIRCLIP_EXT[o.size]; return [{ P: openRing(c.d2 / 2, c.d2 / 2 + c.b, 0, c.s, 0.5), color: COL.black }]; },
  },
  circlipInt: {
    label: 'Internal circlip (bore)', standards: ['DIN 472'], sizes: Object.keys(S.CIRCLIP_INT), defaults: { std: 'DIN 472', size: '40' },
    name: o => `Circlip DIN 472 for ${o.size} mm bore`,
    build(o) { const c = S.CIRCLIP_INT[o.size]; return [{ P: openRing(c.d2 / 2 - c.b, c.d2 / 2, 0, c.s, 0.5), color: COL.black }]; },
  },
  key: {
    label: 'Parallel key', standards: ['DIN 6885 A', 'IS 2048'], sizes: S.KEYS.map(k => `${k.b}×${k.h}`), lengths: size => { const b = +size.split('×')[0]; return lengths(b * 1.5, b * 12); },
    defaults: { std: 'DIN 6885 A', size: '8×7', length: 40 },
    name: o => `Parallel key ${o.std} ${o.size}×${o.length}`,
    build(o) {
      const [b, h] = o.size.split('×').map(Number), L = o.length, r = b / 2, poly = [];
      for (let i = 0; i <= 12; i++) { const a = -Math.PI / 2 + Math.PI * i / 12; poly.push([L / 2 - r + r * Math.cos(a), r * Math.sin(a)]); }
      for (let i = 0; i <= 12; i++) { const a = Math.PI / 2 + Math.PI * i / 12; poly.push([-L / 2 + r + r * Math.cos(a), r * Math.sin(a)]); }
      return [{ P: prism(poly, 0, h), color: COL.bright }];
    },
  },
};

/* ---------- specs and keys ---------- */
// an item is { type, std, size, length? }. Its key, 'hw:type/std/size/length', names it in an assembly.
function normal(spec) {
  const T = TYPES[spec && spec.type]; if (!T) throw new Error(`unknown hardware type ${spec && spec.type}`);
  const o = Object.assign({ type: spec.type }, T.defaults, spec);
  if (!T.standards.includes(o.std)) throw new Error(`${T.label}: standard ${o.std} is not one of ${T.standards.join(', ')}`);
  if (!T.sizes.includes(String(o.size))) throw new Error(`${T.label}: no size ${o.size}`);
  o.size = String(o.size);
  if (T.lengths) { o.length = +o.length; if (!(o.length > 0)) throw new Error(`${T.label}: give a length`); } else delete o.length;
  return o;
}
/* ---------- standard parts from planform-parts.js ---------- */
// In a page that loads planform-parts.js and its family files, the old types are made there instead, as exact
// Part Design solids, and 'sp:' keys name any standard part. { type: 'part', family, std, size, ... } is one here.
const PARTS = () => (typeof self !== 'undefined' && self.PlanformParts && self.PlanformParts.family('hex-bolt')) ? self.PlanformParts : null;
const FAMILY_OF = { hexBolt: 'hex-bolt', socketCap: 'socket-cap', hexNut: 'hex-nut', washer: 'washer', dowel: 'dowel', splitPin: 'split-pin' };
const stripType = o => { const r = Object.assign({}, o); delete r.type; return r; };
function partNormal(spec) { const Pp = PARTS(); if (!Pp) throw new Error('standard parts are not loaded on this page'); return Object.assign({ type: 'part' }, Pp.normal(stripType(spec))); }
function exactItem(m, name, spec) {
  return { name, spec, chunks: [{ pos: Float32Array.from(m.soup), color: m.color }], vol: m.volume, material: m.material, density: m.density, designation: m.designation, exact: true };
}
const nameOf = spec => spec && spec.type === 'part' ? PARTS().name(stripType(spec)) : TYPES[normal(spec).type].name(normal(spec));
const designationOf = spec => { if (spec && spec.type === 'part') return PARTS().make(stripType(spec)).designation; const o = normal(spec); return o.length != null ? `${o.std} ${o.size}×${o.length}` : `${o.std} ${o.size}`; };

const keyOf = spec => { if (spec && spec.type === 'part') return PARTS().keyOf(stripType(spec)); const o = normal(spec); return ['hw:' + o.type, o.std, o.size, o.length ?? ''].join('/'); };
function parseKey(key) {
  if (typeof key === 'string' && key.startsWith('sp:')) { const Pp = PARTS(), s = Pp && Pp.parseKey(key); return s ? Object.assign({ type: 'part' }, s) : null; }
  if (typeof key !== 'string' || !key.startsWith('hw:')) return null;
  const [type, std, size, length] = key.slice(3).split('/');
  try { return normal({ type, std, size, length: length === '' ? undefined : +length }); } catch (_) { return null; }
}
// the meshes of one item: { name, material, density, chunks: [{ pos: Float32Array, color }], vol }
function make(spec) {
  if (spec && spec.type === 'part') { const o = partNormal(spec), m = PARTS().make(stripType(o)); return exactItem(m, m.name, o); }
  const Pp = PARTS();
  if (Pp && FAMILY_OF[spec && spec.type]) {
    const o = normal(spec);
    try { const m = Pp.make({ family: FAMILY_OF[o.type], std: o.std, size: o.size, length: o.length, material: 'steel', custom: true }); return exactItem(m, TYPES[o.type].name(o), o); } catch (_) { /* fall back to the mesh */ }
  }
  const o = normal(spec), T = TYPES[o.type], parts = T.build(o);
  const chunks = parts.map(c => ({ pos: Float32Array.from(c.P), color: c.color }));
  return Object.assign({ name: T.name(o), spec: o, chunks, vol: parts.reduce((s, c) => s + vol(c.P), 0) }, STEEL);
}
const catalog = () => Object.entries(TYPES).map(([type, T]) => ({ type, label: T.label, standards: T.standards.slice(), sizes: T.sizes.slice(), defaults: Object.assign({}, T.defaults), hasLength: !!T.lengths }));
const lengthsFor = (type, size) => TYPES[type] && TYPES[type].lengths ? TYPES[type].lengths(String(size)) : [];

// references a mate can take on an item, in its own frame
function refsOf(spec) {
  if (spec && spec.type === 'part') { const R = PARTS().make(stripType(partNormal(spec))).refs || {}; return Object.fromEntries(Object.entries(R).filter(([, r]) => r.type === 'axis' || r.type === 'plane')); }
  const o = normal(spec), z = n => [0, 0, n];
  switch (o.type) {
    case 'hexBolt': case 'socketCap': { const d = S.METRIC[o.size].d; return { axis: { type: 'axis', p: z(-o.length / 2), n: z(1), r: d / 2 }, seat: { type: 'plane', p: z(0), n: z(-1) }, tip: { type: 'plane', p: z(-o.length), n: z(-1) } }; }
    case 'hexNut': { const m = S.METRIC[o.size]; return { axis: { type: 'axis', p: z(S.HEX_NUT[o.size].m / 2), n: z(1), r: m.d / 2 }, bottom: { type: 'plane', p: z(0), n: z(-1) }, top: { type: 'plane', p: z(S.HEX_NUT[o.size].m), n: z(1) } }; }
    case 'washer': { const w = S.WASHER[o.size]; return { axis: { type: 'axis', p: z(w.h / 2), n: z(1), r: w.d1 / 2 }, bottom: { type: 'plane', p: z(0), n: z(-1) }, top: { type: 'plane', p: z(w.h), n: z(1) } }; }
    default: return {};
  }
}

// a bolted joint through a stack `grip` mm thick, with a hole for size `size`:
// a washer under the head and under the nut, and the shortest preferred bolt that leaves two pitches past the nut.
// With tapped = depth (mm of thread available in the last part), a cap screw and one washer, engaging 1.5·d.
function fastenerSet(size, grip, opts = {}) {
  if (!SIZE_OK(size)) throw new Error(`no metric size ${size}`);
  const m = S.METRIC[size], w = S.WASHER[size], n = S.HEX_NUT[size];
  if (opts.tapped != null) {
    const want = grip + w.h + Math.min(1.5 * m.d, opts.tapped);
    const L = [...S.BOLT_LENGTHS].reverse().find(x => x <= want + 1e-9 && x >= grip + w.h + m.d) || S.lengthAtLeast(grip + w.h + m.d);
    return { tapped: true, screw: { type: 'socketCap', std: 'ISO 4762', size, length: L }, washers: [{ type: 'washer', std: 'ISO 7089', size }], engage: L - grip - w.h };
  }
  const need = grip + 2 * w.h + n.m + 2 * m.p, L = S.lengthAtLeast(need);
  return { tapped: false, screw: { type: 'hexBolt', std: opts.std || (L > 6 * m.d ? 'ISO 4014' : 'ISO 4017'), size, length: L },
    washers: [{ type: 'washer', std: 'ISO 7089', size }, { type: 'washer', std: 'ISO 7089', size }], nut: { type: 'hexNut', std: 'ISO 4032', size }, protrudes: L - (grip + 2 * w.h + n.m) };
}

return { TYPES, catalog, lengthsFor, make, keyOf, parseKey, normal: spec => spec && spec.type === 'part' ? partNormal(spec) : normal(spec), nameOf, designationOf, refsOf, fastenerSet, volume: vol, revolve, polarPrism, prism, hex };
});
