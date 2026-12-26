// Planform materials: one library for the whole program. A part has one material; its mass, the parts list, the title
// block, Cost and Make all read it from here.
//
//   MATERIALS   built-in grades: density (g/cm³), E (GPa), yield and tensile strength (MPa), price (₹/kg), and which
//               entry of Cost (planform-cost.js) and of Make's processes (planform-make.js) goes with it
//   of(value)   the material behind what a part has stored (localStorage '<part>-mat'). That is a built-in key; or, in
//               documents from before this library, its density ('2.70'); or, for a material of your own, the material
//               itself as JSON, so it travels with files, packs, revisions and templates
//   store(m)    the text to store for a material
//   own list    materials of your own on this computer: own(), saveOwn(), removeOwn()
//   summary()   size, volume, surface, mass and centre of gravity of a triangle soup, and the block to cut it from
//
// Strengths are typical room-temperature values for choosing and comparing. A mill certificate or the standard itself
// decides a real design. No dependencies: loaded as window.PlanformMaterials, by node with require().
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.PlanformMaterials = make(); })(typeof self !== 'undefined' ? self : this, () => {
'use strict';
const OWN_KEY = 'planform-materials', DEFAULT = 'aluminium';

const GROUPS = ['Steel', 'Stainless steel', 'Cast iron', 'Aluminium', 'Copper alloys', 'Titanium', 'Plastics', 'Wood and composites', 'My materials'];
// [key, label, standard, density, E, yield, tensile, ₹/kg, cost entry, { Make process: its material }]
const T = {
  'Steel': [
    ['steel', 'Steel', '', 7.85, 205, null, null, null, 'ms', { laser: 'steel', cnc: 'steel' }],
    ['ms', 'Mild steel IS 2062 E250', 'IS 2062 E250BR', 7.85, 205, 250, 410, 68, 'ms', { laser: 'steel', cnc: 'steel' }],
    ['e350', 'Structural steel IS 2062 E350', 'IS 2062 E350BR', 7.85, 205, 350, 490, 74, 'e350', { laser: 'steel', cnc: 'steel' }],
    ['is1079', 'HR sheet IS 1079 HR2', 'IS 1079 HR2', 7.85, 205, 230, 340, 66, 'is1079', { laser: 'steel', cnc: 'steel' }],
    ['crca', 'CRCA sheet IS 513 CR2', 'IS 513 CR2', 7.85, 205, 220, 350, 72, 'crca', { laser: 'steel', cnc: 'steel' }],
    ['gi', 'GI sheet (galvanised)', 'IS 277', 7.85, 205, 240, 350, 78, 'gi', { laser: 'steel', cnc: 'steel' }],
    ['en8', 'EN8 / C40 bright bar', 'IS 1570 C40', 7.85, 205, 380, 620, 85, 'en8', { laser: 'steel', cnc: 'steel' }],
    ['en19', 'EN19 alloy steel (T)', 'BS 970 709M40', 7.85, 205, 680, 850, 135, 'en24', { cnc: 'steel' }],
    ['en24', 'EN24 alloy steel', 'IS 5517 40Ni2Cr1Mo28', 7.85, 205, 680, 850, 165, 'en24', { cnc: 'steel' }],
    ['en31', 'EN31 bearing steel (annealed)', 'BS 970 534A99', 7.81, 210, 450, 750, 130, 'en24', { cnc: 'steel' }],
  ],
  'Stainless steel': [
    ['ss202', 'Stainless steel 202', 'IS 6911 X04Cr17Mn6Ni4', 7.8, 197, 275, 515, 175, 'ss202', { laser: 'stainless', cnc: 'steel' }],
    ['ss304', 'Stainless steel 304', 'IS 6911 X04Cr19Ni9', 7.9, 193, 205, 515, 240, 'ss304', { laser: 'stainless', cnc: 'steel' }],
    ['ss316', 'Stainless steel 316', 'IS 6911 X04Cr17Ni12Mo2', 8.0, 193, 205, 515, 330, 'ss316', { laser: 'stainless', cnc: 'steel' }],
    ['ss410', 'Stainless steel 410 (annealed)', 'IS 6911 X12Cr12', 7.75, 200, 205, 450, 170, 'ss202', { laser: 'stainless', cnc: 'steel' }],
  ],
  'Cast iron': [
    ['fg260', 'Grey cast iron FG 260', 'IS 210 FG 260', 7.2, 120, null, 260, 110, 'ms', { cnc: 'steel' }],
    ['sg500', 'SG iron 500/7', 'IS 1865 SG 500/7', 7.1, 169, 320, 500, 130, 'ms', { cnc: 'steel' }],
  ],
  'Aluminium': [
    ['aluminium', 'Aluminium', '', 2.7, 69, null, null, null, 'al6061', { laser: 'aluminium', cnc: 'al6061' }],
    ['al6061', 'Aluminium 6061-T6', 'IS 733 64430', 2.7, 69, 276, 310, 330, 'al6061', { laser: 'aluminium', cnc: 'al6061' }],
    ['al6063', 'Aluminium 6063-T6', 'IS 733 63400', 2.69, 69, 214, 240, 290, 'al6063', { laser: 'aluminium', cnc: 'al6061' }],
    ['al6082', 'Aluminium 6082-T6', 'EN 573 AW-6082', 2.7, 70, 260, 310, 340, 'al6061', { laser: 'aluminium', cnc: 'al6061' }],
    ['al7075', 'Aluminium 7075-T6', 'EN 573 AW-7075', 2.81, 72, 503, 572, 750, 'al6061', { cnc: 'al6061' }],
    ['al1100', 'Aluminium 1100 sheet', 'IS 737 19000', 2.71, 69, 95, 110, 280, 'al1100', { laser: 'aluminium', cnc: 'al6061' }],
    ['al5052', 'Aluminium 5052 sheet', 'IS 737 52000', 2.68, 70, 193, 230, 300, 'al5052', { laser: 'aluminium', cnc: 'al6061' }],
  ],
  'Copper alloys': [
    ['brass', 'Brass IS 319', 'IS 319', 8.5, 97, 150, 350, 620, 'brass', { cnc: 'brass' }],
    ['cu', 'Copper ETP', 'IS 191 ETP', 8.94, 117, 70, 220, 900, 'cu', { cnc: 'brass' }],
    ['gunmetal', 'Gunmetal LTB 2 (cast)', 'IS 318 LTB 2', 8.8, 97, 100, 200, 780, 'brass', { cnc: 'brass' }],
  ],
  'Titanium': [
    ['ti64', 'Titanium Ti-6Al-4V', 'ASTM B348 Gr 5', 4.43, 114, 880, 950, 3500, '', {}],
  ],
  'Plastics': [
    ['pla', 'PLA', '', 1.24, 3.5, null, 50, null, '', { print: 'pla' }],
    ['petg', 'PETG', '', 1.27, 2.1, null, 50, null, '', { print: 'petg' }],
    ['abs', 'ABS', '', 1.04, 2.2, null, 40, null, '', { print: 'abs' }],
    ['resin', 'Standard resin (SLA)', '', 1.15, 2.5, null, 50, null, '', { print: 'resin' }],
    ['pa12', 'Nylon PA12 (SLS)', '', 1.01, 1.7, null, 48, null, '', { print: 'pa12' }],
    ['pa6', 'Nylon PA6 (dry)', '', 1.14, 2.7, null, 75, 380, 'pom', { cnc: 'pom' }],
    ['pom', 'POM (Delrin)', '', 1.41, 2.8, null, 65, 420, 'pom', { cnc: 'pom' }],
    ['pc', 'Polycarbonate', '', 1.2, 2.35, null, 62, 400, 'pom', { cnc: 'pom' }],
    ['pmma', 'Acrylic (PMMA)', '', 1.19, 3.1, null, 70, 320, 'pom', { laser: 'acrylic', cnc: 'pom' }],
    ['hdpe', 'HDPE', '', 0.95, 1.0, null, 26, 190, 'pom', { cnc: 'pom' }],
    ['pp', 'Polypropylene', '', 0.905, 1.4, null, 33, 180, 'pom', { cnc: 'pom' }],
    ['pvc', 'PVC (rigid)', '', 1.4, 3.0, null, 50, 200, 'pom', { cnc: 'pom' }],
    ['ptfe', 'PTFE (Teflon)', '', 2.17, 0.5, null, 25, 1200, 'pom', { cnc: 'pom' }],
    ['nbr', 'Rubber (NBR)', '', 1.3, null, null, null, 250, '', {}],
  ],
  'Wood and composites': [
    ['pine', 'Pine wood', '', 0.6, 10, null, null, null, '', {}],
    ['plywood', 'Plywood', '', 0.6, 8, null, null, null, '', { laser: 'plywood' }],
    ['mdf', 'MDF', '', 0.75, 3, null, null, null, '', { laser: 'plywood' }],
    ['fr4', 'Glass epoxy (FR4)', '', 1.85, 20, null, 310, 600, '', {}],
  ],
};
const MATERIALS = {};
for (const [group, rows] of Object.entries(T)) for (const [key, label, std, density, E, y, uts, rate, cost, mk] of rows)
  MATERIALS[key] = Object.freeze({ key, label, std, group, density, E, yield: y, uts, rate, cost, make: mk });
// 'Aluminium' and 'Steel' with no grade are what a part had before this library, and what a new part starts with
const PLAIN = new Set(['aluminium', 'steel']);
const LEGACY = { '2.70': 'aluminium', '7.85': 'steel', '1.24': 'pla', '1.04': 'abs', '0.60': 'pine' };

/* ---------- what a part has stored ---------- */
const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').trim()); return isFinite(n) && n > 0 ? n : null; };
function clean(o) { // a material of your own, checked; throws with what to fix
  const label = String(o.label || '').trim().slice(0, 60), density = num(o.density);
  if (!label) throw new Error('Give the material a name.');
  if (!density || density > 25) throw new Error('Density is a number in g/cm³, such as 7.85. Nothing solid is above 23.');
  const like = MATERIALS[o.like] ? o.like : '';
  const m = { key: String(o.key || '').startsWith('my-') ? o.key : 'my-' + (label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'material'), label, std: String(o.std || '').trim().slice(0, 60), density, E: num(o.E), yield: num(o.yield), uts: num(o.uts), rate: num(o.rate), like };
  if (m.yield && m.uts && m.yield > m.uts) throw new Error('Yield strength cannot be above the tensile strength.');
  return m;
}
const full = m => Object.assign({ group: 'My materials', own: true, cost: m.like ? MATERIALS[m.like].cost : '', make: m.like ? MATERIALS[m.like].make : {} }, m);
function of(value) {
  const v = String(value ?? '').trim().replace(/^"(.*)"$/, '$1');
  if (!v) return MATERIALS[DEFAULT];
  if (MATERIALS[v]) return MATERIALS[v];
  if (v[0] === '{') { try { return full(clean(JSON.parse(v))); } catch (_) { return MATERIALS[DEFAULT]; } }
  const d = /^\d*\.?\d+$/.test(v) ? num(v) : null; if (!d) return MATERIALS[DEFAULT];
  if (LEGACY[d.toFixed(2)]) return MATERIALS[LEGACY[d.toFixed(2)]];
  return { key: '', label: `${d} g/cm³`, std: '', group: '', density: d, E: null, yield: null, uts: null, rate: null, cost: '', make: {} };
}
function store(m) {
  if (typeof m === 'string') m = of(m);
  if (m.own) { const { group, own, cost, make, ...o } = m; void group; void own; void cost; void make; return JSON.stringify(o); }
  return m.key || String(m.density);
}

/* ---------- your own ---------- */
function own(LS) { try { const a = JSON.parse(LS.getItem(OWN_KEY)); return Array.isArray(a) ? a.flatMap(o => { try { return [full(clean(o))]; } catch (_) { return []; } }) : []; } catch (_) { return []; } }
const put = (list, LS) => LS.setItem(OWN_KEY, JSON.stringify(list.map(m => JSON.parse(store(m)))));
function saveOwn(o, LS) { // replaces the one with the same key; a new one never takes a name already in use
  const m = full(clean(o)), list = own(LS), at = list.findIndex(x => x.key === m.key);
  if (at >= 0 && o.key !== m.key) throw new Error(`You already have a material called “${list[at].label}”.`);
  if (at >= 0) list[at] = m; else list.push(m);
  put(list, LS); return m;
}
function removeOwn(key, LS) { put(own(LS).filter(m => m.key !== key), LS); }
const list = LS => [...Object.values(MATERIALS), ...(LS ? own(LS) : [])];
// every word of the text has to be somewhere in the name, the standard or the group; "SS" and "GI" as spoken
const ALIAS = { ss: 'stainless', ally: 'aluminium', aluminum: 'aluminium', delrin: 'pom', teflon: 'ptfe', acrylic: 'pmma', nylon: 'nylon', ci: 'cast', mildsteel: 'mild' };
function search(text, all) {
  const w = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter(m => { const hay = `${m.key} ${m.label} ${m.std} ${m.group}`.toLowerCase(); return w.every(x => hay.includes(x) || (ALIAS[x] && hay.includes(ALIAS[x]))); });
}
// the <option>s of a material menu, by group, with `value` (what a part has stored) chosen even if it isn't in the list
function options(value, LS, esc = s => String(s)) {
  const cur = of(value), curKey = store(cur), all = list(LS), opt = m => `<option value="${esc(store(m))}"${store(m) === curKey ? ' selected' : ''}>${esc(m.label)}${PLAIN.has(m.key) ? ' (no grade)' : ''}</option>`;
  const extra = all.some(m => store(m) === curKey) ? '' : `<optgroup label="This part">${opt(cur)}</optgroup>`;
  return extra + GROUPS.map(g => { const r = all.filter(m => m.group === g); return r.length ? `<optgroup label="${esc(g)}">${r.map(opt).join('')}</optgroup>` : ''; }).join('');
}

/* ---------- size, volume, surface, mass ---------- */
// soup: 9 numbers per triangle (mm). allow: what is added all round for the block it is cut from (mm on each side).
function summary(soup, material, opts = {}) {
  if (!soup || soup.length < 9) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], c = [0, 0, 0]; let V = 0, S = 0;
  for (let i = 0; i < soup.length; i += 9) {
    const ax = soup[i], ay = soup[i + 1], az = soup[i + 2], bx = soup[i + 3], by = soup[i + 4], bz = soup[i + 5], cx = soup[i + 6], cy = soup[i + 7], cz = soup[i + 8];
    for (let k = 0; k < 9; k++) { const v = soup[i + k], a = k % 3; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az, nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    S += Math.hypot(nx, ny, nz) / 2;
    const v = (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6; V += v;
    c[0] += v * (ax + bx + cx) / 4; c[1] += v * (ay + by + cy) / 4; c[2] += v * (az + bz + cz) / 4;
  }
  const size = hi.map((v, i) => v - lo[i]), volume = opts.volume ?? Math.abs(V), m = typeof material === 'object' && material ? material : of(material), al = opts.allow ?? 3;
  const block = size.map(v => Math.ceil(v + 2 * al - 1e-6)), blockVol = block[0] * block[1] * block[2];
  return { size, volume, surface: S, mass: volume / 1000 * m.density, cog: Math.abs(V) > 1e-9 ? c.map(v => v / V) : null, material: m,
    block, blockMass: blockVol / 1000 * m.density, used: blockVol ? volume / blockVol : 0 };
}
const massText = g => g >= 1e6 ? `${+(g / 1e6).toFixed(3)} t` : g >= 1000 ? `${+(g / 1000).toFixed(3)} kg` : `${+g.toFixed(g < 10 ? 2 : 1)} g`;
return { OWN_KEY, DEFAULT, GROUPS, MATERIALS, LEGACY, PLAIN, of, store, own, saveOwn, removeOwn, list, search, options, clean, summary, massText };
});
