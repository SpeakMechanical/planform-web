// Planform Fits: ISO 286 limits and fits, tolerances on a part's sizes, and tolerance stack-ups.
//
//   limits('H7', 20)           -> { cls, hole, up, lo } in mm: +0.021 / 0
//   parse('H7' | '±0.1' | '+0.2/-0.1') -> { cls } or { up, lo }; null for nothing, throws with a reason
//   resolve(text, size, what)  -> { cls, up, lo }; what: 'hole' or 'shaft' refuses the other kind's letters
//   text(tol)                  -> 'H7 (+0.021 / 0)', '±0.1', '+0.2 / -0.1': as a drawing writes it
//   fit(20, 'H7', 'g6')        -> the smallest and largest clearance (negative: interference) and what kind of fit
//   suggest(purpose, d, o)     -> a hole and a shaft class for what the pair should do, and why (fixed rules)
//   general(size)              -> the general tolerance of ISO 2768-1 for a size with none of its own
//   partTols(run, feats, place)-> the tolerances a Part Design body carries, where they are on the part
//   chain(from, to, joins)     -> the shortest way from one flat face to another through an assembly's mates
//   stack(steps)               -> worst case, RSS and each step's share
//
// Sizes over 0 and up to 500 mm, grades IT5 to IT14, letters A to U (no T). Limits are worked out from the tables of
// ISO 286-1 (standard tolerances and fundamental deviations), as ISO 286-2 lists them.
// No dependencies: window.PlanformFits, or require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformFits = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const r4 = v => { const r = Math.round(v * 1e4) / 1e4; return Object.is(r, -0) ? 0 : r; };
/* =================== ISO 286-1 =================== */
const MAIN = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500]; // up to and including
const IT = { // micrometres, one per main range
  3: [2, 2.5, 2.5, 3, 4, 4, 5, 6, 8, 10, 12, 13, 15],
  4: [3, 4, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20],
  5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
  12: [100, 120, 150, 180, 210, 250, 300, 350, 400, 460, 520, 570, 630],
  13: [140, 180, 220, 270, 330, 390, 460, 540, 630, 720, 810, 890, 970],
  14: [250, 300, 360, 430, 520, 620, 740, 870, 1000, 1150, 1300, 1400, 1550],
};
// fundamental deviations of shafts, as distances from the nominal size: below it for c to h, above it for k to u
const FD = {
  d: [20, 30, 40, 50, 65, 80, 100, 120, 145, 170, 190, 210, 230],
  e: [14, 20, 25, 32, 40, 50, 60, 72, 85, 100, 110, 125, 135],
  f: [6, 10, 13, 16, 20, 25, 30, 36, 43, 50, 56, 62, 68],
  g: [2, 4, 5, 6, 7, 9, 10, 12, 14, 15, 17, 18, 20],
  h: Array(13).fill(0),
  k: [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
  m: [2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23],
  n: [4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40],
  p: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68],
};
// letters with finer ranges
const FINE = [3, 6, 10, 18, 24, 30, 40, 50, 65, 80, 100, 120, 140, 160, 180, 200, 225, 250, 280, 315, 355, 400, 450, 500];
const FF = {
  c: [60, 70, 80, 95, 110, 110, 120, 130, 140, 150, 170, 180, 200, 210, 230, 240, 260, 280, 300, 330, 360, 400, 440, 480],
  r: [10, 15, 19, 23, 28, 28, 34, 34, 41, 43, 51, 54, 63, 65, 68, 77, 80, 84, 94, 98, 108, 114, 126, 132],
  s: [14, 19, 23, 28, 35, 35, 43, 43, 53, 59, 71, 79, 92, 100, 108, 122, 130, 140, 158, 170, 190, 208, 232, 252],
  u: [18, 23, 28, 33, 41, 48, 60, 70, 87, 102, 124, 144, 170, 190, 210, 236, 258, 284, 315, 350, 390, 435, 490, 540],
};
const LETTERS = ['c', 'd', 'e', 'f', 'g', 'h', 'js', 'k', 'm', 'n', 'p', 'r', 's', 'u'];
const at = (list, d) => list.findIndex(x => d <= x + 1e-9);
function it(grade, d) { const T = IT[grade], i = at(MAIN, d); if (!T || i < 0 || !(d > 0)) throw new Error(`ISO 286 limits here are for sizes up to 500 mm, IT5 to IT14.`); return T[i]; }

