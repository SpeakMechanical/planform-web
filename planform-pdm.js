// Planform PDM: local revisions of workspace documents, in the spirit of SolidWorks PDM Standard but for one
// person on one computer. Check in a document with a note to keep a numbered revision of it; compare any two
// revisions feature by feature; roll back to an earlier one (that becomes a new revision, so history is never lost);
// release a revision to lock the document (released revisions get letters A, B, C…) and revise it to edit again.
// Revisions live in a store: IndexedDB in the browser, or files in the desktop app (planform_server.py /api/pdm
// writes them under Documents/Planform/Revisions/<document id>/), or memory in tests.
// No dependencies: the workspace (planform.html) loads it as window.PlanformPDM, node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPDM = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* =================== stores: async get / put / del =================== */
function memoryStore() {
  const m = new Map();
  return { kind: 'memory', get: async k => m.has(k) ? JSON.parse(m.get(k)) : null, put: async (k, v) => { m.set(k, JSON.stringify(v)); }, del: async k => { m.delete(k); } };
}
function idbStore(name = 'planform-pdm') {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  return { kind: 'browser', get: async k => (await tx('readonly', s => s.get(k))) ?? null, put: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) };
}
// the desktop app's server keeps each value as a JSON file in the revisions folder
function httpStore(base = '') {
  const call = async (body) => {
    const r = await fetch(base + '/api/pdm', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error || 'The revisions folder could not be used'); return j;
  };
  return { kind: 'files', get: async k => (await call({ op: 'get', key: k })).value ?? null, put: (k, v) => call({ op: 'put', key: k, value: v }).then(() => {}), del: k => call({ op: 'del', key: k }).then(() => {}),
    where: async () => (await call({ op: 'where' })).path };
}

/* =================== feature trees and their differences =================== */
const clone = o => JSON.parse(JSON.stringify(o));
// a document as a flat list of nodes: { key, label, parent, data } in tree order
function tree(kind, doc) {
  const out = [], put = (key, label, parent, data) => out.push({ key, label, parent, data: JSON.stringify(data) });
  if (!doc) return out;
  if (kind === 'part') {
    for (const v of doc.vars || []) put('var:' + v.name, `Variable ${v.name}`, null, v);
    const walk = (o, parent) => {
      const key = (parent ? parent + '/' : '') + 'o:' + o.id, own = clone(o);
      delete own.children; if (own.params && own.params.features) delete own.params.features;
      put(key, `${o.name || o.kind} (${o.kind})`, parent, own);
      for (const f of (o.params && o.params.features) || []) put(key + '/f:' + f.id, `${f.name || f.type} (${f.type})`, key, f);
      (o.children || []).forEach((c, i) => walk(Object.assign({ id: c.id ?? 'c' + i }, c), key));
    };
    for (const o of doc.objs || []) walk(o, null);
  } else if (kind === 'assembly') {
    for (const c of doc.comps || []) put('c:' + c.id, `Component ${c.inst || c.id}`, null, c);
    for (const m of doc.mates || []) put('m:' + m.id, `Mate ${m.type} ${m.id}`, null, m);
  } else {
    for (const e of doc.ents || []) put('e:' + e.id, `${e.t} ${e.id}`, null, e);
    for (const c of doc.cons || []) put('k:' + c.id, `Constraint ${c.type || ''} ${c.id}`.replace(/\s+/g, ' '), null, c);
  }
  return out;
}
function changedFields(a, b) {
  const A = JSON.parse(a), B = JSON.parse(b), keys = new Set([...Object.keys(A), ...Object.keys(B)]), out = [];
  for (const k of keys) {
    if (JSON.stringify(A[k]) === JSON.stringify(B[k])) continue;
    if (A[k] && B[k] && typeof A[k] === 'object' && !Array.isArray(A[k]) && typeof B[k] === 'object') for (const f of changedFields(JSON.stringify(A[k]), JSON.stringify(B[k]))) out.push(k + '.' + f);
    else out.push(k);
  }
  return out;
}
// what changed from document a to document b: added, removed, changed (with the fields) and moved nodes
function diff(kind, a, b) {
  const ta = tree(kind, a), tb = tree(kind, b), ma = new Map(ta.map(n => [n.key, n])), mb = new Map(tb.map(n => [n.key, n])), out = [];
  for (const n of tb) if (!ma.has(n.key)) out.push({ type: 'added', key: n.key, label: n.label });
  for (const n of ta) if (!mb.has(n.key)) out.push({ type: 'removed', key: n.key, label: n.label });
  for (const n of tb) { const o = ma.get(n.key); if (o && o.data !== n.data) out.push({ type: 'changed', key: n.key, label: n.label, fields: changedFields(o.data, n.data) }); }
  // order among siblings that are in both
  const order = (t, m) => { const by = new Map(); for (const n of t) if (m.has(n.key)) { const k = n.parent || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(n.key); } return by; };
  const oa = order(ta, mb), ob = order(tb, ma);
  for (const [p, keys] of ob) { const prev = oa.get(p) || []; keys.forEach((k, i) => { if (prev[i] !== k && prev.includes(k) && prev.indexOf(k) !== i) out.push({ type: 'moved', key: k, label: mb.get(k).label, from: prev.indexOf(k), to: i }); }); }
  return out;
}
function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
const letters = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };

