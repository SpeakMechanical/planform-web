// Planform SCAD: an OpenSCAD-compatible language for Planform 3D.
// run(source, options) parses and evaluates a script and returns a closed triangle soup (mm, outward winding),
// the echo output and any errors with line numbers. No dependencies: Planform 3D loads it as window.PlanformSCAD,
// and node's test runner loads it with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSCAD = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

class ScadError extends Error {
  constructor(msg, at) { super(msg); this.line = at && at.line; this.col = at && at.col; }
}
const LIMITS = { depth: 3000, loop: 1000000, polys: 400000 };

/* =================================== lexer =================================== */
const KEYWORDS = new Set(['module', 'function', 'if', 'else', 'for', 'let', 'each', 'include', 'use', 'true', 'false', 'undef']);
function lex(src) {
  const toks = []; let i = 0, line = 1, col = 1;
  const adv = n => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
  while (i < src.length) {
    const c = src[i], at = { line, col };
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '﻿') { adv(1); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') adv(1); continue; }
    if (c === '/' && src[i + 1] === '*') {
      adv(2); while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) adv(1);
      if (i >= src.length) throw new ScadError('A /* comment is never closed with */', at);
      adv(2); continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 80));
      toks.push({ t: 'num', v: parseFloat(m[0]), ...at }); adv(m[0].length); continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[$A-Za-z_][A-Za-z_0-9]*/.exec(src.slice(i, i + 256));
      const w = m[0]; toks.push({ t: KEYWORDS.has(w) ? w : 'id', v: w, ...at }); adv(w.length); continue;
    }
    if (c === '"') {
      adv(1); let s = '';
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') {
          const e = src[i + 1];
          if (e === 'n') s += '\n'; else if (e === 't') s += '\t'; else if (e === 'r') s += '\r';
          else if (e === 'x') { s += String.fromCharCode(parseInt(src.substr(i + 2, 2), 16)); adv(2); }
          else if (e === 'u') { s += String.fromCodePoint(parseInt(src.substr(i + 2, 4), 16)); adv(4); }
          else if (e === 'U') { s += String.fromCodePoint(parseInt(src.substr(i + 2, 6), 16)); adv(6); }
          else s += e;
          adv(2);
        } else { s += src[i]; adv(1); }
      }
      if (i >= src.length) throw new ScadError('A string is never closed with "', at);
      adv(1); toks.push({ t: 'str', v: s, ...at }); continue;
    }
    const prev = toks[toks.length - 1];
    if (c === '<' && prev && (prev.t === 'include' || prev.t === 'use')) {
      const end = src.indexOf('>', i); if (end < 0) throw new ScadError('The file name after include is not closed with >', at);
      toks.push({ t: 'path', v: src.slice(i + 1, end), ...at }); adv(end - i + 1); continue;
    }
    const two = src.substr(i, 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) { toks.push({ t: two, ...at }); adv(2); continue; }
    if ('+-*/%^!<>?:=()[]{},;.#'.includes(c)) { toks.push({ t: c, ...at }); adv(1); continue; }
    throw new ScadError(`Unexpected character "${c}"`, at);
  }
  toks.push({ t: 'eof', line, col });
  return toks;
}

/* =================================== parser =================================== */
function parse(src) {
  const toks = lex(src); let p = 0;
  const peek = (k = 0) => toks[p + k], next = () => toks[p++];
  const is = (t, k = 0) => toks[p + k].t === t;
  const at = () => ({ line: toks[p].line, col: toks[p].col });
  const what = t => t.t === 'eof' ? 'the end of the file' : t.t === 'id' ? `"${t.v}"` : t.t === 'num' ? `the number ${t.v}` : t.t === 'str' ? 'a string' : `"${t.t}"`;
  const expect = (t, hint) => { if (!is(t)) throw new ScadError(`Expected "${t}"${hint ? ' ' + hint : ''} but found ${what(peek())}`, at()); return next(); };
  const accept = t => { if (is(t)) { p++; return true; } return false; };

  function program() { const body = []; while (!is('eof')) body.push(statement()); return { type: 'block', body }; }
  function statement() {
    const a = at(), t = peek();
    if (accept(';')) return { type: 'empty' };
    if (t.t === '{') { next(); const body = []; while (!is('}')) { if (is('eof')) throw new ScadError('A { block is never closed with }', a); body.push(statement()); } next(); return { type: 'block', body, ...a }; }
    if (t.t === 'module') { next(); const name = expect('id', 'for the module name').v; const params = paramList(); return { type: 'moddef', name, params, body: statement(), ...a }; }
    if (t.t === 'function') {
      next(); const name = expect('id', 'for the function name').v; const params = paramList(); expect('=', 'after the function parameters');
      const body = expr(); expect(';', 'at the end of the function'); return { type: 'fundef', name, params, body, ...a };
    }
    if (t.t === 'include' || t.t === 'use') { next(); const path = expect('path', '<file name>').v; return { type: t.t, path, ...a }; }
    if (t.t === 'id' && is('=', 1)) { next(); next(); const e = expr(); expect(';', `after the value of ${t.v}`); return { type: 'assign', name: t.v, expr: e, ...a }; }
    return instantiation();
  }
  function instantiation() {
    const a = at(), mods = [];
    while (['!', '#', '%', '*'].includes(peek().t)) mods.push(next().t);
    let node;
    if (accept('if')) {
      expect('('); const cond = expr(); expect(')', 'after the if condition');
      const then = statement(); let els = null; if (accept('else')) els = statement();
      node = { type: 'if', cond, then, els, ...a };
    } else if (is('for') || (is('id') && peek().v === 'intersection_for')) {
      const inter = next().t !== 'for'; expect('('); const assigns = assignList(); expect(')', 'after the for loop variables');
      node = { type: 'for', assigns, body: statement(), inter, ...a };
    } else if (accept('let')) {
      expect('('); const assigns = assignList(); expect(')'); node = { type: 'letstmt', assigns, body: statement(), ...a };
    } else if (is('id')) {
      const name = next().v; expect('(', `after the module name ${name}`); const args = argList();
      node = { type: 'inst', name, args, child: accept(';') ? null : statement(), ...a };
    } else throw new ScadError(`Expected a statement but found ${what(peek())}`, a);
    node.mods = mods; return node;
  }
  function paramList() {
    expect('('); const out = [];
    while (!is(')')) { const name = expect('id', 'for a parameter name').v; out.push({ name, def: accept('=') ? expr() : null }); if (!accept(',')) break; }
    expect(')', 'to close the parameter list'); return out;
  }
  function argList() { // after '('
    const out = [];
    while (!is(')')) {
      if (is('id') && is('=', 1)) { const name = next().v; next(); out.push({ name, expr: expr() }); } else out.push({ name: null, expr: expr() });
      if (!accept(',')) break;
    }
    expect(')', 'to close the argument list'); return out;
  }
  function assignList() {
    const out = [];
    while (is('id')) { const name = next().v; expect('=', `after ${name}`); out.push({ name, expr: expr() }); if (!accept(',')) break; }
    return out;
  }
  // expressions
  function expr() {
    const a = at();
    if (is('function') && is('(', 1)) { next(); const params = paramList(); return { type: 'lambda', params, body: expr(), ...a }; }
    if (is('let') && is('(', 1)) { next(); expect('('); const assigns = assignList(); expect(')'); return { type: 'letexpr', assigns, body: expr(), ...a }; }
    if (is('id') && (peek().v === 'assert' || peek().v === 'echo') && is('(', 1)) {
      const kind = next().v; next(); const args = argList(); const body = startsExpr() ? expr() : null;
      return { type: kind + 'expr', args, body, ...a };
    }
    return ternary();
  }
  function startsExpr() { return ['num', 'str', 'id', 'true', 'false', 'undef', '(', '[', '!', '-', '+', 'let', 'function'].includes(peek().t); }
  function ternary() {
    const a = at(), c = logicOr();
    if (accept('?')) { const t = expr(); expect(':', 'in the ? : expression'); return { type: 'ternary', c, t, f: expr(), ...a }; }
    return c;
  }
  const binLevel = (ops, nextFn) => () => {
    let l = nextFn();
    while (ops.includes(peek().t)) { const a = at(), op = next().t; l = { type: 'bin', op, l, r: nextFn(), ...a }; }
    return l;
  };
  const mult = binLevel(['*', '/', '%'], unary), add = binLevel(['+', '-'], mult), cmp = binLevel(['<', '<=', '>', '>='], add);
  const eq = binLevel(['==', '!='], cmp), logicAnd = binLevel(['&&'], eq), logicOr = binLevel(['||'], logicAnd);
  function unary() { const a = at(); if (['!', '-', '+'].includes(peek().t)) { const op = next().t; return { type: 'un', op, e: unary(), ...a }; } return power(); }
  function power() { const a = at(), b = postfix(); if (accept('^')) return { type: 'bin', op: '^', l: b, r: unary(), ...a }; return b; }
  function postfix() {
    let e = primary();
    for (;;) {
      const a = at();
      if (accept('(')) e = { type: 'call', fn: e, args: argList(), ...a };
      else if (accept('[')) { const i = expr(); expect(']', 'to close the index'); e = { type: 'index', e, i, ...a }; }
      else if (accept('.')) { const m = expect('id', 'after "."').v; e = { type: 'member', e, m, ...a }; }
      else return e;
    }
  }
  function primary() {
    const a = at(), t = next();
    switch (t.t) {
      case 'num': return { type: 'lit', v: t.v };
      case 'str': return { type: 'lit', v: t.v };
      case 'true': return { type: 'lit', v: true };
      case 'false': return { type: 'lit', v: false };
      case 'undef': return { type: 'lit', v: undefined };
      case 'id': return { type: 'var', name: t.v, ...a };
      case '(': { const e = expr(); expect(')', 'to close the bracket'); return e; }
      case '[': return vector(a);
    }
    throw new ScadError(`Expected a value but found ${what(t)}`, a);
  }
  function vector(a) {
    if (accept(']')) return { type: 'vec', items: [], ...a };
    const first = listItem();
    if (accept(':')) { // range [a:b] or [a:step:b]
      const second = expr(); let r;
      if (accept(':')) r = { type: 'range', start: first, step: second, end: expr(), ...a }; else r = { type: 'range', start: first, step: null, end: second, ...a };
      expect(']', 'to close the range'); return r;
    }
    const items = [first];
    while (accept(',')) { if (is(']')) break; items.push(listItem()); }
    expect(']', 'to close the list'); return { type: 'vec', items, ...a };
  }
  function listItem() {
    const a = at();
    if (accept('for')) {
      expect('('); const init = assignList();
      if (accept(';')) { // C-style: for (i = 0; i < n; i = i + 1)
        const cond = expr(); expect(';'); const update = assignList(); expect(')');
        return { type: 'lcfor3', init, cond, update, body: listItem(), ...a };
      }
      expect(')', 'after the for variables'); return { type: 'lcfor', assigns: init, body: listItem(), ...a };
    }
    if (is('if') && is('(', 1)) { next(); next(); const c = expr(); expect(')'); const t = listItem(); return { type: 'lcif', c, t, f: accept('else') ? listItem() : null, ...a }; }
    if (is('let') && is('(', 1)) { next(); next(); const assigns = assignList(); expect(')'); return { type: 'lclet', assigns, body: listItem(), ...a }; }
    if (accept('each')) return { type: 'lceach', e: listItem(), ...a };
    if (is('(') && (is('for', 1) || is('if', 1) || is('each', 1))) { next(); const e = listItem(); expect(')'); return e; }
    return expr();
  }
  return program();
}

