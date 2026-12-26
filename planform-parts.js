// Planform standard parts: screws, nuts, washers, bearings, pulleys, profiles... made from the dimension tables of
// their standards by code (no AI, no downloads), as Part Design bodies, so every part is an exact solid in EXACT
// mode, in STEP, in drawings and in mass properties, and can be opened and edited like any body.
//
//   register(family)     add a family of parts (planform-parts-*.js files do this for their families)
//   make(spec)           build one part: { spec, body: { features }, name, designation, refs, volume, mass, ... }
//   query(text)          read what the user typed ("m6 csk 16", "1/4 bsw hex 1 inch", "6204") into specs, best first
//   catalog()            the families, by category, for the Insert dialog
//   keyOf / parseKey     'sp:' keys that name a standard part in an assembly
//
// A family:
//   { id, label, category, standards: [...], aliases: ['allen', 'shcs', ...],
//     thread: 'metric' | 'inch' | 'pipe' | null,            // what kind of size the query parser looks for
//     sizes(o) -> ['M3', ...],                               // the sizes the standard o.std has
//     lengths?(o) -> [stock lengths, mm] or null,            // what is sold; omit when the part has no length
//     defaults: { std, size, length?, material, grade },
//     materials?: ['steel', 'a2', ...],                      // keys of MATERIALS, first is the default
//     build(o, G) -> refs?                                   // the geometry, with the builder G below
//     name(o), designation(o),                               // 'Countersunk screw ISO 10642 M6×16', 'ISO 10642 M6×16'
//     parse?(text) -> { spec: { size?, std?, ... }, score?, text? } | null // extra size words the common parser does not know;
//                                                            // text: the words it read, left out when the length is read
//     cutToLength?: true                                     // any length is sold (profiles, rod): lengths() are only suggestions
//   }
// A part's own frame: Z is its axis. Screws have the underside of the head (the seat) at z = 0, the head above and
// the shank going down to z = −L; countersunk heads have the top of the head at z = 0. Nuts and washers sit on z = 0.
// No dependencies besides planform-body.js and planform-standards.js; pages load it as window.PlanformParts.
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformParts = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const need = (name, file) => (root && root[name]) || (typeof require === 'function' ? require('./' + file) : null);
const BODY = () => need('PlanformBody', 'planform-body.js');
const STD = () => need('PlanformStandards', 'planform-standards.js');
const TAU = Math.PI * 2, IN = 25.4;
const rnd = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;

/* =================== materials =================== */
const MATERIALS = {
  steel: { label: 'Steel', density: 7.85, color: '#b9c0c7', grades: ['4.6', '5.6', '5.8', '8.8', '10.9', '12.9'] },
  black: { label: 'Steel, black oxide', density: 7.85, color: '#4a4f55', grades: ['8.8', '10.9', '12.9'] },
  zinc: { label: 'Steel, zinc plated', density: 7.85, color: '#c9d0d6', grades: ['4.6', '5.8', '8.8', '10.9'] },
  a2: { label: 'Stainless A2 (304)', density: 7.9, color: '#d5d9dd', grades: ['A2-70', 'A2-80'] },
  a4: { label: 'Stainless A4 (316)', density: 8.0, color: '#d5d9dd', grades: ['A4-70', 'A4-80'] },
  brass: { label: 'Brass', density: 8.5, color: '#c8a64b', grades: ['CuZn39Pb3'] },
  aluminium: { label: 'Aluminium', density: 2.7, color: '#d9dde1', grades: ['6061-T6', '6082-T6', '6063-T5'] },
  nylon: { label: 'Nylon', density: 1.14, color: '#efece2', grades: ['PA66'] },
  rubber: { label: 'Rubber (NBR)', density: 1.3, color: '#2c2c2c', grades: ['NBR 70'] },
  plastic: { label: 'Plastic (ABS)', density: 1.05, color: '#3d4148', grades: ['ABS'] },
};
const MATERIAL_WORDS = { ss: 'a2', stainless: 'a2', 'ss304': 'a2', '304': 'a2', a2: 'a2', a4: 'a4', '316': 'a4', ss316: 'a4', brass: 'brass', nylon: 'nylon',
  aluminium: 'aluminium', aluminum: 'aluminium', zinc: 'zinc', zp: 'zinc', galvanised: 'zinc', galvanized: 'zinc', black: 'black', 'black-oxide': 'black', steel: 'steel', ms: 'steel' };

