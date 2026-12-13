// Planform Sheet: sheet-metal parts. A part is a flat base (a rectangle or an outline from a sketch) with edge
// flanges on picked edges of the base; a flange can end in a hem, and a flange set in from the ends of its edge
// gets relief cuts. Every bend has an inside radius R and a K-factor (the neutral layer sits K·t in from the
// inside face), so the flat length of a bend through θ is the bend allowance θ·(R + K·t). build() gives the
// folded solid as triangles and the flat pattern (outline, holes, bend lines), toDXF() writes the flat pattern.
// Lengths are mm and angles degrees. No dependencies: Planform 3D loads it as window.PlanformSheet, node's test
// runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSheet = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const D2R = Math.PI / 180;

/* =================== materials and K-factors =================== */
// k: K-factor by R/t (the first row whose limit is above R/t applies). minR: smallest inside radius, × t.
// Air-bending values from common shop tables; set K by hand when your press brake's test bends say otherwise.
const MATERIALS = {
  crca: { label: 'Mild steel, cold rolled (CRCA)', density: 7.85, minR: 1, k: [[1, 0.33], [3, 0.40], [Infinity, 0.50]] },
  hr: { label: 'Mild steel, hot rolled (HR)', density: 7.85, minR: 1.5, k: [[1, 0.35], [3, 0.42], [Infinity, 0.50]] },
  gi: { label: 'Galvanised steel (GI)', density: 7.85, minR: 1, k: [[1, 0.33], [3, 0.40], [Infinity, 0.50]] },
  ss304: { label: 'Stainless steel 304', density: 8.0, minR: 1.5, k: [[1, 0.38], [3, 0.43], [Infinity, 0.50]] },
  al5052: { label: 'Aluminium 5052', density: 2.68, minR: 1, k: [[1, 0.35], [3, 0.42], [Infinity, 0.50]] },
};
function kFactor(mat, R, t) {
  const m = MATERIALS[mat] || MATERIALS.crca, q = t > 0 ? R / t : 0;
  for (const [lim, k] of m.k) if (q < lim) return k;
  return 0.5;
}
// bend allowance: the length of the neutral layer through a bend of `deg` degrees
const allowance = (deg, R, k, t) => Math.abs(deg) * D2R * (R + k * t);

/* =================== parameters =================== */
const DEFAULTS = { t: 2, r: 2, k: 0, mat: 'crca', w: 200, d: 120, outline: null, holes: [], flanges: [], forms: [], rw: 0, rd: 0, flat: false, loft: null };
// elongation a material takes before it tears, for the stretch of formed features (rough shop values)
const ELONG = { crca: 0.28, hr: 0.22, gi: 0.24, ss304: 0.40, al5052: 0.12 };
const FLANGE = { edge: 0, h: 25, angle: 90, up: true, in0: 0, in1: 0, relief: 'rect', hem: '', hemLen: 8, hemGap: 0 };
const newFlange = (edge, extra) => Object.assign({}, FLANGE, { edge }, extra);
const area2 = P => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
// the base outline, counter-clockwise; edge i runs from point i to point i + 1
function baseOutline(p) {
  let P = Array.isArray(p.outline) && p.outline.length >= 3 ? p.outline.map(q => [+q[0], +q[1]]) : [[0, 0], [p.w, 0], [p.w, p.d], [0, p.d]];
  P = P.filter((q, i) => { const r = P[(i + 1) % P.length]; return Math.hypot(q[0] - r[0], q[1] - r[1]) > 1e-9; });
  return area2(P) < 0 ? P.reverse() : P;
}
// the sheet's working values: K from the material unless set, relief size from t and R unless set
function resolve(p) {
  const q = Object.assign({}, DEFAULTS, p);
  q.k = q.k > 0 ? q.k : kFactor(q.mat, q.r, q.t);
  q.reliefW = q.rw > 0 ? q.rw : q.t;
  q.reliefD = q.rd > 0 ? q.rd : q.r + q.t;
  return q;
}

