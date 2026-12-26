// Zoom limits for the orbit camera, kept apart from BrainGraph.tsx so they can be tested without WebGL.
// Distances are measured from the orbit target (the brain's centre).

type Vec = { x: number; y: number; z: number };
export type Bounds = { min: Vec; max: Vec };

export const ZOOM_CONFIG = {
  // Share of the framing distance. 0.26 is about 2.5 times closer than the earlier 0.65.
  minDistanceRatio: 0.26,
  // Unchanged from before: above this the brain shrinks to a dot.
  maxDistanceRatio: 1.6,
  // The camera never gets closer to the centre than this many times the brain's longest half-extent, so it stays
  // outside the surface in every direction (the brain is roughly ellipsoidal, so no point is farther than that).
  surfaceClearance: 1.1,
};

export const longestHalfExtent = (bounds: Bounds) =>
  Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z) / 2;

// fitDistance depends on the canvas aspect only in portrait; the surface floor never depends on the canvas.
export function zoomLimits(fitDistance: number, bounds: Bounds) {
  const floor = longestHalfExtent(bounds) * ZOOM_CONFIG.surfaceClearance;
  const minDistance = Math.max(fitDistance * ZOOM_CONFIG.minDistanceRatio, floor);
  // Only in a degenerate case (a framing distance smaller than the brain) does the floor lift the maximum, so that
  // the safety floor always wins over the ratio and the camera never ends up inside the brain.
  const maxDistance = Math.max(fitDistance * ZOOM_CONFIG.maxDistanceRatio, minDistance);
  return { minDistance, maxDistance };
}