/* =================== families =================== */
const FAMILIES = new Map();
function register(fam) {
  for (const k of ['id', 'label', 'category', 'standards', 'sizes', 'build', 'name', 'designation', 'defaults'])
    if (fam[k] == null) throw new Error(`standard part family ${fam.id || '?'}: ${k} is missing`);
  if (!/^[a-z0-9-]+$/.test(fam.id)) throw new Error(`standard part family id ${fam.id}: use a-z, 0-9 and -`);
  FAMILIES.set(fam.id, Object.assign({ aliases: [], thread: null, materials: ['steel'] }, fam));
  return fam;
}
const family = id => FAMILIES.get(id) || null;
const unregister = id => { const had = FAMILIES.delete(id); if (had) cache.clear(); return had; };
const families = () => [...FAMILIES.values()];
const CATEGORY_ORDER = ['Screws and bolts', 'Nuts', 'Washers', 'Pins', 'Inserts and rivets', 'Bearings', 'Shaft parts', 'Seals', 'Drives', 'Linear motion', 'Springs', 'Profiles and frames', 'Motors', 'Electronics', 'Product hardware', 'Pipe fittings', 'My families'];
function catalog() {
  const by = new Map();
  for (const f of families()) { if (!by.has(f.category)) by.set(f.category, []); by.get(f.category).push({ id: f.id, label: f.label, standards: f.standards.slice(), hasLength: !!f.lengths, defaults: Object.assign({}, f.defaults), materials: f.materials.slice() }); }
  const rank = c => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? 99 : i; };
  return [...by.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([category, items]) => ({ category, items }));
}

/* =================== specs =================== */
// a spec: { family, std, size, length?, material, grade, thread: 'cosmetic' | 'modelled', custom?: true (keep a length that is not sold) }
function sizesOf(fam, o) { return fam.sizes(o).map(String); }
function lengthsOf(spec) { const fam = family(spec.family); if (!fam || !fam.lengths) return []; return fam.lengths(normal(spec, true)); }
function normal(spec, loose) {
  const fam = family(spec && spec.family); if (!fam) throw new Error(`unknown standard part ${spec && spec.family}`);
  const o = Object.assign({ family: fam.id, thread: 'cosmetic' }, fam.defaults, spec);
  if (!o.material || !fam.materials.includes(o.material)) o.material = (spec.material && fam.materials.includes(spec.material)) ? spec.material : fam.defaults.material || fam.materials[0];
  if (!fam.standards.includes(o.std)) throw new Error(`${fam.label}: standard ${o.std} is not one of ${fam.standards.join(', ')}`);
  o.size = String(o.size);
  const sizes = sizesOf(fam, o);
  if (!sizes.includes(o.size)) throw new Error(`${fam.label} ${o.std}: no size ${o.size} (there are ${sizes.join(', ')})`);
  if (fam.lengths) { o.length = +o.length; if (!(o.length > 0)) throw new Error(`${fam.label}: give a length`); }
  else delete o.length;
  const M = MATERIALS[o.material];
  if (o.grade == null || (!loose && M && spec.material && spec.material !== fam.defaults.material && spec.grade == null)) o.grade = M && M.grades.includes(fam.defaults.grade) ? fam.defaults.grade : M ? M.grades[0] : '';
  o.thread = o.thread === 'modelled' ? 'modelled' : 'cosmetic';
  if (!o.custom) delete o.custom;
  return o;
}
// the stock length nearest L (ties go up), and a note when L is not one
function fitLength(spec, L) {
  const list = lengthsOf(Object.assign({}, spec, { length: spec.length || L || 1 })), fam = family(spec.family);
  if (!list.length || (fam && fam.cutToLength)) return { length: L, note: '' };
  if (list.some(x => Math.abs(x - L) < 1e-6)) return { length: L, note: '' };
  let best = list[0]; for (const x of list) if (Math.abs(x - L) < Math.abs(best - L) - 1e-9 || (Math.abs(Math.abs(x - L) - Math.abs(best - L)) < 1e-9 && x > best)) best = x;
  const lo = list[0], hi = list[list.length - 1];
  const why = L < lo ? `the shortest stock length is ${lo}` : L > hi ? `the longest stock length is ${hi}` : `${fmtLen(L)} is not a stock length`;
  return { length: best, note: `${why}; nearest ${fmtLen(best)}` };
}
const fmtLen = L => `${+L.toFixed(2)} mm`;

