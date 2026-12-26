// Planform PDF: a small vector PDF writer, written out in code with no library.
//
//   const d = PDF.doc({ title })        a document
//   const pg = d.page(420, 297)         a page in millimetres (an A3 landscape sheet: MediaBox 1190.55 × 841.89 pt)
//   pg.style({ lw: 0.5, dash: [3, 0.75], color: '#000' }); pg.line(x0, y0, x1, y1); pg.text(x, y, 'Ø12', { h: 3.5 })
//   d.bytes()                           -> Uint8Array, a PDF 1.4 file
//
// Every page draws in millimetres with the origin at the lower left and y up (the same as a Planform drawing);
// one `cm` at the top of each content stream maps mm to points, so a 0.5 mm line is written `0.5 w`.
// Text uses the standard Helvetica, Helvetica-Bold and Courier fonts in WinAnsi encoding: every PDF reader has
// them, so nothing needs embedding. The rupee sign is not in those fonts, so ₹ is written "Rs ".
//
//   drawing(d, plot, opts)   a page from a plot (planform-plot.js): true sheet size, ISO 128 line weights and
//                            dashes per layer, filled arrowheads, text in ISO 3098 lettering heights
//   report(d, spec)          A4 portrait report pages: title, key-value lines, tables with totals, paragraphs;
//                            flows onto as many pages as it needs (parts lists, cost estimates, RFQs)
//
// No dependencies: pages load it as window.PlanformPDF, node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPDF = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const PT = 72 / 25.4;                                    // points per millimetre
// ISO 216 sheets, landscape (drawings); report() turns A4 to portrait
const SIZES = { A0: [1189, 841], A1: [841, 594], A2: [594, 420], A3: [420, 297], A4: [297, 210] };
const FONTS = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Courier' };
const CAP = 0.718;                                       // Helvetica cap height per em: lettering height h -> size h / CAP

/* ---------------------------------------------------------------- text */
// Helvetica advance widths (1/1000 em) for 32..126; Latin-1 letters take 556 (close enough for layout)
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667,
  944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// WinAnsi codes 128..159 (cp1252) by Unicode
const CP1252 = { 0x20ac: 128, 0x201a: 130, 0x0192: 131, 0x201e: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02c6: 136, 0x2030: 137, 0x0160: 138,
  0x2039: 139, 0x0152: 140, 0x017d: 142, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x02dc: 152,
  0x2122: 153, 0x0161: 154, 0x203a: 155, 0x0153: 156, 0x017e: 158, 0x0178: 159 };
const SUBST = { '₹': 'Rs ', '−': '-', '≈': '~', '≤': '<=', '≥': '>=', '→': '->', '⌀': 'Ø', ' ': ' ', ' ': ' ', ' ': ' ', '✓': 'v', '⌴': '', '⌵': 'V' };
// a JS string -> WinAnsi byte codes
function winAnsi(s) {
  const out = [];
  for (const ch of String(s)) {
    if (SUBST[ch] !== undefined) { for (const c of SUBST[ch]) out.push(c.charCodeAt(0)); continue; }
    const u = ch.codePointAt(0);
    if (u >= 32 && u < 127) out.push(u); else if (u >= 160 && u <= 255) out.push(u); else if (CP1252[u]) out.push(CP1252[u]); else if (u === 9) out.push(32); else out.push(63);
  }
  return out;
}
// width of s in em at size 1 (font F1/F2 Helvetica, F3 Courier)
function textWidth(s, font = 'F1') {
  let w = 0;
  for (const c of winAnsi(s)) w += font === 'F3' ? 600 : c >= 32 && c <= 126 ? HELV[c - 32] : c === 0xd8 || c === 0xd7 ? 778 : c === 0xb0 ? 400 : 556;
  return w / 1000 * (font === 'F2' ? 1.05 : 1);
}
// a PDF literal string from byte codes
const lit = codes => '(' + codes.map(c => c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c)).join('') + ')';

