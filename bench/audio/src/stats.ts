// Percentiles and bootstrap intervals. Resampling is by recording, not by switch point: words of
// one recording share a voice, a room and a microphone, and treating them as independent would
// make the intervals far too narrow.
import type { Count } from "./metrics.ts";

export interface Interval {
  value: number;
  low: number;
  high: number;
}

/** Seeded (mulberry32), so a report can be reproduced. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nearest rank. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] as number;
}

export function ratio(counts: Count[]): number | null {
  const total = counts.reduce((sum, c) => sum + c.total, 0);
  return total ? counts.reduce((sum, c) => sum + c.hit, 0) / total : null;
}

/** The 95 % interval of a percentile of pooled values; `clusters` holds the values per recording. */
export function bootstrapPercentile(
  clusters: number[][],
  p: number,
  resamples = 2000,
  seed = 1,
): Interval | null {
  const value = percentile(clusters.flat(), p);
  if (value === null) return null;
  const next = random(seed);
  const samples: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const picked = clusters.flatMap(
      () => clusters[Math.floor(next() * clusters.length)] as number[],
    );
    const sample = percentile(picked, p);
    if (sample !== null) samples.push(sample);
  }
  return {
    value,
    low: percentile(samples, 2.5) ?? value,
    high: percentile(samples, 97.5) ?? value,
  };
}

/** The 95 % percentile interval of a pooled ratio; `clusters` holds one count per recording. */
export function bootstrap(clusters: Count[], resamples = 2000, seed = 1): Interval | null {
  const value = ratio(clusters);
  if (value === null) return null;
  const next = random(seed);
  const samples: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const picked = clusters.map(() => clusters[Math.floor(next() * clusters.length)] as Count);
    const sample = ratio(picked);
    if (sample !== null) samples.push(sample);
  }
  return {
    value,
    low: percentile(samples, 2.5) ?? value,
    high: percentile(samples, 97.5) ?? value,
  };
}
