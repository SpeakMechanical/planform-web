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
  const key = m && 'M' + +m[1], row = key && METRIC[key]; if (!row) throw new Error(`${size} is not one of ${SIZES.join(', ')}`);
  const p = m[2] ? +m[2] : row.p, fine = p !== row.p;
  if (fine && !(FINE_PITCH[key] || []).includes(p)) throw new Error(`${key}×${p} is not an ISO 262 pitch`);
  return { name: fine ? `${key}×${p}` : key, d: row.d, pitch: p, fine, H: rnd(Math.sqrt(3) / 2 * p, 5), d2: rnd(row.d - 0.649519 * p), D1: rnd(row.d - 1.082532 * p),
    d3: rnd(row.d - 1.226869 * p), tapDrill: fine ? rnd(row.d - p, 2) : row.tap, standard: standard === 'IS' ? 'IS 4218 / IS 1367' : 'ISO 262' };
}
const FIT = { fine: 'fine', close: 'fine', medium: 'medium', normal: 'medium', coarse: 'coarse', loose: 'coarse' };
function clearance(size, fit = 'medium') { const t = threadSpec(size), f = FIT[fit]; if (!f) throw new Error('fit must be fine, medium or coarse'); return METRIC['M' + t.d][f]; }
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
  const s = String(size).replace(/^(G|Rc|R)\s*/i, ''), row = PIPE[s]; if (!row) throw new Error(`no pipe thread ${size}`);
  const taper = /^R/i.test(kind);
  return { size: (taper ? 'Rc ' : 'G ') + s, tpi: row[0], pitch: rnd(25.4 / row[0]), major: row[1], drill: taper ? row[3] : row[2], taper: taper ? 1 / 16 : 0, standard: taper ? 'ISO 7-1 / IS 554' : 'ISO 228-1' };
}

// tables added by plugins (planform-plugins.js keeps them under this key so every page can read them):
// { 'plugin-id/table-id': { label, standard, columns: [{ key, label, unit }], rows: [{...}], plugin } }
const PLUGIN_KEY = 'planform-plugin-standards';
function pluginTables(store) {
  try { const s = store || (typeof localStorage !== 'undefined' ? localStorage : null), v = s && JSON.parse(s.getItem(PLUGIN_KEY)); return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; }
}

return { PLUGIN_KEY, pluginTables, FINE_PITCH, CSINK, PIPE, threadSpec, clearance, counterbore, countersink, tapped, pipeThread,
  SIZES, METRIC, HEX_BOLT, HEX_NUT, SHCS, WASHER, BOLT_LENGTHS, threadLength, BEARINGS, DOWELS, SPLIT_PINS,
  CIRCLIP_EXT, CIRCLIP_INT, KEYS, keyFor, sizeForHole, lengthAtLeast };
});
