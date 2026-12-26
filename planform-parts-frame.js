// Planform standard parts: aluminium profiles and their brackets, T-nuts and end caps; stepper, servo and DC motors;
// electronics board outlines; product hardware (hinges, handles, knobs, feet, castors); pipe fittings in BSP and NPT;
// and user table families, registered at runtime from JSON (registered with planform-parts.js).
// Every table names the standard or the maker's datasheet it comes from. Where the maker leaves a shape open (cast
// brackets, servo cases, castor forks), the table says "typical" or "approximate" and the solid is the envelope.
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPartsFrame = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const need = (name, file) => (root && root[name]) || (typeof require === 'function' ? require('./' + file) : null);
const P = need('PlanformParts', 'planform-parts.js'), S = need('PlanformStandards', 'planform-standards.js');
const { shapes: SH, rnd, IN } = P;
const table = (keys, rows) => Object.fromEntries(Object.entries(rows).map(([size, v]) => [size, Object.fromEntries(keys.map((k, i) => [k, v[i]]))]));
const T = size => S.threadSpec(size);

// materials these parts are made of that the fastener families do not use
Object.assign(P.MATERIALS, {
  fr4: { label: 'PCB (FR-4)', density: 1.85, color: '#2f6b45', grades: ['FR-4'] },
  iron: { label: 'Malleable iron', density: 7.3, color: '#8b9096', grades: ['EN-GJMB-350-10'] },
  zamak: { label: 'Zinc die cast', density: 6.6, color: '#c4c9ce', grades: ['ZP5'] },
});

const families = [];
const add = f => { families.push(f); P.register(f); return f; };
const plane = (p, n) => ({ type: 'plane', p, n });
const axis = (p, n, r = 0) => ({ type: 'axis', p, n, r });
// a rectangle with round corners of radius r, corner at (x0, y0)
function roundRect(w, h, r, x0 = 0, y0 = 0) {
  if (!(r > 0)) return { poly: [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]] };
  return { path: [[x0 + r, y0], [x0 + w - r, y0], { c: [x0 + w - r, y0 + r] }, [x0 + w, y0 + r], [x0 + w, y0 + h - r], { c: [x0 + w - r, y0 + h - r] },
    [x0 + w - r, y0 + h], [x0 + r, y0 + h], { c: [x0 + r, y0 + h - r] }, [x0, y0 + h - r], [x0, y0 + r], { c: [x0 + r, y0 + r] }] };
}
const box = (x0, x1, y0, y1) => ({ poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// a sphere of radius r at height z on the axis
const sphere = (G, r, z = 0) => G.revolve([[0, z - r], { c: [0, z] }, [0, z + r]]);
// the words "2020", "4080"... in a request, and the series they belong to
const SERIES_RE = /(?:^|\s)(20[2-8]0|30[36]0|40[48]0)(?:\s|$|[a-z-])/;

/* =================== aluminium profiles =================== */
// B-type slot (Misumi HFS5/HFS6/HFS8, Bosch Rexroth, item): c cell size, wo slot opening, t lip, wc chamber width, ds slot depth
// from the face, wb width at the bottom of the chamber, bore centre bore (tapping size, M5/M8/M10 thread-forming).
// Misumi catalogue values for the slot; the inner webs and the corner voids of the real profile are left solid.
const TSLOT = table(['c', 'wo', 't', 'wc', 'ds', 'wb', 'bore', 'slot'], {
  20: [20, 6.2, 1.8, 11, 6.1, 5.6, 4.2, 6], 30: [30, 8.2, 2.2, 16.5, 9, 7, 6.8, 8], 40: [40, 8.2, 4.3, 20, 12.2, 7, 8.4, 8],
});
// V-slot (OpenBuilds V-Slot drawing; 30 and 40 series after the makers' V-slot catalogues, approximate): wv the V at the
// face, 45° down to the opening wo; the lip below the V is t thick
const VSLOT = table(['c', 'wv', 'wo', 't', 'wc', 'ds', 'wb', 'bore', 'slot'], {
  20: [20, 9.16, 6.2, 3.3, 11, 6.4, 5.6, 4.2, 6], 30: [30, 12, 8.2, 4.1, 16.5, 9, 7, 6.8, 8], 40: [40, 12, 8.2, 6.2, 20, 12.2, 7, 8.4, 8],
});
// the sections: cells across (nx) and up (ny), of the series' cell size
const SECTIONS = { 2020: [20, 1, 1], 2040: [20, 2, 1], 3030: [30, 1, 1], 4040: [40, 1, 1], 4080: [40, 2, 1] };
// one slot's outline, in (u along the face, v into the profile), from u < 0 to u > 0
function slotPoints(s, v) {
  const tv = (s.ds - s.t) * 0.3, inner = [[-s.wo / 2, s.t], [-s.wc / 2, s.t], [-s.wc / 2, s.t + tv], [-s.wb / 2, s.ds], [s.wb / 2, s.ds], [s.wc / 2, s.t + tv], [s.wc / 2, s.t], [s.wo / 2, s.t]];
  if (!v) return [[-s.wo / 2, 0], ...inner, [s.wo / 2, 0]];
  const dv = (s.wv - s.wo) / 2;
  return [[-s.wv / 2, 0], [-s.wo / 2, dv], ...inner, [s.wo / 2, dv], [s.wv / 2, 0]];
}
// the section of a profile: its outline with a slot in the middle of every cell on every face, and a bore in every cell
function profileSection(size, v) {
  const [c, nx, ny] = SECTIONS[size], s = (v ? VSLOT : TSLOT)[c], W = c * nx, H = c * ny, pts = [];
  // the four faces, counter-clockwise: start corner, direction d, inward normal n, number of cells along
  const faces = [[[-W / 2, -H / 2], [1, 0], [0, 1], nx], [[W / 2, -H / 2], [0, 1], [-1, 0], ny], [[W / 2, H / 2], [-1, 0], [0, -1], nx], [[-W / 2, H / 2], [0, -1], [1, 0], ny]];
  for (const [a, d, n, k] of faces) {
    pts.push(a.slice());
    for (let i = 0; i < k; i++) {
      const u0 = c * (i + 0.5), C = [a[0] + d[0] * u0, a[1] + d[1] * u0];
      for (const [u, w] of slotPoints(s, v)) pts.push([rnd(C[0] + d[0] * u + n[0] * w, 6), rnd(C[1] + d[1] * u + n[1] * w, 6)]);
    }
  }
  const bores = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) bores.push([-W / 2 + c * (i + 0.5), -H / 2 + c * (j + 0.5)]);
  return { outline: pts, bores, bore: s.bore, W, H, c, slot: s };
}
const PROFILE_LENGTHS = [100, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1200, 1500, 2000, 3000];
const profileFamily = (id, label, v) => add({
  id, label, category: 'Profiles and frames', standards: v ? ['OpenBuilds V-Slot'] : ['B-type slot (Misumi HFS)'],
  aliases: v ? ['v-slot', 'vslot', 'v slot', 'v-slot profile', 'openbuilds'] : ['profile', 'aluminium profile', 'aluminum profile', 'extrusion', 'aluminium extrusion', 'aluminum extrusion', 't-slot', 'tslot', 'b-type', 'item profile', 'bosch profile'],
  sizes: () => Object.keys(SECTIONS), lengths: () => PROFILE_LENGTHS, cutToLength: true,
  defaults: { std: v ? 'OpenBuilds V-Slot' : 'B-type slot (Misumi HFS)', size: '2020', length: 500, material: 'aluminium', grade: '6063-T5' }, materials: ['aluminium'],
  parse(t) {
    const m = SERIES_RE.exec(t); if (!m || !SECTIONS[m[1]]) return null;
    if (v !== /v-?\s?slot|openbuilds/.test(t)) return null;
    return { spec: { size: m[1] }, score: /profile|extrusion|slot|alu/.test(t) ? 22 : 14, text: m[1] };
  },
  build(o, G) {
    const sec = profileSection(o.size, v), L = o.length;
    G.extrude([{ poly: sec.outline }, ...sec.bores.map(([x, y]) => SH.circle(sec.bore / 2, x, y))], 0, L);
    G.note(`cut to ${rnd(L, 2)} mm; centre bore${sec.bores.length > 1 ? 's' : ''} Ø${sec.bore} for M${{ 20: 5, 30: 8, 40: 10 }[sec.c]} tapping; slot ${sec.slot.slot}`);
    return { axis: axis([0, 0, L / 2], [0, 0, 1], sec.c / 2), end1: plane([0, 0, 0], [0, 0, -1]), end2: plane([0, 0, L], [0, 0, 1]),
      side: plane([0, -sec.H / 2, L / 2], [0, -1, 0]), top: plane([0, sec.H / 2, L / 2], [0, 1, 0]) };
  },
  name: o => `${v ? 'V-slot' : 'T-slot'} profile ${o.size} × ${rnd(o.length, 2)} mm`,
  designation: o => `${v ? 'V-slot' : 'Profile'} ${o.size} ${v ? '' : 'B-type slot ' + (v ? VSLOT : TSLOT)[SECTIONS[o.size][0]].slot + ' '}× ${rnd(o.length, 2)} mm`.replace(/\s+/g, ' '),
});
profileFamily('profile-tslot', 'Aluminium profile, T-slot', false);
profileFamily('profile-vslot', 'Aluminium profile, V-slot', true);

// the series a request names: "2040" → 20 series
const seriesOf = t => { const m = SERIES_RE.exec(t); return m ? +m[1].slice(0, 2) : null; };
const seriesSize = n => ({ 20: '2020', 30: '3030', 40: '4040' })[n];

// cast corner brackets (typical, Misumi HBLFSN / generic die-cast): a leg length, w width, t wall, tw side walls, hole Ø
const BRACKET = table(['a', 'w', 't', 'tw', 'hole'], { 2020: [20, 20, 3, 2, 5.5], 3030: [30, 30, 4, 2.5, 6.6], 4040: [40, 40, 4.5, 3, 8.5] });
add({
  id: 'profile-bracket', label: 'Corner bracket for profile', category: 'Profiles and frames', standards: ['Typical (die cast)'],
  aliases: ['corner bracket', 'angle bracket', 'profile bracket', 'l bracket profile', 'cast bracket', 'gusset bracket'],
  sizes: () => Object.keys(BRACKET), defaults: { std: 'Typical (die cast)', size: '2020', material: 'zamak', grade: '' }, materials: ['zamak', 'aluminium'],
  parse(t) { const n = seriesOf(t); return n && /bracket|gusset/.test(t) && !/nema|motor/.test(t) ? { spec: { size: seriesSize(n) }, score: 22, text: SERIES_RE.exec(t)[1] } : null; },
  build(o, G) {
    const b = BRACKET[o.size], { a, w, t, tw } = b, u = t + (a - t) / 2;
    G.extrude({ poly: [[0, 0], [a, 0], [a, t], [t, t], [t, a], [0, a]] }, -w / 2, w / 2, { plane: 'XZ' });
    const wall = { poly: [[t - 0.01, t - 0.01], [a, t - 0.01], [t - 0.01, a]] };
    G.extrude(wall, -w / 2, -w / 2 + tw, { plane: 'XZ' }); G.extrude(wall, w / 2 - tw, w / 2, { plane: 'XZ' });
    G.cut(SH.circle(b.hole / 2, u, 0), -0.1, t + 0.1);
    G.cut(SH.circle(b.hole / 2, 0, u), -0.1, t + 0.1, { plane: 'YZ' });
    return { base: plane([u, 0, 0], [0, 0, -1]), back: plane([0, 0, u], [-1, 0, 0]), hole1: axis([u, 0, 0], [0, 0, 1], b.hole / 2), hole2: axis([0, 0, u], [1, 0, 0], b.hole / 2) };
  },
  name: o => `Corner bracket for ${o.size} profile`, designation: o => `Corner bracket ${o.size}, ${BRACKET[o.size].a}×${BRACKET[o.size].a}×${BRACKET[o.size].w}`,
});

// T-nuts (Misumi HNTT / HNTAJ, typical): by slot; slide-in block and drop-in (roll-in) half-moon. wb base width, hb base
// height, wn neck width, hn neck height, Ln length; the nuts sit with the top of the neck at z = 0
const TNUT = { 'Slot 6': { wb: 10, hb: 3.2, wn: 5.8, hn: 1.6, Ln: 10, sizes: ['M3', 'M4', 'M5'] }, 'Slot 8': { wb: 15.5, hb: 5, wn: 7.8, hn: 2, Ln: 16, sizes: ['M4', 'M5', 'M6', 'M8'] } };
const tnutStd = t => { if (/slot\s*8/.test(t)) return 'Slot 8'; if (/slot\s*6/.test(t)) return 'Slot 6'; const n = seriesOf(t); return n ? (n === 20 ? 'Slot 6' : 'Slot 8') : null; };
const tnutFamily = (id, label, drop) => add({
  id, label, category: 'Profiles and frames', standards: ['Slot 6', 'Slot 8'], thread: 'metric',
  aliases: drop ? ['drop in t-nut', 'drop-in t-nut', 'drop in nut', 'roll in nut', 'roll-in t-nut', 'half moon nut', 'spring nut', 'post assembly nut'] : ['t-nut', 't nut', 'tnut', 'slide in nut', 'slide-in t-nut', 'slot nut', 'sliding nut', 'tee nut'],
  sizes: o => TNUT[o.std].sizes, defaults: { std: 'Slot 6', size: 'M5', material: 'zinc', grade: '' }, materials: ['zinc', 'a2'],
  parse(t) {
    const std = tnutStd(t); if (!/nut/.test(t) || !/t-?\s?nut|slot|roll|drop|half moon|tee/.test(t)) return null;
    if (drop !== /drop|roll|half moon|spring|post/.test(t)) return null;
    return std ? { spec: { std }, score: 16, text: (SERIES_RE.exec(t) || [, ''])[1] || undefined } : { score: 14 };
  },
  build(o, G) {
    const n = TNUT[o.std], d = T(o.size).d, z0 = -n.hn - n.hb;
    if (drop) {
      const a = n.Ln / 2, h = n.hb, R = (a * a + h * h) / (2 * h);
      G.extrude({ path: [[-a, -n.hn], [a, -n.hn], { c: [0, z0 + R], cw: true }] }, -n.wb / 2, n.wb / 2, { plane: 'YZ' });
      G.extrude(SH.rect(n.wn, n.Ln * 0.7), -n.hn - 0.3, 0);
    } else {
      G.extrude({ poly: [[-n.wb / 2, z0], [n.wb / 2, z0], [n.wb / 2, -n.hn], [n.wn / 2, -n.hn], [n.wn / 2, 0], [-n.wn / 2, 0], [-n.wn / 2, -n.hn], [-n.wb / 2, -n.hn]] }, -n.Ln / 2, n.Ln / 2, { plane: 'XZ' });
    }
    G.cut(SH.circle(d / 2), z0 - 0.1, 0.1);
    return { axis: axis([0, 0, z0 / 2], [0, 0, 1], d / 2), top: plane([0, 0, 0], [0, 0, 1]), lip: plane([0, 0, -n.hn], [0, 0, 1]) };
  },
  name: o => `${drop ? 'Drop-in' : 'Slide-in'} T-nut ${o.size}, ${o.std.toLowerCase()}`, designation: o => `T-nut ${drop ? 'drop-in' : 'slide-in'} ${o.std.toLowerCase()} ${o.size}`,
});
tnutFamily('t-nut', 'T-nut, slide-in', false);
tnutFamily('t-nut-drop', 'T-nut, drop-in', true);

// end caps (typical, ABS): a plate of the section, tc thick, with a peg into every centre bore
add({
  id: 'profile-end-cap', label: 'End cap for profile', category: 'Profiles and frames', standards: ['Typical'], aliases: ['end cap', 'profile cap', 'end cover', 'cap profile'],
  sizes: () => Object.keys(SECTIONS), defaults: { std: 'Typical', size: '2020', material: 'plastic', grade: '' }, materials: ['plastic', 'nylon'],
  parse(t) { const m = SERIES_RE.exec(t); return m && SECTIONS[m[1]] && /cap|cover/.test(t) ? { spec: { size: m[1] }, score: 22, text: m[1] } : null; },
  build(o, G) {
    const sec = profileSection(o.size, false), tc = sec.c >= 30 ? 3 : 2.5;
    G.extrude(roundRect(sec.W, sec.H, 1, -sec.W / 2, -sec.H / 2), 0, tc);
    G.extrude(sec.bores.map(([x, y]) => SH.circle(sec.bore / 2 - 0.1, x, y)), -6, 0.1);
    return { mount: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, tc], [0, 0, 1]), axis: axis([0, 0, 0], [0, 0, 1], sec.bore / 2) };
  },
  name: o => `End cap for ${o.size} profile`, designation: o => `End cap ${o.size}`,
});

