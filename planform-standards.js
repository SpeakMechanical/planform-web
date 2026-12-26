// Planform standards: sizes of threads, fasteners, bearings, pins, circlips and keys, in mm.
// Used by the hardware library (planform-hardware.js) and the Hole Wizard (planform-body.js). Values are nominal sizes
// from the standards named on each table; where a standard gives a range, the nominal or maximum is used.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlanformStandards = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const SIZES = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16', 'M20', 'M24', 'M30', 'M36'];
const row = (keys, vals) => Object.fromEntries(SIZES.map((s, i) => [s, Object.fromEntries(keys.map((k, j) => [k, vals[j][i]]))]));

// ISO 261/262 coarse pitch; tap drill = d − P (ISO 2306); ISO 273 clearance holes: fine, medium, coarse
const METRIC = row(['d', 'p', 'tap', 'fine', 'medium', 'coarse'], [
  [3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 30, 36],
  [0.5, 0.7, 0.8, 1, 1.25, 1.5, 1.75, 2, 2, 2.5, 3, 3.5, 4],
  [2.5, 3.3, 4.2, 5, 6.8, 8.5, 10.2, 12, 14, 17.5, 21, 26.5, 32],
  [3.2, 4.3, 5.3, 6.4, 8.4, 10.5, 13, 15, 17, 21, 25, 31, 37],
  [3.4, 4.5, 5.5, 6.6, 9, 11, 13.5, 15.5, 17.5, 22, 26, 33, 39],
  [3.6, 4.8, 5.8, 7, 10, 12, 14.5, 16.5, 18.5, 24, 28, 35, 42],
]);
// hex head bolts and screws, ISO 4014 (part thread) / ISO 4017 (full thread); IS 1364 parts 1 and 2 use the same sizes.
// s across flats, k head height, e across corners (min)
const HEX_BOLT = row(['s', 'k', 'e'], [
  [5.5, 7, 8, 10, 13, 16, 18, 21, 24, 30, 36, 46, 55],
  [2, 2.8, 3.5, 4, 5.3, 6.4, 7.5, 8.8, 10, 12.5, 15, 18.7, 22.5],
  [6.01, 7.66, 8.79, 11.05, 14.38, 17.77, 20.03, 23.36, 26.75, 33.53, 39.98, 50.85, 60.79],
]);
// hex nuts, ISO 4032 (IS 1364 part 3): m height, s across flats
const HEX_NUT = row(['m', 's'], [
  [2.4, 3.2, 4.7, 5.2, 6.8, 8.4, 10.8, 12.8, 14.8, 18, 21.5, 25.6, 31],
  [5.5, 7, 8, 10, 13, 16, 18, 21, 24, 30, 36, 46, 55],
]);
// hex socket head cap screws, ISO 4762 (IS 2269): dk head diameter, k head height, s key size;
// cbore, cdepth: counterbore for the head (DIN 974-1, row for ISO 4762 with a washer-free seat)
const SHCS = row(['dk', 'k', 's', 'cbore', 'cdepth'], [
  [5.5, 7, 8.5, 10, 13, 16, 18, 21, 24, 30, 36, 45, 54],
  [3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 30, 36],
  [2.5, 3, 4, 5, 6, 8, 10, 12, 14, 17, 19, 22, 27],
  [6.5, 8, 10, 11, 15, 18, 20, 24, 26, 33, 40, 48, 57],
  [3.4, 4.4, 5.4, 6.4, 8.6, 10.6, 12.6, 14.6, 16.6, 20.6, 24.8, 30.8, 37],
]);
// plain washers, ISO 7089 (IS 2016): d1 inside, d2 outside, h thickness
const WASHER = row(['d1', 'd2', 'h'], [
  [3.2, 4.3, 5.3, 6.4, 8.4, 10.5, 13, 15, 17, 21, 25, 31, 37],
  [7, 9, 10, 12, 16, 20, 24, 28, 30, 37, 44, 56, 66],
  [0.5, 0.8, 1, 1.6, 1.6, 2, 2.5, 2.5, 3, 3, 4, 4, 5],
]);
// preferred lengths for bolts and screws (ISO 888)
const BOLT_LENGTHS = [6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200];
// thread length b of a part-threaded bolt (ISO 4014)
const threadLength = (d, L) => L <= 125 ? 2 * d + 6 : L <= 200 ? 2 * d + 12 : 2 * d + 25;

