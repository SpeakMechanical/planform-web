// Planform Units: the document unit (millimetres or inches) of a part, drawing or assembly. Documents always
// store millimetres, so files made before units existed open unchanged; the unit only changes what is shown and
// how typed values are read: a plain number is in the document's unit, and a number with a unit after it
// (25mm, 1.5in, 3/8", 1 1/2", 2' 3") is read in that unit. Grid and snap steps, dimension text and exports
// (DXF $INSUNITS, 3MF unit) follow it too.
// The pure functions work in node (require) and the browser (window.PlanformUnits). bindFields() is the
// browser part: it shows the length fields of a Properties panel in the document's unit and turns what is
// typed there back into millimetres before the panel's own change handler reads it.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformUnits = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const UNITS = {
  mm: { key: 'mm', label: 'mm', name: 'Millimetres', mm: 1, dp: 2, area: 'mm²', vol: 'cm³', volMm3: 1000, dxf: 4, model3mf: 'millimeter',
    snaps: [0.5, 1, 5, 10], snap: 1 },
  in: { key: 'in', label: 'in', name: 'Inches', mm: 25.4, dp: 3, area: 'in²', vol: 'in³', volMm3: 16387.064, dxf: 1, model3mf: 'inch',
    snaps: [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1], snap: 1 / 8 },
};
const unitOf = u => UNITS[u] || UNITS.mm;
const key = u => unitOf(u).key;
// what a unit written after a number means, in mm
const SUFFIX = { mm: 1, cm: 10, m: 1000, um: 0.001, 'µm': 0.001, in: 25.4, inch: 25.4, inches: 25.4, '"': 25.4, '″': 25.4, ft: 304.8, feet: 304.8, foot: 304.8, "'": 304.8, '′': 304.8 };
const toMm = (v, u) => v * unitOf(u).mm;
const fromMm = (mm, u) => mm / unitOf(u).mm;

