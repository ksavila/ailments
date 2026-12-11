// Spectrum data for the visualizer, computed off to the side of playback.
//
// The <audio> element plays the mp3 natively and is never routed through a
// Web Audio graph: Safari can go silent when it is, and this way nothing can
// touch the sound. Instead the track is fetched and decoded a second time
// (Web Audio's decodeAudioData) into a small mono copy, and each frame we run
// an FFT on the slice around audio.currentTime.
//
// The returned object mimics the bits of AnalyserNode the visualizer uses.

const RATE = 22050;   // plenty for a visual; keeps the decoded copy small
const N = 2048;
const SMOOTHING = 0.78;
const MIN_DB = -100;
const MAX_DB = -30;

// Radix-2 FFT tables.
const BITS = Math.log2(N);
const rev = new Uint16Array(N);
for (let i = 0; i < N; i++) {
  let r = 0;
  for (let b = 0; b < BITS; b++) r |= ((i >> b) & 1) << (BITS - 1 - b);
  rev[i] = r;
}
const cos = new Float32Array(N / 2);
const sin = new Float32Array(N / 2);
const hann = new Float32Array(N);
for (let i = 0; i < N / 2; i++) {
  cos[i] = Math.cos((2 * Math.PI * i) / N);
  sin[i] = Math.sin((2 * Math.PI * i) / N);
}
for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));

const re = new Float32Array(N);
const im = new Float32Array(N);

function fft() {
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const step = N / size;
    for (let start = 0; start < N; start += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = start + j, b = a + half;
        const tr = re[b] * cos[k] + im[b] * sin[k];
        const ti = im[b] * cos[k] - re[b] * sin[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

async function decode(url) {
  const data = await fetch(url).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.arrayBuffer();
  });
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Offline(1, 1, RATE);
  const buffer = await new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject);
    if (p && p.catch) p.catch(reject);
  });

  // Mix to mono, and average down if the browser didn't resample for us.
  const step = Math.max(1, buffer.sampleRate / RATE);
  const out = new Float32Array(Math.floor(buffer.length / step));
  const scale = 1 / buffer.numberOfChannels;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) {
      const from = Math.floor(i * step), to = Math.max(from + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = from; j < to; j++) sum += ch[j];
      out[i] += (sum / (to - from)) * scale;
    }
  }
  return out;
}

export function createAnalysis(audio) {
  const smooth = new Float32Array(N / 2);
  let samples = null;
  let currentUrl = null;

  return {
    fftSize: N,
    frequencyBinCount: N / 2,
    context: { sampleRate: RATE },

    // Start fetching/decoding a track. Until it's ready (or if it fails) the
    // visualizer just idles; playback is unaffected either way.
    load(url) {
      if (url === currentUrl) return;
      currentUrl = url;
      samples = null;
      if (!(window.OfflineAudioContext || window.webkitOfflineAudioContext)) return;
      decode(url)
        .then((s) => { if (url === currentUrl) samples = s; })
        .catch((err) => console.warn('Visualizer analysis unavailable for this track', err));
    },

    getByteFrequencyData(out) {
      const live = samples && !audio.paused;
      if (live) {
        const start = Math.floor(audio.currentTime * RATE) - N / 2;
        for (let i = 0; i < N; i++) {
          const s = start + i;
          re[rev[i]] = s >= 0 && s < samples.length ? samples[s] * hann[i] : 0;
          im[i] = 0;
        }
        fft();
      }
      for (let k = 0; k < N / 2; k++) {
        const mag = live ? Math.hypot(re[k], im[k]) / N : 0;
        smooth[k] = smooth[k] * SMOOTHING + mag * (1 - SMOOTHING);
        const db = 20 * Math.log10(smooth[k] + 1e-12);
        const v = (255 * (db - MIN_DB)) / (MAX_DB - MIN_DB);
        out[k] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    },
  };
}
