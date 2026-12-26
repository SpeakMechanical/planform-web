// Planform standard parts: screws, bolts, nuts, washers, pins, inserts and rivets (registered with planform-parts.js).
// Every table names the standard it comes from. Values are nominal sizes, or the maximum where a standard gives a
// range (head heights, across flats), so a part never comes out smaller than the real one. Shapes the standards
// leave to the maker (wing nuts, rivet nuts, heat-set inserts) are marked "approximate" or "typical".
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPartsFasteners = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const need = (name, file) => (root && root[name]) || (typeof require === 'function' ? require('./' + file) : null);
const P = need('PlanformParts', 'planform-parts.js'), S = need('PlanformStandards', 'planform-standards.js');
const { shapes: SH, ISO888, between, rnd, IN, inchLabel } = P;
const table = (keys, rows) => Object.fromEntries(Object.entries(rows).map(([size, v]) => [size, Object.fromEntries(keys.map((k, i) => [k, v[i]]))]));
const T = size => S.threadSpec(size);
const x = (a, b) => `${a}×${b}`;
const TAN30 = Math.tan(Math.PI / 6);
const metricSizes = (...tables) => S.METRIC_SIZES.filter(s => tables.every(t => t[s]));

// a shank from the seat (z = z0) down to the tip at −L with a 45° chamfer of about one pitch: the profile points
function shank(d, L, z0 = 0, c) {
  const r = d / 2; c = Math.min(c == null ? 0.8 : c, r * 0.4);
  return [[r, z0], [r, -L + c], [r - c, -L], [0, -L]];
}
// a thread on a shank face: the whole face, or `len` from the tip (part-threaded bolts)
const threadOn = (G, face, o, size, len) => G.thread(face, size, len > 0 ? { length: len, reversed: true } : {});
const screwRefs = (d, L, top, seat = 0) => ({ axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r: d / 2 }, seat: { type: 'plane', p: [0, 0, seat], n: [0, 0, -1] },
  tip: { type: 'plane', p: [0, 0, -L], n: [0, 0, -1] }, top: { type: 'plane', p: [0, 0, top], n: [0, 0, 1] } });
const nutRefs = (d, h) => ({ axis: { type: 'axis', p: [0, 0, h / 2], n: [0, 0, 1], r: d / 2 }, bottom: { type: 'plane', p: [0, 0, 0], n: [0, 0, -1] }, top: { type: 'plane', p: [0, 0, h], n: [0, 0, 1] } });
// the 30° chamfer on the corners of a hex (head or nut), at height z, on the top (up) or bottom face
function hexChamfer(G, s, z, up = true) {
  const e = s / Math.cos(Math.PI / 6), R = e / 2 + 0.5, dz = (R - s / 2 * 0.95) * TAN30;
  const pts = up ? [[s / 2 * 0.95, z + 0.01], [R, z + 0.01], [R, z - dz]] : [[s / 2 * 0.95, z - 0.01], [R, z + dz], [R, z - 0.01]];
  G.revolve(pts, { cut: true });
}

const families = [];
const add = f => { families.push(f); P.register(f); return f; };
const lengthRange = (lo, hi) => o => between(ISO888, lo(o), hi(o));
const metricScrew = (id, label, standards, aliases, sizes, extra) => add(Object.assign({
  id, label, category: 'Screws and bolts', standards, aliases, thread: 'metric', sizes: () => sizes,
  name: o => `${label} ${o.std} ${x(o.size, o.length)}`, designation: o => `${o.std} ${x(o.size, o.length)}`,
  materials: ['steel', 'zinc', 'black', 'a2', 'a4'],
}, extra));

/* =================== screws and bolts =================== */
// ---- socket head cap screws: ISO 4762 (IS 2269, DIN 912): dk head diameter, k head height, s hex key, t key depth (min)
const SHCS = table(['dk', 'k', 's', 't'], {
  M2: [3.8, 2, 1.5, 1], 'M2.5': [4.5, 2.5, 2, 1.1], M3: [5.5, 3, 2.5, 1.3], M4: [7, 4, 3, 2], M5: [8.5, 5, 4, 2.5], M6: [10, 6, 5, 3], M8: [13, 8, 6, 4], M10: [16, 10, 8, 5],
  M12: [18, 12, 10, 6], M14: [21, 14, 12, 7], M16: [24, 16, 14, 8], M20: [30, 20, 17, 10], M24: [36, 24, 19, 12], M30: [45, 30, 22, 15.5], M36: [54, 36, 27, 19],
});
// DIN 7984 low head: dk, k, s, t
const LOWHEAD = table(['dk', 'k', 's', 't'], {
  M3: [5.5, 2, 2, 1.5], M4: [7, 2.8, 2.5, 2.3], M5: [8.5, 3.5, 3, 2.7], M6: [10, 4, 4, 3], M8: [13, 5, 5, 3.8], M10: [16, 6, 7, 4.5], M12: [18, 7, 8, 4.8], M16: [24, 9, 12, 6.8], M20: [30, 11, 14, 8.6],
});
// ISO 4762 is fully threaded up to about b = 2d + 12; longer screws are threaded for b from the tip
const partThread = (d, L, b) => (L > b + 0.5 * d ? b : 0);
function socketHead(G, o, tb, size = o.size) {
  const t = T(size), d = t.d, L = o.length, h = tb[o.size], c = Math.min(0.5, h.k * 0.08);
  const f = G.revolve([[0, h.k], [h.dk / 2 - c, h.k], [h.dk / 2, h.k - c], [h.dk / 2, 0], ...shank(d, L, 0, 0.8 * t.pitch)]);
  G.cut(SH.hex(h.s), h.k - h.t, h.k + 0.01);
  threadOn(G, f.face(4), o, size, partThread(d, L, 2 * d + 12));
  return screwRefs(d, L, h.k);
}
metricScrew('socket-cap', 'Socket head cap screw', ['ISO 4762', 'IS 2269', 'DIN 912'],
  ['allen', 'allen bolt', 'allen screw', 'allen key bolt', 'shcs', 'cap screw', 'socket', 'socket cap', 'socket head', 'cap head', 'hex socket', 'socket bolt'], Object.keys(SHCS), {
    lengths: lengthRange(o => Math.max(3, 1.5 * T(o.size).d), o => Math.min(300, 20 * T(o.size).d)),
    defaults: { std: 'ISO 4762', size: 'M6', length: 20, material: 'black', grade: '12.9' }, materials: ['black', 'steel', 'zinc', 'a2', 'a4'],
    build: (o, G) => socketHead(G, o, SHCS),
  });
metricScrew('socket-low', 'Low head cap screw', ['DIN 7984'], ['low head', 'low head cap screw', 'low profile allen', 'low head allen'], Object.keys(LOWHEAD), {
  lengths: lengthRange(o => Math.max(5, 1.5 * T(o.size).d), o => 10 * T(o.size).d),
  defaults: { std: 'DIN 7984', size: 'M6', length: 16, material: 'black', grade: '8.8' }, materials: ['black', 'steel', 'zinc', 'a2'],
  build: (o, G) => socketHead(G, o, LOWHEAD),
});

// ---- countersunk socket screws: ISO 10642 (DIN 7991): dk actual head diameter (max), k head height (max), s key, t key depth; 90° head
const CSK = table(['dk', 'k', 's', 't'], {
  M3: [6, 1.7, 2, 1.1], M4: [8, 2.3, 2.5, 1.5], M5: [10, 2.8, 3, 1.9], M6: [12, 3.3, 4, 2.2], M8: [16, 4.4, 5, 3], M10: [20, 5.5, 6, 3.6],
  M12: [24, 6.5, 8, 4.3], M14: [27, 7, 10, 4.5], M16: [30, 7.5, 10, 4.8], M20: [36, 8.5, 12, 5.6],
});
// a countersunk head whose top is z = 0, 90°, a band of (k − (dk − d)/2) at the top edge; L is overall
function cskHead(G, o, dk, k, size = o.size) {
  const t = T(size), r = t.d / 2, band = Math.max(0.05, k - (dk / 2 - r));
  const f = G.revolve([[0, 0], [dk / 2, 0], [dk / 2, -band], [r, -k], ...shank(t.d, o.length, -k, 0.8 * t.pitch).slice(1)]);
  return f;
}
const cskRefs = (d, L, k) => ({ axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r: d / 2 }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] },
  seat: { type: 'cone', p: [0, 0, -k], n: [0, 0, -1], angle: 90 }, tip: { type: 'plane', p: [0, 0, -L], n: [0, 0, -1] } });