/* =================== reading typed lengths =================== */
const NUM = '(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
const SFX = '(mm|cm|m|um|µm|inches|inch|in|"|″|ft|feet|foot|\'|′)?';
const RE_DEC = new RegExp(`^([-+]?${NUM})\\s*${SFX}$`, 'i');
const RE_FRAC = new RegExp(`^([-+]?)(\\d+)\\s*/\\s*(\\d+)\\s*${SFX}$`, 'i');
const RE_MIXED = new RegExp(`^([-+]?)(\\d+)(?:\\s+|\\s*-\\s*)(\\d+)\\s*/\\s*(\\d+)\\s*${SFX}$`, 'i');
const RE_FTIN = new RegExp(`^([-+]?)(${NUM})\\s*(?:'|′|ft|feet|foot)\\s*-?\\s*(.*)$`, 'i');
const per = (s, u) => s ? SUFFIX[s.toLowerCase()] ?? SUFFIX[s] : unitOf(u).mm;
// a typed length -> mm, or NaN when it is not a plain length (a formula, a name, nothing)
function parseLen(raw, u = 'mm') {
  const s = String(raw == null ? '' : raw).trim().replace(/,(?=\d{3}\b)/g, '');
  if (!s) return NaN;
  let m = RE_DEC.exec(s);
  if (m) return parseFloat(m[1]) * per(m[2], u);
  if ((m = RE_FRAC.exec(s))) { const d = +m[3]; if (!d) return NaN; return (m[1] === '-' ? -1 : 1) * (+m[2] / d) * per(m[4], u); }
  if ((m = RE_MIXED.exec(s))) { const d = +m[4]; if (!d) return NaN; return (m[1] === '-' ? -1 : 1) * (+m[2] + +m[3] / d) * per(m[5], u); }
  if ((m = RE_FTIN.exec(s))) { // feet, then inches: 2' 3", 2'-3 1/2", 2ft
    const ft = parseFloat(m[2]) * 304.8, rest = m[3].trim(), sg = m[1] === '-' ? -1 : 1;
    if (!rest) return sg * ft;
    const inch = parseLen(/["″]|in(ch(es)?)?$/i.test(rest) ? rest : rest + '"', 'in');
    return Number.isFinite(inch) && inch >= 0 ? sg * (ft + inch) : NaN;
  }
  return NaN;
}
const isLen = (raw, u) => Number.isFinite(parseLen(raw, u));
// an angle in degrees, with an optional ° or deg
function parseAngle(raw) { const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(°|deg|degrees?)?\s*$/i.exec(String(raw)); return m ? parseFloat(m[1]) : NaN; }

/* =================== showing lengths =================== */
// a length in mm as a number in the unit: trimmed decimals (mm 2 places, inches 3) unless opts.dp or opts.fixed;
// opts.frac = 64 writes inches as fractions (1 1/4) when they land on one; opts.suffix adds the unit
function format(mm, u = 'mm', opts = {}) {
  const U = unitOf(u), v = mm / U.mm, dp = opts.dp != null ? opts.dp : U.dp;
  let s;
  if (opts.frac && U.key === 'in' && Number.isFinite(v)) s = fraction(v, opts.frac);
  if (s == null) {
    const k = 10 ** dp, r = Math.round(v * k) / k;
    s = opts.fixed ? (Object.is(r, -0) ? 0 : r).toFixed(dp) : String(Object.is(r, -0) ? 0 : r);
  }
  return opts.suffix ? s + (U.key === 'in' && opts.suffix === '"' ? '"' : ' ' + U.label) : s;
}
// 1.25 -> "1 1/4" when v is a whole number of 1/den (to 1e-6); null otherwise
function fraction(v, den) {
  const n = Math.round(v * den); if (Math.abs(n / den - v) > 1e-6) return null;
  const sg = n < 0 ? '-' : '', a = Math.abs(n), w = Math.floor(a / den); let f = a - w * den, d = den;
  if (!f) return sg + w;
  while (f % 2 === 0 && d % 2 === 0) { f /= 2; d /= 2; }
  return sg + (w ? `${w} ${f}/${d}` : `${f}/${d}`);
}
const area = (mm2, u) => mm2 / unitOf(u).mm ** 2;          // in the unit²
const volume = (mm3, u) => mm3 / unitOf(u).volMm3;          // cm³ or in³
const round = (v, dp) => { const k = 10 ** dp, r = Math.round(v * k) / k; return String(Object.is(r, -0) ? 0 : r); };
const areaText = (mm2, u) => `${round(area(mm2, u), unitOf(u).dp)} ${unitOf(u).area}`;
const volumeText = (mm3, u) => `${round(volume(mm3, u), unitOf(u).dp)} ${unitOf(u).vol}`;

/* =================== grid and snap =================== */
// mm: 1-2-5 steps; inches: binary fractions 1/64 … 1/2 below an inch, 1-2-5 inches above. raw and result in mm.
function gridStep(rawMm, u = 'mm') {
  const U = unitOf(u), r = Math.max(1e-9, rawMm / U.mm);
  if (U.key === 'in' && r <= 1) return Math.max(1 / 64, 2 ** Math.ceil(Math.log2(r))) * U.mm;
  const e = Math.pow(10, Math.floor(Math.log10(r))), m = r / e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e * U.mm;
}
// the snap steps a unit offers: [{ mm, label }]
const snapSteps = u => unitOf(u).snaps.map(v => ({ mm: v * unitOf(u).mm, label: unitOf(u).key === 'in' ? fraction(v, 64) + '"' : String(v) }));
const snapDefault = u => unitOf(u).snap * unitOf(u).mm;

/* =================== formulas in fields (Planform 3D named sizes) =================== */
// A field typed as a formula in an inch document is kept as in(formula), so it still means inches when the
// sizes change; the panel shows it without the wrapper.
function wrapExpr(raw, u) { const s = String(raw).trim(); if (key(u) === 'mm' || /^=/.test(s) || unwrap(s) != null) return s; return `${key(u)}(${s})`; }
function unwrap(ex) {
  const m = /^\s*(in|mm)\((.*)\)\s*$/.exec(String(ex)); if (!m) return null;
  let d = 0; for (const c of m[2]) { if (c === '(') d++; else if (c === ')' && --d < 0) return null; }
  return d === 0 ? { unit: m[1], inner: m[2] } : null;
}
function showExpr(ex, u) { const w = unwrap(ex); return w && w.unit === key(u) ? w.inner : String(ex); }
const exprFuncs = { in: x => x * 25.4, mm: x => x };

/* =================== export helpers =================== */
const dxfUnits = u => unitOf(u).dxf;               // $INSUNITS: 4 mm, 1 inch
const model3mf = u => unitOf(u).model3mf;          // 3MF <model unit="…">
// scale factor from mm to the unit (for writers that take a multiplier)
const scale = u => 1 / unitOf(u).mm;

/* =================== the Properties-panel overlay (browser) =================== */
// Length fields are found by their label: '(mm)' in the field's own label, in its aria-label, or in the
// section heading above a row of fields (Position (mm)). In an inch document they show inches and the label
// says (in); typed values (any unit, or a formula) become mm in a capture-phase change listener, so the
// panel's own code still only sees millimetres.
function bindFields(box, getUnit, opts = {}) {
  if (!box || typeof document === 'undefined') return null;
  const LEN = /\((mm)\)/, isNumStr = s => /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(s);
  const lenOutputs = opts.outputs || [];
  function labelText(inp) {
    if (inp.dataset.len != null) return '(mm)';
    if (inp.dataset.nolen != null || inp.getAttribute('inputmode') === 'numeric') return '';
    const al = inp.getAttribute('aria-label') || '';
    if (LEN.test(al)) return al;
    const lab = inp.closest('label'), lt = lab ? lab.textContent || '' : '';
    if (LEN.test(lt)) return lt;
    if (/°|×|%|\((deg|g\/cm³|kg)\)/.test(lt)) return ''; // angles, factors, percentages, densities
    // a row of fields, or a field of its own, under a heading such as "Dimensions (mm)"
    const row = inp.closest('.trio, .row3, .xyz') || (lab && lab.matches('.prop') ? lab : null);
    if (row) { let p = row.previousElementSibling; while (p && !p.matches('.sub, h3, h4, p.sub')) p = p.previousElementSibling; if (p && LEN.test(p.textContent || '')) return p.textContent; }
    return '';
  }
  const isLenField = inp => inp && inp.tagName === 'INPUT' && inp.type !== 'checkbox' && inp.type !== 'color' && inp.type !== 'range' && !!labelText(inp);
  function relabel(el, u) { for (const n of el.childNodes) { if (n.nodeType === 3 && n.nodeValue.includes('(mm)')) n.nodeValue = n.nodeValue.replace(/\(mm\)/g, `(${unitOf(u).label})`); else if (n.nodeType === 1 && n.tagName !== 'INPUT' && n.tagName !== 'SELECT') relabel(n, u); } }
  function convertOutput(o, u) {
    if (o.dataset.u === u) return;
    const t = o.textContent; let s = t;
    // a × b × c mm, or a mm
    s = s.replace(/(-?\d+(?:\.\d+)?(?:\s*×\s*-?\d+(?:\.\d+)?)*)\s*mm(?![²³\w])/g, (all, nums) => nums.split(/\s*×\s*/).map(x => format(+x, u)).join(' × ') + ' ' + unitOf(u).label);
    s = s.replace(/(-?\d+(?:\.\d+)?)\s*mm²/g, (all, x) => areaText(+x, u));
    s = s.replace(/(-?\d+(?:\.\d+)?)\s*cm³/g, (all, x) => volumeText(+x * 1000, u));
    const lab = o.closest('.prop'), sp = lab && lab.querySelector('span');
    if (sp && lenOutputs.some(L => (sp.textContent || '').trim().startsWith(L)) && s === t) s = t.replace(/-?\d+(?:\.\d+)?/g, x => format(+x, u));
    if (s !== t) o.textContent = s;
    o.dataset.u = u;
  }
  function apply() {
    const u = key(getUnit()); if (u === 'mm') return;
    for (const inp of box.querySelectorAll('input')) {
      if (inp.dataset.u === u || !isLenField(inp)) continue;
      const v = inp.value;
      if (isNumStr(v)) inp.value = format(+v, u, { dp: 6 });
      else if (v) inp.value = showExpr(v, u);
      if (inp.title && /^= -?\d/.test(inp.title)) inp.title = '= ' + format(+inp.title.slice(2), u) + ' ' + unitOf(u).label;
      const al = inp.getAttribute('aria-label'); if (al && al.includes('(mm)')) inp.setAttribute('aria-label', al.replace(/\(mm\)/g, `(${unitOf(u).label})`));
      const lab = inp.closest('label'); if (lab) relabel(lab, u);
      inp.dataset.u = u; inp.dataset.len = ''; // still a length once its label reads (in)
    }
    // headings over rows of lengths; a label whose field reads mm (a list of points, say) keeps its "(mm)"
    for (const el of box.querySelectorAll('.sub, h3, h4')) if ((el.textContent || '').includes('(mm)')) relabel(el, u);
    for (const o of box.querySelectorAll('output')) convertOutput(o, u);
  }
  const mo = new MutationObserver(() => { mo.disconnect(); try { apply(); } finally { mo.observe(box, { childList: true, subtree: true }); } });
  mo.observe(box, { childList: true, subtree: true });
  box.addEventListener('change', e => {
    const t = e.target; if (!isLenField(t)) return;
    const u = key(getUnit()), raw = t.value.trim(); if (!raw) return;
    const mm = parseLen(raw, u);
    if (Number.isFinite(mm)) { t.value = String(Math.round(mm * 1e9) / 1e9); return; }
    if (u !== 'mm' && /[A-Za-z_(]/.test(raw) && !/^=/.test(raw)) t.value = wrapExpr(raw, u);
  }, true);
  apply();
  return { apply, isLenField };
}

return { UNITS, SUFFIX, unitOf, key, toMm, fromMm, parseLen, isLen, parseAngle, format, fraction, area, volume, areaText, volumeText,
  gridStep, snapSteps, snapDefault, wrapExpr, unwrap, showExpr, exprFuncs, dxfUnits, model3mf, scale, bindFields };
});
