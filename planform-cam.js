// Planform CAM: toolpaths and G-code for laser or plasma cutting and 2.5D CNC milling, and a 3MF hand-off
// for 3D printing. Like planform-make.js it has no dependencies: Planform 3D loads it as window.PlanformCAM
// and node's test runner loads it with require(). All lengths are mm, feeds mm/min, times seconds.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformCAM = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* =================== 2D polygons =================== */
// A loop is an array of [x, y] points, closed implicitly. A region is a list of loops oriented so the
// inside is on the left: outer loops counter-clockwise, holes clockwise, islands in holes counter-clockwise.
const cross = (ax, ay, bx, by) => ax * by - ay * bx;
function area(loop) {
  let s = 0;
  for (let i = 0, n = loop.length; i < n; i++) { const p = loop[i], q = loop[(i + 1) % n]; s += p[0] * q[1] - q[0] * p[1]; }
  return s / 2;
}
function perimeter(loop) {
  let s = 0;
  for (let i = 0, n = loop.length; i < n; i++) { const p = loop[i], q = loop[(i + 1) % n]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return s;
}
// winding number of the loops around (x, y): a point is inside a region when it is above zero
function winding(loops, x, y) {
  let w = 0;
  for (const L of loops) for (let i = 0, n = L.length; i < n; i++) {
    const a = L[i], b = L[(i + 1) % n];
    if (a[1] <= y) { if (b[1] > y && cross(b[0] - a[0], b[1] - a[1], x - a[0], y - a[1]) > 0) w++; }
    else if (b[1] <= y && cross(b[0] - a[0], b[1] - a[1], x - a[0], y - a[1]) < 0) w--;
  }
  return w;
}
const inside = (loops, p) => winding(loops, p[0], p[1]) > 0;
const inLoop = (loop, p) => winding([loop], p[0], p[1]) !== 0;
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function distToLoops(loops, p) {
  let d = Infinity;
  for (const L of loops) for (let i = 0, n = L.length; i < n; i++) { const a = L[i], b = L[(i + 1) % n]; const s = segDist(p[0], p[1], a[0], a[1], b[0], b[1]); if (s < d) d = s; }
  return d;
}
// drop repeated points and points on a straight line between their neighbours
function simplify(loop, tol = 1e-7) {
  let pts = loop.filter((p, i) => { const q = loop[(i + 1) % loop.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > tol; });
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], p = pts[i], b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 0 && Math.abs(cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1])) / L < tol && (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]) >= 0) { pts.splice(i, 1); i--; changed = true; }
    }
  }
  return pts;
}
// join segments [x1, y1, x2, y2] that share end points into closed loops. Directed segments are only
// followed start to end; undirected ones (a DXF-style profile) either way. Open chains are dropped.
function chainSegments(segs, directed = false) {
  const key = (x, y) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)}`, at = new Map();
  const add = (k, e) => (at.get(k) || at.set(k, []).get(k)).push(e);
  segs.forEach((s, i) => { add(key(s[0], s[1]), [i, 0]); if (!directed) add(key(s[2], s[3]), [i, 1]); });
  const used = new Uint8Array(segs.length), loops = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const s = segs[i], start = key(s[0], s[1]), loop = [[s[0], s[1]]];
    let cur = [s[2], s[3]], closed = false;
    for (let guard = 0; guard <= segs.length; guard++) {
      const k = key(cur[0], cur[1]);
      if (k === start) { closed = true; break; }
      const next = (at.get(k) || []).find(([j]) => !used[j]); if (!next) break;
      const [j, end] = next, t = segs[j]; used[j] = 1;
      loop.push(cur); cur = end === 0 ? [t[2], t[3]] : [t[0], t[1]];
    }
    if (closed && loop.length >= 3) { const L = simplify(loop); if (L.length >= 3 && Math.abs(area(L)) > 1e-9) loops.push(L); }
  }
  return loops;
}
// orient loops by how deeply they nest: even depth counter-clockwise (material), odd clockwise (hole)
function orientRegion(loops) {
  return loops.map((L, i) => {
    let depth = 0;
    for (let j = 0; j < loops.length; j++) if (j !== i && Math.abs(area(loops[j])) > Math.abs(area(L)) && inLoop(loops[j], L[0])) depth++;
    const ccw = area(L) > 0, want = depth % 2 === 0;
    return { loop: ccw === want ? L.slice() : L.slice().reverse(), depth };
  });
}

/* ---------- offsetting ---------- */
// Offset a region by d: positive shrinks it (every edge moves d to its left, into the region), negative
// grows it. Each edge is moved, corners on the outside of the offset get round arcs, and the raw curve is
// split where it crosses itself. Pieces closer than |d| to the original boundary, or on the wrong side
// of it, are thrown away and the rest are joined back into loops. Arcs are drawn as polygons that lie
// outside the true circle, so the result is never closer than |d| to the boundary.
const ARC_TOL = 0.004; // largest gap between an arc and its polygon, mm
function arcStep(R) { return Math.min(Math.PI / 6, Math.max(Math.PI / 90, 2 * Math.acos(1 / (1 + ARC_TOL / Math.max(R, 1e-9))))); }
function rawOffset(L, d) {
  const n = L.length, out = [], R = Math.abs(d), sg = Math.sign(d), step = arcStep(R);
  for (let i = 0; i < n; i++) {
    const p0 = L[(i - 1 + n) % n], p = L[i], p1 = L[(i + 1) % n];
    let ix = p[0] - p0[0], iy = p[1] - p0[1], ox = p1[0] - p[0], oy = p1[1] - p[1];
    const li = Math.hypot(ix, iy), lo = Math.hypot(ox, oy); ix /= li; iy /= li; ox /= lo; oy /= lo;
    const u0 = [-iy * sg, ix * sg], u1 = [-oy * sg, ox * sg]; // unit vectors from p to the offset points
    const a = [p[0] + u0[0] * R, p[1] + u0[1] * R], b = [p[0] + u1[0] * R, p[1] + u1[1] * R];
    const c = cross(ix, iy, ox, oy), dot = ix * ox + iy * oy;
    if (Math.abs(c) < 1e-12 && dot > 0) { out.push(a); continue; }       // straight on
    if (c * d < 0 || (Math.abs(c) < 1e-12 && dot < 0)) {                 // the offset side is outside the corner: arc
      let phi = Math.atan2(cross(u0[0], u0[1], u1[0], u1[1]), u0[0] * u1[0] + u0[1] * u1[1]);
      if (Math.abs(c) < 1e-12) phi = cross(u0[0], u0[1], ix, iy) > 0 ? Math.PI : -Math.PI; // a spike: go round its tip
      const k = Math.max(1, Math.ceil(Math.abs(phi) / step)), dl = phi / k, Rc = R / Math.cos(dl / 2), a0 = Math.atan2(u0[1], u0[0]);
      out.push(a);
      for (let j = 0; j < k; j++) { const t = a0 + (j + 0.5) * dl; out.push([p[0] + Math.cos(t) * Rc, p[1] + Math.sin(t) * Rc]); }
      out.push(b);
    } else out.push(a, b);                                                  // inside the corner: the two edges cross
  }
  return out;
}
function offsetRegion(loops, d) {
  if (!loops.length) return [];
  if (Math.abs(d) < 1e-9) return loops.map(L => L.slice());
  const segs = [];
  loops.forEach((L, li) => {
    const r = rawOffset(L, d), m = r.length;
    for (let k = 0; k < m; k++) {
      const a = r[k], b = r[(k + 1) % m];
      segs.push({ a, b, li, k, m, splits: [], x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
    }
  });
  // every crossing, found by sweeping along x; both segments get the very same point object
  const order = segs.map((_, i) => i).sort((i, j) => segs[i].x0 - segs[j].x0), te = 1e-9;
  for (let oi = 0; oi < order.length; oi++) {
    const A = segs[order[oi]];
    for (let oj = oi + 1; oj < order.length; oj++) {
      const B = segs[order[oj]]; if (B.x0 > A.x1 + 1e-9) break;
      if (B.y0 > A.y1 + 1e-9 || B.y1 < A.y0 - 1e-9) continue;
      if (A.li === B.li && (Math.abs(A.k - B.k) === 1 || Math.abs(A.k - B.k) === A.m - 1)) continue; // neighbours share an end
      const rx = A.b[0] - A.a[0], ry = A.b[1] - A.a[1], sx = B.b[0] - B.a[0], sy = B.b[1] - B.a[1], den = cross(rx, ry, sx, sy);
      if (Math.abs(den) < 1e-14) continue;
      const qx = B.a[0] - A.a[0], qy = B.a[1] - A.a[1], t = cross(qx, qy, sx, sy) / den, u = cross(qx, qy, rx, ry) / den;
      if (t < -te || t > 1 + te || u < -te || u > 1 + te) continue;
      const pt = t <= te ? A.a : t >= 1 - te ? A.b : u <= te ? B.a : u >= 1 - te ? B.b : [A.a[0] + t * rx, A.a[1] + t * ry];
      A.splits.push([t, pt]); B.splits.push([u, pt]);
    }
  }
  const R = Math.abs(d), tol = 1e-7 * (1 + R), pieces = [];
  for (const s of segs) {
    const pts = [s.a, ...s.splits.sort((p, q) => p[0] - q[0]).map(x => x[1]), s.b];
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1]; if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9) continue;
      const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      if (distToLoops(loops, mid) >= R - tol && inside(loops, mid) === d > 0) pieces.push([p[0], p[1], q[0], q[1]]);
    }
  }
  return chainSegments(pieces, true).filter(L => Math.abs(area(L)) > 1e-6);
}
// where a loop is cut from: the middle of its longest edge
function longestEdge(L) {
  let best = 0, bl = -1;
  for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > bl) { bl = l; best = i; } }
  return best;
}
// the loop's points from the middle of edge k all the way round and back to that middle
function loopFrom(L, k) {
  const p = L[k], q = L[(k + 1) % L.length], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], out = [m];
  for (let i = 1; i <= L.length; i++) out.push(L[(k + i) % L.length]);
  out.push(m); return out;
}
// the loop's points starting at vertex k and closing back on it
const rotateLoop = (L, k) => { const out = []; for (let i = 0; i <= L.length; i++) out.push(L[(k + i) % L.length]); return out; };
function nearestVertex(L, p) {
  let best = 0, bd = Infinity;
  L.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = i; } });
  return best;
}

/* =================== programs =================== */
// A job's program is a list of plain steps that every post can write:
//   { op: 'comment', text } · { op: 'rapid', x, y, z } · { op: 'feed', x, y, z, f } · { op: 'on' } · { op: 'off' }
//   { op: 'dwell', s } · { op: 'tool', n, d, rpm, label } · { op: 'drill', x, y, top, bottom, r, peck, f }
// x, y, z left out keep their last value. Laser and plasma programs have no z.
const DEFAULTS = {
  laser: { cutter: 'laser', post: 'grbl', kerf: 0.2, leadIn: 2, power: 1000, rapid: 6000 },
  plasma: { cutter: 'plasma', post: 'linuxcnc', kerf: 1.5, leadIn: 4, power: 1000, rapid: 6000 },
  mill: { post: 'grbl', clearing: 'rings', load: 70, tool: 6, stepdown: 1, stepover: 0.4, safeZ: 5, ramp: 3, margin: 3, drillMax: 10, peck: 2, rapid: 3000 },
};
// cutting data for a Ø6 mm two-flute carbide end mill on a small machine, by material
const MILL_FEEDS = {
  al6061: { feed: 800, plunge: 200, rpm: 12000, stepdown: 1, drillFeed: 150, drillRpm: 3000 },
  steel: { feed: 300, plunge: 80, rpm: 3000, stepdown: 0.5, drillFeed: 60, drillRpm: 800 },
  brass: { feed: 600, plunge: 150, rpm: 8000, stepdown: 1, drillFeed: 120, drillRpm: 2500 },
  pom: { feed: 1500, plunge: 400, rpm: 15000, stepdown: 2, drillFeed: 250, drillRpm: 3000 },
};
function laserDefaults(material, thickness, cutter = 'laser') {
  const base = Object.assign({}, DEFAULTS[cutter === 'plasma' ? 'plasma' : 'laser']);
  base.feed = Math.round((material && material.k ? material.k : 6000) / Math.max(thickness, 0.1) * (cutter === 'plasma' ? 1.5 : 1));
  base.pierce = Math.round((0.5 + 0.15 * thickness) * 10) / 10;
  return base;
}
function millDefaults(materialKey) {
  const f = MILL_FEEDS[materialKey] || MILL_FEEDS.al6061;
  return Object.assign({}, DEFAULTS.mill, { feed: f.feed, plunge: f.plunge, rpm: f.rpm, stepdown: f.stepdown, drillFeed: f.drillFeed, drillRpm: f.drillRpm });
}
const num = v => { const r = Math.round(v * 1000) / 1000; return (Object.is(r, -0) ? 0 : r).toString(); };

// the peck drilling a canned G83 cycle stands for: from R down by `peck`, all the way out, back in, again
function expandDrill(s, safeZ) {
  const out = [{ op: 'rapid', x: s.x, y: s.y }, { op: 'rapid', z: s.r }];
  for (let z = s.r; z > s.bottom + 1e-9;) {
    const next = Math.max(s.bottom, z - (s.peck > 0 ? s.peck : Infinity)); // as G83: each peck Q below the last, from R
    if (z < s.r) out.push({ op: 'rapid', z: Math.min(s.r, z + 0.5) });   // back down to just above the last peck
    out.push({ op: 'feed', z: next, f: s.f }, { op: 'rapid', z: s.r });
    z = next;
  }
  out.push({ op: 'rapid', z: safeZ });
  return out;
}

/* ---------- posts ---------- */
// GRBL has no tool changer, canned cycles or cutter compensation, so tool changes pause with M0 and peck
// drilling is written out as moves. LinuxCNC gets M6, G43 and G83.
const POSTS = {
  grbl: { label: 'GRBL', cycles: false, toolChange: false, end: 'M2' },
  linuxcnc: { label: 'LinuxCNC', cycles: true, toolChange: true, end: 'M30' },
};
function gcode(job, postName = 'grbl') {
  const post = POSTS[postName] || POSTS.grbl, lines = [], st = { x: null, y: null, z: null, f: null, g: null };
  const cmt = t => lines.push(`(${String(t).replace(/[()]/g, '')})`);
  const laserOn = job.kind === 'laser' && postName !== 'linuxcnc' ? `M4 S${num(job.opts.power)}` : `M3 S${num(job.opts.power)}`;
  const move = (g, s) => {
    const w = [];
    if (s.x !== undefined && s.x !== st.x) { w.push('X' + num(s.x)); st.x = s.x; }
    if (s.y !== undefined && s.y !== st.y) { w.push('Y' + num(s.y)); st.y = s.y; }
    if (s.z !== undefined && s.z !== st.z) { w.push('Z' + num(s.z)); st.z = s.z; }
    if (!w.length) return;
    if (g === 'G1' && s.f !== st.f) { w.push('F' + num(s.f)); st.f = s.f; }
    lines.push((g !== st.g ? g + ' ' : '') + w.join(' ')); st.g = g;
  };
  cmt(`${job.title} - ${post.label} post, written by Planform`);
  for (const t of job.notes) cmt(t);
  lines.push(post.cycles ? 'G21 G90 G17 G94 G40 G49 G80 G64 P0.01' : 'G21 G90 G17 G94');
  let spindle = null;
  for (const s of job.program) {
    if (s.op === 'comment') cmt(s.text);
    else if (s.op === 'rapid') move('G0', s);
    else if (s.op === 'feed') move('G1', s);
    else if (s.op === 'dwell') lines.push(`G4 P${num(s.s)}`);
    else if (s.op === 'on') lines.push(laserOn);
    else if (s.op === 'off') lines.push('M5');
    else if (s.op === 'tool') {
      if (spindle !== null) lines.push('M5');
      if (post.toolChange) lines.push(`T${s.n} M6 (${s.label})`, `G43 H${s.n}`);
      else if (spindle !== null) lines.push(`M0 (Fit tool ${s.n}: ${s.label}, then resume)`);
      else cmt(`Tool ${s.n}: ${s.label}`);
      lines.push(`M3 S${num(s.rpm)}`); spindle = s.rpm;
      if (s.dwell) lines.push(`G4 P${num(s.dwell)}`);
    } else if (s.op === 'drill') {
      if (post.cycles) {
        lines.push(`G98 G83 X${num(s.x)} Y${num(s.y)} Z${num(s.bottom)} R${num(s.r)} Q${num(s.peck)} F${num(s.f)}`, 'G80');
        st.x = s.x; st.y = s.y; st.z = job.opts.safeZ; st.g = 'G80'; st.f = s.f; // G98 returns to the Z it started at
      } else for (const m of expandDrill(s, job.opts.safeZ)) move(m.op === 'rapid' ? 'G0' : 'G1', m);
    }
  }
  if (job.kind === 'mill') { if (spindle !== null) lines.push('M5'); move('G0', { z: job.opts.safeZ }); }
  else lines.push('M5');
  move('G0', { x: 0, y: 0 });
  lines.push(post.end);
  return lines.join('\n') + '\n';
}

/* ---------- running a program: lengths, time and the moves to draw ---------- */
const TOOL_CHANGE_S = 30;
function simulate(job) {
  const o = job.opts, rapidRate = o.rapid || 3000, moves = [];
  let p = [0, 0, 0], on = false, sec = 0, feedLen = 0, rapidLen = 0, cutLen = 0, pierces = 0, tools = 0;
  const go = (s, rapid) => {
    const q = [s.x ?? p[0], s.y ?? p[1], s.z ?? p[2]], L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (L < 1e-12) return;
    if (rapid) { rapidLen += L; sec += L / rapidRate * 60; }
    else { feedLen += L; sec += L / s.f * 60; if (on || job.kind === 'mill') cutLen += L; }
    moves.push({ from: p, to: q, rapid, cut: !rapid && (on || job.kind === 'mill') });
    p = q;
  };
  for (const s of job.program) {
    if (s.op === 'rapid') go(s, true);
    else if (s.op === 'feed') go(s, false);
    else if (s.op === 'dwell') sec += s.s;
    else if (s.op === 'on') { on = true; pierces++; }
    else if (s.op === 'off') on = false;
    else if (s.op === 'tool') { tools++; if (tools > 1) sec += TOOL_CHANGE_S; sec += s.dwell || 0; }
    else if (s.op === 'drill') for (const m of expandDrill(s, o.safeZ)) go(m, m.op === 'rapid');
  }
  go(job.kind === 'mill' ? { z: o.safeZ } : {}, true); go({ x: 0, y: 0 }, true);
  return { moves, seconds: sec, feedLength: feedLen, rapidLength: rapidLen, cutLength: cutLen, pierces, tools };
}

/* =================== laser and plasma =================== */
// profile: undirected 2D segments of the part's outline and holes (planform-make's checkLaser().profile).
// The kerf moves every cut half the kerf width into the scrap. Holes are cut before the outline that
// holds them (deepest loops first), each loop is entered by a straight lead-in from the scrap side, and
// loops are cut with the part on the right of the cut: outlines clockwise, holes counter-clockwise.
function laser(profile, opts = {}) {
  const o = Object.assign({}, DEFAULTS[opts.cutter === 'plasma' ? 'plasma' : 'laser'], opts), notes = [], warnings = [];
  const part = orientRegion(chainSegments(profile)).map(x => x.loop);
  if (!part.length) throw new Error('No closed outline was found in the profile.');
  const kerfed = o.kerf > 0 ? offsetRegion(part, -o.kerf / 2) : part.map(L => L.slice());
  const nHoles = orientRegion(part).filter(x => x.depth % 2).length, nKerfHoles = orientRegion(kerfed).filter(x => x.depth % 2).length;
  if (nKerfHoles < nHoles) warnings.push(`${nHoles - nKerfHoles} hole${nHoles - nKerfHoles > 1 ? 's are' : ' is'} narrower than the kerf and can't be cut.`);
  const loops = orientRegion(kerfed).map(({ loop, depth }) => ({ loop: loop.slice().reverse(), depth, hole: depth % 2 === 1 }));
  // a lead-in from the scrap side (the left of the cut direction), shortened until it fits
  for (const c of loops) {
    const k = longestEdge(c.loop), path = loopFrom(c.loop, k), a = c.loop[k], b = c.loop[(k + 1) % c.loop.length];
    const ex = b[0] - a[0], ey = b[1] - a[1], el = Math.hypot(ex, ey), n = [-ey / el, ex / el], m = path[0];
    let L = o.leadIn, pierce = m;
    for (; L >= 0.1; L /= 2) {
      const q = [m[0] + n[0] * L, m[1] + n[1] * L];
      if (!inside(part, q) && distToLoops(kerfed, q) >= L * 0.45) { pierce = q; break; }
    }
    c.path = path; c.pierce = pierce; c.leadIn = L >= 0.1 ? L : 0;
  }
  // deepest first; among loops of one depth, the nearest pierce next
  const order = [], left = loops.slice(); let at = [0, 0];
  while (left.length) {
    const deepest = Math.max(...left.map(c => c.depth)), pool = left.filter(c => c.depth === deepest);
    let best = pool[0], bd = Infinity;
    for (const c of pool) { const d = Math.hypot(c.pierce[0] - at[0], c.pierce[1] - at[1]); if (d < bd) { bd = d; best = c; } }
    order.push(best); left.splice(left.indexOf(best), 1); at = best.path[0];
  }
  const program = [];
  order.forEach((c, i) => {
    program.push({ op: 'comment', text: `${i + 1}/${order.length} ${c.hole ? 'hole' : 'outline'}, ${num(perimeter(c.loop))} mm` });
    program.push({ op: 'rapid', x: c.pierce[0], y: c.pierce[1] }, { op: 'on' });
    if (o.pierce > 0) program.push({ op: 'dwell', s: o.pierce });
    if (c.leadIn) program.push({ op: 'feed', x: c.path[0][0], y: c.path[0][1], f: o.feed });
    for (const p of c.path.slice(1)) program.push({ op: 'feed', x: p[0], y: p[1], f: o.feed });
    program.push({ op: 'off' });
  });
  notes.push(`${o.cutter === 'plasma' ? 'Plasma' : 'Laser'}: X0 Y0 is the lower left corner of the part, units mm`);
  notes.push(`Kerf ${num(o.kerf)} mm compensated in the path, feed ${num(o.feed)} mm/min, pierce ${num(o.pierce || 0)} s`);
  if (o.cutter !== 'plasma' && o.post === 'grbl') notes.push('Set GRBL laser mode with $32=1 before running');
  const job = { kind: o.cutter === 'plasma' ? 'plasma' : 'laser', title: o.title || 'Planform part', opts: o, program, notes, warnings,
    cuts: order.map(c => ({ hole: c.hole, depth: c.depth, length: perimeter(c.loop), loop: c.loop, pierce: c.pierce, start: c.path[0], leadIn: c.leadIn })) };
  job.stats = simulate(job);
  return job;
}