/* =================== motors =================== */
// hybrid stepper motors, NEMA ICS 16 frame sizes: A square face, B hole spacing, hole (tapped M or through Ø), hd hole
// drill, hdep tapped depth, tf flange thickness (through holes: the body behind the flange is relieved), Dp pilot boss
// Ø × hp, shaft ds × ls (from the face), D-flat df deep over fl from the tip, c corner chamfer. Body lengths are the
// makers' usual stock (17HS..., 23HS...); NEMA fixes the face, not the length.
const NEMA = table(['A', 'B', 'hole', 'hd', 'hdep', 'tf', 'Dp', 'hp', 'ds', 'ls', 'df', 'fl', 'c', 'lengths'], {
  8: [20.3, 16, 'M2', 1.6, 2.5, 0, 15, 1.5, 4, 10, 0.5, 7, 2, [30, 38]],
  11: [28.2, 23, 'M2.5', 2.05, 2.5, 0, 22, 2, 5, 20, 0.5, 15, 2.5, [32, 45, 51]],
  14: [35.2, 26, 'M3', 2.5, 3.5, 0, 22, 2, 5, 24, 0.5, 15, 3, [28, 34, 42, 52]],
  17: [42.3, 31, 'M3', 2.5, 4.5, 0, 22, 2, 5, 24, 0.5, 15, 4, [34, 40, 48, 60]],
  23: [56.4, 47.14, 'Ø5.2', 5.2, 0, 5, 38.1, 1.6, 6.35, 21, 0.5, 15, 0, [41, 56, 76, 100]],
  34: [86, 69.6, 'Ø6.5', 6.5, 0, 8, 73, 1.6, 12.7, 32, 1, 25, 0, [66, 80, 96, 118, 156]],
});
const octagon = (A, c) => { const a = A / 2; return c > 0 ? { poly: [[-a + c, -a], [a - c, -a], [a, -a + c], [a, a - c], [a - c, a], [-a + c, a], [-a, a - c], [-a, -a + c]] } : SH.rect(A, A); };
for (const fr of Object.keys(NEMA)) {
  const n = NEMA[fr], re = new RegExp(`nema\\s*-?\\s*${fr}(?!\\d)(?:\\s*(?:x|×)?\\s*(\\d+))?`);
  add({
    id: `stepper-nema${fr}`, label: `Stepper motor NEMA ${fr}`, category: 'Motors', standards: ['NEMA ICS 16'],
    aliases: [`nema${fr}`, `nema ${fr}`, `nema ${fr} stepper`, `${fr}hs`, 'stepper', 'stepper motor', 'stepping motor'],
    sizes: () => n.lengths.map(String), defaults: { std: 'NEMA ICS 16', size: String(n.lengths[Math.min(2, n.lengths.length - 1)]), material: 'steel', grade: '' }, materials: ['steel'],
    parse(t) {
      const m = re.exec(t); if (!m) return null;
      if (/bracket|mount/.test(t)) return null;
      return m[1] && n.lengths.includes(+m[1]) ? { spec: { size: m[1] }, score: 26 } : { score: 20 };
    },
    build(o, G) {
      const L = +o.size, b = n.B / 2, holes = [[b, b], [-b, b], [-b, -b], [b, -b]];
      G.extrude(octagon(n.A, n.c), -L, 0);
      G.extrude(SH.circle(n.Dp / 2), -0.1, n.hp);
      G.extrude(SH.circle(n.ds / 2), -1, n.ls);
      G.cut(SH.rect(n.df + 1, n.ds + 2, n.ds / 2 - n.df + (n.df + 1) / 2, 0), n.ls - n.fl, n.ls + 0.1);
      if (n.tf) {
        const k = (n.A - n.B) / 2 + 3; for (const [x, y] of holes) G.cut(SH.rect(2 * k, 2 * k, x, y), -L - 0.1, -n.tf);
        G.cut(holes.map(([x, y]) => SH.circle(n.hd / 2, x, y)), -n.tf - 0.1, 0.1);
      } else G.cut(holes.map(([x, y]) => SH.circle(n.hd / 2, x, y)), -n.hdep, 0.1);
      G.note(`NEMA ${fr}: ${n.A} mm square, holes ${n.hole}${n.tf ? ' through the flange' : ' ▽' + n.hdep} on ${n.B} mm, pilot Ø${n.Dp}, shaft Ø${n.ds} with a D-flat`);
      return { mount: plane([0, 0, 0], [0, 0, 1]), axis: axis([0, 0, n.ls / 2], [0, 0, 1], n.ds / 2), pilot: axis([0, 0, 0], [0, 0, 1], n.Dp / 2), back: plane([0, 0, -L], [0, 0, -1]) };
    },
    name: o => `Stepper motor NEMA ${fr} × ${o.size}`, designation: o => `NEMA ${fr} stepper, ${n.A} sq × ${o.size}`,
  });
}

