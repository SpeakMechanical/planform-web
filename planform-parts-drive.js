// Planform standard parts: bearings, housed bearings, shaft parts, seals, pulleys, sprockets, lead and ball screws,
// linear rails and springs (registered with planform-parts.js).
// Every table names the standard (or the trade catalogue) it comes from. Values are nominal sizes, or the maximum where
// a standard gives a range. Bearings are drawn as their rings, shields and cups (no balls or rollers), so their outside
// matches the standard's boundary dimensions; the internal split between the rings is a drawing rule, given below.
// Size words that the common parser does not know ("6204 2rs", "gt2 20t 5mm bore", "mgn12 300", "o-ring 20x2",
// "tr8 lead screw 300") are read by each family's parse.
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPartsDrive = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const need = (name, file) => (root && root[name]) || (typeof require === 'function' ? require('./' + file) : null);
const P = need('PlanformParts', 'planform-parts.js'), S = need('PlanformStandards', 'planform-standards.js');
const { shapes: SH, rnd } = P;
const TAU = Math.PI * 2, D2R = Math.PI / 180;
const table = (keys, rows) => Object.fromEntries(Object.entries(rows).map(([size, v]) => [size, Object.fromEntries(keys.map((k, i) => [k, v[i]]))]));
const f3 = v => String(rnd(+v, 3));
const x = (...a) => a.map(f3).join('×');
const NUM = '(\\d+(?:\\.\\d+)?)';
const axis = (p, r, n = [0, 0, 1]) => ({ type: 'axis', p, n, r });
const plane = (p, n) => ({ type: 'plane', p, n });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const families = [];
const add = f => { families.push(f); P.register(f); return f; };

/* ---------------- shared geometry ---------------- */
// a ring section in (r, z) with 45° chamfers c on its four corners
function ringPts(r0, r1, z0, z1, c = 0) {
  if (!(c > 1e-9)) return [[r0, z0], [r1, z0], [r1, z1], [r0, z1]];
  return [[r0 + c, z0], [r1 - c, z0], [r1, z0 + c], [r1, z1 - c], [r1 - c, z1], [r0 + c, z1], [r0, z1 - c], [r0, z0 + c]];
}
// a radial tapped hole along +Y (a set screw) at height z, from just inside rIn out past rOut, with a cosmetic thread
function radialTap(G, size, z, rIn, rOut) {
  const t = S.threadSpec(size), f = G.cut(SH.circle(t.tapDrill / 2, 0, z), -(rOut + 1), -Math.max(0, rIn - 0.5), { plane: 'XZ' });
  G.thread(`${f.id}:side:${f.segIds[0][0]}`, size, { model: false });
  return f;
}
// the outline of a circle R at the origin and two lobes r at (±c, 0), joined by their outer tangents (a two-bolt flange)
function lobes(R, r, c) {
  const th = Math.acos((R - r) / c), C = Math.cos(th), Sn = Math.sin(th);
  return { path: [[c + r * C, -r * Sn], { c: [c, 0] }, [c + r * C, r * Sn], [R * C, R * Sn], { c: [0, 0] }, [-R * C, R * Sn], [-c - r * C, r * Sn], { c: [-c, 0] }, [-c - r * C, -r * Sn], [-R * C, -R * Sn], { c: [0, 0] }, [R * C, -R * Sn]] };
}
// a C-shaped ring (circlips, E-clips) s thick: the annulus ri..ro with its mouth |x| < u cut open at +Y. (Drawn as an
// annulus and a cut rather than one outline: an arc that a loop runs against its own direction keeps that direction
// in planform-body.js's exact plan, and the kernel then cannot close the loop.)
function cRing(G, ri, ro, u, s) {
  G.extrude([SH.circle(ro), SH.circle(ri)], 0, s);
  G.cut(SH.rect(2 * u, ro + 1, 0, (ro + 1) / 2), -1, s + 1);
}
// the first number in t after removing the given matched text
const numsIn = t => (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
const bareNum = t => { const m = /(?:^|\s)(\d+(?:\.\d+)?)(?:\s*mm)?(?=\s|$)/.exec(t); return m ? +m[1] : null; };
const nearest = (list, v) => list.reduce((b, a) => Math.abs(a - v) < Math.abs(b - v) - 1e-9 ? a : b, list[0]);

/* ======================= BEARINGS ======================= */
// ISO 582 smallest chamfer rs min, by outside diameter (a 45° chamfer is drawn at this size)
const rsOf = (D, w) => Math.min(w * 0.15, D <= 10 ? 0.1 : D <= 19 ? 0.2 : D <= 28 ? 0.3 : D <= 55 ? 0.6 : D <= 90 ? 1 : 1.1);
// Drawing rule for the rings of a ball bearing: with w = (D − d) / 2 the inner ring runs from d / 2 to d / 2 + 0.32 w and
// the outer ring from D / 2 − 0.32 w to D / 2; shields (ZZ) and seals (2RS) close the gap 4 % of B in from each face.
function ballRings(G, d, D, B, seal, outer) {
  const w = (D - d) / 2, c = rsOf(D, w), ri = d / 2 + 0.32 * w, ro = D / 2 - 0.32 * w;
  G.revolve(ringPts(d / 2, ri, 0, B, c));
  const side = outer || [[D / 2 - c, 0], [D / 2, c], [D / 2, B - c], [D / 2 - c, B]];
  if (!seal) G.revolve([...side, [ro + c, B], [ro, B - c], [ro, c], [ro + c, 0]]);
  else {
    const e = Math.max(0.15, 0.04 * B), ts = Math.max(0.25, 0.06 * B), rs = ri + Math.max(0.1, 0.04 * w);
    G.revolve([...side, [ro, B], [ro, B - e], [rs, B - e], [rs, B - e - ts], [ro, B - e - ts], [ro, e + ts], [rs, e + ts], [rs, e], [ro, e], [ro, 0]]);
  }
  return { ri, ro };
}
const bearingRefs = (d, D, B, z0 = 0) => ({ bore: axis([0, 0, z0 + B / 2], d / 2), outer: axis([0, 0, z0 + B / 2], D / 2), face1: plane([0, 0, z0], [0, 0, -1]), face2: plane([0, 0, z0 + B], [0, 0, 1]) });
const SEAL_WORD = t => /(?:^|[\s-])(2rs1|2rsr|2rs|rs|llu|ddu|2rsh|sealed|rubber sealed)(?=\s|$)/.test(t) ? '-2RS' : /(?:^|[\s-])(zz|2z|z|zzc3|shielded|metal shield)(?=\s|$)/.test(t) ? '-ZZ' : '';

// deep-groove ball bearings, ISO 15 (IS 6455): bore d, outside D, width B. The 60, 62 and 63 series up to 6x10 are
// planform-standards.js BEARINGS (the hardware library's), so a part moved from there keeps its size.
const DG = Object.assign({}, S.BEARINGS);
[['68', [[10, 19, 5], [12, 21, 5], [15, 24, 5], [17, 26, 5], [20, 32, 7], [25, 37, 7], [30, 42, 7], [35, 47, 7], [40, 52, 7], [45, 58, 7], [50, 65, 7]]],
 ['69', [[10, 22, 6], [12, 24, 6], [15, 28, 7], [17, 30, 7], [20, 37, 9], [25, 42, 9], [30, 47, 9], [35, 55, 10], [40, 62, 12], [45, 68, 12], [50, 72, 12]]],
].forEach(([series, list]) => list.forEach(([d, D, B], i) => { DG[series + String(i).padStart(2, '0')] = { d, D, B }; }));
// ISO 15 bores under 10 mm: the bore is the last digit
Object.entries({ 604: [4, 12, 4], 605: [5, 14, 5], 606: [6, 17, 6], 607: [7, 19, 6], 608: [8, 22, 7], 609: [9, 24, 7], 623: [3, 10, 4], 624: [4, 13, 5], 625: [5, 16, 5],
  626: [6, 19, 6], 627: [7, 22, 7], 629: [9, 26, 8], 688: [8, 16, 5], 698: [8, 19, 6] }).forEach(([k, [d, D, B]]) => { DG[k] = { d, D, B }; });
const dgCode = size => String(size).replace(/-.*$/, '');
add({
  id: 'bearing-ball', label: 'Deep-groove ball bearing', category: 'Bearings', standards: ['ISO 15', 'IS 6455'],
  aliases: ['bearing', 'ball bearing', 'deep groove', 'deep groove ball bearing', 'radial bearing', 'skate bearing'],
  sizes: () => Object.keys(DG).flatMap(k => [k, k + '-ZZ', k + '-2RS']),
  defaults: { std: 'ISO 15', size: '6204-ZZ', material: 'steel', grade: '' }, materials: ['steel', 'a2'],
  parse(t) {
    const m = /(?:^|\s)(6\d{2,3})(?=[\s-]|z|r|l|d|$)/.exec(t); if (!m || !DG[m[1]]) return null;
    return { spec: { size: m[1] + SEAL_WORD(t.replace(m[1], ' ')) }, score: 18 };
  },
  build(o, G) { const b = DG[dgCode(o.size)]; ballRings(G, b.d, b.D, b.B, /-/.test(o.size)); return bearingRefs(b.d, b.D, b.B); },
  name: o => { const b = DG[dgCode(o.size)]; return `Ball bearing ${o.size} (${x(b.d, b.D, b.B)})`; },
  designation: o => `${o.std} ${o.size}`,
});

// angular-contact ball bearings, 40° (B), ISO 15: the 72 and 73 series have the boundary dimensions of the 62 and 63 series.
// Drawn with one high and one low shoulder on each ring, so the contact runs across the bearing.
const AC = {};
for (const k of Object.keys(S.BEARINGS)) if (/^6[23]/.test(k)) AC['7' + k.slice(1)] = S.BEARINGS[k];
add({
  id: 'bearing-angular', label: 'Angular-contact ball bearing', category: 'Bearings', standards: ['ISO 15'],
  aliases: ['angular contact', 'angular contact bearing', 'angular bearing'],
  sizes: () => Object.keys(AC).map(k => k + '-B'),
  defaults: { std: 'ISO 15', size: '7204-B', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)(7[23]\d{2})(?:\s*-?\s*(?:becbp|bep|be|b|ac))?(?=\s|$)/.exec(t); return m && AC[m[1]] ? { spec: { size: m[1] + '-B' }, score: 18 } : null; },
  build(o, G) {
    const { d, D, B } = AC[o.size.slice(0, 4)], w = (D - d) / 2, c = rsOf(D, w), ri = d / 2 + 0.32 * w, ro = D / 2 - 0.32 * w, k = 0.12 * w;
    G.revolve([[d / 2 + c, 0], [ri + k, 0], [ri + k, 0.45 * B], [ri, 0.55 * B], [ri, B], [d / 2 + c, B], [d / 2, B - c], [d / 2, c]]);
    G.revolve([[D / 2 - c, 0], [D / 2, c], [D / 2, B - c], [D / 2 - c, B], [ro - k, B], [ro - k, 0.55 * B], [ro, 0.45 * B], [ro, 0]]);
    return bearingRefs(d, D, B);
  },
  name: o => { const b = AC[o.size.slice(0, 4)]; return `Angular-contact bearing ${o.size} (${x(b.d, b.D, b.B)})`; },
  designation: o => `${o.std} ${o.size}`,
});

// tapered roller bearings, ISO 355 (metric, 302 and 320 X series): d, D, T overall width, B cone width, C cup width.
// The cone stands on z = 0 (its back face) and the cup's back face is z = T; rollers are not drawn.
const TAPER = table(['d', 'D', 'T', 'B', 'C'], {
  30202: [15, 35, 11.75, 11, 10], 30203: [17, 40, 13.25, 12, 11], 30204: [20, 47, 15.25, 14, 12], 30205: [25, 52, 16.25, 15, 13], 30206: [30, 62, 17.25, 16, 14],
  30207: [35, 72, 18.25, 17, 15], 30208: [40, 80, 19.75, 18, 16], 30209: [45, 85, 20.75, 19, 16], 30210: [50, 90, 21.75, 20, 17], 30211: [55, 100, 22.75, 21, 18], 30212: [60, 110, 23.75, 22, 19],
  '32004X': [20, 42, 15, 15, 12], '32005X': [25, 47, 15, 15, 11.5], '32006X': [30, 55, 17, 17, 13], '32007X': [35, 62, 18, 18, 14], '32008X': [40, 68, 19, 19, 14.5],
  '32009X': [45, 75, 20, 20, 15.5], '32010X': [50, 80, 20, 20, 15.5], '32011X': [55, 90, 23, 23, 17.5], '32012X': [60, 95, 23, 23, 17.5],
});
add({
  id: 'bearing-taper', label: 'Tapered roller bearing', category: 'Bearings', standards: ['ISO 355'],
  aliases: ['taper bearing', 'tapered bearing', 'tapered roller', 'taper roller bearing', 'cone and cup'],
  sizes: () => Object.keys(TAPER), defaults: { std: 'ISO 355', size: '30204', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)(302\d{2}|320\d{2})\s*(x|j2|a)?(?=\s|$)/.exec(t); if (!m) return null; const k = TAPER[m[1]] ? m[1] : TAPER[m[1] + 'X'] ? m[1] + 'X' : null; return k ? { spec: { size: k }, score: 18 } : null; },
  build(o, G) {
    const { d, D, T, B, C } = TAPER[o.size], w = (D - d) / 2, c = rsOf(D, w);
    G.revolve([[d / 2 + c, 0], [d / 2 + 0.45 * w, 0], [d / 2 + 0.45 * w, 0.15 * B], [d / 2 + 0.36 * w, 0.15 * B], [d / 2 + 0.22 * w, B], [d / 2 + c, B], [d / 2, B - c], [d / 2, c]]);
    G.revolve([[D / 2 - 0.22 * w, T - C], [D / 2 - c, T - C], [D / 2, T - C + c], [D / 2, T - c], [D / 2 - c, T], [D / 2 - 0.42 * w, T]]);
    return bearingRefs(d, D, T);
  },
  name: o => { const b = TAPER[o.size]; return `Tapered roller bearing ${o.size} (${x(b.d, b.D, b.T)})`; },
  designation: o => `${o.std} ${o.size}`,
});

