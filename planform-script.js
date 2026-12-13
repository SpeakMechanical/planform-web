// Planform scripting: the `planform` API used by the workspace's console and macros, the macro recorder,
// and the console panel itself.
//
//   createAPI(host)      the documented API (see API_DOC) over a host: the workspace page, or a test double
//   Recorder             turns what the user does (document saves, workspace commands) into a script
//   diffDoc(...)         the script lines that take one saved document state to the next
//   mountConsole(...)    the console and macro panel in planform.html (browser only)
//
// No dependencies, so the workspace loads it as window.PlanformScript and node's test runner with require().
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformScript = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const KINDS = { part: 'part', drawing: 'drawing', assembly: 'assembly' };
// default parameters of the Planform 3D part kinds a script can add (as planform-3d.html's KINDS)
const PART_KINDS = {
  box: { label: 'Box', params: { w: 20, d: 20, h: 20 } },
  cyl: { label: 'Cylinder', params: { dia: 20, h: 20, seg: 48 } },
  sphere: { label: 'Sphere', params: { dia: 20, seg: 40 } },
  cone: { label: 'Cone', params: { base: 20, top: 0, h: 20, seg: 48 } },
  torus: { label: 'Torus', params: { major: 30, tube: 6, seg: 64 } },
  prism: { label: 'Prism', params: { sides: 6, dia: 20, h: 20 } },
  extrude: { label: 'Extrusion', params: { h: 10, loops: [] } },
  revolve: { label: 'Revolve', params: { angle: 360, seg: 64, loops: [] } },
  group: { label: 'Group', params: {} },
  scad: { label: 'Script', params: { src: 'cube(10);', overrides: {} } },
};
const PALETTE = ['#8aa4bf', '#d0894a', '#6fae8f', '#b98cc4', '#c9b458', '#d06a6a'];
const LAYERS = () => [
  { id: 1, name: '0', color: 'ink', vis: true, lt: 'cont' }, { id: 2, name: 'Outline', color: 'ink', vis: true, lt: 'cont' },
  { id: 3, name: 'Center', color: '#d64545', vis: true, lt: 'center' }, { id: 4, name: 'Dimensions', color: '#16a08e', vis: true, lt: 'cont' },
  { id: 5, name: 'Hidden', color: '#c4880f', vis: true, lt: 'hidden' }, { id: 6, name: 'Notes', color: 'ink', vis: true, lt: 'cont' },
];
const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
const D2R = Math.PI / 180;