// stepper L-brackets (typical stamped steel): t thick, base B deep, slot holes for M5 in the base; the motor's face goes on
// the inside of the upright plate (x = t), its body over the base, its centre at height t + A/2
const STEP_BRACKET = table(['frame', 't', 'base', 'bore', 'hole'], { 'NEMA 17': [17, 3, 40, 23, 3.4], 'NEMA 23': [23, 4, 52, 39, 5.5] });
add({
  id: 'stepper-bracket', label: 'Stepper motor L-bracket', category: 'Motors', standards: ['Typical'],
  aliases: ['motor bracket', 'stepper bracket', 'l bracket', 'motor mount', 'stepper mount', 'nema bracket'],
  sizes: () => Object.keys(STEP_BRACKET), defaults: { std: 'Typical', size: 'NEMA 17', material: 'steel', grade: '' }, materials: ['steel', 'aluminium'],
  parse(t) { const m = /nema\s*-?\s*(17|23)(?!\d)/.exec(t); return m && /bracket|mount/.test(t) ? { spec: { size: `NEMA ${m[1]}` }, score: 24 } : null; },
  build(o, G) {
    const k = STEP_BRACKET[o.size], n = NEMA[k.frame], t = k.t, W = n.A, H = t + n.A, zc = t + n.A / 2, b = n.B / 2;
    G.extrude({ poly: [[0, 0], [k.base, 0], [k.base, t], [t, t], [t, H], [0, H]] }, -W / 2, W / 2, { plane: 'XZ' });
    G.cut([SH.circle(k.bore / 2, 0, zc), ...[[b, b], [-b, b], [-b, -b], [b, -b]].map(([y, z]) => SH.circle(k.hole / 2, y, zc + z))], -0.1, t + 0.1, { plane: 'YZ' });
    const xs = t + (k.base - t) * 0.6;
    G.cut([SH.slot(10, 5.5, xs, W / 2 - 7), SH.slot(10, 5.5, xs, -W / 2 + 7)], -0.1, t + 0.1);
    return { mount: plane([t, 0, zc], [1, 0, 0]), base: plane([k.base / 2, 0, 0], [0, 0, -1]), axis: axis([t / 2, 0, zc], [1, 0, 0], k.bore / 2) };
  },
  name: o => `L-bracket for ${o.size} stepper`, designation: o => `${o.size} motor L-bracket, ${STEP_BRACKET[o.size].t} mm`,
});

// hobby servos (TowerPro SG90 and MG996R datasheets): case L × W × H (H from the bottom to the top of the case), tabs Lt
// overall × tt thick with their underside at zt, holes Ø dh at spacing ph (two across the width for MG996R, wq apart),
// output shaft off-centre by e, gear boss Ø db × hb, spline Ø dsp × hs
const SERVO = table(['L', 'W', 'H', 'Lt', 'tt', 'zt', 'dh', 'ph', 'wq', 'e', 'db', 'hb', 'dsp', 'hs'], {
  SG90: [22.2, 11.8, 22.7, 32.2, 2.5, 15.9, 2, 27.8, 0, 5.2, 11.8, 4, 4.8, 3.2],
  MG996R: [40.7, 19.7, 36.6, 54.5, 2.5, 26.5, 4.4, 49.5, 10, 10.2, 13, 3.5, 5.8, 2.8],
});
add({
  id: 'hobby-servo', label: 'Hobby servo', category: 'Motors', standards: ['Maker datasheet'], aliases: ['servo', 'rc servo', 'hobby servo', 'micro servo', 'servo motor'],
  sizes: () => Object.keys(SERVO), defaults: { std: 'Maker datasheet', size: 'SG90', material: 'plastic', grade: '' }, materials: ['plastic'],
  parse(t) { const m = /\b(sg\s?90|mg\s?996r?)\b/.exec(t); return m ? { spec: { size: /sg/.test(m[1]) ? 'SG90' : 'MG996R' }, score: 26 } : null; },
  build(o, G) {
    const s = SERVO[o.size], ztop = s.zt + s.tt;
    G.extrude(SH.rect(s.L, s.W), 0, s.H);
    G.extrude(SH.rect(s.Lt, s.W), s.zt, ztop);
    const hx = s.ph / 2, ys = s.wq ? [-s.wq / 2, s.wq / 2] : [0];
    G.cut([-hx, hx].flatMap(x => ys.map(y => SH.circle(s.dh / 2, x, y))), s.zt - 0.1, ztop + 0.1);
    G.extrude(SH.circle(s.db / 2, s.e, 0), s.H - 0.1, s.H + s.hb);
    G.extrude(SH.circle(s.dsp / 2, s.e, 0), s.H + s.hb - 0.1, s.H + s.hb + s.hs);
    G.note(`${o.size} outline after the maker's datasheet: case ${s.L}×${s.W}×${s.H}, tabs ${s.Lt} with holes Ø${s.dh} at ${s.ph}`);
    return { mount: plane([0, 0, s.zt], [0, 0, -1]), axis: axis([s.e, 0, s.H], [0, 0, 1], s.dsp / 2), bottom: plane([0, 0, 0], [0, 0, -1]) };
  },
  name: o => `Servo ${o.size}`, designation: o => `Servo ${o.size}`,
});

// brushed DC motors (typical RS-550 and 775 class): case D × L, front boss Db × hb, shaft ds × ls beyond the boss,
// two tapped holes M on pitch p in the front face
const DCM = table(['D', 'L', 'Db', 'hb', 'ds', 'ls', 'hole', 'p'], { 550: [35.8, 57, 12.3, 3.6, 3.17, 13.4, 'M3', 25], 775: [42, 66.7, 17.5, 4.8, 5, 17, 'M4', 29] });
add({
  id: 'dc-motor', label: 'DC motor', category: 'Motors', standards: ['Typical'], aliases: ['dc motor', 'brushed motor', 'rs-550', 'rs550', '775 motor', '550 motor', 'drill motor'],
  sizes: () => Object.keys(DCM), defaults: { std: 'Typical', size: '775', material: 'steel', grade: '' }, materials: ['steel'],
  parse(t) { const m = /(?:^|\s|rs-?)(550|775)(?!\d)/.exec(t); return m && /motor|rs|dc/.test(t) ? { spec: { size: m[1] }, score: 24, text: m[1] } : null; },
  build(o, G) {
    const m = DCM[o.size], d = T(m.hole).tapDrill, r = m.D / 2, c = 1;
    G.revolve([[0, -m.L], [r - c, -m.L], [r, -m.L + c], [r, -c], [r - c, 0], [0, 0]]);
    G.extrude(SH.circle(m.Db / 2), -0.1, m.hb);
    G.extrude(SH.circle(m.ds / 2), -1, m.hb + m.ls);
    G.cut([SH.circle(d / 2, m.p / 2, 0), SH.circle(d / 2, -m.p / 2, 0)], -2 * T(m.hole).d, 0.1);
    return { mount: plane([0, 0, 0], [0, 0, 1]), axis: axis([0, 0, m.hb], [0, 0, 1], m.ds / 2), body: axis([0, 0, -m.L / 2], [0, 0, 1], r) };
  },
  name: o => `DC motor ${o.size}`, designation: o => `DC motor ${o.size}, Ø${DCM[o.size].D}×${DCM[o.size].L}`,
});