/* =================== adaptive clearing =================== */
// Rings meet corners and slots with far more of the cutter in the metal than on a straight run. Adaptive clearing
// steers instead: it keeps a map of the metal, and at every short step turns just enough that the arc of the cutter
// in the metal stays at the load asked for. When a cut runs out it starts again from cleared ground beside the metal
// that is left, and a closed pocket is opened by winding down a small circle.
//   adaptive(R, o)   R: the region the cutter clears (material on the left of its loops), o: { r (cutter radius),
//                    load (deg, the most of its edge in the metal), allow (left on the walls), stock (W, H) }
//   -> { cuts: [{ path, entry: 'open' | 'helix', helix }], left (mm2 it could not reach), limit }
// cutterLoad(cuts, R, o) measures the arc in the metal along any path, on a finer map of its own, and marks the few
// short pieces over the load (c.slow: how much slower to feed there).
class Metal {
  constructor(R, o, cell) {
    const all = R.flat(), x0 = Math.min(...all.map(p => p[0])) - o.r - cell * 2, y0 = Math.min(...all.map(p => p[1])) - o.r - cell * 2;
    this.c = cell; this.x0 = x0; this.y0 = y0; this.w = Math.ceil((Math.max(...all.map(p => p[0])) + o.r - x0) / cell) + 3; this.h = Math.ceil((Math.max(...all.map(p => p[1])) + o.r - y0) / cell) + 3;
    const n = this.w * this.h; this.m = new Uint8Array(n); this.in = new Uint8Array(n); // metal still there; inside the region
    for (let j = 0; j < this.h; j++) { const y = y0 + (j + 0.5) * cell, xs = []; for (const L of R) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; if ((a[1] > y) !== (b[1] > y)) xs.push([a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), b[1] > a[1] ? 1 : -1]); }
      xs.sort((a, b) => a[0] - b[0]); let k = 0, wn = 0; for (let i = 0; i < this.w; i++) { const x = x0 + (i + 0.5) * cell; while (k < xs.length && xs[k][0] <= x) wn += xs[k++][1]; if (wn !== 0) { this.in[j * this.w + i] = 1; if (!o.stock || (x > 0 && y > 0 && x < o.stock[0] && y < o.stock[1])) this.m[j * this.w + i] = 1; } } }
    this.k = 120; this.dirs = Array.from({ length: 120 }, (_, i) => [Math.cos(i * Math.PI / 60) * o.r, Math.sin(i * Math.PI / 60) * o.r]); this.r = o.r;
  }
  at(x, y) { const i = Math.floor((x - this.x0) / this.c), j = Math.floor((y - this.y0) / this.c); return i >= 0 && j >= 0 && i < this.w && j < this.h ? this.m[j * this.w + i] : 0; }
  // degrees of the edge in the metal, heading (hx, hy): only the leading side cuts, the flanks just rub past
  arc(x, y, hx = 0, hy = 0) { let n = 0; const lim = hx || hy ? 0.06 * this.r : -Infinity; for (const d of this.dirs) if (d[0] * hx + d[1] * hy > lim && this.at(x + d[0], y + d[1])) n++; return n * 3; }
  clear(x, y, r = this.r) { // take away what the cutter covers
    const c = this.c, j0 = Math.max(0, Math.floor((y - r - this.y0) / c)), j1 = Math.min(this.h - 1, Math.floor((y + r - this.y0) / c)); let n = 0;
    for (let j = j0; j <= j1; j++) { const dy = this.y0 + (j + 0.5) * c - y, s = r * r - dy * dy; if (s <= 0) continue; const q = Math.sqrt(s), i0 = Math.max(0, Math.ceil((x - q - this.x0) / c - 0.5)), i1 = Math.min(this.w - 1, Math.floor((x + q - this.x0) / c - 0.5)); for (let i = j * this.w + i0; i <= j * this.w + i1; i++) if (this.m[i]) { this.m[i] = 0; n++; } }
    return n * c * c;
  }
  sweep(path) { let a = this.clear(path[0][0], path[0][1]); for (let i = 1; i < path.length; i++) { const p = path[i - 1], q = path[i], k = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (this.r / 6))); for (let j = 1; j <= k; j++) a += this.clear(p[0] + (q[0] - p[0]) * j / k, p[1] + (q[1] - p[1]) * j / k); } return a; }
}
// distance (in cells) from every cell to the nearest one where on(i) holds: Felzenszwalb's two passes
function distMap(w, h, on) {
  const F = new Float64Array(w * h), big = 1e12; for (let i = 0; i < w * h; i++) F[i] = on(i) ? 0 : big;
  const run = (n, get, set) => { const v = new Int32Array(n), z = new Float64Array(n + 1), f = new Float64Array(n); for (let i = 0; i < n; i++) f[i] = get(i); let k = 0; z[0] = -Infinity; z[1] = Infinity; for (let q = 1; q < n; q++) { let s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]); while (s <= z[k]) { k--; s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]); } k++; v[k] = q; z[k] = s; z[k + 1] = Infinity; } k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; set(q, (q - v[k]) ** 2 + f[v[k]]); } };
  for (let x = 0; x < w; x++) run(h, i => F[i * w + x], (i, d) => { F[i * w + x] = d; }); for (let y = 0; y < h; y++) run(w, i => F[y * w + i], (i, d) => { F[y * w + i] = d; });
  for (let i = 0; i < w * h; i++) F[i] = Math.sqrt(F[i]); return F;
}
function adaptive(R, o) {
  const r = o.r, limit = Math.max(40, Math.min(160, o.load || 70)), want = limit * 0.82, cell = Math.max(r / 14, 0.04), M = new Metal(R, o, cell), { w, h } = M, n = w * h, allow = o.allow || 0, step = Math.min(r * 0.12, 0.5), cuts = [];
  // where the cutter's centre may go, and what it can reach from there
  const wall = distMap(w, h, i => !M.in[i]); for (let i = 0; i < n; i++) wall[i] = wall[i] * cell - cell / 2; const room = r + allow + cell * 0.7, ok = i => wall[i] >= room, idx = (x, y) => { const i = Math.floor((x - M.x0) / cell), j = Math.floor((y - M.y0) / cell); return i >= 0 && j >= 0 && i < w && j < h ? j * w + i : -1; }, free = (x, y) => { const i = idx(x, y); return i >= 0 && ok(i); }, X = i => M.x0 + (i % w + 0.5) * cell, Y = i => M.y0 + (Math.floor(i / w) + 0.5) * cell;
  const near = distMap(w, h, ok); let out = 0; for (let i = 0; i < n; i++) if (M.m[i] && near[i] * cell > r - cell) M.m[i] = 2; // corners too tight for it: left to the walls' finishing pass
  let pos = null; const minBite = 6;
  const follow = (x, y, a) => { // cut from (x, y) heading a, metal on the right (climb milling), until there is nothing to cut
    const path = [[x, y]]; let idle = 0, turn = 0, gone = 0; const seen = 4 * Math.PI * r;
    for (let k = 0; k < 40000; k++) {
      const look = t => { const b = a + t, u = x + step * Math.cos(b), v = y + step * Math.sin(b); return free(u, v) ? M.arc(u, v, Math.cos(b), Math.sin(b)) : -1; };
      // turning right (minus) bites deeper, left less; find the turn that gives the load wanted
      let lo = null, hi = null, t = turn * 0.5, best = null; const take = (t, e) => { if (e >= 0 && e <= limit * 0.95 && (!best || Math.abs(e - want) < Math.abs(best[1] - want))) best = [t, e]; };
      for (let i = 0; i < 7; i++) { const e = look(t); take(t, e); if (best && Math.abs(best[1] - want) < 3) break; if (e < 0 || e > want) { hi = t; t = lo === null ? t + 0.35 * (i + 1) : (t + lo) / 2; } else { lo = t; t = hi === null ? t - 0.35 * (i + 1) : (t + hi) / 2; } if (Math.abs(t) > 2.6) break; }
      if (!best || best[1] < minBite) for (let i = 1; i <= 24; i++) for (const s of [-1, 1]) { const q = s * i * 0.11; take(q, look(q)); }
      if (!best) break; const [q, e] = best; idle = e < minBite ? idle + 1 : 0; if (idle * step > r * 0.6) break;
      a += q; turn = q; x += step * Math.cos(a); y += step * Math.sin(a); gone += M.clear(x, y); path.push([x, y]);
    }
    while (idle-- > 0 && path.length > 2) path.pop(); return { path, gone };
  };
  for (let g = 0; g < 1500; g++) {
    let any = false; for (let i = 0; i < n && !any; i++) any = M.m[i] === 1; if (!any) break;
    const D = distMap(w, h, i => M.m[i] === 1); let b = -1, bd = Infinity; // cleared ground beside metal, nearest first
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, d = D[k] * cell; if (d < r + cell * 0.8 || d > r + cell * 2.2 || !ok(k)) continue; const e = pos ? Math.hypot(X(k) - pos[0], Y(k) - pos[1]) : X(k) + Y(k); if (e < bd) { bd = e; b = k; } }
    let x, y, entry = 'open', helix = 0;
    if (b >= 0) { x = X(b); y = Y(b); }
    else { // closed in: wind down where there is most room
      let m = -1; for (let i = 0; i < n; i++) if (M.m[i] === 1 && ok(i) && (m < 0 || wall[i] > wall[m])) m = i; if (m < 0) break; x = X(m); y = Y(m); helix = Math.min(r * 0.8, wall[m] - room); entry = 'helix'; if (helix < r * 0.15) helix = 0; M.clear(x, y, r + helix); cuts.push({ path: [[x + helix, y]], entry, helix, centre: [x, y] }); pos = [x + helix, y]; continue;
    }
    let bx = 0, by = 0, bn = Infinity; for (const d of M.dirs) for (const f of [1, 1.1, 1.2, 1.3]) { const u = x + d[0] * f, v = y + d[1] * f; if (M.at(u, v) && f < bn) { bn = f; bx = 0; by = 0; } if (f === bn && M.at(u, v)) { bx += d[0]; by += d[1]; } }
    if (bn === Infinity) { const q = idx(x, y); let bb = Infinity; for (let dj = -Math.ceil(r / cell) - 4; dj <= r / cell + 4; dj++) for (let di = -Math.ceil(r / cell) - 4; di <= r / cell + 4; di++) { const k = q + dj * w + di; if (k >= 0 && k < n && M.m[k] === 1 && Math.hypot(di, dj) < bb) { bb = Math.hypot(di, dj); bx = di; by = dj; } } }
    const c = follow(x, y, Math.atan2(by, bx) + Math.PI / 2 * 0.85);
    if (c.path.length < 2 || c.gone < cell * cell) { // a crumb no wider than the map's own cells, or one that can't be met within the load: pass it by
      const q = idx(x, y), k = Math.ceil(r / cell) + 5; let e = -1, bb = Infinity; for (let dj = -k; dj <= k; dj++) for (let di = -k; di <= k; di++) { const c1 = q + dj * w + di; if (c1 >= 0 && c1 < n && M.m[c1] === 1 && Math.hypot(di, dj) < bb) { bb = Math.hypot(di, dj); e = c1; } }
      if (e < 0) break; for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) { const c1 = e + dj * w + di; if (c1 >= 0 && c1 < n && M.m[c1] === 1) M.m[c1] = 2; } continue;
    }
    cuts.push({ path: thin(c.path, Math.min(0.01, r / 200)), entry }); pos = c.path[c.path.length - 1];
  }
  for (let i = 0; i < n; i++) if (M.m[i]) out++;
  return { cuts, left: out * cell * cell, limit, map: M };
}
function thin(L, tol) { const keep = new Uint8Array(L.length); keep[0] = keep[L.length - 1] = 1; const st = [[0, L.length - 1]]; while (st.length) { const [a, b] = st.pop(); let m = tol, k = -1; const A = L[a], B = L[b], l = Math.hypot(B[0] - A[0], B[1] - A[1]); for (let i = a + 1; i < b; i++) { const d = l < 1e-9 ? Math.hypot(L[i][0] - A[0], L[i][1] - A[1]) : Math.abs((B[0] - A[0]) * (L[i][1] - A[1]) - (B[1] - A[1]) * (L[i][0] - A[0])) / l; if (d > m) { m = d; k = i; } } if (k >= 0) { keep[k] = 1; st.push([a, k], [k, b]); } } return L.filter((_, i) => keep[i]); }
function cutterLoad(cuts, R, o) {
  const cell = Math.max(o.r / 24, 0.02), M = new Metal(R, o, cell), step = o.r * 0.06, all = []; let max = 0, at = null, area = 0, sum = 0; const lim = o.load || 180;
  for (const c of cuts) {
    if (c.entry === 'helix') { area += M.clear(c.centre[0], c.centre[1], o.r + c.helix); if (c.path.length < 2) continue; }
    M.clear(c.path[0][0], c.path[0][1]);
    for (let i = 0; i + 1 < c.path.length; i++) { const [a, b] = [c.path[i], c.path[i + 1]], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let j = 1; j <= k; j++) { const x = a[0] + (b[0] - a[0]) * j / k, y = a[1] + (b[1] - a[1]) * j / k, e = M.arc(x, y, b[0] - a[0] && (b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]), b[1] - a[1] && (b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1])); all.push(e); sum += e > lim ? 1 : 0; if (e > lim) (c.slow || (c.slow = {}))[i + 1] = Math.min((c.slow || {})[i + 1] || 1, lim / e); if (e > max) { max = e; at = [x, y]; } area += M.clear(x, y); } }
  }
  all.sort((a, b) => a - b); return { max, at, mean: all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0, p95: all.length ? all[Math.floor(all.length * 0.95)] : 0, cleared: area, over: all.length ? sum / all.length : 0 };
}