/* =================================== values =================================== */
const isList = v => Array.isArray(v);
class Range { constructor(s, st, e) { this.s = s; this.st = st; this.e = e; } }
class Fn { constructor(params, body, env) { this.params = params; this.body = body; this.env = env; } }
function truthy(v) {
  if (v === undefined || v === false) return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string' || isList(v)) return v.length > 0;
  return true;
}
function rangeItems(r, warn) {
  const { s, st, e } = r; if (![s, st, e].every(Number.isFinite)) return [];
  if (st === 0 || (st > 0 && e < s) || (st < 0 && e > s)) { if (warn && st !== 0 && s !== e) warn('This range goes the wrong way, so it is empty. Swap its ends.'); return []; }
  const n = Math.floor((e - s) / st + 1e-9) + 1; if (n > LIMITS.loop) throw new ScadError('A range has more than a million steps');
  return Array.from({ length: n }, (_, i) => s + i * st);
}
const iterOf = (v, warn) => v instanceof Range ? rangeItems(v, warn) : isList(v) ? v : typeof v === 'string' ? [...v] : v === undefined ? [] : [v];
function fmtNum(n) {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'nan' : n > 0 ? 'inf' : '-inf';
  if (Object.is(n, -0)) n = 0;
  let s = Number(n.toPrecision(6)).toString();
  if (/e/.test(s)) s = s.replace(/e\+?/, 'e+').replace('e+-', 'e-');
  return s;
}
function show(v, quote = true) {
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return fmtNum(v);
  if (typeof v === 'string') return quote ? JSON.stringify(v) : v;
  if (typeof v === 'boolean') return String(v);
  if (isList(v)) return '[' + v.map(x => show(x)).join(', ') + ']';
  if (v instanceof Range) return `[${fmtNum(v.s)} : ${fmtNum(v.st)} : ${fmtNum(v.e)}]`;
  if (v instanceof Fn) return 'function(' + v.params.map(p => p.name).join(', ') + ')';
  return String(v);
}
function equal(a, b) {
  if (isList(a) && isList(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (a instanceof Range && b instanceof Range) return a.s === b.s && a.st === b.st && a.e === b.e;
  return a === b;
}
const num = v => typeof v === 'number';
const isVecN = v => isList(v) && v.every(num);
function arith(op, a, b) {
  if (num(a) && num(b)) {
    switch (op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; case '^': return Math.pow(a, b); }
  }
  if (op === '+' || op === '-') {
    if (isList(a) && isList(b)) { if (a.length !== b.length) return undefined; return a.map((x, i) => arith(op, x, b[i])); }
    return undefined;
  }
  if (op === '*') {
    if (num(a) && isList(b)) return b.map(x => arith('*', a, x));
    if (isList(a) && num(b)) return a.map(x => arith('*', x, b));
    if (isList(a) && isList(b)) {
      const am = a.length && a.every(isList), bm = b.length && b.every(isList);
      if (!am && !bm) { if (a.length !== b.length || !isVecN(a) || !isVecN(b)) return undefined; return a.reduce((s, x, i) => s + x * b[i], 0); }
      if (am && !bm) { if (!a.every(r => r.length === b.length)) return undefined; return a.map(r => r.reduce((s, x, i) => s + x * b[i], 0)); }
      if (!am && bm) { if (b.length !== a.length) return undefined; return b[0].map((_, j) => a.reduce((s, x, i) => s + x * b[i][j], 0)); }
      if (!a.every(r => r.length === b.length)) return undefined;
      return a.map(r => b[0].map((_, j) => r.reduce((s, x, i) => s + x * b[i][j], 0)));
    }
  }
  if (op === '/' && isList(a) && num(b)) return a.map(x => arith('/', x, b));
  if (op === '/' && num(a) && isList(b)) return b.map(x => arith('/', a, x));
  return undefined;
}

/* =================================== geometry: matrices =================================== */
const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mmul(a, b) { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c]; o[r * 4 + c] = s; } return o; }
const det3 = m => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
const apply = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
const isIdentity = m => m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-15);
// degrees, exact at multiples of 90° like OpenSCAD
function sind(d) { const m = ((d % 360) + 360) % 360; if (m === 0 || m === 180) return 0; if (m === 90) return 1; if (m === 270) return -1; if (m === 30 || m === 150) return 0.5; if (m === 210 || m === 330) return -0.5; return Math.sin(d * Math.PI / 180); }
function cosd(d) { return sind(d + 90); }
function rotXYZ(a) {
  const [x, y, z] = a, cx = cosd(x), sx = sind(x), cy = cosd(y), sy = sind(y), cz = cosd(z), sz = sind(z);
  const Rx = [1, 0, 0, 0, 0, cx, -sx, 0, 0, sx, cx, 0, 0, 0, 0, 1], Ry = [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1], Rz = [cz, -sz, 0, 0, sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return mmul(Rz, mmul(Ry, Rx));
}
function rotAxis(a, v) {
  const L = Math.hypot(v[0], v[1], v[2]); if (!L) return I4();
  const [x, y, z] = v.map(c => c / L), c = cosd(a), s = sind(a), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0, t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0, t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0, 0, 0, 0, 1];
}

/* =================================== geometry: CSG (BSP, after csg.js) =================================== */
const EPS = 1e-5;
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function planeOf(vs) {
  // Newell's method: robust for any planar polygon
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < vs.length; i++) { const a = vs[i], b = vs[(i + 1) % vs.length]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); }
  const L = Math.hypot(nx, ny, nz); if (L < 1e-14) return null;
  const n = [nx / L, ny / L, nz / L]; return { n, w: vdot(n, vs[0]) };
}
class Poly {
  constructor(vs, pl) { this.vs = vs; this.pl = pl || planeOf(vs); this.keep = false; }
  clone() { const q = new Poly(this.vs.map(v => v.slice()), { n: this.pl.n.slice(), w: this.pl.w }); q.keep = this.keep; return q; }
  flip() { this.vs.reverse(); this.pl = { n: this.pl.n.map(x => -x), w: -this.pl.w }; }
}
function splitPoly(pl, poly, cf, cb, f, b) {
  let pt = 0; const types = [];
  for (const v of poly.vs) { const t = vdot(pl.n, v) - pl.w, ty = t < -EPS ? 2 : t > EPS ? 1 : 0; pt |= ty; types.push(ty); }
  if (pt === 0) (vdot(pl.n, poly.pl.n) > 0 ? cf : cb).push(poly);
  else if (pt === 1) f.push(poly);
  else if (pt === 2) b.push(poly);
  else {
    const F = [], B = [], m = poly.vs.length;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m, ti = types[i], tj = types[j], vi = poly.vs[i], vj = poly.vs[j];
      if (ti !== 2) F.push(vi);
      if (ti !== 1) B.push(ti !== 2 ? vi.slice() : vi);
      if ((ti | tj) === 3) { const t = (pl.w - vdot(pl.n, vi)) / vdot(pl.n, vsub(vj, vi)), v = vlerp(vi, vj, t); F.push(v); B.push(v.slice()); }
    }
    if (F.length >= 3) { const q = new Poly(F, poly.pl); q.keep = poly.keep; f.push(q); }
    if (B.length >= 3) { const q = new Poly(B, poly.pl); q.keep = poly.keep; b.push(q); }
  }
}
function pickPlane(polys) {
  const n = polys.length; if (n < 12) return polys[0].pl;
  const K = 12, step = Math.max(1, Math.floor(n / K)), sample = Math.max(1, Math.floor(n / 250));
  let best = polys[0].pl, bestScore = Infinity;
  for (let i = 0, tried = 0; i < n && tried < K; i += step, tried++) {
    const pl = polys[i].pl; let span = 0, f = 0, b = 0;
    for (let j = 0; j < n; j += sample) {
      let pos = false, neg = false;
      for (const v of polys[j].vs) { const t = vdot(pl.n, v) - pl.w; if (t > EPS) pos = true; else if (t < -EPS) neg = true; }
      if (pos && neg) span++; else if (pos) f++; else if (neg) b++;
    }
    const score = span * 6 + Math.abs(f - b); if (score < bestScore) { bestScore = score; best = pl; }
  }
  return best;
}
class Node {
  constructor(polys) { this.pl = null; this.f = null; this.b = null; this.polys = []; if (polys) this.build(polys); }
  invert() { for (const p of this.polys) p.flip(); if (this.pl) this.pl = { n: this.pl.n.map(x => -x), w: -this.pl.w }; if (this.f) this.f.invert(); if (this.b) this.b.invert(); const t = this.f; this.f = this.b; this.b = t; }
  clip(polys) {
    if (!this.pl) return polys.slice();
    let f = [], b = []; for (const p of polys) splitPoly(this.pl, p, f, b, f, b);
    if (this.f) f = this.f.clip(f); b = this.b ? this.b.clip(b) : [];
    return f.concat(b);
  }
  clipTo(n) { const keep = this.polys.filter(p => p.keep); this.polys = keep.concat(n.clip(this.polys.filter(p => !p.keep))); if (this.f) this.f.clipTo(n); if (this.b) this.b.clipTo(n); }
  all() { let o = this.polys.slice(); if (this.f) o = o.concat(this.f.all()); if (this.b) o = o.concat(this.b.all()); return o; }
  build(polys) {
    if (!polys.length) return;
    if (!this.pl) this.pl = pickPlane(polys);
    const f = [], b = []; for (const p of polys) splitPoly(this.pl, p, this.polys, this.polys, f, b);
    if (f.length) { if (!this.f) this.f = new Node(); this.f.build(f); }
    if (b.length) { if (!this.b) this.b = new Node(); this.b.build(b); }
  }
}
function boxOf(L) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of L) for (const v of p.vs) for (let k = 0; k < 3; k++) { if (v[k] < b[k]) b[k] = v[k]; if (v[k] > b[k + 3]) b[k + 3] = v[k]; }
  return b;
}
function outside(p, b) {
  const e = 1e-4;
  for (let k = 0; k < 3; k++) {
    let lo = Infinity, hi = -Infinity; for (const v of p.vs) { if (v[k] < lo) lo = v[k]; if (v[k] > hi) hi = v[k]; }
    if (hi < b[k] - e || lo > b[k + 3] + e) return true;
  }
  return false;
}
const overlaps = (a, b) => [0, 1, 2].every(k => a[k] <= b[k + 3] + 1e-4 && b[k] <= a[k + 3] + 1e-4);
const tag = (L, box) => L.map(p => { const q = p.clone(); q.keep = outside(q, box); return q; });
const untag = L => { for (const p of L) p.keep = false; return L; };
function csgUnion(A, B) {
  if (!A.length) return B; if (!B.length) return A;
  const ba = boxOf(A), bb = boxOf(B);
  if (!overlaps(ba, bb)) return A.concat(B);
  const a = new Node(tag(A, bb)), b = new Node(tag(B, ba));
  a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); return untag(a.all());
}
function csgSubtract(A, B) {
  if (!A.length || !B.length) return A;
  const ba = boxOf(A), bb = boxOf(B);
  if (!overlaps(ba, bb)) return A;
  const a = new Node(tag(A, bb)), b = new Node(B.filter(p => !outside(p, ba)).map(p => p.clone()));
  a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert(); return untag(a.all());
}
function csgIntersect(A, B) {
  if (!A.length || !B.length) return [];
  const ba = boxOf(A), bb = boxOf(B);
  if (!overlaps(ba, bb)) return [];
  const a = new Node(A.filter(p => !outside(p, bb)).map(p => p.clone())), b = new Node(B.filter(p => !outside(p, ba)).map(p => p.clone()));
  a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); a.build(b.all()); a.invert(); return untag(a.all());
}
function polysFromFaces(faces) { const out = []; for (const f of faces) { if (f.length < 3) continue; const pl = planeOf(f); if (pl) out.push(new Poly(f, pl)); } return out; }
function transformPolys(L, m) {
  if (isIdentity(m)) return L;
  const flip = det3(m) < 0, out = [];
  for (const p of L) { let vs = p.vs.map(v => apply(m, v[0], v[1], v[2])); if (flip) vs = vs.reverse(); const pl = planeOf(vs); if (pl) out.push(new Poly(vs, pl)); }
  return out;
}
function toSoup(L) {
  const out = [];
  for (const p of L) for (let i = 1; i < p.vs.length - 1; i++) out.push(...p.vs[0], ...p.vs[i], ...p.vs[i + 1]);
  return out;
}
function soupVolume(P) {
  let v = 0;
  for (let i = 0; i < P.length; i += 9) v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  return v / 6;
}

