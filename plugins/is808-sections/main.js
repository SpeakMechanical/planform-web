// IS 808 steel sections: an example Planform plugin.
// Adds the ISLB (light beam) and ISHB (H column) series as standards tables, and a command that draws the
// cross-section of any of them in the active drawing (or a new one).
// h depth, b flange width, tw web thickness, tf flange thickness (mm), m mass (kg/m): nominal values after
// IS 808:1989; check them against the edition you design to.
const ISLB = [[100, 50, 4.0, 6.4, 8.0], [125, 75, 4.4, 6.5, 11.9], [150, 80, 4.8, 6.8, 14.2], [175, 90, 5.1, 6.9, 16.7], [200, 100, 5.4, 7.3, 19.8],
  [225, 100, 5.8, 8.6, 23.5], [250, 125, 6.1, 8.2, 27.9], [300, 150, 6.7, 9.4, 37.7], [350, 165, 7.4, 11.4, 49.5], [400, 165, 8.0, 12.5, 56.9]];
const ISHB = [[150, 150, 5.4, 9.0, 27.1], [200, 200, 6.1, 9.0, 37.3], [225, 225, 6.5, 9.1, 43.1], [250, 250, 6.9, 9.7, 51.0],
  [300, 250, 7.6, 10.6, 58.8], [350, 250, 8.3, 11.6, 67.4], [400, 250, 9.1, 12.7, 77.4], [450, 250, 9.8, 13.7, 87.2]];
const rows = (series, list) => list.map(([h, b, tw, tf, m]) => ({ designation: `${series} ${h}`, h, b, tw, tf, m }));
const columns = [{ key: 'designation', label: 'Designation' }, { key: 'h', label: 'Depth h', unit: 'mm' }, { key: 'b', label: 'Flange b', unit: 'mm' },
  { key: 'tw', label: 'Web tw', unit: 'mm' }, { key: 'tf', label: 'Flange tf', unit: 'mm' }, { key: 'm', label: 'Mass', unit: 'kg/m' }];
const all = [...rows('ISLB', ISLB), ...rows('ISHB', ISHB)];
const note = 'Nominal values after IS 808:1989, without root radii; check them against the edition you design to.';

await planform.standards.add({ id: 'islb', label: 'ISLB light beams', standard: 'IS 808', columns, rows: rows('ISLB', ISLB), note });
await planform.standards.add({ id: 'ishb', label: 'ISHB columns', standard: 'IS 808', columns, rows: rows('ISHB', ISHB), note });

// the outline of an I-section centred on (x, y), as a closed polyline (no root radii)
function iSection(s, x, y) {
  const H = s.h / 2, B = s.b / 2, W = s.tw / 2, F = s.tf;
  return [[-B, -H], [B, -H], [B, -H + F], [W, -H + F], [W, H - F], [B, H - F], [B, H], [-B, H], [-B, H - F], [-W, H - F], [-W, -H + F], [-B, -H + F]]
    .map(([u, v]) => [x + u, y + v]);
}
await planform.commands.add({ id: 'draw-section', label: 'IS 808 section', title: 'Draw an ISLB or ISHB cross-section in the active drawing',
  params: { section: all.map(r => r.designation), x: 0, y: 0 } }, async ({ section, x, y }) => {
  const s = all.find(r => r.designation === section);
  if (!s) throw new Error(`No section ${section}.`);
  const active = await planform.active();
  const target = active && active.kind === 'drawing' ? active : await planform.newDoc('drawing', `${section} section`);
  const d = planform.doc(target.id);
  await d.addPolyline(iSection(s, x, y), true);
  await d.addText([x - s.b / 2, y - s.h / 2 - 8], `${section}  ${s.m} kg/m`, 3.5);
  await planform.toast(`Drew ${section} (${s.h} × ${s.b} mm) in ${target.name}.`);
  return { doc: target.id, section };
});