/* =================== a flange's cross-section =================== */
// The flange is a chain of bends and straights leaving its base edge: u is the distance out from the edge (in the
// base's plane), w the height above the base's bottom face. The first bend starts at the edge (the base edge is
// the bend's tangent line). Every bend of a flange turns the same way: up (towards +w) or down.
function chain(f, q) {
  const segs = [{ arc: f.angle, r: q.r, kind: 'bend' }, { len: Math.max(0, f.h) }];
  if (f.hem === 'closed' || f.hem === 'open') segs.push({ arc: 180, r: f.hem === 'open' ? Math.max(0, f.hemGap) / 2 : 0, kind: 'hem' }, { len: Math.max(0, f.hemLen) });
  return segs;
}
// flat length of each segment, and where each bend starts along the flat strip
function flatChain(f, q) {
  let u = 0; const out = [];
  for (const s of chain(f, q)) {
    const L = s.arc != null ? allowance(s.arc, s.r, q.k, q.t) : s.len;
    out.push(Object.assign({ u0: u, u1: u + L, flatLen: L }, s)); u += L;
  }
  return { segs: out, length: u };
}
// sample the folded mid-surface: points [u, w] with the left normal, for both faces at ± t/2
function foldSection(f, q, step = 10) {
  const sg = f.up === false ? -1 : 1, h = q.t / 2;
  let px = 0, pw = h, dx = 1, dw = 0;
  const pts = [[px, pw, -dw * sg, dx * sg]]; // x, w, normal towards the inside of the bends
  for (const s of chain(f, q)) {
    if (s.arc != null) {
      const rho = s.r + h, a = s.arc * D2R, n = Math.max(2, Math.ceil(Math.abs(s.arc) / step));
      const cx = px - dw * sg * rho, cw = pw + dx * sg * rho; // centre on the inside of the bend
      for (let i = 1; i <= n; i++) {
        const phi = sg * a * i / n, c = Math.cos(phi), sn = Math.sin(phi);
        const rx = px - cx, rw = pw - cw;
        const ndx = dx * c - dw * sn, ndw = dx * sn + dw * c;
        pts.push([cx + rx * c - rw * sn, cw + rx * sn + rw * c, -ndw * sg, ndx * sg]);
        if (i === n) { px = pts[pts.length - 1][0]; pw = pts[pts.length - 1][1]; dx = ndx; dw = ndw; }
      }
    } else if (s.len > 0) { px += dx * s.len; pw += dw * s.len; pts.push([px, pw, -dw * sg, dx * sg]); }
  }
  // inner face (towards the bend centres) and outer face
  return { inner: pts.map(([x, w, nx, nw]) => [x + nx * h, w + nw * h]), outer: pts.map(([x, w, nx, nw]) => [x - nx * h, w - nw * h]) };
}

/* =================== triangles =================== */
// ear clipping for a simple polygon without holes (enough for the base when no triangulator is given)
function earClip(P) {
  const idx = P.map((_, i) => i), out = [];
  if (area2(P) < 0) idx.reverse();
  const cr = (a, b, c) => (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]);
  const inTri = (a, b, c, p) => cr(a, b, p) >= -1e-12 && cr(b, c, p) >= -1e-12 && cr(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cr(a, b, c) <= 1e-12) continue;
      if (idx.some(j => j !== a && j !== b && j !== c && inTri(a, b, c, j) && !(P[j][0] === P[a][0] && P[j][1] === P[a][1]) && !(P[j][0] === P[c][0] && P[j][1] === P[c][1]))) continue;
      out.push([a, b, c]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) { // degenerate: fan the rest
      for (let i = 1; i < idx.length - 1; i++) out.push([idx[0], idx[i], idx[i + 1]]);
      return out;
    }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
// a flat region (outline + holes) extruded from z0 to z1, as a closed triangle soup with outward normals.
// triangulate(outline, holes) gives index triples into outline.concat(...holes), like THREE.ShapeUtils.
function slab(outline, holes, z0, z1, triangulate) {
  const out = [], O = area2(outline) < 0 ? outline.slice().reverse() : outline;
  const H = (holes || []).map(h => area2(h) > 0 ? h.slice().reverse() : h);
  const all = O.concat(...H);
  const tris = triangulate && H.length ? triangulate(O, H) : earClip(O);
  for (const [a, b, c] of tris) {
    const A = all[a], B = all[b], C = all[c];
    const ccw = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) > 0;
    const [p, q] = ccw ? [B, C] : [C, B];
    out.push(A[0], A[1], z1, p[0], p[1], z1, q[0], q[1], z1);   // top, facing +z
    out.push(A[0], A[1], z0, q[0], q[1], z0, p[0], p[1], z0);   // bottom, facing -z
  }
  for (const L of [O, ...H]) for (let i = 0; i < L.length; i++) { // walls: outline ccw and holes cw keep material on the left
    const a = L[i], b = L[(i + 1) % L.length];
    out.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z0, b[0], b[1], z1, a[0], a[1], z1);
  }
  return out;
}
function signedVolume(P) {
  let v = 0;
  for (let i = 0; i < P.length; i += 9) v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  return v / 6;
}
function flip(P, from = 0) { for (let i = from; i < P.length; i += 9) for (let k = 0; k < 3; k++) { const t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; } }
// sweep a cross-section along an edge: map(u, w, s) -> [x, y, z]; s runs from s0 to s1
function sweep(sec, s0, s1, map) {
  const out = [], I = sec.inner, O = sec.outer, n = I.length, quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const ring = [...I, ...O.slice().reverse()]; // the closed section outline
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    quad(map(a[0], a[1], s0), map(b[0], b[1], s0), map(b[0], b[1], s1), map(a[0], a[1], s1));
  }
  for (let j = 0; j < n - 1; j++) { // end caps, as quads between the two faces
    quad(map(I[j][0], I[j][1], s0), map(O[j][0], O[j][1], s0), map(O[j + 1][0], O[j + 1][1], s0), map(I[j + 1][0], I[j + 1][1], s0));
    quad(map(I[j][0], I[j][1], s1), map(I[j + 1][0], I[j + 1][1], s1), map(O[j + 1][0], O[j + 1][1], s1), map(O[j][0], O[j][1], s1));
  }
  if (signedVolume(out) < 0) flip(out);
  return out;
}