const enc = s => encodeURIComponent(String(s == null ? '' : s));
function keyOf(spec) {
  const o = normal(spec);
  return 'sp:' + [o.family, o.std, o.size, o.length ?? '', o.material, o.grade, o.thread === 'modelled' ? 'm' : '', o.custom ? 'c' : ''].map(enc).join('/');
}
function parseKey(key) {
  if (typeof key !== 'string' || !key.startsWith('sp:')) return null;
  const [fam, std, size, length, material, grade, th, custom] = key.slice(3).split('/').map(decodeURIComponent);
  try { return normal({ family: fam, std, size, length: length === '' ? undefined : +length, material, grade, thread: th === 'm' ? 'modelled' : 'cosmetic', custom: custom === 'c' || undefined }); } catch (_) { return null; }
}

/* =================== geometry builder =================== */
// Families describe their part with G, which writes Part Design features. Coordinates are mm in the part's frame.
// Shapes for a sketch: { poly: [[x, y], ...] }, { circle: [cx, cy, r] }, { path: [[x, y], { c: [cx, cy], cw }, [x, y], ...] }
// (a path's arc runs from the point before it to the point after it about c, clockwise when cw), or an array of
// shapes (loops inside others are holes). Planes: 'XY' (x, y; normal +Z), 'XZ' (x, z; normal −Y), 'YZ' (y, z; normal +X).
function builder(o) {
  const B = BODY(), body = { features: [] }, notes = [];
  const add = (type, extra) => { const f = B.newFeature(body, type, extra); body.features.push(f); return f; };
  function ents(shapes) {
    const list = Array.isArray(shapes) ? shapes : [shapes], out = []; let id = 1;
    const line = (a, b) => { if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9) out.push({ id: id++, t: 'line', layer: 2, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] } }); else id++; };
    const segIds = [];
    for (const s of list) {
      const ids = [];
      if (s.circle) { out.push({ id: id, t: 'circle', layer: 2, c: { x: s.circle[0], y: s.circle[1] }, r: s.circle[2] }); ids.push(id++); }
      else if (s.poly) { const P = s.poly; for (let i = 0; i < P.length; i++) { ids.push(id); line(P[i], P[(i + 1) % P.length]); } }
      else if (s.path) {
        const P = s.path, pts = P.filter(Array.isArray);
        if (!pts.length) throw new Error('a path needs points');
        for (let i = 0; i < P.length; i++) {
          if (!Array.isArray(P[i])) continue;
          let j = i + 1; while (j < P.length && !Array.isArray(P[j])) j++;
          const a = P[i], b = j < P.length ? P[j] : P.find(Array.isArray), arc = P[i + 1] && !Array.isArray(P[i + 1]) ? P[i + 1] : null;
          ids.push(id);
          if (arc) {
            const c = arc.c, r = Math.hypot(a[0] - c[0], a[1] - c[1]);
            let a0 = Math.atan2(a[1] - c[1], a[0] - c[0]), a1 = Math.atan2(b[1] - c[1], b[0] - c[0]);
            if (arc.cw) [a0, a1] = [a1, a0];
            out.push({ id: id++, t: 'arc', layer: 2, c: { x: c[0], y: c[1] }, r, a0: (a0 + TAU) % TAU, a1: (a1 + TAU) % TAU });
          } else line(a, b);
        }
      } else throw new Error('a shape is { poly }, { circle } or { path }');
      segIds.push(ids);
    }
    return { ents: out, nextId: id, segIds };
  }
  function sketch(plane, offset, shapes) {
    const e = ents(shapes), f = add('sketch', { support: { plane: plane || 'XY' }, offset: offset || 0 });
    f.sk.ents = e.ents; f.sk.nextId = e.nextId; return { f, segIds: e.segIds };
  }
  const G = {
    o, body, notes, add,
    sketch,
    // material from w = z0 to z1 along the plane's normal (XY: z), added or cut
    extrude(shapes, z0, z1, opt = {}) {
      const plane = opt.plane || 'XY', lo = Math.min(z0, z1), hi = Math.max(z0, z1);
      if (!(hi - lo > 1e-9)) throw new Error('an extrusion needs a length');
      if (opt.cut) { const s = sketch(plane, hi, shapes); return Object.assign(add('pocket', { sketch: s.f.id, length: hi - lo }), { segIds: s.segIds }); }
      const s = sketch(plane, lo, shapes); return Object.assign(add('pad', { sketch: s.f.id, length: hi - lo }), { segIds: s.segIds });
    },
    cut(shapes, z0, z1, opt = {}) { return G.extrude(shapes, z0, z1, Object.assign({}, opt, { cut: true })); },
    // a profile in (r, z) revolved about Z; it should run along the axis (r = 0) between its ends. face(i) names the
    // face swept by the side from point i to point i + 1 (counting only points, not arcs)
    revolve(path, opt = {}) {
      const P = path.map(p => Array.isArray(p) ? [p[0], p[1]] : p), s = sketch('XZ', 0, { path: P });
      const f = add(opt.cut ? 'groove' : 'revolution', { sketch: s.f.id, axis: 'V', angle: opt.angle || 360 });
      const ids = s.segIds[0];
      f.face = i => `${f.id}:side:${ids[i]}`;
      return f;
    },
    // a thread on a round face: cosmetic (drawn and noted) or modelled (cut as a helix) as the spec asks
    thread(face, size, opt = {}) {
      return add('thread', { face, size, standard: opt.standard || 'ISO', length: opt.length || 0, reversed: !!opt.reversed, mode: o.thread === 'modelled' && opt.model !== false ? 'modelled' : 'cosmetic' });
    },
    polar(features, count, opt = {}) { return add('polar', { features: features.map(f => f.id || f), axis: opt.axis || 'Z', origin: opt.origin || [0, 0, 0], angle: opt.angle || 360, count }); },
    linear(features, dir, length, count) { return add('linear', { features: features.map(f => f.id || f), dir, length, count }); },
    mirror(features, plane, origin) { return add('mirror', { features: features.map(f => f.id || f), plane, origin: origin || [0, 0, 0] }); },
    note(s) { notes.push(s); },
  };
  return G;
}

