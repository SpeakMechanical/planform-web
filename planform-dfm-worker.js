// Planform DFM in the background, so modelling never waits for a check or a price (planform-dfm.js does the work).
// { id, sig, part?, opts } → { id, result } | { id, error } | { id, need: true } when the shape `sig` has to be sent again.
'use strict';
importScripts('planform-cam.js', 'planform-pack.js', 'planform-make.js', 'planform-cost.js', 'planform-check.js', 'planform-materials.js', 'planform-fits.js', 'planform-dfm.js');
const kept = new Map(); // the last shapes, with everything already worked out about them
self.onmessage = e => {
  const { id, sig, part, opts } = e.data;
  try {
    let F = kept.get(sig); if (!F) { if (!part) return self.postMessage({ id, need: true }); F = self.PlanformDFM.analyse(part); kept.set(sig, F); if (kept.size > 3) kept.delete(kept.keys().next().value); }
    self.postMessage({ id, result: self.PlanformDFM.run(null, opts, F) });
  } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