// single-direction thrust ball bearings, ISO 104: d shaft washer bore, D outside, H height. Drawn as the two washers
// (0.28 H thick each): the housing washer below (bore d + 5 %, at least + 0.5) and the shaft washer above (outside D − 2 %).
const THRUST = table(['d', 'D', 'H'], {
  51100: [10, 24, 9], 51101: [12, 26, 9], 51102: [15, 28, 9], 51103: [17, 30, 9], 51104: [20, 35, 10], 51105: [25, 42, 11], 51106: [30, 47, 11],
  51107: [35, 52, 12], 51108: [40, 60, 13], 51109: [45, 65, 14], 51110: [50, 70, 14],
});
add({
  id: 'bearing-thrust', label: 'Thrust ball bearing', category: 'Bearings', standards: ['ISO 104'],
  aliases: ['thrust bearing', 'thrust ball bearing', 'axial bearing'],
  sizes: () => Object.keys(THRUST), defaults: { std: 'ISO 104', size: '51104', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)(511\d{2})(?=\s|$)/.exec(t); return m && THRUST[m[1]] ? { spec: { size: m[1] }, score: 18 } : null; },
  build(o, G) {
    const { d, D, H } = THRUST[o.size], th = 0.28 * H, c = rsOf(D, (D - d) / 2), d1 = d + Math.max(0.5, 0.05 * d), D1 = D - Math.max(0.5, 0.02 * D);
    G.revolve(ringPts(d1 / 2, D / 2, 0, th, c));
    G.revolve(ringPts(d / 2, D1 / 2, H - th, H, c));
    return bearingRefs(d, D, H);
  },
  name: o => { const b = THRUST[o.size]; return `Thrust bearing ${o.size} (${x(b.d, b.D, b.H)})`; },
  designation: o => `${o.std} ${o.size}`,
});

// drawn-cup needle roller bearings, open ends, ISO 3245: Fw shaft (under the needles), D outside, C width.
// Drawn as the cup (25 % of the section thick, lips at both ends) and the needle set as a ring on Fw.
const HK = table(['Fw', 'D', 'C'], {
  HK0306: [3, 6.5, 6], HK0408: [4, 8, 8], HK0509: [5, 9, 9], HK0608: [6, 10, 8], HK0810: [8, 12, 10], HK1010: [10, 14, 10], HK1012: [10, 14, 12],
  HK1210: [12, 18, 10], HK1412: [14, 20, 12], HK1512: [15, 21, 12], HK1612: [16, 22, 12], HK2016: [20, 26, 16], HK2020: [20, 26, 20], HK2516: [25, 32, 16], HK2520: [25, 32, 20], HK3020: [30, 37, 20],
});
add({
  id: 'bearing-needle', label: 'Needle roller bearing (drawn cup)', category: 'Bearings', standards: ['ISO 3245'],
  aliases: ['needle bearing', 'needle roller', 'drawn cup', 'hk bearing'],
  sizes: () => Object.keys(HK), defaults: { std: 'ISO 3245', size: 'HK1010', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)hk\s*(\d{4})(?=\s|$)/.exec(t); return m && HK['HK' + m[1]] ? { spec: { size: 'HK' + m[1] }, score: 18 } : null; },
  build(o, G) {
    const { Fw, D, C } = HK[o.size], w = (D - Fw) / 2, tc = Math.max(0.25, 0.25 * w), rl = Fw / 2 + 0.4 * w, g = Math.max(0.05, 0.03 * w);
    G.revolve([[D / 2, 0], [D / 2, C], [rl, C], [rl, C - tc], [D / 2 - tc, C - tc], [D / 2 - tc, tc], [rl, tc], [rl, 0]]);
    G.revolve(ringPts(Fw / 2, D / 2 - tc - g, tc + g, C - tc - g));
    return bearingRefs(Fw, D, C);
  },
  name: o => { const b = HK[o.size]; return `Needle bearing ${o.size} (${x(b.Fw, b.D, b.C)})`; },
  designation: o => `${o.std} ${o.size}`,
});

// flanged miniature ball bearings: d, D, B (shielded width), flange diameter Df and thickness Bf. The MF numbers are the
// makers' names (Minebea and others); the flange sizes follow ISO 8443. The flange is at z = 0 to Bf.
const MF = table(['d', 'D', 'B', 'Df', 'Bf'], {
  MF63: [3, 6, 2.5, 7.2, 0.6], MF74: [4, 7, 2.5, 8.2, 0.6], MF84: [4, 8, 3, 9.2, 0.6], MF85: [5, 8, 2.5, 9.2, 0.6], MF95: [5, 9, 3, 10.2, 0.6], MF105: [5, 10, 4, 11.2, 0.8],
  MF106: [6, 10, 3, 11.2, 0.6], MF115: [5, 11, 4, 12.5, 0.8], MF126: [6, 12, 4, 13.2, 0.8], MF128: [8, 12, 3.5, 13.6, 0.8], MF137: [7, 13, 4, 14.2, 0.8], MF148: [8, 14, 4, 15.6, 0.8],
});
add({
  id: 'bearing-flanged', label: 'Flanged miniature ball bearing', category: 'Bearings', standards: ['ISO 8443'],
  aliases: ['flanged bearing', 'flange bearing', 'miniature bearing', 'mf bearing'],
  sizes: () => Object.keys(MF).flatMap(k => [k, k + '-ZZ']), defaults: { std: 'ISO 8443', size: 'MF105-ZZ', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)mf\s*(\d{2,3})(?=[\s-]|z|r|$)/.exec(t); return m && MF['MF' + m[1]] ? { spec: { size: 'MF' + m[1] + (SEAL_WORD(t.replace(m[0], ' ')) ? '-ZZ' : '') }, score: 18 } : null; },
  build(o, G) {
    const { d, D, B, Df, Bf } = MF[o.size.replace(/-.*$/, '')], c = rsOf(D, (D - d) / 2), cf = Math.min(c, Bf / 3);
    ballRings(G, d, D, B, /-/.test(o.size), [[Df / 2 - cf, 0], [Df / 2, cf], [Df / 2, Bf], [D / 2, Bf], [D / 2, B - c], [D / 2 - c, B]]);
    return Object.assign(bearingRefs(d, D, B), { flange: plane([0, 0, Bf], [0, 0, 1]) });
  },
  name: o => { const b = MF[o.size.replace(/-.*$/, '')]; return `Flanged bearing ${o.size} (${x(b.d, b.D, b.B)}, flange Ø${f3(b.Df)})`; },
  designation: o => `${o.size} (${o.std} flange)`,
});

// linear ball bushings LM..UU, trade size (the common Japanese makers' catalogue, JIS series): dr shaft, D outside, L length,
// B span over the retaining-ring grooves, D1 groove diameter, W groove width (none on LM3 and LM4). The bore is drawn at dr.
const LM = table(['dr', 'D', 'L', 'B', 'D1', 'W'], {
  LM3UU: [3, 7, 10, 0, 0, 0], LM4UU: [4, 8, 12, 0, 0, 0], LM5UU: [5, 10, 15, 10.2, 9.6, 1.1], LM6UU: [6, 12, 19, 13.5, 11.5, 1.1], LM8UU: [8, 15, 24, 17.5, 14.3, 1.1],
  LM10UU: [10, 19, 29, 22, 18, 1.3], LM12UU: [12, 21, 30, 23, 20, 1.3], LM13UU: [13, 23, 32, 23, 22, 1.3], LM16UU: [16, 28, 37, 26.5, 27, 1.6], LM20UU: [20, 32, 42, 30.5, 30.5, 1.6],
  LM25UU: [25, 40, 59, 41, 38, 1.85], LM30UU: [30, 45, 64, 44.5, 43, 1.85],
});
const lmChamfer = D => (D <= 12 ? 0.3 : 0.5);
add({
  id: 'linear-bushing', label: 'Linear ball bushing', category: 'Linear motion', standards: ['Trade size'],
  aliases: ['linear bearing', 'linear bushing', 'lm bearing', 'ball bushing'],
  sizes: () => Object.keys(LM), defaults: { std: 'Trade size', size: 'LM8UU', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)lm\s*(\d+)\s*(?:uu)?(?=\s|$)/.exec(t); return m && LM[`LM${m[1]}UU`] ? { spec: { size: `LM${m[1]}UU` }, score: 18 } : null; },
  build(o, G) {
    const { dr, D, L, B, D1, W } = LM[o.size], c = lmChamfer(D), R = D / 2, g = D1 / 2;
    const side = B ? [[R, (L - B) / 2], [g, (L - B) / 2], [g, (L - B) / 2 + W], [R, (L - B) / 2 + W], [R, (L + B) / 2 - W], [g, (L + B) / 2 - W], [g, (L + B) / 2], [R, (L + B) / 2]] : [];
    G.revolve([[dr / 2, 0], [R - c, 0], [R, c], ...side, [R, L - c], [R - c, L], [dr / 2, L]]);
    return bearingRefs(dr, D, L);
  },
  name: o => { const b = LM[o.size]; return `Linear bushing ${o.size} (${x(b.dr, b.D, b.L)})`; },
  designation: o => o.size,
});

/* ---------------- housed bearing units ---------------- */
// UC insert bearings (set-screw locking), ISO 9628: d bore, D outside, Bi inner ring width, C outer ring width
const UC = table(['d', 'D', 'Bi', 'C'], {
  201: [12, 40, 27.4, 12], 202: [15, 40, 27.4, 12], 203: [17, 40, 27.4, 12], 204: [20, 47, 31, 14], 205: [25, 52, 34.1, 15],
  206: [30, 62, 38.1, 18], 207: [35, 72, 42.9, 19], 208: [40, 80, 49.2, 21], 209: [45, 85, 49.2, 22], 210: [50, 90, 51.6, 22],
});
// housings for insert bearings, ISO 3228 (JIS B 1559), cast iron.
// P2xx pillow block: H shaft height, L length, J bolt centres, A base width, N slot width, N1 slot length, H1 base thickness, H2 overall height
const UCP = table(['H', 'L', 'J', 'A', 'N', 'N1', 'H1', 'H2', 'bolt'], {
  201: [30.2, 127, 95, 38, 13, 19, 14, 62, 'M10'], 202: [30.2, 127, 95, 38, 13, 19, 14, 62, 'M10'], 203: [30.2, 127, 95, 38, 13, 19, 14, 62, 'M10'],
  204: [33.3, 127, 95, 38, 13, 19, 14, 65, 'M10'], 205: [36.5, 140, 105, 38, 13, 19, 15, 71, 'M10'], 206: [42.9, 165, 121, 48, 17, 20, 17, 83, 'M14'],
  207: [47.6, 167, 127, 48, 17, 20, 18, 93, 'M14'], 208: [49.2, 184, 137, 54, 17, 20, 18, 98, 'M14'], 209: [54, 190, 146, 54, 17, 20, 20, 106, 'M14'], 210: [57.2, 206, 159, 60, 20, 23, 21, 114, 'M16'],
});
// F2xx square flange: L side, J bolt square, A housing height, A1 flange thickness, A2 mount face to bearing centre, N hole
const UCF = table(['L', 'J', 'A', 'A1', 'A2', 'N', 'bolt'], {
  201: [86, 64, 25.5, 11, 15, 12, 'M10'], 202: [86, 64, 25.5, 11, 15, 12, 'M10'], 203: [86, 64, 25.5, 11, 15, 12, 'M10'], 204: [86, 64, 25.5, 11, 15, 12, 'M10'],
  205: [95, 70, 27, 13, 16, 12, 'M10'], 206: [108, 83, 31, 13, 18, 12, 'M10'], 207: [117, 92, 34, 15, 19, 14, 'M12'], 208: [130, 102, 36, 15, 21, 16, 'M14'],
  209: [137, 105, 38, 18, 22, 16, 'M14'], 210: [143, 111, 40, 18, 22, 16, 'M14'],
});
// FL2xx two-bolt oval flange: H length, J bolt centres, L width, A, A1, A2, N as above
const UCFL = table(['H', 'J', 'L', 'A', 'A1', 'A2', 'N', 'bolt'], {
  201: [113, 90, 60, 25.5, 11, 15, 12, 'M10'], 202: [113, 90, 60, 25.5, 11, 15, 12, 'M10'], 203: [113, 90, 60, 25.5, 11, 15, 12, 'M10'], 204: [113, 90, 60, 25.5, 11, 15, 12, 'M10'],
  205: [130, 99, 68, 27, 13, 16, 16, 'M14'], 206: [148, 117, 80, 31, 13, 18, 16, 'M14'], 207: [161, 130, 90, 34, 15, 19, 16, 'M14'], 208: [175, 144, 100, 36, 15, 21, 16, 'M14'],
  209: [188, 148, 108, 38, 16, 22, 19, 'M16'], 210: [197, 157, 115, 40, 16, 22, 19, 'M16'],
});
const HOUSED = { UCP, UCF, UCFL };
const housedOf = size => { const m = /^(UCP|UCFL|UCF)(\d{3})$/.exec(size); return { type: m[1], num: m[2], uc: UC[m[2]], h: HOUSED[m[1]][m[2]] }; };
// The housing is drawn in one piece with the insert's outer ring: its bore is the outer ring's inside, D/2 − 0.3 w; the
// inner ring (Bi wide, d bore) turns inside it. The set screws of the inner ring are not drawn.
const insertBore = uc => uc.D / 2 - 0.3 * (uc.D - uc.d) / 2;
function insertRing(G, uc, z0) { const w = (uc.D - uc.d) / 2; G.revolve(ringPts(uc.d / 2, uc.d / 2 + 0.3 * w, z0, z0 + uc.Bi, Math.min(0.6, 0.1 * w))); }
add({
  id: 'housed-bearing', label: 'Housed bearing unit (pillow block, flange)', category: 'Bearings', standards: ['ISO 3228', 'JIS B 1559'],
  aliases: ['pillow block', 'plummer block', 'pillow block bearing', 'flange bearing unit', 'flange unit', 'housed bearing', 'ucp', 'ucf', 'ucfl', 'bearing unit', 'square flange bearing', 'oval flange bearing'],
  sizes: () => ['UCP', 'UCF', 'UCFL'].flatMap(k => Object.keys(UC).map(n => k + n)),
  defaults: { std: 'ISO 3228', size: 'UCP205', material: 'steel', grade: '' },
  parse(t) {
    let m = /(?:^|\s)(ucfl|ucf|ucp)\s*(2(?:0[1-9]|10))(?=\s|$)/.exec(t);
    if (m) return { spec: { size: m[1].toUpperCase() + m[2] }, score: 20 };
    if (!/pillow|plummer|flange|housed|bearing unit/.test(t)) return null;
    const type = /pillow|plummer/.test(t) ? 'UCP' : /2 bolt|two bolt|oval|rhomb|diamond/.test(t) ? 'UCFL' : 'UCF';
    m = /(?:^|\s)(2(?:0[1-9]|10))(?=\s|$)/.exec(t);
    if (m) return { spec: { size: type + m[1] }, score: 18 };
    const d = bareNum(t), n = d && Object.keys(UC).find(k => UC[k].d === d);
    return n ? { spec: { size: type + n }, score: 14 } : null;
  },
  build(o, G) {
    const { type, uc, h } = housedOf(o.size);
    if (type === 'UCP') {
      // shaft on Z through the origin, the base underneath at y = −H
      const Rb = h.H2 - h.H, wb = Math.min(h.A, uc.Bi), a = 0.75 * Rb, yb = -h.H + h.H1 / 2, s = Math.sqrt(Rb * Rb - a * a);
      G.extrude({ path: [[-a, yb], [a, yb], [a, -s], { c: [0, 0] }, [-a, -s]] }, -wb / 2, wb / 2);
      G.extrude(SH.rect(h.L, h.A), h.H - h.H1, h.H, { plane: 'XZ' });
      G.cut([SH.slot(h.N1, h.N, -h.J / 2, 0), SH.slot(h.N1, h.N, h.J / 2, 0)], h.H - h.H1 - 1, h.H + 1, { plane: 'XZ' });
      G.cut(SH.circle(insertBore(uc)), -h.A, h.A);
      insertRing(G, uc, -uc.Bi / 2);
      return { bore: axis([0, 0, 0], uc.d / 2), mount: plane([0, -h.H, 0], [0, -1, 0]), bolt1: axis([-h.J / 2, -h.H, 0], h.N / 2, [0, 1, 0]), bolt2: axis([h.J / 2, -h.H, 0], h.N / 2, [0, 1, 0]), face1: plane([0, 0, -uc.Bi / 2], [0, 0, -1]), face2: plane([0, 0, uc.Bi / 2], [0, 0, 1]) };
    }
    // flanged: the mounting face is z = 0, the flange rises to A1 and the housing to A; the bearing centre is at A2
    const Rb = Math.min(uc.D / 2 + Math.max(5, 0.15 * uc.D), type === 'UCFL' ? h.L / 2 : h.L / 2 - 2);
    const holes = type === 'UCF' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [i * h.J / 2, j * h.J / 2]) : [[-h.J / 2, 0], [h.J / 2, 0]];
    const outline = type === 'UCF' ? SH.rect(h.L, h.L) : lobes(h.L / 2, (h.H - h.J) / 2, h.J / 2);
    G.extrude([outline, ...holes.map(([hx, hy]) => SH.circle(h.N / 2, hx, hy))], 0, h.A1);
    G.extrude(SH.circle(Rb), h.A1 / 2, h.A);
    G.cut(SH.circle(insertBore(uc)), -1, h.A + 1);
    insertRing(G, uc, h.A2 - uc.Bi / 2);
    const refs = { bore: axis([0, 0, h.A2], uc.d / 2), mount: plane([0, 0, 0], [0, 0, -1]), face1: plane([0, 0, h.A2 - uc.Bi / 2], [0, 0, -1]), face2: plane([0, 0, h.A2 + uc.Bi / 2], [0, 0, 1]) };
    holes.forEach(([hx, hy], i) => { refs['bolt' + (i + 1)] = axis([hx, hy, 0], h.N / 2); });
    return refs;
  },
  name: o => { const { type, uc, h } = housedOf(o.size); return `${type === 'UCP' ? 'Pillow block' : type === 'UCF' ? 'Square flange unit' : 'Oval flange unit'} ${o.size}, bore ${f3(uc.d)}, ${h.bolt} bolts`; },
  designation: o => `${o.size} (${o.std})`,
});

