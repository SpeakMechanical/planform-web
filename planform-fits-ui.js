// Planform Fits in an assembly: suggested fits and tolerance stack-ups (the sums are planform-fits.js).
//
//   install(host) → { start('fit' | 'stack'), pick(hit), prompt(pick), chainOf(refA, refB) }
//   host: { A (PlanformAsm), $, esc, toast, getPick, setPick, comps, mates, byId, parts, refAt, refFrame, compName, mateLabel, isOpp,
//           markPick, leavePick, openModal, closeModal, askPart(comp, face, text), openPart(comp) }
//
// Fit: pick a round hole and the shaft in it, say what the pair should do; the class for each comes from fixed rules.
// Stack-up: pick two flat faces that look the same way or at each other; the sizes between them are found through the
// mates, each with the tolerance its part gives it, or the general one of ISO 2768-1. Every row can be changed.
(function (root) {
'use strict';
const CSS = `
.ft-res{border:1px solid var(--rule);border-radius:4px;background:var(--paper);padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:13.5px;line-height:1.45}
.ft-res b{font-family:var(--f-mono);font-weight:600}.ft-res p{margin:0}
.ft-put{display:flex;flex-wrap:wrap;gap:8px}
.ft-tab{width:100%;border-collapse:collapse;font-size:13px}.ft-wrap{overflow-x:auto}
.ft-tab th{text-align:left;font-weight:500;color:var(--muted);font-size:12px;padding:3px 6px;border-bottom:1px solid var(--rule)}
.ft-tab td{padding:3px 6px;border-bottom:1px solid var(--rule);vertical-align:middle}
.ft-tab input:not([type=checkbox]){width:100%;min-width:74px;border:1px solid var(--rule);background:var(--paper);border-radius:3px;padding:3px 6px;font-family:var(--f-mono);font-size:12.5px;color:var(--ink)}
.ft-tab input.bad{border-color:var(--err,#c0392b)}.ft-tab tr.off{opacity:.5}.ft-tab small{color:var(--muted);display:block}
.ft-bar{height:6px;border-radius:3px;background:var(--rule);width:80px;overflow:hidden}.ft-bar i{display:block;height:100%;background:var(--accent)}
.ft-num{font-family:var(--f-mono);white-space:nowrap}
.ft-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px 12px}
.ft-form label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--muted)}
.ft-form select,.ft-form input{border:1px solid var(--rule);background:var(--paper);border-radius:3px;padding:5px 6px;font-size:13px;color:var(--ink);min-width:0}
`;
function install(H) {
  const F = root.PlanformFits, { A, $, esc } = H, doc = root.document;
  const css = doc.createElement('style'); css.textContent = CSS; doc.head.appendChild(css);
  const mm = v => String(Math.round(v * 1e4) / 1e4), sgn = v => (v < 0 ? '−' : '') + mm(Math.abs(v));
  let fit = null, st = null;

  /* ---------- picking ---------- */
  function start(type) {
    const now = H.getPick(); if (now && now.type === type) return H.leavePick();
    if (H.comps().length < (type === 'fit' ? 2 : 1)) return H.toast(type === 'fit' ? 'Insert the two parts that fit together first.' : 'Insert the parts first.', true);
    H.setPick({ type, i: 0, refs: {}, tris: {} });
  }
  const prompt = p => p.type === 'fit' ? ['Fit', p.i ? 'Now pick the round face that goes with it on the other part.' : 'Pick the round face of a hole, or of the shaft that goes in it.'] : ['Tolerance stack-up', p.i ? 'Pick the second flat face: the distance between the two is worked out.' : 'Pick the first flat face.'];
  // is a round face a hole (its triangles look at the axis)?
  function isHole(P, tris, r) {
    let s = 0; for (const t of tris) {
      const i = 9 * t, a = [P[i], P[i + 1], P[i + 2]], u = [P[i + 3] - a[0], P[i + 4] - a[1], P[i + 5] - a[2]], v = [P[i + 6] - a[0], P[i + 7] - a[1], P[i + 8] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], c = [0, 1, 2].map(k => a[k] + (u[k] + v[k]) / 3 - r.p[k]), l = A.dot(c, r.n);
      s += A.dot(n, A.sub(c, A.mul(r.n, l)));
    }
    return s < 0;
  }
  function pick(h) {
    const p = H.getPick(); if (H.isOpp(H.byId(h.comp))) return H.toast('That is an opposite-hand mirror copy: pick the component it mirrors.', true);
    const { c, f, ref } = H.refAt(h);
    if (p.type === 'fit') {
      if (ref.type !== 'axis' || !ref.r) return H.toast('Pick a round face: a hole, pin or shaft.', true);
      const pt = H.parts.get(ref.inner != null ? null : c.part); if (!pt) return H.toast('Open the sub-assembly and pick the fit there.', true);
      ref.hole = isHole(pt.soup, f.tris, f);
      const a = p.refs.a;
      if (a && a.comp === ref.comp) return H.toast('Pick a face on another part.', true);
      if (a && a.hole === ref.hole) return H.toast(ref.hole ? 'Those are both holes. Pick the shaft or pin.' : 'Those are both shafts. Pick the hole.', true);
      if (a && Math.abs(a.r - ref.r) > 0.1 * Math.max(a.r, ref.r)) return H.toast(`Ø${mm(2 * a.r)} and Ø${mm(2 * ref.r)} are too different to be a fit.`, true);
    } else {
      if (ref.type !== 'plane') return H.toast('Pick a flat face.', true);
      if (p.refs.a) { const w = world(p.refs.a), v = world(ref); if (Math.abs(A.dot(w.n, v.n)) < 0.99999) return H.toast('The two faces are not parallel. Pick a face parallel to the first.', true); }
    }
    p.refs[p.i ? 'b' : 'a'] = ref; H.markPick(c, f.tris, ref.inner); p.i++; if (p.i < 2) return H.setPick(p, true);
    const { a, b } = p.refs; H.leavePick(); if (p.type === 'fit') openFit(a.hole ? a : b, a.hole ? b : a); else openStack(a, b);
  }
  const world = r => { const fr = H.refFrame(r); return { p: A.toWorld(fr.pose, r.p), n: A.unit(A.dirWorld(fr.pose, r.n)) }; };

  /* ---------- fits ---------- */
  const tolOn = r => { const pt = H.parts.get(H.byId(r.comp).part); return pt && F.diaTol(pt.tols, r.p, r.n, 2 * r.r); };
  function openFit(hole, shaft) { fit = { hole, shaft, purpose: 'slide', option: 'close', d: Math.round(2 * hole.r * 1000) / 1000 }; H.openModal('#mFit'); drawFit(); }
  function drawFit() {
    const hc = H.byId(fit.hole.comp), sc = H.byId(fit.shaft.comp), P = F.PURPOSES, o = P[fit.purpose].options; if (!o[fit.option]) fit.option = Object.keys(o)[0];
    let s = null, err = ''; try { s = F.suggest(fit.purpose, fit.d, fit.option); } catch (e) { err = e.message; }
    const th = tolOn(fit.hole), ts = tolOn(fit.shaft), off = Math.abs(fit.hole.r - fit.shaft.r) > 1e-3;
    let h = `<div class="ft-form"><label>What should it do? <select id="ftWhat">${Object.entries(P).map(([k, x]) => `<option value="${k}"${k === fit.purpose ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      <label>How? <select id="ftHow">${Object.entries(o).map(([k, x]) => `<option value="${k}"${k === fit.option ? ' selected' : ''}>${esc(x[0])}</option>`).join('')}</select></label></div>`;
    if (err) h += `<p class="hint">${esc(err)}</p>`;
    if (s) {
      const row = (what, name, cls, t) => `<p>${what}, ${esc(name)}: ${cls ? `<b>${cls}</b>` : 'the bearing’s own'} <span class="ft-num">Ø${mm(fit.d + t.lo)} to Ø${mm(fit.d + t.up)} mm</span></p>`;
      h += `<div class="ft-res">${row('Hole', H.compName(hc), s.holeCls, s.hole)}${row('Shaft', H.compName(sc), s.shaftCls, s.shaft)}<p>It is ${esc(F.fitText(s))}.</p><p class="hint">${esc(s.why)}</p></div><div class="ft-put">`
        + (s.holeCls ? `<button class="btn" data-ftput="hole">Put ${s.holeCls} on ${esc(H.compName(hc))}</button>` : '') + (s.shaftCls ? `<button class="btn" data-ftput="shaft">Put ${s.shaftCls} on ${esc(H.compName(sc))}</button>` : '') + '</div>';
    }
    if (off) h += `<p class="hint">The hole is modelled Ø${mm(2 * fit.hole.r)} and the shaft Ø${mm(2 * fit.shaft.r)}. Model both at the same size: the tolerance makes the gap.</p>`;
    if (th && ts && !off) h += `<p class="hint">Now: ${esc(th.text)} with ${esc(ts.text)}, ${esc(F.fitText(F.fitOf(th, ts)))}.</p>`;
    else if (th || ts) h += `<p class="hint">Now: ${th ? `the hole is ${esc(th.text)}` : `the shaft is ${esc(ts.text)}`}; the ${th ? 'shaft' : 'hole'} has no tolerance yet.</p>`;
    $('#ftOut').innerHTML = h; fit.s = s;
  }

  /* ---------- stack-ups ---------- */
  // the mates that fix where two faces are along n, in the assembly as it stands
  function joinsAlong(n) {
    const out = [], side = r => ({ comp: r.comp, s: A.dot(world(r).p, n) });
    for (const m of H.mates()) {
      if (m.off || m.lost || !m.a || !m.b || !H.byId(m.a.comp) || !H.byId(m.b.comp)) continue; const w = world(m.a), par = Math.abs(A.dot(w.n, n));
      const flat = m.a.type === 'plane' && m.b.type === 'plane' && par > 0.99999;
      if ((m.type === 'coincident' || m.type === 'distance') && flat) out.push({ name: H.mateLabel(m), a: side(m.a), b: side(m.b), up: 0, lo: 0 });
      else if (m.type === 'limitDistance' && flat) out.push({ name: H.mateLabel(m), a: side(m.a), b: side(m.b), min: +m.min, max: +m.max });
      else if (m.type === 'concentric' && par < 1e-4) { // a pin in a hole can sit off centre by half the clearance
        const ta = tolOn(m.a), tb = tolOn(m.b), ha = ta && ta.hole ? ta : tb && tb.hole ? tb : null, sh = ha === ta ? tb : ta;
        const c = ha && sh && !sh.hole ? Math.max(0, ha.d + ha.up - sh.d - sh.lo) / 2 : null; out.push({ name: H.mateLabel(m), a: side(m.a), b: side(m.b), up: c || 0, lo: -(c || 0), play: c == null });
      }
    }
    return out;
  }
  function chainOf(a, b) {
    const w = world(a), v = world(b); let n = w.n; if (A.dot(A.sub(v.p, w.p), n) < 0) n = A.mul(n, -1);
    const steps = F.chain({ comp: a.comp, s: A.dot(w.p, n) }, { comp: b.comp, s: A.dot(v.p, n) }, joinsAlong(n)); if (!steps) return null;
    return steps.map(x => {
      if (x.kind === 'mate') {
        const j = x.join; let up = j.up, lo = j.lo, note = j.play ? 'Play in the hole is not counted: give both diameters a tolerance.' : j.up > 0 ? 'Play between the hole and the pin.' : '';
        if (j.max != null) { const g = Math.abs(x.v); up = Math.max(0, j.max - g); lo = Math.min(0, j.min - g); note = 'What the limits allow.'; }
        return { on: true, name: j.name, v: x.v, up, lo, note, mate: true };
      }
      const c = H.byId(x.comp), pt = H.parts.get(c.part), back = A.dot(c.pose.p, n), np = A.unit(A.dirLocal ? A.dirLocal(c.pose, n) : local(c.pose, n)), t = F.lengthTol(pt && pt.tols, np, x.from - back, x.to - back), g = t || F.general(x.v);
      return { on: true, name: H.compName(c), v: x.v, up: g.up, lo: g.lo, note: t ? `${t.name} ${t.text}` : 'General tolerance (ISO 2768-m)' };
    });
  }
  const local = (pose, n) => [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(e => A.dot(A.dirWorld(pose, e), n));
  function openStack(a, b) {
    const steps = chainOf(a, b);
    if (!steps) return H.toast('The mates don’t tie those two faces together in that direction. Add the mate that sets the distance, then try again.', true);
    st = { steps, a: H.compName(H.byId(a.comp)), b: H.compName(H.byId(b.comp)), need: null }; $('#stNeed').value = ''; H.openModal('#mStack'); drawStack();
  }
  function drawStack() {
    const on = st.steps.filter(x => x.on), R = on.length ? F.stack(on) : null; let k = -1;
    $('#stRows').innerHTML = `<table class="ft-tab"><thead><tr><th></th><th>What</th><th>Size (mm)</th><th>Tolerance</th><th>Share</th></tr></thead><tbody>${st.steps.map((x, i) => {
      if (x.on) k++; const sh = x.on && R ? R.share[k] : 0;
      return `<tr class="${x.on ? '' : 'off'}"><td><input type="checkbox" data-st="${i}" data-k="on"${x.on ? ' checked' : ''} aria-label="Count ${esc(x.name)}"></td><td>${x.own ? `<input data-st="${i}" data-k="name" value="${esc(x.name)}" aria-label="Name">` : esc(x.name)}<small>${esc(x.note || '')}</small></td>
        <td><input data-st="${i}" data-k="v" value="${mm(x.v)}" inputmode="decimal" aria-label="Size of ${esc(x.name)}"></td><td><input data-st="${i}" data-k="tol" value="${x.up || x.lo ? esc(F.devText(x)) : '0'}" aria-label="Tolerance of ${esc(x.name)}"></td><td><span class="ft-num">${Math.round(sh * 100)} %</span><div class="ft-bar"><i style="width:${Math.round(sh * 100)}%"></i></div></td></tr>`;
    }).join('')}</tbody></table>`;
    let h = ''; const need = st.need;
    if (R) {
      const line = (label, r, tip) => { const ok = !need || (r.min >= need[0] - 1e-9 && r.max <= need[1] + 1e-9); return `<p>${label}: <b>${sgn(r.min)} to ${sgn(r.max)} mm</b> <span class="hint">(±${mm(r.tol)}) ${tip}${need ? ok ? ' It is inside what you need.' : ' It can go outside what you need.' : ''}</span></p>`; };
      h = `<p>From ${esc(st.a)} to ${esc(st.b)}: <b>${sgn(R.nominal)} mm</b> as drawn.</p>${line('Worst case', R.worst, 'Every part at its limit at once.')}${line('Likely (RSS)', R.rss, 'About 997 assemblies in 1000, if the sizes vary evenly round the middle.')}`;
      const tie = R.top >= 0 && on.filter((_, i) => R.share[i] > R.share[R.top] - 0.005).length > 1;
      if (tie) h += '<p>No single size matters most.</p>'; else if (R.top >= 0) h += `<p>${esc(on[R.top].name)} matters most: ${Math.round(R.share[R.top] * 100)} % of the worst case${R.share[R.top] > 0.3 && on.length > 1 ? '. Tighten it first' : ''}.</p>`;
    } else h = '<p>Tick at least one size.</p>';
    $('#stOut').innerHTML = `<div class="ft-res">${h}</div>`;
  }

  /* ---------- the dialogs ---------- */
  $('#mFit').addEventListener('change', e => { if (e.target.id === 'ftWhat') { fit.purpose = e.target.value; fit.option = ''; } else if (e.target.id === 'ftHow') fit.option = e.target.value; else return; const id = e.target.id; drawFit(); $('#' + id).focus(); });
  $('#mFit').addEventListener('click', e => { const b = e.target.closest('[data-ftput]'); if (!b) return; const k = b.dataset.ftput, r = fit[k]; H.askPart(H.byId(r.comp), r.face, k === 'hole' ? fit.s.holeCls : fit.s.shaftCls); });
  $('#mStack').addEventListener('change', e => {
    const t = e.target, x = st.steps[+t.dataset.st];
    if (t.id === 'stNeed') { const v = t.value.trim(), m = /^(-?\d*\.?\d+)\s*(?:to|\.\.|;)\s*(-?\d*\.?\d+)$/i.exec(v.replace(/−/g, '-')); if (v && !m) { H.toast('Write what you need like 0.1 to 0.5.', true); return; } st.need = m ? [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])] : null; return drawStack(); }
    if (!x) return; const k = t.dataset.k;
    if (k === 'on') x.on = t.checked; else if (k === 'name') x.name = t.value.trim() || 'Size';
    else if (k === 'v') { const v = parseFloat(t.value.replace('−', '-')); if (!Number.isFinite(v)) { H.toast('Type a number.', true); return drawStack(); } x.v = v; }
    else try { const v = t.value.trim(), r = !v || v === '0' ? { up: 0, lo: 0 } : F.resolve(v, Math.abs(x.v)); x.up = r.up; x.lo = r.lo; x.note = r.cls ? `Yours: ${r.cls}` : 'Yours'; } catch (err) { H.toast(err.message, true); }
    drawStack();
  });
  $('#stAdd').onclick = () => { st.steps.push({ on: true, own: true, name: 'Another size', v: 0, up: 0, lo: 0, note: 'Minus if it goes back the other way' }); drawStack(); const L = doc.querySelectorAll('#stRows [data-k="name"]'); L[L.length - 1].select(); };
  return { start, pick, prompt, chainOf, get fit() { return fit; }, get stack() { return st; } };
}
root.PlanformFitsUI = { install };
})(window);