metricScrew('socket-csk', 'Countersunk socket screw', ['ISO 10642', 'DIN 7991'],
  ['csk', 'csk bolt', 'csk screw', 'csk allen', 'countersunk', 'counter sunk', 'countersunk bolt', 'flat head', 'flat head socket', 'fhcs'], Object.keys(CSK), {
    lengths: lengthRange(o => Math.max(6, Math.ceil(CSK[o.size].k + 2)), o => Math.min(200, 12 * T(o.size).d)),
    defaults: { std: 'ISO 10642', size: 'M6', length: 16, material: 'black', grade: '10.9' }, materials: ['black', 'steel', 'zinc', 'a2', 'a4'],
    build(o, G) {
      const h = CSK[o.size], d = T(o.size).d, f = cskHead(G, o, h.dk, h.k);
      G.cut(SH.hex(h.s), -h.t, 0.01);
      threadOn(G, f.face(3), o, o.size, partThread(d, o.length, 2 * d + 12));
      return cskRefs(d, o.length, h.k);
    },
  });

// ---- button head socket screws: ISO 7380-1: dk, k, s, t
const BUTTON = table(['dk', 'k', 's', 't'], {
  M3: [5.7, 1.65, 2, 1.04], M4: [7.6, 2.2, 2.5, 1.3], M5: [9.5, 2.75, 3, 1.56], M6: [10.5, 3.3, 4, 2.08], M8: [14, 4.4, 5, 2.6], M10: [17.5, 5.5, 6, 3.12], M12: [21, 6.6, 8, 4.16], M16: [28, 8.8, 10, 5.2],
});
// a domed head from (0, k) down to the edge (dk/2, kc), then the underside at z = 0
function domePath(dk, k, kc) { const a = dk / 2, hgt = k - kc, R = (a * a + hgt * hgt) / (2 * hgt); return [[0, k], { c: [0, k - R], cw: true }, [a, kc], [a, 0]]; }
metricScrew('socket-button', 'Button head socket screw', ['ISO 7380-1'], ['button head', 'button', 'button allen', 'dome head allen', 'bhcs', 'button socket'], Object.keys(BUTTON), {
  lengths: lengthRange(o => Math.max(4, T(o.size).d), o => Math.min(60, 8 * T(o.size).d)),
  defaults: { std: 'ISO 7380-1', size: 'M6', length: 12, material: 'black', grade: '10.9' }, materials: ['black', 'steel', 'zinc', 'a2', 'a4'],
  build(o, G) {
    const t = T(o.size), h = BUTTON[o.size], f = G.revolve([...domePath(h.dk, h.k, h.k * 0.12), ...shank(t.d, o.length, 0, 0.8 * t.pitch)]);
    G.cut(SH.hex(h.s), h.k - h.t, h.k + 0.01);
    threadOn(G, f.face(3), o, o.size);
    return screwRefs(t.d, o.length, h.k);
  },
});

// ---- hex head bolts and screws: ISO 4014 (part thread), ISO 4017 (full thread), IS 1364 (same sizes), IS 1363 (= ISO 4016, grade C)
metricScrew('hex-bolt', 'Hex head bolt', ['ISO 4017', 'ISO 4014', 'IS 1364', 'IS 1363', 'DIN 933', 'DIN 931'],
  ['hex', 'hex bolt', 'hex screw', 'hex head', 'hexagon bolt', 'hex cap screw', 'hhcs', 'bolt'], S.SIZES, {
    lengths: lengthRange(o => Math.max(6, 1.5 * T(o.size).d), o => Math.min(300, 15 * T(o.size).d)),
    defaults: { std: 'ISO 4017', size: 'M10', length: 40, material: 'steel', grade: '8.8' },
    name: o => `Hex ${/4014|931|1363/.test(o.std) ? 'bolt' : 'screw'} ${o.std} ${x(o.size, o.length)}`,
    build(o, G) {
      const t = T(o.size), h = S.HEX_BOLT[o.size], L = o.length, part = /4014|931|1363/.test(o.std);
      G.extrude(SH.hex(h.s), 0, h.k);
      hexChamfer(G, h.s, h.k);
      const f = G.revolve([[0, h.k / 2], [t.d / 2, h.k / 2], ...shank(t.d, L, h.k / 2, 0.8 * t.pitch).slice(1)]);
      threadOn(G, f.face(1), o, o.size, part ? Math.min(L - 0.5 * t.d, S.threadLength(t.d, L)) : 0);
      return screwRefs(t.d, L, h.k);
    },
  });

// ---- flange bolts: ISO 4162: s, dc flange diameter, k overall head height, c flange thickness
const FLANGE_BOLT = table(['s', 'dc', 'k', 'c'], { M5: [8, 11.8, 5.4, 1], M6: [10, 14.2, 6.6, 1.1], M8: [13, 18, 8.1, 1.2], M10: [15, 22.3, 9.2, 1.5], M12: [18, 26.6, 11.5, 1.8], M16: [24, 35, 14.5, 2.4] });
metricScrew('flange-bolt', 'Hex flange bolt', ['ISO 4162', 'DIN 6921'], ['flange bolt', 'flanged bolt', 'flange screw', 'hex flange'], Object.keys(FLANGE_BOLT), {
  lengths: lengthRange(o => 2 * T(o.size).d, o => 10 * T(o.size).d), defaults: { std: 'ISO 4162', size: 'M8', length: 25, material: 'zinc', grade: '8.8' },
  build(o, G) {
    const t = T(o.size), h = FLANGE_BOLT[o.size];
    const f = G.revolve([[0, h.c], [h.dc / 2, h.c * 0.4], [h.dc / 2, 0], ...shank(t.d, o.length, 0, 0.8 * t.pitch)]);
    G.extrude(SH.hex(h.s), h.c * 0.3, h.k);
    hexChamfer(G, h.s, h.k);
    threadOn(G, f.face(3), o, o.size, partThread(t.d, o.length, 2 * t.d + 6));
    return screwRefs(t.d, o.length, h.k);
  },
});

// ---- carriage bolts: DIN 603: dk, k dome height, v square side, f square depth
const CARRIAGE = table(['dk', 'k', 'v', 'f'], { M5: [13.55, 3.3, 5.48, 4.1], M6: [16.55, 3.88, 6.48, 4.6], M8: [20.65, 4.88, 8.58, 5.6], M10: [24.65, 5.38, 10.58, 6.6], M12: [30.65, 6.95, 12.7, 8.75], M16: [38.8, 8.95, 16.7, 12.9] });
metricScrew('carriage-bolt', 'Carriage bolt', ['DIN 603', 'ISO 8677'], ['carriage', 'carriage bolt', 'coach bolt', 'cup square', 'mushroom head'], Object.keys(CARRIAGE), {
  lengths: lengthRange(o => Math.max(16, 2 * T(o.size).d), o => 20 * T(o.size).d), defaults: { std: 'DIN 603', size: 'M8', length: 50, material: 'zinc', grade: '4.6' },
  build(o, G) {
    const t = T(o.size), h = CARRIAGE[o.size];
    G.revolve(domePath(h.dk, h.k, h.k * 0.15).concat([[0, 0]]));
    G.extrude(SH.rect(h.v, h.v), -h.f, 0.01);
    const f = G.revolve([[0, -h.f / 2], [t.d / 2, -h.f / 2], ...shank(t.d, o.length, -h.f / 2, 0.8 * t.pitch).slice(1)]);
    threadOn(G, f.face(1), o, o.size, Math.min(o.length - h.f, S.threadLength(t.d, o.length)));
    return screwRefs(t.d, o.length, h.k);
  },
});

// ---- set (grub) screws with hex socket: ISO 4026 flat, 4027 cone, 4028 dog, 4029 cup point
// s key, t key depth (min), dp dog diameter, z dog length (short), dz cup diameter
const SET = table(['s', 't', 'dp', 'z', 'dz'], {
  M3: [1.5, 1.2, 2, 0.75, 1.4], M4: [2, 1.5, 2.5, 1, 2], M5: [2.5, 2, 3.5, 1.25, 2.5], M6: [3, 2, 4, 1.5, 3], M8: [4, 3, 5.5, 2, 5],
  M10: [5, 4, 7, 2.5, 6], M12: [6, 4.8, 8.5, 3, 8], M16: [8, 6.4, 12, 4, 10], M20: [10, 8, 15, 5, 14],
});
const POINTS = { 'ISO 4026': 'flat', 'ISO 4027': 'cone', 'ISO 4028': 'dog', 'ISO 4029': 'cup' };
add({
  id: 'set-screw', label: 'Set screw (grub screw)', category: 'Screws and bolts', standards: Object.keys(POINTS).concat(['DIN 913', 'DIN 914', 'DIN 915', 'DIN 916']),
  aliases: ['grub', 'grub screw', 'set screw', 'setscrew', 'headless', 'flat point', 'cone point', 'dog point', 'cup point'], thread: 'metric',
  sizes: () => Object.keys(SET), lengths: lengthRange(o => Math.max(2, T(o.size).d * 0.8), o => 6 * T(o.size).d),
  defaults: { std: 'ISO 4026', size: 'M6', length: 8, material: 'black', grade: '45H' }, materials: ['black', 'a2', 'a4'],
  parse(t) {
    const std = /cone/.test(t) ? 'ISO 4027' : /dog/.test(t) ? 'ISO 4028' : /cup/.test(t) ? 'ISO 4029' : /flat point/.test(t) ? 'ISO 4026' : null;
    return std && /grub|set/.test(t) ? { spec: { std }, score: 14 } : null;
  },
  build(o, G) {
    const t = T(o.size), d = t.d, r = d / 2, L = o.length, h = SET[o.size], c = Math.min(0.5 * t.pitch, r * 0.3);
    const kind = POINTS[o.std] || POINTS[{ 'DIN 913': 'ISO 4026', 'DIN 914': 'ISO 4027', 'DIN 915': 'ISO 4028', 'DIN 916': 'ISO 4029' }[o.std]];
    const tip = kind === 'cone' ? [[r, -L + Math.min(r * 0.9, L * 0.4)], [r * 0.1, -L], [0, -L]]
      : kind === 'dog' ? [[r, -L + h.z + 0.3], [h.dp / 2, -L + h.z], [h.dp / 2, -L], [0, -L]]
      : kind === 'cup' ? [[r, -L + (r - h.dz / 2)], [h.dz / 2, -L], [0, -L + h.dz * 0.3]]
      : [[r, -L + c], [r - c, -L], [0, -L]];
    const f = G.revolve([[0, 0], [r - c, 0], [r, -c], ...tip]);
    G.cut(SH.hex(h.s), -Math.min(h.t, L * 0.6), 0.01);
    threadOn(G, f.face(2), o, o.size);
    return { axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] }, tip: { type: 'plane', p: [0, 0, -L], n: [0, 0, -1] } };
  },
  name: o => `Set screw ${o.std} ${x(o.size, o.length)} (${POINTS[o.std] || { 'DIN 913': 'flat', 'DIN 914': 'cone', 'DIN 915': 'dog', 'DIN 916': 'cup' }[o.std]} point)`,
  designation: o => `${o.std} ${x(o.size, o.length)}`,
});