/* =================================== geometry: 2D helpers =================================== */
const area2 = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function cleanRing(r) {
  const out = [];
  for (const p of r) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) out.push(p); }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-9) out.pop();
  return out;
}
// ear clipping for a simple polygon (counter-clockwise); returns index triples
function triangulate(r) {
  const n = r.length; if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i), out = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const same = (p, q) => p[0] === q[0] && p[1] === q[1];
  const inTri = (p, a, b, c) => !same(p, a) && !same(p, b) && !same(p, c) && cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = r[i0], b = r[i1], c = r[i2];
      if (cross(a, b, c) <= 1e-14) continue;
      let ear = true;
      for (const j of idx) { if (j === i0 || j === i1 || j === i2) continue; if (inTri(r[j], a, b, c)) { ear = false; break; } }
      if (!ear) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) { // degenerate leftovers: fan the rest
      for (let k = 1; k < idx.length - 1; k++) out.push([idx[0], idx[k], idx[k + 1]]);
      return out;
    }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
// join holes into the outline with bridge cuts, so one ear-clipping pass fills a shape with holes
function bridgeHoles(outer, holes) {
  let poly = outer.slice();
  const hs = holes.map(h => { let r = cleanRing(h); if (area2(r) > 0) r = r.slice().reverse(); const i = r.reduce((b, p, k) => p[0] > r[b][0] ? k : b, 0); return { r, i }; })
    .filter(h => h.r.length >= 3).sort((a, b) => b.r[b.i][0] - a.r[a.i][0]);
  for (const { r, i } of hs) {
    const m = r[i]; let best = -1, bx = Infinity;
    // cast a ray to +x from the hole's rightmost point; bridge to the nearer end of the first edge it hits
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      if ((a[1] > m[1]) === (b[1] > m[1])) continue;
      const x = a[0] + (m[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
      if (x >= m[0] - 1e-12 && x < bx) { bx = x; best = a[0] > b[0] ? k : (k + 1) % poly.length; }
    }
    if (best < 0) continue;
    const ring = r.slice(i).concat(r.slice(0, i));
    poly = poly.slice(0, best + 1).concat(ring, [ring[0], poly[best]], poly.slice(best + 1));
  }
  return poly;
}
// a 2D difference whose cut-outs sit fully inside the outline, apart from each other, is just an outline with holes
function asHoles(t) {
  if (!t || t.k !== 'op' || t.op !== 'difference') return t;
  const kids = t.kids.map(asHoles); const base = kids[0];
  if (!base || base.k !== 'leaf' || kids.slice(1).some(k => k.k !== 'leaf' || k.rings.length !== 1)) return { ...t, kids };
  const outer = base.rings[0], holes = base.rings.slice(1), cuts = kids.slice(1).map(k => k.rings[0]);
  const bb = r => r.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
  const inside = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const crosses = (r1, r2) => {
    const b1 = bb(r1), b2 = bb(r2); if (b1[2] < b2[0] || b2[2] < b1[0] || b1[3] < b2[1] || b2[3] < b1[1]) return false;
    const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (let i = 0; i < r1.length; i++) { const a = r1[i], b = r1[(i + 1) % r1.length];
      for (let j = 0; j < r2.length; j++) { const c = r2[j], d = r2[(j + 1) % r2.length];
        const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
        if (((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12))) return true;
        if (Math.abs(d1) <= 1e-12 || Math.abs(d2) <= 1e-12 || Math.abs(d3) <= 1e-12 || Math.abs(d4) <= 1e-12) { if (Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0])) <= Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0])) + 1e-12 && Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) <= Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1])) + 1e-12) return true; } } }
    return false;
  };
  const all = holes.slice();
  for (const c of cuts) {
    if (!c.every(p => inside(p, outer)) || crosses(c, outer)) return { ...t, kids };
    if (all.some(h => crosses(c, h) || inside(c[0], h) || inside(h[0], c))) return { ...t, kids };
    all.push(c);
  }
  return leaf2([outer, ...all]);
}
// a straight (optionally twisted and scaled) extrusion of an outline with holes, built in one pass
function linearRings(rings, h, center, twist, slices, scale) {
  let outer = cleanRing(rings[0]); if (outer.length < 3) return [];
  if (area2(outer) < 0) outer = outer.slice().reverse();
  const holes = rings.slice(1).map(r => { let c = cleanRing(r); if (area2(c) > 0) c = c.slice().reverse(); return c; }).filter(r => r.length >= 3);
  if (!holes.length) return linearRing(outer, h, center, twist, slices, scale);
  const cap = bridgeHoles(outer, holes), tri = triangulate(cap);
  const z0 = center ? -h / 2 : 0, at = (p, t) => { const a = -twist * t, sx = 1 + (scale[0] - 1) * t, sy = 1 + (scale[1] - 1) * t, X = p[0] * sx, Y = p[1] * sy; return [X * cosd(a) - Y * sind(a), X * sind(a) + Y * cosd(a), z0 + h * t]; };
  const faces = [];
  for (const [a, b, c] of tri) { faces.push([at(cap[a], 0), at(cap[c], 0), at(cap[b], 0)]); faces.push([at(cap[a], 1), at(cap[b], 1), at(cap[c], 1)]); }
  for (const r of [outer, ...holes]) {
    const n = r.length;
    for (let s = 0; s < slices; s++) {
      const t0 = s / slices, t1 = (s + 1) / slices;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, A0 = at(r[i], t0), A1 = at(r[j], t0), B1 = at(r[j], t1), B0 = at(r[i], t1);
        if (s % 2 === 0) { faces.push([A0, A1, B1]); faces.push([A0, B1, B0]); } else { faces.push([A0, A1, B0]); faces.push([A1, B1, B0]); }
      }
    }
  }
  return polysFromFaces(faces);
}
function hull2(points) {
  const P = points.map(p => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 1e-12) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 1e-12) hi.pop(); hi.push(p); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
// 3D convex hull, incremental; returns outward polygons
function hull3(points) {
  const key = p => p.map(v => Math.round(v * 1e7)).join(',');
  const seen = new Set(), P = [];
  for (const p of points) { const k = key(p); if (!seen.has(k)) { seen.add(k); P.push(p); } }
  if (P.length < 4) return [];
  const span = boxOf([{ vs: P }]), scale = Math.max(span[3] - span[0], span[4] - span[1], span[5] - span[2], 1e-9), eps = scale * 1e-9;
  // initial tetrahedron from extreme points
  let i0 = 0, i1 = -1, i2 = -1, i3 = -1, best = 0;
  for (let i = 1; i < P.length; i++) { const d = Math.hypot(...vsub(P[i], P[i0])); if (d > best) { best = d; i1 = i; } }
  if (i1 < 0) return [];
  best = 0; const e = vsub(P[i1], P[i0]);
  for (let i = 0; i < P.length; i++) { const d = Math.hypot(...vcross(e, vsub(P[i], P[i0]))); if (d > best) { best = d; i2 = i; } }
  if (i2 < 0 || best < eps) return [];
  const nrm = vcross(e, vsub(P[i2], P[i0])); best = 0;
  for (let i = 0; i < P.length; i++) { const d = Math.abs(vdot(nrm, vsub(P[i], P[i0]))); if (d > best) { best = d; i3 = i; } }
  if (i3 < 0 || best < eps * Math.hypot(...nrm)) return []; // flat: no volume
  let faces = [];
  const mk = (a, b, c) => { const n = vcross(vsub(P[b], P[a]), vsub(P[c], P[a])), L = Math.hypot(...n) || 1; return { v: [a, b, c], n: n.map(x => x / L), w: vdot(n, P[a]) / L }; };
  const cen = [0, 1, 2].map(k => (P[i0][k] + P[i1][k] + P[i2][k] + P[i3][k]) / 4);
  for (const [a, b, c] of [[i0, i1, i2], [i0, i3, i1], [i0, i2, i3], [i1, i3, i2]]) { let f = mk(a, b, c); if (vdot(f.n, cen) - f.w > 0) f = mk(a, c, b); faces.push(f); }
  const used = new Set([i0, i1, i2, i3]);
  for (let i = 0; i < P.length; i++) {
    if (used.has(i)) continue;
    const vis = faces.filter(f => vdot(f.n, P[i]) - f.w > eps); if (!vis.length) continue;
    const edges = new Set(); for (const f of vis) for (let k = 0; k < 3; k++) edges.add(f.v[k] + ',' + f.v[(k + 1) % 3]);
    const keepF = faces.filter(f => !vis.includes(f));
    for (const f of vis) for (let k = 0; k < 3; k++) { const a = f.v[k], b = f.v[(k + 1) % 3]; if (!edges.has(b + ',' + a)) keepF.push(mk(a, b, i)); }
    faces = keepF;
  }
  return faces.map(f => new Poly(f.v.map(k => P[k].slice())));
}