/* =================== the vault =================== */
// snap: { main: the document's JSON text, side: { suffix: text } } (its stored settings, meshes and studies)
function vault(store) {
  const metaKey = id => id + '/meta', revKey = (id, n) => id + '/r' + n;
  const meta = async (id) => (await store.get(metaKey(id))) || { id, revs: [], state: 'wip', locked: false };
  const save = m => store.put(metaKey(m.id), m);
  async function checkIn(doc, snap, note = '', opts = {}) {
    const m = await meta(doc.id);
    if (m.locked && !opts.force) throw new Error(`${doc.name} is released and locked. Revise it before checking in changes.`);
    const h = hash(snap.main + JSON.stringify(snap.side || {})), last = m.revs[m.revs.length - 1];
    if (last && last.hash === h && !opts.allowSame) return { rev: last, unchanged: true };
    const n = (last ? last.n : 0) + 1;
    await store.put(revKey(doc.id, n), snap);
    const rev = { n, at: opts.at || Date.now(), note: String(note).slice(0, 500), author: opts.author || '', hash: h, size: snap.main.length, state: 'wip', from: opts.from || null };
    Object.assign(m, { kind: doc.kind, name: doc.name }); m.revs.push(rev); m.state = 'wip';
    await save(m); return { rev, unchanged: false };
  }
  async function get(id, n) { const s = await store.get(revKey(id, n)); if (!s) throw new Error(`Revision ${n} is missing from the vault`); return s; }
  async function compare(id, n1, n2, current) {
    const m = await meta(id), A = JSON.parse((await get(id, n1)).main), B = n2 === 'current' ? JSON.parse(current.main) : JSON.parse((await get(id, n2)).main);
    return diff(m.kind, A, B);
  }
  // the snapshot of revision n, recorded as a new revision so the history stays a straight line
  async function rollBack(doc, n, note) {
    const m = await meta(doc.id);
    if (m.locked) throw new Error(`${doc.name} is released and locked. Revise it before rolling back.`);
    const snap = await get(doc.id, n);
    const r = await checkIn(doc, snap, note || `Rolled back to revision ${n}`, { allowSame: true, from: n });
    return { snap, rev: r.rev };
  }
  async function release(doc, n) {
    const m = await meta(doc.id); if (!m.revs.length) throw new Error('Check in a revision before releasing it.');
    const rev = n ? m.revs.find(r => r.n === n) : m.revs[m.revs.length - 1];
    rev.state = 'released'; rev.letter = letters(m.revs.filter(r => r.letter).length);
    m.state = 'released'; m.locked = true; await save(m); return rev;
  }
  async function revise(doc) { const m = await meta(doc.id); m.locked = false; m.state = 'wip'; await save(m); return m; }
  async function setLocked(doc, locked) { const m = await meta(doc.id); m.locked = !!locked; await save(m); return m; }
  async function remove(id) { const m = await meta(id); for (const r of m.revs) await store.del(revKey(id, r.n)); await store.del(metaKey(id)); }
  return { store, meta, checkIn, get, compare, rollBack, release, revise, setLocked, remove };
}