/* ======================= SHAFT PARTS ======================= */
// set collars, DIN 705 A (one radial set screw): d bore → D outside, b width, set screw
const COLLAR = table(['D', 'b', 'screw'], {
  4: [10, 6, 'M3'], 5: [10, 6, 'M3'], 6: [12, 8, 'M4'], 8: [16, 8, 'M4'], 10: [20, 10, 'M5'], 12: [22, 12, 'M6'], 14: [25, 12, 'M6'], 15: [25, 12, 'M6'], 16: [28, 12, 'M6'],
  18: [32, 14, 'M6'], 20: [32, 14, 'M6'], 22: [36, 14, 'M6'], 25: [40, 16, 'M8'], 28: [45, 16, 'M8'], 30: [45, 16, 'M8'], 32: [50, 16, 'M8'], 35: [56, 16, 'M8'], 40: [63, 18, 'M10'],
  45: [70, 18, 'M10'], 50: [80, 18, 'M10'],
});
// one-piece clamp collars, trade size (a slit and one tangential clamp screw): d → D, b, screw
const CLAMP = table(['D', 'b', 'screw'], {
  6: [18, 9, 'M3'], 8: [22, 9, 'M3'], 10: [24, 9, 'M3'], 12: [28, 11, 'M4'], 15: [32, 11, 'M4'], 16: [32, 11, 'M4'], 20: [40, 13, 'M5'], 25: [45, 15, 'M6'], 30: [50, 15, 'M6'], 35: [56, 15, 'M6'], 40: [62, 15, 'M6'],
});
const collarNum = (t, T, size) => { const d = size && size.kind === 'metric' ? +size.size.slice(1) : bareNum(t); return d != null && T[d] ? String(d) : null; };
add({
  id: 'shaft-collar', label: 'Shaft collar (set screw)', category: 'Shaft parts', standards: ['DIN 705'],
  aliases: ['shaft collar', 'collar', 'set collar', 'stop collar', 'adjusting ring'],
  sizes: () => Object.keys(COLLAR), defaults: { std: 'DIN 705', size: '20', material: 'steel', grade: '' }, materials: ['steel', 'black', 'a2'],
  parse(t, { size }) { if (!/collar|adjusting ring|stell/.test(t) || /clamp|split/.test(t)) return null; const d = collarNum(t, COLLAR, size); return d ? { spec: { size: d }, score: 12 } : null; },
  build(o, G) {
    const d = +o.size, { D, b, screw } = COLLAR[o.size], c = Math.min(0.5, (D - d) / 8);
    G.revolve(ringPts(d / 2, D / 2, 0, b, c));
    radialTap(G, screw, b / 2, d / 2, D / 2);
    return { bore: axis([0, 0, b / 2], d / 2), face1: plane([0, 0, 0], [0, 0, -1]), face2: plane([0, 0, b], [0, 0, 1]), outer: axis([0, 0, b / 2], D / 2) };
  },
  name: o => `Shaft collar ${o.std} A ${o.size} (Ø${COLLAR[o.size].D}×${COLLAR[o.size].b}, ${COLLAR[o.size].screw} set screw)`,
  designation: o => `${o.std} A ${o.size}`,
});
add({
  id: 'clamp-collar', label: 'Clamp collar (one-piece)', category: 'Shaft parts', standards: ['Trade size'],
  aliases: ['clamp collar', 'clamping collar', 'split collar', 'clamp shaft collar'],
  sizes: () => Object.keys(CLAMP), defaults: { std: 'Trade size', size: '20', material: 'steel', grade: '' }, materials: ['steel', 'black', 'a2', 'aluminium'],
  parse(t, { size }) { if (!/collar/.test(t) || !/clamp|split/.test(t)) return null; const d = collarNum(t, CLAMP, size); return d ? { spec: { size: d }, score: 12 } : null; },
  build(o, G) {
    const d = +o.size, { D, b, screw } = CLAMP[o.size], c = Math.min(0.5, (D - d) / 8), yc = (d / 2 + D / 2) / 2;
    G.revolve(ringPts(d / 2, D / 2, 0, b, c));
    G.cut(SH.rect(1, (D - d) / 2 + 2, 0, yc), -1, b + 1);
    G.cut(SH.circle(S.clearance(screw, 'medium') / 2, -yc, b / 2), -D, D, { plane: 'YZ' });
    return { bore: axis([0, 0, b / 2], d / 2), face1: plane([0, 0, 0], [0, 0, -1]), face2: plane([0, 0, b], [0, 0, 1]), outer: axis([0, 0, b / 2], D / 2) };
  },
  name: o => `Clamp collar ${o.size} (Ø${CLAMP[o.size].D}×${CLAMP[o.size].b}, ${CLAMP[o.size].screw} clamp screw)`,
  designation: o => `Clamp collar ${o.size}`,
});

/* ---------------- couplings ---------------- */
// shaft couplings, trade sizes (no standard): body OD × L, the bores it takes (min to max) and its set or clamp screws.
// A size is 'D25L30-5x8': body Ø25 × 30 with bores 5 and 8.
const BORES = [3, 4, 5, 6, 6.35, 8, 10, 12, 14, 15, 16, 19, 20];
const COUPLINGS = {
  jaw: { D20L30: [20, 30, 3, 8, 'M3'], D25L30: [25, 30, 4, 12, 'M4'], D30L35: [30, 35, 5, 14, 'M4'], D40L50: [40, 50, 6, 19, 'M5'] },
  rigid: { D14L25: [14, 25, 3, 6, 'M3'], D18L25: [18, 25, 3, 8, 'M3'], D20L25: [20, 25, 4, 10, 'M4'], D25L30: [25, 30, 5, 12, 'M4'], D30L40: [30, 40, 6, 16, 'M5'] },
  bellows: { D16L25: [16, 25, 3, 6.35, 'M3'], D20L26: [20, 26, 3, 8, 'M3'], D25L30: [25, 30, 4, 10, 'M4'], D32L40: [32, 40, 5, 14, 'M4'] },
};
const cplSizes = kind => Object.entries(COUPLINGS[kind]).flatMap(([body, [, , lo, hi]]) => { const b = BORES.filter(v => v >= lo && v <= hi), out = []; for (let i = 0; i < b.length; i++) for (let j = i; j < b.length; j++) out.push(`${body}-${f3(b[i])}x${f3(b[j])}`); return out; });
const cplOf = (kind, size) => { const m = /^(D\d+L\d+)-([\d.]+)x([\d.]+)$/.exec(size), [D, L, , , screw] = COUPLINGS[kind][m[1]]; return { body: m[1], D, L, screw, b1: +m[2], b2: +m[3] }; };
function cplParse(kind, word) {
  return t => {
    if (!/coupl/.test(t) || !word.test(t)) return null;
    let m = /(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|to|-)\s*(\d+(?:\.\d+)?)/.exec(t.replace(/(?:^|\s)(?:d|od)\s*\d+(?:\.\d+)?/g, ' ').replace(/(?:^|\s)l\s*\d+(?:\.\d+)?/g, ' '));
    let b1, b2; if (m) { b1 = +m[1]; b2 = +m[2]; } else { const n = bareNum(t); if (n == null) return null; b1 = b2 = n; }
    if (b1 > b2) [b1, b2] = [b2, b1];
    const od = /(?:^|\s)(?:d|od)\s*(\d+)/.exec(t), list = cplSizes(kind), tail = `-${f3(b1)}x${f3(b2)}`;
    const size = list.find(s => s.endsWith(tail) && (!od || s.startsWith(`D${od[1]}L`)));
    return size ? { spec: { size }, score: 14 } : null;
  };
}
const cplRefs = (c) => ({ bore1: axis([0, 0, c.L / 4], c.b1 / 2), bore2: axis([0, 0, 3 * c.L / 4], c.b2 / 2), end1: plane([0, 0, 0], [0, 0, -1]), end2: plane([0, 0, c.L], [0, 0, 1]), outer: axis([0, 0, c.L / 2], c.D / 2) });
const cplName = (label, kind) => o => { const c = cplOf(kind, o.size); return `${label} Ø${c.D}×${c.L}, bores ${f3(c.b1)} and ${f3(c.b2)}`; };
add({
  id: 'coupling-jaw', label: 'Jaw coupling (spider)', category: 'Shaft parts', standards: ['Trade size'],
  aliases: ['jaw coupling', 'spider coupling', 'lovejoy', 'flexible coupling', 'l type coupling'],
  sizes: () => cplSizes('jaw'), defaults: { std: 'Trade size', size: 'D25L30-5x8', material: 'aluminium', grade: '' }, materials: ['aluminium', 'steel'],
  parse: cplParse('jaw', /jaw|spider|lovejoy|l-?type|flexible/),
  // two hubs and the spider between them (drawn 8 % smaller); one set screw in each hub
  build(o, G) {
    const c = cplOf('jaw', o.size), R = c.D / 2, ts = Math.max(2, 0.12 * c.L), Lh = (c.L - ts) / 2, ch = Math.min(0.5, R / 10);
    G.revolve([[c.b1 / 2, 0], [R - ch, 0], [R, ch], [R, Lh], [0.92 * R, Lh], [0.92 * R, Lh + ts], [R, Lh + ts], [R, c.L - ch], [R - ch, c.L], [c.b2 / 2, c.L], [c.b2 / 2, c.L / 2], [c.b1 / 2, c.L / 2]]);
    radialTap(G, c.screw, Lh / 2, c.b1 / 2, R); radialTap(G, c.screw, c.L - Lh / 2, c.b2 / 2, R);
    return cplRefs(c);
  },
  name: cplName('Jaw coupling', 'jaw'), designation: o => `Jaw coupling ${o.size}`,
});
add({
  id: 'coupling-rigid', label: 'Rigid coupling', category: 'Shaft parts', standards: ['Trade size'],
  aliases: ['rigid coupling', 'solid coupling', 'sleeve coupling', 'shaft coupler'],
  sizes: () => cplSizes('rigid'), defaults: { std: 'Trade size', size: 'D20L25-5x8', material: 'aluminium', grade: '' }, materials: ['aluminium', 'steel', 'a2'],
  parse: cplParse('rigid', /rigid|solid|sleeve|coupler/),
  build(o, G) {
    const c = cplOf('rigid', o.size), R = c.D / 2, ch = Math.min(0.5, R / 10);
    G.revolve([[c.b1 / 2, 0], [R - ch, 0], [R, ch], [R, c.L - ch], [R - ch, c.L], [c.b2 / 2, c.L], [c.b2 / 2, c.L / 2], [c.b1 / 2, c.L / 2]]);
    radialTap(G, c.screw, c.L / 4, c.b1 / 2, R); radialTap(G, c.screw, 3 * c.L / 4, c.b2 / 2, R);
    return cplRefs(c);
  },
  name: cplName('Rigid coupling', 'rigid'), designation: o => `Rigid coupling ${o.size}`,
});
add({
  id: 'coupling-bellows', label: 'Bellows coupling', category: 'Shaft parts', standards: ['Trade size'],
  aliases: ['bellows coupling', 'bellow coupling', 'servo coupling'],
  sizes: () => cplSizes('bellows'), defaults: { std: 'Trade size', size: 'D20L26-5x8', material: 'aluminium', grade: '' }, materials: ['aluminium', 'a2'],
  parse: cplParse('bellows', /bellow/),
  // hubs 30 % of L each; between them four convolutions 18 % of the radius deep, the wall 5 % of the radius thick
  build(o, G) {
    const c = cplOf('bellows', o.size), R = c.D / 2, Lh = 0.3 * c.L, Lb = c.L - 2 * Lh, nc = 4, hc = 0.18 * R, tw = Math.max(0.3, 0.05 * R);
    const outer = [], inner = [];
    for (let k = 1; k < 2 * nc; k++) { const z = Lh + Lb * k / (2 * nc), r = k % 2 ? R - hc : R; outer.push([r, z]); inner.unshift([r - tw, z]); }
    G.revolve([[c.b1 / 2, 0], [R, 0], [R, Lh], ...outer, [R, c.L - Lh], [R, c.L], [c.b2 / 2, c.L], [c.b2 / 2, c.L - Lh], [R - tw, c.L - Lh], ...inner, [R - tw, Lh], [c.b1 / 2, Lh]]);
    radialTap(G, c.screw, Lh / 2, c.b1 / 2, R); radialTap(G, c.screw, c.L - Lh / 2, c.b2 / 2, R);
    return cplRefs(c);
  },
  name: cplName('Bellows coupling', 'bellows'), designation: o => `Bellows coupling ${o.size}`,
});

