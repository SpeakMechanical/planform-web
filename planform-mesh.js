// Planform Mesh: read STL (binary or ASCII) and OBJ files into a triangle soup (9 numbers per triangle),
// pack soups compactly for storage, and write STL, OFF and AMF (and 2D outlines as DXF and SVG). No dependencies: Planform 3D loads it as window.PlanformMesh,
// node's tests with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformMesh = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

class MeshError extends Error {}

function isBinarySTL(buf) {
  if (buf.byteLength < 84) return false;
  const n = new DataView(buf).getUint32(80, true);
  if (84 + n * 50 === buf.byteLength) return true; // the size matches the triangle count exactly
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 512)));
  return !/^\s*solid[\s\S]*facet/i.test(head);
}
function parseSTL(buf) {
  if (isBinarySTL(buf)) {
    const dv = new DataView(buf), n = dv.getUint32(80, true);
    if (84 + n * 50 > buf.byteLength) throw new MeshError('This STL file is cut short.');
    const out = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) { const o = 84 + t * 50 + 12; for (let k = 0; k < 9; k++) out[t * 9 + k] = dv.getFloat32(o + k * 4, true); }
    return out;
  }
  const text = new TextDecoder().decode(new Uint8Array(buf)), out = [];
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g; let m;
  while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
  if (!out.length || out.length % 9) throw new MeshError('No triangles found in this STL file.');
  return Float32Array.from(out);
}
function parseOBJ(text) {
  const v = [], out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v') v.push([+parts[1], +parts[2], +parts[3]]);
    else if (parts[0] === 'f') {
      const idx = parts.slice(1).map(p => { const i = parseInt(p.split('/')[0], 10); return i < 0 ? v.length + i : i - 1; });
      if (idx.some(i => !(i >= 0 && i < v.length))) throw new MeshError('This OBJ file has a face that points to a missing vertex.');
      for (let k = 1; k < idx.length - 1; k++) out.push(...v[idx[0]], ...v[idx[k]], ...v[idx[k + 1]]);
    }
  }
  if (!out.length) throw new MeshError('No faces found in this OBJ file.');
  return Float32Array.from(out);
}
function read(name, buf) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'stl') return parseSTL(buf);
  if (ext === 'obj') return parseOBJ(new TextDecoder().decode(new Uint8Array(buf)));
  throw new MeshError('Planform can import .stl and .obj meshes.');
}
function signedVolume(P) {
  let v = 0;
  for (let i = 0; i < P.length; i += 9) v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  return v / 6;
}
// tidy an imported mesh: drop degenerate triangles, wind it outward, and sit it centred on the floor
function prepare(P) {
  const keep = [];
  for (let i = 0; i < P.length; i += 9) {
    const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-12) keep.push(i);
  }
  const out = new Float32Array(keep.length * 9); keep.forEach((i, t) => out.set(P.subarray(i, i + 9), t * 9));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], out[i + k]); max[k] = Math.max(max[k], out[i + k]); }
  const shift = [-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2]];
  for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] += shift[k];
  const flipped = signedVolume(out) < 0;
  if (flipped) for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) { const t = out[i + 3 + k]; out[i + 3 + k] = out[i + 6 + k]; out[i + 6 + k] = t; }
  // a closed mesh has every edge shared by two faces; an edge split where another face's corner sits on it
  // (common after boolean cuts) still counts as closed when its pieces lie along a longer edge
  const edges = new Map(), key = i => `${Math.round(out[i] * 1e4)},${Math.round(out[i + 1] * 1e4)},${Math.round(out[i + 2] * 1e4)}`;
  for (let i = 0; i < out.length; i += 9) for (const [a, b] of [[0, 3], [3, 6], [6, 0]]) {
    const ka = key(i + a), kb = key(i + b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    const e = edges.get(k); if (e) e.n++; else edges.set(k, { n: 1, p: [out[i + a], out[i + a + 1], out[i + a + 2]], q: [out[i + b], out[i + b + 1], out[i + b + 2]] });
  }
  const loose = [...edges.values()].filter(e => e.n === 1);
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1, h = diag / 40, eps = diag * 1e-5, grid = new Map();
  const cell = v => `${Math.floor(v[0] / h)},${Math.floor(v[1] / h)},${Math.floor(v[2] / h)}`;
  loose.forEach((e, i) => { const L = Math.hypot(e.q[0] - e.p[0], e.q[1] - e.p[1], e.q[2] - e.p[2]), n = Math.max(1, Math.ceil(L / (h / 2))); for (let s = 0; s <= n; s++) { const t = s / n, c = cell([0, 1, 2].map(k => e.p[k] + (e.q[k] - e.p[k]) * t)); let a = grid.get(c); if (!a) grid.set(c, a = new Set()); a.add(i); } });
  const onSeg = (m, e) => { const d = [0, 1, 2].map(k => e.q[k] - e.p[k]), L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; if (!L2) return false; const t = ((m[0] - e.p[0]) * d[0] + (m[1] - e.p[1]) * d[1] + (m[2] - e.p[2]) * d[2]) / L2; if (t < -1e-6 || t > 1 + 1e-6) return false; return Math.hypot(e.p[0] + d[0] * t - m[0], e.p[1] + d[1] * t - m[1], e.p[2] + d[2] * t - m[2]) < eps; };
  let open = 0;
  loose.forEach((e, i) => {
    const m = [0, 1, 2].map(k => (e.p[k] + e.q[k]) / 2), g = m.map(v => Math.floor(v / h));
    let partner = false; // look in the neighbouring cells too: a long edge's samples may fall just across a cell boundary
    search: for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++)
      for (const j of grid.get(`${g[0] + a},${g[1] + b},${g[2] + d}`) || []) if (j !== i && onSeg(m, loose[j])) { partner = true; break search; }
    if (!partner) open++;
  });
  return { soup: out, triangles: out.length / 9, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], volume: Math.abs(signedVolume(out)), flipped, openEdges: open, dropped: P.length / 9 - keep.length };
}
// compact storage: Float32 bytes as base64
function pack(soup) { const b = new Uint8Array(soup.buffer, soup.byteOffset, soup.byteLength); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
function unpack(b64) { const s = atob(b64), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return new Float32Array(b.buffer); }

// shared vertices for writers that index them
function indexed(soup) {
  const key = new Map(), verts = [], tris = [];
  for (let i = 0; i < soup.length; i += 9) {
    const t = [];
    for (let k = 0; k < 9; k += 3) { const x = soup[i + k], y = soup[i + k + 1], z = soup[i + k + 2], id = `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`; let n = key.get(id); if (n === undefined) { n = verts.length; key.set(id, n); verts.push([x, y, z]); } t.push(n); }
    if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) tris.push(t);
  }
  return { verts, tris };
}
const g6 = v => String(+(+v).toFixed(6));
// OFF (Object File Format), as OpenSCAD writes it
function toOFF(soup) {
  const { verts, tris } = indexed(soup);
  return `OFF\n${verts.length} ${tris.length} 0\n` + verts.map(v => v.map(g6).join(' ')).join('\n') + '\n' + tris.map(t => '3 ' + t.join(' ')).join('\n') + '\n';
}
// AMF (Additive Manufacturing File), millimetres
function toAMF(soup, name = 'Planform') {
  const { verts, tris } = indexed(soup), esc = t => String(t).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<amf unit="millimeter" version="1.1">\n <metadata type="name">${esc(name)}</metadata>\n <object id="0">\n  <mesh>\n   <vertices>\n` +
    verts.map(v => `    <vertex><coordinates><x>${g6(v[0])}</x><y>${g6(v[1])}</y><z>${g6(v[2])}</z></coordinates></vertex>`).join('\n') +
    `\n   </vertices>\n   <volume>\n` + tris.map(t => `    <triangle><v1>${t[0]}</v1><v2>${t[1]}</v2><v3>${t[2]}</v3></triangle>`).join('\n') + `\n   </volume>\n  </mesh>\n </object>\n</amf>\n`;
}
// binary STL
function toSTL(soup) {
  const n = soup.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf); dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = t * 9, ux = soup[o + 3] - soup[o], uy = soup[o + 4] - soup[o + 1], uz = soup[o + 5] - soup[o + 2], vx = soup[o + 6] - soup[o], vy = soup[o + 7] - soup[o + 1], vz = soup[o + 8] - soup[o + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const L = Math.hypot(nx, ny, nz) || 1;
    const b = 84 + t * 50; dv.setFloat32(b, nx / L, true); dv.setFloat32(b + 4, ny / L, true); dv.setFloat32(b + 8, nz / L, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(b + 12 + k * 4, soup[o + k], true);
  }
  return buf;
}
// 2D outlines (regions: [outline, ...holes]) as DXF polylines and as an SVG path, in millimetres
function regionsToDXF(regions) {
  const out = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  for (const rg of regions) for (const r of rg) { out.push('0', 'LWPOLYLINE', '8', '0', '90', String(r.length), '70', '1'); for (const p of r) out.push('10', g6(p[0]), '20', g6(p[1])); }
  out.push('0', 'ENDSEC', '0', 'EOF'); return out.join('\n') + '\n';
}
function regionsToSVG(regions) {
  const all = regions.flat(2); if (!all.length) return '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1])), y1 = Math.max(...all.map(p => p[1])), w = x1 - x0, h = y1 - y0;
  const d = regions.map(rg => rg.map(r => 'M' + r.map(p => `${g6(p[0] - x0)},${g6(y1 - p[1])}`).join('L') + 'Z').join('')).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${g6(w)}mm" height="${g6(h)}mm" viewBox="0 0 ${g6(w)} ${g6(h)}"><path d="${d}" fill="black" fill-rule="evenodd" stroke="none"/></svg>\n`;
}

return { read, parseSTL, parseOBJ, prepare, pack, unpack, MeshError, toOFF, toAMF, toSTL, regionsToDXF, regionsToSVG };
});