/* =================== shape helpers for families =================== */
const shapes = {
  // a regular polygon of n sides, s across flats (a flat at the top when flat is true), rotated by rot radians
  ngon(n, s, rot = 0) { const R = s / 2 / Math.cos(Math.PI / n); return { poly: Array.from({ length: n }, (_, i) => { const a = rot + Math.PI / n + i * TAU / n; return [R * Math.cos(a), R * Math.sin(a)]; }) }; },
  hex(s, rot = 0) { return shapes.ngon(6, s, rot); },
  circle(r, cx = 0, cy = 0) { return { circle: [cx, cy, r] }; },
  rect(w, h, cx = 0, cy = 0) { return { poly: [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]] }; },
  // a rectangle with round ends (a slot) along x
  slot(L, w, cx = 0, cy = 0) { const r = w / 2, a = L / 2 - r; return { path: [[cx - a, cy - r], [cx + a, cy - r], { c: [cx + a, cy] }, [cx + a, cy + r], [cx - a, cy + r], { c: [cx - a, cy] }] }; },
  // a cross (two bars of width w and length L), as a cross recess or a star
  cross(L, w) { const a = L / 2, b = w / 2; return { poly: [[-a, -b], [-b, -b], [-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b]] }; },
  // a hexalobular (Torx-like) socket approximated by a 12-gon star of outer diameter A
  star(A, n = 6) { const ro = A / 2, ri = ro * 0.72; return { poly: Array.from({ length: 2 * n }, (_, i) => { const r = i % 2 ? ri : ro, a = i * Math.PI / n; return [r * Math.cos(a), r * Math.sin(a)]; }) }; },
};