/* =================== build: folded part and flat pattern =================== */
function edgeFrame(P, i) {
  const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const e = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return { a, b, L, e, n: [e[1], -e[0]] }; // n points out of a counter-clockwise outline
}
function build(params, opts = {}) {
  if (params && params.loft) return buildLoft(resolve(params), opts);
  const q = resolve(params), P = baseOutline(q), warnings = [];
  const flanges = (q.flanges || []).filter(f => f && f.edge >= 0 && f.edge < P.length);
  const byEdge = new Map(); for (const f of flanges) { if (byEdge.has(f.edge)) warnings.push(`Edge ${f.edge + 1} has more than one flange; only the first is used.`); else byEdge.set(f.edge, f); }
  if (q.t <= 0) warnings.push('The thickness must be greater than zero.');
  const mat = MATERIALS[q.mat] || MATERIALS.crca;
  if (q.r < mat.minR * q.t - 1e-9) warnings.push(`A ${q.r} mm inside radius is tighter than ${mat.minR}·t for ${mat.label}; the bend may crack.`);
  // relief notches and flange spans
  const spans = new Map(); // edge -> { s0, s1, f, flat }
  for (const [i, f] of byEdge) {
    const E = edgeFrame(P, i), s0 = Math.max(0, f.in0 || 0), s1 = E.L - Math.max(0, f.in1 || 0);
    if (s1 - s0 <= 1e-6) { warnings.push(`The flange on edge ${i + 1} is set in more than the edge is long.`); continue; }
    if (f.angle <= 0 || f.angle > 180) warnings.push(`Edge ${i + 1}: a flange angle is between 0° and 180°.`);
    spans.set(i, { s0, s1, f, E, fc: flatChain(f, q) });
  }
  // the base outline with relief notches cut in where a flange stops short of a corner
  const base = [];
  const relief = (E, s, side) => { // side -1: notch before s (flange starts at s), +1: after s
    const w = q.reliefW, d = q.reliefD, sa = side < 0 ? s - w : s, sb = side < 0 ? s : s + w, pt = (ss, u) => [E.a[0] + E.e[0] * ss + E.n[0] * u, E.a[1] + E.e[1] * ss + E.n[1] * u];
    return { sa, sb, pts: (kind) => {
      if (kind === 'round') { const out = [pt(sa, 0)], c = (sa + sb) / 2, rr = w / 2; out.push(pt(sa, -(d - rr))); for (let k = 1; k < 8; k++) { const a = Math.PI * k / 8; out.push(pt(c - rr * Math.cos(a), -(d - rr) - rr * Math.sin(a))); } out.push(pt(sb, -(d - rr)), pt(sb, 0)); return out; }
      return [pt(sa, 0), pt(sa, -d), pt(sb, -d), pt(sb, 0)];
    } };
  };
  const notchesOf = i => { const sp = spans.get(i); if (!sp || sp.f.relief === 'none') return []; const out = [];
    if (sp.s0 > 1e-6) { const r = relief(sp.E, sp.s0, -1); if (r.sa > 1e-6) out.push(r); else warnings.push(`Edge ${i + 1}: no room for a relief before the flange.`); }
    if (sp.E.L - sp.s1 > 1e-6) { const r = relief(sp.E, sp.s1, 1); if (r.sb < sp.E.L - 1e-6) out.push(r); else warnings.push(`Edge ${i + 1}: no room for a relief after the flange.`); }
    return out; };
  const flatOut = [], bends = [];
  for (let i = 0; i < P.length; i++) {
    const E = edgeFrame(P, i), sp = spans.get(i), nt = notchesOf(i), pt = (s, u) => [E.a[0] + E.e[0] * s + E.n[0] * u, E.a[1] + E.e[1] * s + E.n[1] * u];
    base.push(P[i]); flatOut.push(P[i]);
    const kind = sp ? sp.f.relief : 'rect';
    const before = nt.find(r => r.sb <= sp.s0 + 1e-9), after = nt.find(r => r.sa >= sp.s1 - 1e-9);
    if (before) { const pts = before.pts(kind); base.push(...pts); flatOut.push(...pts.slice(0, -1)); }
    if (sp) {
      const F = sp.fc.length;
      flatOut.push(pt(sp.s0, 0), pt(sp.s0, F), pt(sp.s1, F), pt(sp.s1, 0));
      for (const s of sp.fc.segs) if (s.arc != null) bends.push({ edge: i, kind: s.kind, angle: s.arc, up: sp.f.up !== false, r: s.r,
        a: pt(sp.s0, (s.u0 + s.u1) / 2), b: pt(sp.s1, (s.u0 + s.u1) / 2), from: [pt(sp.s0, s.u0), pt(sp.s1, s.u0)], to: [pt(sp.s0, s.u1), pt(sp.s1, s.u1)], allowance: s.flatLen });
    }
    if (after) { const pts = after.pts(kind); base.push(...pts); flatOut.push(...pts.slice(1)); }
  }
  const clean = L => L.filter((p, i) => { const r = L[(i + 1) % L.length]; return Math.hypot(p[0] - r[0], p[1] - r[1]) > 1e-9; });
  const flatOutline = clean(flatOut), baseLoop = clean(base);
  const fm = forms(q, P, warnings);
  const holes = (q.holes || []).filter(h => h && h.length >= 3).concat(fm.holes);
  // flanges that cross each other in the flat pattern can't be cut from one sheet
  if (selfCrosses(flatOutline)) warnings.push('Flanges overlap in the flat pattern. Set them in from the corner, or bend them the other way.');
  // folded solid: the base slab plus each flange swept along its edge
  const soupParts = [slab(baseLoop, holes, 0, q.t, opts.triangulate)];
  for (const [i, sp] of spans) {
    const sec = foldSection(sp.f, q, opts.step || 10), E = sp.E;
    soupParts.push(sweep(sec, sp.s0, sp.s1, (u, w, s) => [E.a[0] + E.e[0] * s + E.n[0] * u, E.a[1] + E.e[1] * s + E.n[1] * u, w]));
  }
  soupParts.push(fm.soup);
  const soup = [].concat(...soupParts);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of flatOutline) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const areaFlat = Math.abs(area2(flatOutline)) / 2 - holes.reduce((s, h) => s + Math.abs(area2(h)) / 2, 0);
  return { t: q.t, r: q.r, k: q.k, mat: q.mat, base: P, soup, warnings,
    forms: fm.list, flat: { outline: flatOutline, holes, bends, cuts: fm.cuts, marks: fm.marks, size: [x1 - x0, y1 - y0], min: [x0, y0], area: areaFlat, mass: areaFlat * q.t * mat.density * 1e-6 } };
}