/* ---------------------------------------------------------------- numbers and colours */
const n = v => { const r = Math.round(v * 1000) / 1000; return String(Object.is(r, -0) ? 0 : r); };
function rgb(c) {
  if (Array.isArray(c)) return c;
  if (typeof c === 'string' && /^#[0-9a-f]{3}$/i.test(c)) c = '#' + c.slice(1).split('').map(x => x + x).join('');
  if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
  return [0, 0, 0];
}

/* ---------------------------------------------------------------- pages */
function makePage(w, h) {
  const ops = [`${n(PT)} 0 0 ${n(PT)} 0 0 cm`, '1 J 1 j'];
  let cur = {};
  const pg = {
    w, h, ops,
    // line width (mm), dash pattern (mm, [] for solid), stroke and fill colour, line cap (0 butt, 1 round)
    style(s = {}) {
      if (s.lw !== undefined && s.lw !== cur.lw) { ops.push(`${n(s.lw)} w`); cur.lw = s.lw; }
      if (s.dash !== undefined) { const d = (s.dash || []).map(n).join(' '); if (d !== cur.dash) { ops.push(`[${d}] 0 d`); cur.dash = d; } }
      if (s.cap !== undefined && s.cap !== cur.cap) { ops.push(`${s.cap} J`); cur.cap = s.cap; }
      if (s.color !== undefined) { const c = rgb(s.color).map(n).join(' '); if (c !== cur.color) { ops.push(`${c} RG ${c} rg`); cur.color = c; } }
      return pg;
    },
    line(x0, y0, x1, y1) { ops.push(`${n(x0)} ${n(y0)} m ${n(x1)} ${n(y1)} l S`); return pg; },
    poly(pts, closed, mode = 'S') {
      if (pts.length < 2) return pg;
      ops.push(pts.map((p, i) => `${n(p[0])} ${n(p[1])} ${i ? 'l' : 'm'}`).join(' ') + (closed ? ' h' : '') + ' ' + (mode === 'S' && closed ? 's' : mode));
      return pg;
    },
    rect(x, y, rw, rh, mode = 'S') { ops.push(`${n(x)} ${n(y)} ${n(rw)} ${n(rh)} re ${mode}`); return pg; },
    // an arc from a0 to a1 (radians, anticlockwise) as cubic Béziers, a quarter turn at most each
    arc(cx, cy, r, a0, a1, mode = 'S', join = false) {
      let sw = a1 - a0; while (sw <= 1e-12) sw += 2 * Math.PI;
      const k = Math.ceil(sw / (Math.PI / 2) - 1e-9), da = sw / k, t = 4 / 3 * Math.tan(da / 4), parts = [];
      const P = a => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      const s = P(a0); parts.push(`${n(s[0])} ${n(s[1])} ${join ? 'l' : 'm'}`);
      for (let i = 0; i < k; i++) {
        const b0 = a0 + i * da, b1 = b0 + da, p0 = P(b0), p1 = P(b1);
        parts.push(`${n(p0[0] - t * r * Math.sin(b0))} ${n(p0[1] + t * r * Math.cos(b0))} ${n(p1[0] + t * r * Math.sin(b1))} ${n(p1[1] - t * r * Math.cos(b1))} ${n(p1[0])} ${n(p1[1])} c`);
      }
      ops.push(parts.join(' ') + (mode ? ' ' + mode : ''));
      return pg;
    },
    circle(cx, cy, r, mode = 'S') { pg.arc(cx, cy, r, 0, 2 * Math.PI, ''); ops.push('h ' + (mode === 'S' ? 'S' : mode)); return pg; },
    // text at (x, y) on its baseline: h is the capital height in mm (ISO 3098), align left | center | right, rot in radians
    text(x, y, s, o = {}) {
      const codes = winAnsi(s); if (!codes.length) return pg;
      const font = o.font || 'F1', size = o.size || (o.h || 3.5) / CAP, w = textWidth(s, font) * size;
      const dx = o.align === 'center' ? -w / 2 : o.align === 'right' ? -w : 0, rot = o.rot || 0, c = Math.cos(rot), sn = Math.sin(rot);
      const tx = x + dx * c, ty = y + dx * sn;
      const col = o.color !== undefined ? rgb(o.color).map(n).join(' ') + ' rg ' : '';
      ops.push(`BT ${col}/${font} ${n(size)} Tf ${n(c)} ${n(sn)} ${n(-sn)} ${n(c)} ${n(tx)} ${n(ty)} Tm ${lit(codes)} Tj ET`);
      if (col) ops.push(`${cur.color || '0 0 0'} rg`);
      return pg;
    },
    raw(op) { ops.push(op); return pg; },
  };
  return pg;
}

/* ---------------------------------------------------------------- the document */
function doc(meta = {}) {
  const pages = [];
  const d = {
    pages, meta,
    page(w, h) { const p = makePage(w, h); pages.push(p); return p; },
    // the PDF file: objects 1 catalog, 2 pages, 3.. fonts, info, then a page and its contents per page
    bytes() {
      const objs = [];                                     // objs[i] is object i + 1
      const add = s => { objs.push(s); return objs.length; };
      add('<< /Type /Catalog /Pages 2 0 R >>');
      add(null);                                           // pages, filled in below
      const fontIds = Object.entries(FONTS).map(([k, f]) => [k, add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`)]);
      const fonts = '<< ' + fontIds.map(([k, id]) => `/${k} ${id} 0 R`).join(' ') + ' >>';
      const date = (meta.date || new Date()).toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const info = add(`<< /Title ${lit(winAnsi(meta.title || 'Planform'))} /Producer (Planform) /Creator (Planform) /CreationDate (D:${date}Z) >>`);
      const kids = [];
      for (const p of pages) {
        const body = p.ops.join('\n'), bytes = latin1(body);
        const cid = add(`<< /Length ${bytes.length} >>\nstream\n${body}\nendstream`);
        kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.w * PT)} ${n(p.h * PT)}] /Resources << /Font ${fonts} >> /Contents ${cid} 0 R >>`));
      }
      objs[1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
      let out = '%PDF-1.4\n%âãÏÓ\n'; const offs = [];
      objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
      const xref = out.length;
      out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
      out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return latin1(out);
    },
  };
  return d;
}
// every char of s is a byte (content streams only hold WinAnsi codes written as escapes, so this is safe)
function latin1(s) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; }