// ---- cross recessed machine screws: ISO 7045 pan head (dk, k) and ISO 7046 countersunk (dk, k), Phillips (H) or Pozi (Z)
const PAN = table(['dk', 'k', 'ph'], { M2: [4, 1.6, 0], 'M2.5': [5, 2.1, 1], M3: [5.6, 2.4, 1], M4: [8, 3.1, 2], M5: [9.5, 3.7, 2], M6: [12, 4.6, 3], M8: [16, 6, 4], M10: [20, 7.5, 4] });
const CSK_CROSS = table(['dk', 'k', 'ph'], { M2: [3.8, 1.2, 0], 'M2.5': [4.7, 1.5, 1], M3: [5.5, 1.65, 1], M4: [8.4, 2.7, 2], M5: [9.3, 2.7, 2], M6: [11.3, 3.3, 3], M8: [15.8, 4.65, 4], M10: [18.3, 5, 4] });
const PH_SIZE = [1.9, 3.1, 4.6, 6.6, 8.6]; // cross width across the recess for PH0..PH4 (approximate, ISO 4757)
const recess = (G, ph, zTop, depth) => { const m = PH_SIZE[ph]; G.cut([SH.cross(m, m * 0.22)], zTop - depth, zTop + 0.01); };
const machineSizes = Object.keys(PAN);
metricScrew('pan-cross', 'Pan head machine screw', ['ISO 7045 H', 'ISO 7045 Z', 'IS 7483'], ['pan head', 'pan', 'pan screw', 'phillips', 'pozi', 'cross head', 'machine screw', 'pan phillips'], machineSizes, {
  lengths: lengthRange(o => Math.max(3, T(o.size).d), o => Math.min(60, 12 * T(o.size).d)), defaults: { std: 'ISO 7045 H', size: 'M4', length: 10, material: 'zinc', grade: '4.8' },
  materials: ['zinc', 'steel', 'black', 'a2', 'a4', 'brass', 'nylon'],
  build(o, G) {
    const t = T(o.size), h = PAN[o.size], rf = h.k * 0.5;
    const f = G.revolve([[0, h.k], [h.dk / 2 - rf, h.k], { c: [h.dk / 2 - rf, h.k - rf], cw: true }, [h.dk / 2, h.k - rf], [h.dk / 2, 0], ...shank(t.d, o.length, 0, 0.8 * t.pitch)]);
    recess(G, h.ph, h.k, h.k * 0.6);
    threadOn(G, f.face(4), o, o.size, partThread(t.d, o.length, 38));
    return screwRefs(t.d, o.length, h.k);
  },
});
metricScrew('csk-cross', 'Countersunk machine screw', ['ISO 7046 H', 'ISO 7046 Z', 'IS 7482'], ['csk phillips', 'countersunk phillips', 'csk cross', 'csk machine screw', 'flat head phillips', 'csk pozi'], machineSizes, {
  lengths: lengthRange(o => Math.max(3, Math.ceil(CSK_CROSS[o.size].k + 1.5)), o => Math.min(60, 12 * T(o.size).d)), defaults: { std: 'ISO 7046 H', size: 'M4', length: 10, material: 'zinc', grade: '4.8' },
  materials: ['zinc', 'steel', 'black', 'a2', 'a4', 'brass'],
  build(o, G) {
    const h = CSK_CROSS[o.size], d = T(o.size).d, f = cskHead(G, o, h.dk, h.k);
    recess(G, h.ph, 0, h.k * 0.75);
    threadOn(G, f.face(3), o, o.size, partThread(d, o.length, 38));
    return cskRefs(d, o.length, h.k);
  },
});

// ---- self-tapping screws for sheet metal: ISO 7049 pan and ISO 7050 countersunk, cross recess, type C point.
// d thread diameter, P pitch, pan dk/k, csk dk/k (ISO 1478 thread)
const ST = table(['d', 'P', 'pdk', 'pk', 'cdk', 'ck', 'ph'], {
  'ST2.2': [2.24, 0.8, 4, 1.6, 3.8, 1.1, 0], 'ST2.9': [2.9, 1.1, 5.6, 2.4, 5.5, 1.7, 1], 'ST3.5': [3.53, 1.3, 7, 2.6, 7.3, 2.35, 2], 'ST4.2': [4.22, 1.4, 8, 3.1, 8.4, 2.6, 2],
  'ST4.8': [4.8, 1.6, 9.5, 3.7, 9.3, 2.8, 2], 'ST5.5': [5.46, 1.8, 11, 4, 10.3, 3, 3], 'ST6.3': [6.25, 1.8, 12, 4.6, 11.3, 3.15, 3],
});
const ST_LENGTHS = [4.5, 6.5, 9.5, 13, 16, 19, 22, 25, 32, 38, 45, 50];
add({
  id: 'self-tapping', label: 'Self-tapping screw', category: 'Screws and bolts', standards: ['ISO 7049', 'ISO 7050'],
  aliases: ['self tapping', 'self-tapping', 'sheet metal screw', 'tapping screw', 'self tapper', 'st screw'], thread: null,
  sizes: () => Object.keys(ST), lengths: o => ST_LENGTHS.filter(L => L >= 2 * ST[o.size].d * 0.9 || L >= 6.5), materials: ['zinc', 'a2', 'black'],
  defaults: { std: 'ISO 7049', size: 'ST4.2', length: 13, material: 'zinc', grade: '' },
  parse(t) { const m = /\bst\s*(\d\.\d)\b/.exec(t); if (!m || !ST['ST' + m[1]]) return null; return { spec: { size: 'ST' + m[1], std: /csk|countersunk|7050/.test(t) ? 'ISO 7050' : 'ISO 7049' }, score: /self|tapping|sheet/.test(t) ? 20 : 12 }; },
  build(o, G) {
    const h = ST[o.size], r = h.d / 2, L = o.length, tip = Math.min(L * 0.4, h.d * 1.2), csk = o.std === 'ISO 7050';
    const tail = [[r, -L + tip], [r * 0.15, -L], [0, -L]];
    if (csk) { const band = Math.max(0.05, h.ck - (h.cdk / 2 - r)); G.revolve([[0, 0], [h.cdk / 2, 0], [h.cdk / 2, -band], [r, -h.ck], ...tail]); recess(G, h.ph, 0, h.ck * 0.75); }
    else { const rf = h.pk * 0.5; G.revolve([[0, h.pk], [h.pdk / 2 - rf, h.pk], { c: [h.pdk / 2 - rf, h.pk - rf], cw: true }, [h.pdk / 2, h.pk - rf], [h.pdk / 2, 0], [r, 0], ...tail]); recess(G, h.ph, h.pk, h.pk * 0.6); }
    G.note(`${o.size} thread to ISO 1478 (P ${h.P}), shown plain`);
    return csk ? cskRefs(h.d, L, h.ck) : screwRefs(h.d, L, h.pk);
  },
  name: o => `Self-tapping screw ${o.std} ${x(o.size, o.length)}`, designation: o => `${o.std} ${x(o.size, o.length)}-C-H`,
});