// deep-groove ball bearings, ISO 15 (IS 6455): bore d, outside D, width B
const BEARINGS = {};
[['60', [[10, 26, 8], [12, 28, 8], [15, 32, 9], [17, 35, 10], [20, 42, 12], [25, 47, 12], [30, 55, 13], [35, 62, 14], [40, 68, 15], [45, 75, 16], [50, 80, 16]]],
 ['62', [[10, 30, 9], [12, 32, 10], [15, 35, 11], [17, 40, 12], [20, 47, 14], [25, 52, 15], [30, 62, 16], [35, 72, 17], [40, 80, 18], [45, 85, 19], [50, 90, 20]]],
 ['63', [[10, 35, 11], [12, 37, 12], [15, 42, 13], [17, 47, 14], [20, 52, 15], [25, 62, 17], [30, 72, 19], [35, 80, 21], [40, 90, 23], [45, 100, 25], [50, 110, 27]]],
].forEach(([series, list]) => list.forEach(([d, D, B], i) => { BEARINGS[series + String(i).padStart(2, '0')] = { d, D, B }; }));

// parallel dowel pins, ISO 2338 / ISO 8734 (IS 2393): nominal diameters
const DOWELS = [2, 3, 4, 5, 6, 8, 10, 12, 16, 20];
// split pins, ISO 1234 (IS 549): nominal size → d shank (max), c eye diameter, a prong offset, for hole diameter = nominal
const SPLIT_PINS = { '1.6': { d: 1.4, c: 2.8, a: 2.5 }, '2': { d: 1.8, c: 3.6, a: 2.5 }, '2.5': { d: 2.3, c: 4.6, a: 2.5 }, '3.2': { d: 2.9, c: 5.8, a: 3.2 },
  '4': { d: 3.7, c: 7.4, a: 4 }, '5': { d: 4.6, c: 9.2, a: 4 }, '6.3': { d: 5.9, c: 11.8, a: 4 }, '8': { d: 7.5, c: 15, a: 4 } };
// retaining rings. DIN 471 external (shaft d1 → groove d2, thickness s, ring width b);
// DIN 472 internal (bore d1 → groove d2, thickness s, ring width b)
const CIRCLIP_EXT = { 10: { d2: 9.6, s: 1, b: 1.8 }, 12: { d2: 11.5, s: 1, b: 1.8 }, 15: { d2: 14.3, s: 1, b: 2.2 }, 17: { d2: 16.2, s: 1, b: 2.3 }, 20: { d2: 19, s: 1.2, b: 2.6 },
  25: { d2: 23.9, s: 1.2, b: 3 }, 30: { d2: 28.6, s: 1.5, b: 3.5 }, 35: { d2: 33, s: 1.5, b: 3.9 }, 40: { d2: 37.5, s: 1.75, b: 4.4 }, 45: { d2: 42.5, s: 1.75, b: 4.7 }, 50: { d2: 47, s: 2, b: 5.1 } };
const CIRCLIP_INT = { 26: { d2: 27.2, s: 1.2, b: 3.3 }, 28: { d2: 29.4, s: 1.2, b: 3.5 }, 32: { d2: 33.7, s: 1.2, b: 3.8 }, 35: { d2: 37, s: 1.5, b: 4.1 }, 40: { d2: 42.5, s: 1.75, b: 4.5 },
  42: { d2: 44.5, s: 1.75, b: 4.7 }, 47: { d2: 49.5, s: 1.75, b: 5.1 }, 52: { d2: 55, s: 2, b: 5.4 }, 62: { d2: 65, s: 2, b: 6.4 }, 72: { d2: 75.5, s: 2.5, b: 7.4 } };
