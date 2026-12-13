// Planform Params: parameter tables (a small spreadsheet of named values) and the expressions that use them.
// A table has an alias (its name in formulas) and cells: { name, expr, unit, note }. A formula is numbers with
// units, cell names, Table.Cell references, + - * / ^ ( ), and the functions in FUNCS, for example
//   Length = Width*2 + 10 mm
// The parser is written out by hand (no eval). Quantities keep their dimensions, so a length plus an angle is an
// error, and a cell that refers back to itself, directly or through other cells or tables, is reported as circular.
// Base units: mm for length, degrees for angles, kg for mass. Like the other planform-*.js modules it has no
// dependencies: the browser pages load it as window.PlanformParams and node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformParams = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* =================== units and quantities =================== */
// dimension vectors are [length, angle, mass] exponents
const L = [1, 0, 0], A = [0, 1, 0], M = [0, 0, 1], N0 = [0, 0, 0];
const UNITS = {
  mm: { d: L, f: 1, label: 'mm' }, cm: { d: L, f: 10, label: 'cm' }, m: { d: L, f: 1000, label: 'm' },
  in: { d: L, f: 25.4, label: 'in' }, ft: { d: L, f: 304.8, label: 'ft' },
  deg: { d: A, f: 1, label: '°' }, rad: { d: A, f: 180 / Math.PI, label: 'rad' },
  kg: { d: M, f: 1, label: 'kg' }, g: { d: M, f: 0.001, label: 'g' },
};
// units a cell can be shown in, in the order the table's unit menu lists them
const CELL_UNITS = ['', 'mm', 'cm', 'm', 'in', 'deg', 'kg'];
const sameDim = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const isNone = d => sameDim(d, N0);
function dimName(d) {
  if (isNone(d)) return 'a plain number';
  if (sameDim(d, L)) return 'a length'; if (sameDim(d, A)) return 'an angle'; if (sameDim(d, M)) return 'a mass';
  if (sameDim(d, [2, 0, 0])) return 'an area'; if (sameDim(d, [3, 0, 0])) return 'a volume';
  const p = []; ['mm', 'deg', 'kg'].forEach((u, i) => { if (d[i]) p.push(d[i] === 1 ? u : `${u}^${d[i]}`); });
  return `a quantity in ${p.join('·')}`;
}
class ParamError extends Error {}
const fail = msg => { throw new ParamError(msg); };
const Q = (v, d = N0) => ({ v, d });