/* =================== making a part =================== */
const cache = new Map();
function make(spec, opts = {}) {
  const o = normal(spec), fam = family(o.family), key = keyOf(o) + '|' + (opts.seg || 48);
  if (!opts.fresh && cache.has(key)) return cache.get(key);
  const warnings = [];
  if (fam.lengths && !o.custom) { const fit = fitLength(o, o.length); if (fit.note) { warnings.push(fit.note + ' (tick Custom length to keep it)'); o.length = fit.length; } }
  const G = builder(o), refs = fam.build(o, G) || defaultRefs(o);
  const B = BODY(), r = B.rebuild(G.body, { seg: opts.seg || 48 });
  for (const f of G.body.features) { const x = r.results[f.id]; if (!x || !x.ok) throw new Error(`${fam.label} ${o.size}: ${f.name} failed: ${x ? x.error : 'not built'}`); if (x.warn) warnings.push(x.warn); }
  const M = MATERIALS[o.material] || MATERIALS.steel;
  const out = {
    spec: o, key: keyOf(o), family: fam.id, category: fam.category, body: G.body, name: fam.name(o), designation: designation(o),
    material: M.label, density: M.density, color: o.color || M.color, refs, volume: r.volume, mass: rnd(r.volume * M.density / 1000, 2), // g
    warnings: warnings.concat(G.notes), threads: r.threads, soup: r.soup, standard: o.std,
  };
  cache.set(key, out); if (cache.size > 400) cache.delete(cache.keys().next().value);
  return out;
}
function designation(o) {
  const fam = family(o.family), base = fam.designation(o), M = MATERIALS[o.material];
  return base + (o.grade ? ` – ${o.grade}` : '') + (M && o.material !== (fam.defaults.material || fam.materials[0]) && !/^A[24]-|PA|CuZn|60\d\d/.test(o.grade || '') ? `, ${M.label.toLowerCase()}` : '');
}
const name = spec => { const o = normal(spec); return family(o.family).name(o); };
function defaultRefs(o) { return { axis: { type: 'axis', p: [0, 0, 0], n: [0, 0, 1], r: 0 }, base: { type: 'plane', p: [0, 0, 0], n: [0, 0, -1] } }; }

// the Planform 3D object for a part: a Part Design body that remembers the spec it was made from
function object3d(spec, opts = {}) {
  const m = make(spec, opts);
  return { kind: 'body', name: m.name, color: m.color, params: { features: m.body.features, seg: opts.seg || 48 }, std: { spec: m.spec, key: m.key, designation: m.designation, material: m.material, mass: m.mass } };
}