function split(cls) {
  const m = /^\s*(js|[a-z]{1,2})\s*(\d{1,2})\s*$/i.exec(String(cls)); if (!m) return null;
  const L = m[1], hole = L === L.toUpperCase(), shaft = L === L.toLowerCase(); if (!hole && !shaft) return null;
  return { letter: L, low: L.toLowerCase(), hole, grade: +m[2], cls: L + +m[2] };
}
function limits(cls, d) {
  const c = split(cls); if (!c) throw new Error(`“${cls}” is not a tolerance class. Write one like H7 (hole) or g6 (shaft).`);
  if (!(d > 0)) throw new Error('A tolerance class needs a size.');
  if (d > 500) throw new Error('ISO 286 limits here go up to 500 mm. Type the deviations instead, like +0.1/0.');
  if (!LETTERS.includes(c.low)) throw new Error(`${c.cls}: the letters here are ${LETTERS.join(', ')} (capitals for holes).`);
  if (c.grade < 5 || c.grade > 14) throw new Error(`${c.cls}: the grades here are 5 to 14.`);
  const g = c.grade, T = it(g, d), small = d <= 3, fd = FF[c.low] ? FF[c.low][at(FINE, d)] : FD[c.low] ? FD[c.low][at(MAIN, d)] : 0; let up, lo;
  if (c.low === 'js') { up = T / 2; lo = -T / 2; }
  else if (!c.hole) {
    if ('cdefgh'.includes(c.low)) { up = -fd; lo = up - T; } else { lo = c.low === 'k' && g > 7 ? 0 : fd; up = lo + T; }
  } else if ('cdefgh'.includes(c.low)) { lo = fd; up = lo + T; }
  else {
    // K to N up to IT8 and P to U up to IT7 are moved by the step between their grade and the one below it
    const delta = small ? 0 : T - it(g - 1, d), near = 'kmn'.includes(c.low);
    if (c.low === 'k') { if (g > 8 && !small) throw new Error(`${c.cls}: K holes go up to K8.`); up = -fd + delta; }
    else if (c.low === 'n' && g > 8) up = small ? -fd : 0;
    else up = -fd + ((near ? g <= 8 : g <= 7) ? delta : 0);
    if (c.low === 'm' && g === 6 && d > 250 && d <= 315) up = -9; // the standard's one exception
    lo = up - T;
  }
  return { cls: c.cls, hole: c.hole, grade: g, up: r4(up / 1000), lo: r4(lo / 1000) };
}

/* =================== writing and reading a tolerance =================== */
function parse(text) {
  const s = String(text == null ? '' : text).replace(/[−–]/g, '-').trim(); if (!s) return null;
  let m = /^(?:±|\+\s*\/?\s*-)\s*(\d*\.?\d+)$/.exec(s); if (m) return { up: +m[1], lo: -m[1] };
  m = /^([+-]?\d*\.?\d+)\s*\/\s*([+-]?\d*\.?\d+)$/.exec(s);
  if (m) { const a = +m[1], b = +m[2]; if (!(a >= b)) throw new Error('Write the upper deviation first, like +0.2/-0.1.'); if (a === b) throw new Error('The two deviations are the same.'); return { up: a, lo: b }; }
  if (split(s)) return { cls: split(s).cls };
  throw new Error(`“${s}” is not a tolerance. Write H7, g6, ±0.1 or +0.2/-0.1.`);
}
function resolve(text, size, what) {
  const p = parse(text); if (!p) return null;
  if (!p.cls) { if (size + p.lo <= 0) throw new Error('The tolerance is larger than the size.'); return { cls: null, up: p.up, lo: p.lo }; }
  const L = limits(p.cls, size);
  if (what === 'hole' && !L.hole) throw new Error(`${L.cls} is for a shaft. A hole takes a capital letter, like H7.`);
  if (what === 'shaft' && L.hole) throw new Error(`${L.cls} is for a hole. A shaft takes a small letter, like g6.`);
  return L;
}
const dev = v => Math.abs(v) < 5e-5 ? '0' : (v > 0 ? '+' : '-') + String(r4(Math.abs(v)));
const devText = t => Math.abs(t.up + t.lo) < 1e-9 ? `±${r4(t.up)}` : `${dev(t.up)} / ${dev(t.lo)}`;
const text = t => t.cls ? `${t.cls} (${devText(t)})` : devText(t);
// the ISO grade a tolerance band is about as tight as (6.5: between IT6 and IT7)
function gradeOf(band, size) {
  if (!(band > 0) || !(size > 0) || size > 500) return null;
  const b = band * 1000; let last = null;
  for (let g = 5; g <= 14; g++) { const T = it(g, size); if (b <= T + 1e-6) return last == null ? 5 : g - (T - b) / (T - last); last = T; }
  return 14;
}