// parallel keys, DIN 6885-1 / IS 2048: shaft diameter over → up to, key b × h, shaft keyway depth t1, hub keyway depth t2
const KEYS = [[6, 8, 2, 2, 1.2, 1], [8, 10, 3, 3, 1.8, 1.4], [10, 12, 4, 4, 2.5, 1.8], [12, 17, 5, 5, 3, 2.3], [17, 22, 6, 6, 3.5, 2.8], [22, 30, 8, 7, 4, 3.3],
  [30, 38, 10, 8, 5, 3.3], [38, 44, 12, 8, 5, 3.3], [44, 50, 14, 9, 5.5, 3.8], [50, 58, 16, 10, 6, 4.3], [58, 65, 18, 11, 7, 4.4]]
  .map(([over, upTo, b, h, t1, t2]) => ({ over, upTo, b, h, t1, t2 }));
const keyFor = shaft => KEYS.find(k => shaft > k.over && shaft <= k.upTo) || null;

// the metric size whose clearance hole (any class) or tap drill matches a hole of diameter D, within tol
function sizeForHole(D, tol = 0.25) {
  let best = null, bd = Infinity;
  for (const s of SIZES) {
    const m = METRIC[s];
    for (const [kind, v] of [['fine', m.fine], ['medium', m.medium], ['coarse', m.coarse], ['tap', m.tap], ['nominal', m.d]]) {
      const e = Math.abs(v - D); if (e < bd) { bd = e; best = { size: s, fit: kind }; }
    }
  }
  return bd <= tol ? best : null;
}
// the shortest preferred length that is at least L
const lengthAtLeast = L => BOLT_LENGTHS.find(x => x >= L - 1e-9) || Math.ceil(L / 10) * 10;