/* =================================== geometry: solids =================================== */
function fragments(r, d) {
  if (r < 1e-6) return 3;
  if (d.$fn > 0) return Math.max(3, Math.floor(d.$fn));
  return Math.ceil(Math.max(Math.min(360 / d.$fa, r * 2 * Math.PI / d.$fs), 5));
}
const circlePts = (r, n) => Array.from({ length: n }, (_, i) => [r * cosd(360 * i / n), r * sind(360 * i / n)]);
function cubeFaces(x, y, z, c) {
  const [x0, y0, z0] = c ? [-x / 2, -y / 2, -z / 2] : [0, 0, 0], [x1, y1, z1] = [x0 + x, y0 + y, z0 + z];
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  return [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]].map(f => f.map(i => v[i].slice()));
}
function sphereFaces(r, d) {
  const n = fragments(r, d), rings = Math.floor((n + 1) / 2), R = [];
  for (let i = 0; i < rings; i++) { const phi = 180 * (i + 0.5) / rings, rr = r * sind(phi), z = r * cosd(phi); R.push(circlePts(rr, n).map(([x, y]) => [x, y, z])); }
  const faces = [R[0].map(v => v.slice())]; // top ring, facing +z
  for (let i = 0; i < rings - 1; i++) for (let j = 0; j < n; j++) {
    const a = R[i][j], b = R[i][(j + 1) % n], c = R[i + 1][(j + 1) % n], e = R[i + 1][j];
    faces.push([a.slice(), e.slice(), c.slice(), b.slice()]);
  }
  faces.push(R[rings - 1].slice().reverse().map(v => v.slice()));
  return faces;
}
function cylinderFaces(h, r1, r2, center, d) {
  const n = fragments(Math.max(r1, r2), d), z0 = center ? -h / 2 : 0, z1 = z0 + h;
  const B = r1 > 0 ? circlePts(r1, n).map(([x, y]) => [x, y, z0]) : null, T = r2 > 0 ? circlePts(r2, n).map(([x, y]) => [x, y, z1]) : null;
  const faces = [];
  if (B) faces.push(B.slice().reverse().map(v => v.slice()));
  if (T) faces.push(T.map(v => v.slice()));
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    if (B && T) faces.push([B[j].slice(), B[k].slice(), T[k].slice(), T[j].slice()]);
    else if (B) faces.push([B[j].slice(), B[k].slice(), [0, 0, z1]]);
    else if (T) faces.push([[0, 0, z0], T[k].slice(), T[j].slice()]);
  }
  return faces;
}
// a solid from one 2D ring swept straight up, with optional twist and scale
function linearRing(ring, h, center, twist, slices, scale) {
  let r = cleanRing(ring); if (r.length < 3) return [];
  if (area2(r) < 0) r = r.slice().reverse();
  const z0 = center ? -h / 2 : 0, layers = [];
  for (let s = 0; s <= slices; s++) {
    const t = s / slices, a = -twist * t, sx = 1 + (scale[0] - 1) * t, sy = 1 + (scale[1] - 1) * t, c = cosd(a), sn = sind(a);
    layers.push(r.map(([x, y]) => { const X = x * sx, Y = y * sy; return [X * c - Y * sn, X * sn + Y * c, z0 + h * t]; }));
  }
  const faces = [], tri = triangulate(r), n = r.length, top = layers[slices];
  for (const [a, b, c] of tri) faces.push([layers[0][a], layers[0][c], layers[0][b]].map(v => v.slice()));
  const topFlat = Math.abs(scale[0]) > 1e-12 && Math.abs(scale[1]) > 1e-12;
  if (topFlat) for (const [a, b, c] of tri) faces.push([top[a], top[b], top[c]].map(v => v.slice()));
  for (let s = 0; s < slices; s++) {
    const A = layers[s], B = layers[s + 1], apex = s === slices - 1 && !topFlat;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (apex) faces.push([A[i].slice(), A[j].slice(), B[i].slice()]);
      // alternate the diagonal from layer to layer so twisted sides don't bulge the same way every time
      else if (s % 2 === 0) { faces.push([A[i].slice(), A[j].slice(), B[j].slice()]); faces.push([A[i].slice(), B[j].slice(), B[i].slice()]); }
      else { faces.push([A[i].slice(), A[j].slice(), B[i].slice()]); faces.push([A[j].slice(), B[j].slice(), B[i].slice()]); }
    }
  }
  return polysFromFaces(faces);
}
// a solid from one 2D ring spun around the Y axis (which becomes Z), like OpenSCAD's rotate_extrude
function revolveRing(ring, angle, d) {
  let r = cleanRing(ring); if (r.length < 3) return [];
  if (r.some(p => p[0] < -1e-9)) throw new ScadError('rotate_extrude() needs the whole shape on the positive side of the X axis');
  if (area2(r) < 0) r = r.slice().reverse();
  const full = Math.abs(angle) >= 360 - 1e-9, maxR = Math.max(...r.map(p => p[0]));
  const segs = Math.max(full ? 3 : 1, Math.ceil(fragments(maxR, d) * Math.abs(angle) / 360)), steps = full ? segs : segs + 1;
  const at = (p, k) => { const a = angle * k / segs; return [p[0] * cosd(a), p[0] * sind(a), p[1]]; };
  const faces = [], n = r.length;
  for (let k = 0; k < segs; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = at(r[i], k), b = at(r[j], k), c = at(r[j], k + 1), e = at(r[i], k + 1);
      const q = [a, e, c, b].filter((v, x, arr) => { const w = arr[(x + 1) % arr.length]; return Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]) > 1e-12; });
      if (q.length >= 3) faces.push(angle < 0 ? q.reverse() : q);
    }
  }
  if (!full) {
    const tri = triangulate(r);
    for (const [a, b, c] of tri) {
      const s0 = [at(r[a], 0), at(r[b], 0), at(r[c], 0)], s1 = [at(r[a], segs), at(r[b], segs), at(r[c], segs)];
      faces.push(angle > 0 ? s0 : s0.reverse()); faces.push(angle > 0 ? s1.reverse() : s1);
    }
  }
  void steps;
  let polys = polysFromFaces(faces);
  if (soupVolume(toSoup(polys)) < 0) for (const p of polys) p.flip();
  return polys;
}

