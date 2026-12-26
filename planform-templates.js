// Planform Templates: what a new part, assembly or drawing starts from. A template sets the document unit (mm
// or inch), a part's material, a drawing's sheet size, projection, standard views and title block, and may
// carry a whole document (made with "Save as template"), which a new document then starts as a copy of.
// A few are built in; the user's own live in localStorage ('planform-templates') with the default per kind.
// No dependencies: window.PlanformTemplates in the browser, require() in node (with any getItem/setItem store).
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformTemplates = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const KEY = 'planform-templates', DEF = 'planform-template-default-';
// materials by density (g/cm³), the key Planform 3D keeps a part's material under
const MATERIALS = { '2.70': 'Aluminium', '7.85': 'Steel', '1.24': 'PLA', '1.04': 'ABS', '0.60': 'Pine wood' };
const SHEET_PARAMS = { t: 2, r: 2, k: 0, mat: 'crca', w: 200, d: 120, outline: null, holes: [], rw: 0, rd: 0, flat: false,
  flanges: [0, 1, 2, 3].map(edge => ({ edge, h: 30, angle: 90, up: true, in0: 0, in1: 0, relief: 'rect', hem: '', hemLen: 8, hemGap: 0 })),
  corner: { type: 'round', size: 0 } };
const BUILTIN = [
  { id: 'part-mm', kind: 'part', name: 'Part, millimetres', note: 'Aluminium, mm', units: 'mm', material: '2.70' },
  { id: 'part-in', kind: 'part', name: 'Part, inches', note: 'Steel, inches, 1/8" snap', units: 'in', material: '7.85' },
  { id: 'part-sheet', kind: 'part', name: 'Sheet-metal part', note: '200 x 120 tray, 2 mm CRCA, round corner reliefs', units: 'mm', material: '7.85', start: 'sheet' },
  { id: 'asm-mm', kind: 'assembly', name: 'Assembly, millimetres', note: 'mm', units: 'mm' },
  { id: 'asm-in', kind: 'assembly', name: 'Assembly, inches', note: 'inches', units: 'in' },
  { id: 'dwg-blank', kind: 'drawing', name: 'Blank drawing', note: 'No sheet, mm', units: 'mm', sheet: '' },
  { id: 'dwg-a3-iso', kind: 'drawing', name: 'A3, ISO, first angle', note: 'mm, ISO 2768-m, four views, section and detail', units: 'mm', sheet: 'A3', projection: 'first', views: ['front', 'top', 'side', 'iso'], tolerance: 'ISO 2768-m' },
  { id: 'dwg-a4-iso', kind: 'drawing', name: 'A4, ISO, first angle', note: 'mm, three views, no section', units: 'mm', sheet: 'A4', projection: 'first', views: ['front', 'top', 'iso'], section: false, detail: false, tolerance: 'ISO 2768-m' },
  { id: 'dwg-a3-in', kind: 'drawing', name: 'A3, third angle, inches', note: 'inches, ±0.005 in, four views', units: 'in', sheet: 'A3', projection: 'third', views: ['front', 'top', 'side', 'iso'], tolerance: '±0.005 in' },
].map(t => Object.assign({ builtin: true }, t));
const KINDS = { part: 'Part', assembly: 'Assembly', drawing: 'Drawing' };