const API_DOC = `planform: the scripting API (await the calls that return promises)

Documents
  planform.docs()                         list [{id, kind, name}] of every document
  await planform.newDoc(kind, name?)      new 'part', 'drawing' or 'assembly'; opens it, returns a Doc
  planform.doc(idOrName)                  a Doc by id or name (throws if there is none)
  planform.active()                       the Doc in the active tab (null on Home)
  await planform.open(doc)                open a Doc (or id or name) in a tab
  planform.close(doc), planform.remove(doc)
Doc (every kind)                          doc.id, doc.kind, doc.name, doc.data() (a copy of what is saved)
Parts (doc.kind === 'part')
  doc.parts()                             the root parts [{id, name, kind, params, pos, rot, ...}]
  doc.part(idOrName)
  doc.addPart(kind, params?, opts?)       kind: box cyl sphere cone torus prism extrude revolve group scad;
                                          opts: {name, pos:[x,y,z], rot:[deg,deg,deg], color, hole, children}
  doc.editPart(part, changes)             changes merge in: {pos:[..], params:{h:30}, name, hole, hidden}
  doc.removePart(part)
  await doc.make(process?, material?)     Make checks: 'print' | 'laser' | 'cnc'; returns {level, checks, est}
  await doc.export(fmt)                   'stl' 'obj' 'json' 'scad' 'step' 'iges' -> text (step/iges: desktop app)
  await doc.makeDrawing()                 front, top and right views as a new drawing Doc
  doc.setBIM(model)                       replace the building parts with walls, doors, windows, slabs, stairs
  doc.bim()                               the building model the parts came from (null if none)
  await doc.bimDrawing(view?)             'plan' | 'front' | 'back' | 'left' | 'right' -> a new drawing Doc
  doc.quantities()                        {rows, totals, csv} for the building model
Drawings (doc.kind === 'drawing')
  doc.entities()                          [{id, t, layer, ...}] lines, circles, arcs, polys, text, dims
  doc.addLine([x1,y1], [x2,y2], layer?)   doc.addCircle([cx,cy], r)   doc.addArc([cx,cy], r, deg0, deg1)
  doc.addRect([x1,y1], [x2,y2])           doc.addPolyline(points, closed?)   doc.addText([x,y], text, height?)
  doc.addDim([x1,y1], [x2,y2], offset)    doc.addEntity(raw)
  doc.editEntity(entity, changes)         doc.removeEntity(entity)
  await doc.export('json')                the drawing file;  await doc.makePart()  extrude it into a part Doc
Plugins (planform-plugins.js; keys are 'plugin-id/item-id')
  planform.plugins.list()                 installed plugins [{id, name, version, permissions, enabled, running}]
  planform.plugins.contributions(kind)    'command' 'feature' 'standard' 'exporter' 'importer' 'check' -> [{key, label}]
  await planform.plugins.run(key, values?)          run a plugin command
  await planform.plugins.feature(key, params?, doc?) add a plugin's Part Design feature to a part (the active one)
  await planform.plugins.export(key, doc?)          export a document with a plugin's exporter
  planform.plugins.standard(key)          a plugin's standards table {label, standard, columns, rows}
Helpers
  planform.bim                            the building module: bim.sample(), bim.check(model), ...
  planform.download(name, text)           save text as a file
  print(...values)                        write to the console`;