/* =================== 2.5D milling =================== */
// the part's cross-section at height h: directed segments with the material on their left, joined into loops
function slice(P, h) {
  const segs = [];
  for (let i = 0; i < P.length; i += 9) {
    const v = [[P[i], P[i + 1], P[i + 2]], [P[i + 3], P[i + 4], P[i + 5]], [P[i + 6], P[i + 7], P[i + 8]]];
    const pts = [];
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      let A = v[a], B = v[b]; if (A[2] > B[2]) [A, B] = [B, A];       // the same edge gives the same point in both triangles
      if (!(A[2] < h && B[2] >= h)) continue;
      const t = (h - A[2]) / (B[2] - A[2]); pts.push([A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])]);
    }
    if (pts.length !== 2) continue;
    const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2], wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, dx = -ny, dy = nx; // z × n runs along the cut with the material on its left
    const [p, q] = (q => (q[1][0] - q[0][0]) * dx + (q[1][1] - q[0][1]) * dy >= 0 ? q : [q[1], q[0]])(pts);
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-9) segs.push([p[0], p[1], q[0], q[1]]);
  }
  return chainSegments(segs, true);
}
// centre and radius when a loop is a polygon on a circle. The centre is the area centroid, so extra points
// on a chord (where the mesh has a T-junction) don't pull it; every point must lie close to the circle
// and the loop must fill it, which rules out squares and octagons.
function circleOf(L) {
  if (L.length < 12) return null;
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length], c = p[0] * q[1] - q[0] * p[1]; A += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c; }
  if (Math.abs(A) < 1e-12) return null;
  cx /= 3 * A; cy /= 3 * A; A = Math.abs(A) / 2;
  const r = L.map(p => Math.hypot(p[0] - cx, p[1] - cy)), R = Math.max(...r);
  return Math.min(...r) >= R * 0.98 && A >= 0.97 * Math.PI * R * R ? { x: cx, y: cy, r: R } : null;
}
// P: world-space triangle soup (planform-make's format). Machined from the top (+Z) in one setup.
// The part's flat up-facing levels split it into bands; in each band the region between the stock and
// the part's section is cleared in stepdowns by rings offset from the walls (the first ring at the tool
// radius is the finishing contour), working from the middle out, entered by ramping along the ring.
// Round holes up to drillMax are drilled with peck cycles instead.
function mill(P, opts = {}) {
  const o = Object.assign({}, DEFAULTS.mill, millDefaults(opts.material), opts), warnings = [], notes = [];
  const r = o.tool / 2, step = Math.min(0.7, Math.max(0.05, o.stepover)) * o.tool, sd = Math.max(0.05, o.stepdown);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[i + k]); max[k] = Math.max(max[k], P[i + k]); }
  // work in machine coordinates: X0 Y0 at the stock's lower left corner, Z0 on the top of the part
  const ox = min[0] - o.margin, oy = min[1] - o.margin, oz = max[2], Q = new Float64Array(P.length);
  for (let i = 0; i < P.length; i += 3) { Q[i] = P[i] - ox; Q[i + 1] = P[i + 1] - oy; Q[i + 2] = P[i + 2] - oz; }
  const bottom = min[2] - oz, W = max[0] - min[0] + 2 * o.margin, H = max[1] - min[1] + 2 * o.margin;
  // flat levels, and faces a cutter from above can't reach
  const levels = new Set(), under = [];
  for (let i = 0; i < Q.length; i += 9) {
    const ux = Q[i + 3] - Q[i], uy = Q[i + 4] - Q[i + 1], uz = Q[i + 5] - Q[i + 2], wx = Q[i + 6] - Q[i], wy = Q[i + 7] - Q[i + 1], wz = Q[i + 8] - Q[i + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, L = Math.hypot(nx, ny, nz); if (L < 1e-12) continue;
    const zc = (Q[i + 2] + Q[i + 5] + Q[i + 8]) / 3;
    if (nz / L > 0.999 && zc < -1e-3 && zc > bottom + 1e-3) levels.add(Math.round(zc * 1000) / 1000);
    if (nz / L < -0.02 && zc > bottom + 1e-3) under.push(i / 9);
  }
  if (under.length) return { kind: 'mill', error: `${under.length} face${under.length > 1 ? 's face' : ' faces'} down above the bottom of the part, so a cutter from above can't reach ${under.length > 1 ? 'them' : 'it'}. Turn the part so the side to machine faces up (+Z), or machine it in more setups.`, warnings, notes };
  const floors = [...levels].sort((a, b) => b - a).concat([bottom]);
  const stock = [[-r - 1, -r - 1], [W + r + 1, -r - 1], [W + r + 1, H + r + 1], [-r - 1, H + r + 1]]; // tool centre may run 1 mm outside the stock
  // bands and their sections
  const bands = []; let top = 0;
  for (const z of floors) {
    const h = z + Math.min(0.01, (top - z) / 2), S = slice(Q, h);
    bands.push({ top, floor: z, S }); top = z;
  }
  // round holes small enough to drill, merged over the bands they pass through
  const holes = [];
  for (const b of bands) {
    b.keep = [];
    for (const L of b.S) {
      const c = area(L) < 0 && circleOf(L);
      if (c && 2 * c.r <= o.drillMax + 1e-6 && 2 * c.r >= 0.5) {
        const h = holes.find(x => Math.hypot(x.x - c.x, x.y - c.y) < 0.01 && Math.abs(x.r - c.r) < 0.01);
        if (h) { h.top = Math.max(h.top, b.top); h.bottom = Math.min(h.bottom, b.floor); } else holes.push({ x: c.x, y: c.y, r: c.r, top: b.top, bottom: b.floor });
      } else b.keep.push(L);
    }
  }
  const program = [], moves = (s) => program.push(s), safe = o.safeZ;
  let at = [0, 0, safe];
  const feedTo = (x, y, z, f) => { moves({ op: 'feed', x, y, z, f }); at = [x, y, z]; };
  const retract = () => { if (at[2] < safe) { moves({ op: 'rapid', z: safe }); at = [at[0], at[1], safe]; } };
  // ramp down along a closed path from z0 to z1, then go once round at z1; returns where it ends
  const rampLoop = (path, z0, z1) => {
    const n = path.length - 1, per = perimeter(path.slice(0, n)), ang = Math.max(1, Math.min(90, o.ramp)) * Math.PI / 180;
    let need = ang >= Math.PI / 2 - 1e-9 || per < 0.5 ? 0 : (z0 - z1) / Math.tan(ang), z = z0, i = 0;
    if (need === 0) feedTo(path[0][0], path[0][1], z1, o.plunge);
    else {
      const total = need;
      while (need > 1e-9) {
        const a = path[i % n], b = path[i % n + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l >= need) { const t = need / l; z = z1; feedTo(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z1, o.plunge); need = 0; break; }
        need -= l; z = z0 - (z0 - z1) * (1 - need / total); feedTo(b[0], b[1], z, o.plunge); i++;
      }
    }
    // a full lap at depth from where the ramp ended, which also cleans up the ramp
    const k = i % n, end = [at[0], at[1]];
    for (let j = 1; j <= n; j++) { const q = path[(k + j) % n]; feedTo(q[0], q[1], z1, o.feed); }
    feedTo(end[0], end[1], z1, o.feed);
  };
  // a straight move at depth is safe when the whole tool stays in the cleared region
  const safeLink = (R, a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > o.tool) return false;
    const n = Math.max(2, Math.ceil(L / Math.max(0.1, r / 4)));
    for (let i = 0; i <= n; i++) { const p = [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]; if (!inside(R, p) || distToLoops(R, p) < r - 1e-6) return false; }
    return true;
  };
  const pocketStats = [], loads = [];
  program.push({ op: 'rapid', z: safe }, { op: 'tool', n: 1, d: o.tool, rpm: o.rpm, label: `Ø${num(o.tool)} mm flat end mill`, dwell: 2 });
  bands.forEach((b, bi) => {
    // the region to clear: inside the stock, outside the part's section (drilled holes count as solid)
    const R = [stock.map(p => p.slice()), ...b.keep.map(L => L.slice().reverse())];
    const rings = [];
    for (let i = 0; i < 2000; i++) { const g = offsetRegion(R, r + i * step); if (!g.length) break; rings.push(g); }
    if (!rings.length) { warnings.push(`The cutter doesn't fit the level at Z${num(b.floor)}; use a smaller tool.`); return; }
    pocketStats.push({ floor: b.floor, rings: rings.length, contour: rings[0] });
    const depths = []; for (let z = b.top - sd; z > b.floor + 1e-6; z -= sd) depths.push(z); depths.push(b.floor);
    program.push({ op: 'comment', text: `Level ${bi + 1}/${bands.length}: clear to Z${num(b.floor)} in ${depths.length} step${depths.length > 1 ? 's' : ''}, ${rings.length} ring${rings.length > 1 ? 's' : ''}` });
    let prevZ = b.top;
    if (o.clearing === 'adaptive') {
      const A = adaptive(R, { r, load: o.load, allow: 0.2, stock: [W, H] }), deepest = Math.max(sd, Math.min(o.adaptiveDepth || sd * 3, o.tool * 1.5)), lv = []; for (let z = b.top - deepest; z > b.floor + 1e-6; z -= deepest) lv.push(z); lv.push(b.floor);
      const L = cutterLoad(A.cuts, R, { r, load: A.limit, stock: [W, H] }); loads.push(L); program[program.length - 1].text = `Level ${bi + 1}/${bands.length}: adaptive clearing to Z${num(b.floor)} in ${lv.length} step${lv.length > 1 ? 's' : ''}, at most ${Math.round(L.max)} deg of the cutter in the metal`;
      if (A.cuts.some(c => c.entry === 'helix' && c.helix < r * 0.15)) warnings.push(`A pocket at Z${num(b.floor)} is hardly wider than the cutter, so it goes straight down there: use a smaller or centre-cutting tool.`);
      let from = b.top; for (const z of lv) {
        const map = new Metal(R, { r, stock: [W, H] }, Math.max(r / 10, 0.05)), clearTo = (a, c) => { const l = Math.hypot(c[0] - a[0], c[1] - a[1]), k = Math.max(1, Math.ceil(l / (r / 5))); for (let i = 0; i <= k; i++) { const x = a[0] + (c[0] - a[0]) * i / k, y = a[1] + (c[1] - a[1]) * i / k; if (map.arc(x, y) > 0 || !inside(R, [x, y]) || distToLoops(R, [x, y]) < r - 1e-6) return false; } return true; }, lift = Math.min(safe, z + 0.5);
        for (const c of A.cuts) {
          const s = c.path[0];
          if (c.entry === 'helix') {
            retract(); moves({ op: 'rapid', x: s[0], y: s[1] }); at = [s[0], s[1], safe]; const z0 = Math.min(safe, from + 0.5); if (z0 < safe) { moves({ op: 'rapid', z: z0 }); at[2] = z0; }
            if (c.helix < r * 0.15) feedTo(s[0], s[1], z, o.plunge * 0.5); else { const turnZ = 2 * Math.PI * c.helix * Math.tan(Math.max(1, Math.min(10, o.ramp)) * Math.PI / 180), N = Math.max(1, Math.ceil((z0 - z) / turnZ)) * 24; for (let i = 1; i <= N + 24; i++) { const q = i * Math.PI / 12; feedTo(c.centre[0] + c.helix * Math.cos(q), c.centre[1] + c.helix * Math.sin(q), Math.max(z, z0 - (z0 - z) * i / N), o.plunge); } }
            map.clear(c.centre[0], c.centre[1], r + c.helix);
          } else {
            const d = Math.hypot(s[0] - at[0], s[1] - at[1]); if (at[2] < safe && Math.abs(at[2] - z) < 1e-9 && clearTo(at, s)) { if (d > 1e-6) { feedTo(at[0], at[1], lift, o.feed * 2); feedTo(s[0], s[1], lift, o.feed * 2); feedTo(s[0], s[1], z, o.plunge); } }
            else { retract(); moves({ op: 'rapid', x: s[0], y: s[1] }); at = [s[0], s[1], safe]; const z0 = Math.min(safe, from + 0.5); if (z0 < safe) moves({ op: 'rapid', z: z0 }); at[2] = z0; feedTo(s[0], s[1], z, o.plunge); }
            for (let i = 1; i < c.path.length; i++) { const p = c.path[i - 1], q = c.path[i]; feedTo(q[0], q[1], z, o.feed * ((c.slow || {})[i] || 1)); const k = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (r / 5))); for (let j = 0; j <= k; j++) map.clear(p[0] + (q[0] - p[0]) * j / k, p[1] + (q[1] - p[1]) * j / k); }
          }
        }
        from = z;
      }
      // then once round the walls, in the ordinary steps, for the metal left on them and in the corners, and along any
      // ring that still meets metal the steered cuts passed by
      const M = new Metal(R, { r, stock: [W, H] }, Math.max(r / 14, 0.04)), wallCut = rings[0].map(l => [...l, l[0]]); for (const c of A.cuts) { if (c.entry === 'helix') M.clear(c.centre[0], c.centre[1], r + c.helix); M.sweep(c.path); } for (const l of wallCut) M.sweep(l);
      for (let i = 1; i < rings.length; i++) rings[i] = rings[i].filter(l => M.sweep([...l, l[0]]) > 3 * M.c * M.c);
      const onWall = wallCut.map(path => ({ path, entry: 'open' })), W2 = cutterLoad([...A.cuts, ...onWall], R, { r, load: A.limit * 1.4, stock: [W, H] }), full = onWall.some(c => Object.keys(c.slow || {}).reduce((a, i) => a + Math.hypot(c.path[i][0] - c.path[i - 1][0], c.path[i][1] - c.path[i - 1][1]), 0) > 0.25 * perimeter(c.path));
      if (full && W2) warnings.push(`Some places at Z${num(b.floor)} are too narrow to hold the load: the cutter fills them, in the ordinary steps of ${num(sd)} mm. Use a smaller cutter there.`);
    }
    for (const z of depths) {
      let entered = false;
      for (let i = rings.length - 1; i >= 0; i--) {
        const left = rings[i].slice();
        while (left.length) {
          let bi2 = 0, bd = Infinity;
          left.forEach((L, j) => { const d = Math.hypot(L[nearestVertex(L, at)][0] - at[0], L[nearestVertex(L, at)][1] - at[1]); if (d < bd) { bd = d; bi2 = j; } });
          const L = left.splice(bi2, 1)[0], path = rotateLoop(L, nearestVertex(L, at));
          if (entered && Math.abs(at[2] - z) < 1e-9 && safeLink(R, at, path[0])) {
            feedTo(path[0][0], path[0][1], z, o.feed);
            for (const q of path.slice(1)) feedTo(q[0], q[1], z, o.feed);
          } else {
            retract();
            moves({ op: 'rapid', x: path[0][0], y: path[0][1] }); at = [path[0][0], path[0][1], safe];
            const z0 = Math.min(safe, prevZ + 0.5);
            if (z0 < safe) { moves({ op: 'rapid', z: z0 }); at[2] = z0; }
            rampLoop(path, z0, z); entered = true;
          }
        }
      }
      prevZ = z;
    }
  });
  // drilling, one tool per diameter, nearest hole next
  const sizes = [...new Set(holes.map(h => Math.round(h.r * 200) / 100))].sort((a, b) => a - b);
  sizes.forEach((d, ti) => {
    retract();
    program.push({ op: 'tool', n: ti + 2, d, rpm: o.drillRpm, label: `Ø${num(d)} mm drill`, dwell: 2 });
    const left = holes.filter(h => Math.abs(2 * h.r - d) < 0.006);
    while (left.length) {
      let bi = 0, bd = Infinity; left.forEach((h, j) => { const e = Math.hypot(h.x - at[0], h.y - at[1]); if (e < bd) { bd = e; bi = j; } });
      const h = left.splice(bi, 1)[0], through = h.bottom <= bottom + 1e-6;
      const zb = through ? h.bottom - (0.3 * d + 0.5) : h.bottom;   // through holes: the drill point breaks out
      program.push({ op: 'comment', text: `Hole Ø${num(d)} at X${num(h.x)} Y${num(h.y)}, ${through ? 'through' : 'to Z' + num(zb)}` });
      program.push({ op: 'drill', x: h.x, y: h.y, top: h.top, bottom: zb, r: h.top + 1, peck: o.peck, f: o.drillFeed });
      at = [h.x, h.y, safe];
    }
  });
  notes.push(`Milling from the top: X0 Y0 is the lower left corner of the stock, Z0 the top of the part, units mm`);
  notes.push(`Stock ${num(W)} x ${num(H)} x ${num(-bottom)} mm (part plus ${num(o.margin)} mm a side). Clamp below Z${num(bottom)}`);
  if (loads.length) notes.push(`Adaptive clearing: at most ${Math.round(Math.max(...loads.map(l => l.max)))} deg of the cutter's edge in the metal, ${num(Math.max(sd, Math.min(o.adaptiveDepth || sd * 3, o.tool * 1.5)))} mm deep, then the walls in steps of ${num(sd)}`);
  notes.push(`Tool Ø${num(o.tool)} mm, stepdown ${num(sd)}, stepover ${num(step)} mm, feed ${num(o.feed)}, ramp ${num(o.ramp)} deg`);
  if (holes.length) notes.push(`${holes.length} hole${holes.length > 1 ? 's' : ''} drilled: ${sizes.map(d => 'Ø' + num(d)).join(', ')} mm`);
  if (bands.length > 1 || levels.size) notes.push(`Flat levels at Z ${floors.map(num).join(', ')}`);
  const job = { kind: 'mill', title: o.title || 'Planform part', opts: o, program, notes, warnings,
    origin: [ox, oy, oz], stock: [W, H, -bottom], levels: floors, holes: holes.map(h => ({ x: h.x, y: h.y, d: 2 * h.r, top: h.top, bottom: h.bottom })), pockets: pocketStats, loads };
  job.stats = simulate(job);
  return job;
}