/* =================== electronics =================== */
// boards as envelopes: the PCB (corner at the origin, t thick) with its mounting holes, and blocks for the parts that
// stand up (connectors, headers, modules) as [x0, x1, y0, y1, z0, z1] (z from the board's underside). Positions after
// the makers' mechanical drawings (Arduino Uno Rev3 and Nano, Raspberry Pi 4 B and 5, Espressif ESP32-DevKitC V4).
const BOARDS = {
  'arduino:Uno': { w: 68.6, h: 53.3, t: 1.6, r: 0, hole: 3.2, holes: [[13.97, 2.54], [15.24, 50.8], [66.04, 7.62], [66.04, 35.56]],
    blocks: [[-6.35, 9.9, 31.75, 43.75, 1.5, 12.5], [-1.8, 12, 3.3, 12.3, 1.5, 12.6], [18.8, 64.8, 49.5, 52.1, 1.5, 10.1], [27.9, 63.5, 1.3, 3.8, 1.5, 10.1]] },
  'arduino:Nano': { w: 43.18, h: 17.78, t: 1.6, r: 0, hole: 1.78, holes: [[1.27, 1.27], [41.91, 1.27], [1.27, 16.51], [41.91, 16.51]],
    blocks: [[-1.5, 7.5, 5.4, 12.4, 1.5, 5.6], [3.17, 41.27, 0.13, 2.67, -8.5, 0.1], [3.17, 41.27, 15.11, 17.65, -8.5, 0.1]] },
  'pi:4 Model B': { w: 85, h: 56, t: 1.4, r: 3, hole: 2.7, holes: [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]],
    blocks: [[65.5, 87.5, 37.75, 53.75, 1.3, 14.9], [70, 87.5, 20.5, 33.6, 1.3, 17.4], [70, 87.5, 2.5, 15.6, 1.3, 17.4], [7.1, 57.9, 49.9, 55, 1.3, 9.9]] },
  'pi:5': { w: 85, h: 56, t: 1.4, r: 3, hole: 2.7, holes: [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]],
    blocks: [[65.5, 87.5, 2.2, 18.2, 1.3, 14.9], [70, 87.5, 22.5, 35.6, 1.3, 17.4], [70, 87.5, 40.4, 53.5, 1.3, 17.4], [7.1, 57.9, 49.9, 55, 1.3, 9.9]] },
  'esp32:DevKitC V4': { w: 54.4, h: 27.9, t: 1.6, r: 0, hole: 0, holes: [],
    blocks: [[36.4, 55.9, 1.2, 26.7, 1.5, 4.7], [-1, 6, 10.3, 17.6, 1.5, 4.5], [2.87, 51.13, 0, 2.54, -8.5, 0.1], [2.87, 51.13, 25.36, 27.9, -8.5, 0.1]] },
};
const boardFamily = (id, label, prefix, standard, aliases, parse) => add({
  id, label, category: 'Electronics', standards: [standard], aliases,
  sizes: () => Object.keys(BOARDS).filter(k => k.startsWith(prefix + ':')).map(k => k.slice(prefix.length + 1)),
  defaults: { std: standard, size: Object.keys(BOARDS).find(k => k.startsWith(prefix + ':')).slice(prefix.length + 1), material: 'fr4', grade: '' }, materials: ['fr4'],
  parse,
  build(o, G) {
    const b = BOARDS[`${prefix}:${o.size}`];
    G.extrude([roundRect(b.w, b.h, b.r), ...b.holes.map(([x, y]) => SH.circle(b.hole / 2, x, y))], 0, b.t);
    for (const [x0, x1, y0, y1, z0, z1] of b.blocks) G.extrude(box(x0, x1, y0, y1), z0, z1);
    if (!b.holes.length) G.note(`${label} ${o.size} has no mounting holes: hold it by its pin headers`);
    const refs = { mount: plane([b.w / 2, b.h / 2, 0], [0, 0, -1]), top: plane([b.w / 2, b.h / 2, b.t], [0, 0, 1]) };
    b.holes.forEach(([x, y], i) => { refs['hole' + (i + 1)] = axis([x, y, 0], [0, 0, 1], b.hole / 2); });
    return refs;
  },
  name: o => `${label} ${o.size}`, designation: o => `${label} ${o.size} (envelope)`,
});
boardFamily('arduino', 'Arduino', 'arduino', 'Arduino board drawing', ['arduino', 'arduino uno', 'arduino nano', 'uno', 'nano'],
  t => /\buno\b/.test(t) ? { spec: { size: 'Uno' }, score: 22 } : /\bnano\b/.test(t) ? { spec: { size: 'Nano' }, score: 22 } : null);
boardFamily('raspberry-pi', 'Raspberry Pi', 'pi', 'Raspberry Pi mechanical drawing', ['raspberry pi', 'raspberry', 'rpi', 'pi 4', 'pi 5', 'rpi4', 'rpi5'],
  t => { const m = /(?:raspberry\s*pi|rpi|\bpi)\s*([45])(?!\d)/.exec(t); return m ? { spec: { size: m[1] === '4' ? '4 Model B' : '5' }, score: 24 } : null; });
boardFamily('esp32-devkit', 'ESP32', 'esp32', 'Espressif DevKitC drawing', ['esp32', 'esp32 devkit', 'devkitc', 'esp-32', 'esp32 dev board'], null);

/* =================== product hardware =================== */
// butt hinges (typical steel, BS EN 1935 sizes): L leaf length, W open width, t leaf thickness, dk knuckle Ø, n holes
// a leaf, dh hole Ø. The pin is the Z axis, the leaves lie open in the XZ plane, the knuckle is drawn as one barrel.
const BUTT = table(['L', 'W', 't', 'dk', 'n', 'dh'], { 50: [50, 38, 1.4, 5, 2, 3.5], 63: [63, 42, 1.6, 5.5, 3, 4], 75: [75, 50, 1.8, 6, 3, 4.5], 100: [100, 62, 2, 7, 4, 5] });
function hingeBody(G, L, W, t, dk, holes, dh) {
  G.extrude(SH.rect(W, L, 0, L / 2), -t / 2, t / 2, { plane: 'XZ' });
  G.extrude(SH.circle(dk / 2), 0, L);
  if (holes.length) G.cut(holes.map(([x, z]) => SH.circle(dh / 2, x, z)), -t, t, { plane: 'XZ' });
  return { pin: axis([0, 0, L / 2], [0, 0, 1], dk / 2), leaf1: plane([W / 4, -t / 2, L / 2], [0, -1, 0]), leaf2: plane([-W / 4, -t / 2, L / 2], [0, -1, 0]), bottom: plane([0, 0, 0], [0, 0, -1]) };
}
add({
  id: 'butt-hinge', label: 'Butt hinge', category: 'Product hardware', standards: ['BS EN 1935 (typical)'], aliases: ['hinge', 'butt hinge', 'door hinge', 'leaf hinge'],
  sizes: () => Object.keys(BUTT), defaults: { std: 'BS EN 1935 (typical)', size: '75', material: 'steel', grade: '' }, materials: ['steel', 'a2', 'brass'],
  parse(t) { const m = /(?:^|\s)(50|63|75|100)\s*(?:mm)?(?:\s|$)/.exec(t); return m && /hinge/.test(t) && !/piano|continuous/.test(t) ? { spec: { size: m[1] }, score: 20, text: m[0].trim() } : null; },
  build(o, G) {
    const h = BUTT[o.size], xs = [h.W / 2 * 0.55], zs = Array.from({ length: h.n }, (_, i) => h.L * (i + 0.5) / h.n), holes = [];
    for (const z of zs) for (const x of xs) holes.push([x, z], [-x, z]);
    return hingeBody(G, h.L, h.W, h.t, h.dk, holes, h.dh);
  },
  name: o => `Butt hinge ${o.size} mm`, designation: o => `Butt hinge ${o.size}×${BUTT[o.size].W}×${BUTT[o.size].t}`,
});
// piano (continuous) hinges (typical): W open width, t, dk, holes dh every 50 mm, staggered; cut to length
const PIANO = table(['W', 't', 'dk', 'dh'], { 25: [25, 0.8, 3, 2.5], 32: [32, 1, 3.5, 3], 40: [40, 1, 4, 3.5], 50: [50, 1.2, 4.5, 4] });
add({
  id: 'piano-hinge', label: 'Piano hinge', category: 'Product hardware', standards: ['Typical'], aliases: ['piano hinge', 'continuous hinge', 'long hinge'],
  sizes: () => Object.keys(PIANO), lengths: () => [300, 600, 900, 1200, 1800], cutToLength: true,
  defaults: { std: 'Typical', size: '32', length: 300, material: 'steel', grade: '' }, materials: ['steel', 'a2', 'aluminium', 'brass'],
  parse(t) { const m = /(?:^|\s)(25|32|40|50)\s*(?:mm)?\s*(?:wide|w)?(?:\s|$)/.exec(t); return m && /piano|continuous/.test(t) ? { spec: { size: m[1] }, score: 22, text: m[0].trim() } : null; },
  build(o, G) {
    const h = PIANO[o.size], L = o.length, x = h.W / 2 * 0.55, holes = [];
    for (let z = 25, i = 0; z < L - 10; z += 50, i++) holes.push([i % 2 ? -x : x, z]);
    for (let z = 50, i = 0; z < L - 10; z += 50, i++) holes.push([i % 2 ? x : -x, z]);
    return hingeBody(G, L, h.W, h.t, h.dk, holes, h.dh);
  },
  name: o => `Piano hinge ${o.size} × ${rnd(o.length, 2)} mm`, designation: o => `Piano hinge ${o.size}×${PIANO[o.size].t} × ${rnd(o.length, 2)} mm`,
});

