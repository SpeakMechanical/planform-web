// Planform selection filter: pick only faces, only edges, only vertices or only bodies in the 3D views, or only
// some kinds of sketch entity in Planform 2D and the Sketcher. With no kind turned on everything can be picked;
// turning kinds on limits every pick to those kinds. The choice is kept per set in localStorage.
// No dependencies: window.PlanformSelFilter in the browser, require() in node.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSelFilter = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

// [kind, button label, what it picks]
const SETS = {
  model: [['face', 'FACE', 'faces'], ['edge', 'EDGE', 'edges'], ['vertex', 'VERTEX', 'vertices'], ['body', 'BODY', 'bodies']],
  sketch: [['point', 'POINT', 'points'], ['line', 'LINE', 'lines and polylines'], ['arc', 'ARC', 'arcs and circles'], ['curve', 'CURVE', 'splines and ellipses'],
    ['dim', 'DIM', 'dimensions and notes'], ['text', 'TEXT', 'text'], ['other', 'OTHER', 'hatches and everything else']],
};
// a Planform 2D entity's kind in the sketch set
const ENT_KIND = { point: 'point', line: 'line', xline: 'line', ray: 'line', poly: 'line', rect: 'line', arc: 'arc', circle: 'arc', spline: 'curve', ellipse: 'curve',
  dim: 'dim', rdim: 'dim', adim: 'dim', odim: 'dim', leader: 'dim', balloon: 'dim', gtol: 'dim', datum: 'dim', surf: 'dim', weld: 'dim', text: 'text', mtext: 'text' };
const entKind = e => (e && ENT_KIND[e.t]) || 'other';
const listText = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

// a filter for one set. opts: { store (localStorage or any getItem/setItem), key }
function create(set, opts = {}) {
  const defs = SETS[set]; if (!defs) throw Error(`No selection filter set "${set}".`);
  const kinds = defs.map(d => d[0]), store = opts.store || null, key = opts.key || 'planform-selfilter-' + set, subs = [];
  let on = new Set();
  try { const v = store && JSON.parse(store.getItem(key)); if (Array.isArray(v)) on = new Set(v.filter(k => kinds.includes(k))); } catch (_) {}
  const changed = () => { try { if (store) store.setItem(key, JSON.stringify([...on])); } catch (_) {} for (const fn of subs) fn(f); };
  const f = {
    set, kinds, defs,
    // may a pick of this kind be made?
    allows: kind => !on.size || on.has(kind),
    allowsEnt: e => !on.size || on.has(entKind(e)),
    active: () => on.size > 0,
    isOn: kind => on.has(kind),
    get: () => kinds.filter(k => on.has(k)),
    toggle(kind) { if (!kinds.includes(kind)) return f; on.has(kind) ? on.delete(kind) : on.add(kind); if (on.size === kinds.length) on.clear(); changed(); return f; },
    only(kind) { on = new Set(kinds.includes(kind) ? [kind] : []); changed(); return f; },
    setKinds(list) { on = new Set((list || []).filter(k => kinds.includes(k))); if (on.size === kinds.length) on.clear(); changed(); return f; },
    clear() { on.clear(); changed(); return f; },
    // the first candidate a pick may take: candidates in order of preference, each { kind, ... }
    first: cands => (cands || []).find(c => c && f.allows(c.kind)) || null,
    // "Picking only faces and edges", or '' when everything can be picked
    describe: () => on.size ? 'Picking only ' + listText(defs.filter(d => on.has(d[0])).map(d => d[2])) : '',
    // why a pick was refused, for the status line
    refusal: kind => `The selection filter is set to ${listText(defs.filter(d => on.has(d[0])).map(d => d[2]))}; ${(defs.find(d => d[0] === kind) || [0, 0, 'that'])[2]} can't be picked. Turn the filter off (ALL) to pick anything.`,
    onChange(fn) { subs.push(fn); return f; },
  };
  return f;
}

// the filter bar: a group of toggle buttons (the page's .tg style) with ALL to clear. Returns the element.
function mount(container, f, opts = {}) {
  const doc = container.ownerDocument, g = doc.createElement('span');
  if (!doc.getElementById('pf-selfilter-css')) { const st = doc.createElement('style'); st.id = 'pf-selfilter-css'; st.textContent = '.pf-selfilter{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}.pf-sf-lab{color:var(--muted,#5b6978);font-size:11px;letter-spacing:.04em}'; doc.head.appendChild(st); }
  g.className = opts.className || 'toggles pf-selfilter'; g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Selection filter');
  g.title = 'Selection filter: turn kinds on to pick only those; with none on, anything can be picked';
  const lab = doc.createElement('span'); lab.className = 'pf-sf-lab'; lab.textContent = opts.label || 'PICK'; g.appendChild(lab);
  const mk = (k, text, title) => { const b = doc.createElement('button'); b.type = 'button'; b.className = 'tg'; b.dataset.sf = k; b.textContent = text; b.title = title; g.appendChild(b); return b; };
  const all = mk('', 'ALL', 'Pick anything (clear the selection filter)');
  for (const [k, text, what] of f.defs) mk(k, opts.short && opts.short[k] || text, `Pick only ${what} (click more to add kinds)`);
  const paint = () => { for (const b of g.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sf ? f.isOn(b.dataset.sf) : !f.active())); };
  g.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (!b.dataset.sf) f.clear(); else if (e.shiftKey || e.ctrlKey || e.metaKey || f.active()) f.toggle(b.dataset.sf); else f.only(b.dataset.sf);
  });
  f.onChange(() => { paint(); if (opts.onChange) opts.onChange(f); }); paint();
  if (opts.before) container.insertBefore(g, opts.before); else container.appendChild(g);
  return g;
}

return { SETS, ENT_KIND, entKind, create, mount };
});