/* ---------------- keys ---------------- */
// parallel keys, DIN 6885-1 / IS 2048 (planform-standards.js KEYS): b × h, and the lengths each width is made in
const KEY_LENGTHS = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40, 45, 50, 56, 63, 70, 80, 90, 100, 110, 125, 140, 160, 180, 200];
const KEY_RANGE = { 2: [6, 20], 3: [6, 36], 4: [8, 45], 5: [10, 56], 6: [14, 70], 8: [18, 90], 10: [22, 110], 12: [28, 140], 14: [36, 160], 16: [45, 180], 18: [50, 200] };
const keyBH = size => { const m = /^([\d.]+)x([\d.]+)/.exec(size); return { b: +m[1], h: +m[2], formB: /-B$/.test(size) }; };
add({
  id: 'key-parallel', label: 'Parallel key', category: 'Shaft parts', standards: ['DIN 6885', 'IS 2048'],
  aliases: ['key', 'parallel key', 'feather key', 'keyway key', 'shaft key'],
  sizes: () => S.KEYS.flatMap(k => [`${k.b}x${k.h}`, `${k.b}x${k.h}-B`]),
  lengths: o => { const [lo, hi] = KEY_RANGE[keyBH(o.size).b]; return KEY_LENGTHS.filter(L => L >= lo && L <= hi); },
  defaults: { std: 'DIN 6885', size: '8x7', length: 40, material: 'steel', grade: '' },
  parse(t) {
    if (!/key/.test(t) || /woodruff|half moon|segment|6888/.test(t)) return null;
    const form = /form\s*b|type\s*b|square end/.test(t) ? '-B' : '';
    let m = /(\d+)\s*x\s*(\d+)(?:\s*x\s*(\d+))?/.exec(t), k, rest = t;
    if (m) { k = S.KEYS.find(r => r.b === +m[1] && r.h === +m[2]); rest = t.replace(m[0], ' '); }
    else { const s = /(?:for|shaft)\s*(?:a\s*)?(?:ø|dia\s*)?(\d+(?:\.\d+)?)/.exec(t); if (s) { k = S.keyFor(+s[1]); rest = t.replace(s[0], ' '); } }
    if (!k) return null;
    const L = m && m[3] ? +m[3] : bareNum(rest);
    return { spec: { size: `${k.b}x${k.h}${form}` }, score: 14, length: L || undefined };
  },
  // along X, centred, standing on z = 0; form A has round ends, form B square ends
  build(o, G) {
    const { b, h, formB } = keyBH(o.size), L = o.length;
    G.extrude(formB ? SH.rect(L, b) : SH.slot(L, b), 0, h);
    return { bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, h], [0, 0, 1]), side: plane([0, b / 2, h / 2], [0, 1, 0]), axis: axis([0, 0, h / 2], 0, [1, 0, 0]) };
  },
  name: o => { const { b, h, formB } = keyBH(o.size); return `Parallel key ${o.std} ${formB ? 'B' : 'A'} ${x(b, h, o.length)}`; },
  designation: o => { const { b, h, formB } = keyBH(o.size); return `${o.std} ${formB ? 'B' : 'A'} ${x(b, h, o.length)}`; },
});
// Woodruff keys, DIN 6888: b × h, seat diameter D
const WOODRUFF = table(['D'], {
  '2x2.6': [7], '2x3.7': [10], '3x3.7': [10], '3x5': [13], '3x6.5': [16], '4x5': [13], '4x6.5': [16], '4x7.5': [19], '5x6.5': [16], '5x7.5': [19], '5x9': [22],
  '6x9': [22], '6x10': [25], '6x11': [28], '8x11': [28], '8x13': [32], '10x13': [32],
});
add({
  id: 'key-woodruff', label: 'Woodruff key', category: 'Shaft parts', standards: ['DIN 6888'],
  aliases: ['woodruff', 'woodruff key', 'half moon key', 'segment key', 'disc key'],
  sizes: () => Object.keys(WOODRUFF), defaults: { std: 'DIN 6888', size: '4x6.5', material: 'steel', grade: '' },
  parse(t) { if (!/woodruff|half moon|segment key|disc key|6888/.test(t)) return null; const m = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/.exec(t); const k = m && `${f3(m[1])}x${f3(m[2])}`; return k && WOODRUFF[k] ? { spec: { size: k }, score: 14 } : null; },
  // the segment of a circle D cut by a chord h above its bottom: the flat top at z = h, the key's width along Y
  build(o, G) {
    const { b, h } = keyBH(o.size), R = WOODRUFF[o.size].D / 2, a = Math.sqrt(R * R - (h - R) ** 2);
    G.extrude({ path: [[a, h], [-a, h], { c: [0, R] }] }, -b / 2, b / 2, { plane: 'XZ' });
    return { top: plane([0, 0, h], [0, 0, 1]), bottom: plane([0, 0, 0], [0, 0, -1]), side: plane([0, b / 2, h / 2], [0, 1, 0]) };
  },
  name: o => `Woodruff key ${o.std} ${o.size.replace('x', '×')} (Ø${WOODRUFF[o.size].D})`,
  designation: o => `${o.std} ${o.size.replace('x', '×')}`,
});

/* ---------------- retaining rings ---------------- */
// circlips, DIN 471 external and DIN 472 internal (planform-standards.js CIRCLIP_EXT, CIRCLIP_INT): d1 shaft or bore,
// d2 groove, s thickness, b ring width. Drawn as fitted in the groove (a constant section b wide), open by a quarter of
// d1 at +Y, with the two lugs (outside for 471, inside for 472) and their plier holes (Ø1 to 2.5 by size).
function circlip(G, d1, row, external) {
  const { d2, s, b } = row, ri = external ? d2 / 2 : d2 / 2 - b, ro = external ? d2 / 2 + b : d2 / 2;
  const rl = 0.9 * b, rc = external ? ro + 0.2 * b : ri - 0.2 * b, u = Math.min(0.125 * d1, 0.45 * ri), hole = d1 < 10 ? 1 : d1 < 20 ? 1.5 : d1 < 40 ? 2 : 2.5;
  cRing(G, ri, ro, u, s);
  const half = Math.asin(u / rc) + 1.1 * rl / rc, lug = sg => [rc * Math.sin(sg * half), rc * Math.cos(half)];
  G.extrude([SH.circle(rl, ...lug(1)), SH.circle(rl, ...lug(-1))], 0, s);
  G.cut([SH.circle(Math.min(hole, 1.2 * rl) / 2, ...lug(1)), SH.circle(Math.min(hole, 1.2 * rl) / 2, ...lug(-1))], -1, s + 1);
  return { axis: axis([0, 0, s / 2], external ? ri : ro), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, s], [0, 0, 1]) };
}
const ringNum = (t, T) => { const n = bareNum(t.replace(/din\s*\d+|is\s*\d+/g, ' ')); return n != null && T[n] ? String(n) : null; };
add({
  id: 'circlip-ext', label: 'Circlip, external', category: 'Shaft parts', standards: ['DIN 471'],
  aliases: ['circlip', 'external circlip', 'shaft circlip', 'retaining ring', 'snap ring', 'seeger', 'external retaining ring'],
  sizes: () => Object.keys(S.CIRCLIP_EXT), defaults: { std: 'DIN 471', size: '20', material: 'steel', grade: '' }, materials: ['steel', 'black', 'a2'],
  parse(t) { if (!/circlip|retaining ring|snap ring|seeger|471/.test(t) || /internal|bore|housing|472|(?:^|\s)int(?=\s|$)/.test(t)) return null; const n = ringNum(t, S.CIRCLIP_EXT); return n ? { spec: { size: n }, score: 12 } : null; },
  build: (o, G) => circlip(G, +o.size, S.CIRCLIP_EXT[o.size], true),
  name: o => `External circlip ${o.std} ${o.size}×${f3(S.CIRCLIP_EXT[o.size].s)}`, designation: o => `${o.std} ${o.size}×${f3(S.CIRCLIP_EXT[o.size].s)}`,
});
add({
  id: 'circlip-int', label: 'Circlip, internal', category: 'Shaft parts', standards: ['DIN 472'],
  aliases: ['internal circlip', 'bore circlip', 'internal retaining ring', 'housing circlip'],
  sizes: () => Object.keys(S.CIRCLIP_INT), defaults: { std: 'DIN 472', size: '40', material: 'steel', grade: '' }, materials: ['steel', 'black', 'a2'],
  parse(t) { if (!/circlip|retaining ring|snap ring|seeger|472/.test(t) || !/internal|bore|housing|472|(?:^|\s)int(?=\s|$)/.test(t)) return null; const n = ringNum(t, S.CIRCLIP_INT); return n ? { spec: { size: n }, score: 14 } : null; },
  build: (o, G) => circlip(G, +o.size, S.CIRCLIP_INT[o.size], false),
  name: o => `Internal circlip ${o.std} ${o.size}×${f3(S.CIRCLIP_INT[o.size].s)}`, designation: o => `${o.std} ${o.size}×${f3(S.CIRCLIP_INT[o.size].s)}`,
});
// E-clips (retaining washers for shafts), DIN 6799: size = groove diameter d → thickness s, outside D, shafts from–to.
// Drawn as a horseshoe whose mouth is 90 % of the groove diameter; the three inner prongs are not drawn.
const ECLIP = table(['s', 'D', 'from', 'to'], {
  1.2: [0.3, 3, 1.4, 2], 1.5: [0.4, 4, 2, 2.5], 1.9: [0.5, 4.5, 2.5, 3], 2.3: [0.6, 6, 3, 4], 3.2: [0.6, 7, 4, 5], 4: [0.7, 9, 5, 7], 5: [0.7, 11, 6, 8], 6: [0.7, 12, 7, 9],
  7: [0.9, 14, 8, 11], 8: [1, 16, 9, 12], 9: [1.1, 18.5, 10, 14], 10: [1.2, 20, 11, 15], 12: [1.3, 23, 13, 18], 15: [1.5, 29, 16, 24], 19: [1.75, 37, 20, 31], 24: [2, 44, 25, 38],
});
add({
  id: 'e-clip', label: 'E-clip', category: 'Shaft parts', standards: ['DIN 6799'],
  aliases: ['e-clip', 'e clip', 'eclip', 'e-ring', 'e ring', 'retaining washer'],
  sizes: () => Object.keys(ECLIP), defaults: { std: 'DIN 6799', size: '6', material: 'steel', grade: '' }, materials: ['steel', 'a2'],
  parse(t) {
    if (!/e-?clip|e-?ring|e ring|retaining washer|6799/.test(t)) return null;
    const n = bareNum(t.replace(/din\s*6799/, ' ')); if (n == null) return null;
    const k = ECLIP[n] ? String(n) : /shaft/.test(t) ? Object.keys(ECLIP).find(s => n > ECLIP[s].from && n <= ECLIP[s].to) : null;
    return k ? { spec: { size: k }, score: 14 } : null;
  },
  build(o, G) {
    const d = +o.size, { s, D } = ECLIP[o.size];
    cRing(G, d / 2, D / 2, 0.45 * d, s);
    return { axis: axis([0, 0, s / 2], d / 2), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, s], [0, 0, 1]) };
  },
  name: o => `E-clip ${o.std} ${o.size} (shafts ${f3(ECLIP[o.size].from)}–${f3(ECLIP[o.size].to)})`, designation: o => `${o.std} ${o.size}`,
});

/* ======================= SEALS ======================= */
// O-rings, size 'ID×CS'.
// ISO 3601-1 class A: the cross-sections 1.8, 2.65, 3.55, 5.3 and 7 and their preferred inside diameters (R40-based)
const ISO_ID = [1.8, 2, 2.24, 2.5, 2.8, 3.15, 3.55, 3.75, 4, 4.5, 4.87, 5, 5.15, 5.3, 5.6, 6, 6.3, 6.7, 6.9, 7.1, 7.5, 8, 8.5, 8.75, 9, 9.5, 10, 10.6, 11.2, 11.6, 11.8, 12.1, 12.5, 12.8,
  13.2, 14, 15, 16, 17, 18, 19, 20, 21.2, 22.4, 23.6, 25, 25.8, 26.5, 28, 30, 31.5, 32.5, 33.5, 34.5, 35.5, 36.5, 37.5, 38.7, 40, 41.2, 42.5, 43.7, 45, 46.2, 47.5, 48.7, 50,
  51.5, 53, 54.5, 56, 58, 60, 61.5, 63, 65, 67, 69, 71, 73, 75, 77.5, 80, 82.5, 85, 87.5, 90, 92.5, 95, 97.5, 100, 103, 106, 109, 112, 115, 118, 122, 125, 128, 132, 136, 140,
  145, 150, 155, 160, 165, 170, 175, 180, 185, 190, 195, 200, 206, 212, 218, 224, 230, 236, 243, 250, 258, 265, 272, 280, 290, 300, 307, 315, 325, 335, 345, 355, 365, 375, 387, 400];