/* =================== fits =================== */
function fitOf(H, S) {
  const min = r4(H.lo - S.up), max = r4(H.up - S.lo);
  return { min, max, kind: min >= 0 ? 'clearance' : max <= 0 ? 'interference' : 'transition' };
}
function fit(d, hole, shaft) {
  const H = resolve(hole, d, 'hole'), S = resolve(shaft, d, 'shaft'); if (!H || !S) throw new Error('Give the hole and the shaft a tolerance each.');
  return Object.assign({ d, hole: H, shaft: S }, fitOf(H, S));
}
function fitText(f) {
  const mm = v => String(r4(Math.abs(v)));
  if (f.kind === 'clearance') return `always loose: ${mm(f.min)} to ${mm(f.max)} mm of clearance`;
  if (f.kind === 'interference') return `always tight: ${mm(f.max)} to ${mm(f.min)} mm of interference`;
  return `can go either way: from ${mm(f.min)} mm tight to ${mm(f.max)} mm loose`;
}
// a rolling bearing's own tolerance on its bore or outside diameter (ISO 492, class Normal), in micrometres below size
const BRG = {
  bore: [[18, 8], [30, 10], [50, 12], [80, 15], [120, 20], [180, 25], [250, 30], [315, 35], [400, 40], [500, 45]],
  outer: [[18, 8], [30, 9], [50, 11], [80, 13], [120, 15], [150, 18], [180, 25], [250, 30], [315, 35], [400, 40], [500, 45]],
};
function bearingTol(d, which) { const r = BRG[which].find(([x]) => d <= x); if (!r) throw new Error('Bearing seats here go up to 500 mm.'); return { cls: null, up: 0, lo: -r[1] / 1000 }; }
const PURPOSES = {
  slide: { label: 'Slide or turn in it', options: {
    close: ['Closely guided', 'H7', 'g6', 'It moves freely but does not wobble: spindles, sliding gears, guide pins. Oil it.'],
    normal: ['Turns with oil', 'H8', 'f7', 'Room for an oil film: ordinary plain bearings and pistons.'],
    loose: ['Loose, or dirty or hot', 'H9', 'd9', 'Plenty of room for dirt, heat and long shafts: pulleys on a pin, farm machines.'] } },
  locate: { label: 'Locate it, and still come apart', options: {
    hand: ['Pushed in by hand', 'H7', 'h6', 'Goes together by hand and sits in place with almost no play.'],
    tap: ['Tapped in', 'H7', 'k6', 'A soft hammer puts it together and it comes apart again: gears and couplings with a key.'],
    tight: ['Tapped in hard', 'H7', 'n6', 'Hardly any play, but not made to come apart often.'] } },
  press: { label: 'Press in for good', options: {
    light: ['Located by the press', 'H7', 'p6', 'A press puts it in. It holds its place, but add a key or a pin when it has to carry torque.'],
    firm: ['Holds by itself', 'H7', 's6', 'Pressed or shrunk in for good: bushes, rings on hubs. Check the stress in thin walls and cast iron.'],
    heavy: ['Shrunk in', 'H7', 'u6', 'Heat the outside or cool the inside to put it together. Check the stress before you make it.'] } },
  bearing: { label: 'Carry a ball or roller bearing', options: {
    shaft: ['Its shaft turns: seat on the shaft', null, null, ''],
    housing: ['Its shaft turns: seat in the housing', 'H7', null, 'The outer ring stands still under the load, so a light sliding fit is right, and it lets the shaft grow with heat.'] } },
};
function suggest(purpose, d, option) {
  const P = PURPOSES[purpose]; if (!P) throw new Error('Say what the pair should do.');
  const key = P.options[option] ? option : Object.keys(P.options)[0]; let [label, hole, shaft, why] = P.options[key], H, S;
  if (purpose === 'bearing') {
    if (key === 'shaft') { shaft = d <= 18 ? 'js6' : d <= 100 ? 'k6' : 'm6'; why = `The inner ring turns with the shaft, so it needs a light press fit or it creeps. ${shaft} suits a normal load; the bearing maker’s table has the last word.`; H = bearingTol(d, 'bore'); S = limits(shaft, d); hole = null; }
    else { H = limits(hole, d); S = bearingTol(d, 'outer'); shaft = null; }
  } else { H = limits(hole, d); S = limits(shaft, d); }
  return Object.assign({ purpose, option: key, label, d, holeCls: hole, shaftCls: shaft, hole: H, shaft: S, why }, fitOf(H, S));
}