// bar pull handles (typical cabinet handle): c hole centres, bar Ø db, overall Lb, posts Ø dp, projection h (to the bar's
// top), tapped M4 in the posts
const PULL = table(['c', 'db', 'Lb', 'dp', 'h'], { 96: [96, 12, 156, 12, 35], 128: [128, 12, 188, 12, 35], 160: [160, 12, 220, 12, 35], 192: [192, 12, 252, 12, 38], 224: [224, 12, 284, 12, 38] });
const handleSize = (t, list) => { const m = new RegExp(`(?:^|\\s)(${list.join('|')})\\s*(?:mm)?(?:\\s|$)`).exec(t); return m ? m[1] : null; };
add({
  id: 'pull-handle', label: 'Bar pull handle', category: 'Product hardware', standards: ['Typical'], aliases: ['pull handle', 'bar handle', 'cabinet handle', 'drawer handle', 't bar handle'],
  sizes: () => Object.keys(PULL), defaults: { std: 'Typical', size: '128', material: 'a2', grade: '' }, materials: ['a2', 'aluminium', 'zamak'],
  parse(t) { const s = handleSize(t, Object.keys(PULL)); return s && /handle/.test(t) && !/\bd\b|d-handle/.test(t) ? { spec: { size: s }, score: 20, text: s } : null; },
  build(o, G) {
    const p = PULL[o.size], zb = p.h - p.db / 2, d = T('M4').tapDrill;
    G.extrude([SH.circle(p.dp / 2, -p.c / 2, 0), SH.circle(p.dp / 2, p.c / 2, 0)], 0, zb);
    G.extrude(SH.circle(p.db / 2, 0, zb), -p.Lb / 2, p.Lb / 2, { plane: 'YZ' });
    G.cut([SH.circle(d / 2, -p.c / 2, 0), SH.circle(d / 2, p.c / 2, 0)], -0.1, 10);
    G.note('fixed with M4 screws from behind');
    return { mount: plane([0, 0, 0], [0, 0, -1]), hole1: axis([-p.c / 2, 0, 0], [0, 0, 1], d / 2), hole2: axis([p.c / 2, 0, 0], [0, 0, 1], d / 2) };
  },
  name: o => `Bar pull handle ${o.size} mm centres`, designation: o => `Bar handle c/c ${o.size}, Ø${PULL[o.size].db}×${PULL[o.size].Lb}`,
});
// D-handles (typical, flat bar bow): c hole centres, w bar width (in the bow's plane), th bar thickness, H height,
// R outer corner radius, tapped M5 in the feet
const DHANDLE = table(['c', 'w', 'th', 'H', 'R'], { 96: [96, 10, 8, 32, 14], 128: [128, 10, 8, 34, 15], 160: [160, 12, 10, 38, 17], 192: [192, 12, 10, 40, 18] });
add({
  id: 'd-handle', label: 'D-handle', category: 'Product hardware', standards: ['Typical'], aliases: ['d handle', 'd-handle', 'bow handle', 'u handle', 'grab handle'],
  sizes: () => Object.keys(DHANDLE), defaults: { std: 'Typical', size: '128', material: 'a2', grade: '' }, materials: ['a2', 'aluminium', 'steel'],
  parse(t) { const s = handleSize(t, Object.keys(DHANDLE)); return s && /\bd\b|d-handle|bow|\bu\b/.test(t) && /handle/.test(t) ? { spec: { size: s }, score: 22, text: s } : null; },
  build(o, G) {
    const k = DHANDLE[o.size], a = k.c / 2, w2 = k.w / 2, Ro = k.R, Ri = Ro - k.w, H = k.H, d = T('M5').tapDrill;
    G.extrude({ path: [[-a - w2, 0], [-a + w2, 0], [-a + w2, H - k.w - Ri], { c: [-a + w2 + Ri, H - k.w - Ri], cw: true }, [-a + w2 + Ri, H - k.w], [a - w2 - Ri, H - k.w],
      { c: [a - w2 - Ri, H - k.w - Ri], cw: true }, [a - w2, H - k.w - Ri], [a - w2, 0], [a + w2, 0], [a + w2, H - Ro], { c: [a + w2 - Ro, H - Ro] }, [a + w2 - Ro, H],
      [-a - w2 + Ro, H], { c: [-a - w2 + Ro, H - Ro] }, [-a - w2, H - Ro]] }, -k.th / 2, k.th / 2, { plane: 'XZ' });
    G.cut([SH.circle(d / 2, -a, 0), SH.circle(d / 2, a, 0)], -0.1, 12);
    G.note('fixed with M5 screws from behind');
    return { mount: plane([0, 0, 0], [0, 0, -1]), hole1: axis([-a, 0, 0], [0, 0, 1], d / 2), hole2: axis([a, 0, 0], [0, 0, 1], d / 2) };
  },
  name: o => `D-handle ${o.size} mm centres`, designation: o => `D-handle c/c ${o.size}, ${DHANDLE[o.size].w}×${DHANDLE[o.size].th}`,
});

// knobs with a brass thread insert: DIN 6336 star knob (5 lobes) and DIN 6335 clamping knob (4 lobes). d1 grip Ø, h
// overall height, d3 hub Ø, the hub below the grip; the insert is drawn as its tapped bore (nominal Ø) ▽ 0.8 h
const KNOB = table(['d1', 'h', 'd3'], { M5: [25, 17, 13], M6: [32, 21, 16], M8: [40, 26, 20], M10: [50, 34, 25], M12: [63, 42, 32] });
const knobFamily = (id, label, std, lobes, aliases) => add({
  id, label, category: 'Product hardware', standards: [std], aliases, thread: 'metric',
  sizes: () => Object.keys(KNOB), defaults: { std, size: 'M8', material: 'plastic', grade: '' }, materials: ['plastic', 'nylon'],
  build(o, G) {
    const k = KNOB[o.size], d = T(o.size).d, hg = 0.6 * k.h, r1 = k.d1 / 2, rs = (lobes === 5 ? 0.22 : 0.25) * k.d1, rc = (lobes === 5 ? 0.55 : 0.6) * k.d1;
    G.revolve([[0, 0], [k.d3 / 2, 0], [k.d3 / 2, k.h - hg + 0.1], [0, k.h - hg + 0.1]]);
    G.extrude(SH.circle(r1), k.h - hg, k.h);
    G.cut(Array.from({ length: lobes }, (_, i) => { const a = (i + 0.5) * 2 * Math.PI / lobes; return SH.circle(rs, rc * Math.cos(a), rc * Math.sin(a)); }), k.h - hg - 0.1, k.h + 0.1);
    G.cut(SH.circle(d / 2), -0.1, 0.8 * k.h);
    G.note(`brass insert ${o.size} ▽${rnd(0.8 * k.h, 1)}`);
    return { axis: axis([0, 0, 0], [0, 0, 1], d / 2), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, k.h], [0, 0, 1]) };
  },
  name: o => `${label} ${std} Ø${KNOB[o.size].d1} ${o.size}`, designation: o => `${std} ${KNOB[o.size].d1}-${o.size}`,
});
knobFamily('star-knob', 'Star knob', 'DIN 6336', 5, ['star knob', 'star grip', 'star handle', 'knob', 'thumb knob']);
knobFamily('clamp-knob', 'Clamping knob', 'DIN 6335', 4, ['clamping knob', 'clamp knob', 'cross knob', 'four lobe knob', '4 lobe knob', 'lobe knob']);

