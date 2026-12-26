// Planform Picture: sketch pictures, a PNG or JPG traced over in a sketch (SolidWorks' Sketch Picture).
// A picture lies on the sketch plane (Planform 3D) or the sheet (Planform 2D):
//   { id, name, src (data URL), x, y (its lower-left corner, mm), w, h (mm), rot (degrees about the corner),
//     opacity (0 to 1), lock (true: it can't be moved, turned or scaled) }
// Calibrate scales it so two points picked on it are a known distance apart. Pictures are saved with the document
// but are never geometry: exports, drawings and PDFs leave them out. Pure maths, no DOM: window.PlanformPicture.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformPicture = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const D2R = Math.PI / 180;
const MAX_PX = 1600; // longer side of the stored image, so documents stay small

// a new picture of an image imgW x imgH pixels, centred on `at`, `width` mm wide (the height keeps its aspect)
function place(imgW, imgH, at = { x: 0, y: 0 }, width = 100, extra = {}) {
  if (!(imgW > 0 && imgH > 0)) throw new Error('The image has no size');
  const w = +width > 0 ? +width : 100, h = w * imgH / imgW;
  return Object.assign({ x: at.x - w / 2, y: at.y - h / 2, w, h, rot: 0, opacity: 0.5, lock: false }, extra);
}
// the frame of the picture: origin (its lower-left corner), unit axes along its width and height
function axes(pic) { const a = (+pic.rot || 0) * D2R; return { o: { x: pic.x, y: pic.y }, u: { x: Math.cos(a), y: Math.sin(a) }, v: { x: -Math.sin(a), y: Math.cos(a) } }; }
// its four corners, counter-clockwise from the lower left
function corners(pic) {
  const { o, u, v } = axes(pic), at = (s, t) => ({ x: o.x + u.x * s + v.x * t, y: o.y + u.y * s + v.y * t });
  return [at(0, 0), at(pic.w, 0), at(pic.w, pic.h), at(0, pic.h)];
}
// a sheet point as a fraction across and up the picture (0..1 inside it), and back
function toLocal(pic, p) { const { o, u, v } = axes(pic), dx = p.x - o.x, dy = p.y - o.y; return { s: (dx * u.x + dy * u.y) / pic.w, t: (dx * v.x + dy * v.y) / pic.h }; }
function fromLocal(pic, q) { const { o, u, v } = axes(pic); return { x: o.x + (u.x * q.s * pic.w) + (v.x * q.t * pic.h), y: o.y + (u.y * q.s * pic.w) + (v.y * q.t * pic.h) }; }
function contains(pic, p) { const q = toLocal(pic, p); return q.s >= 0 && q.s <= 1 && q.t >= 0 && q.t <= 1; }
// calibrate: p1 and p2 are two points picked on the picture, `dist` the distance they really are apart (mm).
// The picture is scaled about p1, so the feature under p1 stays where it is. Returns the new picture and the scale.
function calibrate(pic, p1, p2, dist) {
  const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (!(d > 1e-9)) throw new Error('Pick two different points');
  if (!(+dist > 0)) throw new Error('The distance must be more than 0');
  if (pic.lock) throw new Error('The picture is locked: unlock it first');
  const k = +dist / d;
  return { pic: Object.assign({}, pic, { x: p1.x + (pic.x - p1.x) * k, y: p1.y + (pic.y - p1.y) * k, w: pic.w * k, h: pic.h * k }), scale: k };
}
// turn it by `deg` about a point (default its centre)
function rotate(pic, deg, about) {
  if (pic.lock) throw new Error('The picture is locked: unlock it first');
  const c = about || fromLocal(pic, { s: 0.5, t: 0.5 }), a = deg * D2R, cs = Math.cos(a), sn = Math.sin(a), dx = pic.x - c.x, dy = pic.y - c.y;
  return Object.assign({}, pic, { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs, rot: (+pic.rot || 0) + deg });
}
// the pixel size to store an image at: its longer side at most maxPx
function fitPixels(w, h, maxPx = MAX_PX) { const k = Math.min(1, maxPx / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), k }; }
// pictures as read from a file: anything malformed is dropped, numbers are clamped
function clean(list) {
  return (Array.isArray(list) ? list : []).filter(p => p && typeof p === 'object' && [p.x, p.y, p.w, p.h].every(Number.isFinite) && p.w > 0 && p.h > 0)
    .map(p => Object.assign({}, p, { rot: +p.rot || 0, opacity: Math.max(0.05, Math.min(1, p.opacity == null ? 0.5 : +p.opacity)), lock: !!p.lock }));
}
// the picture's corners in 3D on a sketch frame { o, u, v } (Planform 3D draws it there)
function corners3(pic, F) { return corners(pic).map(c => [0, 1, 2].map(k => F.o[k] + c.x * F.u[k] + c.y * F.v[k])); }
return { place, axes, corners, toLocal, fromLocal, contains, calibrate, rotate, fitPixels, clean, corners3, MAX_PX };
});
