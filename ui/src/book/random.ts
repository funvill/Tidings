// A small seeded random number generator, so a draft made with the same seed
// is the same book. No React, DOM or Tauri in here.

/** Mulberry32: numbers in [0, 1) from a 32-bit seed, the same run for the same seed. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