/* =================================== geometry tree =================================== */
// Nodes: { d: 2|3, k: 'leaf'|'op'|'xf'|'hull'|'mink'|'linear'|'rotate'|'offset'|'resize', ... }
const EMPTY = { d: 0, k: 'empty' };
const leaf3 = polys => ({ d: 3, k: 'leaf', polys });
const leaf2 = rings => ({ d: 2, k: 'leaf', rings });
function group(kids, op, warn, at) {
  kids = kids.filter(k => k && k.d);
  if (!kids.length) return EMPTY;
  const d = kids.some(k => k.d === 3) ? 3 : 2;
  if (kids.some(k => k.d !== d)) { warn('Mixing 2D and 3D objects is not supported; the 2D objects are ignored.', at); kids = kids.filter(k => k.d === d); }
  if (kids.length === 1 && op !== 'difference') return kids[0];
  return { d, k: 'op', op, kids };
}
// flatten a 2D tree: apply transforms to the rings, so only ops and leaves remain
function flat2(n, m) {
  switch (n.k) {
    case 'empty': return null;
    case 'leaf': {
      const flip = det3(m) < 0;
      return leaf2(n.rings.map(r => { const o = r.map(([x, y]) => { const v = apply(m, x, y, 0); return [v[0], v[1]]; }); return flip ? o.reverse() : o; }));
    }
    case 'xf': return flat2(n.kid, mmul(m, n.m));
    case 'op': { const kids = n.kids.map(k => flat2(k, m)).filter(Boolean); return kids.length ? { d: 2, k: 'op', op: n.op, kids } : null; }
    case 'hull': { const pts = []; collect2(flat2(n.kid, m), pts); const h = hull2(pts); return h.length >= 3 ? leaf2([h]) : null; }
    case 'mink': {
      const parts = n.kids.map(k => { const pts = []; collect2(flat2(k, m), pts); return pts; }).filter(p => p.length);
      if (!parts.length) return null;
      let sum = parts[0]; for (const q of parts.slice(1)) { const s = []; for (const a of sum) for (const b of q) s.push([a[0] + b[0], a[1] + b[1]]); sum = hull2(s); }
      const h = hull2(sum); return h.length >= 3 ? leaf2([h]) : null;
    }
    case 'offset': return offsetTree(flat2(n.kid, m), n);
  }
  return null;
}
function collect2(n, pts, sign = 1) {
  if (!n) return;
  if (n.k === 'leaf') { for (const p of n.rings[0] || []) pts.push(p); return; }
  if (n.k === 'op') { if (n.op === 'difference') collect2(n.kids[0], pts); else for (const k of n.kids) collect2(k, pts); }
  void sign;
}
// offset by Minkowski with a disc (r) or miter bands (delta): exact for outward offsets of unions,
// and for inward offsets of single shapes
function offsetTree(t, o) {
  if (!t) return null;
  const amt = o.r != null ? o.r : o.delta; if (!amt) return t;
  const leaves = []; const walk = n => { if (n.k === 'leaf') leaves.push(n); else if (n.op === 'union') n.kids.forEach(walk); else throw new ScadError('offset() of a difference or intersection is not supported yet in Planform. Offset the shapes first, then combine them.'); };
  walk(t);
  if (amt < 0 && leaves.length > 1) throw new ScadError('An inward offset() of several shapes is not supported yet in Planform. Offset each shape on its own.');
  const out = [];
  for (const lf of leaves) {
    const rings = lf.rings.map(r => { r = cleanRing(r); return r; });
    let outer = rings[0]; if (area2(outer) < 0) outer = outer.slice().reverse();
    const holes = rings.slice(1).map(h => area2(h) > 0 ? h.slice().reverse() : h);
    const bands = [], R = Math.abs(amt), round = o.r != null, chamfer = !!o.chamfer;
    for (const ring of [outer, ...holes]) {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const a = ring[i], b = ring[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-12) continue;
        const nx = (b[1] - a[1]) / L * R, ny = -(b[0] - a[0]) / L * R; // outward for counter-clockwise outer rings
        bands.push(leaf2([[[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]]));
        if (round) { const c = circlePts(R, Math.max(8, fragments(R, o.dv))); bands.push(leaf2([c.map(([x, y]) => [x + a[0], y + a[1]])])); }
        else if (amt > 0) { // fill the convex corner with a miter (or a chamfer)
          const p = ring[(i + n - 1) % n], L0 = Math.hypot(a[0] - p[0], a[1] - p[1]); if (L0 < 1e-12) continue;
          const m0 = [(a[1] - p[1]) / L0 * R, -(a[0] - p[0]) / L0 * R], m1 = [nx, ny];
          const turn = (a[0] - p[0]) * (b[1] - a[1]) - (a[1] - p[1]) * (b[0] - a[0]);
          if (turn <= 0) continue; // concave corner: the bands already cover it
          const bis = [m0[0] + m1[0], m0[1] + m1[1]], bl = Math.hypot(...bis), cosh = Math.max(1e-6, (m0[0] * bis[0] + m0[1] * bis[1]) / (R * bl));
          const tip = chamfer ? null : [a[0] + bis[0] / bl * R / cosh, a[1] + bis[1] / bl * R / cosh];
          bands.push(leaf2([tip ? [[a[0], a[1]], [a[0] + m0[0], a[1] + m0[1]], tip, [a[0] + m1[0], a[1] + m1[1]]] : [[a[0], a[1]], [a[0] + m0[0], a[1] + m0[1]], [a[0] + m1[0], a[1] + m1[1]]]]));
        }
      }
    }
    const shape = leaf2([outer, ...holes]);
    out.push(amt > 0 ? { d: 2, k: 'op', op: 'union', kids: [shape, ...bands] } : { d: 2, k: 'op', op: 'difference', kids: [shape, ...bands] });
  }
  return out.length === 1 ? out[0] : { d: 2, k: 'op', op: 'union', kids: out };
}
// build 3D polygons from a flattened 2D tree by sweeping each leaf; booleans commute with the sweep
function sweep2(t, solidOfRing) {
  if (!t) return [];
  if (t.k === 'leaf') {
    const [outer, ...holes] = t.rings; let s = solidOfRing(outer);
    for (const h of holes) s = csgSubtract(s, solidOfRing(h));
    return s;
  }
  const parts = t.kids.map(k => sweep2(k, solidOfRing));
  return combine(t.op, parts);
}
// union in a balanced tree: pieces that don't touch just join, so many small parts stay fast
function unionAll(parts) {
  let level = parts.filter(p => p.length);
  while (level.length > 1) { const next = []; for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? csgUnion(level[i], level[i + 1]) : level[i]); level = next; }
  return level[0] || [];
}
function combine(op, parts) {
  if (op === 'union') return unionAll(parts);
  if (op === 'difference') return parts.length > 1 ? csgSubtract(parts[0] || [], unionAll(parts.slice(1))) : (parts[0] || []); // cut everything in one go
  if (op === 'intersection') { if (!parts.length) return []; return parts.slice(1).reduce((a, b) => csgIntersect(a, b), parts[0]); }
  return [];
}
function realize3(n, m) {
  switch (n.k) {
    case 'empty': return [];
    case 'leaf': return n.d === 3 ? transformPolys(n.polys, m) : realize3({ d: 3, k: 'linear', h: 1, center: false, twist: 0, slices: 1, scale: [1, 1], kid: n }, m);
    case 'xf': return realize3(n.kid, mmul(m, n.m));
    case 'op': return combine(n.op, n.kids.map(k => realize3(k, m)));
    case 'hull': { const pts = []; for (const p of realize3(n.kid, m)) for (const v of p.vs) pts.push(v); return hull3(pts); }
    case 'mink': {
      const parts = n.kids.map(k => { const pts = []; for (const p of realize3(k, I4())) for (const v of p.vs) pts.push(v); return pts; }).filter(p => p.length);
      if (!parts.length) return [];
      let sum = parts[0];
      for (const q of parts.slice(1)) { const s = []; for (const a of sum) for (const b of q) s.push([a[0] + b[0], a[1] + b[1], a[2] + b[2]]); sum = []; for (const p of hull3(s)) for (const v of p.vs) sum.push(v); }
      return transformPolys(hull3(sum), m);
    }
    case 'linear': {
      const shape = (rings) => linearRings(rings, n.h, n.center, n.twist, n.slices, n.scale);
      const build = t => !t ? [] : t.k === 'leaf' ? shape(t.rings) : combine(t.op, t.kids.map(build));
      return transformPolys(build(asHoles(flat2(n.kid, I4()))), m);
    }
    case 'rotate': return transformPolys(sweep2(flat2(n.kid, I4()), ring => revolveRing(ring, n.angle, n.dv)), m);
    case 'resize': {
      const polys = realize3(n.kid, I4()); if (!polys.length) return [];
      const b = boxOf(polys), size = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
      const f = n.size.map((s, i) => s > 0 && size[i] > 1e-12 ? s / size[i] : 0);
      const known = f.filter(x => x > 0), auto = n.auto, k0 = known.length ? Math.max(...known) : 1;
      const sc = f.map((x, i) => x > 0 ? x : (auto[i] ? k0 : 1));
      return transformPolys(polys, mmul(m, [sc[0], 0, 0, 0, 0, sc[1], 0, 0, 0, 0, sc[2], 0, 0, 0, 0, 1]));
    }
    case 'offset': return realize3({ d: 3, k: 'linear', h: 1, center: false, twist: 0, slices: 1, scale: [1, 1], kid: n }, m);
  }
  return [];
}