/* =================== general tolerances, ISO 2768-1 =================== */
const GEN = { // ± mm for sizes up to 3, 6, 30, 120, 400, 1000, 2000, 4000
  f: [0.05, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, null], m: [0.1, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2], c: [0.2, 0.3, 0.5, 0.8, 1.2, 2, 3, 4], v: [null, 0.5, 1, 1.5, 2.5, 4, 6, 8],
};
const GENLIM = [3, 6, 30, 120, 400, 1000, 2000, 4000], GENNAME = { f: 'fine', m: 'medium', c: 'coarse', v: 'very coarse' };
function general(size, cls = 'm') { const i = at(GENLIM, Math.abs(size)), T = GEN[cls] || GEN.m, t = i < 0 ? T[7] || 2 : T[i] == null ? T.find(x => x != null) : T[i]; return { cls: null, up: t, lo: -t, general: cls }; }

/* =================== tolerances on a part =================== */
/* A feature keeps its tolerances in f.tol: { length: '±0.1', d: 'H7', 'dim:3': 'g6' }, the keys f.ex uses. partTols
   finds where each one is on the part: { kind: 'dia', c, axis, d } for a round face, { kind: 'len', a, b, dir, v } for a
   distance between two points along dir; each with name, text, up, lo, cls, hole and ref { fid, key }. place moves a
   point (and turns a direction, with its second argument true) from the body to the part. Patterned holes come once each. */
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], vlen = a => Math.hypot(a[0], a[1], a[2]);
const vadd = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], unit = a => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const inF = (F, p) => [0, 1, 2].map(i => F.o[i] + p.x * F.u[i] + p.y * F.v[i]);
// the feature behind a face's name (pt#1:k1:side:3 is a patterned copy of k1:side:3), and the key of its diameter
function faceKey(feats, tag) {
  const p = String(tag).split(':'), i = p.findIndex(x => feats.some(f => f.id === x)); if (i < 0) return null;
  const f = feats.find(x => x.id === p[i]); if (f.type === 'hole') return { f, key: 'd', by: f };
  if ((f.type !== 'pad' && f.type !== 'pocket') || p[i + 1] !== 'side') return null;
  const s = feats.find(x => x.id === f.sketch), c = s && ((s.sk && s.sk.cons) || []).find(x => x.t === 'diameter' && String(x.refs[0].id) === p[i + 2]);
  return { f: s || f, key: c ? 'dim:' + c.cid : null, eid: p[i + 2], by: f };
}
const CUTS = new Set(['pocket', 'groove', 'hole']);
// where a pad or pocket of a set length starts and ends along its sketch's normal; null when its length is no distance
// between two faces (through all, up to a face, or two ways from the sketch)
function spanOf(f) {
  const cut = f.type === 'pocket', ext = f.extent && f.extent !== 'length' ? f.extent : cut && f.through ? 'through' : !cut && f.midplane ? 'mid' : 'length';
  if (ext !== 'length' && ext !== 'mid') return null;
  const s = cut !== !!f.reversed ? -1 : 1, L = +f.length, o = (+f.offset || 0) - (ext === 'mid' ? L / 2 : 0); return [s * o, s * (o + L)];
}
const toleranced = f => f.kind !== 'tapped' && f.kind !== 'pipe'; // a thread has its own
function partTols(run, feats, place = p => p) {
  const out = [], bad = [], ok = f => f && !f.suppressed && run.results[f.id] && run.results[f.id].ok;
  const add = (f, key, size, what, geo) => {
    let t; try { t = resolve(f.tol[key], size, what); } catch (err) { if (!bad.some(b => b.fid === f.id && b.key === key)) bad.push({ fid: f.id, key, error: err.message }); return; }
    if (t) out.push(Object.assign({ name: f.name, ref: { fid: f.id, key }, text: text(t), cls: t.cls, up: t.up, lo: t.lo }, geo));
  };
  const seen = new Set(), dia = (f, key, d, what, c, axis) => {
    const A = unit(place(axis, true)), C = place(c), foot = vadd(C, A, -vdot(C, A)), k = [f.id, key, ...foot, ...A.map(Math.abs)].map(v => typeof v === 'number' ? v.toFixed(3) : v).join(); if (seen.has(k)) return; seen.add(k);
    add(f, key, d, what, { kind: 'dia', c: C, axis: A, d, hole: what === 'hole' });
  };
  // round faces: a hole's own, or a circle's in the sketch of a pad or pocket, each with its patterned copies
  for (const [tag, m] of Object.entries(run.meta || {})) {
    if (m.kind !== 'cyl') continue; const k = faceKey(feats, tag); if (!k || !k.key || !k.f.tol || !k.f.tol[k.key] || !ok(k.by)) continue;
    if (k.by.type === 'hole') { const d = run.results[k.by.id].d; if (Math.abs(2 * m.r - d) < 1e-6 && toleranced(k.by)) dia(k.f, 'd', d, 'hole', m.o, m.d); }
    else dia(k.f, k.key, 2 * m.r, insideOut(run, k.f, k.eid) !== CUTS.has(k.by.type) ? 'hole' : 'shaft', m.o, m.d);
  }
  for (const f of feats) {
    if (!f.tol || !ok(f)) continue;
    const S = run.sketches && run.sketches[f.type === 'sketch' ? f.id : f.sketch]; if (!S || !S.frame) continue; const F = S.frame;
    if ((f.type === 'pad' || f.type === 'pocket') && f.tol.length) {
      const e = spanOf(f); if (e) add(f, 'length', +f.length, null, { kind: 'len', a: place(vadd(F.o, F.n, e[0])), b: place(vadd(F.o, F.n, e[1])), dir: unit(place(F.n, true)), v: +f.length });
    }
    if (f.type === 'sketch') for (const c of (f.sk && f.sk.cons) || []) {
      const key = 'dim:' + c.cid; if (!f.tol[key]) continue; const g = span2(c, S.ents || f.sk.ents); if (!g) continue;
      const a = inF(F, g.a), b = inF(F, g.b), d = [0, 1, 2].map(i => F.u[i] * g.dir.x + F.v[i] * g.dir.y);
      const v = r4(Math.abs((g.b.x - g.a.x) * g.dir.x + (g.b.y - g.a.y) * g.dir.y)); add(f, key, v, null, { kind: 'len', a: place(a), b: place(b), dir: unit(place(d, true)), v });
    }
  }
  return { tols: out, bad };
}
// is a sketch's circle a hole in its profile (a ring's bore)?
function insideOut(run, s, eid) { const S = run.sketches && run.sketches[s.id]; return !!(S && (S.profiles || []).some(p => (p.holes || []).some(h => (h.src || []).some(x => String(x) === String(eid))))); }
// a sketch dimension as two points and the direction it measures along (planform-sketch.js: refs { id, k })
function span2(c, ents) {
  if (!ents) return null;
  const E = r => ents.find(e => e.id === (r && r.id)), r = c.refs || [];
  const P = q => { const e = E(q), k = q && q.k; if (!e) return null; if (e.t === 'line') return k === 'b' ? e.b : k === 'm' ? { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 } : e.a; if (e.t === 'poly') return e.pts[+k] || null;
    if (e.t === 'arc' && (k === 'a' || k === 'b' || k === 's' || k === 'e')) { const a = k === 'a' || k === 's' ? e.a0 : e.a1; return { x: e.c.x + e.r * Math.cos(a), y: e.c.y + e.r * Math.sin(a) }; } return e.c || e.p || null; };
  const along = (a, b) => { const x = b.x - a.x, y = b.y - a.y, l = Math.hypot(x, y); return l > 1e-9 ? { x: x / l, y: y / l } : null; };
  let a, b, dir;
  if (c.t === 'length') { const e = E(r[0]); if (!e || e.t !== 'line') return null; a = e.a; b = e.b; dir = along(a, b); }
  else if (c.t === 'pointline') { const e = E(r[1]); a = P(r[0]); if (!a || !e || e.t !== 'line') return null; b = e.a; const u = along(e.a, e.b); dir = u && { x: -u.y, y: u.x }; }
  else if (c.t === 'distance' || c.t === 'hdistance' || c.t === 'vdistance') { a = P(r[0]); b = P(r[1]); if (!a || !b) return null; dir = c.t === 'distance' ? along(a, b) : c.t === 'hdistance' ? { x: 1, y: 0 } : { x: 0, y: 1 }; }
  return a && b && dir ? { a, b, dir } : null;
}
// the tolerance between two parallel planes of a part (offsets s0 and s1 along the unit vector n), if it has one
function lengthTol(tols, n, s0, s1, eps = 1e-3) {
  const lo = Math.min(s0, s1), hi = Math.max(s0, s1); if (hi - lo < eps) return null;
  return (tols || []).find(t => { if (t.kind !== 'len' || Math.abs(Math.abs(vdot(t.dir, n)) - 1) > 1e-6) return false; const a = vdot(t.a, n), b = vdot(t.b, n); return Math.abs(Math.min(a, b) - lo) < eps && Math.abs(Math.max(a, b) - hi) < eps; }) || null;
}
// the diameter tolerance of a round face with this axis (point, direction) and diameter
function diaTol(tols, c, axis, d, eps = 0.02) {
  const u = unit(axis), foot = p => { const q = vsub(p, c); return vlen(vadd(q, u, -vdot(q, u))); };
  return (tols || []).find(t => t.kind === 'dia' && Math.abs(t.d - d) < Math.max(eps, d * 2e-3) && Math.abs(Math.abs(vdot(t.axis, u)) - 1) < 1e-4 && foot(t.c) < eps) || null;
}