/* =================== tokenizer and parser =================== */
// AST nodes: {t:'num', v, d} {t:'ref', table, name} {t:'neg', a} {t:'bin', op, a, b} {t:'call', f, args}
const RESERVED = new Set(['pi', ...Object.keys(UNITS)]);
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
function tokenize(src) {
  const s = String(src), out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (num) { out.push({ k: 'num', v: parseFloat(num[0]), at: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) { out.push({ k: 'id', v: id[0], at: i }); i += id[0].length; continue; }
    if (c === '°') { out.push({ k: 'id', v: 'deg', at: i }); i++; continue; }
    if (c === '"') { out.push({ k: 'id', v: 'in', at: i }); i++; continue; }
    if ('+-*/^(),.%'.includes(c)) { out.push({ k: c, at: i }); i++; continue; }
    if (c === '×') { out.push({ k: '*', at: i }); i++; continue; }
    if (c === '−') { out.push({ k: '-', at: i }); i++; continue; }
    fail(`“${c}” is not understood`);
  }
  return out;
}
function parse(src) {
  const text = String(src).trim().replace(/^=/, '');
  if (!text.trim()) fail('the formula is empty');
  const tk = tokenize(text); let i = 0;
  const peek = (k, o = 0) => tk[i + o] && tk[i + o].k === k;
  const take = k => { if (!peek(k)) fail(tk[i] ? `“${text.slice(tk[i].at, tk[i].at + 8).trim()}” is not understood here` : (k === ')' ? 'a “)” is missing' : 'the formula is incomplete')); return tk[i++]; };
  const sum = () => { let a = prod(); while (peek('+') || peek('-')) { const op = tk[i++].k; a = { t: 'bin', op, a, b: prod() }; } return a; };
  const prod = () => { let a = unary(); while (peek('*') || peek('/') || peek('%')) { const op = tk[i++].k; a = { t: 'bin', op, a, b: unary() }; } return a; };
  const unary = () => { if (peek('-')) { i++; return { t: 'neg', a: unary() }; } if (peek('+')) { i++; return unary(); } return power(); };
  const power = () => { const b = postfix(); if (peek('^')) { i++; return { t: 'bin', op: '^', a: b, b: unary() }; } return b; };
  // a number or a bracket may be followed by a unit: 10 mm, 2.5in, (a + b) cm
  const postfix = () => {
    const a = atom(), inner = a.t === 'group' ? a.a : a;
    if (peek('id') && UNITS[tk[i].v] && !peek('(', 1) && !peek('.', 1) && (a.t === 'num' && isNone(a.d) || a.t === 'group')) {
      const u = UNITS[tk[i++].v]; return { t: 'bin', op: '*', a: inner, b: { t: 'num', v: u.f, d: u.d } };
    }
    return inner;
  };
  const atom = () => {
    const t = tk[i];
    if (!t) fail('the formula is incomplete');
    if (t.k === 'num') { i++; return { t: 'num', v: t.v, d: N0 }; }
    if (t.k === '(') { i++; const a = sum(); take(')'); return { t: 'group', a }; }
    if (t.k === 'id') {
      i++;
      if (peek('(')) {
        if (!FUNCS[t.v]) fail(`there is no function called ${t.v}`);
        i++; const args = [];
        if (!peek(')')) { args.push(sum()); while (peek(',')) { i++; args.push(sum()); } }
        take(')'); return { t: 'call', f: t.v, args };
      }
      if (peek('.')) { i++; const n = take('id'); return { t: 'ref', table: t.v, name: n.v }; }
      if (t.v === 'pi') return { t: 'num', v: Math.PI, d: N0 };
      if (UNITS[t.v]) return { t: 'num', v: UNITS[t.v].f, d: UNITS[t.v].d };
      return { t: 'ref', table: null, name: t.v };
    }
    fail(`“${text.slice(t.at, t.at + 8).trim()}” is not understood here`);
  };
  const ast = sum();
  if (i < tk.length) fail(`“${text.slice(tk[i].at, tk[i].at + 8).trim()}” is not understood here`);
  return ast;
}
// every cell a formula refers to, as {table, name} (table null for the formula's own table)
function refs(ast, out = []) {
  if (!ast) return out;
  if (ast.t === 'ref') out.push({ table: ast.table, name: ast.name });
  if (ast.a) refs(ast.a, out); if (ast.b) refs(ast.b, out); if (ast.args) ast.args.forEach(x => refs(x, out));
  return out;
}

/* =================== evaluation =================== */
const plain = (q, what) => { if (!isNone(q.d)) fail(`${what} needs a plain number, not ${dimName(q.d)}`); return q.v; };
const angleArg = (q, f) => { if (!isNone(q.d) && !sameDim(q.d, A)) fail(`${f} needs an angle, not ${dimName(q.d)}`); return q.v * Math.PI / 180; };
const same = (qs, f) => { for (const q of qs) if (!sameDim(q.d, qs[0].d)) fail(`${f} needs values of one kind, not ${dimName(qs[0].d)} and ${dimName(q.d)}`); return qs[0].d; };
const FUNCS = {
  sqrt: ([x]) => { if (x.v < 0) fail('sqrt of a negative value'); return Q(Math.sqrt(x.v), x.d.map(e => e / 2)); },
  abs: ([x]) => Q(Math.abs(x.v), x.d),
  min: xs => Q(Math.min(...xs.map(x => x.v)), same(xs, 'min')),
  max: xs => Q(Math.max(...xs.map(x => x.v)), same(xs, 'max')),
  round: ([x, n]) => { const k = n ? Math.pow(10, plain(n, 'round')) : 1; return Q(Math.round(x.v * k) / k, x.d); },
  floor: ([x]) => Q(Math.floor(x.v), x.d),
  ceil: ([x]) => Q(Math.ceil(x.v), x.d),
  sin: ([x]) => Q(Math.sin(angleArg(x, 'sin'))), cos: ([x]) => Q(Math.cos(angleArg(x, 'cos'))), tan: ([x]) => Q(Math.tan(angleArg(x, 'tan'))),
  asin: ([x]) => Q(Math.asin(plain(x, 'asin')) * 180 / Math.PI, A),
  acos: ([x]) => Q(Math.acos(plain(x, 'acos')) * 180 / Math.PI, A),
  atan: ([x]) => Q(Math.atan(plain(x, 'atan')) * 180 / Math.PI, A),
  atan2: ([y, x]) => { same([y, x], 'atan2'); return Q(Math.atan2(y.v, x.v) * 180 / Math.PI, A); },
  hypot: xs => Q(Math.hypot(...xs.map(x => x.v)), same(xs, 'hypot')),
  pow: ([x, n]) => { const k = plain(n, 'the power'); return Q(Math.pow(x.v, k), x.d.map(e => e * k)); },
};
const ARITY = { sqrt: 1, abs: 1, floor: 1, ceil: 1, sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, atan2: 2, pow: 2 };
// resolve(table, name) gives the quantity of a referenced cell, or throws
function evaluate(ast, resolve) {
  switch (ast.t) {
    case 'num': return Q(ast.v, ast.d);
    case 'ref': return resolve(ast.table, ast.name);
    case 'neg': { const a = evaluate(ast.a, resolve); return Q(-a.v, a.d); }
    case 'call': {
      const n = ARITY[ast.f];
      if (n && ast.args.length !== n) fail(`${ast.f} takes ${n} value${n > 1 ? 's' : ''}`);
      if (!ast.args.length) fail(`${ast.f} needs a value`);
      return FUNCS[ast.f](ast.args.map(x => evaluate(x, resolve)));
    }
    case 'bin': {
      const a = evaluate(ast.a, resolve), b = evaluate(ast.b, resolve);
      switch (ast.op) {
        case '+': case '-':
          if (!sameDim(a.d, b.d)) fail(`can't ${ast.op === '+' ? 'add' : 'subtract'} ${dimName(b.d)} ${ast.op === '+' ? 'to' : 'from'} ${dimName(a.d)}`);
          return Q(ast.op === '+' ? a.v + b.v : a.v - b.v, a.d);
        case '*': return Q(a.v * b.v, a.d.map((e, k) => e + b.d[k]));
        case '/': if (b.v === 0) fail('division by zero'); return Q(a.v / b.v, a.d.map((e, k) => e - b.d[k]));
        case '%': if (!sameDim(a.d, b.d)) fail('% needs values of one kind'); if (b.v === 0) fail('division by zero'); return Q(a.v - b.v * Math.floor(a.v / b.v), a.d);
        case '^': { const k = plain(b, 'a power'); return Q(Math.pow(a.v, k), a.d.map(e => e * k)); }
      }
    }
  }
  fail('the formula is not understood');
}
// a formula with no references, e.g. "2 in + 3 mm"
function calc(src) { return evaluate(parse(src), (t, n) => fail(`there is no value called “${t ? t + '.' : ''}${n}”`)); }

/* =================== tables and workbooks =================== */
// A workbook holds every table that formulas can see. Cells are worked out on demand and remembered; a cell
// met again while it is still being worked out closes a loop, and every cell on that loop gets the error.
const aliasOf = name => { let s = String(name || 'Params').trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, ''); if (!s) s = 'Params'; if (/^\d/.test(s)) s = 'T' + s; if (RESERVED.has(s)) s += '_'; return s; };
function checkName(name) {
  if (!NAME_RE.test(name)) return 'A name starts with a letter and uses only letters, digits and _.';
  if (RESERVED.has(name) || FUNCS[name]) return `“${name}” is a unit or a function, so it can't be a name.`;
  return '';
}
class Workbook {
  constructor(tables) {
    this.tables = new Map();
    for (const t of tables || []) if (t && t.alias) this.tables.set(t.alias, t);
    this.memo = new Map(); this.stack = [];
  }
  cell(alias, name) { const t = this.tables.get(alias); return t ? (t.cells || []).find(c => c.name === name) : null; }
  // the quantity of one cell in base units; throws ParamError
  value(alias, name) {
    const key = alias + '.' + name;
    if (this.memo.has(key)) { const r = this.memo.get(key); if (r.error) fail(r.error); return r.q; }
    const at = this.stack.indexOf(key);
    if (at >= 0) {
      const loop = this.stack.slice(at).concat(key), msg = `circular reference: ${loop.join(' → ')}`;
      for (const k of loop) this.memo.set(k, { error: msg, circular: true });
      fail(msg);
    }
    if (!this.tables.has(alias)) fail(`there is no table called “${alias}”`);
    const c = this.cell(alias, name);
    if (!c) fail(`there is no value called “${name}” in ${alias}`);
    this.stack.push(key);
    let r;
    try {
      let q = evaluate(parse(c.expr), (t, n) => {
        const ta = t || alias;
        if (!this.tables.has(ta)) fail(`there is no table called “${ta}”`);
        if (!this.cell(ta, n)) fail(t ? `there is no value called “${n}” in ${ta}` : `there is no value called “${n}”`);
        try { return this.value(ta, n); }
        catch (e) { if (!(e instanceof ParamError) || /^circular/.test(e.message)) throw e; fail(`${t ? ta + '.' : ''}${n} has an error`); }
      });
      const u = UNITS[c.unit];
      if (u) {
        if (isNone(q.d)) q = Q(q.v * u.f, u.d);
        else if (!sameDim(q.d, u.d)) fail(`the formula gives ${dimName(q.d)} but the cell is in ${c.unit}`);
      }
      if (!Number.isFinite(q.v)) fail('the result is not a number');
      r = { q };
    } catch (e) {
      if (!(e instanceof ParamError)) throw e;
      const prev = this.memo.get(key);
      r = prev && prev.circular ? prev : { error: e.message };
    }
    this.stack.pop();
    if (!this.memo.has(key) || !this.memo.get(key).circular) this.memo.set(key, r);
    if (r.error) fail(r.error);
    return r.q;
  }
  // every cell of one table: { name, unit, v (base units), shown (in the cell's unit), text, error }
  results(alias) {
    const t = this.tables.get(alias); if (!t) return [];
    return (t.cells || []).map(c => {
      try { const q = this.value(alias, c.name); return { name: c.name, unit: c.unit || '', v: q.v, d: q.d, shown: show(q, c.unit), text: format(q, c.unit) }; }
      catch (e) { if (!(e instanceof ParamError)) throw e; return { name: c.name, unit: c.unit || '', error: e.message }; }
    });
  }
  // a formula typed in a number field outside any table, e.g. "=Params.Width/2"; `want` is the field's kind
  field(raw, want = 'length', alias = null) {
    const q = evaluate(parse(raw), (t, n) => {
      if (!t && !alias) fail(`write the table name too, like Params.${n}`);
      return this.value(t || alias, n);
    });
    return toField(q, want);
  }
}
const WANT = { length: L, angle: A, mass: M, number: N0 };
function toField(q, want) {
  const d = WANT[want] || N0;
  if (isNone(q.d) || sameDim(q.d, d)) return q.v;
  fail(`this field needs ${dimName(d)}, and the formula gives ${dimName(q.d)}`);
}
const show = (q, unit) => { const u = UNITS[unit]; return u && sameDim(u.d, q.d) ? q.v / u.f : q.v; };
const num = (v, dp = 4) => { const r = Math.round(v * Math.pow(10, dp)) / Math.pow(10, dp); return (Object.is(r, -0) ? 0 : r).toString(); };
function format(q, unit) {
  const u = UNITS[unit];
  if (u && sameDim(u.d, q.d)) return `${num(q.v / u.f)}${u.label === '°' ? '°' : ' ' + u.label}`;
  if (isNone(q.d)) return num(q.v);
  if (sameDim(q.d, L)) return `${num(q.v)} mm`; if (sameDim(q.d, A)) return `${num(q.v)}°`; if (sameDim(q.d, M)) return `${num(q.v)} kg`;
  if (sameDim(q.d, [2, 0, 0])) return `${num(q.v)} mm²`; if (sameDim(q.d, [3, 0, 0])) return `${num(q.v)} mm³`;
  return `${num(q.v)} (${dimName(q.d).replace(/^a quantity in /, '')})`;
}
// rename a cell in every formula of the workbook's tables (own table: bare name; others: Alias.name)
function renameRefs(tables, alias, from, to) {
  const out = [];
  for (const t of tables) for (const c of t.cells || []) {
    let changed = false, e = c.expr;
    const own = t.alias === alias;
    e = e.replace(/([A-Za-z_][A-Za-z0-9_]*)(\s*\.\s*)?([A-Za-z_][A-Za-z0-9_]*)?/g, (m, a, dot, b, at, s) => {
      if (at > 0 && /[0-9.A-Za-z_]/.test(s[at - 1])) return m; // inside a number like 1e5 or after a dot
      if (dot && b) { if (a === alias && b === from) { changed = true; return `${a}${dot}${to}`; } return m; }
      if (own && a === from && !UNITS[a] && !FUNCS[a]) { changed = true; return to + (dot || '') + (b || ''); }
      return m;
    });
    if (changed) { c.expr = e; out.push(`${t.alias}.${c.name}`); }
  }
  return out;
}