/* ---------------------------------------------------------------- drawings */
// ISO 128-20 line elements as multiples of the line width d: dashed 12d dash 3d gap, long-dash dot 24d 3d 0.5d 3d,
// long-dash double-dot 24d 3d 0.5d 3d 0.5d 3d. Narrow lines are 0.25 mm in line group 0.5, so a hidden line is 3 + 0.75.
function dashFor(lt, lw) {
  const d = Math.max(0.25, lw || 0.25);
  if (lt === 'hidden' || lt === 'dashed') return [12 * d, 3 * d];
  if (lt === 'center') return [24 * d, 3 * d, 0.5 * d, 3 * d];
  if (lt === 'phantom') return [24 * d, 3 * d, 0.5 * d, 3 * d, 0.5 * d, 3 * d];
  return [];
}
// plot: { frame: { x0, y0, w, h } (the page in plot mm), scale?, layers: [{ name, lw, lt, color, vis, items }] }
// opts: { color: 'black' (default, a print) | 'layer' }
function drawing(d, plot, opts = {}) {
  const F = plot.frame, s = opts.scale || 1, pg = d.page(F.w * s, F.h * s), mono = opts.color !== 'layer';
  const X = p => (p[0] - F.x0) * s, Y = p => (p[1] - F.y0) * s;
  for (const L of plot.layers) {
    if (L.vis === false || !L.items.length) continue;
    const col = mono ? '#000000' : (L.color === 'ink' || !L.color ? '#000000' : L.color), lw = L.lw || 0.25;
    for (const it of L.items) {
      const w = it.lw || lw, dash = it.t === 'text' || it.t === 'solid' || it.t === 'dot' || it.solid ? [] : dashFor(L.lt, w).map(v => v * s);
      pg.style({ lw: w * s, dash, color: col, cap: dash.length ? 0 : 1 });
      switch (it.t) {
        case 'line': pg.line(X(it.a), Y(it.a), X(it.b), Y(it.b)); break;
        case 'poly': pg.poly((it.tess || it.pts).map(p => [X(p), Y(p)]), it.closed, it.fill ? 'f' : 'S'); break;
        case 'ellipse': pg.poly(it.pts.map(p => [X(p), Y(p)]), it.a0 == null); break;
        case 'dot': pg.circle(X(it.c), Y(it.c), it.r * s, 'f'); break;
        case 'spline': pg.poly(it.pts.map(p => [X(p), Y(p)]), false); break;
        case 'circle': pg.circle(X(it.c), Y(it.c), it.r * s); break;
        case 'arc': pg.arc(X(it.c), Y(it.c), it.r * s, it.a0, it.a1); break;
        case 'solid': pg.poly(it.pts.map(p => [X(p), Y(p)]), true, 'f'); break;
        case 'text': pg.text(X(it.p), Y(it.p), it.s, { h: it.h * s, rot: it.rot || 0, align: it.align, font: it.font }); break;
      }
    }
  }
  return pg;
}