/* =================== 3MF for a slicer =================== */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipStored(files) { // [{ name, data: Uint8Array }] -> a zip with no compression
  const enc = new TextEncoder(), chunks = [], central = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint32(14, crc, true);
    h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true);
    c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  const all = [...chunks, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}
// turn the part so `down` (a unit vector, the face to print on) points to the bed, drop it onto the bed
// and centre it there. Returns the triangles moved, in a new array.
function orientForPrint(P, down = [0, 0, -1], bed = [256, 256]) {
  const [dx, dy, dz] = down, t = [0, 0, -1];
  let m; // rotation taking `down` onto -Z (Rodrigues)
  if (dz < -0.9999) m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  else if (dz > 0.9999) m = [1, 0, 0, 0, -1, 0, 0, 0, -1];
  else {
    const ax = dy * t[2] - dz * t[1], ay = dz * t[0] - dx * t[2], az = dx * t[1] - dy * t[0], s = Math.hypot(ax, ay, az), c = dx * t[0] + dy * t[1] + dz * t[2];
    const kx = ax / s, ky = ay / s, kz = az / s, v = 1 - c;
    m = [c + kx * kx * v, kx * ky * v - kz * s, kx * kz * v + ky * s, ky * kx * v + kz * s, c + ky * ky * v, ky * kz * v - kx * s, kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v];
  }
  const out = new Float64Array(P.length), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    for (let k = 0; k < 3; k++) { const v = m[3 * k] * x + m[3 * k + 1] * y + m[3 * k + 2] * z; out[i + k] = v; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
  }
  const sh = [bed[0] / 2 - (lo[0] + hi[0]) / 2, bed[1] / 2 - (lo[1] + hi[1]) / 2, -lo[2]];
  for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] += sh[k];
  return out;
}
function to3MF(P, opts = {}) {
  const Q = orientForPrint(P, opts.down, opts.bed), key = new Map(), verts = [], tris = [];
  for (let i = 0; i < Q.length; i += 9) {
    const ids = [0, 1, 2].map(j => {
      const x = Q[i + 3 * j], y = Q[i + 3 * j + 1], z = Q[i + 3 * j + 2], k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
      if (!key.has(k)) { key.set(k, verts.length); verts.push(`<vertex x="${num(x)}" y="${num(y)}" z="${num(z)}"/>`); }
      return key.get(k);
    });
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) tris.push(`<triangle v1="${ids[0]}" v2="${ids[1]}" v3="${ids[2]}"/>`);
  }
  const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${esc(opts.title || 'Planform part')}</metadata>
<metadata name="Application">Planform</metadata>
<resources><object id="1" type="model" name="${esc(opts.title || 'Planform part')}"><mesh>
<vertices>${verts.join('')}</vertices>
<triangles>${tris.join('')}</triangles>
</mesh></object></resources>
<build><item objectid="1"/></build>
</model>
`;
  const enc = new TextEncoder();
  return zipStored([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>') },
    { name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ]);
}

return { DEFAULTS, MILL_FEEDS, POSTS, laserDefaults, millDefaults, laser, mill, gcode, simulate, to3MF, orientForPrint, zipStored, crc32,
  area, perimeter, winding, inside, distToLoops, chainSegments, orientRegion, offsetRegion, slice, adaptive, cutterLoad };
});