// ---- lifting eye bolts: DIN 580: d2 eye inside, d3 eye outside, d4 collar, h height above the seat, k collar height, l thread length (approximate ring section)
const EYE = table(['d2', 'd3', 'd4', 'h', 'k', 'l'], { M8: [20, 36, 20, 36, 6, 13], M10: [25, 45, 25, 45, 8, 17], M12: [30, 54, 30, 53, 10, 20.5], M16: [35, 63, 35, 62, 12, 27], M20: [40, 72, 40, 71, 14, 30], M24: [50, 90, 50, 90, 18, 36] });
add({
  id: 'eye-bolt', label: 'Lifting eye bolt', category: 'Screws and bolts', standards: ['DIN 580'], aliases: ['eye bolt', 'eyebolt', 'lifting eye', 'lifting bolt'], thread: 'metric',
  sizes: () => Object.keys(EYE), defaults: { std: 'DIN 580', size: 'M10', material: 'zinc', grade: 'C15E' }, materials: ['zinc', 'a2'],
  build(o, G) {
    const t = T(o.size), h = EYE[o.size], ts = (h.d3 - h.d2) / 2, Rm = (h.d2 + h.d3) / 4, zc = h.h - h.d3 / 2;
    const f = G.revolve([[0, h.k], [h.d4 / 2, h.k], [h.d4 / 2, 0], ...shank(t.d, h.l, 0, 0.8 * t.pitch)]);
    G.revolve([[0, zc - Rm + 0.3 * ts], [ts * 0.45, zc - Rm + 0.3 * ts], [ts * 0.6, h.k - 0.01], [0, h.k - 0.01]]); // the neck
    const sk = G.sketch('XY', zc, [SH.circle(ts / 2, Rm, 0)]);
    G.add('revolution', { sketch: sk.f.id, axis: 'V', angle: 360 }); // the ring, about the Y direction through the eye's centre
    threadOn(G, f.face(3), o, o.size);
    G.note('ring section after DIN 580 overall sizes');
    return Object.assign(screwRefs(t.d, h.l, h.h), { eye: { type: 'axis', p: [0, 0, zc], n: [0, 1, 0], r: h.d2 / 2 } });
  },
  name: o => `Lifting eye bolt ${o.std} ${o.size}`, designation: o => `${o.std} ${o.size}`,
});

// ---- studs: DIN 938 (metal end 1d), DIN 939 (1.25d), DIN 835 (2d); threaded rod DIN 975.
// A stud's frame: z = 0 is the face of the part it screws into, the metal end goes down to −bm, the nut end up to L.
const BM = { 'DIN 938': 1, 'DIN 939': 1.25, 'DIN 835': 2 };
metricScrew('stud', 'Stud', Object.keys(BM), ['stud', 'stud bolt', 'double end stud', 'tap end stud'], S.SIZES.filter(s => T(s).d >= 4), {
  lengths: lengthRange(o => 2 * T(o.size).d, o => 15 * T(o.size).d), defaults: { std: 'DIN 939', size: 'M10', length: 40, material: 'steel', grade: '8.8' },
  build(o, G) {
    const t = T(o.size), r = t.d / 2, bm = rnd(BM[o.std] * t.d, 2), L = o.length, c = Math.min(0.8 * t.pitch, r * 0.4);
    const f = G.revolve([[0, L], [r - c, L], [r, L - c], [r, -bm + c], [r - c, -bm], [0, -bm]]);
    threadOn(G, f.face(2), o, o.size, Math.min(L, S.threadLength(t.d, L)));
    G.thread(f.face(2), o.size, { length: bm });
    return { axis: { type: 'axis', p: [0, 0, 0], n: [0, 0, 1], r }, seat: { type: 'plane', p: [0, 0, 0], n: [0, 0, -1] }, tip: { type: 'plane', p: [0, 0, -bm], n: [0, 0, -1] }, top: { type: 'plane', p: [0, 0, L], n: [0, 0, 1] } };
  },
  name: o => `Stud ${o.std} ${x(o.size, o.length)}`,
});
const ROD_LENGTHS = [50, 100, 150, 200, 250, 300, 400, 500, 600, 750, 1000, 2000, 3000];
metricScrew('threaded-rod', 'Threaded rod', ['DIN 975', 'DIN 976-1'], ['threaded rod', 'threaded bar', 'all thread', 'allthread', 'studding'], S.METRIC_SIZES.filter(s => T(s).d >= 3 && T(s).d <= 36), {
  lengths: () => ROD_LENGTHS, defaults: { std: 'DIN 975', size: 'M8', length: 1000, material: 'zinc', grade: '4.8' },
  build(o, G) {
    const t = T(o.size), r = t.d / 2, L = o.length, c = Math.min(0.8 * t.pitch, r * 0.4);
    const f = G.revolve([[0, 0], [r - c, 0], [r, -c], [r, -L + c], [r - c, -L], [0, -L]]);
    G.thread(f.face(2), o.size, { model: L <= 120 });
    return { axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] }, tip: { type: 'plane', p: [0, 0, -L], n: [0, 0, -1] } };
  },
  name: o => `Threaded rod ${o.std} ${x(o.size, o.length)}`,
});

// ---- inch screws: hex (ASME B18.2.1 for UNC/UNF; BS 1083 for BSW/BSF) and socket head cap (ASME B18.3; BS 2470)
const F = s => P.frac(s);
// hex cap screws, ASME B18.2.1: across flats F and head height H, inch
const HEX_INCH = { '1/4': ['7/16', '5/32'], '5/16': ['1/2', '13/64'], '3/8': ['9/16', '15/64'], '7/16': ['5/8', '9/32'], '1/2': ['3/4', '5/16'], '9/16': ['13/16', '23/64'], '5/8': ['15/16', '25/64'],
  '3/4': ['1-1/8', '15/32'], '7/8': ['1-5/16', '35/64'], '1': ['1-1/2', '39/64'], '1-1/4': ['1-7/8', '25/32'], '1-1/2': ['2-1/4', '15/16'] };
// Whitworth hex heads, BS 1083 (across flats, inch); head height about 0.7 d
const HEX_WHIT = { '1/4': 0.445, '5/16': 0.525, '3/8': 0.6, '7/16': 0.71, '1/2': 0.82, '9/16': 0.92, '5/8': 1.01, '3/4': 1.2, '7/8': 1.3, '1': 1.48, '1-1/4': 1.86, '1-1/2': 2.2 };
// socket head cap screws, ASME B18.3 (BS 2470 for BSW is the same within a few hundredths): head A (inch), key J; head height = d
const SHCS_INCH = { '#4': [0.183, '3/32'], '#6': [0.226, '7/64'], '#8': [0.27, '9/64'], '#10': [0.312, '5/32'], '1/4': [0.375, '3/16'], '5/16': [0.469, '1/4'], '3/8': [0.562, '5/16'], '7/16': [0.656, '3/8'],
  '1/2': [0.75, '3/8'], '5/8': [0.938, '1/2'], '3/4': [1.125, '5/8'], '7/8': [1.312, '3/4'], '1': [1.5, '3/4'] };