/* ---------- Hole Wizard and threads (Part Design) ---------- */
// ISO 262 fine pitches for the sizes above; IS 4218 adopts the same thread system
const FINE_PITCH = { M3: [0.35], M4: [0.5], M5: [0.5], M6: [0.75], M8: [1], M10: [1.25, 1], M12: [1.5, 1.25], M14: [1.5], M16: [1.5], M20: [2, 1.5], M24: [2], M30: [2], M36: [3] };
// countersinks for ISO 10642 countersunk screws, 90° (ISO 15065)
const CSINK = { M3: 6.94, M4: 9.18, M5: 11.47, M6: 13.71, M8: 18.24, M10: 22.73, M12: 27.21, M14: 31.19, M16: 34.19, M20: 40.71 };
// pipe threads: G parallel (ISO 228-1), Rc taper 1:16 (ISO 7-1, IS 554): tpi, major diameter, tap drill G, tap drill Rc
const PIPE = {
  '1/8': [28, 9.728, 8.8, 8.4], '1/4': [19, 13.157, 11.8, 11.2], '3/8': [19, 16.662, 15.25, 14.75], '1/2': [14, 20.955, 19, 18.25],
  '3/4': [14, 26.441, 24.5, 23.75], '1': [11, 33.249, 30.75, 30], '1-1/4': [11, 41.91, 39.5, 38.5], '1-1/2': [11, 47.803, 45.25, 44.5], '2': [11, 59.614, 57, 56],
};
const rnd = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n;
// a metric thread by name ('M10', 'M10x1.25'): pitch, basic diameters (ISO 68-1 / ISO 724) and the tap drill (d − P)
function threadSpec(size, standard) {
  const m = /^M\s*(\d+(?:\.\d+)?)(?:\s*[x×]\s*(\d+(?:\.\d+)?))?$/i.exec(String(size).trim());
  if (!m) { const t = inchThread(size, standard); if (t) return t; }
  const key = m && 'M' + +m[1], row = key && METRIC_ALL[key]; if (!row) throw new Error(`${size} is not one of ${METRIC_SIZES.join(', ')}`);
  const p = m[2] ? +m[2] : row.p, fine = p !== row.p;
  if (fine && !(FINE_PITCH[key] || []).includes(p)) throw new Error(`${key}×${p} is not an ISO 262 pitch`);
  return { name: fine ? `${key}×${p}` : key, d: row.d, pitch: p, fine, H: rnd(Math.sqrt(3) / 2 * p, 5), d2: rnd(row.d - 0.649519 * p), D1: rnd(row.d - 1.082532 * p),
    d3: rnd(row.d - 1.226869 * p), tapDrill: fine ? rnd(row.d - p, 2) : row.tap, standard: standard === 'IS' ? 'IS 4218 / IS 1367' : 'ISO 262' };
}
const FIT = { fine: 'fine', close: 'fine', medium: 'medium', normal: 'medium', coarse: 'coarse', loose: 'coarse' };
function clearance(size, fit = 'medium') { const t = threadSpec(size), f = FIT[fit]; if (!f) throw new Error('fit must be fine, medium or coarse'); return t.system ? inchClearance(size, fit) : METRIC_ALL['M' + t.d][f]; }
function counterbore(size, fit = 'medium') {
  const t = threadSpec(size), h = SHCS['M' + t.d];
  return { size: t.name, hole: clearance(size, fit), cbore: h.cbore, depth: h.cdepth, head: { dk: h.dk, k: h.k }, standard: 'ISO 273 / DIN 974-1 / ISO 4762' };
}
function countersink(size, fit = 'medium') {
  const t = threadSpec(size), c = CSINK['M' + t.d]; if (!c) throw new Error(`no ISO 15065 countersink for ${t.name}`);
  return { size: t.name, hole: clearance(size, fit), csink: c, angle: 90, standard: 'ISO 273 / ISO 15065' };
}
function tapped(size, o = {}) {
  const t = threadSpec(size, o.standard), threadDepth = o.threadDepth || 2 * t.d, drillDepth = o.drillDepth || rnd(threadDepth + 3 * t.pitch, 2);
  return { size: t.name, drill: t.tapDrill, minor: t.D1, major: t.d, pitch: t.pitch, threadDepth, drillDepth, note: `${t.name} - 6H ▽${threadDepth}`, standard: t.standard + ' / ISO 2306' };
}
function pipeThread(size, kind = 'G') {
  if (/^NPT/i.test(kind) || /NPT/i.test(String(size))) {
    const n = String(size).replace(/\s*NPTF?\s*/i, '').trim(), r = NPT[n]; if (!r) throw new Error(`no NPT size ${size}`);
    return { size: n + ' NPT', tpi: r[0], pitch: rnd(25.4 / r[0]), major: rnd(r[1] * 25.4), drill: r[2], taper: 1 / 16, standard: 'ASME B1.20.1' };
  }
  const s = String(size).replace(/^(G|Rc|R)\s*/i, ''), row = PIPE[s]; if (!row) throw new Error(`no pipe thread ${size}`);
  const taper = /^R/i.test(kind);
  return { size: (taper ? 'Rc ' : 'G ') + s, tpi: row[0], pitch: rnd(25.4 / row[0]), major: row[1], drill: taper ? row[3] : row[2], taper: taper ? 1 / 16 : 0, standard: taper ? 'ISO 7-1 / IS 554' : 'ISO 228-1' };
}

