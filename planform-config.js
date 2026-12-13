// Planform Config: configurations and design tables. A configuration is a named variant of a part: values for some
// parameter-table cells (planform-params.js), and which objects and Part Design features are suppressed. A design
// table lists every configuration as a row, with a column per parameter and per suppressed item, and goes to and
// from CSV. This is a layer on top of the part: it sets o.hidden on objects and f.suppressed on body features
// (planform-body.js already skips suppressed features), and overrides cells through PlanformParams.setOverrides,
// so it needs no changes inside planform-body.js or planform-asm.js. The same functions work on any list of items
// with ids, such as assembly components.
// Stored with the part as { active: name or null, list: [{ name, values: {'Params.Width': '800 mm'}, suppress: ['obj:3', 'feat:5:f2'] }] }.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformConfig = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const empty = () => ({ active: null, list: [] });
const newConfig = (name, from) => {
  const c = { name, values: Object.assign({}, from && from.values), suppress: (from && from.suppress || []).slice() };
  if (from && from.mates) c.mates = Object.assign({}, from.mates);   // assemblies: mate values by mate id
  if (from && from.parts) c.parts = Object.assign({}, from.parts);   // assemblies: part configuration by component id
  return c;
};
function uniqueName(cs, base = 'Config') { let n = cs.list.length + 1, nm = `${base} ${n}`; while (cs.list.some(c => c.name === nm)) nm = `${base} ${++n}`; return nm; }
const byName = (cs, name) => (cs && cs.list || []).find(c => c.name === name) || null;

/* ---------- items a configuration can suppress ---------- */
// objects of a Planform 3D part and the features of its bodies (assembly components work the same way: obj:ID)
function items(objs) {
  const out = [];
  for (const o of objs || []) {
    out.push({ key: `obj:${o.id}`, label: o.name });
    if (o.kind === 'body' && o.params && Array.isArray(o.params.features)) for (const f of o.params.features) out.push({ key: `feat:${o.id}:${f.id}`, label: `${o.name} › ${f.name}` });
  }
  return out;
}
// every item that some configuration suppresses: only these are switched on and off when configurations change
function managed(cs) { const s = new Set(); for (const c of cs.list) for (const k of c.suppress || []) s.add(k); return s; }
// set the suppression state of the part for configuration `c` (null: the part as modelled, nothing suppressed)
function apply(objs, cs, c) {
  const on = new Set(c ? c.suppress || [] : []), keys = managed(cs); let changed = 0;
  for (const o of objs || []) {
    const k = `obj:${o.id}`;
    if (keys.has(k) && !!o.hidden !== on.has(k)) { o.hidden = on.has(k); changed++; }
    if (o.kind === 'body' && o.params && Array.isArray(o.params.features)) for (const f of o.params.features) {
      const fk = `feat:${o.id}:${f.id}`;
      if (keys.has(fk) && !!f.suppressed !== on.has(fk)) { f.suppressed = on.has(fk); changed++; }
    }
  }
  return changed;
}
// record the part's current hidden objects and suppressed features into configuration c
function capture(objs, c) {
  c.suppress = [];
  for (const o of objs || []) {
    if (o.hidden) c.suppress.push(`obj:${o.id}`);
    if (o.kind === 'body' && o.params && Array.isArray(o.params.features)) for (const f of o.params.features) if (f.suppressed) c.suppress.push(`feat:${o.id}:${f.id}`);
  }
  return c;
}