/* =================================================================== the API */
function createAPI(host) {
  const metaOf = ref => {
    if (ref && typeof ref === 'object') ref = ref.id;
    const list = host.list();
    const d = list.find(x => x.id === ref) || list.find(x => x.name === ref);
    if (!d) throw new Error(`No document ${JSON.stringify(ref)}.`);
    return d;
  };
  const handles = new Map();
  const handle = meta => {
    let h = handles.get(meta.id);
    if (!h) handles.set(meta.id, h = meta.kind === 'part' ? new PartDoc(meta.id) : meta.kind === 'drawing' ? new DrawingDoc(meta.id) : new Doc(meta.id));
    return h;
  };

  class Doc {
    constructor(id) { this.id = id; }
    get meta() { return metaOf(this.id); }
    get kind() { return this.meta.kind; }
    get name() { return this.meta.name; }
    data() { return clone(host.read(this.id)); }
    toString() { return `[${this.kind} ${JSON.stringify(this.name)}]`; }
    toJSON() { return { id: this.id, kind: this.kind, name: this.name }; }
    _need(kind) { if (this.kind !== kind) throw new Error(`${this.name} is a ${this.kind}, not a ${kind}.`); }
  }

  class PartDoc extends Doc {
    _load() { const d = host.read(this.id) || {}; return { objs: Array.isArray(d.objs) ? d.objs : [], nextId: d.nextId || 1, vars: Array.isArray(d.vars) ? d.vars : [] }; }
    _save(d) { d.nextId = Math.max(d.nextId, maxId(d.objs) + 1); host.write(this.id, d); }
    parts() { return clone(this._load().objs); }
    part(ref) { const o = findPart(this._load().objs, ref); if (!o) throw new Error(`No part ${JSON.stringify(ref)} in ${this.name}.`); return clone(o); }
    addPart(kind, params, opts) {
      const d = this._load();
      let src = kind && typeof kind === 'object' ? clone(kind) : null;
      if (src) { opts = Object.assign({}, src, params || {}); kind = src.kind; params = src.params; }
      const K = PART_KINDS[kind];
      if (!K && kind !== 'mesh' && kind !== 'body') throw new Error(`Unknown part kind '${kind}'. Use one of: ${Object.keys(PART_KINDS).join(', ')}.`);
      opts = opts || {};
      const count = d.objs.filter(o => o.kind === kind).length;
      const o = Object.assign({ name: `${K ? K.label : kind} ${count + 1}`, kind, params: Object.assign(clone(K ? K.params : {}), params || {}),
        pos: [0, 0, 0], rot: [0, 0, 0], color: PALETTE[d.objs.length % PALETTE.length], hole: false, hidden: false }, clone(opts));
      o.kind = kind; o.id = d.nextId++;
      if (kind === 'group') { o.children = (o.children || []).map(c => Object.assign({}, c, { id: d.nextId++ })); }
      else delete o.children;
      d.objs.push(o); this._save(d);
      return clone(o);
    }
    editPart(ref, changes) {
      const d = this._load(), o = findPart(d.objs, ref);
      if (!o) throw new Error(`No part ${JSON.stringify(ref && ref.id || ref)} in ${this.name}.`);
      for (const [k, v] of Object.entries(changes || {})) {
        if (k === 'id' || k === 'kind') continue;
        if (k === 'params' && v && typeof v === 'object') o.params = Object.assign(o.params || {}, clone(v));
        else o[k] = clone(v);
      }
      this._save(d); return clone(o);
    }
    removePart(ref) {
      const d = this._load(), o = findPart(d.objs, ref);
      if (!o) throw new Error(`No part ${JSON.stringify(ref && ref.id || ref)} in ${this.name}.`);
      d.objs = d.objs.filter(x => x !== o); this._save(d);
    }
    async make(process = 'print', material) {
      const r = await host.ask(this.id, { type: 'planform:script', op: 'make', process, material });
      if (!r.ok) throw new Error(r.error); return r.result;
    }
    async export(fmt = 'stl') {
      const r = await host.ask(this.id, { type: 'planform:script', op: 'export', fmt: String(fmt).toLowerCase() });
      if (!r.ok) throw new Error(r.error); return r.result;
    }
    async makeDrawing() { return handle(await host.makeDrawing(this.id)); }
    bim() { const B = host.bim; return B ? B.fromParts(this._load().objs) : null; }
    setBIM(model) {
      const B = host.bim; if (!B) throw new Error('The building module (planform-bim.js) did not load.');
      const errs = B.check(model); if (errs.length) throw new Error(errs.join(' '));
      const d = this._load();
      d.objs = d.objs.filter(o => !B.isBIM(o));
      d.objs.push(...B.toParts(model, () => d.nextId++));
      this._save(d); return d.objs.filter(B.isBIM).length;
    }
    quantities() {
      const B = host.bim, m = this.bim(); if (!m) throw new Error(`${this.name} has no building model. Use setBIM first.`);
      const q = B.quantities(m); q.csv = B.toCSV(q); return q;
    }
    async bimDrawing(view = 'plan') {
      const B = host.bim, m = this.bim(); if (!m) throw new Error(`${this.name} has no building model. Use setBIM first.`);
      const doc = view === 'plan' ? B.plan(m) : B.elevation(m, view);
      const label = view === 'plan' ? 'plan' : `${view} elevation`;
      const meta = host.create('drawing', `${this.name} ${label}`, doc);
      await host.open(meta.id); return handle(meta);
    }
  }

  class DrawingDoc extends Doc {
    _load() {
      const d = host.read(this.id) || {};
      return Object.assign({ ents: [], layers: LAYERS(), curLayer: 2, nextId: 1, cons: [], nextCid: 1 }, d, { ents: Array.isArray(d.ents) ? d.ents : [], layers: Array.isArray(d.layers) && d.layers.length ? d.layers : LAYERS() });
    }
    _save(d) { d.nextId = Math.max(d.nextId || 1, maxId(d.ents) + 1); host.write(this.id, d); }
    entities() { return clone(this._load().ents); }
    addEntity(raw) {
      const d = this._load(), e = Object.assign({ layer: d.curLayer || 2 }, clone(raw), { id: d.nextId++ });
      if (!e.t) throw new Error('An entity needs a type t: line, circle, arc, poly, text, dim or hatch.');
      d.ents.push(e); this._save(d); return clone(e);
    }
    addLine(a, b, layer) { return this.addEntity(Object.assign({ t: 'line', a: P(a), b: P(b) }, layer ? { layer } : {})); }
    addCircle(c, r, layer) { return this.addEntity(Object.assign({ t: 'circle', c: P(c), r: +r }, layer ? { layer } : {})); }
    addArc(c, r, a0, a1, layer) { const n = a => ((a * D2R) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI); return this.addEntity(Object.assign({ t: 'arc', c: P(c), r: +r, a0: n(a0), a1: n(a1) }, layer ? { layer } : {})); }
    addRect(a, b, layer) { const [x1, y1] = xy(a), [x2, y2] = xy(b); return this.addPolyline([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], true, layer); }
    addPolyline(pts, closed = false, layer) { return this.addEntity(Object.assign({ t: 'poly', pts: pts.map(P), closed: !!closed }, layer ? { layer } : {})); }
    addText(p, s, h = 3.5, layer) { return this.addEntity({ t: 'text', p: P(p), s: String(s), h: +h, rot: 0, layer: layer || 6 }); }
    addDim(a, b, d = 10) { return this.addEntity({ t: 'dim', a: P(a), b: P(b), d: +d, layer: 4 }); }
    editEntity(ref, changes) {
      const d = this._load(), id = ref && typeof ref === 'object' ? ref.id : ref, e = d.ents.find(x => x.id === id);
      if (!e) throw new Error(`No entity ${JSON.stringify(id)} in ${this.name}.`);
      for (const [k, v] of Object.entries(changes || {})) if (k !== 'id') e[k] = ['a', 'b', 'c', 'p'].includes(k) ? P(v) : k === 'pts' ? v.map(P) : clone(v);
      this._save(d); return clone(e);
    }
    removeEntity(ref) {
      const d = this._load(), id = ref && typeof ref === 'object' ? ref.id : ref;
      if (!d.ents.some(x => x.id === id)) throw new Error(`No entity ${JSON.stringify(id)} in ${this.name}.`);
      d.ents = d.ents.filter(x => x.id !== id); this._save(d);
    }
    async export(fmt = 'json') {
      if (String(fmt).toLowerCase() !== 'json') throw new Error("Drawings export 'json' from a script; use the drawing's Export for DXF and SVG.");
      return JSON.stringify(Object.assign({ app: 'planform-cad', version: 1, units: 'mm', name: this.name }, this._load()));
    }
    async makePart() { return handle(await host.makePart(this.id)); }
  }

  const api = {
    docs: () => host.list().map(d => ({ id: d.id, kind: d.kind, name: d.name })),
    doc: ref => handle(metaOf(ref)),
    active: () => { const id = host.activeId(); return id && host.list().some(d => d.id === id) ? handle(metaOf(id)) : null; },
    async newDoc(kind = 'part', name) {
      if (!KINDS[kind]) throw new Error(`Unknown document kind '${kind}': use part, drawing or assembly.`);
      const meta = host.create(kind, name); await host.open(meta.id); return handle(meta);
    },
    async open(ref) { const m = metaOf(ref); await host.open(m.id); return handle(m); },
    close(ref) { host.close(metaOf(ref).id); },
    remove(ref) { const m = metaOf(ref); handles.delete(m.id); host.remove(m.id); },
    download(name, text, type) { host.download(name, String(text), type); },
    get bim() { return host.bim; },
    get plugins() { return host.plugins || null; }, // the workspace's plugin manager (planform-plugins.js), when it loaded
    help: () => API_DOC,
  };
  return api;
}
const xy = p => Array.isArray(p) ? [+p[0], +p[1]] : [+p.x, +p.y];
const P = p => { const [x, y] = xy(p); return { x, y }; };
const maxId = list => list.reduce((m, o) => Math.max(m, +o.id || 0, o.children ? maxId(o.children) : 0), 0);
function findPart(objs, ref) {
  if (ref && typeof ref === 'object') ref = ref.id;
  return objs.find(o => o.id === ref) || objs.find(o => o.name === ref) || null;
}