// levelling feet (typical, swivel base with a rubber pad): D base Ø, hb base height, ball Ø = 2 d, lock nut across
// flats s × m; the stud length is the part's length
const FOOT = table(['D', 'hb', 's', 'm'], { M8: [40, 10, 13, 6.5], M10: [50, 12, 17, 8], M12: [60, 14, 19, 10], M16: [80, 16, 24, 13] });
add({
  id: 'levelling-foot', label: 'Levelling foot', category: 'Product hardware', standards: ['Typical'], thread: 'metric',
  aliases: ['levelling foot', 'leveling foot', 'level foot', 'adjustable foot', 'machine foot', 'swivel foot', 'leveller', 'leveler', 'foot'],
  sizes: () => Object.keys(FOOT), lengths: () => [30, 40, 50, 60, 80, 100, 125, 150],
  defaults: { std: 'Typical', size: 'M10', length: 60, material: 'zinc', grade: '' }, materials: ['zinc', 'a2'],
  build(o, G) {
    const f = FOOT[o.size], d = T(o.size).d, r = d / 2, L = o.length, z0 = f.hb + d, c = Math.min(1, r * 0.3);
    const rev = G.revolve([[0, 0], [f.D / 2, 0], [f.D / 2, 0.4 * f.hb], [0.32 * f.D, f.hb], [d, f.hb], [d, z0], [r, z0], [r, z0 + L - c], [r - c, z0 + L], [0, z0 + L]]);
    G.thread(rev.face(6), o.size);
    G.extrude(P.shapes.hex(f.s), z0 + 2, z0 + 2 + f.m);
    return { bottom: plane([0, 0, 0], [0, 0, -1]), axis: axis([0, 0, z0 + L / 2], [0, 0, 1], r), stud: plane([0, 0, z0], [0, 0, 1]) };
  },
  name: o => `Levelling foot ${o.size}×${o.length}, Ø${FOOT[o.size].D}`, designation: o => `Levelling foot Ø${FOOT[o.size].D} ${o.size}×${o.length}`,
});

// castors (typical light duty, EN 12532 class): wheel D × w, overall height H, top plate a × b × tp with holes c × e Ø dh,
// swivel lead (offset of the axle behind the swivel) off. The plate's top is z = H, the floor z = 0.
const CASTOR = table(['D', 'w', 'H', 'a', 'b', 'tp', 'c', 'e', 'dh', 'off'], {
  50: [50, 18, 70, 60, 45, 2.5, 45, 30, 6.5, 20], 75: [75, 25, 100, 70, 55, 3, 54, 38, 8.5, 30], 100: [100, 30, 128, 92, 70, 3.5, 75, 45, 9, 38],
});
const castorFamily = (id, label, swivel) => add({
  id, label, category: 'Product hardware', standards: ['Typical (EN 12532)'],
  aliases: swivel ? ['castor', 'caster', 'swivel castor', 'swivel caster', 'wheel castor'] : ['fixed castor', 'fixed caster', 'rigid castor', 'rigid caster'],
  sizes: () => Object.keys(CASTOR), defaults: { std: 'Typical (EN 12532)', size: '75', material: 'zinc', grade: '' }, materials: ['zinc', 'a2'],
  parse(t) {
    const m = /(?:^|\s)(50|75|100)\s*(?:mm)?(?:\s|$)/.exec(t); if (!m || !/cast[oe]r|wheel/.test(t)) return null;
    if (swivel === /fixed|rigid/.test(t)) return null;
    return { spec: { size: m[1] }, score: 22, text: m[0].trim() };
  },
  build(o, G) {
    const k = CASTOR[o.size], off = swivel ? k.off : 0, zc = k.D / 2, ztop = k.H - k.tp, tf = Math.max(2, k.tp), gap = 1.5, yl = k.w / 2 + gap + tf / 2;
    G.extrude([SH.rect(k.a, k.b), ...[[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => SH.circle(k.dh / 2, sx * k.c / 2, sy * k.e / 2))], ztop, k.H);
    const zs = swivel ? ztop - 8 : ztop;
    if (swivel) G.extrude(SH.circle(0.36 * k.b), zs - 0.1, ztop + 0.1);
    G.extrude(SH.rect(2 * zc * 0.5 + Math.abs(off), 2 * yl + tf, off / 2, 0), zs - tf, zs + 0.1);
    const lw = 0.5 * k.D * 0.6, leg = { poly: [[off / 2 - lw / 2 - Math.abs(off) / 2, zs - tf / 2], [off / 2 + lw / 2 + Math.abs(off) / 2, zs - tf / 2], [off + lw / 2, zc], [off - lw / 2, zc]] };
    G.extrude(leg, -yl - tf / 2, -yl + tf / 2, { plane: 'XZ' }); G.extrude(leg, yl - tf / 2, yl + tf / 2, { plane: 'XZ' });
    G.extrude(SH.circle(lw / 2, off, zc), -yl - tf / 2, -yl + tf / 2, { plane: 'XZ' }); G.extrude(SH.circle(lw / 2, off, zc), yl - tf / 2, yl + tf / 2, { plane: 'XZ' });
    G.extrude(SH.circle(k.D / 2, off, zc), -k.w / 2, k.w / 2, { plane: 'XZ' });
    G.extrude(SH.circle(0.2 * k.D, off, zc), -yl, yl, { plane: 'XZ' });
    G.extrude(SH.circle(Math.max(4, 0.08 * k.D), off, zc), -yl - tf / 2 - 1, yl + tf / 2 + 1, { plane: 'XZ' });
    return { mount: plane([0, 0, k.H], [0, 0, 1]), floor: plane([off, 0, 0], [0, 0, -1]), axle: axis([off, 0, zc], [0, 1, 0], k.D / 2), swivel: axis([0, 0, k.H], [0, 0, 1], 0) };
  },
  name: o => `${swivel ? 'Swivel' : 'Fixed'} castor Ø${o.size}`, designation: o => `${swivel ? 'Swivel' : 'Fixed'} castor Ø${o.size}×${CASTOR[o.size].w}, plate ${CASTOR[o.size].a}×${CASTOR[o.size].b}, H ${CASTOR[o.size].H}`,
});
castorFamily('castor-swivel', 'Swivel castor', true);
castorFamily('castor-fixed', 'Fixed castor', false);

/* =================== pipe fittings =================== */
// malleable iron fittings. EN 10242 (BS 143, ISO 49) for Rp/R and G ends: a centre to end of the elbow A1 and tee B1,
// L of the socket M2, Ln and s of the hex nipple N8. ASME B16.3 class 150 for NPT: A centre to end, W coupling length
// (inch → mm); the NPT hex nipple is typical. D body Ø and Db the bead at each end are approximate. Female ends are
// drawn as their tap-drill bore, male ends at the thread's major diameter; the thread itself is named in a note.
const PIPE_SIZES = ['1/8', '1/4', '3/8', '1/2', '3/4', '1', '1-1/4', '1-1/2', '2'];
const EN10242 = table(['a', 'L', 'Ln', 's'], {
  '1/8': [19, 25, 29, 14], '1/4': [21, 27, 36, 17], '3/8': [25, 30, 38, 21], '1/2': [28, 36, 44, 26], '3/4': [33, 39, 47, 32],
  '1': [38, 45, 53, 39], '1-1/4': [45, 50, 57, 49], '1-1/2': [50, 55, 59, 55], '2': [58, 65, 68, 70],
});
const B163 = table(['A', 'W', 'Ln', 's'], {
  '1/8': [0.69, 0.96, 1.06, 0.56], '1/4': [0.81, 1.06, 1.38, 0.69], '3/8': [0.95, 1.16, 1.5, 0.88], '1/2': [1.12, 1.34, 1.75, 1.06], '3/4': [1.31, 1.52, 1.88, 1.31],
  '1': [1.5, 1.67, 2.12, 1.62], '1-1/4': [1.75, 1.93, 2.25, 2], '1-1/2': [1.94, 2.15, 2.38, 2.25], '2': [2.25, 2.53, 2.62, 2.75],
});
const PIPE_D = { '1/8': 15, '1/4': 19, '3/8': 23, '1/2': 27.5, '3/4': 33.5, '1': 41, '1-1/4': 50.5, '1-1/2': 57, '2': 70 };
const PIPE_STDS = ['EN 10242 (Rp/R)', 'EN 10242 (G)', 'ASME B16.3 (NPT)'];
const isNPT = o => /NPT/.test(o.std);
// a fitting's dimensions at a size, in mm: a centre to end, L socket, Ln and s nipple; thread: the female and male ends
function fit(o, size = o.size) {
  if (isNPT(o)) { const b = B163[size], t = S.pipeThread(size, 'NPT'); return { a: rnd(b.A * IN), L: rnd(b.W * IN), Ln: rnd(b.Ln * IN), s: rnd(b.s * IN), D: PIPE_D[size], drill: t.drill, major: t.major, female: t.size, male: t.size }; }
  const e = EN10242[size], g = /\(G\)/.test(o.std), t = S.pipeThread(size, g ? 'G' : 'Rc');
  return { a: e.a, L: e.L, Ln: e.Ln, s: e.s, D: PIPE_D[size], drill: t.drill, major: t.major, female: g ? `G ${size}` : `Rp ${size}`, male: g ? `G ${size}` : `R ${size}` };
}
const pipeStd = sz => sz.system === 'NPT' ? 'ASME B16.3 (NPT)' : sz.system === 'G' && !/bsp\b|bspt|^r/.test(sz.text.trim()) ? 'EN 10242 (G)' : 'EN 10242 (Rp/R)';
const pipeLabel = o => isNPT(o) ? `${o.size} NPT` : /\(G\)/.test(o.std) ? `G${o.size}` : `Rp${o.size}`;
// the arm of a fitting along +X (dir 'x'), −X ('-x') or +Z ('z'), from its centre to the end at a, with a bead at the end
function arm(G, f, dir) {
  const rb = f.D / 2 + 1.25, bw = 0.18 * f.a;
  if (dir === 'z') { G.extrude(SH.circle(f.D / 2), 0, f.a); G.extrude(SH.circle(rb), f.a - bw, f.a); return; }
  const s = dir === 'x' ? 1 : -1, lo = (u, v) => [Math.min(s * u, s * v), Math.max(s * u, s * v)];
  G.extrude(SH.circle(f.D / 2), ...lo(0, f.a), { plane: 'YZ' }); G.extrude(SH.circle(rb), ...lo(f.a - bw, f.a), { plane: 'YZ' });
}
function bore(G, f, dir) {
  if (dir === 'z') return G.cut(SH.circle(f.drill / 2), 0, f.a + 0.1);
  const s = dir === 'x' ? 1 : -1; return G.cut(SH.circle(f.drill / 2), Math.min(0, s * (f.a + 0.1)), Math.max(0, s * (f.a + 0.1)), { plane: 'YZ' });
}
const pipeFamily = (id, label, aliases, extra) => add(Object.assign({
  id, label, category: 'Pipe fittings', standards: PIPE_STDS, aliases, thread: 'pipe', pipeStd,
  sizes: () => PIPE_SIZES, defaults: { std: 'EN 10242 (Rp/R)', size: '1/2', material: 'iron', grade: '' }, materials: ['iron', 'brass', 'a2'],
  name: o => `${label} ${pipeLabel(o)}`, designation: o => `${label} ${o.std.replace(/ \(.*\)/, '')} ${pipeLabel(o)}`,
}, extra));
pipeFamily('pipe-elbow', 'Elbow 90°', ['elbow', '90 elbow', 'elbow 90', 'pipe elbow', 'bend', '90 degree elbow', 'l fitting'], {
  build(o, G) {
    const f = fit(o); arm(G, f, 'x'); arm(G, f, 'z'); sphere(G, f.D / 2);
    bore(G, f, 'x'); bore(G, f, 'z');
    G.note(`ends ${f.female} (drawn as the Ø${f.drill} tap drill)`);
    return { port1: plane([f.a, 0, 0], [1, 0, 0]), port2: plane([0, 0, f.a], [0, 0, 1]), axis1: axis([f.a, 0, 0], [1, 0, 0], f.drill / 2), axis2: axis([0, 0, f.a], [0, 0, 1], f.drill / 2) };
  },
});
pipeFamily('pipe-tee', 'Tee', ['tee', 'pipe tee', 't fitting', 'equal tee', 'tee piece'], {
  build(o, G) {
    const f = fit(o), rb = f.D / 2 + 1.25, bw = 0.18 * f.a;
    G.extrude(SH.circle(f.D / 2), -f.a, f.a, { plane: 'YZ' });
    G.extrude([SH.circle(rb)], f.a - bw, f.a, { plane: 'YZ' }); G.extrude([SH.circle(rb)], -f.a, -f.a + bw, { plane: 'YZ' });
    arm(G, f, 'z');
    G.cut(SH.circle(f.drill / 2), -f.a - 0.1, f.a + 0.1, { plane: 'YZ' }); bore(G, f, 'z');
    G.note(`ends ${f.female} (drawn as the Ø${f.drill} tap drill)`);
    return { port1: plane([-f.a, 0, 0], [-1, 0, 0]), port2: plane([f.a, 0, 0], [1, 0, 0]), port3: plane([0, 0, f.a], [0, 0, 1]), run: axis([0, 0, 0], [1, 0, 0], f.drill / 2), branch: axis([0, 0, f.a], [0, 0, 1], f.drill / 2) };
  },
});
pipeFamily('pipe-socket', 'Socket', ['socket', 'coupling', 'pipe socket', 'pipe coupling', 'coupler', 'union socket'], {
  build(o, G) {
    const f = fit(o), r = f.D / 2, rb = r + 1.25, bw = 0.15 * f.L, rd = f.drill / 2;
    G.revolve([[rd, 0], [rb, 0], [rb, bw], [r, bw], [r, f.L - bw], [rb, f.L - bw], [rb, f.L], [rd, f.L]]);
    G.note(`ends ${f.female} (drawn as the Ø${f.drill} tap drill)`);
    return { axis: axis([0, 0, f.L / 2], [0, 0, 1], rd), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, f.L], [0, 0, 1]) };
  },
});
pipeFamily('pipe-nipple', 'Hex nipple', ['nipple', 'hex nipple', 'pipe nipple', 'barrel nipple', 'male nipple'], {
  build(o, G) {
    const f = fit(o), r = f.major / 2, ri = Math.max(f.drill / 2 - 2.5, r * 0.55), hh = Math.max(6, 0.2 * f.Ln), z1 = (f.Ln - hh) / 2, c = 0.8;
    G.revolve([[ri, 0], [r - c, 0], [r, c], [r, f.Ln - c], [r - c, f.Ln], [ri, f.Ln]]);
    G.extrude([SH.hex(f.s), SH.circle(ri)], z1, z1 + hh);
    G.note(`ends ${f.male}, hex ${rnd(f.s, 2)} across flats`);
    return { axis: axis([0, 0, f.Ln / 2], [0, 0, 1], r), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, f.Ln], [0, 0, 1]) };
  },
});
// reducing sockets (EN 10242 M2 reducing / ASME B16.3 reducing coupling): sizes "large×small", one step or two down
const REDUCERS = PIPE_SIZES.flatMap((big, i) => PIPE_SIZES.slice(Math.max(0, i - 2), i).reverse().map(small => `${big}×${small}`));
const FR = '(\\d+-\\d+\\/\\d+|\\d+\\/\\d+|\\d+)';
pipeFamily('pipe-reducer', 'Reducing socket', ['reducer', 'reducing socket', 'reducing coupling', 'reducing coupler', 'pipe reducer'], {
  sizes: () => REDUCERS, defaults: { std: 'EN 10242 (Rp/R)', size: '3/4×1/2', material: 'iron', grade: '' },
  parse(t) {
    const m = new RegExp(`(?:^|\\s|g|r)${FR}(?:"|\\s*(?:bsp|bspp|bspt|npt))?\\s*x\\s*(?:g|r)?${FR}`).exec(t);
    if (!m || !REDUCERS.includes(`${m[1]}×${m[2]}`)) return null;
    const std = /npt/.test(t) ? 'ASME B16.3 (NPT)' : /(?:^|\s)g\s*\d|bspp/.test(t) ? 'EN 10242 (G)' : 'EN 10242 (Rp/R)';
    return { spec: { size: `${m[1]}×${m[2]}`, std }, score: /reduc/.test(t) ? 24 : 12, text: m[0].trim() };
  },
  build(o, G) {
    const [big, small] = o.size.split('×'), f1 = fit(o, big), f2 = fit(o, small), L = f1.L, r1 = f1.D / 2, r2 = f2.D / 2, z = 0.5 * L;
    G.revolve([[f1.drill / 2, 0], [r1 + 1.25, 0], [r1 + 1.25, 0.15 * L], [r1, 0.15 * L], [r1, z], [r2, z + 0.12 * L], [r2, L], [f2.drill / 2, L], [f2.drill / 2, z], [f1.drill / 2, z]]);
    G.note(`ends ${f1.female} and ${f2.female} (drawn as their tap drills)`);
    return { axis: axis([0, 0, L / 2], [0, 0, 1], f2.drill / 2), big: plane([0, 0, 0], [0, 0, -1]), small: plane([0, 0, L], [0, 0, 1]) };
  },
  name: o => `Reducing socket ${isNPT(o) ? o.size.replace('×', ' × ') + ' NPT' : o.size.split('×').map(s => (/\(G\)/.test(o.std) ? 'G' : 'Rp') + s).join(' × ')}`,
  designation: o => `Reducing socket ${o.std.replace(/ \(.*\)/, '')} ${o.size.replace('×', ' × ')}${isNPT(o) ? ' NPT' : /\(G\)/.test(o.std) ? ' G' : ' Rp'}`,
});

