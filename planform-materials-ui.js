// Planform materials, the user side in Planform 3D: the Part section of the side panel (material, overall size, volume,
// surface, mass, centre of gravity and the block to cut it from, kept up to date as you model) and the Material library
// dialog (search, compare, add materials of your own). The library and the arithmetic are planform-materials.js.
//
// install(host) → { value, material, set(value), update(), open() }. host: { sect: the section's box, KEY, LS, esc, toast,
//   solids() → [{ soup, volume (exact, or null) }] of the visible solids, sig() → text that changes when they do,
//   units() → 'mm' | 'in', changed(material, chosen: by the person now, or read when the part opened) }
(function (root) {
'use strict';
const M = root.PlanformMaterials, doc = root.document;
const CSS = `
.props .prop.mt-pick{display:block}.mt-pick select{width:100%;margin:3px 0 4px;box-sizing:border-box}
.mt-lib{width:min(980px,100%);height:min(640px,calc(100vh - 32px));display:flex;flex-direction:column}
.mt-body{display:grid;grid-template-columns:minmax(0,1fr) 290px;gap:14px;flex:1;min-height:0}
.mt-list{overflow:auto;border:1px solid var(--rule);border-radius:4px;background:var(--paper)}
.mt-list table{width:100%;border-collapse:collapse;font-size:12.5px}
.mt-list th{position:sticky;top:0;background:var(--panel);text-align:left;font-weight:500;color:var(--muted);padding:6px 8px;border-bottom:1px solid var(--rule)}
.mt-list td{padding:4px 8px;border-bottom:1px solid var(--rule)}
.mt-list .n{text-align:right;font-family:var(--f-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.mt-list tr.g td{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);background:var(--panel)}
.mt-list tr[data-mt]{cursor:pointer}.mt-list tr[data-mt]:hover{background:var(--accent-soft)}
.mt-list tr[aria-selected="true"]{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent)}
.mt-side{overflow:auto;font-size:13px}.mt-side h3{margin:0 0 2px;font-size:15px}
.mt-side form{display:flex;flex-direction:column;gap:7px}.mt-side form label{display:grid;grid-template-columns:118px 1fr;gap:8px;align-items:center}
.mt-side input,.mt-side select,.mt-find{border:1px solid var(--rule);background:var(--paper);color:var(--ink);border-radius:4px;padding:4px 6px;font:inherit;width:100%;box-sizing:border-box;min-width:0}
.mt-side p{margin:8px 0;color:var(--muted);font-size:12px}
@media (max-width:760px){.mt-body{grid-template-columns:1fr;grid-template-rows:1fr auto}}`;

function install(host) {
  if (!M) return null;
  const { LS, esc } = host, KEY = host.KEY + '-mat', get = () => { try { return LS.getItem(KEY); } catch (_) { return null; } };
  const css = doc.createElement('style'); css.textContent = CSS; doc.head.appendChild(css);
  let value = get(), last = '', timer = 0;
  const f = (v, d = 2) => String(+v.toFixed(d));

  /* ---------- the Part section ---------- */
  function readouts() {
    const S = host.solids(), n = S.reduce((s, x) => s + x.soup.length, 0); if (!n) return '<p class="empty">Size, volume and weight show here once there is a solid.</p>';
    const all = new Float64Array(n); let k = 0; for (const x of S) { all.set(x.soup, k); k += x.soup.length; }
    let vol = 0, exact = false; for (const x of S) if (x.volume != null) exact = true;
    if (exact) for (const x of S) vol += x.volume != null ? x.volume : M.summary(x.soup, value).volume;
    const r = M.summary(all, M.of(value), exact ? { volume: vol } : {}), inch = host.units() === 'in', q = inch ? 25.4 : 1, u = inch ? 'in' : 'mm', d = inch ? 3 : 2;
    const row = (lab, val, tip) => `<div class="prop"><span${tip ? ` title="${tip}"` : ''}>${lab}</span><output>${val}</output></div>`, xyz = (a, dd) => a.map(v => f(v / q, dd)).join(' × ');
    const mass = g => inch ? `${f(g / 453.59237, 3)} lb` : M.massText(g);
    return row('Size X × Y × Z', `${xyz(r.size, d)} ${u}`)
      + row('Volume', inch ? `${f(r.volume / 16387.064, 3)} in³` : `${f(r.volume / 1000)} cm³`) + row('Surface', inch ? `${f(r.surface / 645.16, 2)} in²` : `${f(r.surface / 100)} cm²`, 'Outside and inside faces together: the area to paint or plate')
      + row('Mass', `<b>${mass(r.mass)}</b>`, `${esc(r.material.label)}, ${f(r.material.density, 3)} g/cm³`)
      + (r.cog ? row('Centre of gravity', r.cog.map(v => f(v / q, d)).join(', ')) : '')
      + row('Cut from a block', `${xyz(r.block, d)} ${u}`, `The smallest block with 3 mm to machine off each side. The part uses ${f(r.used * 100, 0)} % of it.`) + row('Block mass', mass(r.blockMass));
  }
  function render() {
    host.sect.innerHTML = `<div class="props"><label class="prop mt-pick"><span>Material</span><select id="ptMat">${M.options(value, LS, esc)}</select></label>
      <div id="ptOut">${readouts()}</div><div class="sbtns"><button class="btn" id="ptLib">Material library…</button></div></div>`;
  }
  // called on every change to the scene; the sums are done once it has settled, and only if something did change
  function update() {
    clearTimeout(timer);
    timer = setTimeout(() => { const s = host.sig() + '|' + value + '|' + host.units(); if (s === last) return; last = s; const box = doc.getElementById('ptOut'); if (box) box.innerHTML = readouts(); else render(); }, 120);
  }
  function set(v, quiet) {
    value = v; try { LS.setItem(KEY, v); } catch (_) { host.toast('The browser could not store the material.', true); }
    last = ''; render(); host.changed(M.of(value), true);
    if (!quiet) host.toast(`Material: ${M.of(value).label}.`);
  }
  host.sect.addEventListener('change', e => { if (e.target.id === 'ptMat') set(e.target.value, true); });
  host.sect.addEventListener('click', e => { if (e.target.closest('#ptLib')) open(); });

  /* ---------- the Material library ---------- */
  const modal = doc.createElement('div'); modal.className = 'modal'; modal.id = 'mMaterials'; modal.hidden = true;
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'mtTitle');
  modal.innerHTML = `<div class="sheet mt-lib"><div class="mhead"><h2 id="mtTitle">Material library</h2><button class="btn" data-mta="close" aria-label="Close">✕</button></div>
    <input class="mt-find" id="mtFind" type="search" placeholder="Search: ss 304, is 2062, nylon…" aria-label="Search materials" autocomplete="off">
    <div class="mt-body"><div class="mt-list" id="mtList"></div><div class="mt-side" id="mtSide"></div></div></div>`;
  doc.body.appendChild(modal);
  const $ = q => modal.querySelector(q); let picked = '', edit = null;
  const shown = v => v == null ? '–' : f(v);
  function drawList() {
    const hits = M.search($('#mtFind').value, M.list(LS)); let h = '';
    for (const g of M.GROUPS) { const r = hits.filter(m => m.group === g); if (!r.length) continue;
      h += `<tr class="g"><td colspan="6">${esc(g)}</td></tr>` + r.map(m => { const v = M.store(m); return `<tr data-mt="${esc(v)}" tabindex="0" aria-selected="${v === picked}"><td>${esc(m.label)}${M.PLAIN.has(m.key) ? ' <span style="color:var(--muted)">(no grade)</span>' : ''}</td><td class="n">${f(m.density, 3)}</td><td class="n">${shown(m.E)}</td><td class="n">${shown(m.yield)}</td><td class="n">${shown(m.uts)}</td><td class="n">${shown(m.rate)}</td></tr>`; }).join(''); }
    $('#mtList').innerHTML = `<table><thead><tr><th>Material</th><th class="n">g/cm³</th><th class="n">E GPa</th><th class="n">Yield MPa</th><th class="n">Tensile MPa</th><th class="n">₹/kg</th></tr></thead><tbody>${h || '<tr><td colspan="6">Nothing matches. Add it as a material of your own.</td></tr>'}</tbody></table>`;
  }
  function drawSide() {
    if (edit) {
      const v = (k, lab, extra = '') => `<label>${lab}<input name="${k}" value="${esc(edit[k] ?? '')}" ${extra}></label>`, dec = 'inputmode="decimal"';
      $('#mtSide').innerHTML = `<h3>${edit.key ? 'Edit material' : 'New material'}</h3><form>${v('label', 'Name', 'required')}${v('std', 'Standard')}${v('density', 'Density g/cm³', dec + ' required')}${v('E', 'E GPa', dec)}${v('yield', 'Yield MPa', dec)}${v('uts', 'Tensile MPa', dec)}${v('rate', '₹ per kg', dec)}
        <label>Machines like<select name="like"><option value="">(not set)</option>${M.list().filter(m => m.cost).map(m => `<option value="${m.key}"${m.key === edit.like ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
        <div class="sbtns"><button class="btn primary" type="submit">Save material</button><button class="btn" type="button" data-mta="cancel">Cancel</button></div></form>
        <p>“Machines like” tells Cost and Make whose cutting speeds to use.</p>`;
      $('[name=label]').focus(); return;
    }
    const m = M.of(picked), used = M.store(M.of(value)) === M.store(m), row = (a, b) => b == null || b === '' ? '' : `<div class="prop"><span>${a}</span><output>${b}</output></div>`;
    $('#mtSide').innerHTML = `<h3>${esc(m.label)}</h3><div class="props">${row('Standard', esc(m.std))}${row('Density', f(m.density, 3) + ' g/cm³')}${row('Stiffness E', m.E && f(m.E) + ' GPa')}${row('Yield strength', m.yield && f(m.yield) + ' MPa')}${row('Tensile strength', m.uts && f(m.uts) + ' MPa')}${row('Typical price', m.rate && '₹' + f(m.rate) + '/kg')}</div>
      <div class="sbtns"><button class="btn primary" data-mta="use"${used ? ' disabled' : ''}>${used ? 'Used in this part' : 'Use in this part'}</button></div>
      <div class="sbtns"><button class="btn" data-mta="new">New material…</button><button class="btn" data-mta="copy">Copy as mine…</button>${m.own ? '<button class="btn" data-mta="edit">Edit…</button><button class="btn" data-mta="del">Delete</button>' : ''}</div>
      ${M.PLAIN.has(m.key) ? '<p>No grade chosen: good for a first weight. Pick a grade for strength and price.</p>' : '<p>Typical room-temperature values, for choosing and comparing. Use the standard or the mill certificate for a final design.</p>'}`;
  }
  function open() { value = get() ?? value; picked = M.store(M.of(value)); edit = null; $('#mtFind').value = ''; modal.hidden = false; drawList(); drawSide(); const r = $('tr[aria-selected="true"]'); if (r) r.scrollIntoView({ block: 'center' }); $('#mtFind').focus(); }
  const close = () => { modal.hidden = true; };
  $('#mtFind').addEventListener('input', drawList);
  const pick = tr => { picked = tr.dataset.mt; edit = null; for (const r of modal.querySelectorAll('[data-mt]')) r.setAttribute('aria-selected', String(r === tr)); drawSide(); };
  modal.addEventListener('dblclick', e => { const tr = e.target.closest('[data-mt]'); if (tr) { set(tr.dataset.mt); close(); } });
  modal.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { if (edit) { edit = null; drawSide(); } else close(); } const tr = e.target.closest('[data-mt]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(tr); } });
  modal.addEventListener('click', e => {
    if (e.target === modal) return close();
    const tr = e.target.closest('[data-mt]'); if (tr) return pick(tr);
    const b = e.target.closest('[data-mta]'); if (!b) return; const a = b.dataset.mta, m = M.of(picked);
    if (a === 'close') close();
    else if (a === 'use') { set(picked); close(); }
    else if (a === 'new') { edit = {}; drawSide(); }
    else if (a === 'copy') { edit = Object.assign({}, m, { key: '', label: m.label + ' (mine)', like: m.own ? m.like : m.cost ? m.key : '' }); drawSide(); }
    else if (a === 'edit') { edit = Object.assign({}, m); drawSide(); }
    else if (a === 'cancel') { edit = null; drawSide(); }
    else if (a === 'del') { M.removeOwn(m.key, LS); picked = M.store(M.of(value)); drawList(); drawSide(); render(); host.toast(`${m.label} is off your list. Parts that use it keep it.`); }
  });
  modal.addEventListener('submit', e => {
    e.preventDefault(); const was = edit.key ? M.store(M.of(picked)) : null;
    try { const o = Object.fromEntries(new FormData(e.target)); if (edit.key) o.key = edit.key; const m = M.saveOwn(o, LS); picked = M.store(m); edit = null; $('#mtFind').value = ''; if (was && was === M.store(M.of(value))) set(picked, true); drawList(); drawSide(); render(); host.toast(`${m.label} is in your materials.`); }
    catch (err) { host.toast(err.message, true); }
  });
  render(); if (value) host.changed(M.of(value), false);
  return { get value() { return value; }, get material() { return M.of(value); }, set, update, open };
}
root.PlanformMaterialsUI = { install };
})(typeof self !== 'undefined' ? self : this);
