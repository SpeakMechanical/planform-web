// Planform Cost: what a part costs to make in an Indian job shop, in the spirit of SolidWorks Costing.
//   material   mass from the volume and density, priced from a ₹/kg table on the stock it is cut from
//   cutting    laser or plasma time from the cut length, pierces and rapids, taken from a planform-cam.js job
//              when there is one (the same toolpath the G-code comes from), else from the feed table
//   machining  CNC milling time from a planform-cam.js mill job, else from the volume removed and the area finished
//   bending    press brake time from the number of bends and set-ups, with the air-bending tonnage
// estimate() adds them up per part and for a batch (set-ups spread over the quantity). Money is ₹, rates per hour.
// Rates are typical for small Indian shops in 2026 and are all editable in the app. No dependencies besides
// planform-cam.js for its feeds: Planform 3D loads it as window.PlanformCost, node's test runner with require().
//
// India manufacturing: MATERIALS carries IS grades (IS 2062 E250/E350, IS 1079, IS 513 CRCA, SS 202/304/316,
// Al 6061/6063/1100, EN8/EN24, brass, copper) with their densities and a ₹/kg price; prices(overrides) merges a
// shop's own price list over them (estimate takes it as opts.prices). gst(amount, rate, interState) splits GST
// into CGST + SGST (within a state) or IGST (between states), 18 % by default. reportSpec() lays an estimate out
// for planform-pdf.js, quantitiesCSV() for a spreadsheet, and rfq() packs a request for quotation to send to a job
// shop: drawing PDF, STEP (when the desktop kernel made one), DXF flat pattern, quantities and the estimate, zipped
// with planform-pack.js.
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const CAM = node ? require('./planform-cam.js') : root.PlanformCAM;
  const PACK = node ? require('./planform-pack.js') : root.PlanformPack;
  const m = factory(CAM, PACK);
  if (node) module.exports = m; else root.PlanformCost = m;
})(typeof self !== 'undefined' ? self : this, function (CAM, PACK) {
'use strict';

// density g/cm³, rate ₹/kg of stock, k: laser cutting speed × thickness (mm²/min), mill: planform-cam feed table,
// mrr: roughing removal (mm³/min), finish: finishing (mm²/min), uts: tensile strength (MPa) for bending force
const MATERIALS = {
  ms: { label: 'Mild steel IS 2062 E250', std: 'IS 2062 E250BR', density: 7.85, rate: 68, k: 10000, mill: 'steel', mrr: 5000, finish: 1200, uts: 410 },
  e350: { label: 'Structural steel IS 2062 E350', std: 'IS 2062 E350BR', density: 7.85, rate: 74, k: 9500, mill: 'steel', mrr: 4500, finish: 1100, uts: 490 },
  is1079: { label: 'HR sheet IS 1079 HR2', std: 'IS 1079 HR2', density: 7.85, rate: 66, k: 10000, mill: 'steel', mrr: 5000, finish: 1200, uts: 340 },
  crca: { label: 'CRCA sheet IS 513 CR2', std: 'IS 513 CR2', density: 7.85, rate: 72, k: 10000, mill: 'steel', mrr: 5000, finish: 1200, uts: 350 },
  en8: { label: 'EN8 / C40 bright bar', std: 'IS 1570 C40', density: 7.85, rate: 85, k: 9000, mill: 'steel', mrr: 4000, finish: 1000, uts: 620 },
  en24: { label: 'EN24 alloy steel', std: 'IS 5517 40Ni2Cr1Mo28', density: 7.85, rate: 165, k: 8000, mill: 'steel', mrr: 2500, finish: 800, uts: 850 },
  gi: { label: 'GI sheet (galvanised)', std: 'IS 277', density: 7.85, rate: 78, k: 9500, mill: 'steel', mrr: 5000, finish: 1200, uts: 350 },
  ss202: { label: 'Stainless steel 202', std: 'IS 6911 X04Cr17Mn6Ni4', density: 7.8, rate: 175, k: 8000, mill: 'steel', mrr: 3200, finish: 950, uts: 515 },
  ss304: { label: 'Stainless steel 304', std: 'IS 6911 X04Cr19Ni9', density: 7.9, rate: 240, k: 8000, mill: 'steel', mrr: 3000, finish: 900, uts: 515 },
  ss316: { label: 'Stainless steel 316', std: 'IS 6911 X04Cr17Ni12Mo2', density: 8.0, rate: 330, k: 7500, mill: 'steel', mrr: 2800, finish: 850, uts: 515 },
  al6061: { label: 'Aluminium 6061-T6', std: 'IS 733 64430', density: 2.7, rate: 330, k: 9000, mill: 'al6061', mrr: 15000, finish: 2500, uts: 310 },
  al6063: { label: 'Aluminium 6063-T6', std: 'IS 733 63400', density: 2.69, rate: 290, k: 9500, mill: 'al6061', mrr: 16000, finish: 2600, uts: 240 },
  al1100: { label: 'Aluminium 1100 sheet', std: 'IS 737 19000', density: 2.71, rate: 280, k: 10000, mill: 'al6061', mrr: 18000, finish: 2800, uts: 110 },
  al5052: { label: 'Aluminium 5052 sheet', std: 'IS 737 52000', density: 2.68, rate: 300, k: 9000, mill: 'al6061', mrr: 15000, finish: 2500, uts: 230 },
  brass: { label: 'Brass IS 319', std: 'IS 319', density: 8.5, rate: 620, k: 5000, mill: 'brass', mrr: 12000, finish: 2500, uts: 350 },
  cu: { label: 'Copper ETP', std: 'IS 191 ETP', density: 8.94, rate: 900, k: 3500, mill: 'brass', mrr: 9000, finish: 2000, uts: 220 },
  pom: { label: 'POM (Delrin)', std: '', density: 1.41, rate: 420, k: 3000, mill: 'pom', mrr: 30000, finish: 4000, uts: 65 },
};
// machine hour rates (₹/h, with operator) and set-up charges (₹ per batch)
const RATES = { laser: 2200, plasma: 1100, vmc: 1100, brake: 900, lathe: 750, saw: 400, weld: 550, fdm: 150, sla: 250, sls: 600, mould: 700, foundry: 500, diecast: 1400 };
const SETUP = { laser: 250, plasma: 250, vmc: 800, brake: 300, lathe: 600, saw: 100, weld: 500, fdm: 100, sla: 200, sls: 400, mould: 2000, foundry: 1000, diecast: 5000 };
const LABELS = { laser: 'Laser cutting (fibre)', plasma: 'Plasma cutting (CNC)', vmc: 'CNC milling (VMC)', brake: 'Press brake bending', lathe: 'CNC turning', saw: 'Saw cutting',
  weld: 'Welding (MIG)', fdm: '3D printing (FDM)', sla: '3D printing (SLA)', sls: '3D printing (SLS)', mould: 'Injection moulding', foundry: 'Sand moulding and fettling', diecast: 'Die casting' };

const matOf = m => typeof m === 'object' ? m : MATERIALS[m] || MATERIALS.ms;
const massKg = (volumeMm3, material) => volumeMm3 * matOf(material).density / 1e6;

/* =================== material =================== */
// opts: { volume (mm³ of the part), material, rate (₹/kg), stock: { volume } | { w, h, t } | { d, l } (bar), scrap: fraction }
function material(opts) {
  const m = matOf(opts.material), rate = opts.rate ?? m.rate, s = opts.stock || {};
  const stockVol = s.volume ?? (s.w ? s.w * s.h * s.t : s.d ? Math.PI / 4 * s.d * s.d * s.l : opts.volume);
  const partKg = massKg(opts.volume, m), stockKg = massKg(stockVol, m) * (1 + (opts.scrap || 0));
  return { partKg, stockKg, rate, amount: stockKg * rate, label: m.label, yield: stockKg > 0 ? partKg / stockKg : 1 };
}

/* =================== laser and plasma =================== */
// opts: { process: 'laser' | 'plasma', material, thickness, job (planform-cam laser job) | { cutLength, pierces, rapidLength },
//         feed (mm/min), pierce (s), rapid (mm/min), handling (s per part, loading and unloading), rate (₹/h) }
function cutting(opts) {
  const proc = opts.process === 'plasma' ? 'plasma' : 'laser', m = matOf(opts.material), t = +opts.thickness || 1;
  const def = CAM && CAM.laserDefaults ? CAM.laserDefaults(m, t, proc) : { feed: Math.round(m.k / t * (proc === 'plasma' ? 1.5 : 1)), pierce: Math.round((0.5 + 0.15 * t) * 10) / 10, rapid: 6000 };
  const feed = opts.feed || def.feed, pierce = opts.pierce ?? def.pierce, rapid = opts.rapid || def.rapid || 6000, handling = opts.handling ?? 30;
  let seconds, cutLength, pierces, rapidLength, source;
  if (opts.job && opts.job.stats) { // the toolpath itself: its feeds, lead-ins, pierces and rapids
    const st = opts.job.stats; seconds = st.seconds; cutLength = st.cutLength; pierces = st.pierces; rapidLength = st.rapidLength; source = 'toolpath';
  } else {
    cutLength = +opts.cutLength || 0; pierces = +opts.pierces || 0; rapidLength = +opts.rapidLength || 0; source = 'estimate';
    seconds = cutLength / feed * 60 + pierces * pierce + rapidLength / rapid * 60;
  }
  seconds += handling;
  const rate = opts.rate ?? RATES[proc];
  return { process: proc, seconds, cutLength, pierces, rapidLength, feed, pierce, source, rate, amount: seconds / 3600 * rate, setup: opts.setup ?? SETUP[proc] };
}

/* =================== milling =================== */
// opts: { material, job (planform-cam mill job) | { removed (mm³), area (mm² finished) }, setups, setupMin (min per set-up), rate }
function machining(opts) {
  const m = matOf(opts.material), setups = Math.max(1, opts.setups || 1), setupMin = opts.setupMin ?? 15;
  let seconds, source;
  if (opts.job && opts.job.stats) { seconds = opts.job.stats.seconds; source = 'toolpath'; }
  else { seconds = ((+opts.removed || 0) / m.mrr + (+opts.area || 0) / m.finish) * 60; source = 'estimate'; }
  seconds += (setups - 1) * setupMin * 60; // re-clamping for the second and later sides
  const rate = opts.rate ?? RATES.vmc;
  return { process: 'vmc', seconds, setups, source, rate, amount: seconds / 3600 * rate, setup: (opts.setup ?? SETUP.vmc) * setups };
}

/* =================== bending =================== */
// opts: { bends, setups (tool set-ups, one per different bend), length (longest bend line, mm), thickness, material,
//         perBend (s), setupMin, die (V opening, default 8 t), rate }
function bending(opts) {
  const m = matOf(opts.material), n = Math.max(0, opts.bends | 0), setups = n ? Math.max(1, opts.setups || 1) : 0;
  const L = +opts.length || 0, t = +opts.thickness || 1, V = opts.die || 8 * t;
  const perBend = (opts.perBend ?? 20) * (L > 1500 ? 2 : 1);      // long parts take two people and twice the time
  const seconds = n * perBend + setups * (opts.setupMin ?? 10) * 60;
  // air bending force: F = 1.33 · UTS · L · t² / V (N)
  const tonnes = 1.33 * m.uts * L * t * t / V / 9806.65;
  const rate = opts.rate ?? RATES.brake;
  return { process: 'brake', seconds, bends: n, setups, tonnes, die: V, rate, amount: seconds / 3600 * rate, setup: n ? (opts.setup ?? SETUP.brake) : 0,
    inside: Math.max(t, 0.16 * V) }; // inside radius air bending gives, about V / 6
}

/* =================== turning, sawing, welding =================== */
// opts: { material, removed (mm³), area (mm² turned), tools (tools used), handling (s per part), rate }
// a lathe roughs about four times and finishes about ten times as fast as the milling figures of the same material
function turning(opts) {
  const m = matOf(opts.material), tools = opts.tools ?? 4, handling = opts.handling ?? 45;
  const seconds = ((+opts.removed || 0) / (4 * m.mrr) + (+opts.area || 0) / (10 * m.finish)) * 60 + tools * 10 + handling, rate = opts.rate ?? RATES.lathe;
  return { process: 'lathe', seconds, tools, rate, amount: seconds / 3600 * rate, setup: opts.setup ?? SETUP.lathe };
}
// opts: { cuts, area (mm² of one cut section), copes, rate }: 3000 mm² a minute, 25 s to load and stop, 5 min for a coped end
function sawing(opts) {
  const cuts = opts.cuts || 0, copes = opts.copes || 0, seconds = cuts * (25 + (+opts.area || 0) / 3000 * 60) + copes * 300, rate = opts.rate ?? RATES.saw;
  return { process: 'saw', seconds, cuts, copes, rate, amount: seconds / 3600 * rate, setup: opts.setup ?? SETUP.saw };
}
// opts: { welds: [{ length (mm), area (bead section, mm²) }], joints, pieces, wire (₹/kg with gas), arc (kg/h deposited), duty, rate }
// time: arc time from the weld metal over the share of the time the arc burns, 3 min to fit up a joint, 1 min a piece, grinding at 400 mm a minute
function welding(opts) {
  const L = (opts.welds || []).reduce((s, w) => s + w.length, 0), kg = (opts.welds || []).reduce((s, w) => s + w.length * w.area, 0) * 7850e-9;
  const arcSeconds = kg / (opts.arc || 2.5) * 3600, seconds = arcSeconds / (opts.duty || 0.3) + (opts.joints || 0) * 180 + (opts.pieces || 0) * 60 + L / 400 * 60;
  const rate = opts.rate ?? RATES.weld, wire = kg * 1.2 * (opts.wire ?? 260);
  return { process: 'weld', seconds, length: L, metalKg: kg, joints: opts.joints || 0, wire, rate, amount: seconds / 3600 * rate + wire, setup: opts.setup ?? SETUP.weld };
}

/* =================== printing, moulding, casting =================== */
// a machine that runs for a known time: opts { key: 'fdm' | 'sla' | 'sls' | 'mould' | 'foundry' | 'diecast', seconds, what, rate }
function running(opts) {
  const rate = opts.rate ?? RATES[opts.key], seconds = +opts.seconds || 0;
  return { process: opts.key, seconds, what: opts.what || '', rate, amount: seconds / 3600 * rate, setup: opts.setup ?? SETUP[opts.key] };
}

/* =================== estimate =================== */
const OPS = {
  mill: o => [machining(o), r => `${r.setups} side${r.setups === 1 ? '' : 's'} (${r.source})`],
  bend: o => [bending(o), r => `${r.bends} bend${r.bends === 1 ? '' : 's'}, ${r.setups} set-up${r.setups === 1 ? '' : 's'}, ${fmt(r.tonnes, 1)} t`],
  turn: o => [turning(o), r => `${r.tools} tools`],
  saw: o => [sawing(o), r => `${r.cuts} cut${r.cuts === 1 ? '' : 's'}${r.copes ? `, ${r.copes} coped` : ''}`],
  weld: o => [welding(o), r => `${fmt(r.length / 1000, 2)} m of weld, ${r.joints} joint${r.joints === 1 ? '' : 's'}, wire and gas ₹${fmt(r.wire)}`],
  run: o => [running(o), r => r.what],
};
const cutOp = type => o => [cutting(Object.assign(o, { process: type })), r => `${fmt(r.cutLength / 1000, 2)} m cut, ${r.pierces} pierce${r.pierces === 1 ? '' : 's'} (${r.source})`];
// opts: { material, volume, stock, rate, scrap, qty, ops: [{ type: 'laser' | 'plasma' | 'mill' | 'bend', ... }], overhead: fraction, margin: fraction }
// opts.tooling: { label, low, high, value (₹, once), quoted } a mould, die or pattern, spread over the quantity
// opts.prices: { key: ₹/kg } a shop's own price list; opts.gst: GST rate (fraction, default 0.18); opts.interState
function estimate(opts) {
  if (opts.rate === undefined && opts.prices && typeof opts.material === 'string' && +opts.prices[opts.material] > 0) opts = Object.assign({}, opts, { rate: +opts.prices[opts.material] });
  const qty = Math.max(1, Math.round(opts.qty || 1)), lines = [], mt = material(opts);
  lines.push({ item: 'Material', detail: `${mt.label}: ${fmt(mt.stockKg, 3)} kg stock at ₹${fmt(mt.rate)}/kg (part ${fmt(mt.partKg, 3)} kg)`, amount: mt.amount, per: 'part' });
  let setup = 0, seconds = 0;
  const ops = [];
  for (const op of opts.ops || []) {
    const o = Object.assign({ material: opts.material }, op);
    const [r, tell] = (OPS[op.type] || cutOp(op.type))(o), what = tell(r);
    lines.push({ item: LABELS[r.process], detail: `${dur(r.seconds)} at ₹${fmt(r.rate)}/h${what ? ' · ' + what : ''}`, amount: r.amount, per: 'part', seconds: r.seconds });
    setup += r.setup; seconds += r.seconds; ops.push(r);
  }
  if (setup) lines.push({ item: 'Set-up', detail: `₹${fmt(setup)} per batch over ${qty} part${qty === 1 ? '' : 's'}`, amount: setup / qty, per: 'part' });
  const tl = opts.tooling && opts.tooling.value > 0 ? opts.tooling : null;
  if (tl) lines.push({ item: tl.label, detail: `${inr(tl.value)} once${tl.quoted ? ' (your quote)' : `, likely ${inr(tl.low)} to ${inr(tl.high)}`}, over ${qty} part${qty === 1 ? '' : 's'}`, amount: tl.value / qty, per: 'part', tooling: true });
  const direct = lines.reduce((s, l) => s + l.amount, 0);
  const overhead = direct * (opts.overhead || 0), margin = (direct + overhead) * (opts.margin || 0);
  if (overhead) lines.push({ item: 'Overhead', detail: `${fmt(opts.overhead * 100)} %`, amount: overhead, per: 'part' });
  if (margin) lines.push({ item: 'Margin', detail: `${fmt(opts.margin * 100)} %`, amount: margin, per: 'part' });
  const unit = direct + overhead + margin;
  const total = unit * qty;
  return { qty, lines, unit, total, seconds, material: mt, ops, setup, tooling: tl, tax: gst(total, opts.gst ?? GST, opts.interState) };
}

/* =================== India: price list and GST =================== */
const GST = 0.18;
const paise = v => Math.round(v * 100 + 1e-9) / 100;
// the material table with a shop's ₹/kg prices over the defaults: [{ key, label, std, density, rate, own }]
function prices(overrides = {}) {
  return Object.entries(MATERIALS).map(([key, m]) => {
    const o = +overrides[key]; return { key, label: m.label, std: m.std || '', density: m.density, rate: o > 0 ? o : m.rate, own: o > 0 };
  });
}
// GST on a taxable amount: CGST + SGST at half the rate each within a state, IGST between states; rounded to paise
function gst(amount, rate = GST, interState = false) {
  const taxable = paise(amount), r = Math.max(0, +rate || 0);
  if (interState) { const igst = paise(taxable * r); return { rate: r, taxable, igst, cgst: 0, sgst: 0, gst: igst, grand: paise(taxable + igst), interState: true }; }
  const half = paise(taxable * r / 2);
  return { rate: r, taxable, cgst: half, sgst: half, igst: 0, gst: paise(2 * half), grand: paise(taxable + 2 * half), interState: false };
}
const pct = r => fmt(r * 100) + ' %';

/* =================== reports and the RFQ pack =================== */
// a planform-pdf.js report spec for an estimate. meta: { part, drawing, shop, by, date, notes: [] }
function reportSpec(est, meta = {}) {
  const t = est.tax || gst(est.total);
  const taxRows = t.interState ? [['IGST', pct(t.rate), inr(t.igst)]] : [['CGST', pct(t.rate / 2), inr(t.cgst)], ['SGST', pct(t.rate / 2), inr(t.sgst)]];
  return {
    title: `Cost estimate: ${meta.part || 'Part'}`,
    subtitle: [meta.drawing && `Drawing ${meta.drawing}`, meta.date, meta.by && `by ${meta.by}`].filter(Boolean).join(' · ') || 'Planform costing',
    footer: 'Estimate made with Planform. Rates are typical for small Indian job shops and are editable; confirm with your vendor.',
    blocks: [
      { kv: [['Material', `${est.material.label}${meta.std ? ' (' + meta.std + ')' : ''}`], ['Quantity', String(est.qty)], ['Part mass', `${fmt(est.material.partKg, 3)} kg`],
        ['Material price', `${inr(est.material.rate)}/kg`], ['Machine time', `${dur(est.seconds)} per part`]] },
      { h: 'Per part' },
      { table: { cols: [{ label: 'Item', w: 42 }, { label: 'Detail' }, { label: 'Per part', w: 30, align: 'right' }],
        rows: est.lines.map(l => [l.item, l.detail, inr(l.amount)]), total: ['Unit price', '', inr(est.unit)] } },
      { h: 'Batch and GST' },
      { table: { cols: [{ label: 'Item', w: 42 }, { label: 'Basis' }, { label: 'Amount', w: 34, align: 'right' }],
        rows: [['Taxable value', `${est.qty} × ${inr(est.unit)}`, inr(t.taxable)], ...taxRows], total: ['Total with GST', '', inr(t.grand)] } },
      ...(meta.notes && meta.notes.length ? [{ h: 'Notes' }, ...meta.notes.map(p => ({ p }))] : []),
    ],
  };
}
const csvCell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
// the quantities sheet of an RFQ: one row per part (items: [{ part, drawing, material, qty, unit, mass }])
function quantitiesCSV(items) {
  const rows = [['Item', 'Part', 'Drawing', 'Material', 'Quantity', 'Mass each (kg)', 'Estimated unit price (INR)']];
  items.forEach((it, i) => rows.push([i + 1, it.part, it.drawing || '', it.material, it.qty, it.mass != null ? fmt(it.mass, 3) : '', it.unit != null ? paise(it.unit).toFixed(2) : '']));
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
// an RFQ pack: { name, est, meta, pdf (Uint8Array drawing), dxf (flat pattern text), step (text), stepWhy, estimatePdf }
// -> { files: { path: string | Uint8Array }, zip: Uint8Array }. Missing parts are left out and listed in the README.
function rfq(o) {
  const base = String(o.name || 'part').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'part', files = {}, missing = [];
  if (o.pdf) files[`${base} drawing.pdf`] = o.pdf; else missing.push('drawing PDF');
  if (o.step) files[`${base}.step`] = o.step; else missing.push(`STEP model (${o.stepWhy || 'needs the Planform desktop app and its exact kernel'})`);
  if (o.dxf) files[`${base} flat pattern.dxf`] = o.dxf; else missing.push('DXF flat pattern (the part is not a flat plate or sheet-metal part)');
  if (o.estimatePdf) files[`${base} cost estimate.pdf`] = o.estimatePdf;
  const est = o.est, t = est && est.tax;
  files['quantities.csv'] = quantitiesCSV([{ part: o.name || base, drawing: (o.meta && o.meta.drawing) || '', material: est ? est.material.label : '', qty: est ? est.qty : 1, mass: est ? est.material.partKg : null, unit: est ? est.unit : null }]);
  const m = o.meta || {};
  files['README.txt'] = [`Request for quotation: ${o.name || base}`, '',
    m.shop ? `To: ${m.shop}` : null, m.by ? `From: ${m.by}` : null, m.date ? `Date: ${m.date}` : null,
    est ? `Quantity: ${est.qty}` : null, est ? `Material: ${est.material.label}` : null,
    est ? `Our estimate: ${inr(est.unit)} per part, ${inr(t.taxable)} for the batch, ${inr(t.grand)} with ${pct(t.rate)} GST.` : null, '',
    'Files:', ...Object.keys(files).filter(f => f !== 'README.txt').map(f => `  ${f}`),
    ...(missing.length ? ['', 'Not included:', ...missing.map(x => `  ${x}`)] : []), '',
    'Please quote unit price, GST, delivery time and payment terms. Dimensions in mm; general tolerances ISO 2768-m unless stated.',
  ].filter(x => x !== null).join('\r\n') + '\r\n';
  const Z = PACK || (typeof self !== 'undefined' && self.PlanformPack);  // the page may load planform-pack.js after this file
  return { files, missing, zip: Z ? Z.zip(files) : null };
}

const fmt = (v, d = 2) => { const r = Math.round(v * 10 ** d) / 10 ** d; return String(Object.is(r, -0) ? 0 : r); };
const dur = s => s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
// ₹ with Indian digit grouping (1,23,456.78)
function inr(v) {
  const neg = v < 0, [i, f] = Math.abs(v).toFixed(2).split('.');
  const head = i.length > 3 ? i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + i.slice(-3) : i;
  return (neg ? '−' : '') + '₹' + head + '.' + f;
}

return { MATERIALS, RATES, SETUP, LABELS, GST, massKg, material, cutting, machining, bending, turning, sawing, welding, running, estimate, prices, gst, reportSpec, quantitiesCSV, rfq, inr, dur, fmt };
});