/* =================== user table families =================== */
// A user family is JSON, so people add their own standard parts without code: a Part Design body (as Planform 3D saves
// it), a table whose columns are parameters and whose rows are sizes, and where each column goes in the body.
//   { id: 'my-spacer', label: 'Spacer', standard: 'Works standard WS-12', category: 'My families', aliases: ['spacer'],
//     material: 'aluminium', body: { features: [...] },
//     columns: ['size', 'd', 'h'], rows: [['S6', 6, 10], ['S8', 8, 12]],            // or rows as objects { size, d, h }
//     set: [{ path: 'f1.c2', value: 'd' }, { path: 'f2.length', value: '=h - 1' }],   // a column, a number or =formula
//     length: { path: 'f2.length', stock: [10, 20, 30] },                             // optional: a part with a length
//     name: '{label} {size}', designation: '{standard} {size}' }                        // optional templates
// Paths: 'f2.length' a feature's field; 'f1.c3' the value of constraint 3 of sketch f1 (a dimension); 'f1.e4.r' a
// field of entity 4 of sketch f1 (r, c.x, a.y...). Formulas may use the columns, numbers, + − × ÷ and brackets.
const TABLE_KEY = 'planform-part-families';
const clone = o => JSON.parse(JSON.stringify(o));
// a formula of columns, numbers, + - * / and brackets, read by a small parser (no eval, so it runs under any CSP)
function formula(expr, row) {
  const toks = String(expr).replace(/^=/, '').match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|[A-Za-z_]\w*|[-+*/()]|\S/g) || [];
  let i = 0;
  const bad = why => { throw new Error(`formula ${expr}: ${why}`); };
  const atom = () => {
    const t = toks[i++];
    if (t === undefined) bad('it ends too soon');
    if (t === '-') return -atom();
    if (t === '+') return atom();
    if (t === '(') { const v = sum(); if (toks[i++] !== ')') bad('a bracket is not closed'); return v; }
    if (/^\d/.test(t)) return +t;
    if (/^[A-Za-z_]/.test(t)) { if (!Object.prototype.hasOwnProperty.call(row, t)) bad(`there is no column ${t}`); const v = +row[t]; if (!isFinite(v)) bad(`column ${t} is not a number`); return v; }
    return bad(`use column names, numbers, + - * / and brackets, not ${t}`);
  };
  const product = () => { let v = atom(); while (toks[i] === '*' || toks[i] === '/') { const op = toks[i++], w = atom(); v = op === '*' ? v * w : v / w; } return v; };
  const sum = () => { let v = product(); while (toks[i] === '+' || toks[i] === '-') { const op = toks[i++], w = product(); v = op === '+' ? v + w : v - w; } return v; };
  const v = sum(); if (i < toks.length) bad(`${toks[i]} is not expected there`);
  if (!isFinite(v)) bad('it does not give a number');
  return v;
}
function valueOf(v, row) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.startsWith('=')) return formula(v, row);
  if (typeof v === 'string' && Object.prototype.hasOwnProperty.call(row, v)) { const x = +row[v]; if (!isFinite(x)) throw new Error(`column ${v} is not a number in row ${row.size}`); return x; }
  throw new Error(`value ${v}: give a column name, a number or a =formula`);
}
function setPath(features, path, v) {
  const parts = String(path).split('.'), f = features.find(x => x.id === parts[0]);
  if (!f) throw new Error(`path ${path}: there is no feature ${parts[0]}`);
  let target = f, k = parts.slice(1);
  if (/^c\d+$/.test(k[0] || '') && f.sk) { const c = (f.sk.cons || []).find(x => x.cid === +k[0].slice(1)); if (!c) throw new Error(`path ${path}: sketch ${f.id} has no constraint ${k[0].slice(1)}`); target = c; k = k.slice(1).length ? k.slice(1) : ['v']; }
  else if (/^e\d+$/.test(k[0] || '') && f.sk) { const e = (f.sk.ents || []).find(x => x.id === +k[0].slice(1)); if (!e) throw new Error(`path ${path}: sketch ${f.id} has no entity ${k[0].slice(1)}`); target = e; k = k.slice(1); }
  if (!k.length) throw new Error(`path ${path}: name the field to set`);
  for (let i = 0; i < k.length - 1; i++) { if (target[k[i]] == null || typeof target[k[i]] !== 'object') throw new Error(`path ${path}: no ${k[i]}`); target = target[k[i]]; }
  const last = k[k.length - 1];
  if (/^(__proto__|constructor|prototype)$/.test(last) || k.some(x => /^(__proto__|constructor|prototype)$/.test(x))) throw new Error(`path ${path} is not allowed`);
  target[last] = v;
}
const fill = (tpl, o, def, row) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => k === 'size' ? o.size : k === 'label' ? def.label : k === 'standard' ? def.standard : k === 'length' ? rnd(o.length, 2) : row && row[k] != null ? row[k] : '');
// check a user family and turn its rows into objects; throws an Error with a readable message
function normalTable(def) {
  if (!def || typeof def !== 'object') throw new Error('a user family is an object');
  const d = Object.assign({ category: 'My families', standard: 'Own table', aliases: [], set: [] }, clone(def));
  d.id = String(d.id || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!d.id) throw new Error('give the family an id');
  if (!d.id.startsWith('my-')) d.id = 'my-' + d.id;
  if (!d.label) throw new Error(`${d.id}: give it a label`);
  if (!d.body || !Array.isArray(d.body.features) || !d.body.features.length) throw new Error(`${d.id}: body.features must list the Part Design features`);
  if (!Array.isArray(d.columns) || !d.columns.includes('size')) throw new Error(`${d.id}: columns must include size`);
  if (!Array.isArray(d.rows) || !d.rows.length) throw new Error(`${d.id}: give it at least one row`);
  d.rows = d.rows.map((r, i) => { const o = Array.isArray(r) ? Object.fromEntries(d.columns.map((c, j) => [c, r[j]])) : Object.assign({}, r); if (o.size == null || o.size === '') throw new Error(`${d.id}: row ${i + 1} has no size`); o.size = String(o.size); return o; });
  const seen = new Set(); for (const r of d.rows) { if (seen.has(r.size)) throw new Error(`${d.id}: size ${r.size} is in two rows`); seen.add(r.size); }
  if (!Array.isArray(d.set)) d.set = Object.entries(d.set).map(([value, path]) => ({ path, value }));
  for (const s of d.set) if (!s || !s.path || s.value == null) throw new Error(`${d.id}: every set entry needs a path and a value`);
  if (d.material && !P.MATERIALS[d.material]) throw new Error(`${d.id}: material ${d.material} is not one of ${Object.keys(P.MATERIALS).join(', ')}`);
  return d;
}
function registerTable(def) {
  const d = normalTable(def), byName = new Map(d.rows.map(r => [r.size, r])), material = d.material || 'steel';
  const fam = {
    id: d.id, label: d.label, category: d.category, standards: [d.standard], aliases: d.aliases.map(a => String(a).toLowerCase()), thread: d.thread || null, user: true,
    sizes: () => d.rows.map(r => r.size), defaults: { std: d.standard, size: d.rows[0].size, material, grade: d.grade || '' }, materials: d.materials || [material],
    parse(t) { const r = d.rows.find(x => new RegExp(`(?:^|\\s)${x.size.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`).test(t)); return r && fam.aliases.concat(d.label.toLowerCase()).some(a => t.includes(a)) ? { spec: { size: r.size }, score: 18, text: r.size.toLowerCase() } : null; },
    build(o, G) {
      const row = Object.assign({}, byName.get(o.size)), feats = clone(d.body.features);
      if (d.length) { row.length = o.length; setPath(feats, d.length.path, o.length); }
      for (const s of d.set) setPath(feats, s.path, valueOf(s.value, row));
      G.body.features.push(...feats);
      return d.refs ? clone(d.refs) : null;
    },
    name: o => fill(d.name || '{label} {size}' + (d.length ? ' × {length}' : ''), o, d, byName.get(o.size)),
    designation: o => fill(d.designation || '{standard} {size}' + (d.length ? ' × {length}' : ''), o, d, byName.get(o.size)),
  };
  if (d.length) { fam.lengths = () => (d.length.stock || []).slice(); fam.cutToLength = !(d.length.stock && d.length.stock.length); fam.defaults.length = d.length.default || (d.length.stock && d.length.stock[0]) || 100; }
  P.unregister(d.id); P.register(fam);
  // try every size now, so a bad table is refused before it reaches the dialog
  try { for (const r of d.rows) P.make(Object.assign({ family: d.id, size: r.size }, d.length ? { length: fam.defaults.length } : {}), { fresh: true, seg: 16 }); }
  catch (err) { P.unregister(d.id); throw new Error(`${d.label}: ${err.message}`); }
  return P.family(d.id);
}
const storeOf = store => store || (typeof localStorage !== 'undefined' ? localStorage : null);
function savedTables(store) { try { const s = storeOf(store), v = s && JSON.parse(s.getItem(TABLE_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } }
// register a user family and keep it (in localStorage, or the store given) so every page loads it
function saveTable(def, store) {
  const fam = registerTable(def), s = storeOf(store), list = savedTables(s).filter(x => normalTable(x).id !== fam.id);
  list.push(def); if (s) s.setItem(TABLE_KEY, JSON.stringify(list));
  return fam;
}
function removeTable(id, store) {
  const s = storeOf(store), key = id.startsWith('my-') ? id : 'my-' + id, list = savedTables(s).filter(x => { try { return normalTable(x).id !== key; } catch (_) { return false; } });
  if (s) s.setItem(TABLE_KEY, JSON.stringify(list));
  return P.unregister(key);
}
// register every saved user family; the ones that no longer build are reported, not thrown
function loadTables(store) {
  const out = { loaded: [], errors: [] };
  for (const def of savedTables(store)) { try { out.loaded.push(registerTable(def).id); } catch (err) { out.errors.push(err.message); } }
  return out;
}
// rows from CSV text (the first line names the columns): { columns, rows }
function tableFromCSV(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean), cells = l => l.split(/[,;\t]/).map(c => c.trim().replace(/^"|"$/g, ''));
  if (lines.length < 2) throw new Error('the table needs a header line and at least one row');
  const columns = cells(lines[0]);
  return { columns, rows: lines.slice(1).map(l => cells(l).map((c, i) => columns[i] === 'size' || c === '' || isNaN(+c) ? c : +c)) };
}
const loaded = typeof localStorage !== 'undefined' ? loadTables() : { loaded: [], errors: [] };

return { families, TSLOT, VSLOT, SECTIONS, BRACKET, TNUT, NEMA, STEP_BRACKET, SERVO, DCM, BOARDS, BUTT, PIANO, PULL, DHANDLE, KNOB, FOOT, CASTOR, EN10242, B163, PIPE_D, REDUCERS,
  profileSection, fit, registerTable, saveTable, removeTable, loadTables, savedTables, tableFromCSV, TABLE_KEY, loaded };
});