const SYS_OF = std => (/\((UNC|UNF|BSW|BSF)\)/.exec(std) || [])[1];
const inchSizes = (heads, std) => Object.keys(heads).filter(s => S.INCH_SYSTEMS[SYS_OF(std)][s]);
const inchStdFor = stds => sz => { const sys = sz.system || 'UNC'; const std = stds.find(s => SYS_OF(s) === sys); return std || null; };
const threadName = o => `${o.size} ${SYS_OF(o.std)}`;
const inchName = (label, o) => `${label} ${S.inchThread(threadName(o)).name} × ${inchLabel(o.length)}`;
const HEX_INCH_STD = ['ASME B18.2.1 (UNC)', 'ASME B18.2.1 (UNF)', 'BS 1083 (BSW)', 'BS 1083 (BSF)'];
add({
  id: 'hex-bolt-inch', label: 'Hex head bolt, inch', category: 'Screws and bolts', standards: HEX_INCH_STD,
  aliases: ['hex', 'hex bolt', 'hex screw', 'hex head', 'hex cap screw', 'bolt', 'whitworth', 'whitworth bolt', 'bsw bolt', 'unc bolt'], thread: 'inch',
  inchStd: inchStdFor(HEX_INCH_STD), sizes: o => inchSizes(/BS 1083/.test(o.std) ? HEX_WHIT : HEX_INCH, o.std),
  lengths: o => P.INCH_LENGTHS.filter(L => L >= 2 * T(threadName(o)).d - 0.1 && L <= 12 * T(threadName(o)).d),
  defaults: { std: 'ASME B18.2.1 (UNC)', size: '1/4', length: rnd(IN, 3), material: 'zinc', grade: 'SAE 5' }, materials: ['zinc', 'steel', 'black', 'a2'],
  build(o, G) {
    const t = T(threadName(o)), whit = /BS 1083/.test(o.std), s = whit ? HEX_WHIT[o.size] * IN : F(HEX_INCH[o.size][0]) * IN, k = whit ? 0.7 * t.d : F(HEX_INCH[o.size][1]) * IN, L = o.length;
    G.extrude(SH.hex(s), 0, k); hexChamfer(G, s, k);
    const f = G.revolve([[0, k / 2], [t.d / 2, k / 2], ...shank(t.d, L, k / 2, 0.8 * t.pitch).slice(1)]);
    threadOn(G, f.face(1), o, threadName(o), L > 6 * IN ? 0 : partThread(t.d, L, 2 * t.d + 6.35));
    if (whit) G.note('BS 1083 head height taken as 0.7 d');
    return screwRefs(t.d, L, k);
  },
  name: o => inchName('Hex bolt', o), designation: o => `${o.std.replace(/ \(.*\)/, '')} ${S.inchThread(threadName(o)).name} × ${inchLabel(o.length)}`,
});
const SHCS_INCH_STD = ['ASME B18.3 (UNC)', 'ASME B18.3 (UNF)', 'BS 2470 (BSW)', 'BS 2470 (BSF)'];
add({
  id: 'socket-cap-inch', label: 'Socket head cap screw, inch', category: 'Screws and bolts', standards: SHCS_INCH_STD,
  aliases: ['allen', 'allen bolt', 'allen screw', 'shcs', 'cap screw', 'socket', 'socket cap', 'socket head', 'cap head', 'hex socket'], thread: 'inch',
  inchStd: inchStdFor(SHCS_INCH_STD), sizes: o => inchSizes(SHCS_INCH, o.std),
  lengths: o => P.INCH_LENGTHS.filter(L => L >= 1.5 * T(threadName(o)).d - 0.1 && L <= 15 * T(threadName(o)).d),
  defaults: { std: 'ASME B18.3 (UNC)', size: '1/4', length: rnd(IN, 3), material: 'black', grade: 'ASTM A574' }, materials: ['black', 'a2'],
  build(o, G) {
    const t = T(threadName(o)), [A, J] = SHCS_INCH[o.size], dk = A * IN, k = t.d, s = F(J) * IN, c = Math.min(0.5, k * 0.08);
    const f = G.revolve([[0, k], [dk / 2 - c, k], [dk / 2, k - c], [dk / 2, 0], ...shank(t.d, o.length, 0, 0.8 * t.pitch)]);
    G.cut(SH.hex(s), k * 0.5, k + 0.01);
    threadOn(G, f.face(4), o, threadName(o), partThread(t.d, o.length, 2 * t.d + 12.7));
    return screwRefs(t.d, o.length, k);
  },
  name: o => inchName('Socket head cap screw', o), designation: o => `${o.std.replace(/ \(.*\)/, '')} ${S.inchThread(threadName(o)).name} × ${inchLabel(o.length)}`,
});

/* =================== nuts =================== */
const metricNut = (id, label, standards, aliases, sizes, extra) => add(Object.assign({
  id, label, category: 'Nuts', standards, aliases, thread: 'metric', sizes: () => sizes, materials: ['zinc', 'steel', 'black', 'a2', 'a4'],
  name: o => `${label} ${o.std} ${o.size}`, designation: o => `${o.std} ${o.size}`,
}, extra));
// a hex nut of height m: chamfered both sides, bored at the nominal diameter (so the bolt it goes on does not show as interference)
function hexNut(G, s, m, d) {
  G.extrude(SH.hex(s), 0, m);
  hexChamfer(G, s, m, true); hexChamfer(G, s, 0, false);
  G.cut(SH.circle(d / 2), -0.01, m + 0.01);
}
const THIN = { M3: 1.8, M4: 2.2, M5: 2.7, M6: 3.2, M8: 4, M10: 5, M12: 6, M14: 7, M16: 8, M20: 10, M24: 12, M30: 15, M36: 18 };
metricNut('hex-nut', 'Hex nut', ['ISO 4032', 'IS 1364', 'DIN 934', 'ISO 4035'], ['nut', 'hex nut', 'hexagon nut', 'full nut', 'thin nut', 'jam nut', 'lock nut thin'], S.SIZES, {
  defaults: { std: 'ISO 4032', size: 'M10', material: 'zinc', grade: '8' },
  parse: t => /thin|jam/.test(t) && /nut/.test(t) ? { spec: { std: 'ISO 4035' }, score: 16 } : null,
  name: o => `${o.std === 'ISO 4035' ? 'Thin hex nut' : 'Hex nut'} ${o.std} ${o.size}`,
  build(o, G) { const n = S.HEX_NUT[o.size], m = o.std === 'ISO 4035' ? THIN[o.size] : n.m, d = T(o.size).d; hexNut(G, n.s, m, d); return nutRefs(d, m); },
});
// nyloc nuts, ISO 7040: h overall height (max); the hex is about 0.6 h and the round collar holds the nylon ring
const NYLOC = { M3: 4.5, M4: 6, M5: 6.8, M6: 8, M8: 9.5, M10: 11.5, M12: 14, M14: 16.4, M16: 18, M20: 22, M24: 27 };
metricNut('nyloc-nut', 'Nyloc nut', ['ISO 7040', 'DIN 985'], ['nyloc', 'nylock', 'nylon lock nut', 'nylon insert lock nut', 'lock nut', 'locknut', 'self locking nut'], Object.keys(NYLOC), {
  defaults: { std: 'ISO 7040', size: 'M6', material: 'zinc', grade: '8' },
  build(o, G) {
    const n = S.HEX_NUT[o.size], h = NYLOC[o.size], hw = rnd(0.62 * h, 2), d = T(o.size).d, rc = n.s * 0.46;
    G.extrude(SH.hex(n.s), 0, hw); hexChamfer(G, n.s, 0, false);
    G.revolve([[d / 2, hw - 0.01], [rc, hw - 0.01], [rc, h - 0.2 * (h - hw)], [rc - 0.2 * (h - hw), h], [d / 2, h]]);
    G.cut(SH.circle(d / 2), -0.01, h + 0.01);
    return nutRefs(d, h);
  },
});
// flange nuts, ISO 4161 (DIN 6923): s, dc flange diameter, m height
const FLANGE_NUT = table(['s', 'dc', 'm'], { M5: [8, 11.8, 5], M6: [10, 14.2, 6], M8: [13, 17.9, 8], M10: [15, 21.8, 10], M12: [18, 26, 12], M16: [24, 34.5, 16], M20: [30, 42.8, 20] });
metricNut('flange-nut', 'Hex flange nut', ['ISO 4161', 'DIN 6923'], ['flange nut', 'flanged nut', 'serrated flange nut', 'collar nut'], Object.keys(FLANGE_NUT), {
  defaults: { std: 'ISO 4161', size: 'M8', material: 'zinc', grade: '8' },
  build(o, G) {
    const h = FLANGE_NUT[o.size], d = T(o.size).d, c = 0.12 * h.m;
    G.revolve([[d / 2, 0], [h.dc / 2, 0], [h.dc / 2, c * 0.4], [h.s * 0.45, c], [d / 2, c]]);
    G.extrude(SH.hex(h.s), c * 0.5, h.m); hexChamfer(G, h.s, h.m);
    G.cut(SH.circle(d / 2), -0.01, h.m + 0.01);
    return nutRefs(d, h.m);
  },
});
// dome (acorn) nuts, DIN 1587: s, h overall height, m hex height
const DOME = table(['s', 'h', 'm'], { M4: [7, 8, 3.2], M5: [8, 10, 4], M6: [10, 12, 5], M8: [13, 15, 6.5], M10: [17, 18, 8], M12: [19, 22, 10], M16: [24, 28, 13], M20: [30, 34, 16] });
metricNut('dome-nut', 'Dome nut', ['DIN 1587'], ['dome nut', 'acorn nut', 'cap nut', 'domed nut', 'cap nut acorn'], Object.keys(DOME), {
  defaults: { std: 'DIN 1587', size: 'M6', material: 'zinc', grade: '6' }, materials: ['zinc', 'a2', 'a4', 'brass'],
  build(o, G) {
    const h = DOME[o.size], d = T(o.size).d, R = h.s * 0.48, zc = h.h - R;
    G.extrude(SH.hex(h.s), 0, h.m); hexChamfer(G, h.s, 0, false);
    G.revolve([[0, h.m - 0.01], [R, h.m - 0.01], [R, zc], { c: [0, zc] }, [0, h.h]]);
    G.cut(SH.circle(d / 2), -0.01, Math.min(h.h - 0.25 * h.s, h.m + 0.6 * d));
    return nutRefs(d, h.h);
  },
});
// square nuts, DIN 557: s side, m height
const SQUARE = table(['s', 'm'], { M5: [8, 4], M6: [10, 5], M8: [13, 6.5], M10: [17, 8], M12: [19, 10], M16: [24, 13] });
metricNut('square-nut', 'Square nut', ['DIN 557', 'DIN 562'], ['square nut', 'square'], Object.keys(SQUARE), {
  defaults: { std: 'DIN 557', size: 'M6', material: 'zinc', grade: '5' },
  build(o, G) { const h = SQUARE[o.size], d = T(o.size).d, m = o.std === 'DIN 562' ? rnd(0.5 * h.m, 2) : h.m; G.extrude(SH.rect(h.s, h.s), 0, m); G.cut(SH.circle(d / 2), -0.01, m + 0.01); return nutRefs(d, m); },
  name: o => `Square nut ${o.std}${o.std === 'DIN 562' ? ' thin' : ''} ${o.size}`,
});
// castle nuts, DIN 935 (ISO 7035 form): s, m overall, w hex height, n slot width
const CASTLE = table(['s', 'm', 'w', 'n'], { M6: [10, 7.5, 5.2, 2], M8: [13, 9.5, 6.5, 2.5], M10: [16, 12, 8, 2.8], M12: [18, 15, 10, 3.5], M16: [24, 19, 13, 4.5], M20: [30, 22, 16, 4.5], M24: [36, 27, 19, 5.5] });
metricNut('castle-nut', 'Castle nut', ['DIN 935', 'ISO 7035'], ['castle nut', 'castellated nut', 'slotted nut', 'crown nut'], Object.keys(CASTLE), {
  defaults: { std: 'DIN 935', size: 'M12', material: 'zinc', grade: '6' },
  build(o, G) {
    const h = CASTLE[o.size], d = T(o.size).d, rc = h.s * 0.45;
    G.extrude(SH.hex(h.s), 0, h.w); hexChamfer(G, h.s, 0, false);
    G.revolve([[d / 2, h.w - 0.01], [rc, h.w - 0.01], [rc, h.m], [d / 2, h.m]]);
    G.cut(SH.circle(d / 2), -0.01, h.m + 0.01);
    for (let i = 0; i < 3; i++) { const a = i * Math.PI / 3, c = Math.cos(a), s = Math.sin(a), L = h.s, w = h.n / 2;
      G.cut({ poly: [[-L, -w], [L, -w], [L, w], [-L, w]].map(([u, v]) => [u * c - v * s, u * s + v * c]) }, h.w + (h.m - h.w) * 0.1, h.m + 0.01); }
    return nutRefs(d, h.m);
  },
});
// wing nuts, DIN 315 (approximate outline: span about 5 d, height 2.6 d, hub 2 d)
metricNut('wing-nut', 'Wing nut', ['DIN 315'], ['wing nut', 'butterfly nut', 'thumb nut'], ['M4', 'M5', 'M6', 'M8', 'M10', 'M12'], {
  defaults: { std: 'DIN 315', size: 'M6', material: 'zinc', grade: '' }, materials: ['zinc', 'a2', 'brass', 'nylon'],
  build(o, G) {
    const d = T(o.size).d, e = 5 * d, hgt = 2.6 * d, hub = 2 * d, mh = 1.25 * d, tw = 0.4 * d;
    G.revolve([[d / 2, 0], [hub / 2, 0], [hub / 2 * 0.8, mh], [d / 2, mh]]);
    const a = e / 2, wing = s => ({ poly: [[0.3 * hub, 0.1], [0.75 * a, 0.3 * mh], [a, 0.7 * hgt], [0.95 * a, 0.88 * hgt], [0.82 * a, 0.98 * hgt], [0.65 * a, hgt], [0.3 * hub, mh]].map(([u, v]) => [s * u, v]) });
    G.extrude([wing(1)], -tw / 2, tw / 2, { plane: 'XZ' }); G.extrude([wing(-1)], -tw / 2, tw / 2, { plane: 'XZ' });
    G.cut(SH.circle(d / 2), -0.01, mh + 0.01);
    G.note('DIN 315 outline: span, height and hub from the standard\'s proportions');
    return nutRefs(d, mh);
  },
});
// inch hex nuts, ASME B18.2.2 (across flats as the hex bolt, height 7/8 d) and BS 1083 for Whitworth (height 0.8 d)
const NUT_INCH_STD = ['ASME B18.2.2 (UNC)', 'ASME B18.2.2 (UNF)', 'BS 1083 (BSW)', 'BS 1083 (BSF)'];
add({
  id: 'hex-nut-inch', label: 'Hex nut, inch', category: 'Nuts', standards: NUT_INCH_STD, aliases: ['nut', 'hex nut', 'whitworth nut', 'bsw nut', 'unc nut'], thread: 'inch',
  inchStd: inchStdFor(NUT_INCH_STD), sizes: o => inchSizes(/BS 1083/.test(o.std) ? HEX_WHIT : HEX_INCH, o.std),
  defaults: { std: 'ASME B18.2.2 (UNC)', size: '1/4', material: 'zinc', grade: 'Grade 5' }, materials: ['zinc', 'steel', 'a2'],
  build(o, G) { const t = T(threadName(o)), whit = /BS 1083/.test(o.std), s = whit ? HEX_WHIT[o.size] * IN : F(HEX_INCH[o.size][0]) * IN, m = rnd((whit ? 0.8 : 0.875) * t.d, 3); hexNut(G, s, m, t.d); return nutRefs(t.d, m); },
  name: o => `Hex nut ${S.inchThread(threadName(o)).name}`, designation: o => `${o.std.replace(/ \(.*\)/, '')} ${S.inchThread(threadName(o)).name}`,
});

