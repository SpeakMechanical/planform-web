// Planform DFM: how a part would be made, whether it can be, and what it would cost, worked out while you model.
//
//   run(part, opts)  → { process, auto, why, options, est, checks, cheaper }: all of it, as plain data
//   analyse(part)    → the facts everything below reads: size, plate, round, wall thickness, undercuts (worked out once)
//   classify(F, o)   → the processes that suit the shape, material and quantity, best first, each with its reason
//   checks(key, F, o)→ [{ level: 'fail' | 'warn' | 'info' | 'ok', title, why, fix, marks?, ref? }], worst first
//   estimate(key, F, o) → a planform-cost.js estimate in ₹, or { none: why there is no price }
//   suggest(key, F, o)  → up to three ways to pay less, each the difference between two estimates
//
// part: { soup (9 numbers per triangle, mm, outward), volume? (exact), sheet?, frame?, holes?, tols? (planform-fits.js), pieces?, imported? }; sheetFacts(),
// frameFacts() and holesOf() take those from the model (planform-sheet.js, planform-frame.js, planform-body.js).
// opts: { material (planform-materials.js), qty, process ('' = choose), cutter ('laser' | 'plasma'), bends, shop: { rates,
// setup, prices } (yours over the typical ones), tooling: { [process]: ₹ quoted }, job (a planform-cam.js toolpath), gst, interState }
// Every rate is typical of small Indian shops in 2026, for comparing ideas; a supplier's quote decides.
// Runs in the page, in planform-dfm-worker.js, and in node.
(function (root, factory) {
  const node = typeof module === 'object' && module.exports, r = (f, g) => node ? require(f) : root[g];
  const m = factory(r('./planform-make.js', 'PlanformMake'), r('./planform-cost.js', 'PlanformCost'), r('./planform-check.js', 'PlanformCheck'), r('./planform-materials.js', 'PlanformMaterials'), r('./planform-fits.js', 'PlanformFits'));
  if (node) module.exports = m; else root.PlanformDFM = m;
})(typeof self !== 'undefined' ? self : this, (MK, CS, CK, MT, FT) => {
'use strict';
const fmt = (v, d = 1) => { const r = Math.round(v * 10 ** d) / 10 ** d; return String(Object.is(r, -0) ? 0 : r); };
const s_ = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const AX = 'XYZ', dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const PROCESSES = {
  laser: { label: 'Laser cutting', short: 'laser cut' }, cnc: { label: 'CNC milling', short: 'milled' }, turning: { label: 'CNC turning', short: 'turned' },
  welding: { label: 'Welded frame', short: 'welded' }, print: { label: '3D printing', short: '3D printed' }, moulding: { label: 'Injection moulding', short: 'injection moulded' },
  sand: { label: 'Sand casting', short: 'sand cast' }, diecast: { label: 'Die casting', short: 'die cast' },
};
/* =================== what each material needs from a process =================== */
// injection moulding: granules ₹/kg, wall range (mm); printing: ₹/kg of filament, resin or powder
const MOULD = { pp: [115, 0.8, 3.8], hdpe: [115, 0.8, 5], abs: [170, 1.2, 3.5], pc: [260, 1, 4], pa6: [260, 0.8, 3], pom: [220, 0.8, 3], pmma: [220, 0.7, 4], petg: [150, 1, 4], pla: [320, 1, 3], pvc: [110, 1.5, 4] };
const PRINT = { pla: 1000, petg: 1100, abs: 1000, resin: 2500, pa12: 6500 };
// casting: metal ₹/kg as charged, thinnest sand-cast wall (mm)
const CAST = { 'Cast iron': [65, 4], Steel: [75, 6], 'Stainless steel': [230, 6], Aluminium: [260, 4], 'Copper alloys': [650, 3] };
// materials Cost has no entry of its own for: cutting figures, and ₹/kg where the library has none
const CUT = { ti64: { k: 4000, mrr: 1200, finish: 400, mill: 'steel' }, plywood: { k: 2500, rate: 90 }, mdf: { k: 2200, rate: 60 } };
const PLASTIC = 'Plastics', METAL = new Set(['Steel', 'Stainless steel', 'Aluminium', 'Copper alloys', 'Titanium']);
const matOf = m => typeof m === 'object' && m ? m : MT.of(m);
const base = m => m.own && m.like ? MT.MATERIALS[m.like] : m; // a material of your own behaves like the grade it machines like
// the material as planform-cost.js wants it, with its price: yours, the grade's own, yours for the grade it follows, that grade's
function costMat(m, shop = {}) {
  const c = CS.MATERIALS[m.cost], x = CUT[base(m).key], p = shop.prices || {}; if (!c && !x) return null;
  const rate = +p[m.key] || m.rate || +p[m.cost] || (c && c.rate) || (x && x.rate) || 0;
  return Object.assign({ uts: 400 }, c, x, { label: m.label, std: m.std, density: m.density, uts: m.uts || (c && c.uts) || 400, rate });
}
const laserMat = m => { const x = MK.PROCESSES.laser.materials[(m.make || {}).laser]; return x || (METAL.has(base(m).group) && base(m).group !== 'Titanium' ? MK.PROCESSES.laser.materials.steel : null); };
// where your own ₹/kg for a material is kept: bar and sheet under its key; filament, granules and melted metal cost something else
const priceKey = (key, m) => key === 'print' || key === 'moulding' ? `${key}:${base(m).key}` : key === 'sand' || key === 'diecast' ? `cast:${base(m).key}` : m.key;
// can this material be made this way at all? '' or the reason why not
function refuses(key, mat) {
  const m = base(mat), g = m.group || 'Steel', no = what => `${mat.label} can’t be ${what}.`;
  if (key === 'laser') return laserMat(m) ? '' : no('laser cut');
  if (key === 'cnc' || key === 'turning') return costMat(mat) && !/ply|mdf/.test(m.key) ? '' : `Planform has no ${key === 'cnc' ? 'milling' : 'turning'} figures for ${mat.label}.`;
  if (key === 'welding') return ['Steel', 'Stainless steel', 'Aluminium'].includes(g) ? '' : no('welded into a frame');
  if (key === 'print') return PRINT[m.key] ? '' : `${mat.label} isn’t a printing material here. PLA, PETG, ABS, resin and PA12 are.`;
  if (key === 'moulding') return MOULD[m.key] ? '' : no('injection moulded here');
  if (key === 'sand') return CAST[g] ? '' : no('sand cast');
  if (key === 'diecast') return g === 'Aluminium' ? '' : `Die casting here is for aluminium, not ${mat.label}.`;
  return 'Unknown process.';
}

/* =================== facts from the model =================== */
function sheetFacts(res, params = {}, flat = null) {
  return { t: res.t, r: res.r, minR: ({ crca: 1, hr: 1.5, gi: 1, ss304: 1.5, al5052: 1 })[res.mat] || 1, soup: flat, size: res.flat.size.slice(), outline: res.flat.outline, holes: res.flat.holes,
    bends: (res.flat.bends || []).map(b => ({ kind: b.kind, angle: b.angle, r: b.r, a: b.a, b: b.b, len: Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]) })),
    flanges: (params.flanges || []).filter(f => f && !f.profile).map(f => ({ h: +f.h || 0, edge: f.edge })), warnings: (res.warnings || []).slice() };
}
const perim = L => L.reduce((s, p, i) => { const q = L[(i + 1) % L.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); }, 0);
function frameFacts(res) {
  const wall = s => s.t || s.tf || s.tw || 3, at = new Map();
  const members = res.members.map(m => ({ id: m.id, profile: m.sec.name, length: m.cutLength, massPerM: m.sec.mass, wall: wall(m.sec),
    ends: m.endRefs.map((e, k) => { const n = e.node.i; (at.get(n) || at.set(n, []).get(n)).push(e.out); return { node: n, kind: e.cut.kind, second: !!e.cut.second, perim: perim(m.endLoops[k]) }; }) }));
  let sharp = 180; for (const L of at.values()) for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) sharp = Math.min(sharp, Math.acos(clamp(dot(L[i], L[j]), -1, 1)) * 180 / Math.PI);
  return { members, sharp, welds: (res.welds || []).map(w => ({ node: w.node, member: w.member, type: w.type, leg: w.leg, wall: w.wall, length: w.length, area: w.area })), plates: (res.plates || []).map(p => ({ name: p.name, mass: p.mass, t: p.t, area: p.area })), warnings: (res.warnings || []).slice() };
}
// how deep a pocket goes; 0 = as deep as the part is there (through all, up to a face)
function pocketDepth(f) {
  const ext = f.extent && f.extent !== 'length' ? f.extent : f.through ? 'through' : 'length', L = +f.length || 0;
  return ext === 'length' || ext === 'mid' ? L : ext === 'two' ? L + (+f.length2 || 0) : 0;
}
// the holes Part Design knows: Hole features, and the round faces that pockets leave. run: PlanformBody's result
function holesOf(run, feats, objId) {
  const out = [], seen = new Set();
  for (const f of feats) { const R = run.results && run.results[f.id]; if (f.type !== 'hole' || f.suppressed || !R || !R.ok) continue; for (let i = 0; i < Math.max(1, (R.centres || []).length); i++) out.push({ d: R.d, depth: R.depth || 0, tapped: f.kind === 'tapped' || f.kind === 'pipe', name: f.name, ref: { id: objId, fid: f.id } }); }
  for (const [tag, m] of Object.entries(run.meta || {})) {
    const fid = tag.split(/[:#]/)[0], f = feats.find(x => x.id === fid); if (!f || f.type !== 'pocket' || m.kind !== 'cyl') continue;
    const k = [fid, m.r, ...(m.o || [])].map(v => typeof v === 'number' ? v.toFixed(2) : v).join(); if (seen.has(k)) continue; seen.add(k);
    out.push({ d: 2 * m.r, depth: pocketDepth(f), name: f.name, ref: { id: objId, fid } });
  }
  return out;
}

/* =================== facts from the shape =================== */
// is it round about X, Y or Z? Its side faces look straight at or away from one axis, and it fills a round bar
function roundness(P, info, b) {
  let best = null;
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3, v = (a + 2) % 3, cu = (b.min[u] + b.max[u]) / 2, cv = (b.min[v] + b.max[v]) / 2, half = Math.max(b.size[u], b.size[v]) / 2; if (!(half > 0)) continue;
    let R = 0; for (let i = 0; i < P.length; i += 3) R = Math.max(R, Math.hypot(P[i + u] - cu, P[i + v] - cv));
    if (R > half * 1.03 || Math.abs(b.size[u] - b.size[v]) > 0.04 * half) continue;
    let side = 0, turned = 0; const other = [];
    for (let t = 0; t < info.n; t++) {
      const n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], x = info.C[3 * t + u] - cu, y = info.C[3 * t + v] - cv, r = Math.hypot(x, y);
      if (Math.abs(n[a]) > 0.999) continue; side += info.A[t];
      if (r > 1e-6 && Math.abs(n[u] * -y / r + n[v] * x / r) < 0.12) turned += info.A[t]; else other.push(t);
    }
    if (side > 0 && (!best || turned / side > best.share)) best = { axis: a, D: 2 * R, L: b.size[a], share: turned / side, other, otherArea: side - turned };
  }
  return best && best.share >= 0.6 ? best : null;
}
function analyse(part) {
  const P = part.soup, info = MK.triInfo(P), b = MK.bounds(P), memo = {}, once = (k, f) => () => k in memo ? memo[k] : (memo[k] = f());
  const F = { part, P, info, size: b.size, min: b.min, max: b.max, volume: part.volume ?? Math.abs(MK.volume(P)), area: info.A.reduce((s, a) => s + a, 0), sheet: part.sheet || null, frame: part.frame || null, holes: part.holes || null };
  F.grid = once('grid', () => MK.buildGrid(P));
  F.laser = once('laser', () => MK.checkLaser(F.sheet && F.sheet.soup ? F.sheet.soup : P, { material: 'steel' })); // the cut profile; limits come from the real material
  F.round = once('round', () => F.sheet || F.frame ? null : roundness(P, info, b));
  F.cnc = m => { const k = 'cnc' + m; return k in memo ? memo[k] : (memo[k] = MK.checkCNC(P, { material: m })); };
  F.print = m => { const k = 'print' + m; return k in memo ? memo[k] : (memo[k] = MK.checkPrint(P, { material: m })); };
  // wall thickness behind the faces: thin and thick ends (by area) and the middle
  F.walls = once('walls', () => {
    const G = F.grid(), S = []; let A = 0;
    for (const t of MK.sampleTris(info, 1200)) { const n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], o = [0, 1, 2].map(k => info.C[3 * t + k] - n[k] * 1e-3), d = MK.raycast(G, o, n.map(v => -v), t); if (isFinite(d)) { S.push([d, info.A[t], t]); A += info.A[t]; } }
    S.sort((x, y) => x[0] - y[0]); const at = q => { let c = 0; for (const [d, a] of S) { c += a; if (c >= q * A) return d; } return S.length ? S[S.length - 1][0] : 0; };
    return { lo: at(0.03), mid: at(0.5), hi: at(0.92), under: lim => S.filter(x => x[0] < lim).map(x => x[2]), over: lim => S.filter(x => x[0] > lim).map(x => x[2]) };
  });
  // the best way to open a mould: the direction pair that leaves the least hidden, then the biggest face
  F.pull = once('pull', () => {
    const G = F.grid(), T = MK.sampleTris(info, 1500); let best = null;
    for (let a = 0; a < 3; a++) {
      const d = [0, 0, 0]; d[a] = 1; const hidden = [], flat = []; let hA = 0, fA = 0;
      for (const t of T) {
        const n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], nd = n[a], o = [0, 1, 2].map(k => info.C[3 * t + k] + n[k] * 1e-3);
        const free = s => nd * s > -0.02 && !isFinite(MK.raycast(G, o, d.map(v => v * s), t));
        if (!free(1) && !free(-1)) { hidden.push(t); hA += info.A[t]; } else if (Math.abs(nd) < Math.sin(0.95 * Math.PI / 180)) { flat.push(t); fA += info.A[t]; }
      }
      const proj = F.size[(a + 1) % 3] * F.size[(a + 2) % 3], x = { axis: a, hidden, hiddenArea: hA, flat, flatArea: fA, proj, depth: F.size[a] };
      if (!best || hA < best.hiddenArea - 0.01 * F.area || (Math.abs(hA - best.hiddenArea) <= 0.01 * F.area && proj > best.proj)) best = x;
    }
    return best;
  });
  // narrow gaps between facing walls, and how deep they go: holes, slots and pockets a cutter has to reach down
  F.deep = once('deep', () => {
    const G = F.grid(), out = [];
    for (const t of MK.sampleTris(info, 700)) {
      const n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], c = [info.C[3 * t], info.C[3 * t + 1], info.C[3 * t + 2]], o = c.map((v, k) => v + n[k] * 1e-3);
      const gap = MK.raycast(G, o, n, t); if (!(gap < 40)) continue;
      const mid = c.map((v, k) => v + n[k] * gap / 2); let depth = Infinity, open = false;
      for (let a = 0; a < 3; a++) { if (Math.abs(n[a]) > 0.02) continue; const e = [0, 0, 0]; e[a] = 1; const len = [1, -1].map(s => { const r = MK.raycast(G, mid, e.map(v => v * s)); return isFinite(r) ? r : (s > 0 ? F.max[a] - mid[a] : mid[a] - F.min[a]); }), out1 = [1, -1].some(s => !isFinite(MK.raycast(G, mid, e.map(v => v * s)))); if (out1) { open = true; depth = Math.min(depth, len[0] + len[1]); } }
      if (open && depth / gap > 5) out.push({ t, gap, depth });
    }
    return out;
  });
  // inside corners between two walls: square only if a cutter can come straight at one of the two faces
  F.corners = once('corners', () => {
    const P9 = F.P, G = F.grid(), faces = (t, n) => MK.AXES.some(d => dot(d, n) > 0.99) && !isFinite(MK.raycast(G, [0, 1, 2].map(k => info.C[3 * t + k] + n[k] * 1e-3), n, t)), key = i => `${Math.round(P9[i] * 1e3)},${Math.round(P9[i + 1] * 1e3)},${Math.round(P9[i + 2] * 1e3)}`, E = new Map(), hit = [];
    for (let t = 0; t < info.n; t++) if (info.A[t] > 1e-9) for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) { const a = key(9 * t + 3 * i), c = key(9 * t + 3 * j), k = a < c ? a + '|' + c : c + '|' + a; (E.get(k) || E.set(k, []).get(k)).push(t); }
    for (const L of E.values()) {
      if (L.length !== 2) continue; const [p, q] = L, n1 = [0, 1, 2].map(k => info.N[3 * p + k]), n2 = [0, 1, 2].map(k => info.N[3 * q + k]); if (Math.abs(dot(n1, n2)) > 0.35) continue;
      const w = [0, 1, 2].map(k => info.C[3 * q + k] - info.C[3 * p + k]); if (dot(w, n1) <= 1e-6) continue; // an outside corner
      if (!faces(p, n1) && !faces(q, n2)) hit.push(p, q);
    }
    return hit;
  });
  return F;
}

