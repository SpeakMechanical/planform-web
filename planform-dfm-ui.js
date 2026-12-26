// Planform DFM, the user side: the Cost and checks block in Planform 3D's side panel, kept up to date as you model.
//
//   store(KEY, LS)  what the block, Cost and Make share: the part's process, quantity and quoted tooling (kept beside the
//                   part as KEY + '-dfm') and your shop's own rates and prices in ₹ ('planform-shop', for every part)
//   engine()        runs planform-dfm.js in planform-dfm-worker.js; a newer question drops the one before it
//   install(host)   the block. host: { sect, store, esc, toast, inr, part() → the shape or null, sig(), material(), setMaterial(key),
//                   mark(tris, level), clear(), select(ref), details() }
(function (root) {
'use strict';
const SHOP = 'planform-shop', USD = 84; // Make kept rates in US$ before it shared these; they were ₹ at 84
const read = (LS, k) => { try { return JSON.parse(LS.getItem(k)) || {}; } catch (_) { return {}; } };

function store(KEY, LS) {
  const subs = [], tl = read(LS, 'planform-tools-ui'), mk = read(LS, 'planform-make');
  const part = Object.assign({ process: '', qty: Math.max(1, Math.round(+tl.qty) || 10), tooling: {}, cutter: tl.laser === 'plasma' || ((mk.cam || {}).laser || {}).cutter === 'plasma' ? 'plasma' : 'laser', bends: 0, bendSetups: 1, bendLength: 0 }, read(LS, KEY + '-dfm'));
  // it may have come in with somebody else's file: numbers stay numbers
  const num = (v, a, b, d) => Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d; part.qty = Math.round(num(part.qty, 1, 1e6, 10)); part.bends = Math.round(num(part.bends, 0, 1000, 0)); part.bendSetups = Math.round(num(part.bendSetups, 1, 1000, 1)); part.bendLength = num(part.bendLength, 0, 1e5, 0);
  if (part.cutter !== 'plasma') part.cutter = 'laser'; if (!Object.hasOwn(root.PlanformDFM.PROCESSES, part.process)) part.process = ''; part.tooling = Object.fromEntries(Object.entries(part.tooling || {}).filter(x => Object.hasOwn(root.PlanformDFM.PROCESSES, x[0]) && +x[1] > 0).map(x => [x[0], +x[1]]));
  let shop = null; try { shop = JSON.parse(LS.getItem(SHOP)); } catch (_) {}
  if (!shop) { // the first time: bring over the ₹/kg list from Cost and the rates set in Make
    const own = tl.prices || {}; shop = { rates: {}, setup: {}, prices: {}, live: true };
    const M = { 'laser:steel': 'ms', 'laser:stainless': 'ss304', 'laser:aluminium': 'al5052', 'laser:acrylic': 'pmma', 'cnc:steel': 'ms' };
    for (const [k, v] of Object.entries(mk.prices || {})) if (+v > 0) shop.prices[M[k] || (k.startsWith('print:') ? k : k.split(':')[1])] = Math.round(v * USD * 100) / 100;
    for (const [k, v] of Object.entries(mk.rates || {})) { const [p, what] = k.split(':'); if (+v >= 0) for (const r of { laser: ['laser'], cnc: ['vmc'], print: ['fdm', 'sla', 'sls'] }[p] || []) shop[what === 'setup' ? 'setup' : 'rates'][r] = Math.round(v * USD * 100) / 100; }
    Object.assign(shop.prices, own);
  }
  shop = Object.assign({ rates: {}, setup: {}, prices: {}, live: true }, shop);
  const put = (k, v) => { try { LS.setItem(k, JSON.stringify(v)); } catch (_) {} }, tell = () => subs.forEach(f => f());
  // what planform-dfm.js is asked, the same for the block, Cost, Make and the parts list
  const opts = (material, x) => Object.assign({ material: JSON.parse(JSON.stringify(material)), qty: part.qty, process: part.process, cutter: part.cutter, bends: part.bends, bendSetups: part.bendSetups, bendLength: part.bendLength, tooling: part.tooling, shop: { rates: shop.rates, setup: shop.setup, prices: shop.prices } }, x);
  return { part, shop, opts, sub: f => subs.push(f), setPart(x) { Object.assign(part, x); put(KEY + '-dfm', part); tell(); }, setShop(x) { Object.assign(shop, x); put(SHOP, shop); tell(); } };
}

function engine() {
  let w = null, dead = false, seq = 0, busy = null, sent = new Set(), local = null;
  const stop = () => { if (w) w.terminate(); w = null; sent = new Set(); };
  function here(q) { // no worker (a page opened straight from a file): the same work on the page
    setTimeout(() => { if (busy !== q) return; busy = null; try { const D = root.PlanformDFM; if (!local || local.sig !== q.sig) local = { sig: q.sig, F: D.analyse(q.part()) }; q.ok(D.run(null, q.opts, local.F)); } catch (e) { q.no(e); } }, 20);
  }
  function ask(q, force) {
    if (dead) return here(q);
    if (!w) {
      try { w = new Worker('planform-dfm-worker.js'); } catch (_) { dead = true; return here(q); }
      w.onmessage = e => { const b = busy, d = e.data; if (!b || d.id !== b.id) return; if (d.need) return ask(b, true); busy = null; if (d.error) b.no(new Error(d.error)); else b.ok(d.result); };
      w.onerror = e => { if (e.preventDefault) e.preventDefault(); dead = true; stop(); if (busy) here(busy); };
    }
    const m = { id: q.id, sig: q.sig, opts: q.opts }; if (force || !sent.has(q.sig)) { m.part = q.part(); sent.add(q.sig); }
    w.postMessage(m);
  }
  return { get busy() { return !!busy; }, run: (sig, part, opts) => new Promise((ok, no) => { if (busy) { busy.no(Object.assign(new Error('replaced'), { replaced: true })); stop(); } busy = { id: ++seq, sig, part, opts, ok, no }; ask(busy); }), stop };
}

const CSS = `
#partDfm{margin-top:14px;padding-top:12px;border-top:1px solid var(--rule)}.props .prop.df-by{display:block}.df-by select{width:100%;margin:3px 0 4px;box-sizing:border-box}
.df-why{margin:0 0 6px;color:var(--muted);font-size:12px;line-height:1.4}.df-why::first-letter{text-transform:uppercase}
.df-cost{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:8px 0 2px}.df-cost b{font-size:19px;font-weight:600;font-variant-numeric:tabular-nums}
.df-cost .up{color:var(--err)}.df-cost .down{color:var(--ok)}.df-cost span{font-size:12px;font-variant-numeric:tabular-nums}.df-old{opacity:.55}
.df-h{margin:12px 0 4px;font-size:12.5px;font-weight:600}
.df-list details{border:1px solid var(--rule);border-left-width:3px;border-radius:4px;background:var(--paper);margin:4px 0;font-size:12.5px;line-height:1.4}
.df-list .fail{border-left-color:var(--err)}.df-list .warn{border-left-color:var(--warn)}.df-list .info{border-left-color:var(--muted)}
.df-list summary{padding:5px 8px;cursor:pointer;font-weight:500}.df-list details p{margin:0 8px 6px;color:var(--muted)}.df-list details p.fix{color:var(--ink)}
.df-ok{color:var(--ok);font-size:12.5px;margin:8px 0 0}
.df-save{list-style:none;margin:0;padding:0;font-size:12.5px;line-height:1.4}.df-save li{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid var(--rule)}
.df-save li::first-letter{text-transform:uppercase}.df-save b{display:block;color:var(--ok);font-weight:600;font-variant-numeric:tabular-nums}
.df-foot{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:12.5px}.df-foot label{display:flex;gap:5px;align-items:center}`;

function install(host) {
  const D = root.PlanformDFM; if (!D) return null;
  const { store: S, esc, inr } = host, doc = root.document, eng = engine(), st = doc.createElement('style'); st.textContent = CSS; doc.head.appendChild(st);
  let res = null, sig = '', asked = '', shape = '', timer = 0, was = null, delta = 0, error = '', shownAt = '', drawn = '';
  const rs = v => v < 100 ? inr(v).replace(/\.00$/, '') : inr(Math.round(v)).replace(/\.\d\d$/, '');
  function costRow() {
    const e = res.est; if (e.none) return `<p class="df-why">${esc(e.none)}</p>`;
    const t = e.tooling, d = Math.abs(delta) >= 0.5 ? `<span class="${delta > 0 ? 'up' : 'down'}" title="Since your last change to the shape">${delta > 0 ? '▲' : '▼'} ${rs(Math.abs(delta))}</span>` : '';
    return `<div class="df-cost" title="From typical shop rates and cutting tables, without GST. Not a quote."><b>≈ ${rs(e.unit)}</b><span>each</span>${d}<span style="color:var(--muted)">${rs(e.total)} for ${e.qty}</span></div>`
      + (t ? `<p class="df-why">${esc(t.label)}: ${rs(t.value)} once${t.quoted ? ', your quote' : `. Suppliers may ask ${rs(t.low)} to ${rs(t.high)}`}.</p><label class="prop"><span>${esc(t.label)} quote ₹</span><input id="dfTool" inputmode="decimal" placeholder="${Math.round(t.value)}" value="${t.quoted ? t.value : ''}"></label>` : '');
  }
  function html() {
    const P = S.part, auto = res && res.auto && res.process ? ` (${D.PROCESSES[res.process].label})` : '';
    const list = Object.entries(D.PROCESSES).map(([k, p]) => { const no = res && (res.options.find(o => o.key === k) || {}).no; return `<option value="${k}"${P.process === k ? ' selected' : ''}${no ? ` title="${esc(no)}"` : ''}>${p.label}${no ? ' (doesn’t suit)' : ''}</option>`; }).join('');
    let h = `<label class="prop df-by"><span>Made by</span><select id="dfProc"><option value="">Automatic${auto}</option>${list}</select></label>`;
    if (res && res.why) h += `<p class="df-why">${esc(res.why)}</p>`;
    h += `<label class="prop"><span>Quantity</span><input id="dfQty" inputmode="numeric" value="${P.qty}"></label>`;
    if (!S.shop.live && !res) h += '<p class="df-why">Live is off. Turn it on, or press Check now.</p>';
    else if (error) h += `<p class="smsg err">${esc(error)}</p>`;
    else if (!sig) h += '<p class="empty">The cost and what to watch for show here once there is a solid.</p>';
    else if (!res) h += '<p class="df-why" role="status">Working it out…</p>';
    if (res && sig) {
      const C = res.checks, bad = C.filter(c => c.level === 'fail').length, warn = C.filter(c => c.level === 'warn').length, note = C.filter(c => c.level === 'info').length;
      h += `<div class="${eng.busy || asked !== shownAt ? 'df-old' : ''}">${costRow()}`;
      if (bad || warn || note) h += `<p class="df-h">${[bad && `${bad} to fix`, warn && `${warn} to look at`, note && `${note} note${note > 1 ? 's' : ''}`].filter(Boolean).join(', ')}</p><div class="df-list">${C.map((c, i) => c.level === 'ok' ? '' : `<details class="${c.level}" data-df="${i}" name="df"><summary>${esc(c.title)}</summary><p>${esc(c.why)}</p>${c.fix ? `<p class="fix">${esc(c.fix)}</p>` : ''}</details>`).join('')}</div>`;
      else if (C.length) h += `<p class="df-ok">✓ ${esc(C[0].title)}: ${esc(C[0].why)}</p>`;
      if (res.pieces > 1) h += `<p class="df-why">${res.pieces} separate solids, priced as one piece. For a price each, make them separate parts of an assembly.</p>`;
      if (!res.sure) h += '<p class="df-why">Read from an imported shape, so holes and threads are guessed from its faces. Treat this as a rougher estimate.</p>';
      if (res.cheaper.length) h += `<p class="df-h">Cheaper if you…</p><ul class="df-save">${res.cheaper.map((c, i) => `<li><span>${esc(c.text)}<b>saves ${rs(c.save)} each</b></span>${c.kind === 'process' || c.kind === 'qty' || c.kind === 'material' ? `<button class="btn" data-dfuse="${i}">Try it</button>` : ''}</li>`).join('')}</ul>`;
      h += '</div>';
    }
    return h + `<div class="df-foot"><label><input type="checkbox" id="dfLive"${S.shop.live ? ' checked' : ''}> Live</label>${S.shop.live ? '' : '<button class="btn" id="dfNow">Check now</button>'}<button class="btn" id="dfMore">Breakdown and rates</button></div>`;
  }
  function draw() {
    const a = doc.activeElement, keep = a && host.sect.contains(a) && a.id, open = host.sect.querySelector('details[open]'), title = open && open.querySelector('summary').textContent;
    host.sect.innerHTML = `<div class="props">${html()}</div>`;
    if (title) { const d = [...host.sect.querySelectorAll('details')].find(x => x.querySelector('summary').textContent === title); if (d) { d.dataset.kept = shownAt === drawn ? 'all' : 'marks'; d.open = true; } }
    drawn = shownAt;
    if (keep) { const el = doc.getElementById(keep); if (el) el.focus(); }
  }
  async function go() {
    clearTimeout(timer); const now = host.sig(); if (now !== sig) host.clear(); sig = now;
    if (!sig) { asked = shownAt = shape = ''; res = was = null; delta = 0; error = ''; eng.stop(); return draw(); }
    const o = S.opts(host.material()), q = sig + JSON.stringify(o); if (q === asked) return; asked = q; const at = sig, moved = shape && shape !== at;
    try {
      const p = eng.run(at, host.part, o); draw(); const r = await p; if (asked !== q) return;
      const u = r.est.none ? null : r.est.unit; if (moved) delta = u != null && was != null ? u - was : 0; else if (!shape || (res && res.process !== r.process)) delta = 0;
      res = r; shape = at; was = u; error = ''; shownAt = q; draw(); if (host.done) host.done(r);
    } catch (e) { if (e.replaced || asked !== q) return; error = 'The check could not finish: ' + e.message; res = null; draw(); }
  }
  // called on every change to the scene; waits until it has settled
  function update() { clearTimeout(timer); if (S.shop.live) timer = setTimeout(go, 400); else if (host.sig() !== sig && res) { res = null; sig = ''; asked = shownAt = ''; host.clear(); draw(); } }
  host.sect.addEventListener('change', e => {
    const t = e.target, n = parseFloat(String(t.value).replace(/[,₹\s]/g, ''));
    if (t.id === 'dfProc') S.setPart({ process: t.value });
    else if (t.id === 'dfQty') S.setPart({ qty: Math.max(1, Math.min(1e6, Math.round(n) || 1)) });
    else if (t.id === 'dfTool') S.setPart({ tooling: Object.assign({}, S.part.tooling, { [res.process]: n > 0 ? n : undefined }) });
    else if (t.id === 'dfLive') { S.setShop({ live: t.checked }); }
  });
  host.sect.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
  host.sect.addEventListener('toggle', e => { // opening a check shows it on the model
    const d = e.target.closest('[data-df]'); if (!d) return; const kept = d.dataset.kept; delete d.dataset.kept; if (kept === 'all') return; if (!d.open) { if (!host.sect.querySelector('details[open]')) host.clear(); return; }
    const c = res && res.checks[+d.dataset.df]; if (!c) return; if (c.ref && !kept) host.select(c.ref); if (c.marks && c.marks.length) host.mark(c.marks, c.level); else host.clear();
  }, true);
  host.sect.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'dfNow') { asked = ''; go(); } else if (b.id === 'dfMore') host.details();
    else if (b.dataset.dfuse) { const c = res.cheaper[+b.dataset.dfuse]; if (c.kind === 'process') S.setPart({ process: c.process }); else if (c.kind === 'qty') S.setPart({ qty: c.qty }); else host.setMaterial(c.material); }
  });
  S.sub(() => { if (S.shop.live) { draw(); go(); } else { res = null; asked = shownAt = ''; draw(); } });
  draw();
  return { update, go, get result() { return res; }, get busy() { return eng.busy; } };
}
root.PlanformDFMUI = { store, engine, install };
})(typeof self !== 'undefined' ? self : this);