/* =================== washers =================== */
// ISO 7093 large (d1, d2, h); fender (repair) washers, trade sizes about 3–4 × d; serrated DIN 6798 A (d1, d2, s, teeth)
const LARGE = table(['d1', 'd2', 'h'], { M3: [3.2, 9, 0.8], M4: [4.3, 12, 1], M5: [5.3, 15, 1.2], M6: [6.4, 18, 1.6], M8: [8.4, 24, 2], M10: [10.5, 30, 2.5], M12: [13, 37, 3], M16: [17, 50, 3], M20: [22, 60, 4], M24: [26, 72, 5] });
const FENDER = table(['d1', 'd2', 'h'], { M4: [4.3, 16, 1.2], M5: [5.3, 20, 1.5], M6: [6.4, 25, 1.5], M8: [8.4, 30, 2], M10: [10.5, 40, 2], M12: [13, 50, 2.5] });
const SPRING = table(['d1', 'd2', 's'], { M3: [3.1, 6.2, 0.8], M4: [4.1, 7.6, 0.9], M5: [5.1, 9.2, 1.2], M6: [6.1, 11.8, 1.6], M8: [8.2, 14.8, 2], M10: [10.2, 18.1, 2.2], M12: [12.2, 21.1, 2.5], M16: [16.2, 27.4, 3.5], M20: [20.2, 33.6, 4], M24: [24.5, 40, 5] });
const SERRATED = table(['d1', 'd2', 's', 'n'], { M3: [3.2, 6, 0.4, 6], M4: [4.3, 8, 0.5, 8], M5: [5.3, 10, 0.6, 8], M6: [6.4, 11, 0.7, 9], M8: [8.4, 15, 0.8, 9], M10: [10.5, 18, 0.9, 10], M12: [13, 20.5, 1, 10], M16: [17, 26, 1.2, 12] });
const WASHER_STD = { 'ISO 7089': S.WASHER, 'IS 2016': S.WASHER, 'DIN 125-A': S.WASHER, 'ISO 7093': LARGE, 'DIN 9021': LARGE, 'Fender': FENDER };
add({
  id: 'washer', label: 'Plain washer', category: 'Washers', standards: Object.keys(WASHER_STD), aliases: ['washer', 'flat washer', 'plain washer', 'large washer', 'penny washer', 'fender washer', 'repair washer', 'form a'], thread: 'metric',
  sizes: o => Object.keys(WASHER_STD[o.std] || {}), materials: ['zinc', 'steel', 'a2', 'a4', 'brass', 'nylon'],
  defaults: { std: 'ISO 7089', size: 'M10', material: 'zinc', grade: '200 HV' },
  parse: t => /large|9021|7093/.test(t) && /washer/.test(t) ? { spec: { std: /9021/.test(t) ? 'DIN 9021' : 'ISO 7093' }, score: 16 } : /fender|penny|repair/.test(t) ? { spec: { std: 'Fender' }, score: 16 } : null,
  build(o, G) { const w = WASHER_STD[o.std][o.size]; G.extrude([SH.circle(w.d2 / 2), SH.circle(w.d1 / 2)], 0, w.h); return nutRefs(w.d1, w.h); },
  name: o => `${o.std === 'Fender' ? 'Fender washer' : /7093|9021/.test(o.std) ? 'Large washer' : 'Washer'} ${o.std === 'Fender' ? '' : o.std + ' '}${o.size}`,
  designation: o => o.std === 'Fender' ? `Fender washer ${o.size} ${x(WASHER_STD[o.std][o.size].d2, WASHER_STD[o.std][o.size].h)}` : `${o.std} ${o.size}`,
});
add({
  id: 'spring-washer', label: 'Spring washer', category: 'Washers', standards: ['DIN 127 B'], aliases: ['spring washer', 'split washer', 'lock washer', 'split lock washer', 'helical spring washer'], thread: 'metric',
  sizes: () => Object.keys(SPRING), defaults: { std: 'DIN 127 B', size: 'M8', material: 'zinc', grade: '' }, materials: ['zinc', 'black', 'a2', 'a4'],
  build(o, G) { const w = SPRING[o.size], gap = w.s * 0.6; G.extrude([SH.circle(w.d2 / 2), SH.circle(w.d1 / 2)], 0, w.s); G.cut(SH.rect(gap, (w.d2 - w.d1) / 2 + 1, 0, -(w.d1 + w.d2) / 4), -0.01, w.s + 0.01); G.note('shown flat, without the helical twist'); return nutRefs(w.d1, w.s); },
  name: o => `Spring washer ${o.std} ${o.size}`, designation: o => `${o.std} ${o.size}`,
});
add({
  id: 'serrated-washer', label: 'Serrated lock washer', category: 'Washers', standards: ['DIN 6798 A'], aliases: ['serrated washer', 'tooth washer', 'star washer', 'external tooth', 'shakeproof washer'], thread: 'metric',
  sizes: () => Object.keys(SERRATED), defaults: { std: 'DIN 6798 A', size: 'M6', material: 'zinc', grade: '' }, materials: ['zinc', 'a2'],
  build(o, G) {
    const w = SERRATED[o.size], ro = w.d2 / 2, depth = (ro - w.d1 / 2) * 0.45, width = TAU_PI(ro) / w.n * 0.4;
    G.extrude([SH.circle(ro), SH.circle(w.d1 / 2)], 0, w.s);
    const notch = G.cut(SH.rect(width, depth * 2, 0, ro), -0.01, w.s + 0.01);
    G.polar([notch], w.n);
    G.note('teeth shown flat, not twisted');
    return nutRefs(w.d1, w.s);
  },
  name: o => `Serrated lock washer ${o.std} ${o.size}`, designation: o => `${o.std} ${o.size}`,
});
function TAU_PI(r) { return 2 * Math.PI * r; }