/* =================== which process =================== */
function classify(F, o = {}) {
  const m = matOf(o.material), b = base(m), g = b.group || 'Steel', qty = Math.max(1, o.qty || 1), out = [], add = (key, score, why) => { if (!refuses(key, m)) out.push({ key, label: PROCESSES[key].label, score, why }); };
  const S = F.sheet, pl = !S && !F.frame ? F.laser() : null, t = S ? S.t : pl && pl.info.thickness, lm = laserMat(b), r = F.round(), sz = F.size.map(v => fmt(v)).join(' × ');
  if (F.frame) { add('welding', 100, `a frame of ${s_(F.frame.members.length, 'member')}`); return out; }
  const plastic = g === PLASTIC, across = S ? 1e9 : Math.min(...F.size.filter((_, i) => !pl.info.thickness || i !== pl.frame?.w));
  const plate = !!(t && lm && t <= lm.maxT + 1e-6 && t <= 0.35 * across);
  if (S) add('laser', 100, S.bends.length ? `sheet metal, cut flat with ${s_(S.bends.length, 'bend')}` : 'flat sheet metal');
  else if (plate) add('laser', 90, `a flat plate, ${fmt(t, 2)} mm thick`);
  if (r && r.share > 0.7) add('turning', plastic && qty >= 500 ? 40 : 80, `round about ${AX[r.axis]}, Ø${fmt(r.D)} × ${fmt(r.L)}`);
  if (plastic) {
    add('moulding', qty >= 500 ? 95 : 20, qty >= 500 ? `plastic, and ${qty} parts spread the cost of a mould` : 'worth it from a few hundred parts');
    add('print', qty >= 500 ? 45 : 70, `plastic, ${s_(qty, 'part')}`);
  }
  if (g === 'Cast iron') add('sand', 95, 'cast iron is bought as castings'); else add('sand', 15, 'a pattern and rough casting, for larger quantities');
  add('diecast', g === 'Aluminium' && qty >= 3000 && !plate && !S ? 85 : 10, `aluminium, and ${qty} parts ${qty >= 3000 ? 'spread' : 'would have to spread'} the cost of a die`);
  add('cnc', 60, `a solid shape, ${sz} mm`);
  return out.sort((x, y) => y.score - x.score);
}