/* =================================================================== the macro recorder */
const J = v => JSON.stringify(v);
const same = (a, b) => J(a) === J(b);
// script lines that take document state `before` to `after` (one kind of document); refs map ids to names
function diffDoc(kind, before, after, docVar, refs) {
  refs = refs || { parts: new Map(), ents: new Map(), n: { p: 0, e: 0 } };
  const lines = [];
  if (kind === 'part') {
    const A = new Map(((before && before.objs) || []).map(o => [o.id, o])), B = ((after && after.objs) || []);
    const ref = id => refs.parts.get(id) || J(id);
    for (const o of B) {
      const old = A.get(o.id);
      if (!old) {
        const v = `p${++refs.n.p}`; refs.parts.set(o.id, v);
        const spec = clone(o); delete spec.id; if (spec.children) spec.children.forEach(c => delete c.id);
        lines.push({ text: `const ${v} = ${docVar}.addPart(${J(spec)});` });
        continue;
      }
      const ch = {};
      for (const k of new Set([...Object.keys(old), ...Object.keys(o)])) {
        if (k === 'id' || same(old[k], o[k])) continue;
        if (k === 'params' && old.params && o.params) {
          const pc = {}; for (const q of new Set([...Object.keys(old.params), ...Object.keys(o.params)])) if (!same(old.params[q], o.params[q])) pc[q] = o.params[q] === undefined ? null : o.params[q];
          ch.params = pc;
        } else ch[k] = o[k] === undefined ? null : o[k];
      }
      if (Object.keys(ch).length) lines.push({ text: `${docVar}.editPart(${ref(o.id)}, ${J(ch)});`, edit: `${docVar}|p|${o.id}|${Object.keys(ch).sort()}|${ch.params ? Object.keys(ch.params).sort() : ''}` });
    }
    const now = new Set(B.map(o => o.id));
    for (const id of A.keys()) if (!now.has(id)) lines.push({ text: `${docVar}.removePart(${ref(id)});` });
  } else if (kind === 'drawing') {
    const A = new Map(((before && before.ents) || []).map(e => [e.id, e])), B = ((after && after.ents) || []);
    const ref = id => refs.ents.get(id) || J(id);
    for (const e of B) {
      const old = A.get(e.id);
      if (!old) {
        const v = `e${++refs.n.e}`; refs.ents.set(e.id, v);
        const spec = clone(e); delete spec.id;
        lines.push({ text: `const ${v} = ${docVar}.addEntity(${J(spec)});` });
        continue;
      }
      const ch = {};
      for (const k of new Set([...Object.keys(old), ...Object.keys(e)])) if (k !== 'id' && !same(old[k], e[k])) ch[k] = e[k] === undefined ? null : e[k];
      if (Object.keys(ch).length) lines.push({ text: `${docVar}.editEntity(${ref(e.id)}, ${J(ch)});`, edit: `${docVar}|e|${e.id}|${Object.keys(ch).sort()}` });
    }
    const now = new Set(B.map(e => e.id));
    for (const id of A.keys()) if (!now.has(id)) lines.push({ text: `${docVar}.removeEntity(${ref(id)});` });
  }
  return lines;
}