/* =================== forming tools =================== */
// Formed features pressed into the base: louvre (one slit, a hood rising to H at the slit), lance (two slits, a
// bridge raised H with 45° ramps), dimple (round, D across, H deep, 45° wall, optional pierced hole d) and emboss
// (raised rectangle L × W, H high, 45° walls). The flat pattern keeps the blank as it is and carries the slits
// (cut), the pierced holes and the outlines of the forms; the metal stretches. stretch is the extra length the
// formed section has over the flat one, strain = stretch / flat length, checked against the material's elongation.
const FORM_DEFAULTS = {
  louvre: { L: 40, W: 8, H: 4 }, lance: { L: 30, W: 8, H: 4 }, dimple: { D: 20, H: 3, d: 0 }, emboss: { L: 40, W: 20, H: 2 },
};
const FORM_LABEL = { louvre: 'Louvre', lance: 'Lance', dimple: 'Dimple', emboss: 'Emboss' };
const newForm = (type, x, y, extra) => Object.assign({ type, x, y, ang: 0, up: true }, FORM_DEFAULTS[type], extra);
// the developed (formed) length across a feature, and its flat length
function formStretch(f) {
  if (f.type === 'louvre') return { flat: f.W, formed: Math.hypot(f.W, f.H) };
  if (f.type === 'lance') return { flat: f.L, formed: f.L - 2 * f.H + 2 * f.H * Math.SQRT2 };
  if (f.type === 'dimple') return { flat: f.D / 2, formed: Math.max(0, f.D / 2 - f.H) + f.H * Math.SQRT2 };
  return { flat: f.W, formed: f.W - 2 * f.H + 2 * f.H * Math.SQRT2 }; // emboss, across its width
}
function inPoly(P, x, y) { let w = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) w = !w; } return w; }
function forms(q, P, warnings) {
  const out = { soup: [], cuts: [], marks: [], holes: [], list: [] }, t = q.t, lim = ELONG[q.mat] || 0.2;
  (q.forms || []).forEach((f0, i) => {
    if (!f0 || !FORM_DEFAULTS[f0.type]) return;
    const f = Object.assign({}, FORM_DEFAULTS[f0.type], f0), c = Math.cos((f.ang || 0) * D2R), sn = Math.sin((f.ang || 0) * D2R), sg = f.up === false ? -1 : 1;
    const to = (x, y) => [f.x + x * c - y * sn, f.y + x * sn + y * c];
    const z0 = sg > 0 ? t : 0, Z = h => sg > 0 ? t + h : -h; // the form stands on the top face (up) or hangs below
    const st = formStretch(f), stretch = st.formed - st.flat, strain = st.flat > 0 ? stretch / st.flat : 0;
    const name = `${FORM_LABEL[f.type]} ${i + 1}`;
    out.list.push({ i, type: f.type, name, stretch, strain });
    if (strain > lim) warnings.push(`${name} stretches the metal ${Math.round(strain * 100)}%, more than ${esc0(q.mat)} takes (about ${Math.round(lim * 100)}%). Make it lower or longer.`);
    let foot;
    if (f.type === 'dimple') {
      const R = f.D / 2, n = 32, top = Math.max(0, R - f.H);
      foot = Array.from({ length: n }, (_, k) => to(R * Math.cos(2 * Math.PI * k / n), R * Math.sin(2 * Math.PI * k / n)));
      out.marks.push(foot);
      if (f.d > 0) out.holes.push(Array.from({ length: 24 }, (_, k) => to(f.d / 2 * Math.cos(-2 * Math.PI * k / 24), f.d / 2 * Math.sin(-2 * Math.PI * k / 24))));
      out.soup.push(...frustum(foot, Array.from({ length: n }, (_, k) => to(top * Math.cos(2 * Math.PI * k / n), top * Math.sin(2 * Math.PI * k / n))), z0, Z(f.H)));
    } else {
      const a = f.L / 2, b = f.W / 2;
      foot = [to(-a, -b), to(a, -b), to(a, b), to(-a, b)];
      out.marks.push(foot);
      if (f.type === 'louvre') {
        out.cuts.push([to(-a, b), to(a, b)]);
        // the hood: a ramp from the closed side up to the open slit, with its two end walls
        const ramp = [to(-a, -b), to(a, -b), to(a, b), to(-a, b)];
        out.soup.push(...wedge(ramp, z0, Z(f.H), sg));
      } else if (f.type === 'lance') {
        out.cuts.push([to(-a, -b), to(a, -b)], [to(-a, b), to(a, b)]);
        const h = Math.min(f.H, a);
        out.soup.push(...frustum(foot, [to(-a + h, -b), to(a - h, -b), to(a - h, b), to(-a + h, b)], z0, Z(f.H)));
      } else {
        const h = Math.min(f.H, a, b);
        out.soup.push(...frustum(foot, [to(-a + h, -b + h), to(a - h, -b + h), to(a - h, b - h), to(-a + h, b - h)], z0, Z(f.H)));
      }
    }
    const margin = 2 * t;
    if (!foot.every(p => inPoly(P, p[0], p[1])) || foot.some(p => P.some((_, j) => { const E = edgeFrame(P, j), s2 = Math.max(0, Math.min(E.L, (p[0] - E.a[0]) * E.e[0] + (p[1] - E.a[1]) * E.e[1])); return Math.hypot(p[0] - E.a[0] - E.e[0] * s2, p[1] - E.a[1] - E.e[1] * s2) < margin; })))
      warnings.push(`${name} is off the base or closer than 2·t to its edge.`);
  });
  return out;
}
const esc0 = m => (MATERIALS[m] || MATERIALS.crca).label;
// a closed solid between a bottom loop at z0 and a top loop (same count) at z1
function frustum(bot, top, z0, z1) {
  const P = [], n = bot.length, B = bot.map(p => [p[0], p[1], z0]), T = top.map(p => [p[0], p[1], z1]);
  for (let i = 1; i < n - 1; i++) { P.push(...B[0], ...B[i + 1], ...B[i]); P.push(...T[0], ...T[i], ...T[i + 1]); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; P.push(...B[i], ...B[j], ...T[j], ...B[i], ...T[j], ...T[i]); }
  if (signedVolume(P) < 0) flip(P);
  return P;
}
// a louvre hood: the footprint's far edge (corners 2, 3) raised to z1
function wedge(q4, z0, z1, sg) {
  const [a, b, c, d] = q4, A = [a[0], a[1], z0], B = [b[0], b[1], z0], C = [c[0], c[1], z0], D = [d[0], d[1], z0], C1 = [c[0], c[1], z1], D1 = [d[0], d[1], z1];
  const P = [...A, ...C, ...B, ...A, ...D, ...C, ...A, ...B, ...C1, ...A, ...C1, ...D1, ...B, ...C, ...C1, ...A, ...D1, ...D, ...D, ...D1, ...C1, ...D, ...C1, ...C];
  if (signedVolume(P) < 0) flip(P);
  return P;
}

