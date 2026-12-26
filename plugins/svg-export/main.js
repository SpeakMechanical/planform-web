// SVG exporter: an example Planform plugin.
// Exports a drawing's lines, circles, arcs, polylines, texts and dimensions as SVG at 1:1 in millimetres
// (y up in the drawing, so it is flipped for SVG), and adds a Design Check rule for zero-length lines.
const r3 = v => Math.round(v * 1000) / 1000;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function toSVG(data, name) {
  const layers = new Map((data.layers || []).map(l => [l.id, l]));
  const visible = e => { const l = layers.get(e.layer); return !l || l.vis !== false; };
  const colour = e => { const l = layers.get(e.layer); return l && l.color && l.color !== 'ink' ? l.color : '#000'; };
  const dash = e => { const l = layers.get(e.layer), t = l && l.lt; return t === 'hidden' ? ' stroke-dasharray="3 1.5"' : t === 'center' ? ' stroke-dasharray="8 1.5 1.5 1.5"' : ''; };
  const pts = [], out = [];
  const P = p => { pts.push([p.x, p.y]); return `${r3(p.x)},${r3(-p.y)}`; };
  for (const e of (data.ents || []).filter(visible)) {
    const st = `stroke="${esc(colour(e))}"${dash(e)}`;
    if (e.t === 'line') out.push(`<polyline points="${P(e.a)} ${P(e.b)}" ${st}/>`);
    else if (e.t === 'poly' && e.pts && e.pts.length) out.push(`<${e.closed ? 'polygon' : 'polyline'} points="${e.pts.map(P).join(' ')}" ${st}/>`);
    else if (e.t === 'circle') { P({ x: e.c.x - e.r, y: e.c.y - e.r }); P({ x: e.c.x + e.r, y: e.c.y + e.r }); out.push(`<circle cx="${r3(e.c.x)}" cy="${r3(-e.c.y)}" r="${r3(e.r)}" ${st}/>`); }
    else if (e.t === 'arc') {
      let sweep = e.a1 - e.a0; while (sweep <= 0) sweep += 2 * Math.PI;
      const a = { x: e.c.x + e.r * Math.cos(e.a0), y: e.c.y + e.r * Math.sin(e.a0) }, b = { x: e.c.x + e.r * Math.cos(e.a1), y: e.c.y + e.r * Math.sin(e.a1) };
      P({ x: e.c.x - e.r, y: e.c.y - e.r }); P({ x: e.c.x + e.r, y: e.c.y + e.r });
      out.push(`<path d="M${P(a)} A${r3(e.r)},${r3(e.r)} 0 ${sweep > Math.PI ? 1 : 0} 0 ${P(b)}" ${st}/>`);
    } else if (e.t === 'text') out.push(P(e.p) && `<text x="${r3(e.p.x)}" y="${r3(-e.p.y)}" font-size="${r3(e.h || 3.5)}" fill="${esc(colour(e))}" stroke="none"${e.rot ? ` transform="rotate(${r3(-e.rot * 180 / Math.PI)} ${r3(e.p.x)} ${r3(-e.p.y)})"` : ''}>${esc(e.s)}</text>`);
    else if (e.t === 'dim') {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L * (e.d || 0), ny = dx / L * (e.d || 0);
      const a2 = { x: e.a.x + nx, y: e.a.y + ny }, b2 = { x: e.b.x + nx, y: e.b.y + ny }, m = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 };
      out.push(`<polyline points="${P(e.a)} ${P(a2)}" ${st}/><polyline points="${P(e.b)} ${P(b2)}" ${st}/><polyline points="${P(a2)} ${P(b2)}" ${st}/>`
        + `<text x="${r3(m.x)}" y="${r3(-m.y - 1)}" font-size="3.5" text-anchor="middle" fill="${esc(colour(e))}" stroke="none">${r3(Math.hypot(dx, dy))}</text>`);
    }
  }
  if (!pts.length) pts.push([0, 0], [100, 100]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => -p[1]), pad = 5;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - Math.min(...xs) + 2 * pad, h = Math.max(...ys) - Math.min(...ys) + 2 * pad;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${r3(w)}mm" height="${r3(h)}mm" viewBox="${r3(x0)} ${r3(y0)} ${r3(w)} ${r3(h)}">\n`
    + `<title>${esc(name)}</title>\n<g fill="none" stroke-width="0.35" stroke-linecap="round" stroke-linejoin="round" font-family="Arial, sans-serif">\n${out.join('\n')}\n</g>\n</svg>\n`;
}

await planform.exporters.add({ id: 'svg', label: 'SVG export', title: 'Export the active drawing as SVG at full size', ext: '.svg', mime: 'image/svg+xml', kinds: ['drawing'] },
  ({ doc, data }) => ({ text: toSVG(data, doc.name), name: `${doc.name}.svg` }));

await planform.checks.add({ id: 'zero-lines', label: 'No zero-length lines', params: { tolerance: 0.001 } }, ({ docs, params }) => {
  const tol = params.tolerance, findings = [];
  for (const d of docs.filter(x => x.kind === 'drawing')) {
    const bad = ((d.data && d.data.ents) || []).filter(e => e.t === 'line' && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) < tol);
    findings.push(bad.length
      ? { level: 'warn', doc: d.id, title: `${d.name}: ${bad.length} zero-length line${bad.length === 1 ? '' : 's'}`, detail: 'Lines shorter than the tolerance export as dots and confuse laser and CNC software. Delete them.' }
      : { level: 'ok', doc: d.id, title: `${d.name}: no zero-length lines` });
  }
  return findings;
});
