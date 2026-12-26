// Planform Exchange: mesh files for other programs.
//   glTF 2.0, as .gltf (JSON with the buffer inside) or .glb (binary): each part a named node with its own
//     mesh and colour; an assembly is a node with one child node per component. glTF is in metres with Y up,
//     so Planform's millimetres (Z up) are scaled by 1/1000 and turned: (x, y, z) -> (x, z, -y).
//   3MF (core spec 1.x): several named objects, each with a base material (name and display colour), in the
//     document's unit (millimetre or inch), as a zip. from3MF() reads them back: objects, colours (base
//     materials or the materials extension's colour groups), components and build transforms, any unit.
// Parasolid (.x_t) is not here: writing it needs Siemens' licensed Parasolid kernel.
// Items are { name, color: '#rrggbb', material, soup: [x, y, z, ...] triangles in mm, children: [items] }.
// No dependencies: window.PlanformExchange in the browser, require() in node.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformExchange = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* =================== colours =================== */
// '#rgb', '#rrggbb', 0xrrggbb or [r, g, b] (0..1) -> [r, g, b] in 0..1 (sRGB)
function rgbOf(c) {
  if (Array.isArray(c)) return c.slice(0, 3).map(v => Math.max(0, Math.min(1, +v || 0)));
  if (typeof c === 'number') return [(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255];
  let s = String(c || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map(x => x + x).join('');
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) return [0.6, 0.62, 0.66];
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
}
const toLinear = c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const toSRGB = c => c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
const hexOf = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

/* =================== bytes =================== */
const enc = s => new TextEncoder().encode(s);
const dec = b => new TextDecoder().decode(b);
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
    s += B64[n >> 18 & 63] + B64[n >> 12 & 63] + (i + 1 < b.length ? B64[n >> 6 & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return s;
}
function unbase64(s) {
  s = s.replace(/[^A-Za-z0-9+/]/g, ''); const out = new Uint8Array(Math.floor(s.length * 3 / 4)); let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | ((B64.indexOf(s[i + 2]) & 63) << 6) | (B64.indexOf(s[i + 3]) & 63);
    out[o++] = n >> 16 & 255; if (i + 2 < s.length) out[o++] = n >> 8 & 255; if (i + 3 < s.length) out[o++] = n & 255;
  }
  return out.subarray(0, o);
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function concat(parts) { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }

/* =================== zip (stored on write; stored or deflated on read) =================== */
function zip(files) { // [{ name, data: Uint8Array }]
  const chunks = [], central = []; let off = 0;
  for (const f of files) {
    const name = enc(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + f.data.length;
  }
  const cd = concat(central), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cd.length, true); e.setUint32(16, off, true);
  return concat([...chunks, cd, new Uint8Array(e.buffer)]);
}
// entries of a zip: [{ name, method, data (as stored), size }] from the central directory
function zipEntries(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1; for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw Error('This is not a 3MF file (no zip directory).');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const out = [];
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw Error('The 3MF file is damaged (zip directory).');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = dec(b.subarray(p + 46, p + 46 + nl)), start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    out.push({ name, method, size, data: b.subarray(start, start + csize) });
    p += 46 + nl + xl + cl;
  }
  return out;
}
// inflate a raw deflate stream: opts.inflateRaw (sync, e.g. node's zlib.inflateRawSync) or the browser's DecompressionStream
async function inflate(data, opts) {
  if (opts && opts.inflateRaw) return new Uint8Array(opts.inflateRaw(data));
  if (typeof DecompressionStream === 'undefined') throw Error('This browser cannot unpack compressed 3MF files.');
  const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(); w.write(data); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}
async function unzip(bytes, opts = {}) {
  const files = new Map();
  for (const en of zipEntries(bytes)) {
    if (en.method === 0) files.set(en.name, en.data);
    else if (en.method === 8) files.set(en.name, await inflate(en.data, opts));
    else throw Error(`${en.name} uses a zip compression Planform does not read (method ${en.method}).`);
  }
  return files;
}

/* =================== meshes =================== */
// weld a triangle soup into vertices shared by triangles with the same point and the same facet normal
// (so faces stay flat and sharp edges stay sharp); drops degenerate triangles
function indexMesh(soup, map = (x, y, z) => [x, y, z]) {
  const key = new Map(), pos = [], nrm = [], idx = [];
  for (let i = 0; i + 8 < soup.length; i += 9) {
    const p = [0, 1, 2].map(j => map(soup[i + 3 * j], soup[i + 3 * j + 1], soup[i + 3 * j + 2]));
    const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2], vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz);
    if (!(l > 1e-18)) continue;
    nx /= l; ny /= l; nz /= l;
    for (const q of p) {
      const k = `${Math.round(q[0] * 1e7)},${Math.round(q[1] * 1e7)},${Math.round(q[2] * 1e7)}|${Math.round(nx * 1e4)},${Math.round(ny * 1e4)},${Math.round(nz * 1e4)}`;
      let id = key.get(k); if (id == null) { id = pos.length / 3; key.set(k, id); pos.push(q[0], q[1], q[2]); nrm.push(nx, ny, nz); }
      idx.push(id);
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), idx: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) };
}
// shared corners only (for 3MF, which wants a closed mesh with shared vertices)
function weld(soup, scale = 1) {
  const key = new Map(), verts = [], tris = [];
  for (let i = 0; i + 8 < soup.length; i += 9) {
    const ids = [0, 1, 2].map(j => {
      const x = soup[i + 3 * j] * scale, y = soup[i + 3 * j + 1] * scale, z = soup[i + 3 * j + 2] * scale, k = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
      let id = key.get(k); if (id == null) { id = verts.length; key.set(k, id); verts.push([x, y, z]); } return id;
    });
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) tris.push(ids);
  }
  return { verts, tris };
}
// leaves of an item tree with their path names
function leaves(items, path = []) { const out = []; for (const it of items || []) { if (it.children && it.children.length) out.push(...leaves(it.children, path.concat(it.name || ''))); else if (it.soup && it.soup.length >= 9) out.push(Object.assign({}, it, { path: path.concat(it.name || '') })); } return out; }