/* ---------- assemblies ---------- */
// An assembly configuration suppresses components (comp:ID: c.suppressed, so they leave the solve, the view and
// the parts list) and mates (mate:ID: m.off), and can set mate values ({ mates: { id: value } }) and which
// configuration of its part each component uses ({ parts: { compId: name } }; the component's part key becomes
// 'partId@name'). What the assembly was as modelled is kept in m.value0 and c.part0 the first time.
function asmItems(comps, mates, compName, mateName) {
  return [...comps.filter(c => !c.pat).map(c => ({ key: `comp:${c.id}`, label: compName(c) })), ...mates.map(m => ({ key: `mate:${m.id}`, label: mateName(m) }))];
}
function asmApply(comps, mates, cs, c, pats = []) {
  const on = new Set(c ? c.suppress || [] : []), keys = managed(cs), mv = new Set(), pc = new Set();
  for (const x of cs.list) { for (const k of Object.keys(x.mates || {})) mv.add(k); for (const k of Object.keys(x.parts || {})) pc.add(k); }
  let changed = 0;
  for (const o of comps) {
    const k = `comp:${o.id}`;
    if (keys.has(k) && !!o.suppressed !== on.has(k)) { if (on.has(k)) o.suppressed = true; else delete o.suppressed; changed++; }
    if (pc.has(String(o.id))) {
      if (o.part0 === undefined) o.part0 = o.part;
      const base = String(o.part0).split('@')[0], pick = c && c.parts && Object.prototype.hasOwnProperty.call(c.parts, o.id) ? c.parts[o.id] : null;
      const want = pick == null ? o.part0 : pick ? `${base}@${pick}` : base;
      if (o.part !== want) { o.part = want; changed++; }
    }
  }
  for (const m of mates) {
    const k = `mate:${m.id}`;
    if (keys.has(k) && !!m.off !== on.has(k)) { m.off = on.has(k); changed++; }
    if (mv.has(String(m.id))) {
      if (m.value0 === undefined) m.value0 = m.value;
      const want = c && c.mates && c.mates[m.id] != null && c.mates[m.id] !== '' ? +c.mates[m.id] : m.value0;
      if (m.value !== want) { m.value = want; changed++; }
    }
  }
  // pattern copies are in or out with their seed
  const byId = new Map(comps.map(o => [o.id, o])), seedOf = new Map(pats.map(pa => [pa.id, pa.seed]));
  for (const o of comps) if (o.pat != null && seedOf.has(o.pat)) { const s = byId.get(seedOf.get(o.pat)); if (s && !!o.suppressed !== !!s.suppressed) { if (s.suppressed) o.suppressed = true; else delete o.suppressed; changed++; } }
  return changed;
}
function asmCapture(comps, mates, c) {
  c.suppress = [...comps.filter(o => o.suppressed && o.pat == null).map(o => `comp:${o.id}`), ...mates.filter(m => m.off).map(m => `mate:${m.id}`)];
  return c;
}

/* ---------- parameters ---------- */
// the workbook a configuration sees: the tables with its values in place of their formulas
function workbookFor(P, tables, c) { return new P.Workbook(P.withOverrides(tables, c ? c.values : {})); }
// check a configuration's values: unknown cells and formulas that don't work
function check(P, tables, c) {
  const wb = workbookFor(P, tables, c), out = [];
  for (const k of Object.keys(c.values || {})) {
    const [alias, name] = k.split('.');
    if (!wb.cell(alias, name)) { out.push({ key: k, error: `there is no ${k}` }); continue; }
    try { wb.value(alias, name); } catch (e) { out.push({ key: k, error: e.message }); }
  }
  return out;
}
// the design table worked out: for every configuration, the values of the given cells (default: all overridden ones)
function evaluate(P, tables, cs, keys) {
  const cols = keys || columns(cs).params;
  return cs.list.map(c => {
    const wb = workbookFor(P, tables, c), values = {};
    for (const k of cols) { const [a, n] = k.split('.'); try { const q = wb.value(a, n), cell = wb.cell(a, n); values[k] = { v: q.v, text: P.format(q, cell && cell.unit) }; } catch (e) { values[k] = { error: e.message }; } }
    return { name: c.name, values };
  });
}

