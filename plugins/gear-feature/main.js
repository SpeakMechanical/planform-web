// Spur gear: an example Planform plugin that adds a Part Design feature.
// The feature is a mesh builder: Planform hands it the parameters and it returns a closed triangle soup
// (positions, nine numbers a triangle), which becomes a part in the active Part document.
// Teeth are straight-sided and approximate the involute: tip diameter m(z+2), root diameter m(z-2.5).
function gear({ teeth, module: m, thickness, bore }) {
  const z = Math.round(teeth);
  if (!(z >= 6 && z <= 300)) throw new Error('Teeth must be 6 to 300.');
  if (!(m > 0 && thickness > 0)) throw new Error('Module and thickness must be more than 0.');
  const ra = m * (z / 2 + 1), rp = m * z / 2, rf = m * (z / 2 - 1.25), rb = bore > 0 ? bore / 2 : 0;
  if (rb && rb > rf - m) throw new Error(`The bore must be under Ø${Math.floor(2 * (rf - m) * 10) / 10} mm for this gear.`);
  const step = 2 * Math.PI / z, profile = [[-0.5, rf], [-0.35, rf], [-0.25, rp], [-0.12, ra], [0.12, ra], [0.25, rp], [0.35, rf]];
  const outer = [];
  for (let i = 0; i < z; i++) for (const [f, r] of profile) { const a = (i + f) * step; outer.push([r * Math.cos(a), r * Math.sin(a)]); }
  const n = outer.length, inner = outer.map(([x, y]) => { const a = Math.atan2(y, x); return [rb * Math.cos(a), rb * Math.sin(a)]; });
  const P = [], tri = (a, b, c) => P.push(...a, ...b, ...c), t = thickness;
  const up = ([x, y]) => [x, y, t], dn = ([x, y]) => [x, y, 0];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, o0 = outer[i], o1 = outer[j];
    if (rb) {
      const i0 = inner[i], i1 = inner[j];
      tri(up(i0), up(o0), up(o1)); tri(up(i0), up(o1), up(i1));          // top face
      tri(dn(i0), dn(o1), dn(o0)); tri(dn(i0), dn(i1), dn(o1));          // bottom face
      tri(dn(i1), dn(i0), up(i0)); tri(dn(i1), up(i0), up(i1));          // bore wall, facing the axis
    } else {
      tri([0, 0, t], up(o0), up(o1)); tri([0, 0, 0], dn(o1), dn(o0));
    }
    tri(dn(o0), dn(o1), up(o1)); tri(dn(o0), up(o1), up(o0));            // tooth flanks and tips
  }
  return { positions: P };
}
await planform.features.add({ id: 'spur-gear', label: 'Spur gear', title: 'A spur gear on the XY plane, extruded up by its thickness',
  params: { teeth: 20, module: 2, thickness: 8, bore: 8 } }, gear);