/* ---------- more thread systems ---------- */
// every ISO 261 coarse size M1.6 to M64: d, coarse pitch, tap drill (ISO 2306) and ISO 273 clearance holes fine / medium / coarse
const METRIC_ALL = Object.assign({
  'M1.6': { d: 1.6, p: 0.35, tap: 1.25, fine: 1.7, medium: 1.8, coarse: 2 }, M2: { d: 2, p: 0.4, tap: 1.6, fine: 2.2, medium: 2.4, coarse: 2.6 },
  'M2.5': { d: 2.5, p: 0.45, tap: 2.05, fine: 2.7, medium: 2.9, coarse: 3.1 }, 'M3.5': { d: 3.5, p: 0.6, tap: 2.9, fine: 3.7, medium: 3.9, coarse: 4.2 },
  M18: { d: 18, p: 2.5, tap: 15.5, fine: 19, medium: 20, coarse: 21 }, M22: { d: 22, p: 2.5, tap: 19.5, fine: 23, medium: 24, coarse: 26 },
  M27: { d: 27, p: 3, tap: 24, fine: 28, medium: 30, coarse: 32 }, M33: { d: 33, p: 3.5, tap: 29.5, fine: 34, medium: 36, coarse: 38 },
  M39: { d: 39, p: 4, tap: 35, fine: 40, medium: 42, coarse: 45 }, M42: { d: 42, p: 4.5, tap: 37.5, fine: 43, medium: 45, coarse: 48 },
  M48: { d: 48, p: 5, tap: 43, fine: 50, medium: 52, coarse: 56 }, M56: { d: 56, p: 5.5, tap: 50.5, fine: 58, medium: 62, coarse: 66 },
  M64: { d: 64, p: 6, tap: 58, fine: 66, medium: 70, coarse: 74 },
}, METRIC);
Object.assign(FINE_PITCH, { M2: [0.25], 'M2.5': [0.35], M18: [1.5], M22: [1.5], M27: [2], M33: [2], M39: [3], M42: [3], M48: [3], M56: [4], M64: [4] });
const METRIC_SIZES = Object.keys(METRIC_ALL).sort((a, b) => METRIC_ALL[a].d - METRIC_ALL[b].d);
// inch threads: nominal size → major diameter (inch) and threads per inch.
// Unified (ASME B1.1, 60°): UNC coarse, UNF fine. Whitworth (BS 84, 55°): BSW coarse, BSF fine.
const INCH = { '#2': 0.086, '#4': 0.112, '#6': 0.138, '#8': 0.164, '#10': 0.19, '#12': 0.216 };
const UNC = { '#2': 56, '#4': 40, '#6': 32, '#8': 32, '#10': 24, '#12': 24, '1/4': 20, '5/16': 18, '3/8': 16, '7/16': 14, '1/2': 13, '9/16': 12, '5/8': 11, '3/4': 10, '7/8': 9, '1': 8, '1-1/8': 7, '1-1/4': 7, '1-3/8': 6, '1-1/2': 6 };
const UNF = { '#2': 64, '#4': 48, '#6': 40, '#8': 36, '#10': 32, '#12': 28, '1/4': 28, '5/16': 24, '3/8': 24, '7/16': 20, '1/2': 20, '9/16': 18, '5/8': 18, '3/4': 16, '7/8': 14, '1': 12, '1-1/8': 12, '1-1/4': 12, '1-3/8': 12, '1-1/2': 12 };
const BSW = { '1/8': 40, '3/16': 24, '1/4': 20, '5/16': 18, '3/8': 16, '7/16': 14, '1/2': 12, '9/16': 12, '5/8': 11, '3/4': 10, '7/8': 9, '1': 8, '1-1/8': 7, '1-1/4': 7, '1-1/2': 6 };
const BSF = { '3/16': 32, '7/32': 28, '1/4': 26, '9/32': 26, '5/16': 22, '3/8': 20, '7/16': 18, '1/2': 16, '9/16': 16, '5/8': 14, '11/16': 14, '3/4': 12, '7/8': 11, '1': 10, '1-1/8': 9, '1-1/4': 9, '1-1/2': 8 };
const INCH_SYSTEMS = { UNC, UNF, BSW, BSF };
const inchOf = n => { if (INCH[n] != null) return INCH[n]; const m = /^(\d+)-(\d+)\/(\d+)$/.exec(n); if (m) return +m[1] + m[2] / m[3]; const f = /^(\d+)\/(\d+)$/.exec(n); if (f) return f[1] / f[2]; return +n; };
// NPT (ASME B1.20.1, 60°, taper 1:16): tpi, outside diameter of the pipe (inch), tap drill (mm)
const NPT = { '1/8': [27, 0.405, 8.73], '1/4': [18, 0.54, 11.11], '3/8': [18, 0.675, 14.68], '1/2': [14, 0.84, 18.26], '3/4': [14, 1.05, 23.42],
  '1': [11.5, 1.315, 29.37], '1-1/4': [11.5, 1.66, 38.1], '1-1/2': [11.5, 1.9, 44.05], '2': [11.5, 2.375, 56.36] };