const ISO_CS = { 1.8: [1.8, 50], 2.65: [10.6, 150], 3.55: [18, 200], 5.3: [40, 400], 7: [109, 400] };
// AS568 (SAE): dash number → inside diameter and cross-section in inches; the dash numbers whose IDs follow the
// table's 1/16", 1/8" and 1/4" steps are made from those steps.
const AS568 = {};
{
  const put = (n, id, cs) => { AS568[String(n).padStart(3, '0')] = { id: rnd(id * 25.4, 3), cs: rnd(cs * 25.4, 3) }; };
  [[4, 0.070], [5, 0.101], [6, 0.114], [7, 0.145], [8, 0.176], [9, 0.208], [10, 0.239]].forEach(([n, id]) => put(n, id, 0.070));
  for (let n = 11; n <= 28; n++) put(n, 0.301 + (n - 11) * 0.0625, 0.070);
  for (let n = 29; n <= 41; n++) put(n, 1.489 + (n - 29) * 0.125, 0.070);
  for (let n = 42; n <= 50; n++) put(n, 3.239 + (n - 42) * 0.25, 0.070);
  [[102, 0.049], [103, 0.081], [104, 0.112], [105, 0.143], [106, 0.174], [107, 0.206], [108, 0.237], [109, 0.299]].forEach(([n, id]) => put(n, id, 0.103));
  for (let n = 110; n <= 150; n++) put(n, 0.362 + (n - 110) * 0.0625, 0.103);
  for (let n = 201; n <= 222; n++) put(n, 0.171 + (n - 201) * 0.0625, 0.139);
  for (let n = 223; n <= 240; n++) put(n, 1.609 + (n - 223) * 0.125, 0.139);
  for (let n = 309; n <= 324; n++) put(n, 0.412 + (n - 309) * 0.0625, 0.210);
  for (let n = 325; n <= 340; n++) put(n, 1.475 + (n - 325) * 0.125, 0.210);
}
// trade metric O-rings (DIN 3771 style ID × CS in whole and half millimetres): any ID from 1 to 400 with CS 0.5 to 10
const TRADE_CS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6];
const TRADE_ID = [...Array.from({ length: 49 }, (_, i) => i + 2), ...Array.from({ length: 25 }, (_, i) => 52 + 2 * i), ...Array.from({ length: 20 }, (_, i) => 105 + 5 * i)];
const oringOf = (std, size) => { if (std === 'AS568') { const r = AS568[size.replace(/^AS568-/, '')]; return r ? { ID: r.id, CS: r.cs } : null; } const m = /^([\d.]+)x([\d.]+)$/.exec(size); return m ? { ID: +m[1], CS: +m[2] } : null; };
const tradeOk = size => { const m = /^([\d.]+)x([\d.]+)$/.exec(size || ''); return !!m && +m[1] >= 1 && +m[1] <= 400 && +m[2] >= 0.5 && +m[2] <= 10 && f3(m[1]) === m[1] && f3(m[2]) === m[2]; };
add({
  id: 'o-ring', label: 'O-ring', category: 'Seals', standards: ['ISO 3601-1', 'AS568', 'Trade size'],
  aliases: ['o-ring', 'oring', 'o ring', 'seal ring', 'toric seal'],
  sizes(o) {
    if (o.std === 'AS568') return Object.keys(AS568).map(k => 'AS568-' + k);
    if (o.std === 'ISO 3601-1') return Object.entries(ISO_CS).flatMap(([cs, [lo, hi]]) => ISO_ID.filter(d => d >= lo && d <= hi).map(d => `${f3(d)}x${f3(cs)}`));
    const list = TRADE_CS.flatMap(cs => TRADE_ID.filter(d => d >= cs).map(d => `${d}x${cs}`));
    return tradeOk(o.size) && !list.includes(o.size) ? list.concat(o.size) : list;
  },
  defaults: { std: 'ISO 3601-1', size: '20x2.65', material: 'rubber', grade: '' }, materials: ['rubber'],
  parse(t) {
    if (!/o-?ring|o ring|as\s*568|toric/.test(t)) return null;
    let m = /(?:as\s*568\s*-?\s*|(?:^|\s)(?:2-|-))(\d{3})(?=\s|$)/.exec(t);
    if (m) return AS568[m[1]] ? { spec: { std: 'AS568', size: 'AS568-' + m[1] }, score: 18 } : null;
    m = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/.exec(t); if (!m) return null;
    let ID = +m[1], CS = +m[2]; if (ID <= 7 && CS > 7 && CS > ID * 2) [ID, CS] = [CS, ID];
    const size = `${f3(ID)}x${f3(CS)}`, iso = ISO_CS[CS] && ISO_ID.includes(ID) && ID >= ISO_CS[CS][0] && ID <= ISO_CS[CS][1];
    return iso ? { spec: { std: 'ISO 3601-1', size }, score: 18 } : tradeOk(size) ? { spec: { std: 'Trade size', size }, score: 16 } : null;
  },
  // a torus standing on z = 0; the note gives a static radial gland for it (ISO 3601-2 practice: about 20 % squeeze)
  build(o, G) {
    const { ID, CS } = oringOf(o.std, o.size), r = CS / 2, Rc = ID / 2 + r;
    G.revolve([[Rc, 0], { c: [Rc, r] }, [Rc, CS], { c: [Rc, r] }]);
    G.note(`Gland (static, radial; ISO 3601-2 practice): groove depth ${f3(rnd(0.8 * CS, 2))} mm, width ${f3(rnd(1.35 * CS, 2))} mm; on a rod the groove diameter is ${f3(rnd(ID + 0.02 * ID, 2))}–${f3(rnd(ID + 0.05 * ID, 2))} for 2–5 % stretch`);
    return { axis: axis([0, 0, r], ID / 2), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, CS], [0, 0, 1]) };
  },
  name: o => { const { ID, CS } = oringOf(o.std, o.size); return o.std === 'AS568' ? `O-ring ${o.size} (${x(ID, CS)})` : `O-ring ${x(ID, CS)} ${o.std}`; },
  designation: o => o.std === 'AS568' ? o.size : `O-ring ${o.size.replace('x', '×')} ${o.std === 'Trade size' ? '' : o.std}`.trim(),
});
// rotary shaft lip seals, DIN 3760 (ISO 6194-1): d1 shaft × d2 bore × b width; type A (one lip) or AS (with a dust lip)
const OIL_SEALS = ['10x22x7', '12x22x7', '15x24x7', '15x30x7', '17x28x7', '17x30x7', '20x30x7', '20x35x7', '20x40x7', '22x35x7', '25x35x7', '25x40x7', '25x47x7', '30x42x7',
  '30x47x7', '30x52x7', '35x47x7', '35x52x7', '35x62x7', '40x52x7', '40x55x8', '40x62x8', '45x62x8', '45x65x8', '50x65x8', '50x72x8', '55x72x8', '60x80x8', '65x85x10',
  '70x90x10', '75x95x10', '80x100x10'];
add({
  id: 'oil-seal', label: 'Oil seal (rotary shaft lip seal)', category: 'Seals', standards: ['DIN 3760', 'ISO 6194'],
  aliases: ['oil seal', 'shaft seal', 'lip seal', 'rotary seal', 'radial shaft seal', 'tc seal', 'simmer ring', 'simmerring'],
  sizes: () => OIL_SEALS.flatMap(s => [s, s + '-AS']), defaults: { std: 'DIN 3760', size: '20x35x7', material: 'rubber', grade: '' }, materials: ['rubber'],
  parse(t) {
    if (!/seal|simmer|3760|6194/.test(t) || /o-?ring/.test(t)) return null;
    const m = /(\d+)\s*x\s*(\d+)\s*x\s*(\d+)/.exec(t); if (!m) return null;
    const s = `${m[1]}x${m[2]}x${m[3]}`, as = /(?:^|\s)(as|tc)(?=\s|$)|dust lip|double lip/.test(t);
    return OIL_SEALS.includes(s) ? { spec: { size: s + (as ? '-AS' : '') }, score: 16 } : null;
  },
  // drawn as one section: the case at the bore, the back face, and the lip down to the shaft 45 % of b from the front
  build(o, G) {
    const [d, D, b] = o.size.replace(/-AS$/, '').split('x').map(Number), w = (D - d) / 2, t = Math.max(0.6, 0.12 * w), r = d / 2;
    const lip = /-AS$/.test(o.size) ? [[r, 0.55 * b], [r, 0.3 * b], [r + 0.12 * w, 0.2 * b], [r + 0.02 * w, 0], [r + 0.3 * w, 0]] : [[r, 0.55 * b], [r, 0.3 * b], [r + 0.25 * w, 0.25 * b]];
    G.revolve([[D / 2, 0], [D / 2, b], [r + 0.3 * w, b], ...lip, [D / 2 - t, 0.6 * b], [D / 2 - t, 0]]);
    return { bore: axis([0, 0, b / 2], d / 2), outer: axis([0, 0, b / 2], D / 2), face1: plane([0, 0, 0], [0, 0, -1]), face2: plane([0, 0, b], [0, 0, 1]) };
  },
  name: o => `Oil seal ${/-AS$/.test(o.size) ? 'AS' : 'A'} ${o.size.replace(/-AS$/, '').replace(/x/g, '×')}`,
  designation: o => `${o.std} ${/-AS$/.test(o.size) ? 'AS' : 'A'} ${o.size.replace(/-AS$/, '').replace(/x/g, '×')}`,
});

/* ======================= DRIVES ======================= */
// synchronous belt pulleys. p pitch, u pitch line differential (OD = N p / π − 2u), groove top width wt and depth hg,
// hub length, flange thickness tf and how much the flange stands proud of the teeth, the teeth and belt widths sold.
// GT2 is a Gates trade profile (the 3D printer pulley); HTD 3M and 5M follow ISO 13050; T5 follows DIN 7721-2 (trapezoid).
// The groove shapes are drawn as half ellipses (curvilinear) or trapezoids (T5) of those sizes, not the exact flank curves.
const TPROF = {
  GT2: { std: 'GT2', p: 2, u: 0.254, wt: 1.3, hg: 0.76, hub: 7, tf: 1, fl: 1.75, teeth: [16, 20, 24, 30, 32, 36, 40, 48, 60], widths: [6, 9] },
  '3M': { std: 'ISO 13050', p: 3, u: 0.381, wt: 1.9, hg: 1.2, hub: 8, tf: 1, fl: 2.25, teeth: [14, 15, 16, 18, 20, 24, 30, 36, 40, 48, 60], widths: [6, 9, 15] },
  '5M': { std: 'ISO 13050', p: 5, u: 0.5715, wt: 3.2, hg: 2.1, hub: 10, tf: 1.5, fl: 3.5, teeth: [12, 14, 15, 16, 18, 20, 24, 30, 36, 40, 48, 60], widths: [9, 15, 25] },
  T5: { std: 'DIN 7721', p: 5, u: 0.425, wt: 3, wb: 1.9, hg: 1.25, hub: 10, tf: 1.5, fl: 3, teeth: [10, 12, 14, 15, 16, 18, 20, 24, 30, 36, 40, 48, 60], widths: [10, 16, 25] },
};
const PULLEY_BORES = [3, 4, 5, 6, 6.35, 8, 10, 12, 14, 15, 16, 20];
const tpGeo = (prof, N) => { const T = TPROF[prof], PD = N * T.p / Math.PI, OD = PD - 2 * T.u; return { T, PD, OD, Rr: OD / 2 - T.hg }; };
const tpSizes = std => Object.keys(TPROF).filter(k => TPROF[k].std === std).flatMap(k => TPROF[k].teeth.flatMap(N => {
  const g = tpGeo(k, N); return PULLEY_BORES.filter(b => b <= 2 * g.Rr - 2.4).flatMap(b => TPROF[k].widths.flatMap(W => [`${k}-${N}T-${f3(b)}-${W}`, `${k}-${N}T-${f3(b)}-${W}-NF`]));
}));
const tpOf = size => { const m = /^(GT2|3M|5M|T5)-(\d+)T-([\d.]+)-(\d+)(-NF)?$/.exec(size); return Object.assign(tpGeo(m[1], +m[2]), { prof: m[1], N: +m[2], bore: +m[3], W: +m[4], flanged: !m[5] }); };
// the outline of N grooves of top width wt and depth hg around radius Ro (a half ellipse, or a trapezoid with bottom wb)
function toothRing(N, Ro, T) {
  const pts = [], half = T.wt / 2 / Ro, land = TAU / N - 2 * half;
  for (let k = 0; k < N; k++) {
    const th = k * TAU / N, at = (a, r) => [r * Math.cos(a), r * Math.sin(a)];
    if (T.wb) { const hb = T.wb / 2 / (Ro - T.hg); pts.push(at(th - half, Ro), at(th - hb, Ro - T.hg), at(th + hb, Ro - T.hg), at(th + half, Ro)); }
    else for (let j = 0; j <= 6; j++) { const ph = Math.PI * (1 - j / 6), xx = T.wt / 2 * Math.cos(ph), r = Ro - T.hg * Math.sin(ph); pts.push(at(th + xx / Ro, r)); }
    if (land > 0.12) pts.push(at(th + half + land / 2, Ro));
  }
  return { poly: pts };
}
add({
  id: 'timing-pulley', label: 'Timing belt pulley', category: 'Drives', standards: ['GT2', 'ISO 13050', 'DIN 7721'],
  aliases: ['timing pulley', 'pulley', 'gt2 pulley', 'htd pulley', 't5 pulley', 'synchronous pulley', 'toothed pulley', 'belt pulley'],
  sizes: o => tpSizes(o.std), defaults: { std: 'GT2', size: 'GT2-20T-5-6', material: 'aluminium', grade: '' }, materials: ['aluminium', 'steel'],
  parse(t) {
    const prof = /gt2|2gt/.test(t) ? 'GT2' : /(?:^|\s|htd\s*|s)3m(?=\s|$)/.test(t) ? '3M' : /(?:^|\s|htd\s*|s)5m(?=\s|$)/.test(t) ? '5M' : /(?:^|\s)t\s*5(?=\s|$)/.test(t) ? 'T5' : null;
    if (!prof) return null;
    const T = TPROF[prof], tm = /(\d+)\s*(?:t|teeth|tooth)(?=\s|$)/.exec(t), N = tm ? +tm[1] : 20;
    if (!T.teeth.includes(N)) return null;
    const wm = /(\d+)\s*mm\s*(?:belt|wide|width)|(?:belt|width|w)\s*(\d+)/.exec(t), W = wm ? +(wm[1] || wm[2]) : T.widths[0];
    const rest = t.replace(tm ? tm[0] : '', ' ').replace(wm ? wm[0] : '', ' ');
    const bm = /(?:bore|id)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:mm)?\s*bore|(?:^|\s)(\d+(?:\.\d+)?)\s*mm(?=\s|$)/.exec(rest);
    const list = tpSizes(T.std), nf = /no flange|unflanged|without flange|(?:^|\s)nf(?=\s|$)/.test(t) ? '-NF' : '';
    const bores = list.filter(s => s.startsWith(`${prof}-${N}T-`) && s.endsWith(`-${W}${nf}`)).map(s => +s.split('-')[2]);
    if (!bores.length) return null;
    const bore = bm ? +(bm[1] || bm[2] || bm[3]) : bores.includes(5) ? 5 : bores[0], size = `${prof}-${N}T-${f3(bore)}-${W}${nf}`;
    return list.includes(size) ? { spec: { std: T.std, size }, score: 18 } : null;
  },
  // the hub (with a set screw) below z = 0, the teeth between the flanges above it
  build(o, G) {
    const g = tpOf(o.size), { T } = g, Ro = g.OD / 2, rb = g.bore / 2, tf = g.flanged ? T.tf : 0, Wt = g.W + 1, Rf = Ro + T.fl;
    const Rh = Math.min(g.flanged ? Rf : Ro, Math.max(rb + 4, 0.3 * g.OD, Math.min(8, Rf)));
    const prof = g.flanged ? [[rb, -T.hub], [Rh, -T.hub], [Rh, 0], [Rf, 0], [Rf, tf], [g.Rr, tf], [g.Rr, tf + Wt], [Rf, tf + Wt], [Rf, 2 * tf + Wt], [rb, 2 * tf + Wt]]
      : [[rb, -T.hub], [Rh, -T.hub], [Rh, 0], [g.Rr, 0], [g.Rr, Wt], [rb, Wt]];
    G.revolve(prof);
    const e = g.flanged ? Math.min(0.3, tf / 2) : 0;
    G.extrude([toothRing(g.N, Ro, T), SH.circle(g.Rr - 0.3)], tf - e, tf + Wt + e);
    radialTap(G, g.bore <= 8 ? 'M3' : g.bore <= 12 ? 'M4' : 'M5', -T.hub / 2, rb, Rh);
    const top = 2 * tf + Wt;
    return { bore: axis([0, 0, (top - T.hub) / 2], rb), pitch: axis([0, 0, tf + Wt / 2], g.PD / 2), face1: plane([0, 0, -T.hub], [0, 0, -1]), face2: plane([0, 0, top], [0, 0, 1]), belt: plane([0, 0, tf + Wt / 2], [0, 0, 1]) };
  },
  name: o => { const g = tpOf(o.size); return `${g.prof === 'GT2' ? 'GT2' : g.prof === 'T5' ? 'T5' : 'HTD ' + g.prof} timing pulley ${g.N}T, bore ${f3(g.bore)}, ${g.W} mm belt${g.flanged ? '' : ', no flanges'} (PD ${f3(rnd(g.PD, 2))})`; },
  designation: o => `${o.size} ${o.std}`,
});