/* =================== pins =================== */
// parallel pins: ISO 8734 (hardened), ISO 2338 (unhardened), IS 2393; rounded or chamfered ends. Frame: top at 0, down to −L.
add({
  id: 'dowel', label: 'Dowel pin', category: 'Pins', standards: ['ISO 8734', 'ISO 2338', 'IS 2393', 'DIN 6325'], aliases: ['dowel', 'dowel pin', 'parallel pin', 'locating pin', 'pin'], thread: null,
  sizes: () => S.DOWELS.map(String), lengths: o => between(ISO888, 2 * +o.size, Math.max(10, 10 * +o.size)),
  defaults: { std: 'ISO 8734', size: '6', length: 30, material: 'steel', grade: 'm6' }, materials: ['steel', 'a2'],
  parse(t) { const m = /(?:^|\s)(?:d|ø|dia)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×)\s*(\d+)/.exec(t) || /dowel\D*(\d+(?:\.\d+)?)\s*(?:x|×|\s)\s*(\d+)/.exec(t); if (!m || !/dowel|pin/.test(t) || /roll|spring|clevis|split|cotter|slotted|tension/.test(t) || !S.DOWELS.includes(+m[1])) return null; return { spec: { size: String(+m[1]), length: +m[2] }, score: 18 }; },
  build(o, G) { const r = +o.size / 2, c = Math.min(0.3 + +o.size * 0.1, r * 0.5), L = o.length; G.revolve([[0, 0], [r - c, 0], [r, -c], [r, -L + c], [r - c, -L], [0, -L]]); return { axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] }, tip: { type: 'plane', p: [0, 0, -L], n: [0, 0, -1] } }; },
  name: o => `Dowel pin ${o.std} ${o.size}×${o.length}`, designation: o => `${o.std} ${o.size} ${o.grade || 'm6'} × ${o.length}`,
});
// spring (roll) pins, ISO 8752 heavy: wall thickness s by nominal d; a slit of about 0.4 d
const ROLL = { 1: 0.2, 1.5: 0.3, 2: 0.4, 2.5: 0.5, 3: 0.6, 4: 0.8, 5: 1, 6: 1.2, 8: 1.5, 10: 2, 12: 2.5, 16: 3 };
add({
  id: 'spring-pin', label: 'Spring pin (roll pin)', category: 'Pins', standards: ['ISO 8752', 'DIN 1481'], aliases: ['spring pin', 'roll pin', 'slotted pin', 'tension pin', 'slotted spring pin'], thread: null,
  sizes: () => Object.keys(ROLL), lengths: o => between(ISO888, 4 * +o.size > 10 ? 2 * +o.size : 4, 10 * +o.size), defaults: { std: 'ISO 8752', size: '4', length: 20, material: 'steel', grade: '' },
  materials: ['steel', 'a2'],
  parse(t) { const m = /(\d+(?:\.\d+)?)\s*(?:x|×)\s*(\d+)/.exec(t); return m && /roll|spring pin|slotted|tension/.test(t) && ROLL[+m[1]] ? { spec: { size: String(+m[1]), length: +m[2] }, score: 18 } : null; },
  build(o, G) { const d = +o.size, s = ROLL[o.size], L = o.length; G.extrude([SH.circle(d / 2), SH.circle(d / 2 - s)], -L, 0); G.cut(SH.rect(0.4 * d * 0.5, s * 3, 0, -d / 2), -L - 0.01, 0.01); return { axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r: d / 2 }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] } }; },
  name: o => `Spring pin ${o.std} ${o.size}×${o.length}`, designation: o => `${o.std} ${o.size}×${o.length}`,
});
// clevis pins with head and split-pin hole, ISO 2341 B: dk head, k head height, d1 hole, le hole from the end
const CLEVIS = table(['dk', 'k', 'd1', 'le'], { 4: [6, 1, 1, 2.2], 5: [8, 1.6, 1.2, 2.9], 6: [10, 2, 1.6, 3.2], 8: [14, 3, 2, 3.5], 10: [18, 4, 3.2, 4.5], 12: [20, 4, 3.2, 5.5], 16: [25, 4.5, 4, 6], 20: [30, 5, 5, 8] });
add({
  id: 'clevis-pin', label: 'Clevis pin', category: 'Pins', standards: ['ISO 2341 B', 'DIN 1444'], aliases: ['clevis', 'clevis pin', 'headed pin', 'pivot pin'], thread: null,
  sizes: () => Object.keys(CLEVIS), lengths: o => between(ISO888, 2 * +o.size, 10 * +o.size), defaults: { std: 'ISO 2341 B', size: '8', length: 30, material: 'zinc', grade: '' }, materials: ['zinc', 'steel', 'a2'],
  parse(t) { const m = /(\d+)\s*(?:x|×)\s*(\d+)/.exec(t); return m && /clevis/.test(t) && CLEVIS[m[1]] ? { spec: { size: m[1], length: +m[2] }, score: 18 } : null; },
  build(o, G) {
    const d = +o.size, h = CLEVIS[o.size], L = o.length, c = Math.min(0.5, d * 0.08);
    G.revolve([[0, h.k], [h.dk / 2 - c, h.k], [h.dk / 2, h.k - c], [h.dk / 2, 0], [d / 2, 0], [d / 2, -L + c], [d / 2 - c, -L], [0, -L]]);
    G.cut(SH.circle(h.d1 / 2, 0, -L + h.le + h.d1 / 2), -d, d, { plane: 'XZ' });
    return Object.assign(screwRefs(d, L, h.k), { hole: { type: 'axis', p: [0, 0, -L + h.le + h.d1 / 2], n: [0, 1, 0], r: h.d1 / 2 } });
  },
  name: o => `Clevis pin ${o.std} ${o.size}×${o.length}`, designation: o => `${o.std} ${o.size}×${o.length}`,
});
// split pins, ISO 1234: d leg (max), c eye, a long-leg extra; legs as two half rounds, the eye as a flat ring
add({
  id: 'split-pin', label: 'Split pin (cotter pin)', category: 'Pins', standards: ['ISO 1234', 'IS 549'], aliases: ['split pin', 'cotter pin', 'cotter'], thread: null,
  sizes: () => Object.keys(S.SPLIT_PINS), lengths: o => between(ISO888, +o.size * 3, +o.size * 20), defaults: { std: 'ISO 1234', size: '4', length: 32, material: 'zinc', grade: '' }, materials: ['zinc', 'a2'],
  build(o, G) {
    const p = S.SPLIT_PINS[o.size], r = p.d / 2, L = o.length, half = s => ({ poly: Array.from({ length: 13 }, (_, i) => { const a = s > 0 ? -Math.PI / 2 + Math.PI * i / 12 : Math.PI / 2 + Math.PI * i / 12; return [s * 0.02 + r * Math.cos(a) * 0.98, r * Math.sin(a)]; }) });
    G.extrude([half(1)], -L, 0); G.extrude([half(-1)], -L + p.a, 0);
    const R = p.c / 2; G.extrude([SH.circle(R, 0, R - r * 0.5), SH.circle(R - p.d, 0, R - r * 0.5)], -r, r, { plane: 'XZ' });
    G.note('the eye is shown as a flat ring');
    return { axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r: p.d }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] } };
  },
  name: o => `Split pin ${o.std} ${o.size}×${o.length}`, designation: o => `${o.std} ${o.size}×${o.length}`,
});