const read = (store, k, d) => { try { const v = JSON.parse(store.getItem(k)); return v ?? d; } catch (_) { return d; } };
const write = (store, k, v) => { try { store.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };
const clone = o => JSON.parse(JSON.stringify(o));
function user(store) { const v = store ? read(store, KEY, []) : []; return Array.isArray(v) ? v.filter(t => t && t.id && KINDS[t.kind]) : []; }
// templates of a kind: built-in first, then the user's
const list = (kind, store) => [...BUILTIN, ...user(store)].filter(t => !kind || t.kind === kind);
const get = (id, store) => list(null, store).find(t => t.id === id) || null;
function defaultFor(kind, store) { const id = store ? read(store, DEF + kind, null) : null; return (id && get(id, store)) || list(kind, store)[0] || null; }
function setDefault(kind, id, store) { if (!get(id, store)) return false; return write(store, DEF + kind, id); }
// keep a document as a template: its content and settings, under a name
function fromDoc(kind, name, data, extra = {}) {
  if (!KINDS[kind]) throw Error('Only parts, assemblies and drawings have templates.');
  const d = clone(data || {});
  const t = { id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, name: String(name || `My ${KINDS[kind].toLowerCase()} template`).slice(0, 80),
    units: d.docUnits === 'in' ? 'in' : 'mm', data: d, created: Date.now() };
  if (kind === 'drawing' && d.template) Object.assign(t, pick(d.template, ['sheet', 'projection', 'views', 'section', 'detail', 'tolerance', 'title']));
  if (kind === 'drawing' && d.views && d.views.sheet) Object.assign(t, { sheet: d.views.sheet, projection: d.views.projection || 'first' });
  return Object.assign(t, extra, { note: extra.note || `Your template: ${KINDS[kind].toLowerCase()}, ${t.units === 'in' ? 'inches' : 'mm'}` });
}
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
function save(t, store) { const all = user(store).filter(x => x.id !== t.id); all.push(t); return write(store, KEY, all) ? t : null; }
function remove(id, store) {
  const all = user(store), t = all.find(x => x.id === id); if (!t) return false;
  write(store, KEY, all.filter(x => x.id !== id));
  if (read(store, DEF + t.kind, null) === id) try { store.removeItem(DEF + t.kind); } catch (_) {}
  return true;
}

// the title block info a drawing template fills in
function titleInfo(t, extra = {}) {
  const T = t.title || {};
  return Object.assign({ by: T.by || '', checked: T.checked || '', number: T.number || '', rev: T.rev || '', units: `${t.units === 'in' ? 'in' : 'mm'} · ${t.tolerance || (t.units === 'in' ? '±0.005 in' : 'ISO 2768-m')}` }, extra);
}
// options for PlanformViews.makeDrawing from a drawing template
function drawingOptions(t) {
  if (!t || t.kind !== 'drawing' || !t.sheet) return {};
  return Object.assign({ sheet: t.sheet, projection: t.projection || 'first' }, t.views ? { views: t.views.slice() } : {}, pick(t, ['scale', 'section', 'detail']), titleInfo(t));
}
// The document a new part, assembly or drawing starts with. ctx: { name, views (window.PlanformViews), date }.
// Returns { data, mat, dfm } (kept beside the part: its material key; how it is made, how many, quoted tooling) or null for an empty document.
function docData(t, ctx = {}) {
  if (!t) return null;
  if (t.data) { const d = clone(t.data); delete d.template; d.docUnits = t.units === 'in' ? 'in' : undefined; if (t.kind === 'drawing' && t.sheet) d.template = pick(t, ['sheet', 'projection', 'views', 'section', 'detail', 'tolerance', 'title']); return Object.assign({ data: d, mat: t.material || null }, typeof t.dfm === 'string' ? { dfm: t.dfm } : {}); }
  const units = t.units === 'in' ? 'in' : undefined;
  if (t.kind === 'part') {
    const objs = t.start === 'sheet' ? [{ id: 1, name: 'Sheet metal 1', kind: 'sheet', params: clone(SHEET_PARAMS), pos: [0, 0, 0], rot: [0, 0, 0], color: '#8aa4bf', hole: false, hidden: false }] : [];
    return { data: { objs, nextId: objs.length + 1, vars: [], docUnits: units, template: t.id }, mat: t.material || null };
  }
  if (t.kind === 'assembly') return { data: { app: 'planform-asm', comps: [], mates: [], nextId: 1, docUnits: units, template: t.id }, mat: null };
  // a drawing: the layers, and the sheet's border and title block when it has a sheet
  const layers = [{ id: 1, name: '0', color: 'ink', vis: true, lt: 'cont' }, { id: 2, name: 'Outline', color: 'ink', vis: true, lt: 'cont' }, { id: 3, name: 'Center', color: '#d64545', vis: true, lt: 'center' },
    { id: 4, name: 'Dimensions', color: '#16a08e', vis: true, lt: 'cont' }, { id: 5, name: 'Hidden', color: '#c4880f', vis: true, lt: 'hidden' }, { id: 6, name: 'Notes', color: 'ink', vis: true, lt: 'cont' }];
  let ents = [], nextId = 1;
  const PV = ctx.views;
  if (t.sheet && PV && PV.titleBlock) {
    layers.push({ id: 7, name: 'Sheet', color: 'ink', vis: true, lt: 'cont' });
    const tb = PV.titleBlock(t.sheet, Object.assign({ title: ctx.name || 'Untitled', scale: '1:1', projection: t.projection || 'first', date: ctx.date || '' }, titleInfo(t)));
    ents = tb.ents.map(e => Object.assign({}, e, { id: nextId++, layer: 7 }));
  }
  return { data: { app: 'planform-cad', version: 1, units: 'mm', layers, ents, curLayer: 2, nextId, cons: [], nextCid: 1, docUnits: units, template: pick(t, ['id', 'sheet', 'projection', 'views', 'section', 'detail', 'tolerance', 'title']) }, mat: null };
}

return { KEY, BUILTIN, KINDS, MATERIALS, list, get, user, defaultFor, setDefault, fromDoc, save, remove, docData, drawingOptions, titleInfo };
});