/* ---------------------------------------------------------------- reports */
// spec: { title, subtitle, blocks: [ { h: 'Heading' } | { p: 'text' } | { kv: [[k, v], ...] }
//         | { table: { cols: [{ label, w (mm), align }], rows: [[...]], total: [...] } } | { gap: mm } ], footer }
// A4 portrait, 15 mm margins, 9 pt body text. Long tables carry on to the next page with their header repeated.
function report(d, spec) {
  const W = 210, H = 297, M = 15, LH = 4.6;
  const cap = pt => pt * 25.4 / 72 * CAP;                // capital height (mm) of a size in points
  let pg, y, num = 0;
  const pagesBefore = d.pages.length;
  const newPage = () => {
    pg = d.page(W, H); num++; y = H - M;
    pg.style({ lw: 0.25, color: '#000000', dash: [] });
    if (num === 1) {
      pg.text(M, y - 6, spec.title || 'Report', { h: cap(16), font: 'F2' }); y -= 10;
      if (spec.subtitle) { pg.text(M, y - 3, spec.subtitle, { h: cap(9.5), color: '#444444' }); y -= 6; }
      pg.line(M, y, W - M, y); y -= 6;
    } else { pg.text(M, y - 3, (spec.title || 'Report') + ' (continued)', { h: cap(9), font: 'F2' }); y -= 8; }
  };
  const need = mm => { if (y - mm < M + 8) newPage(); };
  const wrap = (s, width, size) => {
    const words = String(s).split(/\s+/), lines = []; let cur = '';
    for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (textWidth(t) * size * 25.4 / 72 > width && cur) { lines.push(cur); cur = wd; } else cur = t; }
    if (cur) lines.push(cur); return lines;
  };
  const fit = (s, width, size, font) => { s = String(s); while (s.length > 1 && textWidth(s, font) * size * 25.4 / 72 > width) s = s.slice(0, -2) + '…'; return s; };
  newPage();
  for (const b of spec.blocks || []) {
    if (b.gap) { y -= b.gap; continue; }
    if (b.h) { need(12); y -= 3; pg.text(M, y - 3.5, b.h, { h: cap(11), font: 'F2' }); y -= 7; continue; }
    if (b.p) { for (const ln of wrap(b.p, W - 2 * M, 9)) { need(LH); pg.text(M, y - 3.2, ln, { h: cap(9) }); y -= LH; } y -= 1.5; continue; }
    if (b.kv) { for (const [k, v] of b.kv) { need(LH); pg.text(M, y - 3.2, k, { h: cap(9), color: '#444444' }); pg.text(M + 48, y - 3.2, fit(v, W - 2 * M - 48, 9), { h: cap(9) }); y -= LH; } y -= 2; continue; }
    if (b.table) {
      const t = b.table, cols = t.cols, total = cols.reduce((s, c) => s + (c.w || 0), 0), free = W - 2 * M - total, flex = cols.filter(c => !c.w).length;
      const ws = cols.map(c => c.w || free / Math.max(1, flex)), xs = []; let x = M; for (const w of ws) { xs.push(x); x += w; }
      const row = (cells, font, shade) => {
        if (shade) { pg.style({ color: '#e8ecf0' }); pg.rect(M, y - LH - 0.6, W - 2 * M, LH + 0.6, 'f'); pg.style({ color: '#000000' }); }
        cells.forEach((c, i) => {
          const a = cols[i].align, s = fit(c ?? '', ws[i] - 2, 8.5, font);
          pg.text(a === 'right' ? xs[i] + ws[i] - 1 : a === 'center' ? xs[i] + ws[i] / 2 : xs[i] + 1, y - 3.3, s, { h: cap(8.5), font, align: a });
        });
        y -= LH + 0.6;
      };
      const head = () => { row(cols.map(c => c.label), 'F2', true); };
      need(3 * LH); head();
      for (const r of t.rows) { if (y - LH < M + 8) { newPage(); head(); } row(r, 'F1'); pg.style({ lw: 0.1, color: '#c8ced6' }); pg.line(M, y + 0.2, W - M, y + 0.2); pg.style({ lw: 0.25, color: '#000000' }); }
      if (t.total) { need(LH + 2); pg.style({ lw: 0.35 }); pg.line(M, y + 0.2, W - M, y + 0.2); pg.style({ lw: 0.25 }); row(t.total, 'F2'); }
      y -= 3; continue;
    }
  }
  // footers: page k of n
  const mine = d.pages.slice(pagesBefore);
  mine.forEach((p, i) => { p.style({ color: '#666666' }); p.text(M, 8, spec.footer || 'Made with Planform', { h: cap(7.5) }); p.text(W - M, 8, `Page ${i + 1} of ${mine.length}`, { h: cap(7.5), align: 'right' }); });
  return mine;
}