// Records what the user does while it runs. host: { list(), read(id), activeId() }.
// The workspace calls command() for its own commands (new, open, Make Drawing...) and changed(id) when a
// document is saved (the storage event); stop() returns the script.
class Recorder {
  constructor(host) { this.host = host; this.on = false; }
  start() {
    this.on = true; this.lines = []; this.vars = new Map(); this.n = 0; this.refs = { parts: new Map(), ents: new Map(), n: { p: 0, e: 0 } };
    this.snap = new Map(this.host.list().map(d => [d.id, clone(this.host.read(d.id))]));
    this.startActive = this.host.activeId();
  }
  // the variable a document goes by in the script, declared the first time it is used
  docVar(id) {
    if (this.vars.has(id)) return this.vars.get(id);
    const d = this.host.list().find(x => x.id === id), v = `doc${++this.n}`;
    this.vars.set(id, v);
    // the document active when recording began is "the active one" when the macro starts, so it goes first
    if (id === this.startActive) this.lines.unshift({ text: `const ${v} = planform.active();` });
    else this.lines.push({ text: `const ${v} = planform.doc(${J(d ? d.name : id)});` });
    return v;
  }
  // a document made by a workspace command: `make` is the expression that makes it, e.g. "await planform.newDoc('part')"
  created(id, make) {
    if (!this.on) return;
    const expr = typeof make === 'function' ? make(x => this.docVar(x)) : make; // e.g. v => `await ${v(src)}.makeDrawing()`
    const v = `doc${++this.n}`; this.vars.set(id, v);
    this.lines.push({ text: `const ${v} = ${expr};` });
    this.snap.set(id, clone(this.host.read(id)));
  }
  command(fn) { if (this.on) this.lines.push({ text: fn(id => this.docVar(id)) }); }
  changed(id) {
    if (!this.on) return;
    const d = this.host.list().find(x => x.id === id); if (!d) return;
    const now = clone(this.host.read(id)), before = this.snap.get(id);
    if (same(before, now)) return;
    const pending = diffDoc(d.kind, before, now, '\u0000', this.refs);
    this.snap.set(id, now);
    if (!pending.length) return;
    const v = this.docVar(id);
    for (const l of pending) {
      l.text = l.text.split('\u0000').join(v); if (l.edit) l.edit = l.edit.split('\u0000').join(v);
      const last = this.lines[this.lines.length - 1];
      if (l.edit && last && last.edit === l.edit) this.lines[this.lines.length - 1] = l; // dragging: keep the last position only
      else this.lines.push(l);
    }
  }
  get count() { return this.on ? this.lines.length : 0; }
  stop() {
    this.on = false;
    if (!this.lines.length) return '';
    return `// Recorded ${new Date().toISOString().slice(0, 16).replace('T', ' ')}\n` + this.lines.map(l => l.text).join('\n') + '\n';
  }
}