/* =================== glTF 2.0 =================== */
const ZUP_TO_YUP_M = (x, y, z) => [x / 1000, z / 1000, -y / 1000];
// items -> { json, bin }: the document and its one binary buffer
function gltf(items, opts = {}) {
  const json = { asset: { version: '2.0', generator: 'Planform' }, scene: 0, scenes: [{ name: opts.title || 'Planform', nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
  const bins = []; let off = 0;
  const view = (arr, target) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), pad = (4 - (bytes.length % 4)) % 4;
    json.bufferViews.push(Object.assign({ buffer: 0, byteOffset: off, byteLength: bytes.length }, target ? { target } : {}));
    bins.push(bytes); if (pad) bins.push(new Uint8Array(pad)); off += bytes.length + pad;
    return json.bufferViews.length - 1;
  };
  const mats = new Map();
  const material = it => {
    const rgb = rgbOf(it.color), k = `${it.material || ''}|${hexOf(rgb)}`;
    if (!mats.has(k)) { json.materials.push({ name: it.material || hexOf(rgb), pbrMetallicRoughness: { baseColorFactor: [...rgb.map(toLinear), 1], metallicFactor: it.metal ? 0.6 : 0, roughnessFactor: 0.55 }, doubleSided: false }); mats.set(k, json.materials.length - 1); }
    return mats.get(k);
  };
  const node = it => {
    const n = { name: String(it.name || 'Part') };
    if (it.children && it.children.length) { n.children = it.children.map(node).filter(x => x != null); json.nodes.push(n); return json.nodes.length - 1; }
    if (!it.soup || it.soup.length < 9) return null;
    const m = indexMesh(it.soup, ZUP_TO_YUP_M); if (!m.idx.length) return null;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.pos[i + k]); hi[k] = Math.max(hi[k], m.pos[i + k]); }
    const nv = m.pos.length / 3;
    json.accessors.push({ bufferView: view(m.pos, 34962), componentType: 5126, count: nv, type: 'VEC3', min: lo, max: hi });
    const ap = json.accessors.length - 1;
    json.accessors.push({ bufferView: view(m.nrm, 34962), componentType: 5126, count: nv, type: 'VEC3' });
    const an = json.accessors.length - 1;
    json.accessors.push({ bufferView: view(m.idx, 34963), componentType: m.idx instanceof Uint32Array ? 5125 : 5123, count: m.idx.length, type: 'SCALAR' });
    json.meshes.push({ name: n.name, primitives: [{ attributes: { POSITION: ap, NORMAL: an }, indices: json.accessors.length - 1, material: material(it), mode: 4 }] });
    n.mesh = json.meshes.length - 1;
    json.nodes.push(n); return json.nodes.length - 1;
  };
  for (const it of items) { const k = node(it); if (k != null) json.scenes[0].nodes.push(k); }
  const bin = concat(bins);
  json.buffers.push({ byteLength: bin.length });
  if (!json.materials.length) delete json.materials;
  return { json, bin };
}
// .gltf text: the buffer goes inside as a data: URI
function toGLTF(items, opts = {}) { const { json, bin } = gltf(items, opts); json.buffers[0].uri = 'data:application/octet-stream;base64,' + base64(bin); return JSON.stringify(json); }
// .glb bytes: a 12-byte header, the JSON chunk (padded with spaces) and the BIN chunk (padded with zeros)
function toGLB(items, opts = {}) {
  const { json, bin } = gltf(items, opts);
  let js = enc(JSON.stringify(json)); const jp = (4 - js.length % 4) % 4; if (jp) js = concat([js, enc(' '.repeat(jp))]);
  const bp = (4 - bin.length % 4) % 4, B = bp ? concat([bin, new Uint8Array(bp)]) : bin;
  const total = 12 + 8 + js.length + (B.length ? 8 + B.length : 0), out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(js, 20);
  if (B.length) { const o = 20 + js.length; dv.setUint32(o, B.length, true); dv.setUint32(o + 4, 0x004E4942, true); out.set(B, o + 8); }
  return out;
}
// read .glb bytes or .gltf text back: { json, bin }
function parseGLTF(data) {
  if (typeof data === 'string') { const json = JSON.parse(data), u = json.buffers && json.buffers[0] && json.buffers[0].uri; return { json, bin: u && u.startsWith('data:') ? unbase64(u.slice(u.indexOf(',') + 1)) : new Uint8Array(0) }; }
  const b = data instanceof Uint8Array ? data : new Uint8Array(data), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0, true) !== 0x46546C67) throw Error('This is not a GLB file.');
  const jl = dv.getUint32(12, true), json = JSON.parse(dec(b.subarray(20, 20 + jl)).trim());
  const o = 20 + jl, bin = o + 8 <= b.length ? b.subarray(o + 8, o + 8 + dv.getUint32(o, true)) : new Uint8Array(0);
  return { json, bin };
}
// the meshes of a glTF as Planform items again (mm, Z up), node transforms applied
function gltfItems(json, bin) {
  const acc = i => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = { VEC3: 3, SCALAR: 1, VEC2: 2, VEC4: 4 }[a.type] * a.count, start = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType]; return new T(bin.buffer.slice(start, start + n * T.BYTES_PER_ELEMENT)); };
  const mul = (A, B) => { const C = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) C[c * 4 + r] += A[k * 4 + r] * B[c * 4 + k]; return C; };
  const local = n => { if (n.matrix) return n.matrix.slice(); const [tx, ty, tz] = n.translation || [0, 0, 0], [qx, qy, qz, qw] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1];
    return [(1 - 2 * (qy * qy + qz * qz)) * sx, 2 * (qx * qy + qz * qw) * sx, 2 * (qx * qz - qy * qw) * sx, 0, 2 * (qx * qy - qz * qw) * sy, (1 - 2 * (qx * qx + qz * qz)) * sy, 2 * (qy * qz + qx * qw) * sy, 0, 2 * (qx * qz + qy * qw) * sz, 2 * (qy * qz - qx * qw) * sz, (1 - 2 * (qx * qx + qy * qy)) * sz, 0, tx, ty, tz, 1]; };
  const out = [];
  const walk = (k, M, path) => {
    const n = json.nodes[k], W = mul(M, local(n)), name = n.name || `Node ${k}`;
    if (n.mesh != null) for (const pr of json.meshes[n.mesh].primitives) {
      if ((pr.mode ?? 4) !== 4) continue;
      const P = acc(pr.attributes.POSITION), I = pr.indices != null ? acc(pr.indices) : Uint32Array.from({ length: P.length / 3 }, (_, i) => i), soup = new Float32Array(I.length * 3);
      I.forEach((v, j) => { const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2], wx = W[0] * x + W[4] * y + W[8] * z + W[12], wy = W[1] * x + W[5] * y + W[9] * z + W[13], wz = W[2] * x + W[6] * y + W[10] * z + W[14];
        soup[3 * j] = wx * 1000; soup[3 * j + 1] = -wz * 1000; soup[3 * j + 2] = wy * 1000; });
      const mt = pr.material != null && json.materials ? json.materials[pr.material] : null, f = mt && mt.pbrMetallicRoughness && mt.pbrMetallicRoughness.baseColorFactor;
      out.push({ name, path: path.concat(name), color: f ? hexOf(f.slice(0, 3).map(toSRGB)) : null, material: mt && mt.name || null, soup });
    }
    for (const c of n.children || []) walk(c, W, path.concat(name));
  };
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const k of (json.scenes || [{ nodes: json.nodes.map((_, i) => i) }])[json.scene || 0].nodes) walk(k, I4, []);
  return out;
}