/* ---------- design table: CSV ---------- */
function columns(cs) {
  const params = [], sup = [];
  for (const c of cs.list) { for (const k of Object.keys(c.values || {})) if (!params.includes(k)) params.push(k); for (const k of c.suppress || []) if (!sup.includes(k)) sup.push(k); }
  return { params, suppress: sup };
}
const q = v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function toCSV(cs, labels = {}) {
  const { params, suppress } = columns(cs);
  const head = ['Configuration', ...params, ...suppress.map(k => `Suppress ${k}${labels[k] ? ` (${labels[k]})` : ''}`)];
  const rows = cs.list.map(c => [c.name, ...params.map(k => (c.values || {})[k] ?? ''), ...suppress.map(k => (c.suppress || []).includes(k) ? '1' : '')]);
  return [head, ...rows].map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
function parseCSV(text) {
  const rows = [], s = String(text); let row = [], cell = '', i = 0, inQ = false;
  while (i < s.length) {
    const ch = s[i];
    if (inQ) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } inQ = false; i++; continue; } cell += ch; i++; continue; }
    if (ch === '"') { inQ = true; i++; continue; }
    if (ch === ',') { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\r' || ch === '\n') { row.push(cell); cell = ''; if (row.some(x => x !== '') || row.length > 1) rows.push(row); row = []; i += ch === '\r' && s[i + 1] === '\n' ? 2 : 1; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// read a design table back; throws an Error with a readable message
function fromCSV(text, prev) {
  const rows = parseCSV(text); if (!rows.length) throw new Error('the design table is empty');
  const head = rows[0].map(h => h.trim());
  if (!/^config/i.test(head[0])) throw new Error('the first column must be Configuration');
  const cols = head.slice(1).map(h => { const m = /^Suppress\s+(\S+)/i.exec(h); if (m) return { sup: m[1] }; if (!/^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(h)) throw new Error(`“${h}” is not a Table.Cell or Suppress column`); return { key: h }; });
  const cs = { active: prev && prev.active || null, list: [] };
  for (const r of rows.slice(1)) {
    const name = (r[0] || '').trim(); if (!name) continue;
    if (cs.list.some(c => c.name === name)) throw new Error(`configuration ${name} is listed twice`);
    const c = { name, values: {}, suppress: [] };
    cols.forEach((col, i) => { const v = (r[i + 1] || '').trim(); if (col.key) { if (v) c.values[col.key] = v; } else if (/^(1|x|yes|true|y)$/i.test(v)) c.suppress.push(col.sup); });
    cs.list.push(c);
  }
  if (cs.active && !byName(cs, cs.active)) cs.active = null;
  return cs;
}

/* ---------- Planform 3D: the Configurations panel ---------- */
// host: { box, esc, fmt, objs(), get(), set(cs), pushUndo, refresh, applySizes, toast, download, name }
function installUI(H) {
  const P = typeof window !== 'undefined' && window.PlanformParams;
  let open = null;
  const css = document.createElement('style');
  css.textContent = `.cf-list{display:flex;flex-direction:column;gap:2px;font-size:12.5px}
.cf-row{display:flex;align-items:center;gap:6px;padding:2px 4px;border-radius:3px}
.cf-row span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-row button{border:1px solid var(--rule);background:var(--paper);border-radius:3px;font-size:11.5px;padding:0 6px}
.cf-item.open{border:1px solid var(--accent);border-radius:4px}
.cf-ed{padding:2px 6px 6px}
.cf-val{display:grid;grid-template-columns:auto 1fr auto;gap:4px;align-items:center;margin:2px 0}
.cf-val code{font-family:var(--f-mono);font-size:11.5px}
.cf-val input{font-family:var(--f-mono);font-size:12px;min-width:0;border:1px solid var(--rule);border-radius:3px;background:var(--paper);padding:1px 4px}
.cf-val button{border:none;background:none;color:var(--muted)}
.cf-sup{display:flex;flex-direction:column;gap:1px;max-height:140px;overflow:auto;font-size:12px}
.cf-bad{color:var(--err)}
.cf-tab{width:100%;border-collapse:collapse;font-size:11.5px;margin-top:4px;font-variant-numeric:tabular-nums}
.cf-tab th,.cf-tab td{border-bottom:1px solid var(--rule);padding:1px 3px;text-align:left}`;
  document.head.appendChild(css);
  const tables = () => P ? P.storedTables() : [];
  const cellKeys = () => { const out = []; for (const t of tables()) for (const c of t.cells) out.push(`${t.alias}.${c.name}`); return out; };
  function activate(name) {
    const cs = H.get(), c = byName(cs, name);
    cs.active = c ? c.name : null;
    if (P) { P.setOverrides(c ? c.values : {}); applied = JSON.stringify(c ? c.values || {} : {}); }
    if (H.apply) H.apply(cs, c); else apply(H.objs(), cs, c);
    const bad = H.applySizes ? H.applySizes() : 0; H.refresh();
    H.toast(c ? `${c.name} is active${bad ? `; ${bad} field${bad > 1 ? 's' : ''} could not take its values` : ''}.` : `Back to the ${H.noun || 'part'} as modelled.`, !!bad);
  }
  let applied = null; // the overrides in force, so undo and reload keep the active configuration's values
  function render() {
    const cs0 = H.get(), want = JSON.stringify(cs0.active ? (byName(cs0, cs0.active) || {}).values || {} : {});
    if (P && want !== applied) { P.setOverrides(JSON.parse(want)); applied = want; }
    const cs = H.get(), { esc } = H, its = H.items ? H.items() : items(H.objs()), keys = cellKeys(), label = Object.fromEntries(its.map(x => [x.key, x.label]));
    let h = `<div class="cf-list" role="radiogroup" aria-label="Active configuration"><label class="cf-row"><input type="radio" name="cfAct" value=""${!cs.active ? ' checked' : ''}><span>As modelled</span></label>`;
    for (const c of cs.list) {
      const errs = P ? check(P, tables(), c) : [];
      h += `<div class="cf-item${open === c.name ? ' open' : ''}"><label class="cf-row"><input type="radio" name="cfAct" value="${esc(c.name)}"${cs.active === c.name ? ' checked' : ''}><span>${esc(c.name)}</span>${errs.length ? '<b class="cf-bad" title="' + esc(errs.map(e => `${e.key}: ${e.error}`).join('\n')) + '">!</b>' : ''}<button data-cf="edit" data-n="${esc(c.name)}">${open === c.name ? 'Close' : 'Edit'}</button></label>`;
      if (open === c.name) {
        h += `<div class="cf-ed"><label class="prop"><span>Name</span><input data-cfname="${esc(c.name)}" value="${esc(c.name)}"></label><p class="sub">Parameter values</p>`;
        for (const [k, v] of Object.entries(c.values || {})) h += `<div class="cf-val"><code>${esc(k)}</code><input data-cfv="${esc(k)}" value="${esc(v)}" spellcheck="false" aria-label="${esc(k)} in ${esc(c.name)}"><button data-cf="vdel" data-k="${esc(k)}" aria-label="Remove ${esc(k)}">×</button></div>`;
        const freeKeys = keys.filter(k => !(k in (c.values || {})));
        h += freeKeys.length ? `<select data-cfadd aria-label="Set a parameter in this configuration"><option value="">Set a parameter…</option>${freeKeys.map(k => `<option>${esc(k)}</option>`).join('')}</select>` : (keys.length ? '' : '<p class="smsg">Add a parameter table in the workspace to vary sizes here.</p>');
        h += `${H.extra ? H.extra(c) : ''}<p class="sub">Suppressed</p><div class="cf-sup">${its.map(x => `<label><input type="checkbox" data-cfs="${esc(x.key)}"${(c.suppress || []).includes(x.key) ? ' checked' : ''}> ${esc(x.label)}</label>`).join('') || '<span class="smsg">Nothing to suppress yet.</span>'}</div>
          <div class="sbtns"><button class="btn" data-cf="capture" title="Suppress exactly what is hidden now">Use what is hidden now</button><button class="btn" data-cf="dup">Duplicate</button><button class="btn" data-cf="del">Delete</button></div></div>`;
      }
      h += '</div>';
    }
    h += `</div><div class="sbtns"><button class="btn" data-cf="add">Add configuration</button><button class="btn" data-cf="csv"${cs.list.length ? '' : ' disabled'}>Design table CSV</button><button class="btn" data-cf="load">Load table…</button><input type="file" accept=".csv,text/csv" data-cffile hidden></div>`;
    if (cs.list.length && P) {
      const ev = evaluate(P, tables(), cs), cols = columns(cs).params;
      if (cols.length) h += `<table class="cf-tab"><thead><tr><th></th>${cols.map(k => `<th>${esc(k.split('.')[1])}</th>`).join('')}</tr></thead><tbody>${ev.map(r => `<tr><td>${esc(r.name)}</td>${cols.map(k => `<td>${r.values[k].error ? '<span class="cf-bad">?</span>' : esc(r.values[k].text)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    H.box.innerHTML = h;
    H.box.dataset.labels = JSON.stringify(label);
  }
  const cap = c => H.capture ? H.capture(c) : capture(H.objs(), c);
  const edit = (f, keepActive = true) => { H.pushUndo(); const cs = H.get(); f(cs); H.set(cs); if (keepActive && cs.active) activate(cs.active); else { H.refresh(); } };
  H.box.addEventListener('change', e => {
    const t = e.target, cs = H.get(), c = byName(cs, open);
    if (t.name === 'cfAct') { H.pushUndo(); return activate(t.value || null); }
    if (t.dataset.cffile != null) { const f = t.files[0]; if (!f) return; f.text().then(txt => { try { const n = fromCSV(txt, cs); edit(x => { x.list = n.list; x.active = n.active; }); H.toast(`Design table loaded: ${n.list.length} configurations.`); } catch (err) { H.toast(`Can't use that design table: ${err.message}.`, true); } }); t.value = ''; return; }
    if (!c) return;
    if (t.dataset.cfname != null) { const v = t.value.trim(); if (!v || (v !== c.name && byName(cs, v))) { H.toast('Give it a name no other configuration has.', true); return render(); } return edit(x => { const cc = byName(x, open); if (x.active === cc.name) x.active = v; cc.name = v; open = v; }); }
    if (t.dataset.cfv != null) return edit(x => { byName(x, open).values[t.dataset.cfv] = t.value.trim() || '0'; });
    if (t.dataset.cfadd != null && t.value) { const k = t.value; let cur = ''; try { const [a, n] = k.split('.'); const tb = tables().find(z => z.alias === a), cell = tb && tb.cells.find(z => z.name === n); cur = cell ? cell.expr : ''; } catch (_) {} return edit(x => { byName(x, open).values[k] = cur || '0'; }); }
    if (H.extraChange && t.dataset.cfx != null) return edit(x => H.extraChange(t, byName(x, open)));
    if (t.dataset.cfs != null) return edit(x => { const cc = byName(x, open), s = new Set(cc.suppress || []); t.checked ? s.add(t.dataset.cfs) : s.delete(t.dataset.cfs); cc.suppress = [...s]; });
  });
  H.box.addEventListener('click', e => {
    const b = e.target.closest('[data-cf]'); if (!b) return;
    const a = b.dataset.cf, cs = H.get();
    if (a === 'edit') { e.preventDefault(); open = open === b.dataset.n ? null : b.dataset.n; return render(); }
    if (a === 'add') { const nm = uniqueName(cs); open = nm; return edit(x => { x.list.push(cap(newConfig(nm))); }, false); }
    if (a === 'csv') { H.download(new Blob([toCSV(cs, JSON.parse(H.box.dataset.labels || '{}'))], { type: 'text/csv' }), `${H.name()} design table.csv`); return; }
    if (a === 'load') return H.box.querySelector('[data-cffile]').click();
    const c = byName(cs, open); if (!c) return;
    if (a === 'vdel') return edit(x => { delete byName(x, open).values[b.dataset.k]; });
    if (a === 'capture') return edit(x => { cap(byName(x, open)); });
    if (a === 'dup') { const nm = uniqueName(cs, c.name); open = nm; return edit(x => { x.list.push(newConfig(nm, c)); }, false); }
    if (a === 'del') return edit(x => { x.list = x.list.filter(z => z.name !== open); if (x.active === open) { x.active = null; if (P) P.setOverrides({}); } open = null; });
  });
  return { render, activate };
}

return { empty, newConfig, uniqueName, byName, items, managed, apply, capture, asmItems, asmApply, asmCapture, workbookFor, check, evaluate, columns, toCSV, parseCSV, fromCSV, installUI };
});