/* =================== stack-up =================== */
/* joins: the mates that fix two flat faces square to the direction: { name, a: { comp, s }, b: { comp, s }, ref }, with
   s where each face is along the direction, in the assembly as it stands. from, to: { comp, s }. The way with the fewest
   mates is taken; each part on it adds the distance between the face it is entered by and the one it is left by, each
   mate the gap it sets. Returns the steps, or null when the mates do not tie the two together. */
function chain(from, to, joins, eps = 1e-4) {
  const nodes = [{ comp: from.comp, s: from.s, via: null, prev: -1 }], seen = new Set([from.comp]); let end = from.comp === to.comp ? 0 : -1;
  for (let i = 0; i < nodes.length && end < 0; i++) for (const j of joins) for (const [x, y] of [[j.a, j.b], [j.b, j.a]]) {
    if (x.comp !== nodes[i].comp || seen.has(y.comp) || end >= 0) continue; seen.add(y.comp);
    nodes.push({ comp: y.comp, s: y.s, via: j, out: x.s, prev: i }); if (y.comp === to.comp) end = nodes.length - 1;
  }
  if (end < 0) return null;
  const path = []; for (let i = end; i >= 0; i = nodes[i].prev) path.unshift(nodes[i]);
  const steps = []; let s = from.s;
  for (let i = 0; i < path.length; i++) {
    const leave = i + 1 < path.length ? path[i + 1].out : to.s;
    if (Math.abs(leave - s) > eps) steps.push({ kind: 'part', comp: path[i].comp, from: s, to: leave, v: r4(leave - s) }); s = leave;
    if (i + 1 < path.length) { const n = path[i + 1]; steps.push({ kind: 'mate', join: n.via, from: s, to: n.s, v: r4(n.s - s) }); s = n.s; }
  }
  return steps;
}
/* steps: { v, up, lo }, v with its sign along the way and up/lo the tolerance on its size. RSS takes every size as
   centred in its tolerance and spread so that the tolerance is three standard deviations. */
function stack(steps) {
  let nominal = 0, mid = 0, half = 0, sq = 0; const each = steps.map(x => { const h = (x.up - x.lo) / 2; nominal += x.v; mid += x.v + (x.v < 0 ? -1 : 1) * (x.up + x.lo) / 2; half += h; sq += h * h; return h; }), rss = Math.sqrt(sq);
  const share = each.map(h => half > 0 ? h / half : 0), top = share.indexOf(Math.max(0, ...share));
  return { nominal: r4(nominal), worst: { min: r4(mid - half), max: r4(mid + half), tol: r4(half) }, rss: { min: r4(mid - rss), max: r4(mid + rss), tol: r4(rss) }, share, top: half > 0 ? top : -1 };
}

return { limits, split, parse, resolve, text, devText, gradeOf, fit, fitOf, fitText, suggest, PURPOSES, bearingTol, general, GENNAME, faceKey, partTols, lengthTol, diaTol, chain, stack, it, LETTERS };
});