/* =================== the workspace: tables stored in localStorage =================== */
// planform.html keeps a registry of documents; each table's data is at KEY + id. Any page can read them.
const KEY = 'planform-params-v1-doc-', REG = 'planform-docs';
function storedTables(storage) {
  const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null); if (!st) return [];
  let docs = []; try { docs = JSON.parse(st.getItem(REG)) || []; } catch (_) {}
  const out = [];
  for (const d of docs) if (d && d.kind === 'params') {
    try { const t = JSON.parse(st.getItem(KEY + d.id)); if (t && Array.isArray(t.cells)) out.push({ id: d.id, docName: d.name, alias: t.alias || aliasOf(d.name), cells: t.cells }); }
    catch (_) {}
  }
  return out;
}
// a configuration (planform-config.js) can set some cells' formulas for this page: { 'Params.Width': '800 mm' }
let cached = null, overrides = {};
function withOverrides(tables, values) {
  const v = values || {};
  return tables.map(t => Object.assign({}, t, { cells: (t.cells || []).map(c => { const k = `${t.alias}.${c.name}`; return k in v ? Object.assign({}, c, { expr: String(v[k]) }) : c; }) }));
}
function setOverrides(values) { overrides = Object.assign({}, values || {}); cached = null; }
function workbook(storage) { if (!cached || storage) { const wb = new Workbook(withOverrides(storedTables(storage), overrides)); if (storage) return wb; cached = wb; } return cached; }
const invalidate = () => { cached = null; };
// does this raw field text use a table? "=Params.Width" and "Params.Width*2" both do
const isBound = raw => /^\s*=/.test(String(raw)) || /[A-Za-z_][A-Za-z0-9_]*\s*\.\s*[A-Za-z_]/.test(String(raw));
// value of a bound field in base units (mm, degrees, kg), or throws an Error with a readable message
function evalField(raw, want = 'length') { return workbook().field(raw, want); }
// cb() runs when any table (or the list of tables) changes in another page of the workspace
function watch(cb) {
  if (typeof window === 'undefined') return () => {};
  // the registry changes whenever any document is saved; only a table added, removed or renamed matters here
  const sig = v => { try { return JSON.stringify((JSON.parse(v) || []).filter(d => d && d.kind === 'params').map(d => [d.id, d.name])); } catch (_) { return ''; } };
  let last = sig(localStorage.getItem(REG));
  const f = e => {
    if (e.key === REG) { const s = sig(e.newValue); if (s === last) return; last = s; }
    else if (e.key && !e.key.startsWith(KEY)) return;
    invalidate(); cb();
  };
  window.addEventListener('storage', f); return () => window.removeEventListener('storage', f);
}
// value of Table.Cell in base units, for pages with their own formula evaluators
function lookup(table, name) { return workbook().value(table, name).v; }