/* =================================== evaluator =================================== */
class Env {
  constructor(parent) { this.parent = parent; this.vars = new Map(); this.funs = new Map(); this.mods = new Map(); }
  lookup(kind, name) { for (let e = this; e; e = e.parent) if (e[kind].has(name)) return e[kind].get(name); return undefined; }
  has(kind, name) { for (let e = this; e; e = e.parent) if (e[kind].has(name)) return true; return false; }
}
function run(src, opts = {}) {
  const t0 = Date.now(), echo = [], warnings = [], ghosts = [];
  const warn = (msg, at) => { if (warnings.length < 200) warnings.push({ msg, line: at && at.line }); };
  let depth = 0, steps = 0, rootNode = null;
  const files = opts.files || {};
  const bump = at => { if (++steps > 20000000) throw new ScadError('The script ran for too long (more than 20 million steps). Is there an endless loop?', at); };

  let ast;
  try { ast = parse(src); }
  catch (e) { if (e instanceof ScadError) return { ok: false, error: { msg: e.message, line: e.line, col: e.col }, echo, warnings, soup: [], ghosts, ms: Date.now() - t0 }; throw e; }

  /* ---------- expressions ---------- */
  function ev(e, env, dyn) {
    bump(e);
    switch (e.type) {
      case 'lit': return e.v;
      case 'var': {
        if (e.name[0] === '$') { if (e.name in dyn) return dyn[e.name]; warn(`Ignoring unknown variable ${e.name}`, e); return undefined; }
        if (env.has('vars', e.name)) return env.lookup('vars', e.name);
        if (e.name === 'PI') return Math.PI;
        if (env.has('funs', e.name)) return env.lookup('funs', e.name).fn;
        warn(`Ignoring unknown variable ${e.name}`, e); return undefined;
      }
      case 'vec': { const out = []; for (const it of e.items) listItem(it, env, dyn, out); return out; }
      case 'range': {
        const s = ev(e.start, env, dyn), st = e.step ? ev(e.step, env, dyn) : 1, en = ev(e.end, env, dyn);
        if (!e.step && num(s) && num(en) && en < s) { warn('A range like [a:b] with b < a is reversed in Planform, as in OpenSCAD 2019. Write [b:-1:a] to count down.', e); return new Range(en, 1, s); }
        return new Range(s, st, en);
      }
      case 'un': { const v = ev(e.e, env, dyn); if (e.op === '!') return !truthy(v); if (e.op === '+') return v; return num(v) ? -v : isList(v) ? arith('*', -1, v) : undefined; }
      case 'bin': {
        if (e.op === '&&') return truthy(ev(e.l, env, dyn)) && truthy(ev(e.r, env, dyn));
        if (e.op === '||') return truthy(ev(e.l, env, dyn)) || truthy(ev(e.r, env, dyn));
        const a = ev(e.l, env, dyn), b = ev(e.r, env, dyn);
        switch (e.op) {
          case '==': return equal(a, b);
          case '!=': return !equal(a, b);
          case '<': case '<=': case '>': case '>=': {
            if (!((num(a) && num(b)) || (typeof a === 'string' && typeof b === 'string'))) return undefined;
            return e.op === '<' ? a < b : e.op === '<=' ? a <= b : e.op === '>' ? a > b : a >= b;
          }
        }
        const r = arith(e.op, a, b);
        if (r === undefined && !(a === undefined || b === undefined)) warn(`Can't do ${show(a)} ${e.op} ${show(b)}; the result is undef`, e);
        return r;
      }
      case 'ternary': return truthy(ev(e.c, env, dyn)) ? ev(e.t, env, dyn) : ev(e.f, env, dyn);
      case 'index': {
        const v = ev(e.e, env, dyn), i = ev(e.i, env, dyn);
        if (!num(i) || !(isList(v) || typeof v === 'string')) return undefined;
        const k = Math.floor(i); return k >= 0 && k < v.length ? v[k] : undefined;
      }
      case 'member': {
        const v = ev(e.e, env, dyn), k = { x: 0, y: 1, z: 2 }[e.m];
        if (v instanceof Range) return { begin: v.s, step: v.st, end: v.e }[e.m];
        return isList(v) && k !== undefined ? v[k] : undefined;
      }
      case 'lambda': return new Fn(e.params, e.body, env);
      case 'letexpr': { const inner = new Env(env); const d2 = Object.create(dyn); for (const a of e.assigns) setVar(inner, d2, a.name, ev(a.expr, inner, d2)); return ev(e.body, inner, d2); }
      case 'echoexpr': { echo.push('ECHO: ' + fmtArgs(e.args, env, dyn)); return e.body ? ev(e.body, env, dyn) : undefined; }
      case 'assertexpr': { doAssert(e.args, env, dyn, e); return e.body ? ev(e.body, env, dyn) : undefined; }
      case 'call': return call(e, env, dyn);
    }
    throw new ScadError('Unknown expression', e);
  }
  function setVar(env, dyn, name, v) { if (name[0] === '$') dyn[name] = v; else env.vars.set(name, v); }
  function listItem(it, env, dyn, out) {
    switch (it.type) {
      case 'lcfor': return forEach(it.assigns, 0, new Env(env), Object.create(dyn), (e2, d2) => listItem(it.body, e2, d2, out));
      case 'lcfor3': {
        let e2 = new Env(env); const d2 = Object.create(dyn);
        for (const a of it.init) setVar(e2, d2, a.name, ev(a.expr, e2, d2));
        let guard = 0;
        while (truthy(ev(it.cond, e2, d2))) {
          if (++guard > LIMITS.loop) throw new ScadError('A for loop ran more than a million times', it);
          listItem(it.body, e2, d2, out);
          const e3 = new Env(env); for (const a of it.update) e3.vars.set(a.name, ev(a.expr, e2, d2));
          for (const [k, v] of e2.vars) if (!e3.vars.has(k)) e3.vars.set(k, v);
          e2 = e3;
        }
        return;
      }
      case 'lcif': { if (truthy(ev(it.c, env, dyn))) listItem(it.t, env, dyn, out); else if (it.f) listItem(it.f, env, dyn, out); return; }
      case 'lclet': { const e2 = new Env(env), d2 = Object.create(dyn); for (const a of it.assigns) setVar(e2, d2, a.name, ev(a.expr, e2, d2)); return listItem(it.body, e2, d2, out); }
      case 'lceach': { const v = it.e.type === 'lcfor' || it.e.type === 'lcif' || it.e.type === 'lclet' ? (() => { const tmp = []; listItem(it.e, env, dyn, tmp); return tmp; })() : ev(it.e, env, dyn); for (const x of iterOf(v)) out.push(x); return; }
    }
    out.push(ev(it, env, dyn));
  }
  function forEach(assigns, k, env, dyn, body) {
    if (k === assigns.length) return body(env, dyn);
    const a = assigns[k], v = ev(a.expr, env, dyn);
    for (const x of iterOf(v, m => warn(m, a.expr))) { const e2 = new Env(env); setVar(e2, dyn, a.name, x); forEach(assigns, k + 1, e2, dyn, body); }
  }
  function fmtArgs(args, env, dyn) { return args.map(a => (a.name ? a.name + ' = ' : '') + show(ev(a.expr, env, dyn))).join(', '); }
  function doAssert(args, env, dyn, at) {
    const c = args[0] ? ev(args[0].expr, env, dyn) : undefined;
    if (!truthy(c)) { const msg = args[1] ? ev(args[1].expr, env, dyn) : undefined; throw new ScadError('Assertion failed' + (msg !== undefined ? ': ' + show(msg, false) : ''), at); }
  }
  // bind arguments to parameters: positional first, then by name; $-arguments go to the dynamic scope
  function bind(params, args, env, dyn, callEnv, callDyn, at) {
    const vals = new Map(), dyns = {}; let pos = 0;
    for (const a of args) {
      const v = ev(a.expr, callEnv, callDyn);
      if (a.name) { if (a.name[0] === '$') dyns[a.name] = v; else vals.set(a.name, v); }
      else { if (pos < params.length) vals.set(params[pos].name, v); else warn('Too many arguments', at); pos++; }
    }
    const d2 = Object.create(dyn); Object.assign(d2, dyns);
    for (const p of params) {
      if (vals.has(p.name)) setVar(env, d2, p.name, vals.get(p.name));
      else setVar(env, d2, p.name, p.def ? ev(p.def, env, d2) : undefined);
    }
    return d2;
  }
  function call(e, env, dyn) {
    let f, name = null;
    if (e.fn.type === 'var' && e.fn.name[0] !== '$') {
      name = e.fn.name;
      const v = env.has('vars', name) ? env.lookup('vars', name) : undefined;
      if (v instanceof Fn) f = v;
      else if (env.has('funs', name)) { const def = env.lookup('funs', name); f = def.fn; }
      else if (BUILTIN_FN[name]) return BUILTIN_FN[name](e.args.map(a => ev(a.expr, env, dyn)), e, e.args, env, dyn);
      else { warn(`Ignoring unknown function ${name}()`, e); return undefined; }
    } else { f = ev(e.fn, env, dyn); if (!(f instanceof Fn)) { warn('Calling something that is not a function', e); return undefined; } }
    if (++depth > LIMITS.depth) throw new ScadError(`Recursion went more than ${LIMITS.depth} levels deep${name ? ` in ${name}()` : ''}`, e);
    try { const inner = new Env(f.env); const d2 = bind(f.params, e.args, inner, dyn, env, dyn, e); return ev(f.body, inner, d2); }
    finally { depth--; }
  }

  /* ---------- statements and modules ---------- */
  // Evaluate a list of statements: definitions first, then assignments in order, then instantiations
  function expandIncludes(stmts, env, seen = new Set()) {
    const out = [];
    for (const s of stmts) {
      if (s.type !== 'include' && s.type !== 'use') { out.push(s); continue; }
      const text = files[s.path]; if (text == null) { warn(`Can't find ${s.path}: open it alongside this script to use it`, s); continue; }
      if (seen.has(s.path)) continue;
      let sub; try { sub = parse(text); } catch (err) { throw new ScadError(`In ${s.path}: ${err.message}${err.line ? ` (line ${err.line})` : ''}`, s); }
      const body = expandIncludes(sub.body, env, new Set([...seen, s.path]));
      // include brings in everything; use brings in only modules and functions
      for (const t of body) if (s.type === 'include' || t.type === 'moddef' || t.type === 'fundef') out.push(t);
    }
    return out;
  }
  function block(stmts, env, dyn, top) {
    if (stmts.some(s => s.type === 'include' || s.type === 'use')) stmts = expandIncludes(stmts, env);
    for (const s of stmts) {
      if (s.type === 'moddef') env.mods.set(s.name, Object.assign({}, s, { envRef: env })); // modules see the scope they are defined in
      else if (s.type === 'fundef') env.funs.set(s.name, { fn: new Fn(s.params, s.body, env) });
    }
    for (const s of stmts) {
      if (s.type !== 'assign') continue;
      const ov = top && opts.overrides && Object.prototype.hasOwnProperty.call(opts.overrides, s.name);
      setVar(env, dyn, s.name, ov ? opts.overrides[s.name] : ev(s.expr, env, dyn));
    }
    const out = [];
    for (const s of stmts) {
      if (['assign', 'moddef', 'fundef', 'include', 'use', 'empty'].includes(s.type)) continue;
      const g = stmt(s, env, dyn); if (g && g.d) out.push(g);
    }
    return out;
  }
  function childCount(st) { if (!st) return 0; if (st.type === 'block') return st.body.filter(s => !['assign', 'moddef', 'fundef', 'empty', 'include', 'use'].includes(s.type)).length; return st.type === 'empty' ? 0 : 1; }
  function childList(st) { if (!st) return []; if (st.type === 'block') return st.body.filter(s => !['assign', 'moddef', 'fundef', 'empty', 'include', 'use'].includes(s.type)); return [st]; }
  function stmt(s, env, dyn) {
    bump(s);
    const mods = s.mods || [];
    if (mods.includes('*')) return EMPTY;
    let g = stmtInner(s, env, dyn);
    if (mods.includes('!')) { rootNode = g; }
    if (mods.includes('%')) { if (g && g.d) ghosts.push({ node: g, kind: 'background' }); return EMPTY; }
    if (mods.includes('#')) { if (g && g.d) ghosts.push({ node: g, kind: 'highlight' }); }
    return g;
  }
  function stmtInner(s, env, dyn) {
    switch (s.type) {
      case 'block': { const e2 = new Env(env), d2 = Object.create(dyn); return group(block(s.body, e2, d2), 'union', warn, s); }
      case 'if': {
        const c = ev(s.cond, env, dyn), br = truthy(c) ? s.then : s.els;
        if (!br) return EMPTY;
        if (br.type === 'block') return group(block(br.body, new Env(env), Object.create(dyn)), 'union', warn, s);
        return stmt(br, env, dyn);
      }
      case 'for': {
        const parts = [];
        forEach(s.assigns, 0, new Env(env), Object.create(dyn), (e2, d2) => {
          const g = s.body.type === 'block' ? group(block(s.body.body, new Env(e2), Object.create(d2)), 'union', warn, s) : stmt(s.body, e2, d2);
          if (g && g.d) parts.push(g);
        });
        return group(parts, s.inter ? 'intersection' : 'union', warn, s);
      }
      case 'letstmt': {
        const e2 = new Env(env), d2 = Object.create(dyn); for (const a of s.assigns) setVar(e2, d2, a.name, ev(a.expr, e2, d2));
        return s.body.type === 'block' ? group(block(s.body.body, e2, d2), 'union', warn, s) : stmt(s.body, e2, d2);
      }
      case 'inst': return inst(s, env, dyn);
      case 'assign': return EMPTY;
    }
    return EMPTY;
  }
  function inst(s, env, dyn) {
    const def = env.lookup('mods', s.name);
    // children of this instantiation run in the caller's scope
    const kids = (d) => {
      if (!s.child) return [];
      if (s.child.type === 'block') return block(s.child.body, new Env(env), Object.create(d));
      const g = stmt(s.child, env, d); return g && g.d ? [g] : [];
    };
    if (def) {
      if (++depth > LIMITS.depth) throw new ScadError(`Recursion went more than ${LIMITS.depth} levels deep in module ${s.name}()`, s);
      try {
        const inner = new Env(def.envRef || env);
        const d2 = bind(def.params, s.args, inner, dyn, env, dyn, s);
        d2.$children = childCount(s.child);
        d2.$parent_modules = (dyn.$parent_modules || 0) + 1;
        d2.__children = { list: childList(s.child), env, dyn, inst: s };
        const body = def.body.type === 'block' ? def.body.body : [def.body];
        return group(block(body, inner, d2), 'union', warn, s);
      } finally { depth--; }
    }
    if (s.name === 'children') {
      const c = dyn.__children; if (!c) return EMPTY;
      const vals = s.args.map(a => ev(a.expr, env, dyn));
      let pick = c.list.map((_, i) => i);
      if (vals.length) { const v = vals[0]; pick = num(v) ? [Math.floor(v)] : iterOf(v).filter(num).map(Math.floor); }
      const parts = []; for (const i of pick) { const st = c.list[i]; if (!st) continue; const g = stmt(st, c.env, c.dyn); if (g && g.d) parts.push(g); }
      return group(parts, 'union', warn, s);
    }
    const B = BUILTIN_MOD[s.name];
    if (!B) { warn(`Ignoring unknown module ${s.name}()`, s); return EMPTY; }
    const { pos, named, dv } = builtinArgs(s, env, dyn);
    return B({ pos, named, dv, kids: () => kids(dv), s, warn, ev: e => ev(e, env, dyn) });
  }
  function builtinArgs(s, env, dyn) {
    const pos = [], named = {}, dv = Object.create(dyn);
    for (const a of s.args) { const v = ev(a.expr, env, dyn); if (!a.name) pos.push(v); else if (a.name[0] === '$') dv[a.name] = v; else named[a.name] = v; }
    for (const k of ['$fn', '$fa', '$fs']) if (!num(dv[k])) dv[k] = { $fn: 0, $fa: 12, $fs: 2 }[k];
    return { pos, named, dv };
  }

  /* ---------- built-in functions ---------- */
  const N = (args, i) => num(args[i]) ? args[i] : undefined;
  const BUILTIN_FN = {
    abs: a => num(a[0]) ? Math.abs(a[0]) : undefined,
    sign: a => num(a[0]) ? Math.sign(a[0]) : undefined,
    sin: a => num(a[0]) ? sind(a[0]) : undefined,
    cos: a => num(a[0]) ? cosd(a[0]) : undefined,
    tan: a => num(a[0]) ? (((a[0] % 180) + 180) % 180 === 90 ? Infinity : sind(a[0]) / cosd(a[0])) : undefined,
    asin: a => num(a[0]) ? Math.asin(a[0]) * 180 / Math.PI : undefined,
    acos: a => num(a[0]) ? Math.acos(a[0]) * 180 / Math.PI : undefined,
    atan: a => num(a[0]) ? Math.atan(a[0]) * 180 / Math.PI : undefined,
    atan2: a => num(a[0]) && num(a[1]) ? Math.atan2(a[0], a[1]) * 180 / Math.PI : undefined,
    floor: a => num(a[0]) ? Math.floor(a[0]) : undefined,
    ceil: a => num(a[0]) ? Math.ceil(a[0]) : undefined,
    round: a => num(a[0]) ? Math.sign(a[0]) * Math.round(Math.abs(a[0])) : undefined,
    sqrt: a => num(a[0]) ? Math.sqrt(a[0]) : undefined,
    exp: a => num(a[0]) ? Math.exp(a[0]) : undefined,
    ln: a => num(a[0]) ? Math.log(a[0]) : undefined,
    log: a => a.length > 1 ? (num(a[0]) && num(a[1]) ? Math.log(a[1]) / Math.log(a[0]) : undefined) : (num(a[0]) ? Math.log10(a[0]) : undefined),
    pow: a => num(a[0]) && num(a[1]) ? Math.pow(a[0], a[1]) : undefined,
    min: a => { const l = a.length === 1 && isList(a[0]) ? a[0] : a; return l.length && l.every(num) ? Math.min(...l) : undefined; },
    max: a => { const l = a.length === 1 && isList(a[0]) ? a[0] : a; return l.length && l.every(num) ? Math.max(...l) : undefined; },
    norm: a => isVecN(a[0]) ? Math.hypot(...a[0]) : undefined,
    cross: a => isVecN(a[0]) && isVecN(a[1]) ? (a[0].length === 3 && a[1].length === 3 ? vcross(a[0], a[1]) : a[0].length === 2 && a[1].length === 2 ? a[0][0] * a[1][1] - a[0][1] * a[1][0] : undefined) : undefined,
    len: a => isList(a[0]) || typeof a[0] === 'string' ? a[0].length : undefined,
    concat: a => { const out = []; for (const v of a) { if (isList(v)) out.push(...v); else out.push(v); } return out; },
    lookup: a => {
      const k = a[0], t = a[1]; if (!num(k) || !isList(t) || !t.length) return undefined;
      const rows = t.filter(r => isList(r) && num(r[0])).sort((x, y) => x[0] - y[0]);
      if (k <= rows[0][0]) return rows[0][1]; if (k >= rows[rows.length - 1][0]) return rows[rows.length - 1][1];
      for (let i = 0; i < rows.length - 1; i++) if (k >= rows[i][0] && k <= rows[i + 1][0]) { const f = (k - rows[i][0]) / (rows[i + 1][0] - rows[i][0]); return arith('+', rows[i][1], arith('*', f, arith('-', rows[i + 1][1], rows[i][1]))); }
      return undefined;
    },
    str: a => a.map(v => show(v, false)).join(''),
    chr: a => { const out = []; const add = v => { if (num(v)) out.push(String.fromCodePoint(v)); else if (isList(v) || v instanceof Range) iterOf(v).forEach(add); }; a.forEach(add); return out.join(''); },
    ord: a => typeof a[0] === 'string' && [...a[0]].length === 1 ? a[0].codePointAt(0) : undefined,
    search: a => {
      const [m, s, n = 1, col = 0] = a; if (s === undefined) return undefined;
      const items = typeof s === 'string' ? [...s] : isList(s) ? s : [];
      const key = x => isList(x) ? x[col] : x;
      const find = v => { const hits = []; items.forEach((x, i) => { if (equal(key(x), v)) hits.push(i); }); return n === 0 ? hits : hits.slice(0, n); };
      if (num(m)) { const h = find(m); return n === 1 ? (h.length ? h[0] : []) : h; }
      const ms = typeof m === 'string' ? [...m] : isList(m) ? m : [];
      return ms.map(v => { const h = find(v); return n === 1 ? (h.length ? h[0] : []) : h; });
    },
    rands: a => {
      const [lo, hi, n, seed] = a; if (!num(lo) || !num(hi) || !num(n)) return undefined;
      let s = num(seed) ? Math.floor(seed) >>> 0 : Math.floor(Math.random() * 2 ** 31);
      const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
      return Array.from({ length: Math.max(0, Math.floor(n)) }, () => lo + (hi - lo) * rnd());
    },
    version: () => [2021, 1, 0],
    version_num: () => 20210100,
    is_undef: a => a[0] === undefined,
    is_bool: a => typeof a[0] === 'boolean',
    is_num: a => num(a[0]) && !Number.isNaN(a[0]),
    is_string: a => typeof a[0] === 'string',
    is_list: a => isList(a[0]),
    is_function: a => a[0] instanceof Fn,
    echo: (a, e, args, env, dyn) => { echo.push('ECHO: ' + fmtArgs(args, env, dyn)); return undefined; },
    assert: (a, e, args, env, dyn) => { doAssert(args, env, dyn, e); return undefined; },
  };
  void N;

  /* ---------- built-in modules ---------- */
  const vec3 = (v, d) => num(v) ? [v, v, v] : isVecN(v) ? [v[0] ?? d, v[1] ?? d, v[2] ?? d] : [d, d, d];
  const vec2 = (v, d) => num(v) ? [v, v] : isVecN(v) ? [v[0] ?? d, v[1] ?? d] : [d, d];
  const xf = (m, kids, s) => { const g = group(kids, 'union', warn, s); return g.d ? { d: g.d, k: 'xf', m, kid: g } : EMPTY; };
  const pick = (named, pos, names, i) => { for (const n of names) if (named[n] !== undefined) return named[n]; return pos[i]; };
  const BUILTIN_MOD = {
    cube({ pos, named }) {
      const size = vec3(pick(named, pos, ['size'], 0) ?? 1, 1), c = truthy(pick(named, pos, ['center'], 1));
      if (size.some(x => !(x > 0))) return EMPTY;
      return leaf3(polysFromFaces(cubeFaces(size[0], size[1], size[2], c)));
    },
    sphere({ pos, named, dv }) {
      let r = named.r ?? (num(pos[0]) ? pos[0] : undefined); if (named.d !== undefined) r = named.d / 2; if (r === undefined) r = 1;
      if (!(r > 0)) return EMPTY; return leaf3(polysFromFaces(sphereFaces(r, dv)));
    },
    cylinder({ pos, named, dv }) {
      const h = named.h ?? (num(pos[0]) ? pos[0] : 1);
      let r1 = named.r1 ?? (num(pos[1]) ? pos[1] : undefined), r2 = named.r2 ?? (num(pos[2]) ? pos[2] : undefined);
      const r = named.r, d = named.d;
      if (r !== undefined) { r1 = r1 ?? r; r2 = r2 ?? r; }
      if (d !== undefined) { r1 = named.r1 === undefined ? d / 2 : r1; r2 = named.r2 === undefined ? d / 2 : r2; }
      if (named.d1 !== undefined) r1 = named.d1 / 2; if (named.d2 !== undefined) r2 = named.d2 / 2;
      r1 = r1 ?? 1; r2 = r2 ?? (named.r1 !== undefined || named.d1 !== undefined ? 1 : r1);
      const c = truthy(named.center ?? pos[3]);
      if (!(h > 0) || (r1 <= 0 && r2 <= 0) || r1 < 0 || r2 < 0) return EMPTY;
      return leaf3(polysFromFaces(cylinderFaces(h, r1, r2, c, dv)));
    },
    polyhedron({ pos, named, s }) {
      const pts = named.points ?? pos[0], faces = named.faces ?? named.triangles ?? pos[1];
      if (!isList(pts) || !isList(faces)) { warn('polyhedron() needs points and faces', s); return EMPTY; }
      const out = [];
      for (const f of faces) { if (!isList(f) || f.length < 3) continue; const vs = f.map(i => pts[i]).filter(isVecN).map(v => [v[0], v[1], v[2] ?? 0]); if (vs.length < 3) continue; out.push(vs.reverse()); } // OpenSCAD faces are clockwise from outside
      let polys = polysFromFaces(out); if (soupVolume(toSoup(polys)) < 0) { warn('polyhedron() faces point inward; flipping them', s); for (const p of polys) p.flip(); }
      return leaf3(polys);
    },
    square({ pos, named }) {
      const size = vec2(pick(named, pos, ['size'], 0) ?? 1, 1), c = truthy(pick(named, pos, ['center'], 1));
      if (size.some(x => !(x > 0))) return EMPTY;
      const [x0, y0] = c ? [-size[0] / 2, -size[1] / 2] : [0, 0];
      return leaf2([[[x0, y0], [x0 + size[0], y0], [x0 + size[0], y0 + size[1]], [x0, y0 + size[1]]]]);
    },
    circle({ pos, named, dv }) {
      let r = named.r ?? (num(pos[0]) ? pos[0] : undefined); if (named.d !== undefined) r = named.d / 2; if (r === undefined) r = 1;
      if (!(r > 0)) return EMPTY; return leaf2([circlePts(r, fragments(r, dv))]);
    },
    polygon({ pos, named, s }) {
      const pts = named.points ?? pos[0], paths = named.paths ?? pos[1];
      if (!isList(pts)) { warn('polygon() needs a list of points', s); return EMPTY; }
      const P = pts.filter(isVecN).map(p => [p[0], p[1]]);
      const rings = isList(paths) && paths.length ? paths.map(pa => pa.map(i => P[i]).filter(Boolean)) : [P];
      const good = rings.filter(r => r.length >= 3); if (!good.length) return EMPTY;
      // the largest ring is the outline, the rest are holes
      good.sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)));
      return leaf2(good);
    },
    text({ s }) { warn('text() is not supported yet in Planform', s); return EMPTY; },
    import({ s }) { warn('import() is not supported yet in Planform; open STL files from the File menu instead', s); return EMPTY; },
    surface({ s }) { warn('surface() is not supported yet in Planform', s); return EMPTY; },
    projection({ s }) { warn('projection() is not supported yet in Planform', s); return EMPTY; },
    translate({ pos, named, kids, s }) { const v = vec3(named.v ?? pos[0], 0); return xf([1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1], kids(), s); },
    rotate({ pos, named, kids, s }) {
      const a = named.a ?? pos[0], v = named.v ?? pos[1];
      if (num(a) && isVecN(v)) return xf(rotAxis(a, vec3(v, 0)), kids(), s);
      if (num(a)) return xf(rotXYZ([0, 0, a]), kids(), s);
      return xf(rotXYZ(vec3(a, 0)), kids(), s);
    },
    scale({ pos, named, kids, s }) { const v = vec3(named.v ?? pos[0], 1); return xf([v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1], kids(), s); },
    mirror({ pos, named, kids, s }) {
      const v = vec3(named.v ?? pos[0] ?? [1, 0, 0], 0), L2 = vdot(v, v); if (!L2) return group(kids(), 'union', warn, s);
      const [x, y, z] = v, m = [1 - 2 * x * x / L2, -2 * x * y / L2, -2 * x * z / L2, 0, -2 * x * y / L2, 1 - 2 * y * y / L2, -2 * y * z / L2, 0, -2 * x * z / L2, -2 * y * z / L2, 1 - 2 * z * z / L2, 0, 0, 0, 0, 1];
      return xf(m, kids(), s);
    },
    multmatrix({ pos, named, kids, s }) {
      const M = named.m ?? pos[0]; const m = I4();
      if (isList(M)) for (let r = 0; r < Math.min(4, M.length); r++) if (isList(M[r])) for (let c = 0; c < Math.min(4, M[r].length); c++) if (num(M[r][c])) m[r * 4 + c] = M[r][c];
      return xf(m, kids(), s);
    },
    resize({ pos, named, kids, s }) {
      const g = group(kids(), 'union', warn, s); if (!g.d) return EMPTY;
      const ns = vec3(named.newsize ?? pos[0], 0), auto = named.auto ?? pos[1];
      const au = isList(auto) ? [0, 1, 2].map(i => truthy(auto[i])) : [truthy(auto), truthy(auto), truthy(auto)];
      if (g.d === 2) { warn('resize() of a 2D shape is applied after extrusion in Planform', s); }
      return { d: 3, k: 'resize', size: ns, auto: au, kid: g.d === 2 ? { d: 3, k: 'linear', h: 1, center: false, twist: 0, slices: 1, scale: [1, 1], kid: g } : g };
    },
    color({ kids, s }) { return group(kids(), 'union', warn, s); },
    render({ kids, s }) { return group(kids(), 'union', warn, s); },
    group({ kids, s }) { return group(kids(), 'union', warn, s); },
    union({ kids, s }) { return group(kids(), 'union', warn, s); },
    difference({ kids, s }) { const k = kids(); return k.length ? group(k, 'difference', warn, s) : EMPTY; },
    intersection({ kids, s }) { return group(kids(), 'intersection', warn, s); },
    hull({ kids, s }) { const g = group(kids(), 'union', warn, s); return g.d ? { d: g.d, k: 'hull', kid: g } : EMPTY; },
    minkowski({ kids, s }) {
      const k = kids(); if (!k.length) return EMPTY;
      warn('minkowski() treats every shape as convex in Planform (exact for cubes, spheres and cylinders)', s);
      const d = k.some(x => x.d === 3) ? 3 : 2; return { d, k: 'mink', kids: k.filter(x => x.d === d) };
    },
    offset({ pos, named, dv, kids, s }) {
      const g = group(kids(), 'union', warn, s); if (!g.d) return EMPTY;
      if (g.d === 3) { warn('offset() works on 2D shapes', s); return EMPTY; }
      const r = named.r ?? (named.delta === undefined && num(pos[0]) ? pos[0] : undefined);
      return { d: 2, k: 'offset', r: num(r) ? r : null, delta: num(named.delta) ? named.delta : null, chamfer: truthy(named.chamfer), dv, kid: g };
    },
    linear_extrude({ pos, named, dv, kids, s }) {
      const g = group(kids(), 'union', warn, s); if (!g.d) return EMPTY;
      if (g.d === 3) { warn('linear_extrude() needs 2D shapes', s); return EMPTY; }
      const h = named.height ?? (num(pos[0]) ? pos[0] : 100), twist = num(named.twist) ? named.twist : 0;
      const sc = vec2(named.scale ?? 1, 1);
      let slices = num(named.slices) ? Math.max(1, Math.floor(named.slices)) : 1;
      if (!num(named.slices) && (twist || sc[0] !== 1 || sc[1] !== 1)) slices = twist ? Math.max(1, Math.ceil(Math.abs(twist) / 360 * Math.max(5, fragments(10, dv)))) : 1;
      if (!(h > 0)) return EMPTY;
      return { d: 3, k: 'linear', h, center: truthy(named.center), twist, slices, scale: sc, kid: g };
    },
    rotate_extrude({ named, dv, kids, s }) {
      const g = group(kids(), 'union', warn, s); if (!g.d) return EMPTY;
      if (g.d === 3) { warn('rotate_extrude() needs 2D shapes', s); return EMPTY; }
      const angle = num(named.angle) ? Math.max(-360, Math.min(360, named.angle)) : 360; if (!angle) return EMPTY;
      return { d: 3, k: 'rotate', angle, dv, kid: g };
    },
    echo({ s }) { echo.push('ECHO: ' + fmtArgs(s.args, env0, dyn0)); return EMPTY; },
    assert({ s }) { doAssert(s.args, env0, dyn0, s); return EMPTY; },
  };
  // echo()/assert() as statements need the caller's scope: patch them per call
  const env0 = new Env(null), dyn0 = { $fn: 0, $fa: 12, $fs: 2, $t: opts.t ?? 0, $preview: true, $children: 0, $vpr: [55, 0, 25], $vpt: [0, 0, 0], $vpd: 140, $vpf: 22.5 };
  const baseInst = inst;
  inst = function (s, env, dyn) { // eslint-disable-line no-func-assign
    if ((s.name === 'echo' || s.name === 'assert') && !env.lookup('mods', s.name)) {
      if (s.name === 'echo') echo.push('ECHO: ' + fmtArgs(s.args, env, dyn)); else doAssert(s.args, env, dyn, s);
      if (!s.child) return EMPTY;
      return s.child.type === 'block' ? group(block(s.child.body, new Env(env), Object.create(dyn)), 'union', warn, s) : stmt(s.child, env, dyn);
    }
    return baseInst(s, env, dyn);
  };

  try {
    const parts = block(ast.body, env0, dyn0, true);
    let top = rootNode || group(parts, 'union', warn, null);
    const is2D = top.d === 2;
    const polys = realize3(top, I4());
    if (polys.length > LIMITS.polys) throw new ScadError(`The result has ${polys.length} faces, more than Planform can show. Lower $fn.`);
    const ghostSoups = ghosts.map(g => ({ kind: g.kind, soup: toSoup(realize3(g.node, I4())) })).filter(g => g.soup.length);
    const soup = toSoup(polys);
    return { ok: true, soup, ghosts: ghostSoups, is2D, echo, warnings, volume: soupVolume(soup), ms: Date.now() - t0, params: customizer(src) };
  } catch (e) {
    if (e instanceof ScadError) return { ok: false, error: { msg: e.message, line: e.line, col: e.col }, echo, warnings, soup: [], ghosts: [], ms: Date.now() - t0, params: customizer(src) };
    if (e instanceof RangeError) return { ok: false, error: { msg: 'Recursion went too deep for the browser. Check that every recursive function or module has an end case.' }, echo, warnings, soup: [], ghosts: [], ms: Date.now() - t0, params: customizer(src) };
    throw e;
  }
}