// V-belt pulleys, ISO 4183 grooves (IS 3142): wd datum width, b height above the datum line, h depth below it, e groove
// spacing, f edge to the first groove, and the largest datum diameter with a 34° groove (38° above). Size 'SPZ-100-2-20':
// section, datum diameter, grooves, bore. Pulleys of 150 mm and more have a web between the hub and the rim.
const VSEC = table(['wd', 'b', 'h', 'e', 'f', 'a34'], { SPZ: [8.5, 2, 9, 12, 8, 80], SPA: [11, 2.75, 11, 15, 10, 118], SPB: [14, 3.5, 14, 19, 12.5, 190], A: [11, 2.75, 8.7, 15, 10, 118], B: [14, 3.5, 10.8, 19, 12.5, 190] });
const VDD = { SPZ: [63, 71, 75, 80, 85, 90, 95, 100, 106, 112, 118, 125, 132, 140, 150, 160, 170, 180, 200, 224, 250, 280, 315],
  SPA: [90, 95, 100, 106, 112, 118, 125, 132, 140, 150, 160, 170, 180, 200, 224, 250, 280, 315, 355, 400], SPB: [140, 150, 160, 170, 180, 200, 224, 250, 280, 315, 355, 400, 450, 500],
  A: [75, 80, 85, 90, 95, 100, 106, 112, 118, 125, 132, 140, 150, 160, 180, 200, 224, 250, 280, 315, 355, 400], B: [125, 132, 140, 150, 160, 180, 200, 224, 250, 280, 315, 355, 400, 450, 500] };
const VBORES = [10, 12, 14, 16, 19, 20, 22, 24, 25, 28, 30, 32, 35, 38, 40, 42, 45, 48, 50, 55, 60];
const vSizes = () => Object.keys(VSEC).flatMap(sec => VDD[sec].flatMap(dd => [1, 2, 3, 4].flatMap(n => VBORES.filter(b => b <= Math.min(0.35 * dd, 60)).map(b => `${sec}-${dd}-${n}-${b}`))));
const vOf = size => { const [sec, dd, n, bore] = size.split('-'); return { sec, dd: +dd, n: +n, bore: +bore, g: VSEC[sec] }; };
add({
  id: 'v-pulley', label: 'V-belt pulley', category: 'Drives', standards: ['ISO 4183', 'IS 3142'],
  aliases: ['v-belt pulley', 'v belt pulley', 'v pulley', 'vee pulley', 'sheave', 'v-pulley', 'belt sheave'],
  sizes: () => vSizes(), defaults: { std: 'ISO 4183', size: 'SPZ-100-1-20', material: 'steel', grade: '' }, materials: ['steel', 'aluminium'],
  parse(t) {
    if (!/v-?belt|v pulley|v-pulley|vee|sheave|pulley/.test(t)) return null;
    const sm = /(?:^|\s)(spz|spa|spb|a|b)(?:\s*-?\s*section)?(?=\s|$)|(?:section|sec)\s*(spz|spa|spb|a|b)(?=\s|$)/.exec(t); if (!sm) return null;
    const sec = (sm[1] || sm[2]).toUpperCase();
    const gm = /(\d)\s*(?:grooves?|g)(?=\s|$)|(?:grooves?)\s*(\d)/.exec(t), n = gm ? +(gm[1] || gm[2]) : 1;
    const bm = /(?:bore)\s*(\d+)|(\d+)\s*(?:mm)?\s*bore/.exec(t);
    let rest = t.replace(sm[0], ' ').replace(gm ? gm[0] : '', ' ').replace(bm ? bm[0] : '', ' ');
    const dd = numsIn(rest).find(v => VDD[sec].includes(v)); if (!dd) return null;
    const bores = VBORES.filter(b => b <= Math.min(0.35 * dd, 60)), bore = bm ? +(bm[1] || bm[2]) : nearest(bores, Math.max(12, 0.2 * dd));
    return bores.includes(bore) && n >= 1 && n <= 4 ? { spec: { size: `${sec}-${dd}-${n}-${bore}` }, score: 16 } : null;
  },
  build(o, G) {
    const v = vOf(o.size), { g } = v, Wr = 2 * g.f + (v.n - 1) * g.e, re = v.dd / 2 + g.b, rbot = v.dd / 2 - g.h, a = (v.dd <= g.a34 ? 34 : 38) / 2 * D2R;
    const bt = g.wd + 2 * g.b * Math.tan(a), bb = g.wd - 2 * g.h * Math.tan(a), rb = v.bore / 2;
    const grooves = []; for (let k = 0; k < v.n; k++) { const zc = g.f + k * g.e; grooves.push([re, zc - bt / 2], [rbot, zc - bb / 2], [rbot, zc + bb / 2], [re, zc + bt / 2]); }
    const Rri = rbot - Math.max(4, 0.06 * v.dd), Rh = 0.9 * v.bore + 6;
    if (v.dd >= 150 && Rh < Rri - 3) {
      const tw = Math.max(6, 0.35 * Wr), z0 = (Wr - tw) / 2, z1 = (Wr + tw) / 2;
      G.revolve([[rb, 0], [Rh, 0], [Rh, z0], [Rri, z0], [Rri, 0], [re, 0], ...grooves, [re, Wr], [Rri, Wr], [Rri, z1], [Rh, z1], [Rh, Wr], [rb, Wr]]);
    } else G.revolve([[rb, 0], [re, 0], ...grooves, [re, Wr], [rb, Wr]]);
    return { bore: axis([0, 0, Wr / 2], rb), pitch: axis([0, 0, g.f], v.dd / 2), face1: plane([0, 0, 0], [0, 0, -1]), face2: plane([0, 0, Wr], [0, 0, 1]), groove1: plane([0, 0, g.f], [0, 0, 1]) };
  },
  name: o => { const v = vOf(o.size); return `V-belt pulley ${v.sec} Ø${v.dd} × ${v.n} groove${v.n > 1 ? 's' : ''}, bore ${v.bore}`; },
  designation: o => { const v = vOf(o.size); return `${o.std} ${v.sec} ${v.dd}-${v.n}, bore ${v.bore}`; },
});

// roller chain sprockets for ISO 606 B-series (DIN 8187) simplex chain: p pitch, d1 roller, b1 inner width.
// PD = p / sin(180°/z); the roller seat radius is the ISO 606 minimum ri = 0.505 d1 + 0.069 ∛d1 with the seating angle
// 140° − 90°/z and straight flanks; tip diameter p (0.54 + cot(180°/z)) (inside the ISO limits); tooth width 0.93 b1
// (0.95 b1 above 12.7 pitch). A hub on one side, 0.85 of the largest hub the teeth allow. Size '08B-15T-10'.
const CHAIN = table(['p', 'd1', 'b1'], { '06B': [9.525, 6.35, 5.72], '08B': [12.7, 8.51, 7.75], '10B': [15.875, 10.16, 9.65] });
const SPROCKET_TEETH = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 30, 32, 36, 38, 40, 45];
const SPROCKET_BORES = [6, 8, 10, 12, 14, 15, 16, 17, 19, 20, 22, 25, 28, 30, 32, 35, 40];
const spGeo = (ch, z) => { const c = CHAIN[ch], PD = c.p / Math.sin(Math.PI / z), ri = 0.505 * c.d1 + 0.069 * Math.cbrt(c.d1), da = c.p * (0.54 + 1 / Math.tan(Math.PI / z)), dh = 0.85 * (c.p * (1 / Math.tan(Math.PI / z) - 1) - 0.76); return { c, PD, ri, da, dh, bf: (c.p <= 12.7 ? 0.93 : 0.95) * c.b1 }; };
const spSizes = () => Object.keys(CHAIN).flatMap(ch => SPROCKET_TEETH.flatMap(z => { const g = spGeo(ch, z); return SPROCKET_BORES.filter(b => b <= 0.62 * g.dh).map(b => `${ch}-${z}T-${b}`); }));
const spOf = size => { const [ch, zt, b] = size.split('-'); return Object.assign(spGeo(ch, parseInt(zt, 10)), { ch, z: parseInt(zt, 10), bore: +b }); };
function sprocketOutline(g) {
  const z = g.z, Rp = g.PD / 2, Ra = g.da / 2, al = (140 - 90 / z) / 2 * D2R, pts = [], step = TAU / z;
  const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  // one gap at angle 0 (u = +x, t = +y): seat arc points, then the + flank to the tip or the tooth's middle line
  const seat = [], N = 6; for (let j = 0; j <= N; j++) { const b = -al + 2 * al * j / N; seat.push([Rp - g.ri * Math.cos(b), g.ri * Math.sin(b)]); }
  const E = [Rp - g.ri * Math.cos(al), g.ri * Math.sin(al)], dir = [Math.sin(al), Math.cos(al)], mid = step / 2;
  let s = 0, F = E; for (let k = 0; k < 400; k++) { const q = [E[0] + dir[0] * s, E[1] + dir[1] * s]; if (Math.hypot(q[0], q[1]) >= Ra || Math.atan2(q[1], q[0]) >= mid) break; F = q; s += g.ri / 40; }
  const pointed = Math.atan2(F[1], F[0]) >= mid - 0.02;
  for (let k = 0; k < z; k++) {
    const a = k * step;
    pts.push(rot([F[0], -F[1]], a), ...seat.map(p => rot(p, a)), rot(F, a));
    if (!pointed) pts.push(rot([Ra, 0], a + mid));
  }
  return { poly: pts };
}
add({
  id: 'sprocket', label: 'Chain sprocket', category: 'Drives', standards: ['ISO 606', 'DIN 8187'],
  aliases: ['sprocket', 'chain sprocket', 'chain wheel', 'roller chain sprocket'],
  sizes: () => spSizes(), defaults: { std: 'ISO 606', size: '08B-15T-12', material: 'steel', grade: '' },
  parse(t) {
    const cm = /(?:^|\s)(06|08|10)\s*b(?:\s*-?\s*1)?(?=\s|$)/.exec(t); if (!cm || !/sprocket|chain|wheel|(?:^|\s)\d+\s*t(?=\s|$)|teeth/.test(t)) return null;
    const ch = cm[1] + 'B', rest = t.replace(cm[0], ' '), tm = /(\d+)\s*(?:t|teeth|tooth)(?=\s|$)/.exec(rest), z = tm ? +tm[1] : 15;
    const bm = /(?:bore)\s*(\d+)|(\d+)\s*(?:mm)?\s*bore|(?:^|\s)(\d+)\s*mm(?=\s|$)/.exec(rest.replace(tm ? tm[0] : '', ' '));
    const list = spSizes(), bores = list.filter(s => s.startsWith(`${ch}-${z}T-`)).map(s => +s.split('-')[2]); if (!bores.length) return null;
    const bore = bm ? +(bm[1] || bm[2] || bm[3]) : nearest(bores, 12), size = `${ch}-${z}T-${bore}`;
    return list.includes(size) ? { spec: { size }, score: 18 } : null;
  },
  build(o, G) {
    const g = spOf(o.size), rb = g.bore / 2, Rh = g.dh / 2, Rc = g.PD / 2 - g.ri - 1, Lt = Math.max(g.bf + 8, g.bore + 6);
    G.revolve([[rb, 0], [Rc, 0], [Rc, g.bf], [Rh, g.bf], [Rh, Lt], [rb, Lt]]);
    G.extrude([sprocketOutline(g), SH.circle(Rc - 0.3)], 0, g.bf);
    radialTap(G, g.bore <= 12 ? 'M4' : g.bore <= 20 ? 'M5' : 'M6', (g.bf + Lt) / 2, rb, Rh);
    return { bore: axis([0, 0, Lt / 2], rb), pitch: axis([0, 0, g.bf / 2], g.PD / 2), chain: plane([0, 0, g.bf / 2], [0, 0, 1]), face1: plane([0, 0, 0], [0, 0, -1]), face2: plane([0, 0, Lt], [0, 0, 1]) };
  },
  name: o => { const g = spOf(o.size); return `Sprocket ${g.ch} ${g.z}T, bore ${g.bore} (PD ${f3(rnd(g.PD, 2))})`; },
  designation: o => { const g = spOf(o.size); return `${g.ch}-1 ${g.z}T bore ${g.bore} (${o.std})`; },
});