/* =================== global variables: tables driving parts, assembly mates and drawing notes =================== */
// Tables are workspace-wide, so one table can drive any number of parts, assemblies and drawings. Each user keeps
// its formulas in an `ex` map next to the values they set ({ length: '=Params.Plate_t' }); these helpers work the
// values out again, so a changed table shows everywhere the next time the page rebuilds (see watch()).
const ANGLE_KEYS = new Set(['angle', 'twist', 'start']), NUMBER_KEYS = new Set(['count', 'turns', 'seg']);
const errText = e => (e && e.message) || String(e);
// Part Design (planform-body.js): feature fields f.ex[key], 'origin-<k>' for one coordinate, and sketch
// dimensions as 'dim:<cid>'. Returns a driven copy of the body and the fields that could not be worked out.
function driveBody(body, wb = workbook()) {
  const out = JSON.parse(JSON.stringify(body)), errors = [];
  for (const f of out.features || []) for (const [key, raw] of Object.entries(f.ex || {})) {
    try {
      if (key.startsWith('dim:')) {
        const c = ((f.sk && f.sk.cons) || []).find(k => String(k.cid) === key.slice(4)); if (!c) continue;
        c.v = wb.field(raw, c.t === 'angle' ? 'angle' : 'length');
      } else if (/^(origin|xyz)-\d$/.test(key)) { const [k, i] = key.split('-'); f[k] = (f[k] || [0, 0, 0]).slice(); f[k][+i] = wb.field(raw, 'length'); }
      else f[key] = wb.field(raw, ANGLE_KEYS.has(key) ? 'angle' : NUMBER_KEYS.has(key) ? 'number' : 'length');
    } catch (e) { errors.push({ fid: f.id, name: f.name, key, raw, error: errText(e) }); }
  }
  return { body: out, errors };
}
// Planform Assembly: m.ex = { value | min | max: formula } on a mate; angle mates take angles, gear mates a plain
// ratio, the rest lengths. Sets the values in place; returns how many changed and what failed.
const MATE_ANGLE = new Set(['angle', 'limitAngle']), MATE_NUMBER = new Set(['gear', 'rack', 'screw']);
function driveMates(mates, wb = workbook()) {
  let changed = 0; const errors = [];
  for (const m of mates || []) for (const [key, raw] of Object.entries(m.ex || {})) {
    try { const v = wb.field(raw, MATE_ANGLE.has(m.type) ? 'angle' : MATE_NUMBER.has(m.type) ? 'number' : 'length'); if (m[key] !== v) { m[key] = v; changed++; } }
    catch (e) { errors.push({ id: m.id, key, raw, error: errText(e) }); }
  }
  return { changed, errors };
}
// drawing notes: {Params.Width} (or any formula in braces, {Params.Width/2}) becomes its value with its unit;
// a table cell's own unit is used when the braces hold one cell. A formula that fails shows as {?formula}.
function fillNotes(text, wb = workbook()) {
  return String(text).replace(/\{([^{}]+)\}/g, (m, src) => {
    if (!/[A-Za-z_][A-Za-z0-9_]*\s*\.\s*[A-Za-z_]/.test(src)) return m;
    try {
      const one = /^\s*=?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(src);
      if (one) { const c = wb.cell(one[1], one[2]); return format(wb.value(one[1], one[2]), c ? c.unit : ''); }
      return format(evaluate(parse(src), (t, n) => { if (!t) fail(`write the table name too, like Params.${n}`); return wb.value(t, n); }), '');
    } catch (_) { return `{?${src.trim()}}`; }
  });
}

return { UNITS, CELL_UNITS, ParamError, tokenize, parse, refs, evaluate, calc, Workbook, aliasOf, checkName, format, show, toField, dimName,
  renameRefs, KEY, storedTables, withOverrides, setOverrides, workbook, invalidate, isBound, evalField, watch, lookup, FUNCS,
  driveBody, driveMates, fillNotes };
});