/* =================== lofted bends =================== */
// A transition between two outlines (rectangle or circle) h apart, e.g. a square-to-round hopper. The surface is
// split into triangles between matching points of the two outlines; the flat pattern lays those triangles out
// one after another with their true side lengths (development by triangulation), cut open along one seam.
// Sizes are of the sheet's middle surface.
// A rectangle is its four corners; a circle n points. The triangles are added greedily, each time on the side whose
// new diagonal is shorter, so each side of a rectangle makes one flat triangle and each corner a cone of triangles.
function loftCurve(sh, n, a0) {
  if (sh.shape === 'circle') { const R = (sh.dia || 100) / 2; return Array.from({ length: n }, (_, k) => { const a = a0 + 2 * Math.PI * k / n; return [R * Math.cos(a), R * Math.sin(a)]; }); }
  const w = (sh.w || 100) / 2, d = (sh.d || 100) / 2;
  return [[w, -d], [w, d], [-w, d], [-w, -d]];
}
function loftPoints(L) {
  const n = Math.max(8, L.n || 48), B = L.bottom || { shape: 'rect', w: 200, d: 200 }, T = L.top || { shape: 'circle', dia: 100 };
  const rect = [B, T].find(x => x.shape !== 'circle'), a0 = rect ? Math.atan2(-(rect.d || 100), rect.w || 100) : 0;
  const bot = loftCurve(B, n, a0).map(p => [p[0], p[1], 0]);
  const top = loftCurve(T, n, a0).map(p => [p[0] + (L.ox || 0), p[1] + (L.oy || 0), L.h || 100]);
  return { bot, top };
}
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// place C to the left of A→B with |AC| = b, |BC| = a
function place(A, B, b, a) {
  const c = Math.hypot(B[0] - A[0], B[1] - A[1]), x = (b * b - a * a + c * c) / (2 * c), y = Math.sqrt(Math.max(0, b * b - x * x));
  const ux = (B[0] - A[0]) / c, uy = (B[1] - A[1]) / c;
  return [A[0] + ux * x - uy * y, A[1] + uy * x + ux * y];
}
function developLoft(bot, top) {
  const Na = bot.length, Nb = top.length, P = i => bot[i % Na], Q = j => top[j % Nb];
  const p2 = [[0, 0]], q2 = [[0, d3(bot[0], top[0])]], tris = [], flat = [];
  let i = 0, j = 0;
  while (i < Na || j < Nb) {
    const adv = j >= Nb ? 'p' : i >= Na ? 'q' : d3(P(i + 1), Q(j)) <= d3(P(i), Q(j + 1)) ? 'p' : 'q';
    if (adv === 'p') { p2.push(place(q2[j], p2[i], d3(Q(j), P(i + 1)), d3(P(i), P(i + 1)))); tris.push([P(i), P(i + 1), Q(j)]); flat.push([p2[i], p2[i + 1], q2[j]]); i++; }
    else { q2.push(place(q2[j], p2[i], d3(Q(j), Q(j + 1)), d3(P(i), Q(j + 1)))); tris.push([P(i), Q(j + 1), Q(j)]); flat.push([p2[i], q2[j + 1], q2[j]]); j++; }
  }
  return { outline: [...p2, ...q2.slice().reverse()], bottom: p2, top: q2, tris, flat };
}
function buildLoft(q, opts = {}) {
  const { bot, top } = loftPoints(q.loft), dev = developLoft(bot, top), t = q.t, h = t / 2, warnings = [], mat = MATERIALS[q.mat] || MATERIALS.crca;
  // the folded shell: the middle surface moved ± t/2 along vertex normals (averaged over the triangles at each point)
  const key = p => p.map(v => v.toFixed(6)).join(','), acc = new Map();
  const tn = tr => { const [a, b, c] = tr, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; };
  for (const tr of dev.tris) { const n = tn(tr), l = Math.hypot(...n) || 1; for (const p of tr) { const k = key(p), s0 = acc.get(k) || [0, 0, 0]; acc.set(k, [s0[0] + n[0] / l, s0[1] + n[1] / l, s0[2] + n[2] / l]); } }
  const off = (p, s) => { const n = acc.get(key(p)), l = Math.hypot(...n) || 1; return [p[0] + n[0] / l * s, p[1] + n[1] / l * s, p[2] + n[2] / l * s]; };
  const P = [], quad = (a, b, c, d) => P.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const [a, b, c] of dev.tris) { P.push(...off(a, h), ...off(b, h), ...off(c, h)); P.push(...off(a, -h), ...off(c, -h), ...off(b, -h)); }
  for (const L of [bot, top]) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; quad(off(a, -h), off(b, -h), off(b, h), off(a, h)); }
  if (signedVolume(P) < 0) flip(P);
  const area = dev.tris.reduce((s, tr) => s + Math.hypot(...tn(tr)) / 2, 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of dev.outline) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const bends = []; // a loft is rolled or brake-pressed in small steps along its triangle edges, not bent on lines
  if (selfCrosses(dev.outline)) warnings.push('The flat pattern overlaps itself; make it in two halves.');
  return { t, r: q.r, k: q.k, mat: q.mat, base: [], soup: P, warnings, forms: [], loft: { tris: dev.tris.length, area },
    flat: { outline: dev.outline, holes: [], bends, cuts: [], marks: [], size: [x1 - x0, y1 - y0], min: [x0, y0], area, mass: area * t * mat.density * 1e-6, bottom: dev.bottom, top: dev.top, tris: dev.flat } };
}