// '1/4-20 UNC', '1/4 UNC', '#10-32', '3/8 BSW', '1/2-12 BSW': the system comes from the name, or from `standard`
function inchThread(size, standard) {
  const m = /^\s*(#\d+|\d+-\d+\/\d+|\d+\/\d+|\d+)\s*(?:"|in)?\s*(?:-\s*(\d+(?:\.\d+)?))?\s*(UNC|UNF|BSW|BSF)?\s*$/i.exec(String(size));
  if (!m) return null;
  const nom = m[1], tpiGiven = m[2] ? +m[2] : null;
  let sys = (m[3] || (/^(UNC|UNF|BSW|BSF)$/i.test(standard || '') ? standard : '')).toUpperCase();
  if (!sys && tpiGiven) sys = ['UNC', 'UNF', 'BSW', 'BSF'].find(k => INCH_SYSTEMS[k][nom] === tpiGiven) || '';
  if (!sys) sys = 'UNC';
  const tpi = INCH_SYSTEMS[sys][nom];
  if (!tpi) throw new Error(`${nom}" is not a ${sys} size (there are ${Object.keys(INCH_SYSTEMS[sys]).sort((a, b) => inchOf(a) - inchOf(b)).join(', ')})`);
  if (tpiGiven && tpiGiven !== tpi) throw new Error(`${nom}" ${sys} has ${tpi} threads per inch, not ${tpiGiven}`);
  const d = rnd(inchOf(nom) * 25.4), P = rnd(25.4 / tpi, 5), whit = sys[0] === 'B';
  const minorExt = whit ? d - 1.280654 * P : d - 1.226869 * P, minorInt = whit ? d - 1.280654 * P : d - 1.082532 * P;
  return { name: `${nom}-${tpi} ${sys}`, nominal: nom, system: sys, tpi, d, pitch: P, fine: sys === 'UNF' || sys === 'BSF', angle: whit ? 55 : 60,
    H: rnd((whit ? 0.960491 : Math.sqrt(3) / 2) * P, 5), d2: rnd(d - (whit ? 0.640327 : 0.649519) * P), D1: rnd(minorInt), d3: rnd(minorExt),
    tapDrill: rnd(Math.round((d - P) * 20) / 20, 2), standard: whit ? 'BS 84' : 'ASME B1.1' };
}
// a clearance hole for an inch screw, after ASME B18.2.8: close ≈ 1.03 d, normal ≈ d + d/16 (at least 0.016"), loose ≈ 1.125 d
function inchClearance(size, fit = 'medium') {
  const t = inchThread(size), d = t.d / 25.4, f = FIT[fit]; if (!f) throw new Error('fit must be fine, medium or coarse');
  const v = f === 'fine' ? 1.03 * d : f === 'medium' ? d + Math.max(0.016, d / 16) : 1.125 * d;
  return rnd(v * 25.4, 2);
}

// tables added by plugins (planform-plugins.js keeps them under this key so every page can read them):
// { 'plugin-id/table-id': { label, standard, columns: [{ key, label, unit }], rows: [{...}], plugin } }
const PLUGIN_KEY = 'planform-plugin-standards';
function pluginTables(store) {
  try { const s = store || (typeof localStorage !== 'undefined' ? localStorage : null), v = s && JSON.parse(s.getItem(PLUGIN_KEY)); return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; }
}

return { PLUGIN_KEY, pluginTables, FINE_PITCH, CSINK, PIPE, NPT, METRIC_ALL, METRIC_SIZES, UNC, UNF, BSW, BSF, INCH_SYSTEMS, inchThread, inchClearance, inchOf, threadSpec, clearance, counterbore, countersink, tapped, pipeThread,
  SIZES, METRIC, HEX_BOLT, HEX_NUT, SHCS, WASHER, BOLT_LENGTHS, threadLength, BEARINGS, DOWELS, SPLIT_PINS,
  CIRCLIP_EXT, CIRCLIP_INT, KEYS, keyFor, sizeForHole, lengthAtLeast };
});
