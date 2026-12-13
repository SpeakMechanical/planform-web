// Planform DXF: an AutoCAD 2000 (AC1015) DXF from a plot (planform-plot.js), keeping what R12 cannot: each layer's
// line weight (group 370, in 1/100 mm), its linetype (HIDDEN, CENTER, PHANTOM with ISO 128 element lengths in mm)
// and its colour. Entities are BYLAYER, so changing a layer in AutoCAD or LibreCAD changes everything on it.
//
//   write(plot, opts) -> string      opts: { title }
//   lineweight(mm)    -> the nearest DXF lineweight code (5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, ...)
//   aci('#rrggbb')    -> the nearest AutoCAD colour index (7 for 'ink', black/white)
//
// The file has what AutoCAD needs to open an R2000 DXF without complaint: handles on every object, owner handles,
// subclass markers, the nine symbol tables (VPORT, LTYPE, LAYER, STYLE, VIEW, UCS, APPID, DIMSTYLE, BLOCK_RECORD),
// *Model_Space and *Paper_Space blocks, and an OBJECTS section with the root dictionary; AutoCAD makes the layouts.
// Units are millimetres ($INSUNITS 4, $MEASUREMENT 1). No dependencies: window.PlanformDXF, or require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformDXF = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const CODES = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const lineweight = mm => { const v = mm * 100; let best = CODES[0]; for (const c of CODES) if (Math.abs(c - v) < Math.abs(best - v)) best = c; return best; };
// linetypes, element lengths in mm for narrow (0.25 mm) lines, ISO 128-20: dash 12d gap 3d; long dash 24d, dot 0.5d
const LTYPES = {
  HIDDEN: { desc: 'ISO dashed __ __ __', els: [3, -0.75] },
  CENTER: { desc: 'ISO long-dash dot ____ . ____ .', els: [6, -0.75, 0, -0.75] },
  PHANTOM: { desc: 'ISO long-dash double-dot ____ . . ____', els: [6, -0.75, 0, -0.75, 0, -0.75] },
};
const LT_OF = { hidden: 'HIDDEN', dashed: 'HIDDEN', center: 'CENTER', phantom: 'PHANTOM' };