/* =================================== customizer =================================== */
// Top-level assignments of plain values, before the first module or function, become editable parameters,
// using OpenSCAD's comment conventions: a description on the line above, and on the same line
// "// [min:max]", "// [min:step:max]", "// [a, b, c]" or "// [10:Small, 20:Large]". "/* [Tab] */" starts a group;
// "/* [Hidden] */" hides the rest.
function customizer(src) {
  const lines = src.split(/\r?\n/), params = []; let tab = 'Parameters', prevComment = '', depth = 0;
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li], line = raw.trim();
    if (depth === 0 && /^(module|function)\b/.test(line)) break;
    const tabM = /^\/\*\s*\[([^\]]+)\]\s*\*\/$/.exec(line);
    if (tabM) { tab = tabM[1].trim(); prevComment = ''; continue; }
    for (const ch of raw.replace(/"(?:[^"\\]|\\.)*"/g, '').replace(/\/\/.*$/, '')) { if (ch === '{') depth++; else if (ch === '}') depth--; }
    if (depth > 0) { prevComment = ''; continue; }
    if (/^\/\//.test(line)) { prevComment = line.replace(/^\/\/\s*/, ''); continue; }
    const m = /^([A-Za-z_][A-Za-z_0-9]*)\s*=\s*([^;]+);\s*(?:\/\/\s*(.*))?$/.exec(line);
    if (!m) { prevComment = ''; continue; }
    if (tab.toLowerCase() === 'hidden') continue;
    let value; try { value = literal(m[2].trim()); } catch (_) { prevComment = ''; continue; }
    if (value === null) { prevComment = ''; continue; }
    const p = { name: m[1], value, tab, label: prevComment || m[1].replace(/_/g, ' '), line: li + 1 };
    const spec = m[3] && /^\[(.*)\]\s*$/.exec(m[3].trim());
    if (typeof value === 'number' && spec && /^-?[\d.]+\s*(:\s*-?[\d.]+\s*){1,2}$/.test(spec[1])) {
      const n = spec[1].split(':').map(Number); p.kind = 'slider'; p.min = n[0]; p.max = n[n.length - 1]; p.step = n.length === 3 ? n[1] : (Number.isInteger(value) && Number.isInteger(n[0]) && Number.isInteger(n[1]) ? 1 : 0.01);
    } else if (spec && spec[1].includes(',')) {
      p.kind = 'choice'; p.options = spec[1].split(',').map(o => { const [v, l] = o.split(':').map(x => x.trim()); const val = typeof value === 'number' ? Number(v) : v.replace(/^"|"$/g, ''); return { value: val, label: l || String(val) }; });
    } else if (typeof value === 'number' && spec && /^-?[\d.]+$/.test(spec[1].trim())) { p.kind = 'slider'; p.min = 0; p.max = Number(spec[1]); p.step = Number.isInteger(value) ? 1 : 0.01; }
    else p.kind = typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? 'number' : typeof value === 'string' ? 'text' : 'vector';
    if (m[3] && !spec && !prevComment) p.label = m[3].trim();
    params.push(p); prevComment = '';
  }
  return params;
}
function literal(s) {
  if (s === 'true') return true; if (s === 'false') return false;
  if (/^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return Number(s);
  if (/^"(?:[^"\\]|\\.)*"$/.test(s)) return JSON.parse(s);
  if (/^\[[-\d.,\s eE]+\]$/.test(s)) { const v = JSON.parse(s); return v.every(x => typeof x === 'number') ? v : null; }
  return null;
}
// write a value back into the source text of a top-level assignment (keeps the comment)
function setParam(src, name, value) {
  const re = new RegExp(`^(\\s*${name}\\s*=\\s*)([^;]+)(;.*)$`, 'm');
  return src.replace(re, (all, a, _v, c) => a + (typeof value === 'string' ? JSON.stringify(value) : Array.isArray(value) ? '[' + value.join(', ') + ']' : String(value)) + c);
}

return { run, parse, customizer, setParam, show, ScadError, soupVolume };
});