/* =================== workspace panel (browser only) =================== */
// host: { docs(), docById(id), snapshot(doc) -> snap, restore(doc, snap), toast(msg, err), esc(s) }
function mountWorkspace(host) {
  const $ = s => document.querySelector(s), esc = host.esc;
  let V = null, where = 'this browser', cur = null, cmp = [];
  const ready = (async () => {
    try { const r = await fetch('/api/ping', { cache: 'no-store' }); if (r.ok) { const s = httpStore(''); where = await s.where(); V = vault(s); return; } } catch (_) {}
    V = vault(typeof indexedDB !== 'undefined' ? idbStore() : memoryStore());
  })();
  const css = document.createElement('style');
  css.textContent = `.pdm{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:50}
.pdm[hidden]{display:none}.pdm .box{background:var(--panel,#fff);color:var(--ink,#222);border:1px solid var(--line,#ccc);border-radius:10px;width:min(760px,94vw);max-height:86vh;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.25)}
.pdm header{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line,#ddd)}.pdm header h2{font-size:15px;margin:0;flex:1}
.pdm .body{padding:12px 16px;overflow:auto}.pdm table{width:100%;border-collapse:collapse;font-size:13px}.pdm td,.pdm th{padding:5px 6px;border-bottom:1px solid var(--line,#eee);text-align:left;vertical-align:top}
.pdm .st{font-size:11px;padding:1px 6px;border-radius:8px;background:var(--hover,#eee)}.pdm .st.rel{background:#2e7d32;color:#fff}.pdm .row{display:flex;gap:8px;align-items:center;margin:8px 0}
.pdm input[type=text]{flex:1;padding:6px 8px;border:1px solid var(--line,#ccc);border-radius:6px;background:transparent;color:inherit}.pdm button{padding:5px 10px;border-radius:6px;border:1px solid var(--line,#ccc);background:transparent;color:inherit;cursor:pointer}
.pdm button.pri{background:var(--accent,#2563eb);color:#fff;border-color:transparent}.pdm .diff li{margin:2px 0}.pdm .add{color:#2e7d32}.pdm .rem{color:#c62828}.pdm .chg{color:#b26a00}.pdm .muted{opacity:.7;font-size:12px}`;
  document.head.appendChild(css);
  const box = document.createElement('div'); box.className = 'pdm'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Revisions');
  document.body.appendChild(box);
  const when = t => new Date(t).toLocaleString();
  async function render(diffHtml = '') {
    const d = host.docById(cur); if (!d) return close();
    const m = await V.meta(d.id), revs = m.revs.slice().reverse();
    box.innerHTML = `<div class="box"><header><h2>Revisions of ${esc(d.name)}</h2><span class="st${m.locked ? ' rel' : ''}">${m.locked ? 'Released · locked' : 'Work in progress'}</span><button data-pdm="close" aria-label="Close">Close</button></header>
<div class="body"><div class="row"><input type="text" id="pdmNote" placeholder="What changed (check-in note)" maxlength="500"${m.locked ? ' disabled' : ''}><button class="pri" data-pdm="in"${m.locked ? ' disabled' : ''}>Check in</button>
${m.locked ? '<button data-pdm="revise">Revise</button>' : `<button data-pdm="release"${m.revs.length ? '' : ' disabled'}>Release</button>`}</div>
<p class="muted">Kept in ${esc(where)}. Pick two revisions (or one and the current state) to compare their feature trees.</p>
${revs.length ? `<table><thead><tr><th></th><th>Rev</th><th>Checked in</th><th>Note</th><th></th></tr></thead><tbody>${revs.map(r => `<tr>
<td><input type="checkbox" data-cmp="${r.n}" aria-label="Compare revision ${r.n}"${cmp.includes(r.n) ? ' checked' : ''}></td>
<td><b>${r.n}</b>${r.letter ? ` <span class="st rel">${r.letter}</span>` : ''}</td><td>${esc(when(r.at))}</td><td>${esc(r.note || '')}${r.from ? ` <span class="muted">(from ${r.from})</span>` : ''}</td>
<td><button data-pdm="back" data-n="${r.n}"${m.locked ? ' disabled' : ''}>Roll back</button></td></tr>`).join('')}</tbody></table>
<div class="row"><button data-pdm="cmp">Compare selected</button><button data-pdm="cmpcur">Compare with current</button></div>` : '<p>No revisions yet. Check in to keep the first one.</p>'}
<div id="pdmDiff">${diffHtml}</div></div></div>`;
  }
  const diffHtml = (title, list) => `<h3 style="font-size:13px">${esc(title)}</h3>` + (list.length ? `<ul class="diff">${list.map(x => `<li class="${{ added: 'add', removed: 'rem', changed: 'chg', moved: '' }[x.type]}">${x.type}: ${esc(x.label)}${x.fields ? ` <span class="muted">(${esc(x.fields.join(', '))})</span>` : ''}${x.type === 'moved' ? ` <span class="muted">(${x.from + 1} → ${x.to + 1})</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted">No differences in the feature tree.</p>');
  async function open(id) { await ready; cur = id; cmp = []; box.hidden = false; await render(); const n = $('#pdmNote'); if (n && !n.disabled) n.focus(); }
  function close() { box.hidden = true; cur = null; }
  const run = fn => fn().catch(err => host.toast(err.message, true));
  box.addEventListener('click', e => run(async () => {
    if (e.target === box) return close();
    const c = e.target.closest('[data-cmp]'); if (c) { const n = +c.dataset.cmp; cmp = c.checked ? cmp.concat(n).slice(-2) : cmp.filter(x => x !== n); return render($('#pdmDiff').innerHTML); }
    const b = e.target.closest('[data-pdm]'); if (!b) return; const d = host.docById(cur), act = b.dataset.pdm;
    if (act === 'close') return close();
    if (act === 'in') { const r = await V.checkIn(d, host.snapshot(d), $('#pdmNote').value); host.toast(r.unchanged ? `No changes since revision ${r.rev.n}.` : `Checked in ${d.name} as revision ${r.rev.n}.`); return render(); }
    if (act === 'release') { const r = await V.release(d); host.toast(`Released revision ${r.n} as ${r.letter}. ${d.name} is locked.`); return render(); }
    if (act === 'revise') { await V.revise(d); host.toast(`${d.name} is open for changes again.`); return render(); }
    if (act === 'back') {
      const n = +b.dataset.n;
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirm roll back'; return; }
      // keep what is there now before replacing it, unless it is already a revision
      await V.checkIn(d, host.snapshot(d), 'Before rolling back');
      const r = await V.rollBack(d, n); host.restore(d, r.snap); host.toast(`Rolled ${d.name} back to revision ${n} (now revision ${r.rev.n}).`); return render();
    }
    if (act === 'cmp' || act === 'cmpcur') {
      const m = await V.meta(d.id), sel = cmp.slice().sort((x, y) => x - y);
      if (act === 'cmp' && sel.length !== 2) return host.toast('Tick two revisions to compare.', true);
      if (act === 'cmpcur' && sel.length < 1 && !m.revs.length) return;
      const a = act === 'cmp' ? sel[0] : (sel[sel.length - 1] || m.revs[m.revs.length - 1].n), bb = act === 'cmp' ? sel[1] : 'current';
      const list = await V.compare(d.id, a, bb, host.snapshot(d));
      return render(diffHtml(`Revision ${a} → ${bb === 'current' ? 'current state' : 'revision ' + bb}`, list));
    }
  }));
  box.addEventListener('keydown', e => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && e.target.id === 'pdmNote') box.querySelector('[data-pdm="in"]').click(); });
  return { open, close, get vault() { return V; }, ready, meta: async id => { await ready; return V.meta(id); } };
}

return { memoryStore, idbStore, httpStore, tree, diff, hash, vault, mountWorkspace };
});
