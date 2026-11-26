// The input of Smart Turn v3: the log-mel features of Whisper's feature extractor over the last
// 8 s of 16 kHz audio, padded with zeros at the start and normalised (as in pipecat's
// smart-turn inference code). Pure. Not yet compared with the Python reference.
export const TURN_SAMPLES = 8 * 16_000;
export const MELS = 80;
export const MEL_FRAMES = 800;
const N_FFT = 400;
const HOP = 160;
const BINS = N_FFT / 2 + 1;

const COS = Float64Array.from({ length: N_FFT }, (_, i) => Math.cos((2 * Math.PI * i) / N_FFT));
const SIN = Float64Array.from({ length: N_FFT }, (_, i) => Math.sin((2 * Math.PI * i) / N_FFT));
const HANN = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * (COS[i] as number));

/** DFT of `x`, whose length divides 400: halved while even, then summed directly. */
function dft(x: Float64Array): [Float64Array, Float64Array] {
  const n = x.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const step = N_FFT / n;
  if (n % 2) {
    for (let k = 0; k < n; k++)
      for (let t = 0; t < n; t++) {
        const at = ((k * t) % n) * step;
        re[k] = (re[k] as number) + (x[t] as number) * (COS[at] as number);
        im[k] = (im[k] as number) - (x[t] as number) * (SIN[at] as number);
      }
    return [re, im];
  }
  const half = n / 2;
  const even = new Float64Array(half);
  const odd = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    even[i] = x[2 * i] as number;
    odd[i] = x[2 * i + 1] as number;
  }
  const [er, ei] = dft(even);
  const [or, oi] = dft(odd);
  for (let k = 0; k < half; k++) {
    const c = COS[k * step] as number;
    const s = SIN[k * step] as number;
    const tr = c * (or[k] as number) + s * (oi[k] as number);
    const ti = c * (oi[k] as number) - s * (or[k] as number);
    re[k] = (er[k] as number) + tr;
    im[k] = (ei[k] as number) + ti;
    re[k + half] = (er[k] as number) - tr;
    im[k + half] = (ei[k] as number) - ti;
  }
  return [re, im];
}

// The Slaney mel scale and area normalisation, 0 to 8000 Hz.
const LOG_STEP = Math.log(6.4) / 27;
const toMel = (hz: number) => (hz < 1000 ? (3 * hz) / 200 : 15 + Math.log(hz / 1000) / LOG_STEP);
const toHz = (mel: number) => (mel < 15 ? (200 * mel) / 3 : 1000 * Math.exp(LOG_STEP * (mel - 15)));

const FILTERS: { from: number; weights: number[] }[] = (() => {
  const top = toMel(8000);
  const edges = Array.from({ length: MELS + 2 }, (_, i) => toHz((top * i) / (MELS + 1)));
  return Array.from({ length: MELS }, (_, m) => {
    const [low, mid, high] = edges.slice(m, m + 3) as [number, number, number];
    const weights: number[] = [];
    let from = -1;
    for (let bin = 0; bin < BINS; bin++) {
      const hz = (bin * 16_000) / N_FFT;
      const weight = Math.min((hz - low) / (mid - low), (high - hz) / (high - mid));
      if (weight <= 0) continue;
      if (from < 0) from = bin;
      weights.push((weight * 2) / (high - low));
    }
    return { from, weights };
  });
})();

/** `audio` is mono, 16 kHz, in [-1, 1]. Returns MELS rows of MEL_FRAMES, row by row. */
export function turnFeatures(audio: Float32Array): Float32Array {
  // The last 8 s, with silence before a shorter turn.
  const signal = new Float64Array(TURN_SAMPLES);
  const kept = audio.subarray(Math.max(0, audio.length - TURN_SAMPLES));
  signal.set(kept, TURN_SAMPLES - kept.length);
  let mean = 0;
  for (const value of signal) mean += value;
  mean /= TURN_SAMPLES;
  let variance = 0;
  for (const value of signal) variance += (value - mean) ** 2;
  const scale = 1 / Math.sqrt(variance / TURN_SAMPLES + 1e-7);
  for (let i = 0; i < TURN_SAMPLES; i++) signal[i] = ((signal[i] as number) - mean) * scale;
  // Centred frames: the signal is reflected at both ends.
  const pad = N_FFT / 2;
  const padded = new Float64Array(TURN_SAMPLES + 2 * pad);
  for (let i = 0; i < padded.length; i++) {
    let from = i - pad;
    if (from < 0) from = -from;
    else if (from >= TURN_SAMPLES) from = 2 * TURN_SAMPLES - 2 - from;
    padded[i] = signal[from] as number;
  }

  const features = new Float32Array(MELS * MEL_FRAMES);
  const frame = new Float64Array(N_FFT);
  const power = new Float64Array(BINS);
  let max = Number.NEGATIVE_INFINITY;
  for (let t = 0; t < MEL_FRAMES; t++) {
    for (let i = 0; i < N_FFT; i++)
      frame[i] = (padded[t * HOP + i] as number) * (HANN[i] as number);
    const [re, im] = dft(frame);
    for (let bin = 0; bin < BINS; bin++)
      power[bin] = (re[bin] as number) ** 2 + (im[bin] as number) ** 2;
    for (let m = 0; m < MELS; m++) {
      const { from, weights } = FILTERS[m] as (typeof FILTERS)[number];
      let sum = 0;
      for (let i = 0; i < weights.length; i++)
        sum += (weights[i] as number) * (power[from + i] as number);
      const value = Math.log10(Math.max(sum, 1e-10));
      features[m * MEL_FRAMES + t] = value;
      if (value > max) max = value;
    }
  }
  for (let i = 0; i < features.length; i++)
    features[i] = (Math.max(features[i] as number, max - 8) + 4) / 4;
  return features;
}