/* =================== inserts and rivets =================== */
// heat-set threaded inserts for plastic (typical knurled brass sizes): OD, length, hole diameter to melt into
const HEATSET = table(['D', 'L', 'hole'], { M2: [3.6, 4, 3.2], 'M2.5': [4.6, 5.7, 3.6], M3: [4.6, 5.7, 4], M4: [6.3, 8.1, 5.6], M5: [7.1, 9.5, 6.4], M6: [8.7, 12.7, 8] });
add({
  id: 'heat-set-insert', label: 'Heat-set insert', category: 'Inserts and rivets', standards: ['Typical'], aliases: ['heat set', 'heat-set', 'heatset', 'threaded insert', 'brass insert', 'knurled insert', 'insert'], thread: 'metric',
  sizes: () => Object.keys(HEATSET), defaults: { std: 'Typical', size: 'M3', material: 'brass', grade: '' }, materials: ['brass'],
  build(o, G) {
    const h = HEATSET[o.size], d = T(o.size).d, R = h.D / 2, g = (R - h.hole / 2) * 0.8, L = h.L;
    G.revolve([[d / 2, 0], [R, 0], [R, -L * 0.3], [R - g, -L * 0.38], [R - g, -L * 0.45], [R, -L * 0.55], [R, -L * 0.85], [R - g, -L], [d / 2, -L]]);
    G.note(`press into a Ø${h.hole} hole at least ${rnd(L + 1, 1)} deep`);
    return { axis: { type: 'axis', p: [0, 0, -L / 2], n: [0, 0, 1], r: R }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] }, bottom: { type: 'plane', p: [0, 0, -L], n: [0, 0, -1] } };
  },
  name: o => `Heat-set insert ${o.size} Ø${HEATSET[o.size].D}×${HEATSET[o.size].L}`, designation: o => `Heat-set insert ${o.size}×${HEATSET[o.size].L}, hole Ø${HEATSET[o.size].hole}`,
});
// wire thread inserts, DIN 8140 (Helicoil): length n × d; outside about d + 1.3 P (the STI tap's major diameter)
const WTI_N = [1, 1.5, 2, 2.5, 3];
add({
  id: 'wire-insert', label: 'Wire thread insert', category: 'Inserts and rivets', standards: ['DIN 8140'], aliases: ['helicoil', 'heli coil', 'wire thread insert', 'thread repair', 'coil insert'], thread: 'metric',
  sizes: () => S.METRIC_SIZES.filter(s => T(s).d >= 2 && T(s).d <= 24), lengths: o => WTI_N.map(n => rnd(n * T(o.size).d, 2)),
  defaults: { std: 'DIN 8140', size: 'M6', length: 9, material: 'a2', grade: '1.4301' }, materials: ['a2'],
  build(o, G) { const t = T(o.size), ro = rnd(t.d / 2 + 0.65 * t.pitch, 3); G.extrude([SH.circle(ro), SH.circle(t.d / 2)], -o.length, 0); G.note(`tap the hole with an STI ${t.name} tap (Ø${rnd(t.d + 1.3 * t.pitch, 2)} major); shown as a sleeve`); return { axis: { type: 'axis', p: [0, 0, -o.length / 2], n: [0, 0, 1], r: ro }, top: { type: 'plane', p: [0, 0, 0], n: [0, 0, 1] } }; },
  name: o => `Wire thread insert ${o.std} ${o.size} × ${+(o.length / T(o.size).d).toFixed(1)}D`, designation: o => `${o.std} ${o.size} × ${+(o.length / T(o.size).d).toFixed(1)}D`,
});
// rivet nuts, flat head, round knurled body (typical): body D, head Dh × t, length L
const RIVNUT = table(['D', 'Dh', 't', 'L'], { M3: [5, 7, 0.8, 9.5], M4: [6, 9, 1, 10.5], M5: [7, 10, 1, 12], M6: [9, 13, 1.5, 15], M8: [11, 16, 1.5, 18], M10: [13, 19, 2, 22] });
add({
  id: 'rivet-nut', label: 'Rivet nut', category: 'Inserts and rivets', standards: ['Typical'], aliases: ['rivet nut', 'rivnut', 'nutsert', 'blind nut', 'threaded rivet'], thread: 'metric',
  sizes: () => Object.keys(RIVNUT), defaults: { std: 'Typical', size: 'M5', material: 'zinc', grade: '' }, materials: ['zinc', 'a2', 'aluminium'],
  build(o, G) { const h = RIVNUT[o.size], d = T(o.size).d; G.revolve([[d / 2, h.t], [h.Dh / 2, h.t], [h.Dh / 2, 0], [h.D / 2, 0], [h.D / 2, -(h.L - h.t)], [d / 2, -(h.L - h.t)]]); G.note(`fit in a Ø${rnd(h.D + 0.1, 1)} hole`); return screwRefs(h.D, h.L - h.t, h.t); },
  name: o => `Rivet nut ${o.size} Ø${RIVNUT[o.size].D}`, designation: o => `Rivet nut ${o.size}, flat head, Ø${RIVNUT[o.size].D}×${RIVNUT[o.size].L}`,
});
// blind (pop) rivets, ISO 15983 open end, dome head: dk ≈ 2 d, k ≈ 0.4 d (approximate head)
const BLIND = ['2.4', '3', '3.2', '4', '4.8', '5', '6.4'];
add({
  id: 'blind-rivet', label: 'Blind rivet', category: 'Inserts and rivets', standards: ['ISO 15983', 'ISO 15977'], aliases: ['pop rivet', 'blind rivet', 'rivet'], thread: null,
  sizes: () => BLIND, lengths: () => [4, 6, 8, 10, 12, 14, 16, 18, 20, 25], defaults: { std: 'ISO 15977', size: '4', length: 10, material: 'aluminium', grade: '' }, materials: ['aluminium', 'a2', 'steel'],
  parse(t) { const m = /(\d(?:\.\d)?)\s*(?:x|×)\s*(\d+)/.exec(t); return m && /rivet/.test(t) && !/nut/.test(t) && BLIND.includes(m[1]) ? { spec: { size: m[1], length: +m[2] }, score: 18 } : null; },
  build(o, G) { const d = +o.size, dk = 2 * d, k = 0.4 * d, L = o.length; G.revolve([[0.3 * d, k], [dk / 2 - k, k], { c: [dk / 2 - k, 0], cw: true }, [dk / 2, 0], [d / 2, 0], [d / 2, -L], [0.3 * d, -L]]); return screwRefs(d, L, k); },
  name: o => `Blind rivet ${o.std} Ø${o.size}×${o.length}`, designation: o => `${o.std} ${o.size}×${o.length}`,
});
// solid rivets with round head, DIN 660: dk = 1.75 d, k = 0.6 d
add({
  id: 'solid-rivet', label: 'Solid rivet', category: 'Inserts and rivets', standards: ['DIN 660', 'ISO 1051'], aliases: ['solid rivet', 'round head rivet', 'snap head rivet'], thread: null,
  sizes: () => ['2', '2.5', '3', '4', '5', '6', '8', '10'], lengths: o => between(ISO888, 2 * +o.size, 10 * +o.size), defaults: { std: 'DIN 660', size: '4', length: 12, material: 'steel', grade: '' },
  materials: ['steel', 'aluminium', 'brass', 'a2'],
  build(o, G) { const d = +o.size, dk = 1.75 * d, k = 0.6 * d, L = o.length, R = (dk * dk / 4 + k * k) / (2 * k); G.revolve([[0, k], { c: [0, k - R], cw: true }, [dk / 2, 0], [d / 2, 0], [d / 2, -L], [0, -L]]); return screwRefs(d, L, k); },
  name: o => `Solid rivet ${o.std} ${o.size}×${o.length}`, designation: o => `${o.std} ${o.size}×${o.length}`,
});

/* =================== which fastener for a hole =================== */
// the screw for a Part Design hole: { kind: 'cbore' | 'csink' | 'tapped' | 'simple', size, depth } → a spec
function forHole(hole) {
  const size = hole.size || 'M6', d = (() => { try { return T(size).d; } catch (_) { return 6; } })();
  if (hole.kind === 'csink') return { family: 'socket-csk', size, length: Math.max(6, hole.depth || 2 * d) };
  if (hole.kind === 'tapped') return { family: 'socket-cap', size, length: Math.max(6, (hole.grip || 0) + Math.min(1.5 * d, hole.threadDepth || 2 * d)) };
  if (hole.kind === 'cbore') return { family: 'socket-cap', size, length: Math.max(6, (hole.depth || 2 * d) - (hole.cbDepth || 0) + 1.5 * d) };
  return { family: 'hex-bolt', size, length: Math.max(10, (hole.depth || 2 * d) + 2 * d) };
}

return { families, SHCS, LOWHEAD, CSK, BUTTON, SET, PAN, CSK_CROSS, ST, EYE, NYLOC, FLANGE_NUT, FLANGE_BOLT, DOME, SQUARE, CASTLE, LARGE, SPRING, SERRATED, HEATSET, RIVNUT, CLEVIS, shank, forHole };
});