/* =================== the checks =================== */
const RANK = { fail: 0, warn: 1, info: 2, ok: 3 };
const FIX = { 'Walls too thin': 'Thicken the red walls.', 'Thin walls': 'Thicken the red walls, or support them with ribs.', 'Needs support': 'Turn the part, or change steep undersides to 45° slopes.', 'Too big for the printer': 'Split it into pieces that bolt or glue together.',
  'Fits only if turned': 'Turn it before printing.', Undercuts: 'Open the hidden faces to one side, or split the part.', 'Not a flat part': 'Give it one thickness with straight sides, or pick another process.' };
const wrap = c => ({ level: c.level, title: c.title, why: c.detail, fix: c.level === 'fail' || c.level === 'warn' ? FIX[c.title] || '' : '' });
const SHEETS = [0.5, 0.6, 0.8, 0.9, 1, 1.2, 1.5, 1.6, 2, 2.5, 3, 3.15, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40, 45, 50];
const segD = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], L = x * x + y * y, k = L ? clamp(((p[0] - a[0]) * x + (p[1] - a[1]) * y) / L, 0, 1) : 0; return Math.hypot(p[0] - a[0] - k * x, p[1] - a[1] - k * y); };
function holeChecks(F, add) {
  for (const h of F.holes || []) if (h.depth > 5 * h.d) add(h.depth > 10 * h.d ? 'warn' : 'info', `Deep hole: Ø${fmt(h.d)} × ${fmt(h.depth)}`, `${h.name} is ${fmt(h.depth / h.d)} times deeper than it is wide. Past 5 times a drill has to clear chips again and again and can wander${h.depth > 10 * h.d ? '; past 10 it needs a special drill' : ''}.`, 'Make it shallower or wider, or drill from both sides.', { ref: h.ref });
  const odd = new Map(); for (const h of F.holes || []) if (!h.tapped && h.d > 0 && h.d <= 50 && !CK.isStandardDrill(h.d)) odd.set(h.d, h);
  for (const h of odd.values()) add('info', `Ø${fmt(h.d, 2)} isn’t a standard drill`, `${h.name} would be milled or reamed to size, which is slower than drilling.`, `Use ${CK.nearestDrills(h.d).join(' or ')}.`, { ref: h.ref });
}
/* =================== tolerances =================== */
// how close each process holds a size by itself, as an ISO grade
const HOLDS = { laser: [11, 'laser cutting'], welding: [14, 'welding'], print: [13, 'printing'], moulding: [12, 'moulding'], sand: [14, 'sand casting'], diecast: [12, 'die casting'] };
// extra seconds to make and measure a size to a grade on a mill or lathe, over an ordinary drilled or finished one
function tightWork(t, grade) {
  const steps = t.kind === 'dia' ? t.hole ? [[6.5, 330, 'bored and honed'], [8.5, 70, 'reamed'], [10.5, 30, 'finish bored']] : [[6.5, 360, 'ground'], [8.5, 75, 'fine turned'], [9.5, 25, 'finish turned']] : [[7.5, 330, 'ground'], [9.5, 75, 'an extra finishing pass']];
  const s = steps.find(([g]) => grade <= g); return s ? { seconds: s[1], how: s[2] } : { seconds: 0, how: '' };
}
// the toleranced sizes, one for each hole or shaft and one for each length, with their grade
function tight(F) {
  const seen = new Set(), out = [];
  for (const t of (F.part && F.part.tols) || []) {
    const size = t.kind === 'dia' ? t.d : t.v, grade = FT.gradeOf(t.up - t.lo, size); if (grade == null) continue;
    const k = JSON.stringify([t.ref, t.c]); if (seen.has(k)) continue; seen.add(k); out.push(Object.assign({ size, grade }, t));
  }
  return out;
}
const sizeText = t => `${t.kind === 'dia' ? 'Ø' : ''}${fmt(t.size, 2)} ${t.cls || t.text}`;
function tolChecks(key, F, o, add) {
  const by = new Map(); for (const t of tight(F)) { const k = JSON.stringify([t.ref, t.text]); if (by.has(k)) by.get(k).n++; else by.set(k, Object.assign({ n: 1 }, t)); }
  for (const t of by.values()) {
    const H = HOLDS[key], many = t.n > 1 ? ` (${t.n} of them)` : '';
    if (H) { if (t.grade < H[0] - 0.5) add('warn', `${sizeText(t)} is too fine for ${H[1]}`, `${t.name}${many} may vary by ${fmt((t.up - t.lo) * 1000, 0)} µm. ${H[1][0].toUpperCase() + H[1].slice(1)} holds about ${fmt(FT.it(H[0], t.size) * 1, 0)} µm at that size.`, 'Machine that size afterwards (not in this price), or loosen it.', { ref: t.ref }); continue; }
    const w = tightWork(t, t.grade); if (!w.seconds) continue; const rate = shopRate(key, o), cost = w.seconds / 3600 * rate, next = tightWork(t, Math.max(8, t.grade + 1)), save = (w.seconds - next.seconds) / 3600 * rate;
    if (t.grade < 4.75) add('warn', `${sizeText(t)} is very fine`, `${t.name}${many} is tighter than grade 5, which few shops can make or measure.`, 'Check that it really needs to be.', { ref: t.ref });
    else if (save > 0) { const c = t.cls ? `${/^\D+/.exec(t.cls)[0]}${t.kind === 'dia' && t.grade <= 6.5 ? 7 : Math.ceil(t.grade) + 1}` : 'a looser tolerance'; const at = t.cls ? tightWork(t, +/\d+$/.exec(c)[0]) : next, more = (w.seconds - at.seconds) / 3600 * rate; add('info', `${sizeText(t)} here costs about ₹${fmt(more > 0 ? more : cost, 0)} more${more > 0 ? ` than ${c}` : ''}`, `${t.name}${many} has to be ${w.how} and measured: about ₹${fmt(cost, 0)}${t.n > 1 ? ' each' : ''} on top of an ordinary size.`, 'Keep it if the fit needs it.', { ref: t.ref }); }
  }
}
const shopRate = (key, o) => { const k = key === 'turning' ? 'lathe' : 'vmc'; return ((o.shop && o.shop.rates) || {})[k] ?? CS.RATES[k]; };
function checks(key, F, o = {}) {
  const m = matOf(o.material), out = [], add = (level, title, why, fix = '', x = {}) => out.push(Object.assign({ level, title, why, fix }, x)), no = refuses(key, m);
  if (no) { add('fail', 'Wrong material for this process', no, 'Choose another material or process.'); return out; }
  tolChecks(key, F, o, add);
  const S = F.sheet, info = F.info, areaOf = L => L.reduce((s, t) => s + info.A[t], 0) / 100;
  if (key === 'laser') {
    const lz = F.laser(), t = S ? S.t : lz.info.thickness, lm = laserMat(base(m)); if (!t) { out.push(wrap(lz.checks[0])); return out; }
    if (t > lm.maxT + 1e-6) add('fail', `Too thick to cut: ${fmt(t, 2)} mm`, `A laser cuts ${m.label} up to about ${lm.maxT} mm.`, 'Use a thinner plate, or mill it.');
    if (METAL.has(base(m).group) && !SHEETS.some(v => Math.abs(v - t) < 0.02)) { const n = SHEETS.reduce((x, v) => Math.abs(v - t) < Math.abs(x - t) ? v : x); add('info', `${fmt(t, 2)} mm isn’t a stock thickness`, 'Sheet is sold in set thicknesses; another one means a special order or machining.', `Use ${fmt(n, 2)} mm.`); }
    const min = Math.max(lm.minHole * t, 0.5);
    if (!S) { const loops = MK.wallLoops(F.P, info, lz.frame.w).map(l => ({ tris: l.tris, p: l.area / t })).sort((a, b) => b.p - a.p), small = loops.slice(1).filter(l => l.p / Math.PI < min - 0.02); if (small.length) add('warn', `${s_(small.length, 'hole')} too small to cut`, `In ${fmt(t, 2)} mm plate the laser needs about Ø${fmt(min)} mm or more; smaller holes come out rough or burnt.`, `Open them to Ø${fmt(min)}, or drill them after cutting.`, { marks: small.flatMap(l => l.tris) }); }
    if (S) {
      const hole = h => { let p = 0; h.forEach((a, i) => { const b = h[(i + 1) % h.length]; p += Math.hypot(b[0] - a[0], b[1] - a[1]); }); return p / Math.PI; };
      const small = S.holes.filter(h => hole(h) < min - 0.02); if (small.length) add('warn', `${s_(small.length, 'hole')} too small to cut`, `In ${fmt(t, 2)} mm sheet the laser needs about Ø${fmt(min)} mm or more.`, `Open them to Ø${fmt(min)}, or drill them.`);
      const O = S.outline, edge = S.holes.filter(h => h.some(p => O.some((a, i) => segD(p, a, O[(i + 1) % O.length]) < t - 0.02))); if (edge.length) add('warn', `${s_(edge.length, 'hole')} too near an edge`, `Less than one sheet thickness (${fmt(t, 2)} mm) is left beside it, which tears or burns.`, 'Move it in, or make it a slot open to the edge.');
      const need = 2 * t + S.r, near = S.holes.filter(h => S.bends.some(b => h.some(p => segD(p, b.a, b.b) < need - 0.02))); if (near.length) add('warn', `${s_(near.length, 'hole')} too near a bend`, `A hole closer than ${fmt(need)} mm to the bend line stretches out of round when the sheet is bent.`, `Move it ${fmt(need)} mm or more from the bend.`);
      const short = S.flanges.filter(f => f.h < 4 * t + S.r - 0.02); if (short.length) add('warn', `${s_(short.length, 'flange')} too short to bend`, `The sheet has to reach across the die, so a flange needs about ${fmt(4 * t + S.r)} mm.`, 'Make it longer, or bend it long and trim it.');
      if (S.r < S.minR * t - 1e-9) add('warn', 'Bend radius too tight', `${fmt(S.r, 2)} mm inside ${fmt(t, 2)} mm sheet can crack on the outside.`, `Use ${fmt(S.minR * t, 2)} mm or more.`);
      const L = Math.max(0, ...S.bends.map(b => b.len)), cm = costMat(m); if (L && cm) { const tn = CS.bending({ bends: 1, length: L, thickness: t, material: cm }).tonnes; if (tn > 100) add('warn', `Needs a ${Math.ceil(tn / 10) * 10} t press brake`, 'Most small shops bend up to about 100 tonnes.', 'Use thinner sheet or a shorter bend, or check that your shop can do it.'); }
      for (const w of S.warnings) add('warn', 'Sheet metal', w);
    }
    if (!out.length) add('ok', 'Ready to cut', `${fmt(t, 2)} mm, ${S ? s_(S.bends.length, 'bend') : lz.info.pierces > 1 ? s_(lz.info.pierces - 1, 'hole') : 'no holes'}.`);
  } else if (key === 'cnc') {
    const r = F.cnc((base(m).make || {}).cnc || 'steel');
    for (const c of r.checks) if (c.title !== 'Inside corners' && c.level !== 'ok') out.push(Object.assign(wrap(c), c.title === 'Undercuts' ? { marks: r.marks.undercut } : c.title === 'Thin walls' ? { marks: r.marks.thin } : {}));
    const deep = F.deep().filter(x => !F.holes || !F.holes.some(h => h.depth && Math.abs(h.d - x.gap) < 0.3)); if (deep.length) { const w = deep.reduce((a, x) => x.depth / x.gap > a.depth / a.gap ? x : a); add('warn', 'Deep, narrow opening', `One is about ${fmt(w.gap)} mm wide and ${fmt(w.depth)} mm deep. A cutter that slim and long bends and has to go slowly.`, 'Make it wider or shallower: up to 5 times its width.', { marks: deep.map(x => x.t) }); }
    const cor = F.corners(); if (cor.length) add('warn', 'Sharp inside corners', 'A round cutter leaves its own radius in the corners between two walls.', 'Round them: R3 or more, or a third of the depth.', { marks: cor });
    holeChecks(F, add); if (!out.some(c => c.level !== 'info')) add('ok', 'Ready to mill', `${s_(r.info.setups, 'set-up')}.`);
  } else if (key === 'turning') {
    const r = F.round(); if (!r) { add('fail', 'Not a round part', 'A lathe makes shapes that are round about one straight line.', 'Mill it instead.'); return out; }
    const q = r.L / r.D; if (q > 5) add(q > 15 ? 'fail' : q > 10 ? 'warn' : 'info', `Slender: ${fmt(q)} times longer than wide`, q > 10 ? 'It bends away from the tool, so it needs a steady rest and slow cuts.' : 'It needs a tailstock centre to hold it straight.', q > 10 ? 'Make it shorter or thicker, or start from ground bar.' : 'Leave room for a centre hole in the end.');
    const lim = Math.max(1, 0.03 * r.D), w = F.walls(), thin = w.under(lim); if (thin.length && areaOf(thin) > 0.02) add('warn', 'Thin wall', `Under ${fmt(lim)} mm it is squeezed out of round in the chuck.`, `Make it ${fmt(lim)} mm or more.`, { marks: thin });
    if (r.otherArea > 0.01 * F.area) add('info', 'Needs a second operation', `${fmt(r.otherArea / 100)} cm² isn’t round about the axis, so it is milled or drilled after turning.`, 'Turn these features round, or accept the extra set-up.', { marks: r.other });
    holeChecks(F, add); if (!out.some(c => c.level !== 'info')) add('ok', 'Ready to turn', `Ø${fmt(r.D)} × ${fmt(r.L)} mm.`);
  } else if (key === 'welding') {
    const fr = F.frame; if (!fr) { add('fail', 'Not a frame', 'Welding is priced for frames made with the Frame tool.', 'Pick another process.'); return out; }
    const open = joints(fr).filter(j => !j.welded); if (open.length) add('warn', `${s_(open.length, 'joint')} without a weld`, 'The price below assumes a fillet weld as big as the wall there.', 'Set the weld under Frame, Weld.');
    const big = fr.welds.filter(w => w.type === 'fillet' && w.member != null && w.leg > 1.5 * w.wall); if (big.length) add('warn', 'Weld too big for the wall', `A ${fmt(big[0].leg)} mm fillet on a ${fmt(big[0].wall)} mm wall burns through and pulls the frame out of square.`, `Use a leg of about ${fmt(big[0].wall)} mm.`);
    if (fr.sharp < 30) add('warn', `Tight corner: ${fmt(fr.sharp, 0)}°`, 'The torch can’t reach into a corner under about 30°.', 'Open the angle, or weld from the outside only.');
    for (const w of fr.warnings) add('warn', 'Frame', w);
    if (!out.length) add('ok', 'Ready to weld', `${s_(fr.members.length, 'member')}, ${s_(joints(fr).length, 'joint')}.`);
  } else if (key === 'print') {
    const r = F.print(base(m).key); for (const c of r.checks) if (c.level !== 'ok') out.push(Object.assign(wrap(c), c.title === 'Walls too thin' ? { marks: r.marks.thin } : c.title === 'Needs support' ? { marks: r.marks.support } : {}));
    if (!out.length) add('ok', 'Ready to print', r.checks[0].detail);
  } else { // moulding, sand, diecast: a tool that opens
    const p = F.pull(), w = F.walls(), sand = key === 'sand', deg = 1, [lo, hi] = key === 'moulding' ? MOULD[base(m).key].slice(1) : sand ? [CAST[base(m).group || 'Steel'][1], 1e9] : [1, 6], tool = key === 'moulding' ? 'mould' : sand ? 'pattern' : 'die';
    if (p.hiddenArea > 0.005 * F.area) add('warn', 'Undercuts', `${fmt(p.hiddenArea / 100)} cm² is hidden when the ${tool} opens along ${AX[p.axis]}. ${sand ? 'Each one needs a sand core.' : 'Each one needs a sliding side core.'}`, 'Open these faces towards one side.', { marks: p.hidden });
    if (p.flatArea > 0.01 * F.area) add('warn', 'No draft', `${fmt(p.flatArea / 100)} cm² of wall runs straight along ${AX[p.axis]}, so the part ${sand ? 'tears the sand' : 'sticks and scrapes'} as it comes out.`, `Slope the walls by ${sand ? '1 to 2' : deg}° (Draft in Part Design).`, { marks: p.flat });
    const thin = w.under(lo); if (areaOf(thin) > 0.02 && w.lo < lo) add('fail', 'Walls too thin', `Some are about ${fmt(w.lo)} mm; ${m.label} needs ${fmt(lo)} mm to fill the ${sand ? 'mould' : tool}.`, `Make them ${fmt(lo)} mm or more.`, { marks: thin });
    if (w.hi > hi) add('warn', 'Walls too thick', `Up to about ${fmt(w.hi)} mm. Over ${fmt(hi)} mm it cools slowly and leaves sink marks or voids.`, 'Hollow it out (Shell) and stiffen it with ribs.', { marks: w.over(hi) });
    else if (w.lo > 0 && w.mid < 0.5 * Math.min(...F.size) && w.hi / w.mid > (sand ? 3 : 2)) add('warn', 'Uneven walls', `About ${fmt(w.mid)} mm in most places and ${fmt(w.hi)} mm in others. The thick places shrink later and warp the part.`, 'Keep the walls close to one thickness.', { marks: w.over((sand ? 3 : 2) * w.mid) });
    if (!out.length) add('ok', `Ready for a ${tool}`, `Opens along ${AX[p.axis]}, walls about ${fmt(w.mid)} mm.`);
  }
  return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
}