/* =================== 3MF =================== */
const UNIT_MM = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const xesc = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const num = v => { const r = Math.round(v * 1e6) / 1e6; return String(Object.is(r, -0) ? 0 : r); };
// items -> 3MF bytes. opts: { unit: 'millimeter' | 'inch' | …, title, designer, description }
function to3MF(items, opts = {}) {
  const unit = UNIT_MM[opts.unit] ? opts.unit : 'millimeter', sc = 1 / UNIT_MM[unit], parts = leaves(items);
  const mats = [], mkey = new Map(), objs = [];
  parts.forEach((p, i) => {
    const rgb = rgbOf(p.color), k = `${p.material || ''}|${hexOf(rgb)}`;
    if (!mkey.has(k)) { mkey.set(k, mats.length); mats.push({ name: p.material || hexOf(rgb), color: hexOf(rgb) + 'FF' }); }
    const m = weld(p.soup, sc);
    objs.push(`<object id="${i + 2}" type="model" name="${xesc(p.path.filter(Boolean).join(' / ') || `Part ${i + 1}`)}"${p.partNumber ? ` partnumber="${xesc(p.partNumber)}"` : ''} pid="1" pindex="${mkey.get(k)}"><mesh><vertices>${m.verts.map(v => `<vertex x="${num(v[0])}" y="${num(v[1])}" z="${num(v[2])}"/>`).join('')}</vertices><triangles>${m.tris.map(t => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh></object>`);
  });
  const meta = [['Title', opts.title || 'Planform model'], ['Application', 'Planform'], ['Designer', opts.designer], ['Description', opts.description], ['CreationDate', opts.date || new Date().toISOString().slice(0, 10)]].filter(x => x[1]);
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
${meta.map(([k, v]) => `<metadata name="${k}">${xesc(v)}</metadata>`).join('\n')}
<resources>
<basematerials id="1">${mats.map(m => `<base name="${xesc(m.name)}" displaycolor="${m.color}"/>`).join('')}</basematerials>
${objs.join('\n')}
</resources>
<build>${parts.map((_, i) => `<item objectid="${i + 2}"/>`).join('')}</build>
</model>
`;
  return zip([
    { name: '[Content_Types].xml', data: enc('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>') },
    { name: '_rels/.rels', data: enc('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: enc(model) },
  ]);
}
// a small XML reader for 3MF: start, end and self-closing tags with attributes, and text
const unesc = s => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()] || String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))));
function* xmlTags(s) {
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[6] != null) { yield { text: unesc(m[6]) }; continue; }
    if (m[1] != null) { yield { text: m[1] }; continue; }
    if (!m[3]) continue;
    const at = {}, ar = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a;
    while ((a = ar.exec(m[4]))) at[a[1]] = unesc(a[2] != null ? a[2] : a[3]);
    const name = m[3].replace(/^[\w.-]+:/, ''); // namespace prefixes off (m:colorgroup -> colorgroup)
    yield { name, end: m[2] === '/', self: m[5] === '/', at };
  }
}
// 3MF transforms are 3 × 4 (row vectors): x' = x·m00 + y·m10 + z·m20 + m30, …
const parseT = s => { if (!s) return null; const v = s.trim().split(/\s+/).map(Number); return v.length === 12 && v.every(Number.isFinite) ? v : null; };
const mulT = (A, B) => !A ? B : !B ? A : [ // apply A, then B
  A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
  A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
  A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  A[9] * B[0] + A[10] * B[3] + A[11] * B[6] + B[9], A[9] * B[1] + A[10] * B[4] + A[11] * B[7] + B[10], A[9] * B[2] + A[10] * B[5] + A[11] * B[8] + B[11]];
// 3MF bytes -> { unit, title, objects: [{ name, color, material, soup (Float32Array, mm), tris }], warnings }
async function from3MF(bytes, opts = {}) {
  const files = await unzip(bytes, opts), warnings = [];
  let target = '3D/3dmodel.model';
  const rels = files.get('_rels/.rels');
  if (rels) for (const t of xmlTags(dec(rels))) if (t.name === 'Relationship' && /3dmodel$/.test(t.at.Type || '')) target = (t.at.Target || target).replace(/^\//, '');
  const xml = files.get(target) || [...files.entries()].find(([k]) => /\.model$/i.test(k))?.[1];
  if (!xml) throw Error('The 3MF file has no 3D model in it.');
  let unit = 'millimeter', title = '', metaName = null, cur = null, group = null;
  const groups = new Map(), objects = new Map(), build = [];
  for (const t of xmlTags(dec(xml))) {
    if (t.text != null) { if (metaName === 'Title') title += t.text; continue; }
    if (t.end) { if (t.name === 'metadata') metaName = null; else if (t.name === 'object') cur = null; else if (t.name === 'basematerials' || t.name === 'colorgroup') group = null; continue; }
    const a = t.at;
    switch (t.name) {
      case 'model': if (a.unit) unit = a.unit; break;
      case 'metadata': metaName = t.self ? null : a.name; break;
      case 'basematerials': case 'colorgroup': group = []; groups.set(a.id, group); if (t.self) group = null; break;
      case 'base': if (group) group.push({ name: a.name || '', color: a.displaycolor || null }); break;
      case 'color': if (group) group.push({ name: '', color: a.color || null }); break;
      case 'object': cur = { id: a.id, name: a.name || '', pid: a.pid, pindex: a.pindex, verts: [], tris: [], comps: [], type: a.type || 'model' }; objects.set(a.id, cur); break;
      case 'vertex': if (cur) cur.verts.push(+a.x, +a.y, +a.z); break;
      case 'triangle': if (cur) cur.tris.push([+a.v1, +a.v2, +a.v3, a.pid, a.p1]); break;
      case 'component': if (cur) { if (a['p:path'] || a.path) warnings.push('Some parts live in other files of the 3MF package (the production extension); they are left out.'); else cur.comps.push({ id: a.objectid, T: parseT(a.transform) }); } break;
      case 'item': build.push({ id: a.objectid, T: parseT(a.transform), part: a.partnumber || '' }); break;
    }
  }
  const k = UNIT_MM[unit]; if (!k) throw Error(`The 3MF file uses a unit Planform does not know: ${unit}.`);
  const look = (pid, idx) => { const g = groups.get(pid); const e = g && g[+idx || 0]; return e ? { color: e.color ? '#' + e.color.replace(/^#/, '').slice(0, 6).toUpperCase() : null, name: e.name } : null; };
  const out = [];
  const place = (id, T, path, depth) => {
    const o = objects.get(id); if (!o || depth > 32) return;
    const name = o.name || `Object ${id}`;
    if (o.tris.length) {
      const soup = new Float32Array(o.tris.length * 9), V = o.verts; let colorVotes = new Map();
      o.tris.forEach((tr, j) => {
        for (let c = 0; c < 3; c++) {
          const v = tr[c] * 3; let x = V[v], y = V[v + 1], z = V[v + 2];
          if (T) { const X = x * T[0] + y * T[3] + z * T[6] + T[9], Y = x * T[1] + y * T[4] + z * T[7] + T[10], Z = x * T[2] + y * T[5] + z * T[8] + T[11]; x = X; y = Y; z = Z; }
          soup[9 * j + 3 * c] = x * k; soup[9 * j + 3 * c + 1] = y * k; soup[9 * j + 3 * c + 2] = z * k;
        }
        if (tr[3] != null) { const m = look(tr[3], tr[4]); if (m && m.color) colorVotes.set(m.color, (colorVotes.get(m.color) || 0) + 1); }
      });
      const own = o.pid != null ? look(o.pid, o.pindex) : null;
      const voted = [...colorVotes.entries()].sort((x, y) => y[1] - x[1])[0];
      out.push({ name, path: path.concat(name), color: own && own.color || (voted ? voted[0] : null), material: own && own.name || null, soup, tris: o.tris.length });
    }
    for (const c of o.comps) place(c.id, mulT(c.T, T), path.concat(name), depth + 1);
  };
  for (const it of build) place(it.id, it.T, [], 0);
  if (!build.length) warnings.push('The 3MF file has nothing on its build plate.');
  return { unit, title: title.trim(), objects: out, warnings };
}

return { rgbOf, hexOf, toLinear, toSRGB, base64, unbase64, crc32, zip, zipEntries, unzip, indexMesh, weld, leaves,
  gltf, toGLTF, toGLB, parseGLTF, gltfItems, to3MF, from3MF, xmlTags, UNIT_MM };
});