/* ---------------------------------------------------------------- reading (for tests and checks) */
// a light reader for the files this module writes: xref offsets, objects, page sizes and content streams
function parse(bytes) {
  const s = typeof bytes === 'string' ? bytes : Array.from(bytes, c => String.fromCharCode(c)).join('');
  if (!s.startsWith('%PDF-')) throw new Error('not a PDF');
  const sx = +/startxref\s+(\d+)/.exec(s.slice(-64))[1];
  const xm = /^xref\s+0 (\d+)\s+/.exec(s.slice(sx)); if (!xm) throw new Error('no xref at startxref');
  const count = +xm[1], ent = s.slice(sx + xm[0].length), objs = {};
  for (let i = 1; i < count; i++) {
    const off = +ent.slice(i * 20, i * 20 + 10), head = s.slice(off, off + 16);
    if (!head.startsWith(`${i} 0 obj`)) throw new Error(`xref offset of object ${i} is wrong`);
    const end = s.indexOf('endobj', off); objs[i] = s.slice(off + `${i} 0 obj\n`.length, end).trim();
  }
  const ref = v => +/(\d+) 0 R/.exec(v)[1];
  const root = objs[ref(/\/Root (\d+ 0 R)/.exec(s.slice(s.lastIndexOf('trailer')))[1])];
  const pagesObj = objs[ref(/\/Pages (\d+ 0 R)/.exec(root)[1])];
  const kids = /\/Kids \[([^\]]*)\]/.exec(pagesObj)[1].match(/\d+ 0 R/g).map(ref);
  const pages = kids.map(k => {
    const p = objs[k], mb = /\/MediaBox \[([^\]]*)\]/.exec(p)[1].trim().split(/\s+/).map(Number);
    const c = objs[ref(/\/Contents (\d+ 0 R)/.exec(p)[1])], len = +/\/Length (\d+)/.exec(c)[1];
    const st = c.indexOf('stream\n') + 7, content = c.slice(st, st + len);
    if (c.slice(st + len).trim() !== 'endstream') throw new Error('stream /Length is wrong');
    return { mediaBox: mb, content };
  });
  return { objects: objs, pages, count: count - 1 };
}

return { PT, SIZES, FONTS, CAP, doc, drawing, report, dashFor, textWidth, winAnsi, parse };
});