/* =================== convert a solid to sheet metal =================== */
// A prism (a convex outline extruded h) becomes a sheet-metal tray of the same outside size: the base is the
// outline set in by R + t, with a flange on every edge whose top meets the solid's top face.
function insetConvex(P, dist) {
  const n = P.length, lines = P.map((a, i) => { const E = edgeFrame(P, i); return { p: [a[0] - E.n[0] * dist, a[1] - E.n[1] * dist], e: E.e }; });
  return lines.map((L, i) => {
    const M = lines[(i - 1 + n) % n], den = M.e[0] * L.e[1] - M.e[1] * L.e[0];
    if (Math.abs(den) < 1e-12) return L.p;
    const t = ((L.p[0] - M.p[0]) * L.e[1] - (L.p[1] - M.p[1]) * L.e[0]) / den;
    return [M.p[0] + M.e[0] * t, M.p[1] + M.e[1] * t];
  });
}
function fromSolid(solid, opts = {}) {
  let P = (solid.outline || []).map(p => [p[0], p[1]]); if (area2(P) < 0) P.reverse();
  const t = opts.t > 0 ? opts.t : 2, r = opts.r >= 0 ? opts.r : t, h = solid.h, warnings = [];
  for (let i = 0; i < P.length; i++) { const a = P[(i - 1 + P.length) % P.length], b = P[i], c = P[(i + 1) % P.length]; if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-9) { warnings.push('The outline has an inside corner; flanges there would overlap. Only convex outlines convert cleanly.'); break; } }
  const fh = h - r - t; if (!(fh > 0)) warnings.push(`The solid is only ${h} mm tall; flanges need more than R + t = ${r + t} mm.`);
  const outline = insetConvex(P, r + t);
  const params = Object.assign({}, DEFAULTS, { t, r, k: opts.k || 0, mat: opts.mat || 'crca', outline, holes: solid.holes || [], flanges: outline.map((_, i) => newFlange(i, { h: Math.max(0, fh), relief: 'none' })) });
  return { params, warnings };
}
function selfCrosses(L) {
  const n = L.length, X = (a, b, c, d) => {
    const d1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), d2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    const d3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]), d4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
    return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
  };
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (i === 0 && j === n - 1) continue; if (X(L[i], L[(i + 1) % n], L[j], L[(j + 1) % n])) return true; }
  return false;
}
// the flat pattern as a plate t thick (for the Make panel's laser, plasma and CNC checks), at z = 0..t
function flatSoup(res, triangulate) { return slab(res.flat.outline, res.flat.holes, 0, res.t, triangulate); }
// flat length of a single bend between two straight legs (the textbook check)
const flatLength = (L1, L2, deg, R, k, t) => L1 + L2 + allowance(deg, R, k, t);

