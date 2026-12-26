// Planform parts library: parts, sub-assemblies and standard parts saved with a name, a category and a picture, to
// browse, search and drag into any assembly. An entry carries copies of the workspace documents it needs (a part, or
// an assembly and every part and sub-assembly in it), so it goes into another workspace whole: inserting it makes
// those documents there again, under new ids, the first time, and links to them after that.
// Entries live in a store: IndexedDB in the browser, or files in the desktop app (planform_server.py /api/library
// writes Documents/Planform/Library/<id>.planform-lib.json, see library_store.py), or memory in tests.
// No dependencies: Planform Assembly loads it as window.PlanformLibrary, node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformLibrary = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const clone = o => JSON.parse(JSON.stringify(o));
const SUMMARY = ['id', 'name', 'category', 'kind', 'thumb', 'created', 'modified', 'hw', 'note'];
const summary = e => { const s = {}; for (const k of SUMMARY) if (e[k] !== undefined) s[k] = e[k]; return s; };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const newId = () => 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* =================== stores: list / get / put / del =================== */
function memoryStore() {
  const m = new Map();
  return { kind: 'memory', list: async () => [...m.values()].map(v => summary(JSON.parse(v))), get: async id => m.has(id) ? JSON.parse(m.get(id)) : null,
    put: async e => { m.set(e.id, JSON.stringify(e)); }, del: async id => { m.delete(id); } };
}
function idbStore(name = 'planform-library') {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('e', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('e', mode), q = fn(t.objectStore('e')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  return { kind: 'browser', where: async () => 'this browser', list: async () => ((await tx('readonly', s => s.getAll())) || []).map(summary),
    get: async id => (await tx('readonly', s => s.get(id))) ?? null, put: e => tx('readwrite', s => s.put(e)).then(() => {}), del: id => tx('readwrite', s => s.delete(id)).then(() => {}) };
}
// the desktop app's server keeps each entry as a file in the library folder
function httpStore(base = '') {
  const call = async body => {
    const r = await fetch(base + '/api/library', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error || 'The library folder could not be used'); return j;
  };
  return { kind: 'files', where: async () => (await call({ op: 'where' })).path, list: async () => (await call({ op: 'list' })).entries,
    get: async id => (await call({ op: 'get', id })).entry ?? null, put: e => call({ op: 'put', entry: e }).then(() => {}), del: id => call({ op: 'del', id }).then(() => {}) };
}

/* =================== entries =================== */
// is it an entry? '' or what is wrong
function entryError(e) {
  if (!e || typeof e !== 'object') return 'not an entry';
  if (!ID_RE.test(e.id || '')) return 'bad id';
  if (!e.name || typeof e.name !== 'string') return 'it needs a name';
  if (!['part', 'assembly', 'hardware'].includes(e.kind)) return 'unknown kind';
  if (e.kind === 'hardware' ? !/^(hw|sp):/.test(e.hw || '') : !(Array.isArray(e.docs) && e.docs.some(d => d.id === e.root))) return 'it has nothing to insert';
  if (e.thumb && !/^data:image\/(png|jpeg);base64,/.test(e.thumb)) return 'the picture is not a PNG or JPEG';
  return '';
}
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
// entries whose name, category or note hold every word of the query, in category `cat` ('' = all); by name
function search(list, query = '', cat = '') {
  const words = norm(query).split(/\s+/).filter(Boolean);
  return list.filter(e => (!cat || e.category === cat) && words.every(w => norm(`${e.name} ${e.category || ''} ${e.note || ''} ${e.kind}`).includes(w)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
const categories = list => [...new Set(list.map(e => e.category || 'Uncategorised'))].sort((a, b) => a.localeCompare(b));

/* =================== documents in and out of an entry =================== */
// ls: { get(key) → string | null, keys() → [key] }, the workspace's localStorage
const PART_KEY = 'planform-3d-v1-doc-', ASM_KEY = 'planform-asm-v1-doc-';
const SKIP_EXTRA = /-(context|sim|exact|auto)$/; // what a part's tab keeps only for itself
const isHw = id => typeof id === 'string' && (id.startsWith('hw:') || id.startsWith('sp:'));
const isSub = id => typeof id === 'string' && id.startsWith('asm:');
const baseOf = id => id.split('@')[0];
const parse = s => { try { return JSON.parse(s); } catch (_) { return null; } };
// copies of a part (its id) or an assembly ('asm:' + id) and everything it uses: [{ id, kind, name, data, extra }]
function collect(ls, registry, id, out = [], seen = new Set()) {
  if (isHw(id)) return out;
  const sub = isSub(id), docId = sub ? id.slice(4) : baseOf(id);
  if (seen.has(docId)) return out; seen.add(docId);
  const pre = (sub ? ASM_KEY : PART_KEY) + docId, data = parse(ls.get(pre)), reg = registry.find(d => d.id === docId) || {};
  if (!data) throw new Error(`${reg.name || 'A part'} has nothing saved to copy`);
  const extra = {};
  if (!sub) for (const k of ls.keys()) if (k && k.startsWith(pre + '-') && !SKIP_EXTRA.test(k)) extra[k.slice(pre.length)] = ls.get(k);
  if (sub) for (const c of data.comps || []) collect(ls, registry, c.part, out, seen);
  out.push({ id: docId, kind: sub ? 'assembly' : 'part', name: reg.name || (sub ? 'Assembly' : 'Part'), data, extra });
  return out;
}
// a new entry for a part, an assembly or a standard part: { name, category, thumb?, note? } and what goes in
function makeEntry(meta, ls, registry, partId) {
  const e = { id: meta.id || newId(), name: String(meta.name || '').trim(), category: String(meta.category || '').trim() || 'Uncategorised', created: Date.now(), modified: Date.now() };
  if (meta.thumb) e.thumb = meta.thumb;
  if (meta.note) e.note = String(meta.note);
  if (isHw(partId)) Object.assign(e, { kind: 'hardware', hw: partId });
  else { e.docs = collect(ls, registry, partId); e.kind = isSub(partId) ? 'assembly' : 'part'; e.root = isSub(partId) ? partId.slice(4) : baseOf(partId); }
  const err = entryError(e); if (err) throw new Error(err);
  return e;
}
// a fingerprint of what an entry holds, to know a copy made from it is still the same
function signature(e) {
  if (e.kind === 'hardware') return e.hw;
  const s = JSON.stringify(e.docs.map(d => [d.kind, d.data, d.extra])); let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
}
// Make the entry's documents in a workspace. create(kind, name, data) → new document id; setItem(key, value) for a
// part's extras. Returns the id to insert ('<part id>', 'asm:<id>' or 'hw:…') and the documents it made ({ old: new }).
function unpack(e, create, setItem) {
  if (e.kind === 'hardware') return { insert: e.hw, made: {} };
  const made = {}, remap = id => {
    if (isHw(id)) return id;
    if (isSub(id)) return made[id.slice(4)] ? 'asm:' + made[id.slice(4)] : id;
    const at = id.indexOf('@'), b = at < 0 ? id : id.slice(0, at);
    return made[b] ? made[b] + (at < 0 ? '' : id.slice(at)) : id;
  };
  for (const d of e.docs) { // in order: each assembly after what it uses
    const data = clone(d.data);
    if (d.kind === 'assembly') for (const c of data.comps || []) c.part = remap(c.part);
    const nid = create(d.kind, d.name, data); made[d.id] = nid;
    if (d.kind === 'part') for (const [suffix, v] of Object.entries(d.extra || {})) if (v != null) setItem(PART_KEY + nid + suffix, v);
  }
  return { insert: e.kind === 'assembly' ? 'asm:' + made[e.root] : made[e.root], made };
}

return { memoryStore, idbStore, httpStore, summary, entryError, search, categories, collect, makeEntry, signature, unpack, newId, ID_RE };
});
