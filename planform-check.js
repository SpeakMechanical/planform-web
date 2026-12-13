// Planform Check: a Design Checker in the spirit of SolidWorks Design Checker. A rule set is a list of rules with
// their limits; run() applies them to a summary of the documents and returns a report of findings, each pointing
// at what it is about (a part, a feature in it, faces, a sketch, an assembly or a drawing) so the app can select it.
//   minWall        wall thickness under a minimum (rays cast inward from the faces, as planform-make.js does)
//   minHole        holes smaller than a minimum diameter
//   stdHoles       holes that are not a standard drill: whole and half millimetres, ISO 273 clearance and tapping drills
//   sketches       sketches that are under-defined (degrees of freedom left) or whose constraints conflict
//   mates          assemblies whose parts are not fully positioned by mates (or are over-constrained)
//   drawing        sheet size, scale, projection, title block and lettering height (IS 10711, IS 10713, ISO 5455, ISO 3098)
// The summary: { parts: [{ id, name, soup, holes: [{ d, name, ref }], sketches: [{ name, dof, ok, ref }] }],
//                assemblies: [{ id, name, dof, status, ref }], drawings: [{ id, name, sheet, scale, projection, title, texts }] }
// Depends on planform-make.js for ray casting: Planform 3D loads it as window.PlanformCheck, node with require().
(function (root, factory) {
  const MK = typeof module === 'object' && module.exports ? require('./planform-make.js') : root.PlanformMake;
  const m = factory(MK);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformCheck = m;
})(typeof self !== 'undefined' ? self : this, function (MK) {
'use strict';

const fmt = (v, d = 2) => { const r = Math.round(v * 10 ** d) / 10 ** d; return String(Object.is(r, -0) ? 0 : r); };

/* =================== standards =================== */
// ISO 273 medium clearance holes and the usual tapping drills for coarse metric threads
const CLEARANCE = { M2: 2.4, M2_5: 2.9, M3: 3.4, M4: 4.5, M5: 5.5, M6: 6.6, M8: 9, M10: 11, M12: 13.5, M14: 15.5, M16: 17.5, M20: 22, M24: 26, M30: 33 };
const TAPPING = { M2: 1.6, M2_5: 2.05, M3: 2.5, M4: 3.3, M5: 4.2, M6: 5, M8: 6.8, M10: 8.5, M12: 10.2, M14: 12, M16: 14, M20: 17.5, M24: 21, M30: 26.5 };
// standard drill diameters: every 0.1 mm to 3, every 0.5 mm to 20, whole mm to 50, plus the two tables above
function isStandardDrill(d, tol = 0.01) {
  const near = (step) => Math.abs(d / step - Math.round(d / step)) * step <= tol;
  if (d <= 3 + tol && near(0.1)) return true;
  if (d <= 20 + tol && near(0.5)) return true;
  if (d <= 50 + tol && near(1)) return true;
  return [...Object.values(CLEARANCE), ...Object.values(TAPPING)].some(x => Math.abs(x - d) <= tol);
}
function nearestDrills(d) {
  const named = [...Object.entries(CLEARANCE).map(([k, v]) => [v, `${k.replace('_', '.')} clearance`]), ...Object.entries(TAPPING).map(([k, v]) => [v, `${k.replace('_', '.')} tapping`])];
  const plain = d <= 20 ? Math.round(d * 2) / 2 : Math.round(d);
  return [[plain, 'drill'], ...named].sort((a, b) => Math.abs(a[0] - d) - Math.abs(b[0] - d)).slice(0, 2).map(([v, w]) => `Ø${fmt(v)} (${w})`);
}
const SHEETS = { A0: [1189, 841], A1: [841, 594], A2: [594, 420], A3: [420, 297], A4: [297, 210] };
const SCALES = ['1:1', '1:2', '1:5', '1:10', '1:20', '1:50', '1:100', '1:200', '1:500', '1:1000', '2:1', '5:1', '10:1', '20:1', '50:1'];
const TITLE_FIELDS = { title: 'title', number: 'drawing number', material: 'material', drawnBy: 'drawn by', date: 'date', scale: 'scale' };

/* =================== rule sets =================== */
const RULES = {
  minWall: { label: 'Minimum wall thickness', params: { min: 1 } },
  minHole: { label: 'Minimum hole size', params: { min: 1 } },
  stdHoles: { label: 'Standard hole sizes', params: {} },
  sketches: { label: 'Fully defined sketches', params: { allowUnder: false } },
  mates: { label: 'Fully mated assemblies', params: {} },
  drawing: { label: 'Drawing standards', params: { projection: 'first', minText: 2.5 } },
};
const RULESETS = {
  general: { label: 'General (IS drawing practice)', rules: { minWall: { min: 1 }, minHole: { min: 1 }, stdHoles: {}, sketches: {}, mates: {}, drawing: { projection: 'first', minText: 2.5 } } },
  machined: { label: 'Machined part', rules: { minWall: { min: 0.8 }, minHole: { min: 1 }, stdHoles: {}, sketches: {}, mates: {}, drawing: { projection: 'first', minText: 2.5 } } },
  sheet: { label: 'Laser-cut sheet', rules: { minWall: { min: 0.5 }, minHole: { min: 1.5 }, stdHoles: {}, sketches: {}, drawing: { projection: 'first', minText: 2.5 } } },
  moulded: { label: 'Injection moulded plastic', rules: { minWall: { min: 1.2 }, minHole: { min: 1 }, sketches: {}, mates: {}, drawing: { projection: 'first', minText: 2.5 } } },
};

/* =================== geometry =================== */
// thinnest wall behind each sampled face; faces under `min` are flagged
function wallThickness(P, min, maxSamples = 4000) {
  const info = MK.triInfo(P), G = MK.buildGrid(P), flagged = [];
  let thinnest = Infinity, at = -1;
  const ids = Array.from({ length: info.n }, (_, i) => i).filter(i => info.A[i] > 1e-9);
  const step = Math.max(1, ids.length / maxSamples);
  for (let k = 0; k < ids.length; k += step) {
    const t = ids[Math.floor(k)], n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], e = 1e-4;
    const o = [info.C[3 * t] - n[0] * e, info.C[3 * t + 1] - n[1] * e, info.C[3 * t + 2] - n[2] * e];
    const h = MK.raycast(G, o, [-n[0], -n[1], -n[2]], t); if (!isFinite(h)) continue;
    const th = h + e; if (th < thinnest) { thinnest = th; at = t; }
    if (th < min - 1e-6) flagged.push(t);
  }
  return { thinnest, at, flagged, area: flagged.reduce((s, t) => s + info.A[t], 0) };
}

/* =================== running the rules =================== */
function run(summary, ruleset = 'general', overrides = {}) {
  const set = typeof ruleset === 'object' ? ruleset : (RULESETS[ruleset] || RULESETS.general);
  const rules = {}; for (const [k, p] of Object.entries(set.rules)) if (overrides[k] !== false) rules[k] = Object.assign({}, RULES[k].params, p, overrides[k] || {});
  const findings = [], add = (rule, level, title, detail, ref, extra = {}) => findings.push(Object.assign({ rule, ruleLabel: RULES[rule].label, level, title, detail, ref }, extra));
  const parts = summary.parts || [], asms = summary.assemblies || [], dwgs = summary.drawings || [];
  for (const p of parts) {
    const ref = { kind: 'part', id: p.id, doc: p.doc };
    if (rules.minWall && p.soup && p.soup.length) {
      const w = wallThickness(p.soup, rules.minWall.min);
      if (w.flagged.length) add('minWall', 'error', `${p.name}: wall ${fmt(w.thinnest)} mm thick`, `Walls under ${fmt(rules.minWall.min)} mm over ${fmt(w.area)} mm². Thicken them or pick a process that holds thinner walls.`, ref, { marks: w.flagged, value: w.thinnest });
      else if (isFinite(w.thinnest)) add('minWall', 'ok', `${p.name}: thinnest wall ${fmt(w.thinnest)} mm`, `At least ${fmt(rules.minWall.min)} mm everywhere.`, ref, { value: w.thinnest });
    }
    for (const h of p.holes || []) {
      const href = h.ref || ref;
      if (rules.minHole && h.d < rules.minHole.min - 1e-9) add('minHole', 'error', `${p.name}: ${h.name || 'hole'} Ø${fmt(h.d)} is too small`, `Holes under Ø${fmt(rules.minHole.min)} mm break small drills and do not cut cleanly.`, href, { value: h.d });
      if (rules.stdHoles && !isStandardDrill(h.d)) add('stdHoles', 'warn', `${p.name}: ${h.name || 'hole'} Ø${fmt(h.d, 3)} is not a standard drill`, `Nearest: ${nearestDrills(h.d).join(' or ')}.`, href, { value: h.d });
    }
    if (rules.sketches) for (const s of p.sketches || []) {
      const sref = s.ref || ref;
      if (s.ok === false) add('sketches', 'error', `${p.name}: ${s.name} has conflicting constraints`, 'Delete or change a constraint so the sketch solves.', sref);
      else if (s.dof > 0 && !rules.sketches.allowUnder) add('sketches', 'warn', `${p.name}: ${s.name} is under-defined`, `${s.dof} degree${s.dof === 1 ? '' : 's'} of freedom left: add dimensions or constraints so it cannot move.`, sref, { value: s.dof });
      else if (s.redundant) add('sketches', 'warn', `${p.name}: ${s.name} has redundant constraints`, 'Remove the constraints that add nothing.', sref);
    }
  }
  if (rules.mates) for (const a of asms) {
    const ref = a.ref || { kind: 'assembly', id: a.id, doc: a.doc };
    if (a.status === 'conflicting') add('mates', 'error', `${a.name}: conflicting mates`, a.text || 'Suppress or change one of the mates.', ref);
    else if (a.dof > 0) add('mates', 'warn', `${a.name}: not fully mated`, a.text || `${a.dof} degree${a.dof === 1 ? '' : 's'} of freedom left. Add mates or fix a part.`, ref, { value: a.dof });
    else if (a.status === 'redundant') add('mates', 'warn', `${a.name}: redundant mates`, a.text || 'Some mates add nothing.', ref);
    else add('mates', 'ok', `${a.name}: fully mated`, 'Every part is positioned.', ref);
  }
  if (rules.drawing) for (const d of dwgs) {
    const ref = { kind: 'drawing', id: d.id, doc: d.doc }, R = rules.drawing;
    if (!SHEETS[d.sheet]) add('drawing', 'warn', `${d.name}: sheet ${d.sheet || 'not set'}`, 'Use an A0 to A4 sheet (IS 10711).', ref);
    if (!SCALES.includes(String(d.scale || '').replace(/\s/g, ''))) add('drawing', 'warn', `${d.name}: scale ${d.scale || 'not set'}`, `Use a standard scale (ISO 5455): ${SCALES.slice(0, 7).join(', ')}, 2:1, 5:1…`, ref);
    if (R.projection && d.projection !== R.projection) add('drawing', 'warn', `${d.name}: ${d.projection ? d.projection + ' angle' : 'no'} projection`, `${R.projection === 'first' ? 'First' : 'Third'} angle projection, with its symbol in the title block, is the house rule (IS 10714 / SP 46 use first angle).`, ref);
    const miss = Object.entries(TITLE_FIELDS).filter(([k]) => !(d.title && String(d.title[k] || '').trim())).map(([, v]) => v);
    if (miss.length) add('drawing', 'warn', `${d.name}: title block incomplete`, `Fill in ${miss.join(', ')} (IS 10711).`, ref);
    const small = (d.texts || []).filter(t => t.h < R.minText - 1e-9);
    if (small.length) add('drawing', 'warn', `${d.name}: ${small.length} text${small.length === 1 ? '' : 's'} under ${fmt(R.minText)} mm`, `Letters and figures at least ${fmt(R.minText)} mm high (ISO 3098) stay legible when printed.`, small[0].ref || ref, { items: small.map(t => t.ref).filter(Boolean) });
    if (!findings.some(f => f.ref === ref || (f.ref && f.ref.id === d.id && f.rule === 'drawing'))) add('drawing', 'ok', `${d.name}: meets the drawing standards`, '', ref);
  }
  const count = { error: 0, warn: 0, ok: 0 }; for (const f of findings) count[f.level]++;
  const order = { error: 0, warn: 1, ok: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { findings, count, rules, passed: !count.error && !count.warn };
}

// a report with more findings added (Design Check rules from plugins, planform-plugins.js), counted and sorted again
function merge(report, extra) {
  const findings = report.findings.concat(extra || []), count = { error: 0, warn: 0, ok: 0 }, order = { error: 0, warn: 1, ok: 2 };
  for (const f of findings) count[f.level]++;
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return Object.assign({}, report, { findings, count, passed: !count.error && !count.warn });
}

/* =================== summaries of workspace documents =================== */
// an assembly document ({ comps, mates }) solved with planform-asm.js
function summarizeAssembly(id, name, doc, ASM) {
  const comps = (doc.comps || []).filter(c => !c.suppressed).map(c => ({ id: c.id, pose: c.pose, grounded: !!c.grounded })), mates = doc.mates || [];
  if (!comps.length) return { id, doc: id, name, dof: 0, status: 'ok', text: 'No parts yet.' };
  const r = ASM.solve(comps, mates), d = ASM.describe ? ASM.describe(r) : null;
  return { id, doc: id, name, dof: r.dof, status: r.status === 'conflicting' || r.status === 'redundant' ? r.status : r.dof > 0 ? 'under' : 'ok', text: d && d.text };
}
// a drawing document: its text entities, and the sheet, scale, projection and title block where it records them.
// A drawing made from a part (planform-views.js) keeps them in doc.views: scale as a number, the title block's
// fields in views.opts.
const ratio = s => typeof s !== 'number' || !(s > 0) ? s : s >= 1 ? `${+s.toFixed(3)}:1` : `1:${+(1 / s).toFixed(3)}`;
function summarizeDrawing(id, name, doc) {
  const sh = doc.sheet && typeof doc.sheet === 'object' ? doc.sheet : {}, v = doc.views && typeof doc.views === 'object' ? doc.views : {}, o = v.opts || {};
  const vt = v.sheet ? { title: o.title || o.name, number: o.number, material: o.tbMaterial || o.material, drawnBy: o.by, date: o.date, scale: ratio(v.scale) } : null;
  return { id, doc: id, name, sheet: sh.size || (typeof doc.sheet === 'string' ? doc.sheet : doc.sheetSize) || v.sheet, scale: ratio(sh.scale || doc.scale || v.scale),
    projection: sh.projection || doc.projection || v.projection, title: doc.titleBlock || sh.title || doc.title || vt,
    texts: (doc.ents || []).filter(e => e.t === 'text').map(e => ({ h: +e.h || 0, ref: { kind: 'drawing', id, ent: e.id } })) };
}

/* =================== workspace panel (browser only) =================== */
// host: { docs(), read(doc) -> parsed document or null, open(id), toast, esc, ASM }
function mountWorkspace(host) {
  const esc = host.esc, box = document.createElement('div');
  box.className = 'pdm'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Design Checker');
  document.body.appendChild(box);
  let last = null, ruleset = 'general';
  async function runAll() {
    const assemblies = [], drawings = [], skipped = [];
    for (const d of host.docs()) {
      const doc = host.read(d); if (!doc) continue;
      try {
        if (d.kind === 'assembly' && host.ASM) assemblies.push(summarizeAssembly(d.id, d.name, doc, host.ASM));
        else if (d.kind === 'drawing') drawings.push(summarizeDrawing(d.id, d.name, doc));
      } catch (err) { skipped.push(`${d.name}: ${err.message}`); }
    }
    last = run({ assemblies, drawings }, ruleset, { minWall: false, minHole: false, stdHoles: false, sketches: false });
    last.skipped = skipped;
    const extra = pub.extra || host.extra; // rules from plugins: async summary -> findings
    if (extra) {
      try { last = merge(last, await extra({ assemblies, drawings })); } catch (err) { skipped.push(`plugin rules: ${err.message}`); }
      last.skipped = skipped;
    }
  }
  function render() {
    const r = last;
    box.innerHTML = `<div class="box"><header><h2>Design Checker</h2><select id="ckSet" aria-label="Rule set">${Object.entries(RULESETS).map(([k, v]) => `<option value="${k}"${k === ruleset ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select><button data-ck="run">Run again</button><button data-ck="close">Close</button></header>
<div class="body"><p class="muted">Checks every assembly's mates and every drawing's sheet, scale, projection, title block and lettering. Part rules (walls, holes, sketches) run in each part's Tools panel. Click a finding to open its document.</p>
<p>${r.count.error} error${r.count.error === 1 ? '' : 's'}, ${r.count.warn} warning${r.count.warn === 1 ? '' : 's'}, ${r.count.ok} passed.</p>
${r.findings.map((f, i) => `<button class="ckf ${f.level}" data-i="${i}" style="display:block;width:100%;text-align:left;margin:4px 0;border-left:3px solid ${f.level === 'error' ? '#c62828' : f.level === 'warn' ? '#b26a00' : '#2e7d32'}"><b>${esc(f.title)}</b><br><span class="muted">${esc(f.ruleLabel)}${f.detail ? ' · ' + esc(f.detail) : ''}</span></button>`).join('') || '<p class="muted">No assemblies or drawings to check yet.</p>'}
${r.skipped.map(s => `<p class="muted">Skipped ${esc(s)}</p>`).join('')}</div></div>`;
  }
  box.addEventListener('click', e => {
    if (e.target === box) { box.hidden = true; return; }
    const b = e.target.closest('[data-ck]'); if (b) { if (b.dataset.ck === 'close') box.hidden = true; else runAll().then(render); return; }
    const f = e.target.closest('[data-i]'); if (f) { const x = last.findings[+f.dataset.i]; box.hidden = true; if (x.ref && x.ref.doc) host.open(x.ref.doc); }
  });
  box.addEventListener('change', e => { if (e.target.id === 'ckSet') { ruleset = e.target.value; runAll().then(render); } });
  box.addEventListener('keydown', e => { if (e.key === 'Escape') box.hidden = true; });
  const pub = { extra: null, async open() { await runAll(); render(); box.hidden = false; }, get report() { return last; } };
  return pub;
}

return { RULES, RULESETS, CLEARANCE, TAPPING, SHEETS, SCALES, isStandardDrill, nearestDrills, wallThickness, run, summarizeAssembly, summarizeDrawing, merge, mountWorkspace };
});