function aci(hex) {
  if (!hex || hex === 'ink') return 7;
  const h = /^#[0-9a-f]{3}$/i.test(hex) ? '#' + hex.slice(1).split('').map(x => x + x).join('') : hex;
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  const base = [[1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255], [6, 255, 0, 255], [7, 0, 0, 0], [8, 128, 128, 128], [9, 192, 192, 192]];
  let best = 7, bd = Infinity; for (const [i, R, G, B] of base) { const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2; if (d < bd) { bd = d; best = i; } } return best;
}
const layerName = s => String(s).replace(/[<>\/\\":;?*|=,`]/g, '_').trim() || '0';
// text: AutoCAD's %% codes for the drawing symbols, \U+XXXX for anything else outside ASCII
const txt = s => String(s).replace(/Ø|⌀/g, '%%c').replace(/°/g, '%%d').replace(/±/g, '%%p')
  .replace(/[^\x20-\x7e]/g, ch => '\\U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));
const num = v => { const r = Math.round(v * 1e6) / 1e6; return String(Object.is(r, -0) ? 0 : r); };

function write(plot, opts = {}) {
  let handle = 0x10;
  const H = () => (handle++).toString(16).toUpperCase();
  const o = [], g = (c, v) => { o.push(String(c), String(v)); };
  const tbl = (name, entries, extra) => {
    const th = H(); g(0, 'TABLE'); g(2, name); g(5, th); g(330, 0); g(100, 'AcDbSymbolTable'); g(70, entries.length); if (extra) extra();
    for (const e of entries) e(th);
    g(0, 'ENDTAB');
  };
  const rec = (type, sub, th, name, flags = 0, hcode = 5) => { const h = H(); g(0, type); g(hcode, h); g(330, th); g(100, 'AcDbSymbolTableRecord'); g(100, sub); g(2, name); g(70, flags); return h; };

  // layers: names made unique after cleaning
  const seen = new Set(), layers = [];
  for (const L of plot.layers) {
    let nm = layerName(L.name), k = 2; while (seen.has(nm.toUpperCase())) nm = `${layerName(L.name)}_${k++}`;
    seen.add(nm.toUpperCase()); layers.push(Object.assign({}, L, { dxf: nm, ltype: LT_OF[L.lt] || 'Continuous' }));
  }
  if (!seen.has('0')) layers.unshift({ dxf: '0', color: 'ink', lw: 0.25, ltype: 'Continuous', vis: true, items: [] });

  /* entities first: their handles come after the tables' */
  const B = plot.bbox || { x0: 0, y0: 0, x1: 100, y1: 100 };
  const msBR = 'MS'; // a placeholder, replaced by the model space record's handle
  const ents = [];
  const ent = (type, L, sub, body, solid) => {
    const e = []; const p = (c, v) => e.push(String(c), String(v));
    p(0, type); p(5, H()); p(330, msBR); p(100, 'AcDbEntity'); p(8, L.dxf);
    if (solid && L.ltype !== 'Continuous') p(6, 'Continuous');
    p(100, sub); body(p); ents.push(e);
  };
  for (const L of layers) for (const it of L.items || []) {
    switch (it.t) {
      case 'line': ent('LINE', L, 'AcDbLine', p => { if (it.lw) p(370, lineweight(it.lw)); p(10, num(it.a[0])); p(20, num(it.a[1])); p(30, 0); p(11, num(it.b[0])); p(21, num(it.b[1])); p(31, 0); }, it.solid);
        break;
      case 'poly': ent('LWPOLYLINE', L, 'AcDbPolyline', p => { p(90, it.pts.length); p(70, it.closed ? 1 : 0); p(43, 0); for (const q of it.pts) { p(10, num(q[0])); p(20, num(q[1])); } }, it.solid); break;
      case 'circle': ent('CIRCLE', L, 'AcDbCircle', p => { p(10, num(it.c[0])); p(20, num(it.c[1])); p(30, 0); p(40, num(it.r)); }); break;
      case 'arc': ent('ARC', L, 'AcDbCircle', p => { p(10, num(it.c[0])); p(20, num(it.c[1])); p(30, 0); p(40, num(it.r)); p(100, 'AcDbArc'); p(50, num(it.a0 * 180 / Math.PI)); p(51, num(it.a1 * 180 / Math.PI)); }); break;
      case 'spline':
        if (it.knots && it.ctrl && it.ctrl.length > it.deg) ent('SPLINE', L, 'AcDbSpline', p => {
          p(210, 0); p(220, 0); p(230, 1); p(70, 8); p(71, it.deg); p(72, it.knots.length); p(73, it.ctrl.length); p(74, 0); p(42, '0.0000001'); p(43, '0.0000001');
          for (const k of it.knots) p(40, num(k)); for (const q of it.ctrl) { p(10, num(q[0])); p(20, num(q[1])); p(30, 0); }
        });
        else ent('LWPOLYLINE', L, 'AcDbPolyline', p => { p(90, it.pts.length); p(70, 0); p(43, 0); for (const q of it.pts) { p(10, num(q[0])); p(20, num(q[1])); } });
        break;
      case 'solid': { const q = it.pts, d = q[3] || q[2]; ent('SOLID', L, 'AcDbTrace', p => { p(10, num(q[0][0])); p(20, num(q[0][1])); p(30, 0); p(11, num(q[1][0])); p(21, num(q[1][1])); p(31, 0); p(12, num(d[0])); p(22, num(d[1])); p(32, 0); p(13, num(q[2][0])); p(23, num(q[2][1])); p(33, 0); }); break; }
      case 'text': {
        const al = it.align === 'center' ? 1 : it.align === 'right' ? 2 : 0;
        ent('TEXT', L, 'AcDbText', p => {
          p(10, num(it.p[0])); p(20, num(it.p[1])); p(30, 0); p(40, num(it.h)); p(1, txt(it.s));
          if (it.rot) p(50, num(it.rot * 180 / Math.PI)); p(7, 'Standard');
          if (al) { p(72, al); p(11, num(it.p[0])); p(21, num(it.p[1])); p(31, 0); }
          p(100, 'AcDbText');
        });
        break;
      }
    }
  }

  /* tables */
  g(0, 'SECTION'); g(2, 'TABLES');
  const cx = (B.x0 + B.x1) / 2, cy = (B.y0 + B.y1) / 2, vh = Math.max(10, (B.y1 - B.y0) * 1.1, (B.x1 - B.x0) * 1.1 / 1.6);
  tbl('VPORT', [th => { rec('VPORT', 'AcDbViewportTableRecord', th, '*ACTIVE'); g(10, 0); g(20, 0); g(11, 1); g(21, 1); g(12, num(cx)); g(22, num(cy)); g(13, 0); g(23, 0); g(14, 10); g(24, 10); g(15, 10); g(25, 10); g(16, 0); g(26, 0); g(36, 1); g(17, 0); g(27, 0); g(37, 0); g(40, num(vh)); g(41, 1.6); g(42, 50); g(43, 0); g(44, 0); g(50, 0); g(51, 0); g(71, 0); g(72, 100); g(73, 1); g(74, 3); g(75, 0); g(76, 0); g(77, 0); g(78, 0); }]);
  const ltRec = (name, desc, els) => th => { rec('LTYPE', 'AcDbLinetypeTableRecord', th, name); g(3, desc); g(72, 65); g(73, els.length); g(40, num(els.reduce((s, v) => s + Math.abs(v), 0))); for (const v of els) { g(49, num(v)); g(74, 0); } };
  tbl('LTYPE', [ltRec('ByBlock', '', []), ltRec('ByLayer', '', []), ltRec('Continuous', 'Solid line', []), ...Object.entries(LTYPES).map(([k, v]) => ltRec(k, v.desc, v.els))]);
  tbl('LAYER', layers.map(L => th => { rec('LAYER', 'AcDbLayerTableRecord', th, L.dxf); g(62, aci(L.color) * (L.vis === false ? -1 : 1)); g(6, L.ltype); g(370, lineweight(L.lw || 0.25)); }));
  tbl('STYLE', [th => { rec('STYLE', 'AcDbTextStyleTableRecord', th, 'Standard'); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 3.5); g(3, 'txt'); g(4, ''); }]);
  tbl('VIEW', []); tbl('UCS', []);
  tbl('APPID', [th => { rec('APPID', 'AcDbRegAppTableRecord', th, 'ACAD'); }]);
  tbl('DIMSTYLE', [th => { rec('DIMSTYLE', 'AcDbDimStyleTableRecord', th, 'Standard', 0, 105); }], () => g(100, 'AcDbDimStyleTable'));
  let msH, psH;
  tbl('BLOCK_RECORD', [th => { msH = rec('BLOCK_RECORD', 'AcDbBlockTableRecord', th, '*Model_Space'); }, th => { psH = rec('BLOCK_RECORD', 'AcDbBlockTableRecord', th, '*Paper_Space'); }]);
  g(0, 'ENDSEC');

  /* blocks */
  g(0, 'SECTION'); g(2, 'BLOCKS');
  for (const [nm, br, ps] of [['*Model_Space', msH, false], ['*Paper_Space', psH, true]]) {
    g(0, 'BLOCK'); g(5, H()); g(330, br); g(100, 'AcDbEntity'); if (ps) g(67, 1); g(8, '0'); g(100, 'AcDbBlockBegin'); g(2, nm); g(70, 0); g(10, 0); g(20, 0); g(30, 0); g(3, nm); g(1, '');
    g(0, 'ENDBLK'); g(5, H()); g(330, br); g(100, 'AcDbEntity'); if (ps) g(67, 1); g(8, '0'); g(100, 'AcDbBlockEnd');
  }
  g(0, 'ENDSEC');

  /* entities, now that the model space record has its handle */
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of ents) { for (let i = 0; i < e.length; i += 2) o.push(e[i], e[i] === '330' && e[i + 1] === msBR ? msH : e[i + 1]); }
  g(0, 'ENDSEC');

  /* objects: the root dictionary and the group dictionary */
  const root = H(), grp = H();
  g(0, 'SECTION'); g(2, 'OBJECTS');
  g(0, 'DICTIONARY'); g(5, root); g(330, 0); g(100, 'AcDbDictionary'); g(281, 1); g(3, 'ACAD_GROUP'); g(350, grp);
  g(0, 'DICTIONARY'); g(5, grp); g(330, root); g(100, 'AcDbDictionary'); g(281, 1);
  g(0, 'ENDSEC'); g(0, 'EOF');

  /* header last, so $HANDSEED is past every handle */
  const hd = [], hg = (c, v) => hd.push(String(c), String(v));
  hg(0, 'SECTION'); hg(2, 'HEADER');
  hg(9, '$ACADVER'); hg(1, 'AC1015'); hg(9, '$DWGCODEPAGE'); hg(3, 'ANSI_1252');
  hg(9, '$INSBASE'); hg(10, 0); hg(20, 0); hg(30, 0);
  hg(9, '$EXTMIN'); hg(10, num(B.x0)); hg(20, num(B.y0)); hg(30, 0); hg(9, '$EXTMAX'); hg(10, num(B.x1)); hg(20, num(B.y1)); hg(30, 0);
  hg(9, '$LIMMIN'); hg(10, 0); hg(20, 0); hg(9, '$LIMMAX'); hg(10, num(plot.frame ? plot.frame.w : 420)); hg(20, num(plot.frame ? plot.frame.h : 297));
  hg(9, '$LTSCALE'); hg(40, 1); hg(9, '$PSLTSCALE'); hg(70, 0); hg(9, '$CELTYPE'); hg(6, 'ByLayer'); hg(9, '$CELWEIGHT'); hg(370, -1); hg(9, '$LWDISPLAY'); hg(290, 1);
  hg(9, '$INSUNITS'); hg(70, 4); hg(9, '$MEASUREMENT'); hg(70, 1); hg(9, '$TEXTSTYLE'); hg(7, 'Standard'); hg(9, '$CLAYER'); hg(8, '0');
  hg(9, '$HANDSEED'); hg(5, H());
  hg(0, 'ENDSEC');
  hg(0, 'SECTION'); hg(2, 'CLASSES'); hg(0, 'ENDSEC');
  void opts;
  return hd.concat(o).join('\n') + '\n';
}

// group-code pairs of a DXF string, for tests and checks: [[code, value], ...]
function pairs(s) { const L = s.split(/\r?\n/), out = []; for (let i = 0; i + 1 < L.length; i += 2) out.push([+L[i].trim(), L[i + 1]]); return out; }

return { write, lineweight, aci, pairs, LTYPES, CODES, layerName };
});