/* =================== the price =================== */
const BARS = [6, 8, 10, 12, 16, 20, 22, 25, 28, 32, 36, 40, 45, 50, 56, 63, 71, 75, 80, 90, 100, 110, 125, 140, 150, 160, 180, 200, 220, 250, 280, 300, 350, 400, 450, 500];
const barFor = d => BARS.find(b => b >= d - 1e-6) || Math.ceil(d / 50) * 50;
// joints that get a weld: every butted or coped end, and every mitred pair once
function joints(fr) {
  return fr.members.flatMap(m => m.ends.filter(e => e.kind === 'butt' || e.kind === 'cope' || (e.kind === 'mitre' && !e.second)).map(e => ({ member: m, end: e, welded: fr.welds.some(w => w.node === e.node && w.member === m.id) })));
}
const round2 = v => { const p = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p; };
function toolCost(key, F, qty) { // ₹: { label, low, high, value, cavities }
  const p = F.pull(), cm2 = p.proj / 100, side = p.hiddenArea > 0.005 * F.area ? clamp(Math.round(p.hiddenArea / (0.05 * F.area)), 1, 4) : 0;
  const cavities = key === 'moulding' ? qty > 50000 ? 4 : qty > 10000 ? 2 : 1 : 1;
  const mid = key === 'moulding' ? (80000 + 700 * cm2 + 60000 * side) * (1 + 0.6 * (cavities - 1)) : key === 'diecast' ? 250000 + 2500 * cm2 + 80000 * side : 8000 + 60 * cm2 + 5000 * side;
  return { label: { moulding: 'Mould', sand: 'Pattern', diecast: 'Die' }[key], low: round2(mid * 0.65), high: round2(mid * 1.6), value: round2(mid), cavities };
}
function estimate(key, F, o = {}) {
  const m = matOf(o.material), no = refuses(key, m); if (no) return { none: no };
  const shop = o.shop || {}, qty = Math.max(1, Math.round(o.qty || 1)), V = F.volume, S = F.sheet, ops = [], notes = [], cm = costMat(m, shop), g = base(m).group || 'Steel', own = (shop.prices || {})[priceKey(key, m)];
  const op = (type, rk, x) => ops.push(Object.assign({ type, rate: (shop.rates || {})[rk], setup: (shop.setup || {})[rk] }, x)); // undefined: the typical rate
  let mat = cm, stock, tooling = null, volume = V;
  // drilling: seconds a hole, and longer when no drill is that size
  const drill = () => (F.holes || []).reduce((s, h) => s + 12 + (h.tapped ? 20 : 0) + (h.depth > 5 * h.d ? 20 : 0) + (!h.tapped && !CK.isStandardDrill(h.d) ? 45 : 0), 0);
  if (key === 'laser') {
    const lz = F.laser(), t = S ? S.t : lz.info.thickness; if (!t) return { none: 'It isn’t flat, so there is no profile to cut.' };
    const wh = S ? S.size : lz.info.size.filter((_, i) => i !== lz.frame.w), cutter = o.cutter === 'plasma' ? 'plasma' : 'laser';
    let cut = lz.info.cutLength, pierces = lz.info.pierces; if (S) { const L = [S.outline, ...S.holes]; cut = L.reduce((s, h) => s + h.reduce((q, a, i) => { const b = h[(i + 1) % h.length]; return q + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0), 0); pierces = L.length; }
    stock = { w: wh[0] + 10, h: wh[1] + 10, t }; op(cutter, cutter, { thickness: t, job: o.job, cutLength: cut, pierces });
    const n = S ? S.bends.length : Math.max(0, o.bends | 0); // set-up time is once a batch: it is in the set-up charge
    if (n) op('bend', 'brake', { bends: n, setups: S ? new Set(S.bends.map(b => b.r)).size : Math.max(1, o.bendSetups | 0), length: S ? Math.max(...S.bends.map(b => b.len)) : o.bendLength || Math.max(...wh), thickness: t, setupMin: 0 });
    notes.push(`Cut from a ${fmt(stock.w)} × ${fmt(stock.h)} mm blank, ${fmt(t, 2)} mm thick.`);
  } else if (key === 'cnc') {
    const r = F.cnc((base(m).make || {}).cnc || 'steel'), k = Math.max(1, r.info.setups), st = F.size.map(v => Math.ceil(v + 6 - 1e-6)); stock = { volume: st[0] * st[1] * st[2] };
    op('mill', 'vmc', { job: o.job, removed: Math.max(0, stock.volume - V), area: F.area + drill() / 60 * cm.finish, setups: k, setupMin: 4 });
    notes.push(`Cut from a ${st.join(' × ')} mm block.`);
  } else if (key === 'turning') {
    const r = F.round(); if (!r) return { none: 'It isn’t round, so it can’t be turned.' };
    const d = barFor(r.D + 1), l = r.L + 5; stock = { d, l }; const area = Math.max(0, F.area - r.otherArea);
    op('turn', 'lathe', { removed: Math.max(0, Math.PI / 4 * d * d * l - V), area, tools: 3 + Math.min(3, new Set((F.holes || []).map(h => h.d)).size), handling: 45 + drill() });
    if (r.otherArea > 0.01 * F.area) op('mill', 'vmc', { removed: r.otherArea * 2, area: r.otherArea, setups: 1, setupMin: 4 });
    notes.push(`Turned from Ø${d} bar.`);
  } else if (key === 'welding') {
    const fr = F.frame; if (!fr) return { none: 'Welding is priced for frames made with the Frame tool.' };
    const J = joints(fr), kg = fr.members.reduce((s, x) => s + x.massPerM * x.length / 1000, 0), pk = fr.plates.reduce((s, p) => s + p.mass, 0), k = m.density / 7.85; // the section tables are for steel
    volume = (kg + pk) * k * 1e6 / m.density; stock = { volume: volume * 1.05 }; notes.push('With 5 % offcuts. Painting or galvanising is not included.');
    op('saw', 'saw', { cuts: fr.members.length * 2, area: fr.members.reduce((s, x) => s + x.massPerM / 7850e-6, 0) / Math.max(1, fr.members.length), copes: fr.members.reduce((s, x) => s + x.ends.filter(e => e.kind === 'cope').length, 0) });
    op('weld', 'weld', { welds: [...fr.welds, ...J.filter(j => !j.welded).map(j => ({ length: j.end.perim, area: j.member.wall * j.member.wall / 2 }))], joints: J.length, pieces: fr.members.length + fr.plates.length });
  } else if (key === 'print') {
    const b = base(m).key, r = F.print(b), tech = MK.PROCESSES.print.materials[b].tech; mat = { label: m.label, density: m.density, rate: +own || m.rate || PRINT[b], uts: 1 }; stock = { volume: r.est.usedMassG / m.density * 1000 }; volume = Math.min(V, stock.volume); // mostly infill
    op('run', tech, { key: tech, seconds: r.est.seconds, what: r.est.note });
  } else if (key === 'moulding') {
    const [rate] = MOULD[base(m).key], w = F.walls(), t = clamp(w.mid, 0.6, 12); tooling = toolCost(key, F, qty); const n = tooling.cavities;
    mat = { label: m.label + ' granules', density: m.density, rate: +own || rate, uts: 1 }; stock = { volume: V * 1.08 };
    op('run', 'mould', { key: 'mould', seconds: (12 + 2.3 * t * t) / n, what: `${fmt(12 + 2.3 * t * t, 0)} s a shot${n > 1 ? `, ${n} at a time` : ''}, ${fmt(t)} mm walls` });
  } else {
    const [metal] = CAST[g] || CAST.Steel, sand = key === 'sand'; tooling = toolCost(key, F, qty);
    mat = { label: m.label + ' metal', density: m.density, rate: +own || metal, uts: 1 }; stock = { volume: V * (sand ? 1.2 : 1.1) }; // runners go back in the furnace; this is loss and machining allowance
    const kg = V * m.density / 1e6, w = F.walls();
    if (sand) op('run', 'foundry', { key: 'foundry', seconds: 240 + 60 * Math.sqrt(F.pull().proj / 100) + 90 * kg, what: 'mould, pour, clean off' });
    else op('run', 'diecast', { key: 'diecast', seconds: 35 + 3 * clamp(w.mid, 1, 10) ** 1.5 + 10, what: 'shot and trim' });
    notes.push('As cast. Machining of holes and faces is extra.');
  }
  if (key === 'cnc' || key === 'turning') { // reaming, grinding and measuring for sizes with a tight tolerance
    const T = tight(F).map(t => tightWork(t, t.grade)).filter(w => w.seconds), k = key === 'cnc' ? 'vmc' : 'lathe';
    if (T.length) op('run', k, { key: k, seconds: T.reduce((s, w) => s + w.seconds, 0), setup: 0, what: `${s_(T.length, 'size')} held to a tolerance: ${[...new Set(T.map(w => w.how))].join(', ')}` });
  }
  const quoted = +(o.tooling || {})[key]; if (tooling && quoted > 0) tooling = Object.assign(tooling, { value: quoted, quoted: true });
  const e = CS.estimate({ material: mat, volume, stock, qty, ops, tooling, gst: o.gst, interState: o.interState });
  return Object.assign(e, { process: key, notes });
}

/* =================== paying less =================== */
const CHEAPER = { ss316: ['ss304', 'if it isn’t near salt or chemicals'], al7075: ['al6061', 'if 6061 is strong enough'], en24: ['en8', 'if EN8 is strong enough'], en19: ['en8', 'if EN8 is strong enough'], e350: ['ms', 'if E250 is strong enough'], ti64: ['al7075', 'if the heat and load allow it'], cu: ['brass', 'if it doesn’t carry current'], pc: ['abs', 'if ABS is strong and clear enough'] };
function suggest(key, F, o = {}) {
  const now = estimate(key, F, o), out = []; if (now.none) return out;
  const qty = now.qty, est = (k, x) => { try { return estimate(k, F, Object.assign({}, o, { job: null }, x)); } catch (_) { return { none: 'x' }; } }, was = o.job ? est(key, {}) : now;
  const add = (kind, text, e, extra) => { if (!e.none && was.unit - e.unit > Math.max(1, 0.03 * was.unit)) out.push(Object.assign({ kind, text, save: was.unit - e.unit, unit: e.unit }, extra)); };
  const odd = (F.holes || []).filter(h => !h.tapped && !CK.isStandardDrill(h.d));
  if (odd.length && (key === 'cnc' || key === 'turning')) { const f = Object.assign({}, F, { holes: F.holes.map(h => odd.includes(h) ? Object.assign({}, h, { d: parseFloat(CK.nearestDrills(h.d)[0].slice(1)) }) : h) }); add('drill', `use standard drill sizes for ${s_(odd.length, 'hole')}`, estimate(key, f, Object.assign({}, o, { job: null }))); }
  if (key === 'turning') { const r = F.round(), d = barFor(r.D + 1), i = BARS.indexOf(d), sm = BARS[i - 1]; if (sm && r.D - (sm - 1) <= 0.06 * r.D) { const f = Object.assign({}, F, { round: () => Object.assign({}, r, { D: sm - 1 }), volume: F.volume * ((sm - 1) / r.D) ** 2 }); add('bar', `make it Ø${sm - 1}, to come out of Ø${sm} bar`, estimate(key, f, Object.assign({}, o, { job: null }))); } }
  if (key === 'cnc') { const mk = (base(matOf(o.material)).make || {}).cnc || 'steel', r = F.cnc(mk); if (r.info.setups > 2) { const f = Object.assign({}, F, { cnc: () => Object.assign({}, r, { info: Object.assign({}, r.info, { setups: 2 }) }) }); add('setups', `reach everything from two opposite sides (${r.info.setups} set-ups now)`, estimate(key, f, Object.assign({}, o, { job: null }))); } }
  const m = matOf(o.material), c = CHEAPER[base(m).key]; if (c && !refuses(key, MT.MATERIALS[c[0]])) add('material', `use ${MT.MATERIALS[c[0]].label}, ${c[1]}`, est(key, { material: MT.MATERIALS[c[0]] }), { material: c[0] });
  for (const p of classify(F, o)) { // another process that would really work
    if (p.key === key) continue; const e = est(p.key, {}); if (e.none || e.unit >= was.unit) continue;
    if (!checks(p.key, F, o).some(x => x.level === 'fail')) add('process', `have it ${PROCESSES[p.key].short}`, e, { process: p.key });
  }
  out.sort((a, b) => b.save - a.save); const top = out.filter((x, i) => x.kind !== 'process' || out.findIndex(y => y.kind === 'process') === i).slice(0, 2);
  for (const q of [2, 5, 10].map(k => k * qty)) { const e = est(key, { qty: q }); if (!e.none && was.unit - e.unit > 0.15 * was.unit) { add('qty', `order ${q} at a time`, e, { qty: q }); if (out[out.length - 1].kind === 'qty') top.push(out[out.length - 1]); break; } }
  return top.slice(0, 3);
}

/* =================== all of it =================== */
function run(part, o = {}, F = null) {
  F = F || analyse(part); const m = matOf(o.material), opt = Object.assign({}, o, { material: m }), list = classify(F, opt), auto = !(o.process && PROCESSES[o.process]), key = auto ? list.length ? list[0].key : '' : o.process;
  const options = Object.keys(PROCESSES).map(k => ({ key: k, label: PROCESSES[k].label, no: refuses(k, m) || (k === 'welding' && !F.frame ? 'Only for frames.' : '') }));
  if (!key) return { process: '', auto, why: '', options, est: { none: `Planform has no shop figures for ${m.label}.` }, checks: [], cheaper: [] };
  const hit = list.find(x => x.key === key), est = estimate(key, F, opt);
  return { process: key, auto, why: hit ? hit.why : '', options, est, checks: checks(key, F, opt), cheaper: o.quick ? [] : suggest(key, F, opt), sure: !F.part.imported, pieces: F.frame ? 1 : F.part.pieces || 1 };
}
return { PROCESSES, MOULD, PRINT, CAST, BARS, run, analyse, classify, checks, estimate, suggest, refuses, costMat, priceKey, sheetFacts, frameFacts, holesOf, joints, toolCost, barFor };
});