/* ---------------- lead screws and ball screws ---------------- */
// trapezoidal lead screws, DIN 103: d × lead (P pitch for multi-start). Tr8×8 (P2, 4 starts) is the trade 3D-printer
// screw. Drawn at the major diameter with a 0.5 chamfer at both ends; the thread is named, not cut.
const TR = table(['d', 'lead', 'P', 'd3'], { 'Tr8x1.5': [8, 1.5, 1.5, 6.2], 'Tr8x2': [8, 2, 2, 5.5], 'Tr8x8': [8, 8, 2, 5.5], 'Tr10x2': [10, 2, 2, 7.5], 'Tr10x3': [10, 3, 3, 6.5], 'Tr12x3': [12, 3, 3, 8.5], 'Tr16x4': [16, 4, 4, 11.5] });
const TR_DEFAULT = { 8: 'Tr8x8', 10: 'Tr10x2', 12: 'Tr12x3', 16: 'Tr16x4' };
const SCREW_LENGTHS = [100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 1000, 1200, 1500];
const trName = s => { const r = TR[s]; return `Tr${r.d}×${f3(r.lead)}${r.lead !== r.P ? ` (P${f3(r.P)})` : ''}`; };
function trParse(t) {
  const m = /(?:^|\s)tr\s*(\d+)(?:\s*x\s*(\d+(?:\.\d+)?))?(?:\s*p\s*(\d+(?:\.\d+)?))?/.exec(t); if (!m) return null;
  const s = m[2] ? `Tr${m[1]}x${f3(m[2])}` : TR_DEFAULT[m[1]]; return TR[s] ? { size: s, rest: t.replace(m[0], ' ') } : null;
}
const shaft = (G, d, L, c = 0.5) => G.revolve([[0, 0], [d / 2 - c, 0], [d / 2, c], [d / 2, L - c], [d / 2 - c, L], [0, L]]);
const shaftRefs = (d, L) => ({ axis: axis([0, 0, L / 2], d / 2), end1: plane([0, 0, 0], [0, 0, -1]), end2: plane([0, 0, L], [0, 0, 1]) });
add({
  id: 'lead-screw', label: 'Lead screw (trapezoidal)', category: 'Linear motion', standards: ['DIN 103'],
  aliases: ['lead screw', 'leadscrew', 'acme screw', 'trapezoidal screw', 'trapezoidal lead screw', 'tr screw', 'threaded rod trapezoidal'],
  sizes: () => Object.keys(TR), lengths: () => SCREW_LENGTHS, defaults: { std: 'DIN 103', size: 'Tr8x8', length: 300, material: 'a2', grade: '' }, materials: ['a2', 'steel'],
  parse(t) { if (/nut/.test(t)) return null; const r = trParse(t); return r ? { spec: { size: r.size }, score: 18, length: bareNum(r.rest) || undefined } : null; },
  build(o, G) { const r = TR[o.size]; shaft(G, r.d, o.length); G.note(`${trName(o.size)} trapezoidal thread (DIN 103), drawn at its major diameter`); return shaftRefs(r.d, o.length); },
  name: o => `Lead screw ${trName(o.size)} × ${f3(o.length)}`, designation: o => `${o.std} ${trName(o.size)} × ${f3(o.length)}`,
});
// flanged lead screw nuts, trade sizes: D body, F flange, Tf flange thickness, L length, holes n × h on PCD. Bore drawn at d.
const TR_NUT = table(['D', 'F', 'Tf', 'L', 'pcd', 'h', 'n'], { 8: [10.2, 22, 3.5, 15, 16, 3.5, 4], 10: [18, 36, 5, 25, 27, 4.5, 4], 12: [22, 40, 6, 30, 30, 4.5, 4], 16: [28, 48, 8, 35, 38, 5.5, 4] });
add({
  id: 'lead-nut', label: 'Lead screw nut (flanged)', category: 'Linear motion', standards: ['Trade size'],
  aliases: ['lead screw nut', 'lead nut', 'trapezoidal nut', 'flange nut lead screw', 'acme nut'],
  sizes: () => Object.keys(TR), defaults: { std: 'Trade size', size: 'Tr8x8', material: 'brass', grade: '' }, materials: ['brass', 'nylon', 'steel'],
  parse(t) { if (!/nut/.test(t)) return null; const r = trParse(t); return r ? { spec: { size: r.size }, score: 18 } : null; },
  build(o, G) {
    const r = TR[o.size], n = TR_NUT[r.d];
    G.revolve([[r.d / 2, 0], [n.F / 2, 0], [n.F / 2, n.Tf], [n.D / 2, n.Tf], [n.D / 2, n.L], [r.d / 2, n.L]]);
    G.cut(Array.from({ length: n.n }, (_, i) => SH.circle(n.h / 2, n.pcd / 2 * Math.cos(i * TAU / n.n + Math.PI / 4), n.pcd / 2 * Math.sin(i * TAU / n.n + Math.PI / 4))), -1, n.Tf + 1);
    return { bore: axis([0, 0, n.L / 2], r.d / 2), flange: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, n.L], [0, 0, 1]) };
  },
  name: o => `Lead screw nut ${trName(o.size)}, flange Ø${TR_NUT[TR[o.size].d].F}`, designation: o => `Lead nut ${trName(o.size)}`,
});
// ball screws, trade SFU series (nominal diameter and lead, ISO 3408 sizes): drawn as a plain shaft at the nominal diameter
const SFU = table(['d', 'lead', 'ball'], { SFU1204: [12, 4, 2.5], SFU1605: [16, 5, 3.175], SFU1610: [16, 10, 3.175], SFU2005: [20, 5, 3.175] });
// their flange nuts, DIN 69051-5 form B (two flats): D body, F flange, T flange thickness, L length, PCD, holes h, X across flats
const SFU_NUT = table(['D', 'F', 'T', 'L', 'pcd', 'h', 'X'], { SFU1204: [24, 40, 10, 40, 32, 4.5, 30], SFU1605: [28, 48, 10, 42, 38, 5.5, 40], SFU1610: [28, 48, 10, 57, 38, 5.5, 40], SFU2005: [36, 58, 10, 51, 47, 6.6, 44] });
const sfuParse = t => { const m = /(?:^|\s)(?:sfu|sfs|ball\s*screw)\s*(\d{4})(?=\s|$)/.exec(t); return m && SFU['SFU' + m[1]] ? { size: 'SFU' + m[1], rest: t.replace(m[0], ' ') } : null; };
add({
  id: 'ball-screw', label: 'Ball screw', category: 'Linear motion', standards: ['ISO 3408'],
  aliases: ['ball screw', 'ballscrew', 'sfu'],
  sizes: () => Object.keys(SFU), lengths: () => SCREW_LENGTHS, defaults: { std: 'ISO 3408', size: 'SFU1605', length: 500, material: 'steel', grade: '' },
  parse(t) { if (/nut/.test(t)) return null; const r = sfuParse(t); return r ? { spec: { size: r.size }, score: 18, length: bareNum(r.rest) || undefined } : null; },
  build(o, G) { const r = SFU[o.size]; shaft(G, r.d, o.length); G.note(`Ball screw ${f3(r.d)}×${f3(r.lead)}, drawn at its nominal diameter; machine the ends for the BK/BF supports`); return shaftRefs(r.d, o.length); },
  name: o => `Ball screw ${o.size} (${f3(SFU[o.size].d)}×${f3(SFU[o.size].lead)}) × ${f3(o.length)}`, designation: o => `${o.size} × ${f3(o.length)}`,
});
add({
  id: 'ball-nut', label: 'Ball screw nut (flanged)', category: 'Linear motion', standards: ['DIN 69051'],
  aliases: ['ball nut', 'ball screw nut', 'ballnut', 'sfu nut'],
  sizes: () => Object.keys(SFU_NUT), defaults: { std: 'DIN 69051', size: 'SFU1605', material: 'steel', grade: '' },
  parse(t) { if (!/nut/.test(t)) return null; const r = sfuParse(t); return r ? { spec: { size: r.size }, score: 18 } : null; },
  // the flange at z = 0 to T, with its two flats at y = ±X/2 and six holes clear of them
  build(o, G) {
    const d = SFU[o.size].d, n = SFU_NUT[o.size], R = n.F / 2, hy = n.X / 2, sx = Math.sqrt(R * R - hy * hy);
    G.revolve([[d / 2, 0], [n.D / 2, 0], [n.D / 2, n.L], [d / 2, n.L]]);
    const holes = [0, 45, 135, 180, 225, 315].map(a => SH.circle(n.h / 2, n.pcd / 2 * Math.cos(a * D2R), n.pcd / 2 * Math.sin(a * D2R)));
    G.extrude([{ path: [[sx, -hy], { c: [0, 0] }, [sx, hy], [-sx, hy], { c: [0, 0] }, [-sx, -hy]] }, SH.circle(n.D / 2 - 0.3), ...holes], 0, n.T);
    return { bore: axis([0, 0, n.L / 2], d / 2), flange: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, n.L], [0, 0, 1]) };
  },
  name: o => `Ball screw nut ${o.size}, flange Ø${SFU_NUT[o.size].F}`, designation: o => `${o.size} nut (${o.std} B)`,
});
// ball screw end supports, trade (BK fixed side, BF floating side): d bearing bore, L thickness, W width, H height,
// h centre height, B upper width, P bolt centres, X bolt holes. The shaft axis is Z through the origin, the base at y = −h.
const SUPPORT = table(['d', 'L', 'W', 'H', 'h', 'B', 'P', 'X'], {
  BK10: [10, 25, 60, 39, 22, 34, 46, 6.6], BF10: [8, 20, 60, 39, 22, 34, 46, 6.6], BK12: [12, 25, 60, 43, 25, 35, 46, 6.6], BF12: [10, 20, 60, 43, 25, 35, 46, 6.6],
  BK15: [15, 27, 70, 48, 28, 40, 54, 6.6], BF15: [15, 20, 70, 48, 28, 40, 54, 6.6],
});
add({
  id: 'screw-support', label: 'Ball screw support (BK, BF)', category: 'Linear motion', standards: ['Trade size'],
  aliases: ['screw support', 'ball screw support', 'end support', 'bk support', 'bf support', 'fixed side support', 'floating side support'],
  sizes: () => Object.keys(SUPPORT), defaults: { std: 'Trade size', size: 'BK12', material: 'steel', grade: '' },
  parse(t) { const m = /(?:^|\s)(bk|bf)\s*(\d{2})(?=\s|$)/.exec(t); return m && SUPPORT[m[1].toUpperCase() + m[2]] ? { spec: { size: m[1].toUpperCase() + m[2] }, score: 18 } : null; },
  build(o, G) {
    const s = SUPPORT[o.size], Hb = 0.4 * s.H, y0 = -s.h, y1 = -s.h + Hb, y2 = s.H - s.h;
    G.extrude([{ poly: [[-s.W / 2, y0], [s.W / 2, y0], [s.W / 2, y1], [s.B / 2, y1], [s.B / 2, y2], [-s.B / 2, y2], [-s.B / 2, y1], [-s.W / 2, y1]] }, SH.circle(s.d / 2)], 0, s.L);
    G.cut([SH.circle(s.X / 2, -s.P / 2, s.L / 2), SH.circle(s.X / 2, s.P / 2, s.L / 2)], s.h - Hb - 1, s.h + 1, { plane: 'XZ' });
    return { bore: axis([0, 0, s.L / 2], s.d / 2), mount: plane([0, -s.h, s.L / 2], [0, -1, 0]), face1: plane([0, 0, 0], [0, 0, -1]), face2: plane([0, 0, s.L], [0, 0, 1]) };
  },
  name: o => `Ball screw support ${o.size} (${o.size.startsWith('BK') ? 'fixed' : 'floating'}, bore ${SUPPORT[o.size].d})`, designation: o => `${o.size} support`,
});

/* ---------------- linear guide rails ---------------- */
// profile rails, trade sizes (HIWIN MGN miniature and HG series catalogues): W width, H height, P hole pitch,
// D counterbore, hc counterbore depth, dh through hole. The rail runs along Z from 0 to L, standing on y = 0; the holes
// are spaced P apart and centred on the length. The section is drawn as its W × H rectangle: the ball grooves along
// its sides are left out.
const RAIL = table(['W', 'H', 'P', 'D', 'hc', 'dh'], {
  MGN7: [7, 4.8, 15, 4.2, 2.3, 2.4], MGN9: [9, 6.5, 20, 6, 3.5, 3.5], MGN12: [12, 8, 25, 6, 4.5, 3.5], MGN15: [15, 10, 40, 6, 4.5, 3.5],
  HGR15: [15, 15, 60, 7.5, 5.3, 4.5], HGR20: [20, 17.5, 60, 9.5, 8.5, 6], HGR25: [23, 22, 60, 11, 9, 7],
});
const RAIL_LENGTHS = [...Array.from({ length: 19 }, (_, i) => 100 + 50 * i), 1200, 1500, 2000];
const railHoles = (r, L) => { const n = Math.max(1, Math.floor((L - r.D - 2) / r.P) + 1), e = (L - (n - 1) * r.P) / 2; return Array.from({ length: n }, (_, i) => e + i * r.P); };
// carriages: rail, W width, L length, H height over the rail's bottom, H1 gap under it, B × C mounting holes, screw
const BLOCK = table(['rail', 'W', 'L', 'H', 'H1', 'B', 'C', 'screw'], {
  MGN7C: ['MGN7', 17, 22.5, 8, 1.5, 12, 8, 2], MGN7H: ['MGN7', 17, 30.8, 8, 1.5, 12, 13, 2], MGN9C: ['MGN9', 20, 28.9, 10, 2, 15, 10, 3], MGN9H: ['MGN9', 20, 39.9, 10, 2, 15, 16, 3],
  MGN12C: ['MGN12', 27, 34.7, 13, 3, 20, 15, 3], MGN12H: ['MGN12', 27, 45.4, 13, 3, 20, 20, 3], MGN15C: ['MGN15', 32, 42.1, 16, 4, 25, 20, 3], MGN15H: ['MGN15', 32, 58.8, 16, 4, 25, 25, 3],
  HGH15CA: ['HGR15', 34, 61.4, 28, 4.3, 26, 26, 4], HGH20CA: ['HGR20', 44, 77.5, 30, 4.6, 32, 36, 5], HGH25CA: ['HGR25', 48, 84, 40, 5.5, 35, 35, 6],
});
function railRead(t) {
  const m = /(?:^|\s)(mgnr|mgn|mgw|hgr|hgh|hgw|hg)\s*(\d{1,2})(?!\d)\s*(ca|cc|ha|hc|c|h|r)?(?=\s|$)/.exec(t); if (!m) return null;
  const big = /^h/.test(m[1]), n = m[2], suf = m[3] || '';
  const block = /block|carriage|slider|car(?=\s|$)/.test(t) || (m[1] !== 'mgnr' && m[1] !== 'hgr' && /^(c|h|ca|cc|ha|hc)$/.test(suf)) || /^hg[hw]$/.test(m[1]);
  return { block, rail: (big ? 'HGR' : 'MGN') + n, blk: big ? `HGH${n}${/^h/.test(suf) ? 'HA' : 'CA'}` : `MGN${n}${/^h/.test(suf) ? 'H' : 'C'}`, rest: t.replace(m[0], ' ') };
}
add({
  id: 'linear-rail', label: 'Linear guide rail', category: 'Linear motion', standards: ['Trade size'],
  aliases: ['linear rail', 'linear guide', 'guide rail', 'profile rail', 'mgn rail', 'hgr rail', 'rail'],
  sizes: () => Object.keys(RAIL), lengths: () => RAIL_LENGTHS, defaults: { std: 'Trade size', size: 'MGN12', length: 300, material: 'steel', grade: '' },
  parse(t) { const r = railRead(t); return r && !r.block && RAIL[r.rail] ? { spec: { size: r.rail }, score: 18, length: bareNum(r.rest) || undefined } : null; },
  build(o, G) {
    const r = RAIL[o.size], L = o.length, zs = railHoles(r, L);
    G.extrude(SH.rect(r.W, r.H, 0, r.H / 2), 0, L);
    G.cut(zs.map(z => SH.circle(r.dh / 2, 0, z)), -r.H - 1, 1, { plane: 'XZ' });
    G.cut(zs.map(z => SH.circle(r.D / 2, 0, z)), -r.H - 1, -(r.H - r.hc), { plane: 'XZ' });
    return { base: plane([0, 0, L / 2], [0, -1, 0]), top: plane([0, r.H, L / 2], [0, 1, 0]), axis: axis([0, 0, L / 2], 0), end1: plane([0, 0, 0], [0, 0, -1]), end2: plane([0, 0, L], [0, 0, 1]) };
  },
  name: o => `Linear rail ${o.size} × ${f3(o.length)}`, designation: o => `${o.size}R × ${f3(o.length)}`,
});
add({
  id: 'linear-block', label: 'Linear guide block (carriage)', category: 'Linear motion', standards: ['Trade size'],
  aliases: ['linear block', 'carriage', 'linear carriage', 'rail block', 'guide block', 'slider block'],
  sizes: () => Object.keys(BLOCK), defaults: { std: 'Trade size', size: 'MGN12C', material: 'steel', grade: '' },
  parse(t) { const r = railRead(t); return r && r.block && BLOCK[r.blk] ? { spec: { size: r.blk }, score: 18 } : null; },
  // centred on z = 0 along the rail; y = 0 is the rail's bottom, so the block sits on a rail made by linear-rail
  build(o, G) {
    const b = BLOCK[o.size], r = RAIL[b.rail], g = Math.max(0.2, 0.02 * b.W), cw = r.W / 2 + g, ct = r.H + g;
    G.extrude({ poly: [[-b.W / 2, b.H1], [-cw, b.H1], [-cw, ct], [cw, ct], [cw, b.H1], [b.W / 2, b.H1], [b.W / 2, b.H], [-b.W / 2, b.H]] }, -b.L / 2, b.L / 2);
    const tap = b.screw >= 3 ? S.threadSpec('M' + b.screw).tapDrill : 0.8 * b.screw, depth = Math.min(b.H - ct - 0.5, 2 * b.screw);
    const holes = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => SH.circle(tap / 2, i * b.B / 2, j * b.C / 2));
    G.cut(holes, -b.H - 1, -(b.H - depth), { plane: 'XZ' });
    return { mount: plane([0, b.H, 0], [0, 1, 0]), base: plane([0, 0, 0], [0, -1, 0]), axis: axis([0, 0, 0], 0), end1: plane([0, 0, -b.L / 2], [0, 0, -1]), end2: plane([0, 0, b.L / 2], [0, 0, 1]) };
  },
  name: o => { const b = BLOCK[o.size]; return `Linear block ${o.size} for ${b.rail} (${x(b.W, b.L, b.H)}, M${b.screw} holes ${b.B}×${b.C})`; },
  designation: o => `${o.size} block`,
});