/* =================== DXF =================== */
// layers: CUT (outline and holes), BEND_UP / BEND_DOWN (bend centre lines), BEND_NOTES (text for the brake)
function toDXF(res, name = 'Flat pattern') {
  const o = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '4'];
  for (const [nm, col, lt] of [['CUT', 7, 'CONTINUOUS'], ['BEND_UP', 3, 'CONTINUOUS'], ['BEND_DOWN', 1, 'CONTINUOUS'], ['BEND_NOTES', 8, 'CONTINUOUS'], ['FORM', 5, 'CONTINUOUS']]) o.push('0', 'LAYER', '2', nm, '70', '0', '62', String(col), '6', lt);
  o.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
  const n = v => { const r = Math.round(v * 1e4) / 1e4; return String(Object.is(r, -0) ? 0 : r); };
  const line = (a, b, layer) => o.push('0', 'LINE', '8', layer, '10', n(a[0]), '20', n(a[1]), '30', '0', '11', n(b[0]), '21', n(b[1]), '31', '0');
  for (const L of [res.flat.outline, ...res.flat.holes]) for (let i = 0; i < L.length; i++) line(L[i], L[(i + 1) % L.length], 'CUT');
  for (const [a, b] of res.flat.cuts || []) line(a, b, 'CUT');
  for (const L of res.flat.marks || []) for (let i = 0; i < L.length; i++) line(L[i], L[(i + 1) % L.length], 'FORM');
  for (const b of res.flat.bends) {
    line(b.a, b.b, b.up ? 'BEND_UP' : 'BEND_DOWN');
    const mx = (b.a[0] + b.b[0]) / 2, my = (b.a[1] + b.b[1]) / 2, ang = Math.atan2(b.b[1] - b.a[1], b.b[0] - b.a[0]) / D2R;
    o.push('0', 'TEXT', '8', 'BEND_NOTES', '10', n(mx), '20', n(my + 1), '30', '0', '40', n(Math.max(2, res.t * 1.5)), '1', `${b.up ? 'UP' : 'DOWN'} ${n(b.angle)}° R${n(b.r)}${b.kind === 'hem' ? ' HEM' : ''}`, '50', n(ang));
  }
  o.push('0', 'ENDSEC', '0', 'EOF');
  return o.join('\n');
}
// the flat pattern as cut segments [x1, y1, x2, y2] (for planform-cam.js's laser(), which takes a profile)
function cutSegments(res) {
  const out = [];
  for (const L of [res.flat.outline, ...res.flat.holes]) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; out.push([a[0], a[1], b[0], b[1]]); }
  for (const [a, b] of res.flat.cuts || []) out.push([a[0], a[1], b[0], b[1]]);
  return out;
}
// an SVG picture of the flat pattern (cut lines solid, bend lines dashed)
function toSVG(res, opts = {}) {
  const pad = opts.pad ?? 10, [x0, y0] = res.flat.min, [w, h] = res.flat.size, n = v => (Math.round(v * 100) / 100).toString();
  const path = L => 'M' + L.map(p => `${n(p[0])} ${n(-p[1])}`).join('L') + 'Z';
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(x0 - pad)} ${n(-(y0 + h) - pad)} ${n(w + 2 * pad)} ${n(h + 2 * pad)}" class="sm-flat">`;
  s += `<path d="${[res.flat.outline, ...res.flat.holes].map(path).join('')}" fill="currentColor" fill-opacity=".08" fill-rule="evenodd" stroke="currentColor" stroke-width="${n(Math.max(w, h) / 400)}" vector-effect="non-scaling-stroke"/>`;
  for (const [a, b] of res.flat.cuts || []) s += `<line x1="${n(a[0])}" y1="${n(-a[1])}" x2="${n(b[0])}" y2="${n(-b[1])}" stroke="currentColor" vector-effect="non-scaling-stroke"/>`;
  for (const L of res.flat.marks || []) s += `<path d="${path(L)}" fill="none" stroke="#2a6fd6" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>`;
  for (const b of res.flat.bends) s += `<line x1="${n(b.a[0])}" y1="${n(-b.a[1])}" x2="${n(b.b[0])}" y2="${n(-b.b[1])}" stroke="${b.up ? '#1a9a4a' : '#c0392b'}" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`;
  return s + '</svg>';
}

return { FORM_DEFAULTS, FORM_LABEL, ELONG, newForm, formStretch, loftPoints, developLoft, fromSolid, insetConvex, MATERIALS, DEFAULTS, FLANGE, newFlange, kFactor, allowance, flatLength, resolve, baseOutline, chain, flatChain, foldSection,
  build, flatSoup, toDXF, toSVG, cutSegments, slab, earClip, signedVolume, edgeFrame };
});
