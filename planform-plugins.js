// Planform plugins: add-ons that bring their own commands and toolbar buttons, Part Design features (mesh builders),
// standards tables, exporters, importers and Design Check rules.
//
//   validateManifest(m)    checks a plugin's planform-plugin.json: id, name, version, entry script, permissions
//   PERMISSIONS            what each permission lets a plugin do, worded for the consent dialog
//   createBroker(...)      the host's end of a plugin: answers its calls over postMessage, refusing any call
//                          outside the permissions it declared (and the user granted), and invokes its handlers
//   pluginRuntime(...)     the plugin's end: the `planform` object its script sees, inside the sandbox
//   sandboxDoc(code)       the sandboxed iframe's page: no network, no storage, no access to the workspace
//   Registry               what the running plugins have contributed
//   mountWorkspace(...)    the Plugins page, consent dialog, toolbar buttons and hooks in planform.html (browser only)
//
// A plugin never runs in the workspace's own page. It runs in an <iframe sandbox="allow-scripts"> (an opaque origin,
// so no cookies, storage or same-origin access) whose Content-Security-Policy blocks every fetch, and it reaches
// Planform only through a MessageChannel. Everything it can ask for is in METHODS, built on the planform-script.js API.
//
// Message protocol (every message has pf: 1):
//   plugin -> host   { type: 'call', id, method, args }        a METHODS call
//   host -> plugin   { type: 'reply', id, ok, value | error, code }   code: 'denied' | 'unknown' | 'error'
//   host -> plugin   { type: 'invoke', id, handler, args }     run a handler the plugin registered ('command:<id>', ...)
//   plugin -> host   { type: 'reply', id, ok, value | error }
//   plugin -> host   { type: 'ready', ok, error }              its script has run and its registrations are settled
// No dependencies, so the workspace loads it as window.PlanformPlugins and node's test runner with require().
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPlugins = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const PF = 1;
const MANIFEST = 'planform-plugin.json';
const STORE_KEY = 'planform-plugins';                    // installed plugins: [{ manifest, code, source, granted, enabled }]
const STANDARDS_KEY = 'planform-plugin-standards';       // tables plugins added, for every page (planform-standards.js)
const PERMISSIONS = {
  'documents:read': 'Read your documents: list them and read their parts, drawing entities and saved data.',
  'documents:write': 'Change your documents: create documents and add, edit or remove parts and drawing entities.',
  'ui:commands': 'Add commands and toolbar buttons to the workspace.',
  'features': 'Add Part Design features: solids it builds from parameters you enter.',
  'standards': 'Add standards tables, such as section or fastener sizes.',
  'export': 'Add exporters: the document you export is handed to the plugin.',
  'import': 'Add importers: the file you pick for it is handed to the plugin.',
  'check': 'Add Design Check rules: every document is handed to the plugin when Design Check runs.',
  'download': 'Save files to your computer through the browser’s downloads.',
};
const ID_RE = /^[a-z0-9][a-z0-9.-]{1,63}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;
const KINDS = ['command', 'feature', 'standard', 'exporter', 'importer', 'check'];
const DOC_KINDS = ['part', 'drawing', 'assembly'];
const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);

/* =================================================================== manifests */
// a path inside the plugin: no absolute paths, drive letters, backslashes or '..'
function safePath(p) {
  if (typeof p !== 'string' || !p || p.length > 200 || /^[/\\]|[\\:]/.test(p)) return false;
  return p.split('/').every(s => s && s !== '.' && s !== '..' && /^[\w.\- ]+$/.test(s));
}
function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map(Number), pb = String(b).split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return Math.sign(d); }
  return 0;
}
// { ok, errors, manifest } with the manifest normalised (permissions unique and sorted)
function validateManifest(m, opts = {}) {
  if (!isObj(m)) return { ok: false, errors: ['The manifest is not a JSON object.'], manifest: null };
  const errors = [], text = (k, max, need) => {
    if (m[k] === undefined && !need) return;
    if (typeof m[k] !== 'string' || !m[k].trim() || m[k].length > max) errors.push(`${k}: ${need ? 'needed, ' : ''}text of up to ${max} characters.`);
  };
  if (!(typeof m.id === 'string' && ID_RE.test(m.id))) errors.push('id: lower-case letters, digits, dots and dashes, 2 to 64 characters, such as "acme.svg-export".');
  text('name', 80, true); text('description', 400); text('author', 80);
  if (!(typeof m.version === 'string' && SEMVER.test(m.version))) errors.push('version: a version number such as 1.0.0.');
  if (!(safePath(m.entry) && /\.js$/i.test(m.entry))) errors.push('entry: the plugin’s script, a .js file inside the plugin, such as "main.js".');
  if (!Array.isArray(m.permissions)) errors.push('permissions: a list, such as ["export"], or [] for none.');
  else for (const p of m.permissions) if (!Object.prototype.hasOwnProperty.call(PERMISSIONS, p)) errors.push(`permissions: there is no permission ${JSON.stringify(p)}. Use ${Object.keys(PERMISSIONS).join(', ')}.`);
  if (m.homepage !== undefined && !(typeof m.homepage === 'string' && /^https?:\/\/\S{1,300}$/.test(m.homepage))) errors.push('homepage: an http or https address.');
  if (m.planform !== undefined) {
    if (!(typeof m.planform === 'string' && SEMVER.test(m.planform))) errors.push('planform: the oldest Planform version it works with, such as 0.6.0.');
    else if (opts.appVersion && compareVersions(opts.appVersion, m.planform) < 0) errors.push(`It needs Planform ${m.planform} or later; this is ${opts.appVersion}.`);
  }
  if (errors.length) return { ok: false, errors, manifest: null };
  const out = { id: m.id, name: m.name.trim(), version: m.version, entry: m.entry, permissions: [...new Set(m.permissions)].sort() };
  for (const k of ['description', 'author', 'homepage', 'planform']) if (m[k] !== undefined) out[k] = m[k].trim();
  return { ok: true, errors: [], manifest: out };
}
// the permissions a plugin may use: those it declared that the user granted
const effective = p => { const g = new Set(p.granted || []); return new Set((p.permissions || []).filter(x => g.has(x))); };
const needsConsent = p => (p.permissions || []).some(x => !(p.granted || []).includes(x));