/* =================================================================== running code */
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
// run JavaScript with `planform` and `print` in scope; a lone expression gives its value back
async function runJS(code, api, print) {
  let fn;
  try { fn = new AsyncFunction('planform', 'print', `return (${code}\n);`); } catch (_) { fn = new AsyncFunction('planform', 'print', code); }
  return fn(api, print);
}
function show(v) {
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  if (v && typeof v.toString === 'function' && v.toString !== Object.prototype.toString && !Array.isArray(v) && typeof v !== 'object') return String(v);
  try { const s = JSON.stringify(v, null, 1); return s && s.length > 4000 ? s.slice(0, 4000) + ' …' : String(s); } catch (_) { return String(v); }
}

/* =================================================================== macros (saved scripts) */
const MACRO_KEY = 'planform-macros';
function loadMacros(store) { try { const v = JSON.parse(store.getItem(MACRO_KEY)); return Array.isArray(v) ? v : []; } catch (_) { return []; } }
function saveMacros(store, list) { store.setItem(MACRO_KEY, JSON.stringify(list)); }

/* =================================================================== the console panel (browser) */
// opts: { api, recorder, panel (element), bar (element for macro buttons), python: async code => {ok,out,value,error} | null,
//         toast(msg, err), storage }
function mountConsole(opts) {
  const doc = root.document, { api, recorder, panel, bar } = opts, store = opts.storage || root.localStorage;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  panel.innerHTML = `
    <div class="con-head">
      <div class="con-tabs" role="tablist" aria-label="Console language">
        <button role="tab" data-lang="js" aria-selected="true">JavaScript</button>
        <button role="tab" data-lang="py" aria-selected="false" ${opts.python ? '' : 'disabled title="Python runs in the Planform desktop app"'}>Python</button>
      </div>
      <span class="con-grow"></span>
      <button class="con-btn" data-act="rec" aria-pressed="false" title="Record what you do as a macro script">● Record macro</button>
      <button class="con-btn" data-act="help" title="Show the planform API">API</button>
      <button class="con-btn" data-act="clear">Clear</button>
      <button class="con-btn" data-act="close" aria-label="Close the console">✕</button>
    </div>
    <div class="con-body">
      <div class="con-main">
        <div class="con-out" role="log" aria-live="polite"></div>
        <div class="con-in">
          <textarea spellcheck="false" aria-label="Code to run" placeholder="planform.docs()   ·   Ctrl+Enter runs   ·   ↑ ↓ history"></textarea>
          <div class="con-run"><button class="con-btn pri" data-act="run">Run</button><button class="con-btn" data-act="save" title="Save the code above as a macro">Save as macro</button></div>
        </div>
      </div>
      <aside class="con-macros" aria-label="Macros"><b>Macros</b><div class="con-mlist"></div></aside>
    </div>`;
  const $ = s => panel.querySelector(s), out = $('.con-out'), ta = $('textarea');
  let lang = 'js', hist = [], hi = 0;
  const write = (text, cls) => { const p = doc.createElement('pre'); p.className = cls || ''; p.textContent = text; out.appendChild(p); out.scrollTop = out.scrollHeight; };
  const print = (...v) => write(v.map(show).join(' '), 'log');
  write(opts.python ? 'JavaScript console: the planform API is in scope. Type planform.help() or press API. Python is under the Python tab.' : 'JavaScript console: the planform API is in scope. Type planform.help() or press API.', 'note');
  async function run(code, label) {
    if (!code.trim()) return;
    write((label ? `▶ ${label}` : code), 'in');
    if (lang === 'py' && !label) {
      try { const r = await opts.python(code); if (r.out) write(r.out.replace(/\n$/, ''), 'log'); if (r.ok) { if (r.value != null) write(r.value, 'val'); } else write(r.error, 'err'); }
      catch (e) { write(String(e.message || e), 'err'); }
      return;
    }
    try { const v = await runJS(code, api, print); const s = show(v); if (s) write(s, 'val'); }
    catch (e) { write(String(e && e.message || e), 'err'); }
  }
  const setLang = l => { lang = l; panel.querySelectorAll('[data-lang]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.lang === l))); ta.placeholder = l === 'py' ? 'Python on this computer: kernel, cadio, np, math are imported  ·  Ctrl+Enter runs' : 'planform.docs()   ·   Ctrl+Enter runs   ·   ↑ ↓ history'; };
  panel.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => setLang(b.dataset.lang));
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); const c = ta.value; hist.push(c); hi = hist.length; ta.value = ''; run(c); }
    else if (e.key === 'ArrowUp' && !ta.value.slice(0, ta.selectionStart).includes('\n') && hist.length) { e.preventDefault(); hi = Math.max(0, hi - 1); ta.value = hist[hi]; }
    else if (e.key === 'ArrowDown' && !ta.value.slice(ta.selectionEnd).includes('\n') && hist.length) { e.preventDefault(); hi = Math.min(hist.length, hi + 1); ta.value = hist[hi] || ''; }
    else if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); }
  });
  // macros
  function renderMacros() {
    const list = loadMacros(store);
    $('.con-mlist').innerHTML = list.length ? list.map(m => `<div class="con-m"><span title="${esc(m.code.slice(0, 400))}">${esc(m.name)}</span><button class="lnk" data-run="${m.id}">Run</button><button class="lnk" data-edit="${m.id}">Edit</button><button class="lnk" data-del="${m.id}">Delete</button></div>`).join('')
      : '<p class="con-empty">None yet. Press Record macro, work in a document, then Stop; or write code and Save as macro.</p>';
    if (bar) bar.innerHTML = list.map(m => `<button class="cmd macro" data-macro="${m.id}" title="Run macro: ${esc(m.name)}"><svg viewBox="0 0 22 22"><path d="M7 5l10 6-10 6z"/></svg>${esc(m.name)}</button>`).join('');
  }
  function runMacro(id) { const m = loadMacros(store).find(x => x.id === id); if (!m) return; open(); setLang('js'); run(m.code, `macro ${m.name}`); }
  function saveMacro(code, name) {
    const list = loadMacros(store);
    name = (name || '').trim() || `Macro ${list.length + 1}`;
    const old = list.find(m => m.name === name);
    if (old) old.code = code; else list.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, code });
    try { saveMacros(store, list); } catch (_) { opts.toast && opts.toast('Could not save the macro: this computer’s storage is full.', true); }
    renderMacros(); return name;
  }
  $('.con-mlist').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.run) runMacro(b.dataset.run);
    if (b.dataset.edit) { const m = loadMacros(store).find(x => x.id === b.dataset.edit); if (m) { setLang('js'); ta.value = m.code; ta.dataset.name = m.name; ta.focus(); } }
    if (b.dataset.del) { if (b.dataset.sure) { saveMacros(store, loadMacros(store).filter(x => x.id !== b.dataset.del)); renderMacros(); } else { b.dataset.sure = '1'; b.textContent = 'Sure?'; setTimeout(() => { b.textContent = 'Delete'; delete b.dataset.sure; }, 3000); } }
  });
  if (bar) bar.addEventListener('click', e => { const b = e.target.closest('[data-macro]'); if (b) runMacro(b.dataset.macro); });
  // record / stop
  const recBtn = $('[data-act="rec"]');
  function setRec(on) { recBtn.setAttribute('aria-pressed', String(on)); recBtn.textContent = on ? '■ Stop recording' : '● Record macro'; panel.classList.toggle('recording', on); if (opts.onRecord) opts.onRecord(on); }
  recBtn.onclick = () => {
    if (!recorder.on) { recorder.start(); setRec(true); write('Recording: make parts, edit drawings, open documents… then press Stop.', 'note'); return; }
    const code = recorder.stop(); setRec(false);
    if (!code) return write('Nothing was recorded.', 'note');
    setLang('js'); ta.value = code; ta.dataset.name = '';
    write('Recorded. The script is in the box below: name it with Save as macro, or edit it first.', 'note'); ta.focus();
  };
  panel.addEventListener('click', e => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act;
    if (act === 'run') { const c = ta.value; hist.push(c); hi = hist.length; ta.value = ''; delete ta.dataset.name; run(c); }
    if (act === 'clear') out.innerHTML = '';
    if (act === 'help') write(API_DOC, 'note');
    if (act === 'close') close();
    if (act === 'save') {
      if (!ta.value.trim()) return write('Write or record some code first.', 'note');
      if (lang === 'py') return write('Macros are JavaScript. Python code can be kept in a .py file.', 'note');
      const name = root.prompt ? root.prompt('Macro name', ta.dataset.name || '') : ta.dataset.name;
      if (name === null) return;
      write(`Saved macro ${saveMacro(ta.value, name)}. It has a button in the command bar.`, 'note');
    }
  });
  function open() { panel.hidden = false; if (opts.onToggle) opts.onToggle(true); setTimeout(() => ta.focus(), 0); }
  function close() { panel.hidden = true; if (opts.onToggle) opts.onToggle(false); }
  renderMacros();
  return { open, close, toggle: () => panel.hidden ? open() : close(), run, write, runMacro, saveMacro, setLang, get recording() { return recorder.on; } };
}

return { createAPI, Recorder, diffDoc, runJS, show, API_DOC, PART_KINDS, MACRO_KEY, loadMacros, saveMacros, mountConsole };
});