/* ======================= SPRINGS ======================= */
// helical springs of round wire. Size 'd x OD x L-n': wire d, outside diameter OD, length L (free length; inside the
// hooks for extension springs; leg length for torsion springs) and n active coils. Rates follow EN 13906-1/-2/-3:
// compression and extension k = G d⁴ / (8 Dm³ n); torsion k = E d⁴ / (64 Dm n) per radian. G 81 500 and E 206 000 N/mm²
// (patented spring steel wire, EN 10270-1), G 70 000 and E 185 000 (stainless, EN 10270-3).
// Any size that makes a valid spring is accepted; the lists below are only the usual stock sizes offered first.
const SPRING_MOD = { steel: { G: 81500, E: 206000 }, a2: { G: 70000, E: 185000 } };
const springOf = size => { const m = /^([\d.]+)x([\d.]+)x([\d.]+)-([\d.]+)$/.exec(size || ''); return m ? { d: +m[1], OD: +m[2], L: +m[3], n: +m[4], Dm: +m[2] - +m[1] } : null; };
const springName = (d, OD, L, n) => `${f3(d)}x${f3(OD)}x${f3(L)}-${f3(n)}`;
const SPRING_KINDS = {
  compression: { list: ['0.5x5x20-8', '0.8x8x25-8', '1x10x30-8', '1x12x40-10', '1.5x15x50-8', '2x16x50-8', '2x20x60-8', '3x30x100-8'],
    // closed ends: n + 2 coils in all; the wire centre runs from d/2 to L − d/2 at an even pitch
    ok: s => s.Dm >= 2 * s.d && s.n >= 1 && s.L > (s.n + 3) * s.d && s.L <= 2000 },
  extension: { list: ['0.5x5x25-20', '0.8x8x40-25', '1x10x50-25', '1.5x15x80-30', '2x20x110-30'],
    ok: s => s.Dm >= 2 * s.d && s.n >= 2 && Math.abs(s.n * 2 - Math.round(s.n * 2)) < 1e-9 && extHook(s) >= 0 && s.L <= 2000 },
  torsion: { list: ['0.5x5x15-5', '0.8x8x20-5', '1x10x25-5.25', '1.5x15x30-5.5', '2x20x40-6'],
    ok: s => s.Dm >= 2 * s.d && s.n >= 1 && Math.abs(s.n * 4 - Math.round(s.n * 4)) < 1e-9 && s.L >= s.d && s.L <= 500 },
};
// extension: n close-wound coils and a machine loop at each end (a straight rise h, then a half circle of Dm/2).
// The hooks (and the torsion legs) are bodies of their own that touch or overlap the coil's ends: fusing them into the
// long helical sweep costs the browser seconds, and the overlap is under a wire diameter of length
const extHook = s => (s.L - s.n * s.d + s.d - s.Dm) / 2;
const rateOf = (kind, s, mat) => { const M = SPRING_MOD[mat] || SPRING_MOD.steel; return kind === 'torsion' ? M.E * s.d ** 4 / (64 * s.Dm * s.n) * D2R : M.G * s.d ** 4 / (8 * s.Dm ** 3 * s.n); };
function springParse(kind) {
  return t => {
    if (!/spring/.test(t)) return null;
    const isExt = /extension|tension|pull/.test(t), isTor = /torsion/.test(t);
    if ((kind === 'extension') !== isExt || (kind === 'torsion') !== isTor) return null;
    let d, OD, L, n;
    const m = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?/.exec(t);
    if (m) { [d, OD, L] = [+m[1], +m[2], +m[3]]; if (m[4]) n = +m[4]; }
    else {
      const g = re => { const r = re.exec(t); return r ? +r[1] : null; };
      d = g(/(?:wire|(?:^|\s)d)\s*(\d+(?:\.\d+)?)/); OD = g(/(?:od|outside|outer)\s*(\d+(?:\.\d+)?)/); L = g(/(?:(?:^|\s)l0?|length|free|leg|legs)\s*(\d+(?:\.\d+)?)/);
      if (d == null || OD == null || L == null) return null;
    }
    const nm = /(\d+(?:\.\d+)?)\s*(?:coils?|turns?)|(?:coils?|turns?|(?:^|\s)n)\s*(\d+(?:\.\d+)?)/.exec(t); if (nm) n = +(nm[1] || nm[2]);
    if (n == null) n = kind === 'compression' ? Math.max(2, Math.round((L - 3 * d) / (d + 0.35 * (OD - d)))) : kind === 'extension' ? Math.max(2, Math.floor((L - (OD - d)) / d)) : 5;
    const size = springName(d, OD, L, n);
    return SPRING_KINDS[kind].ok(springOf(size)) ? { spec: { size }, score: 22 } : null;
  };
}
const springSizes = kind => o => { const K = SPRING_KINDS[kind], s = springOf(o.size); return s && K.ok(s) && !K.list.includes(o.size) ? K.list.concat(o.size) : K.list; };
const springLabel = (kind, o) => { const s = springOf(o.size), k = rateOf(kind, s, o.material); return { s, k: kind === 'torsion' ? `${f3(rnd(k, 3))} N·mm/°` : `${f3(rnd(k, 3))} N/mm` }; };
// a profile circle of wire d at (r, z0) in the XZ plane, swept along a helix of radius r and pitch p from z0
function coil(G, r, d, p, turns, z0) {
  const h = G.add('helix', { plane: 'XY', origin: [0, 0, z0], r, pitch: p, turns, ccw: true });
  const s = G.sketch('XZ', 0, SH.circle(d / 2, r, z0));
  return G.add('sweep', { sketch: s.f.id, path: h.id });
}
add({
  id: 'spring-compression', label: 'Compression spring', category: 'Springs', standards: ['EN 13906-1'],
  aliases: ['compression spring', 'spring', 'coil spring', 'helical spring', 'push spring'],
  sizes: springSizes('compression'), defaults: { std: 'EN 13906-1', size: '1x10x30-8', material: 'steel', grade: '' }, materials: ['steel', 'a2'],
  parse: springParse('compression'),
  build(o, G) {
    const s = springOf(o.size), nt = s.n + 2, p = (s.L - s.d) / nt;
    coil(G, s.Dm / 2, s.d, p, nt, s.d / 2);
    G.note(`Rate ${springLabel('compression', o).k} (EN 13906-1); ${f3(nt)} coils in all with closed ends, drawn at an even pitch; solid length ${f3(rnd((nt + 1) * s.d, 2))} mm`);
    return { axis: axis([0, 0, s.L / 2], s.Dm / 2 - s.d / 2), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, s.L], [0, 0, 1]) };
  },
  name: o => { const { s, k } = springLabel('compression', o); return `Compression spring ${x(s.d, s.OD, s.L)}, ${f3(s.n)} coils, k ${k}`; },
  designation: o => { const s = springOf(o.size); return `Compression spring d${f3(s.d)} OD${f3(s.OD)} L0 ${f3(s.L)} n${f3(s.n)}`; },
});
add({
  id: 'spring-extension', label: 'Extension spring', category: 'Springs', standards: ['EN 13906-2'],
  aliases: ['extension spring', 'tension spring', 'pull spring'],
  sizes: springSizes('extension'), defaults: { std: 'EN 13906-2', size: '1x10x50-25', material: 'steel', grade: '' }, materials: ['steel', 'a2'],
  parse: springParse('extension'),
  build(o, G) {
    const s = springOf(o.size), r = s.Dm / 2, h = extHook(s), zb = s.d / 2, zt = s.d / 2 + s.n * s.d, xe = r * Math.cos(TAU * s.n);
    coil(G, r, s.d, s.d, s.n, zb);
    // the loop: a straight rise h (a pad) and a half circle about the Y axis (a 180° revolution of the wire's section)
    const hook = (z, sg, x0) => {
      const zc = z + sg * h;
      if (h > 1e-6) G.add('pad', { sketch: G.sketch('XY', Math.min(z, zc), SH.circle(s.d / 2, x0, 0)).f.id, length: h, newBody: true });
      G.add('revolution', { sketch: G.sketch('XY', zc, SH.circle(s.d / 2, x0, 0)).f.id, axis: 'V', angle: 180, reversed: (sg > 0) === (x0 > 0), newBody: true });
    };
    hook(zt, 1, xe); hook(zb, -1, r);
    G.note(`Rate ${springLabel('extension', o).k} after the initial tension (EN 13906-2); length inside the hooks ${f3(s.L)} mm`);
    const top = zt + h + r - s.d / 2, bot = zb - h - r + s.d / 2;
    return { axis: axis([0, 0, (zb + zt) / 2], r - s.d / 2), hook1: axis([0, 0, bot], 0, [0, 1, 0]), hook2: axis([0, 0, top], 0, [0, 1, 0]) };
  },
  name: o => { const { s, k } = springLabel('extension', o); return `Extension spring ${x(s.d, s.OD, s.L)}, ${f3(s.n)} coils, k ${k}`; },
  designation: o => { const s = springOf(o.size); return `Extension spring d${f3(s.d)} OD${f3(s.OD)} L0 ${f3(s.L)} n${f3(s.n)}`; },
});
add({
  id: 'spring-torsion', label: 'Torsion spring', category: 'Springs', standards: ['EN 13906-3'],
  aliases: ['torsion spring', 'torsional spring', 'clock spring leg'],
  sizes: springSizes('torsion'), defaults: { std: 'EN 13906-3', size: '1x10x25-5.25', material: 'steel', grade: '' }, materials: ['steel', 'a2'],
  parse: springParse('torsion'),
  // close wound; two straight tangential legs of length L at the ends (n in quarter turns sets the angle between them)
  build(o, G) {
    const s = springOf(o.size), r = s.Dm / 2, zb = s.d / 2, zt = zb + s.n * s.d, a = TAU * s.n, d = s.d;
    coil(G, r, d, d, s.n, zb);
    // a leg: a pad of the wire's section along the tangent T from one wire diameter back inside the coil
    const leg = (P, T, z) => {
      const S0 = [P[0] - d * T[0], P[1] - d * T[1]], E = [P[0] + s.L * T[0], P[1] + s.L * T[1]], alongY = Math.abs(T[1]) > 0.5;
      const w0 = alongY ? -S0[1] : S0[0], w1 = alongY ? -E[1] : E[0], lo = Math.min(w0, w1);
      const prof = alongY ? G.sketch('XZ', lo, SH.circle(d / 2, S0[0], z)) : G.sketch('YZ', lo, SH.circle(d / 2, S0[1], z));
      return G.add('pad', { sketch: prof.f.id, length: Math.abs(w1 - w0), newBody: true });
    };
    const ca = Math.round(Math.cos(a)), sa = Math.round(Math.sin(a));
    leg([r * ca, r * sa], [-sa, ca], zt); leg([r, 0], [0, -1], zb);
    G.note(`Rate ${springLabel('torsion', o).k} (EN 13906-3); legs ${f3(s.L)} mm, ${f3(rnd((s.n % 1) * 360, 1))}° apart`);
    return { axis: axis([0, 0, (zb + zt) / 2], r - d / 2), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, zt + d / 2], [0, 0, 1]) };
  },
  name: o => { const { s, k } = springLabel('torsion', o); return `Torsion spring ${x(s.d, s.OD)}, legs ${f3(s.L)}, ${f3(s.n)} coils, k ${k}`; },
  designation: o => { const s = springOf(o.size); return `Torsion spring d${f3(s.d)} OD${f3(s.OD)} legs ${f3(s.L)} n${f3(s.n)}`; },
});

return { families, DG, AC, TAPER, THRUST, HK, MF, LM, UC, UCP, UCF, UCFL, COLLAR, CLAMP, COUPLINGS, WOODRUFF, ECLIP, AS568, ISO_ID, ISO_CS, OIL_SEALS,
  TPROF, VSEC, CHAIN, TR, TR_NUT, SFU, SFU_NUT, SUPPORT, RAIL, BLOCK, tpOf, vOf, spOf, springOf, rateOf, railHoles };
});