/* =================================================================== contributions */
// a parameter form: { name: default }; a number gives a number box, text a text box, true/false a tick box and a
// list a drop-down whose first entry is the default
function checkForm(params, where) {
  if (params === undefined) return {};
  if (!isObj(params)) throw new Error(`${where}: params must be an object such as { teeth: 20 }.`);
  const keys = Object.keys(params);
  if (keys.length > 24) throw new Error(`${where}: at most 24 params.`);
  for (const k of keys) {
    const v = params[k];
    if (!/^[A-Za-z_][\w]{0,31}$/.test(k)) throw new Error(`${where}: ${JSON.stringify(k)} is not a parameter name.`);
    const ok = (typeof v === 'number' && isFinite(v)) || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 200)
      || (Array.isArray(v) && v.length && v.length <= 500 && v.every(x => typeof x === 'string' || typeof x === 'number'));
    if (!ok) throw new Error(`${where}: ${k} must default to a number, text, true or false, or a list of choices.`);
  }
  return clone(params);
}
const formDefaults = params => Object.fromEntries(Object.entries(params || {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
// values a user entered, checked against the form: numbers stay numbers, choices stay in the list
function formValues(params, values) {
  const out = formDefaults(params);
  for (const [k, def] of Object.entries(params || {})) {
    if (!values || values[k] === undefined) continue;
    const v = values[k];
    if (typeof def === 'number') { const n = +v; if (!isFinite(n)) throw new Error(`${k} must be a number.`); out[k] = n; }
    else if (typeof def === 'boolean') out[k] = v === true || v === 'true' || v === 'on';
    else if (Array.isArray(def)) { const hit = def.find(x => String(x) === String(v)); if (hit === undefined) throw new Error(`${k} must be one of ${def.join(', ')}.`); out[k] = hit; }
    else out[k] = String(v).slice(0, 200);
  }
  return out;
}
const label = (s, where, max = 60) => { if (typeof s !== 'string' || !s.trim() || s.length > max) throw new Error(`${where}: label must be text of up to ${max} characters.`); return s.trim(); };
// a contribution as the registry keeps it
function normalizeSpec(kind, spec) {
  if (!KINDS.includes(kind)) throw new Error(`There is no kind of contribution called ${kind}.`);
  if (!isObj(spec)) throw new Error(`A ${kind} needs a description object such as { id: 'x', label: 'X' }.`);
  if (typeof spec.id !== 'string' || !ITEM_ID.test(spec.id)) throw new Error(`A ${kind} needs an id of letters, digits, dots, dashes or underscores.`);
  const where = `${kind} ${spec.id}`, out = { id: spec.id, label: label(spec.label, where) };
  if (spec.title !== undefined) out.title = String(spec.title).slice(0, 300);
  if (kind === 'command') { out.toolbar = spec.toolbar !== false; out.params = checkForm(spec.params, where); }
  if (kind === 'feature') out.params = checkForm(spec.params, where);
  if (kind === 'check') out.params = checkForm(spec.params, where);
  if (kind === 'exporter') {
    if (typeof spec.ext !== 'string' || !/^\.[a-z0-9]{1,10}$/i.test(spec.ext)) throw new Error(`${where}: ext must be a file extension such as ".svg".`);
    out.ext = spec.ext.toLowerCase(); out.mime = typeof spec.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(spec.mime) ? spec.mime : 'application/octet-stream';
    const kinds = spec.kinds === undefined ? DOC_KINDS : spec.kinds;
    if (!Array.isArray(kinds) || !kinds.length || kinds.some(k => !DOC_KINDS.includes(k))) throw new Error(`${where}: kinds must list part, drawing or assembly.`);
    out.kinds = [...new Set(kinds)];
  }
  if (kind === 'importer') {
    const ext = Array.isArray(spec.ext) ? spec.ext : [spec.ext];
    if (!ext.length || ext.some(e => typeof e !== 'string' || !/^\.[a-z0-9]{1,10}$/i.test(e))) throw new Error(`${where}: ext must be an extension or a list of them, such as [".xyz"].`);
    out.ext = ext.map(e => e.toLowerCase());
  }
  if (kind === 'standard') {
    out.standard = typeof spec.standard === 'string' ? spec.standard.slice(0, 80) : '';
    if (!Array.isArray(spec.columns) || !spec.columns.length || spec.columns.length > 30) throw new Error(`${where}: columns must list 1 to 30 columns such as { key: 'h', label: 'Depth', unit: 'mm' }.`);
    out.columns = spec.columns.map((c, i) => {
      if (!isObj(c) || typeof c.key !== 'string' || !/^[A-Za-z_][\w]{0,31}$/.test(c.key)) throw new Error(`${where}: column ${i + 1} needs a key.`);
      return { key: c.key, label: typeof c.label === 'string' ? c.label.slice(0, 40) : c.key, unit: typeof c.unit === 'string' ? c.unit.slice(0, 12) : '' };
    });
    if (!Array.isArray(spec.rows) || !spec.rows.length || spec.rows.length > 5000) throw new Error(`${where}: rows must list 1 to 5000 rows.`);
    out.rows = spec.rows.map((r, i) => {
      if (!isObj(r)) throw new Error(`${where}: row ${i + 1} is not an object.`);
      const row = {};
      for (const c of out.columns) { const v = r[c.key]; if (v !== undefined && typeof v !== 'number' && typeof v !== 'string') throw new Error(`${where}: row ${i + 1}, ${c.key} must be a number or text.`); if (v !== undefined) row[c.key] = typeof v === 'string' ? v.slice(0, 80) : v; }
      if (row[out.columns[0].key] === undefined) throw new Error(`${where}: row ${i + 1} has no ${out.columns[0].key}.`);
      return row;
    });
    if (spec.note !== undefined) out.note = String(spec.note).slice(0, 400);
  }
  return out;
}
class Registry {
  constructor() { this.items = new Map(KINDS.map(k => [k, new Map()])); this.listeners = new Set(); }
  // the key of a contribution: '<plugin id>/<its id>', so two plugins never collide
  add(kind, plugin, spec) {
    const item = Object.assign(normalizeSpec(kind, spec), { kind, plugin: plugin.id, pluginName: plugin.name });
    item.key = `${plugin.id}/${item.id}`;
    const map = this.items.get(kind);
    if (map.has(item.key)) throw new Error(`${plugin.name} already added a ${kind} called ${item.id}.`);
    map.set(item.key, item); this.changed();
    return item.key;
  }
  remove(pluginId) { for (const map of this.items.values()) for (const k of [...map.keys()]) if (map.get(k).plugin === pluginId) map.delete(k); this.changed(); }
  list(kind) { return [...this.items.get(kind).values()]; }
  get(kind, key) { return this.items.get(kind).get(key) || null; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() { for (const fn of this.listeners) try { fn(); } catch (_) {} }
}

/* =================================================================== the API a plugin may call */
// each method names the permission it needs (null: none) and runs against the planform-script.js API
const docCall = (name, perm) => ({ perm, run: (c, [ref, ...args]) => {
  const d = c.api.doc(ref);
  if (typeof d[name] !== 'function') throw new Error(`${d.name} is a ${d.kind}: it has no ${name}().`);
  return d[name](...args);
} });
const plain = v => v && typeof v === 'object' && typeof v.toJSON === 'function' ? v.toJSON() : v;
const METHODS = {
  'docs.list': { perm: 'documents:read', run: c => c.api.docs() },
  'docs.active': { perm: 'documents:read', run: c => plain(c.api.active()) },
  'docs.create': { perm: 'documents:write', run: async (c, [kind, name]) => plain(await c.api.newDoc(kind, name)) },
  'doc.data': docCall('data', 'documents:read'),
  'doc.parts': docCall('parts', 'documents:read'),
  'doc.entities': docCall('entities', 'documents:read'),
  'doc.export': docCall('export', 'documents:read'),
  'ui.toast': { perm: null, run: (c, [msg, err]) => { if (c.ui.toast) c.ui.toast(`${c.plugin.name}: ${String(msg).slice(0, 300)}`, !!err); } },
  'ui.download': { perm: 'download', run: (c, [name, text, type]) => { if (!c.ui.download) throw new Error('Downloads are not available here.'); c.ui.download(String(name).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120), String(text), type); } },
  'standards.list': { perm: null, run: c => c.registry.list('standard').map(t => ({ key: t.key, label: t.label, standard: t.standard, columns: t.columns, rows: t.rows })) },
};
for (const n of ['addPart', 'editPart', 'removePart', 'addEntity', 'editEntity', 'removeEntity', 'addLine', 'addCircle', 'addArc', 'addRect', 'addPolyline', 'addText', 'addDim'])
  METHODS['doc.' + n] = docCall(n, 'documents:write');
const REGISTER_PERM = { command: 'ui:commands', feature: 'features', standard: 'standards', exporter: 'export', importer: 'import', check: 'check' };
for (const k of KINDS) METHODS['register.' + k] = { perm: REGISTER_PERM[k], run: (c, [spec]) => c.registry.add(k, c.plugin, spec) };

// null when msg is a well-formed protocol message, else what is wrong with it
function checkMessage(msg) {
  if (!isObj(msg) || msg.pf !== PF) return 'not a Planform plugin message';
  if (msg.type === 'ready') return null;
  if (!['call', 'reply', 'invoke'].includes(msg.type)) return `unknown message type ${JSON.stringify(msg.type)}`;
  if (!Number.isInteger(msg.id) || msg.id < 1) return 'a message needs a whole-number id';
  if (msg.type === 'call' && (typeof msg.method !== 'string' || (msg.args !== undefined && !Array.isArray(msg.args)))) return 'a call needs a method and a list of args';
  if (msg.type === 'invoke' && (typeof msg.handler !== 'string' || (msg.args !== undefined && !Array.isArray(msg.args)))) return 'an invoke needs a handler and a list of args';
  if (msg.type === 'reply' && typeof msg.ok !== 'boolean') return 'a reply needs ok';
  return null;
}

/* =================================================================== the host's end of a plugin */
// plugin: the manifest plus granted (the permissions the user agreed to); send(msg) posts to the plugin
function createBroker({ plugin, api, registry, send, ui = {}, timeout = 20000 }) {
  const allowed = effective(plugin), pending = new Map(), denied = [];
  let seq = 0, readyOk, readyErr;
  const ready = new Promise((res, rej) => { readyOk = res; readyErr = rej; });
  ready.catch(() => {});
  const ctx = { api, registry, plugin, ui };
  async function handle(msg) {
    if (checkMessage(msg)) return;
    if (msg.type === 'ready') return msg.ok === false ? readyErr(new Error(msg.error || 'the plugin failed to start')) : readyOk();
    if (msg.type === 'reply') {
      const w = pending.get(msg.id); if (!w) return;
      pending.delete(msg.id); clearTimeout(w.timer);
      return msg.ok ? w.res(msg.value) : w.rej(new Error(String(msg.error || 'the plugin failed')));
    }
    if (msg.type !== 'call') return;
    const reply = r => { try { send(Object.assign({ pf: PF, type: 'reply', id: msg.id }, r)); } catch (_) {} };
    const m = Object.prototype.hasOwnProperty.call(METHODS, msg.method) ? METHODS[msg.method] : null;
    if (!m) return reply({ ok: false, code: 'unknown', error: `There is no plugin method ${msg.method}.` });
    if (m.perm && !allowed.has(m.perm)) {
      denied.push({ method: msg.method, perm: m.perm });
      return reply({ ok: false, code: 'denied', error: `${plugin.name} did not ask for the "${m.perm}" permission, so it may not call ${msg.method}.` });
    }
    try { reply({ ok: true, value: clone(await m.run(ctx, msg.args || [])) }); }
    catch (e) { reply({ ok: false, code: 'error', error: String(e && e.message || e) }); }
  }
  // run a handler the plugin registered, e.g. invoke('feature:gear', [params])
  function invoke(handler, args = []) {
    return new Promise((res, rej) => {
      const id = ++seq;
      const timer = setTimeout(() => { if (pending.delete(id)) rej(new Error(`${plugin.name} did not answer within ${Math.round(timeout / 1000)} s.`)); }, timeout);
      pending.set(id, { res, rej, timer });
      try { send({ pf: PF, type: 'invoke', id, handler, args: clone(args) }); } catch (e) { pending.delete(id); clearTimeout(timer); rej(e); }
    });
  }
  function dispose() { for (const w of pending.values()) { clearTimeout(w.timer); w.rej(new Error(`${plugin.name} was stopped.`)); } pending.clear(); readyErr(new Error('stopped')); }
  return { handle, invoke, ready, denied, allowed, dispose };
}

/* =================================================================== the plugin's end (runs in the sandbox) */
// port: { post(msg), listen(fn) }. Puts `planform` on scope and returns { planform, settle(), ready(err) }.
// Self-contained: sandboxDoc() inlines its source into the plugin's iframe.
function pluginRuntime(port, scope) {
  const PF = 1, waiting = new Map(), handlers = new Map(), outstanding = new Set();
  let seq = 0;
  function call(method, ...args) {
    const p = new Promise((res, rej) => { const id = ++seq; waiting.set(id, [res, rej]); port.post({ pf: PF, type: 'call', id, method, args }); });
    outstanding.add(p); const done = () => outstanding.delete(p); p.then(done, done);
    return p;
  }
  port.listen(async msg => {
    if (!msg || msg.pf !== PF) return;
    if (msg.type === 'reply') {
      const w = waiting.get(msg.id); if (!w) return; waiting.delete(msg.id);
      if (msg.ok) w[0](msg.value); else { const e = new Error(msg.error); e.code = msg.code; w[1](e); }
    } else if (msg.type === 'invoke') {
      try {
        const h = handlers.get(msg.handler); if (!h) throw new Error(`This plugin has no handler ${msg.handler}.`);
        port.post({ pf: PF, type: 'reply', id: msg.id, ok: true, value: await h(...(msg.args || [])) });
      } catch (e) { port.post({ pf: PF, type: 'reply', id: msg.id, ok: false, error: String(e && e.message || e) }); }
    }
  });
  const reg = kind => (spec, fn) => {
    if (kind !== 'standard' && typeof fn !== 'function') return Promise.reject(new Error(`planform.${kind}s.add(spec, fn) needs a function.`));
    const key = `${kind}:${spec && spec.id}`;
    if (fn) handlers.set(key, fn);
    return call('register.' + kind, spec).catch(e => { handlers.delete(key); throw e; });
  };
  const doc = ref => {
    const id = ref && typeof ref === 'object' ? ref.id : ref, m = n => (...a) => call('doc.' + n, id, ...a), d = { id };
    for (const n of ['data', 'parts', 'entities', 'export', 'addPart', 'editPart', 'removePart', 'addEntity', 'editEntity', 'removeEntity',
      'addLine', 'addCircle', 'addArc', 'addRect', 'addPolyline', 'addText', 'addDim']) d[n] = m(n);
    return d;
  };
  const planform = {
    protocol: PF,
    docs: () => call('docs.list'), active: () => call('docs.active'), doc, newDoc: (kind, name) => call('docs.create', kind, name),
    toast: (msg, err) => call('ui.toast', msg, !!err), download: (name, text, type) => call('ui.download', name, text, type),
    commands: { add: reg('command') }, features: { add: reg('feature') }, standards: { add: reg('standard'), list: () => call('standards.list') },
    exporters: { add: reg('exporter') }, importers: { add: reg('importer') }, checks: { add: reg('check') },
    call,
  };
  scope.planform = planform;
  async function settle() { while (outstanding.size) await Promise.allSettled([...outstanding]); }
  return { planform, settle, ready: err => port.post(err ? { pf: PF, type: 'ready', ok: false, error: String(err && err.message || err) } : { pf: PF, type: 'ready', ok: true }) };
}
// keep a script's text inert inside <script>…</script>
const inertScript = code => String(code).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
// the sandboxed page a plugin runs in: its CSP allows only these inline scripts, so the plugin has no network
function sandboxDoc(code, name = 'plugin') {
  const boot = `(function () {
  var port = null, queue = [], listener = null;
  var rt = (${pluginRuntime.toString()})({ post: function (m) { if (port) port.postMessage(m); else queue.push(m); }, listen: function (fn) { listener = fn; } }, self);
  self.addEventListener('message', function on(e) {
    if (e.source !== parent || !e.data || e.data.pf !== 1 || e.data.type !== 'connect' || !e.ports || !e.ports[0]) return;
    self.removeEventListener('message', on);
    port = e.ports[0]; port.onmessage = function (ev) { if (listener) listener(ev.data); };
    queue.splice(0).forEach(function (m) { port.postMessage(m); });
  });
  self.__pfRuntime = rt;
})();`;
  const run = `(async function (planform) {\n${code}\n}).call(undefined, self.planform).then(function () { return self.__pfRuntime.settle(); }).then(function () { self.__pfRuntime.ready(); }, function (e) { self.__pfRuntime.ready(e || new Error('failed')); });`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">`
    + `<title>${String(name).replace(/[<>&"]/g, '')}</title></head><body><script>${inertScript(boot)}</script><script>${inertScript(run)}</script></body></html>`;
}

/* =================================================================== results a plugin hands back */
// a feature's triangle soup: { positions: [x,y,z, x,y,z, x,y,z, ...] } as a Float32Array
function checkSoup(r, max = 3e6) {
  const p = r && (r.positions || r.soup || r);
  if (!p || typeof p.length !== 'number' || !p.length) throw new Error('The feature built no triangles.');
  if (p.length % 9) throw new Error('A feature returns positions in groups of nine numbers (three corners of each triangle).');
  if (p.length > max) throw new Error(`The feature built ${p.length / 9} triangles, more than Planform keeps (${max / 9}).`);
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) { const v = +p[i]; if (!isFinite(v)) throw new Error('The feature returned a position that is not a number.'); out[i] = v; }
  return out;
}
// edges used by only one triangle (0 for a closed solid)
function openEdges(soup) {
  const key = i => `${Math.round(soup[i] * 1e4)},${Math.round(soup[i + 1] * 1e4)},${Math.round(soup[i + 2] * 1e4)}`, count = new Map();
  for (let t = 0; t < soup.length; t += 9) {
    const v = [key(t), key(t + 3), key(t + 6)];
    for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3]; if (a === b) continue; const e = a < b ? a + '|' + b : b + '|' + a; count.set(e, (count.get(e) || 0) + 1); }
  }
  let open = 0; for (const n of count.values()) if (n === 1) open++;
  return open;
}
// stored as planform-mesh.js pack() does: Float32 bytes as base64
function packSoup(soup) {
  const b = new Uint8Array(soup.buffer, soup.byteOffset, soup.byteLength);
  if (typeof btoa !== 'function') return Buffer.from(b).toString('base64');
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
// a Design Check finding from a plugin rule, as planform-check.js reports them
function checkFinding(f, item, docs) {
  if (!isObj(f) || !['error', 'warn', 'ok'].includes(f.level) || typeof f.title !== 'string') throw new Error('A finding is { level: "error" | "warn" | "ok", title, detail?, doc? }.');
  const d = f.doc && docs.find(x => x.id === f.doc);
  return { rule: `plugin:${item.key}`, ruleLabel: `${item.label} (${item.pluginName})`, level: f.level, title: f.title.slice(0, 200),
    detail: typeof f.detail === 'string' ? f.detail.slice(0, 600) : '', ref: d ? { kind: d.kind, id: d.id, doc: d.id } : null };
}
// what an importer hands back: a new document
function checkImport(r) {
  if (!isObj(r) || !DOC_KINDS.includes(r.kind) || !isObj(r.data)) throw new Error('An importer returns { kind: "part" | "drawing" | "assembly", name, data }.');
  return { kind: r.kind, name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : 'Imported', data: r.data };
}
// what an exporter hands back: text, or { text, name?, mime? }
function checkExport(r, item, docName) {
  const o = typeof r === 'string' ? { text: r } : r;
  if (!isObj(o) || typeof o.text !== 'string') throw new Error('An exporter returns the file’s text, or { text, name?, mime? }.');
  const base = String(docName || 'export').replace(/[\\/:*?"<>|]+/g, '_');
  return { text: o.text, name: typeof o.name === 'string' && o.name.trim() ? o.name.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) : base + item.ext, mime: typeof o.mime === 'string' ? o.mime : item.mime };
}

/* =================================================================== packages */
const decodeText = b => typeof b === 'string' ? b : new TextDecoder().decode(b);
// files: { path: Uint8Array | string } (a zip's contents) -> { manifest, code, errors }
function readPackage(files, opts) {
  const names = Object.keys(files).filter(n => !n.startsWith('__MACOSX/'));
  const found = names.filter(n => n === MANIFEST || /^[^/]+\/planform-plugin\.json$/.test(n));
  if (!found.length) throw new Error(`There is no ${MANIFEST} in it, so it is not a Planform plugin.`);
  if (found.length > 1) throw new Error(`It holds ${found.length} plugins; put one in each zip.`);
  const base = found[0].slice(0, -MANIFEST.length);
  let raw; try { raw = JSON.parse(decodeText(files[found[0]])); } catch (e) { throw new Error(`${MANIFEST} is not valid JSON: ${e.message}`); }
  const v = validateManifest(raw, opts);
  if (!v.ok) throw new Error(`${MANIFEST}: ${v.errors.join(' ')}`);
  const entry = files[base + v.manifest.entry];
  if (entry === undefined) throw new Error(`The entry script ${v.manifest.entry} is missing from it.`);
  return { manifest: v.manifest, code: decodeText(entry) };
}

/* =================================================================== the workspace (browser only) */
// host: { api (planform-script.js), toast, esc, bar (element for plugin buttons), storage, dataKey(docId),
//         download(name, text, type), create(kind, name, data), open(id), served (the desktop server is here),
//         unzip (planform-pack.js), appVersion, fetch }
function mountWorkspace(host) {
  const doc = root.document, esc = host.esc, store = host.storage || root.localStorage, fetchIt = host.fetch || root.fetch.bind(root);
  const registry = new Registry(), running = new Map(), errors = new Map();
  let installed = load(), folderDir = '', folderInfo = [];
  const css = doc.createElement('style');
  css.textContent = `.plg{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:50}
.plg[hidden]{display:none}.plg .box{background:var(--panel,#fff);color:var(--ink,#222);border:1px solid var(--rule,#ccc);border-radius:10px;width:min(820px,95vw);max-height:88vh;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.25)}
.plg header{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--rule,#ddd)}.plg header h2{font-size:15px;margin:0;flex:1}
.plg .body{padding:12px 16px;overflow:auto;font-size:13px}.plg h3{font-size:13px;margin:16px 0 6px}.plg .muted{color:var(--muted,#667)}
.plg .pl{border:1px solid var(--rule,#ddd);border-radius:6px;padding:8px 10px;margin:6px 0;display:grid;grid-template-columns:1fr auto;gap:4px 10px}
.plg .pl .acts{display:flex;gap:6px;align-items:start}.plg .chip{display:inline-block;font-size:11px;padding:1px 6px;border-radius:8px;background:var(--accent-soft,#eef);margin:2px 4px 0 0}
.plg .st{font-size:11px;padding:1px 6px;border-radius:8px;border:1px solid var(--rule,#ccc)}.plg .st.on{border-color:#2e7d32;color:#2e7d32}.plg .st.err{border-color:var(--err,#b3261e);color:var(--err,#b3261e)}
.plg button{font:inherit;font-size:12px;padding:4px 10px;border:1px solid var(--rule,#ccc);border-radius:4px;background:var(--paper,#fff);color:inherit;cursor:pointer}
.plg button.pri{background:var(--accent,#1c5bc9);color:var(--accent-ink,#fff);border-color:var(--accent,#1c5bc9)}.plg .row{display:flex;gap:8px;align-items:center;margin:6px 0;flex-wrap:wrap}
.plg input[type=url],.plg input[type=text],.plg input[type=number],.plg select{font:inherit;font-size:12px;padding:4px 6px;border:1px solid var(--rule,#ccc);border-radius:4px;background:var(--paper,#fff);color:inherit}
.plg input[type=url]{flex:1;min-width:240px}.plg ul.perm{margin:8px 0;padding-left:18px}.plg ul.perm li{margin:4px 0}.plg table{border-collapse:collapse;font-size:12px}.plg td,.plg th{padding:3px 8px;border-bottom:1px solid var(--rule,#eee);text-align:right}.plg td:first-child,.plg th:first-child{text-align:left}
.plg label.f{display:grid;grid-template-columns:140px 1fr;gap:8px;align-items:center;margin:6px 0}`;
  doc.head.appendChild(css);
  const box = doc.createElement('div'); box.className = 'plg'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Plugins');
  const modal = doc.createElement('div'); modal.className = 'plg'; modal.hidden = true; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
  const sandboxes = doc.createElement('div'); sandboxes.hidden = true;
  const picker = doc.createElement('input'); picker.type = 'file'; picker.hidden = true;
  doc.body.append(box, modal, sandboxes, picker);

  /* ----- what is installed ----- */
  function load() { try { const v = JSON.parse(store.getItem(STORE_KEY)); return Array.isArray(v) ? v.filter(p => p && p.manifest && validateManifest(p.manifest).ok) : []; } catch (_) { return []; } }
  function save() {
    // folder plugins are read from the folder each time; only their state is kept
    const list = installed.map(p => p.source.type === 'folder' ? Object.assign({}, p, { code: undefined }) : p);
    try { store.setItem(STORE_KEY, JSON.stringify(list)); } catch (_) { host.toast('This computer’s storage is full, so the plugin list could not be saved.', true); }
  }
  const byId = id => installed.find(p => p.manifest.id === id);
  const asPlugin = p => Object.assign({}, p.manifest, { granted: p.granted || [] });
  function saveStandards() {
    const out = {}; for (const t of registry.list('standard')) out[t.key] = { label: t.label, standard: t.standard, columns: t.columns, rows: t.rows, plugin: t.pluginName, note: t.note };
    try { store.setItem(STANDARDS_KEY, JSON.stringify(out)); } catch (_) {}
  }

  /* ----- running ----- */
  function start(p) {
    stop(p.manifest.id); errors.delete(p.manifest.id);
    if (!p.enabled || needsConsent(p) || !p.code) return Promise.resolve(false);
    const plugin = asPlugin(p), ch = new MessageChannel(), f = doc.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts'); f.title = `Plugin ${plugin.name}`; f.setAttribute('aria-hidden', 'true');
    const broker = createBroker({ plugin, api: host.api, registry, send: m => ch.port1.postMessage(m),
      ui: { toast: host.toast, download: (n, t, ty) => host.download(n, t, ty) } });
    ch.port1.onmessage = e => broker.handle(e.data);
    f.addEventListener('load', () => f.contentWindow.postMessage({ pf: PF, type: 'connect' }, '*', [ch.port2]), { once: true });
    f.srcdoc = sandboxDoc(p.code, plugin.name);
    sandboxes.appendChild(f);
    const run = { frame: f, broker, port: ch.port1 };
    running.set(plugin.id, run);
    const t = setTimeout(() => broker.handle({ pf: PF, type: 'ready', ok: false, error: 'it did not start within 10 s' }), 10000);
    return broker.ready.then(() => { clearTimeout(t); return true; }, e => { clearTimeout(t); errors.set(plugin.id, e.message); stop(plugin.id); render(); return false; });
  }
  function stop(id) {
    const r = running.get(id); if (!r) return;
    running.delete(id); r.broker.dispose(); try { r.port.close(); } catch (_) {} r.frame.remove(); registry.remove(id);
  }
  const brokerOf = item => { const r = running.get(item.plugin); if (!r) throw new Error(`${item.pluginName} is not running.`); return r.broker; };

  /* ----- installing ----- */
  async function install(manifest, code, source) {
    const v = validateManifest(manifest, { appVersion: host.appVersion }); if (!v.ok) throw new Error(v.errors.join(' '));
    const m = v.manifest, old = byId(m.id);
    if (old && old.source.type === 'folder' && source.type !== 'folder') throw new Error(`${m.name} is already installed from the Plugins folder.`);
    if (!await consent(m, source, old)) return false;
    const p = { manifest: m, code, source, granted: m.permissions.slice(), enabled: true, installed: Date.now() };
    installed = installed.filter(x => x.manifest.id !== m.id).concat(p); save();
    const ok = await start(p); render();
    host.toast(ok ? `${m.name} ${m.version} is installed and running.` : `${m.name} is installed but did not start: ${errors.get(m.id) || 'see the Plugins page'}.`, !ok);
    return ok;
  }
  async function installFromURL(url) {
    const u = new URL(url, root.location.href);
    const r = await fetchIt(u.href); if (!r.ok) throw new Error(`${u.href} answered ${r.status}.`);
    if (/\.zip$/i.test(u.pathname)) return installZip(new Uint8Array(await r.arrayBuffer()), { type: 'url', url: u.href });
    let raw; try { raw = await r.json(); } catch (_) { throw new Error(`${u.href} is not a ${MANIFEST} or a .zip.`); }
    const v = validateManifest(raw, { appVersion: host.appVersion }); if (!v.ok) throw new Error(v.errors.join(' '));
    const e = await fetchIt(new URL(v.manifest.entry, u).href); if (!e.ok) throw new Error(`Its script ${v.manifest.entry} answered ${e.status}.`);
    return install(v.manifest, await e.text(), { type: 'url', url: u.href });
  }
  async function installZip(bytes, source) {
    if (!host.unzip) throw new Error('The zip reader (planform-pack.js) did not load.');
    const pkg = readPackage(await host.unzip(bytes), { appVersion: host.appVersion });
    return install(pkg.manifest, pkg.code, source);
  }
  // the desktop app's Documents/Planform/Plugins folder, through planform_server.py
  async function scanFolder() {
    if (!host.served) return;
    let r; try { r = await (await fetchIt('/api/plugins')).json(); } catch (_) { return; }
    if (!r || !r.ok) return;
    folderDir = r.dir || ''; folderInfo = [];
    const seen = new Set();
    for (const f of r.plugins || []) {
      if (f.error) { folderInfo.push(`${f.folder}: ${f.error}`); continue; }
      const v = validateManifest(f.manifest, { appVersion: host.appVersion });
      if (!v.ok) { folderInfo.push(`${f.folder}: ${v.errors.join(' ')}`); continue; }
      const m = v.manifest, old = byId(m.id);
      if (old && old.source.type !== 'folder') { folderInfo.push(`${f.folder}: ${m.id} is also installed from elsewhere; remove that copy to use this one.`); continue; }
      let code; try { const q = await fetchIt(`/api/plugins/${encodeURIComponent(f.folder)}/${m.entry.split('/').map(encodeURIComponent).join('/')}`); if (!q.ok) throw new Error(q.status); code = await q.text(); }
      catch (_) { folderInfo.push(`${f.folder}: its script ${m.entry} could not be read.`); continue; }
      seen.add(m.id);
      const p = old || { granted: [], enabled: false, installed: Date.now() };
      Object.assign(p, { manifest: m, code, source: { type: 'folder', folder: f.folder } });
      if (!old) installed.push(p);
    }
    installed = installed.filter(p => p.source.type !== 'folder' || seen.has(p.manifest.id));
    save();
  }

  /* ----- dialogs ----- */
  function dialog(html, onClick) {
    return new Promise(res => {
      modal.innerHTML = `<div class="box">${html}</div>`; modal.hidden = false;
      const done = v => { modal.hidden = true; modal.innerHTML = ''; modal.onclick = modal.onkeydown = null; res(v); };
      modal.onclick = e => { const b = e.target.closest('[data-m]'); if (b) onClick(b.dataset.m, done); else if (e.target === modal) done(null); };
      modal.onkeydown = e => { if (e.key === 'Escape') done(null); };
      const first = modal.querySelector('input,select,button.pri'); if (first) first.focus();
    });
  }
  function consent(m, source, old) {
    const from = source.type === 'url' ? source.url : source.type === 'zip' ? source.file : source.type === 'folder' ? `the Plugins folder (${source.folder})` : source.path || source.type;
    const fresh = old ? m.permissions.filter(x => !(old.granted || []).includes(x)) : m.permissions;
    const perms = m.permissions.length ? `<p>It asks to:</p><ul class="perm">${m.permissions.map(x => `<li><b>${esc(x)}</b>${fresh.includes(x) && old ? ' <span class="chip">new</span>' : ''}<br><span class="muted">${esc(PERMISSIONS[x])}</span></li>`).join('')}</ul>`
      : '<p>It asks for no permissions: it can only show messages.</p>';
    return dialog(`<header><h2>${old ? 'Update' : 'Install'} ${esc(m.name)} ${esc(m.version)}?</h2></header><div class="body">
<p>${m.description ? esc(m.description) + '<br>' : ''}<span class="muted">${m.author ? 'By ' + esc(m.author) + ' · ' : ''}from ${esc(from)}</span></p>${perms}
<p class="muted">Plugins run in a sandbox with no network and no access to this page. Anything outside the permissions above is refused. Only install plugins you trust.</p>
<div class="row"><button class="pri" data-m="yes">${old ? 'Update' : 'Install'}</button><button data-m="no">Cancel</button></div></div>`, (b, done) => done(b === 'yes')).then(v => !!v);
  }
  // the form of a command's or feature's params; resolves to the values or null
  function askParams(item, verb) {
    const keys = Object.keys(item.params || {}); if (!keys.length) return Promise.resolve({});
    const field = (k, v) => Array.isArray(v) ? `<select name="${esc(k)}">${v.map(x => `<option>${esc(x)}</option>`).join('')}</select>`
      : typeof v === 'boolean' ? `<input type="checkbox" name="${esc(k)}"${v ? ' checked' : ''}>`
      : `<input type="${typeof v === 'number' ? 'number' : 'text'}" step="any" name="${esc(k)}" value="${esc(v)}">`;
    return dialog(`<header><h2>${esc(item.label)}</h2><span class="muted">${esc(item.pluginName)}</span></header><div class="body">${item.title ? `<p class="muted">${esc(item.title)}</p>` : ''}
${keys.map(k => `<label class="f"><span>${esc(k)}</span>${field(k, item.params[k])}</label>`).join('')}
<div class="row"><button class="pri" data-m="ok">${esc(verb)}</button><button data-m="no">Cancel</button></div></div>`, (b, done) => {
      if (b !== 'ok') return done(null);
      const v = {}; for (const k of keys) { const el = modal.querySelector(`[name="${k}"]`); v[k] = el.type === 'checkbox' ? el.checked : el.value; }
      try { done(formValues(item.params, v)); } catch (e) { host.toast(e.message, true); }
    });
  }

  /* ----- using contributions ----- */
  async function runCommand(key, values) {
    const item = registry.get('command', key); if (!item) throw new Error(`No plugin command ${key}.`);
    const v = values ? formValues(item.params, values) : await askParams(item, 'Run'); if (!v) return;
    return brokerOf(item).invoke('command:' + item.id, [v]);
  }
  // build a plugin feature and add it to a part (the active one, or a new part) as a mesh part
  async function addFeature(key, values, ref) {
    const item = registry.get('feature', key); if (!item) throw new Error(`No plugin feature ${key}.`);
    const v = values ? formValues(item.params, values) : await askParams(item, 'Add'); if (!v) return null;
    const soup = checkSoup(await brokerOf(item).invoke('feature:' + item.id, [v]));
    let d = ref ? host.api.doc(ref) : host.api.active();
    if (!d || d.kind !== 'part') d = await host.api.newDoc('part', item.label);
    const mid = 'plg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try { store.setItem(host.dataKey(d.id) + '-mesh-' + mid, packSoup(soup)); } catch (_) { throw new Error('This computer’s storage is full, so the feature could not be kept.'); }
    const part = d.addPart('mesh', { mid, tris: soup.length / 9, scale: 1, open: openEdges(soup), plugin: { id: item.plugin, feature: item.id, params: v } }, { name: item.label });
    host.toast(`${item.label} added to ${d.name}: ${(soup.length / 9).toLocaleString()} triangles.`);
    return { doc: d.toJSON(), part };
  }
  async function exportWith(key, ref) {
    const item = registry.get('exporter', key); if (!item) throw new Error(`No plugin exporter ${key}.`);
    const d = ref ? host.api.doc(ref) : host.api.active();
    if (!d || !item.kinds.includes(d.kind)) throw new Error(`${item.label} exports ${item.kinds.join(' or ')} documents: open one first.`);
    const r = checkExport(await brokerOf(item).invoke('exporter:' + item.id, [{ doc: d.toJSON(), data: d.data() }]), item, d.name);
    host.download(r.name, r.text, r.mime); host.toast(`Exported ${r.name} with ${item.pluginName}.`);
    return r;
  }
  async function importWith(key, file) {
    const item = registry.get('importer', key); if (!item) throw new Error(`No plugin importer ${key}.`);
    if (!file) { file = await new Promise(res => { picker.accept = item.ext.join(','); picker.value = ''; picker.onchange = () => res(picker.files[0] || null); picker.click(); }); if (!file) return null; }
    const text = typeof file.text === 'function' ? await file.text() : String(file.text || '');
    const r = checkImport(await brokerOf(item).invoke('importer:' + item.id, [{ name: file.name, text }]));
    const meta = host.create(r.kind, r.name, r.data); await host.open(meta.id);
    host.toast(`Imported ${file.name} with ${item.pluginName}.`);
    return meta;
  }
  // Design Check: findings from every plugin rule (planform-check.js mountWorkspace calls this)
  async function check(summary) {
    const items = registry.list('check'); if (!items.length) return [];
    const docs = host.api.docs().map(d => ({ id: d.id, kind: d.kind, name: d.name, data: host.api.doc(d.id).data() }));
    const out = [];
    for (const item of items) {
      try {
        const r = await brokerOf(item).invoke('check:' + item.id, [{ summary: clone(summary), docs, params: formDefaults(item.params) }]);
        for (const f of Array.isArray(r) ? r : []) out.push(checkFinding(f, item, docs));
      } catch (e) { out.push({ rule: `plugin:${item.key}`, ruleLabel: `${item.label} (${item.pluginName})`, level: 'warn', title: `${item.label} could not run`, detail: e.message, ref: null }); }
    }
    return out;
  }
  const report = (p, e) => host.toast(`${p}: ${e.message || e}`, true);

  /* ----- toolbar buttons ----- */
  function renderBar() {
    if (!host.bar) return;
    const btn = (item, act, title) => `<button class="cmd macro" data-pact="${act}" data-key="${esc(item.key)}" title="${esc(title)}">${esc(item.label)}</button>`;
    host.bar.innerHTML = registry.list('command').filter(c => c.toolbar).map(c => btn(c, 'command', `${c.title || c.label} (plugin: ${c.pluginName})`)).join('')
      + registry.list('feature').map(c => btn(c, 'feature', `Add ${c.label} to the active part (plugin: ${c.pluginName})`)).join('')
      + registry.list('exporter').map(c => btn(c, 'exporter', `Export the active ${c.kinds.join(' or ')} as ${c.ext} (plugin: ${c.pluginName})`)).join('')
      + registry.list('importer').map(c => btn(c, 'importer', `Import ${c.ext.join(', ')} files (plugin: ${c.pluginName})`)).join('');
  }
  async function act(kind, key) {
    try {
      if (kind === 'command') await runCommand(key);
      if (kind === 'feature') await addFeature(key);
      if (kind === 'exporter') await exportWith(key);
      if (kind === 'importer') await importWith(key);
    } catch (e) { report((registry.get(kind, key) || {}).label || 'Plugin', e); }
  }
  if (host.bar) host.bar.addEventListener('click', e => { const b = e.target.closest('[data-pact]'); if (b) act(b.dataset.pact, b.dataset.key); });
  registry.onChange(() => { renderBar(); saveStandards(); if (!box.hidden) render(); });

  /* ----- the Plugins page ----- */
  let examples = null, showTable = null;
  async function loadExamples() {
    if (examples) return;
    try { const r = await fetchIt('plugins/index.json'); examples = r.ok ? (await r.json()).plugins || [] : []; } catch (_) { examples = []; }
  }
  function render() {
    const srcText = s => s.type === 'url' ? `from ${s.url}` : s.type === 'zip' ? `from ${s.file}` : s.type === 'folder' ? `Plugins folder: ${s.folder}` : s.type === 'example' ? 'example' : s.type;
    const rows = installed.map(p => {
      const m = p.manifest, on = running.has(m.id), err = errors.get(m.id), wants = needsConsent(p);
      const st = wants ? '<span class="st">needs your approval</span>' : err ? `<span class="st err">stopped: ${esc(err)}</span>` : on ? '<span class="st on">running</span>' : '<span class="st">disabled</span>';
      const contrib = KINDS.flatMap(k => registry.list(k).filter(i => i.plugin === m.id).map(i => `${k} ${i.label}`));
      return `<div class="pl"><div><b>${esc(m.name)}</b> ${esc(m.version)} ${st}<br><span class="muted">${m.description ? esc(m.description) + ' · ' : ''}${esc(srcText(p.source))}</span><br>
${m.permissions.length ? m.permissions.map(x => `<span class="chip" title="${esc(PERMISSIONS[x])}">${esc(x)}</span>`).join('') : '<span class="muted">no permissions</span>'}
${contrib.length ? `<br><span class="muted">Adds: ${esc(contrib.join(' · '))}</span>` : ''}</div>
<div class="acts">${wants ? `<button class="pri" data-p="approve" data-id="${esc(m.id)}">Approve…</button>` : `<button data-p="${p.enabled ? 'disable' : 'enable'}" data-id="${esc(m.id)}">${p.enabled ? 'Disable' : 'Enable'}</button>`}
<button data-p="remove" data-id="${esc(m.id)}">Remove</button></div></div>`;
    }).join('') || '<p class="muted">No plugins yet. Install one below.</p>';
    const ex = (examples || []).map(e => `<div class="row"><button data-p="example" data-url="${esc(e.path)}">Install</button><b>${esc(e.name)}</b><span class="muted">${esc(e.description || '')}</span></div>`).join('') || '<p class="muted">No examples here.</p>';
    const tables = registry.list('standard');
    const shown = showTable && registry.get('standard', showTable);
    box.innerHTML = `<div class="box"><header><h2>Plugins</h2><button data-p="close">Close</button></header><div class="body">
<p class="muted">Plugins add commands, Part Design features, standards tables, exporters, importers and Design Check rules. Each runs in its own sandbox, with no network and only the permissions you approved.</p>
<h3>Installed</h3>${rows}
<h3>Install</h3><div class="row"><input type="url" id="plgUrl" placeholder="https://…/planform-plugin.json or …/plugin.zip" aria-label="Plugin address"><button data-p="url">Install from address</button><button data-p="zip">From a .zip file…</button></div>
${host.served ? `<p class="muted">Desktop app: plugins in ${esc(folderDir || 'Documents/Planform/Plugins')} (one folder each, with its ${MANIFEST}) load at start. <button data-p="rescan">Look again</button></p>${folderInfo.map(s => `<p class="muted">Skipped ${esc(s)}</p>`).join('')}` : ''}
<h3>Examples</h3>${ex}
${tables.length ? `<h3>Standards tables from plugins</h3><div class="row">${tables.map(t => `<button data-p="table" data-key="${esc(t.key)}"${t.key === showTable ? ' class="pri"' : ''}>${esc(t.label)}</button>`).join('')}</div>` : ''}
${shown ? `<p><b>${esc(shown.label)}</b> <span class="muted">${esc(shown.standard)} · ${esc(shown.pluginName)}${shown.note ? ' · ' + esc(shown.note) : ''}</span></p><table><tr>${shown.columns.map(c => `<th>${esc(c.label)}${c.unit ? ` (${esc(c.unit)})` : ''}</th>`).join('')}</tr>${shown.rows.map(r => `<tr>${shown.columns.map(c => `<td>${esc(r[c.key] ?? '')}</td>`).join('')}</tr>`).join('')}</table>` : ''}
</div></div>`;
  }
  async function onPage(b) {
    const id = b.dataset.id, p = id && byId(id);
    try {
      if (b.dataset.p === 'close') { box.hidden = true; return; }
      if (b.dataset.p === 'enable' && p) { p.enabled = true; save(); await start(p); }
      if (b.dataset.p === 'disable' && p) { p.enabled = false; save(); stop(id); errors.delete(id); }
      if (b.dataset.p === 'approve' && p) { if (await consent(p.manifest, p.source, p.granted && p.granted.length ? p : null)) { p.granted = p.manifest.permissions.slice(); p.enabled = true; save(); await start(p); } }
      if (b.dataset.p === 'remove' && p) {
        if (p.source.type === 'folder') {
          const r = await (await fetchIt('/api/plugins/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: p.source.folder }) })).json();
          if (!r.ok) throw new Error(r.error);
          host.toast(`Moved ${p.manifest.name} to ${r.moved}.`);
        }
        stop(id); errors.delete(id); installed = installed.filter(x => x !== p); save();
      }
      if (b.dataset.p === 'url') { const u = box.querySelector('#plgUrl').value.trim(); if (!u) throw new Error('Type the address of a planform-plugin.json or a plugin .zip.'); await installFromURL(u); }
      if (b.dataset.p === 'example') await installFromURL(b.dataset.url);
      if (b.dataset.p === 'zip') {
        const f = await new Promise(res => { picker.accept = '.zip,application/zip'; picker.value = ''; picker.onchange = () => res(picker.files[0] || null); picker.click(); });
        if (f) await installZip(new Uint8Array(await f.arrayBuffer()), { type: 'zip', file: f.name });
      }
      if (b.dataset.p === 'rescan') { await scanFolder(); for (const q of installed) if (q.source.type === 'folder' && !running.has(q.manifest.id)) await start(q); }
      if (b.dataset.p === 'table') showTable = showTable === b.dataset.key ? null : b.dataset.key;
    } catch (e) { host.toast(e.message || String(e), true); }
    render();
  }
  box.addEventListener('click', e => { if (e.target === box) { box.hidden = true; return; } const b = e.target.closest('[data-p]'); if (b) onPage(b); });
  doc.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden && modal.hidden) box.hidden = true; });

  /* ----- start up ----- */
  const booted = (async () => {
    await scanFolder();
    for (const p of installed) await start(p);
    render();
  })();
  const pub = {
    registry, booted,
    async open() { await loadExamples(); render(); box.hidden = false; const c = box.querySelector('[data-p="close"]'); if (c) c.focus(); },
    close() { box.hidden = true; },
    list: () => installed.map(p => ({ id: p.manifest.id, name: p.manifest.name, version: p.manifest.version, permissions: p.manifest.permissions.slice(), enabled: !!p.enabled, running: running.has(p.manifest.id), source: p.source.type, error: errors.get(p.manifest.id) || null })),
    installFromURL, installZip, runCommand, addFeature, exportWith, importWith, check,
    enable: id => { const p = byId(id); if (!p) throw new Error(`No plugin ${id}.`); p.enabled = true; save(); return start(p).then(r => (render(), r)); },
    disable: id => { const p = byId(id); if (!p) throw new Error(`No plugin ${id}.`); p.enabled = false; save(); stop(id); render(); },
    remove: id => { const p = byId(id); if (!p) throw new Error(`No plugin ${id}.`); stop(id); installed = installed.filter(x => x !== p); save(); render(); },
    standard: key => { const t = registry.get('standard', key) || registry.list('standard').find(x => x.label === key || x.id === key); return t ? clone({ label: t.label, standard: t.standard, columns: t.columns, rows: t.rows }) : null; },
    standards: () => registry.list('standard').map(t => ({ key: t.key, label: t.label, standard: t.standard, rows: t.rows.length })),
    contributions: kind => registry.list(kind).map(i => ({ key: i.key, label: i.label, plugin: i.plugin })),
  };
  // what planform-script.js exposes as planform.plugins
  pub.scriptAPI = {
    list: pub.list, standard: pub.standard, standards: pub.standards, contributions: pub.contributions,
    run: (key, values) => runCommand(key, values || {}),
    feature: (key, values, ref) => addFeature(key, values || {}, ref),
    export: (key, ref) => exportWith(key, ref),
  };
  return pub;
}

return { PF, MANIFEST, STORE_KEY, STANDARDS_KEY, PERMISSIONS, METHODS, KINDS, validateManifest, compareVersions, safePath, effective, needsConsent,
  normalizeSpec, checkForm, formDefaults, formValues, Registry, checkMessage, createBroker, pluginRuntime, sandboxDoc, inertScript,
  checkSoup, openEdges, packSoup, checkFinding, checkImport, checkExport, readPackage, mountWorkspace };
});