/* =================== reading what the user typed =================== */
const FRACTION = '(?:\\d+-\\d+\\/\\d+|\\d+\\/\\d+|#\\d+|\\d+(?:\\.\\d+)?)';
const INCH_SIZE = new RegExp(`(?:^|\\s)(${FRACTION})(?:"|in\\b|inch\\b)?\\s*(?:-\\s*(\\d+))?\\s*(unc|unf|bsw|bsf|unef)\\b`);
const PIPE_SIZE = new RegExp(`(?:^|\\s)(?:(g|r|rc|rp)\\s*(${FRACTION})|(${FRACTION})(?:"|\\s*inch)?\\s*(bsp|bspp|bspt|npt|nptf))\\b`);
function frac(s) { s = String(s); if (s.startsWith('#')) return null; const m = /^(\d+)-(\d+)\/(\d+)$/.exec(s); if (m) return +m[1] + m[2] / m[3]; const f = /^(\d+)\/(\d+)$/.exec(s); if (f) return f[1] / f[2]; return +s; }
// pull a length out of the words left: "x 16", "×16", "16mm", "l16", "length 16", "1 inch", "3/4 in", or a bare number
function readLength(t, inch) {
  let m = /(?:^|\s)(?:x|l|length|len|long)\s*(\d+-\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*(mm|in|inch|inches|")?/.exec(t)
    || /(?:^|\s)(\d+-\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*(mm|in|inch|inches|")(?:\s|$)/.exec(t)
    || /(?:^|\s)(\d+-\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(?:\s|$)/.exec(t);
  if (!m) return null;
  const v = frac(m[1]), unit = m[2];
  const inches = unit ? /in|"/.test(unit) : inch && (/\//.test(m[1]) || v <= 6);
  return { length: rnd(inches ? v * IN : v, 3), inches: !!inches, text: m[0] };
}
function readMaterial(t) { for (const w of t.split(/\s+/)) if (MATERIAL_WORDS[w]) return MATERIAL_WORDS[w]; return null; }
function readGrade(t) { const m = /(?:^|\s)(4\.6|4\.8|5\.6|5\.8|6\.8|8\.8|10\.9|12\.9|a2-70|a2-80|a4-70|a4-80)(?:\s|$)/.exec(t); return m ? m[1].toUpperCase().replace(/^(A\d)-/, '$1-') : null; }
function tidy(q) {
  return String(q || '').toLowerCase().replace(/[×*]/g, ' x ').replace(/(\d)\s*x\s*(\d)/g, '$1 x $2').replace(/\bm\s+(\d)/g, 'm$1')
    .replace(/[,;()]/g, ' ').replace(/\s+/g, ' ').trim();
}
// what kind of size the text names: { kind: 'metric', size: 'M6', pitch? } | { kind: 'inch', size: '1/4', tpi?, system } | { kind: 'pipe', size, system }
function readSize(t) {
  let m = INCH_SIZE.exec(t);
  if (m) return { kind: 'inch', size: m[1], tpi: m[2] ? +m[2] : null, system: m[3].toUpperCase(), text: m[0] };
  m = new RegExp(`(?:^|\\s)(${FRACTION})\\s*-\\s*(\\d+)(?=\\s|$)`).exec(t);
  if (m && +m[2] >= 4) {
    const St = STD(), sys = ['UNC', 'UNF', 'BSW', 'BSF'].find(k => St.INCH_SYSTEMS[k][m[1]] === +m[2]);
    if (sys) return { kind: 'inch', size: m[1], tpi: +m[2], system: sys, text: m[0] };
  }
  m = PIPE_SIZE.exec(t);
  if (m) { const sys = (m[1] || m[4]).toLowerCase(); return { kind: 'pipe', size: m[2] || m[3], system: /npt/.test(sys) ? 'NPT' : /^(r|rc|bspt)$/.test(sys) ? 'R' : 'G', text: m[0] }; }
  m = /(?:^|\s)m(\d+(?:\.\d+)?)(?:\s*x\s*(\d+(?:\.\d+)?))?/.exec(t);
  if (m) {
    const size = 'M' + +m[1], second = m[2] != null ? +m[2] : null, fine = second != null && second < 4 && second < +m[1] * 0.2 + 0.01;
    return { kind: 'metric', size, pitch: fine ? second : null, length: second != null && !fine ? second : null, text: fine ? m[0] : `m${m[1]}` };
  }
  m = new RegExp(`(?:^|\\s)(${FRACTION})(?:"|\\s*inch)?(?=\\s|$)`).exec(t);
  if (m && /[\/#]/.test(m[1])) return { kind: 'inch', size: m[1], tpi: null, system: null, text: m[0] };
  return null;
}
function words(t) { return t.split(/\s+/).filter(Boolean); }
function aliasScore(fam, t) {
  let best = 0;
  const W = new Set(words(t));
  for (const a of [fam.label.toLowerCase(), ...fam.aliases]) {
    const aw = words(a.toLowerCase()), hit = aw.every(w => W.has(w) || t.includes(w));
    if (hit) best = Math.max(best, aw.join(' ').length + (aw.length > 1 ? 2 : 0));
  }
  for (const s of fam.standards) { const n = s.toLowerCase().replace(/\s+/g, ' '); const num = (/\d+/.exec(n) || [''])[0]; if (t.includes(n) || (num.length >= 3 && new RegExp(`(?:^|\\s|din|iso|is)${num}(?:\\s|$)`).test(t))) best = Math.max(best, 20); }
  return best;
}
// read a request into specs, best first: [{ spec, score, note, family, label }]
function query(text, opts = {}) {
  const t = tidy(text); if (!t) return [];
  const size = readSize(t), material = readMaterial(t), grade = readGrade(t);
  let rest = size ? t.replace(size.text, ' ') : t;
  if (grade) rest = rest.replace(grade.toLowerCase(), ' ');
  rest = rest.replace(/(?:^|\s)(?:iso|din|is|en|asme|ansi|bs|jis)\s*[\d.]+(?:-\d+)?(?=\s|$)/g, ' ');
  const found = [];
  for (const fam of families()) {
    let s = aliasScore(fam, t), spec = { family: fam.id };
    const extra = fam.parse ? fam.parse(t, { size }) : null;
    if (extra) { Object.assign(spec, extra.spec || extra); s = Math.max(s, extra.score || 10) + (s ? 5 : 0); }
    if (!s && !(size && opts.anySize)) continue;
    if (size && !(extra && (extra.spec || extra).size)) {
      if (fam.thread !== size.kind) continue;
      spec.size = size.size;
      if (size.kind === 'inch' && fam.inchStd && !spec.std) { const std = fam.inchStd(size); if (!std) continue; spec.std = std; }
      if (size.kind === 'pipe' && fam.pipeStd && !spec.std) { const std = fam.pipeStd(size); if (!std) continue; spec.std = std; }
      if (size.pitch && fam.pitchOk) { if (!fam.pitchOk(size)) continue; spec.pitch = size.pitch; }
    }
    // the standard named in the text wins over the family's default
    const named = fam.standards.find(sd => { const n = sd.toLowerCase(); const num = (/\d+/.exec(n) || [''])[0]; return t.includes(n) || (num.length >= 3 && new RegExp(`(?:^|\\s|din|iso|is)${num}(?:\\s|$)`).test(t)); });
    if (named) spec.std = named;
    if (material && fam.materials.includes(material)) spec.material = material;
    if (grade) spec.grade = grade;
    let o; try { o = normal(Object.assign({}, spec, fam.lengths ? { length: fam.defaults.length } : {}), true); } catch (_) { continue; }
    // a family's parse may read the length itself ({ spec, score, length }) where its size words hold numbers ("key 8x7x40");
    // the words it read as its size (extra.text) are not a length ("2020 profile 500")
    const own = extra && extra.text ? rest.replace(extra.text, ' ') : rest;
    const notes = [], typed = (size && size.length) ? { length: size.length } : (extra && extra.length > 0) ? { length: +extra.length } : readLength(own, size && size.kind === 'inch');
    let bonus = typed ? (fam.lengths ? 4 : -2) : 0;
    if (fam.lengths) {
      const L = typed;
      if (L) {
        const fit = fitLength(o, L.length);
        o.length = fit.length; if (fit.note) notes.push(fit.note);
      } else notes.push(`length ${fmtLen(o.length)} (the usual one; type a length to change it)`);
    }
    try { o = normal(o); } catch (_) { continue; }
    found.push({ spec: o, score: s + bonus + (size ? 5 : 0) + (named ? 3 : 0), note: notes.join('; '), family: fam.id, label: fam.name(o) });
  }
  found.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return found.slice(0, opts.limit || 12);
}
// families whose name, alias, standard or category contains every word of text (for the browser's search box)
function search(text) {
  const t = tidy(text); if (!t) return families().map(f => f.id);
  const ws = words(t);
  return families().filter(f => { const hay = [f.label, f.category, ...f.aliases, ...f.standards].join(' ').toLowerCase(); return ws.every(w => hay.includes(w)); }).map(f => f.id);
}

/* =================== helpers for families =================== */
// ISO 888 preferred nominal lengths of bolts and screws, with the in-between lengths that are commonly stocked
const ISO888 = [2, 2.5, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200, 220, 240, 260, 280, 300];
const between = (list, lo, hi) => list.filter(x => x >= lo - 1e-9 && x <= hi + 1e-9);
// inch lengths: 1/8" steps to 1", 1/4" to 4", 1/2" to 6", in mm
const INCH_LENGTHS = (() => { const a = []; for (let x = 0.25; x <= 1 + 1e-9; x += 0.125) a.push(x); for (let x = 1.25; x <= 4 + 1e-9; x += 0.25) a.push(x); for (let x = 4.5; x <= 6 + 1e-9; x += 0.5) a.push(x); return a.map(x => rnd(x * IN, 3)); })();
const inchLabel = mm => { const x = mm / IN, w = Math.floor(x + 1e-9), f = Math.round((x - w) * 16); if (f === 0) return `${w}"`; let n = f, d = 16; while (n % 2 === 0) { n /= 2; d /= 2; } return w ? `${w}-${n}/${d}"` : `${n}/${d}"`; };

return { MATERIALS, register, unregister, family, families, catalog, normal, make, name, designation, keyOf, parseKey, query, search, fitLength, lengthsOf,
  object3d, builder, shapes, ISO888, INCH_LENGTHS, between, inchLabel, frac, tidy, readSize, readLength, IN, rnd, clearCache: () => cache.clear() };
});
