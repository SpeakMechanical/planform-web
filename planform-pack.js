// Planform Pack and Go: one .zip with a workspace document and everything it references, and back.
//
//   pack(rootId, ws)    -> Promise<Uint8Array>  the zip
//   unpack(bytes, ws)   -> Promise<{ root, docs }> new documents made from a zip
//   readPack(bytes)     -> Promise<{ manifest, docs: [{ meta, data, extras }], files }>  (the viewer reads it this way)
//   zip(files) / unzip(bytes)   a small zip writer (stored) and reader (stored and deflated)
//
// What goes in: the document, and for an assembly every part it uses. Each document travels with all the data
// Planform keeps beside it in the browser (imported meshes and their exact BREP shapes, OpenSCAD files for
// include and import, material, simulation setup), and fonts are added when an OpenSCAD part uses text().
//
//   manifest.json            { app: 'planform-pack', version, root, docs: [{ id, kind, name, file }] }
//   docs/<id>.json           { meta: { id, kind, name }, data, extras: { suffix: text } }
//   fonts/<file>.ttf         fonts used by text() (Planform ships them too; kept so the package is complete)
//
// ws (the workspace, or a test double): { docs(): [{id, kind, name}], get(key) -> string|null, keys() -> [key],
//   create(kind, name) -> {id}, set(key, text), fetch?(path) -> Promise<Uint8Array> }
// No dependencies: the workspace and the viewer load it as window.PlanformPack, node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPack = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const PREFIX = { part: 'planform-3d-v1-doc-', drawing: 'planform-cad-v1-doc-', assembly: 'planform-asm-v1-doc-' };
const EXT = { part: '.planform-part.json', drawing: '.planform-drawing.json', assembly: '.planform-assembly.json' };
const FONTS = ['vendor/fonts/LiberationSans-Regular.ttf'];
const enc = s => new TextEncoder().encode(s), dec = b => new TextDecoder().decode(b);

/* ---------------------------------------------------------------- zip */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
// files: { name: string | Uint8Array } -> Uint8Array (entries stored, UTF-8 names)
function zip(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [name, v] of Object.entries(files)) {
    const data = typeof v === 'string' ? enc(v) : v, nm = enc(name), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), nm, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + data.length;
  }
  const csize = central.reduce((s, b) => s + b.length, 0), n = Object.keys(files).length;
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, n, true); e.setUint16(10, n, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let k = 0; for (const b of all) { out.set(b, k); k += b.length; }
  return out;
}
async function inflate(b) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read compressed zip files. Re-save the zip without compression.');
  const s = new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
// Uint8Array -> { name: Uint8Array }
async function unzip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1; for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('That is not a zip file.');
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const out = {};
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('The zip file is damaged.');
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
    const name = dec(b.subarray(p + 46, p + 46 + nlen));
    const start = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = b.subarray(start, start + csize);
    if (!name.endsWith('/')) {
      if (method === 0) out[name] = raw.slice();
      else if (method === 8) out[name] = await inflate(raw);
      else throw new Error(`${name} uses a zip compression Planform can't read.`);
    }
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

/* ---------------------------------------------------------------- Pack and Go */
const parse = s => { try { return JSON.parse(s); } catch (_) { return null; } };
// every OpenSCAD source in a part (parts and groups)
function usesText(objs) { let t = false; const walk = o => { if (o.kind === 'scad' && /\btext\s*\(/.test((o.params && o.params.src) || '')) t = true; (o.children || []).forEach(walk); }; (objs || []).forEach(walk); return t; }
// the documents a document needs: itself, and for an assembly its parts
function closure(rootId, ws) {
  const docs = ws.docs(), byId = new Map(docs.map(d => [d.id, d])), out = [], seen = new Set();
  const visit = id => {
    if (seen.has(id)) return; const d = byId.get(id); if (!d) return; seen.add(id); out.push(d);
    if (d.kind === 'assembly') { const a = parse(ws.get(PREFIX.assembly + id)) || {}; for (const c of a.comps || []) visit(c.part); }
  };
  visit(rootId);
  if (!out.length) throw new Error('No such document.');
  return out;
}
function docEntry(d, ws) {
  const key = PREFIX[d.kind] + d.id, data = parse(ws.get(key));
  const extras = {};
  for (const k of ws.keys()) if (k.startsWith(key + '-')) { const v = ws.get(k); if (v != null) extras[k.slice(key.length + 1)] = v; }
  return { meta: { id: d.id, kind: d.kind, name: d.name }, data, extras };
}
async function pack(rootId, ws) {
  const list = closure(rootId, ws), files = {}, docs = [];
  let text = false;
  for (const d of list) {
    const e = docEntry(d, ws), file = `docs/${d.id}.json`;
    if (!e.data) throw new Error(`${d.name} is empty, so there is nothing to pack yet.`);
    files[file] = JSON.stringify(e); docs.push({ id: d.id, kind: d.kind, name: d.name, file });
    if (d.kind === 'part' && usesText(e.data.objs)) text = true;
  }
  const fonts = [];
  if (text && ws.fetch) for (const f of FONTS) { try { const b = await ws.fetch(f); if (b) { const n = 'fonts/' + f.split('/').pop(); files[n] = b; fonts.push(n); } } catch (_) {} }
  files['manifest.json'] = JSON.stringify({ app: 'planform-pack', version: 1, created: new Date().toISOString(), root: rootId, docs, fonts }, null, 1);
  return zip(files);
}
async function readPack(bytes) {
  const files = await unzip(bytes), m = files['manifest.json'] && parse(dec(files['manifest.json']));
  if (!m || m.app !== 'planform-pack') throw new Error('That zip is not a Planform Pack and Go package.');
  const docs = m.docs.map(d => { const e = files[d.file] && parse(dec(files[d.file])); if (!e) throw new Error(`The package is missing ${d.file}.`); return e; });
  return { manifest: m, docs, files };
}
// make new documents from a package (fresh ids, so it can be opened twice); assemblies point at the new parts
async function unpack(bytes, ws) {
  const { manifest, docs } = await readPack(bytes), map = new Map(), made = [];
  const order = docs.slice().sort((a, b) => (a.meta.kind === 'assembly') - (b.meta.kind === 'assembly'));
  for (const e of order) {
    const name = ws.docs().some(d => d.name === e.meta.name) ? `${e.meta.name} (unpacked)` : e.meta.name;
    const nd = ws.create(e.meta.kind, name); map.set(e.meta.id, nd.id); made.push(nd);
    let data = e.data;
    if (e.meta.kind === 'assembly') data = Object.assign({}, data, { comps: (data.comps || []).map(c => Object.assign({}, c, { part: map.get(c.part) || c.part })) });
    const key = PREFIX[e.meta.kind] + nd.id;
    ws.set(key, JSON.stringify(data));
    for (const [suf, v] of Object.entries(e.extras || {})) ws.set(key + '-' + suf, v);
  }
  return { root: map.get(manifest.root), docs: made };
}
const fileName = name => String(name).replace(/[\\/:*?"<>|]+/g, '_') + '.planform-pack.zip';

return { zip, unzip, crc32, pack, unpack, readPack, closure, usesText, fileName, PREFIX, EXT };
});
