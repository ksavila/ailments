// The album cover, alive: the grass on the far hills is the spectrum
// (lows on the left, highs on the right), the stars flicker with the
// cymbals and the sky glows with the low end.

const TAU = Math.PI * 2;
const F_MIN = 45;
const F_MAX = 13000;

const gauss = (x, m, s) => Math.exp(-0.5 * ((x - m) / s) ** 2);
// Ridge lines as a fraction of canvas height, for x in 0..1.
const backY = (x) => 0.72 - 0.21 * gauss(x, 0.5, 0.12) - 0.09 * gauss(x, 0.1, 0.13) - 0.06 * gauss(x, 0.9, 0.1);
const frontY = (x) => 0.95 - 0.2 * gauss(x, 0.6, 0.3);
const FIGURE_X = 0.42;

function rng(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createVisualizer(canvas) {
  const g = canvas.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let W = 0, H = 0;
  let sky = null, glow = null, backFill = null, frontFill = null;
  let stars = [], blades = [], strands = [], shots = [];
  let analyser = null, freq = null, binHz = 0;
  let visible = true;
  let last = 0, clock = 0;
  let bass = 0, bassAvg = 0, treble = 0, energy = 0, pulse = 0, lastShot = 0;

  function build() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = rect.width;
    H = rect.height;
    if (!W || !H) return;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rand = rng(1906);

    // Sky is static, so paint it once: gradient plus a few washed-out
    // blotches for the watercolour feel of the cover.
    sky = document.createElement('canvas');
    sky.width = canvas.width;
    sky.height = canvas.height;
    const s = sky.getContext('2d');
    s.setTransform(dpr, 0, 0, dpr, 0, 0);
    const grad = s.createLinearGradient(0, 0, 0, H * 0.75);
    grad.addColorStop(0, '#0b2636');
    grad.addColorStop(0.4, '#17566a');
    grad.addColorStop(0.8, '#3f9dac');
    grad.addColorStop(1, '#79cdd5');
    s.fillStyle = grad;
    s.fillRect(0, 0, W, H);
    for (let i = 0; i < 9; i++) {
      const x = rand() * W, y = rand() * H * 0.6, r = (0.18 + rand() * 0.3) * Math.max(W, H);
      const light = rand() > 0.45;
      const blot = s.createRadialGradient(x, y, 0, x, y, r);
      blot.addColorStop(0, light ? 'rgba(120,205,215,0.13)' : 'rgba(6,24,40,0.2)');
      blot.addColorStop(1, 'rgba(0,0,0,0)');
      s.fillStyle = blot;
      s.fillRect(0, 0, W, H);
    }

    const gr = Math.max(W, H * 1.3) * 0.7;
    glow = g.createRadialGradient(W * 0.5, H * 0.66, 0, W * 0.5, H * 0.66, gr);
    glow.addColorStop(0, 'rgba(170,240,244,1)');
    glow.addColorStop(1, 'rgba(170,240,244,0)');

    backFill = g.createLinearGradient(0, H * 0.5, 0, H);
    backFill.addColorStop(0, '#0b1e2a');
    backFill.addColorStop(1, '#07131b');

    frontFill = g.createLinearGradient(0, H * 0.74, 0, H);
    frontFill.addColorStop(0, '#523823');
    frontFill.addColorStop(1, '#17100b'); // matches the page background

    stars = [];
    const nStars = Math.max(45, Math.min(170, Math.round((W * H) / 5200)));
    for (let i = 0; i < nStars; i++) {
      stars.push({
        x: rand() * W,
        y: rand() ** 1.4 * H * 0.62,
        r: 0.5 + rand() ** 3 * 1.5,
        ph: rand() * TAU,
        sp: 0.6 + rand() * 1.8,
        k: 0.3 + rand() * 0.9,
      });
    }

    blades = [];
    const nBlades = Math.round(W / 3.4);
    for (let i = 0; i < nBlades; i++) {
      const t = (i + rand() * 0.8) / nBlades;
      blades.push({
        t,
        x: t * W,
        y: backY(t) * H,
        k: 0.55 + rand() * 0.75,
        lean: 0.45 + rand() * 0.5,
        ph: rand() * TAU,
        thick: rand() > 0.6,
        v: 0,
        lo: 0, hi: 0, frac: 0,
      });
    }
    mapBins();

    strands = [];
    const nStrands = Math.round(W / 11);
    for (let i = 0; i < nStrands; i++) {
      const t = rand();
      strands.push({
        x: t * W,
        y: frontY(t) * H + rand() * 5,
        len: 8 + rand() * 20,
        lean: 0.9 + rand() * 0.9,
        ph: rand() * TAU,
      });
    }
  }

  // Each blade listens to a slice of a log frequency scale.
  function mapBins() {
    if (!analyser) return;
    const n = analyser.frequencyBinCount;
    const ratio = F_MAX / F_MIN;
    const step = 1 / blades.length;
    for (const b of blades) {
      const p0 = (F_MIN * ratio ** b.t) / binHz;
      const p1 = (F_MIN * ratio ** (b.t + step)) / binHz;
      b.lo = Math.min(n - 2, Math.floor(p0));
      b.frac = p0 - Math.floor(p0);
      b.hi = Math.min(n - 1, Math.max(b.lo + 1, Math.floor(p1)));
    }
  }

  function band(f0, f1) {
    const a = Math.max(1, Math.round(f0 / binHz));
    const z = Math.min(freq.length - 1, Math.round(f1 / binHz));
    let sum = 0;
    for (let i = a; i <= z; i++) sum += freq[i];
    return sum / ((z - a + 1) * 255);
  }

  function listen(dt) {
    let rawBass = 0, rawTreble = 0, rawEnergy = 0;
    if (analyser) {
      analyser.getByteFrequencyData(freq);
      rawBass = band(40, 140);
      rawTreble = band(3500, 11000);
      rawEnergy = band(60, 8000);
    }
    const ease = Math.min(1, dt * 14);
    bass += (rawBass - bass) * ease;
    treble += (rawTreble - treble) * ease;
    energy += (rawEnergy - energy) * ease;
    bassAvg += (rawBass - bassAvg) * Math.min(1, dt * 1.2);
    pulse *= Math.exp(-dt * 6);

    if (rawBass > bassAvg * 1.18 + 0.04 && pulse < 0.35) {
      pulse = 1;
      if (!calm && clock - lastShot > 3 && Math.random() < 0.3) {
        lastShot = clock;
        const dir = Math.random() > 0.5 ? 1 : -1;
        shots.push({
          x: W * (0.15 + Math.random() * 0.7),
          y: H * (0.04 + Math.random() * 0.22),
          vx: dir * (260 + Math.random() * 240),
          vy: 90 + Math.random() * 110,
          life: 1,
        });
      }
    }

    for (const b of blades) {
      let target = 0;
      if (analyser) {
        let raw = freq[b.lo] + (freq[b.lo + 1] - freq[b.lo]) * b.frac;
        for (let i = b.lo + 1; i <= b.hi; i++) if (freq[i] > raw) raw = freq[i];
        // Highs carry far less energy than lows; tilt so the whole ridge moves.
        target = Math.min(1, (raw / 255) * (0.8 + b.t * 0.75));
      }
      // A slow breeze so the hill is never dead, even with nothing playing.
      const idle = 0.1 + 0.06 * Math.sin(clock * 0.7 + b.t * 9) + 0.03 * Math.sin(clock * 1.9 + b.ph);
      if (target < idle) target = idle;
      b.v += (target - b.v) * Math.min(1, dt * (target > b.v ? 26 : 7));
    }
  }

  function ridge(fn) {
    g.beginPath();
    g.moveTo(0, H);
    const step = Math.max(4, W / 160);
    for (let x = 0; x <= W + step; x += step) g.lineTo(x, fn(x / W) * H);
    g.lineTo(W, H);
    g.closePath();
  }

  function drawBlades(thick, wind) {
    const maxLen = Math.min(H * 0.27, 190);
    const swing = (calm ? 0.05 : 0.1) + energy * (calm ? 0.05 : 0.22);
    g.beginPath();
    for (const b of blades) {
      if (b.thick !== thick) continue;
      const len = 5 + b.v ** 1.35 * maxLen * b.k;
      const lean = b.lean + wind + Math.sin(clock * 2.3 + b.ph) * swing;
      const dx = len * lean;
      g.moveTo(b.x, b.y + 3);
      g.quadraticCurveTo(b.x + dx * 0.12, b.y - len * 0.62, b.x + dx, b.y - len + Math.abs(dx) * 0.28);
    }
    g.stroke();
  }

  function drawFigure() {
    const h = Math.max(64, Math.min(H * 0.27, 170));
    const x = FIGURE_X * W;
    const y = frontY(FIGURE_X) * H + h * 0.2;
    g.save();
    g.translate(x, y);
    g.scale(h, h);
    g.fillStyle = '#7b5535';
    g.beginPath();
    g.ellipse(0, -0.935, 0.047, 0.066, 0, 0, TAU);
    g.fill();
    g.beginPath();
    g.moveTo(-0.035, -0.875);
    g.quadraticCurveTo(-0.125, -0.86, -0.128, -0.74);
    g.lineTo(-0.138, -0.4);
    g.lineTo(-0.1, -0.385);
    g.lineTo(-0.088, -0.02);
    g.lineTo(-0.02, 0);
    g.lineTo(0, -0.3);
    g.lineTo(0.03, 0);
    g.lineTo(0.092, -0.02);
    g.lineTo(0.105, -0.385);
    g.lineTo(0.138, -0.4);
    g.lineTo(0.128, -0.74);
    g.quadraticCurveTo(0.125, -0.86, 0.035, -0.875);
    g.closePath();
    g.fill();
    g.restore();
  }

  function draw(dt) {
    g.drawImage(sky, 0, 0, W, H);

    g.globalAlpha = Math.min(0.75, 0.08 + bass * 0.4 + pulse * 0.12);
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);

    g.fillStyle = '#e6f8fb';
    for (const s of stars) {
      const a = 0.3 + 0.2 * Math.sin(clock * s.sp + s.ph) + treble * 1.5 * s.k + pulse * 0.12;
      g.globalAlpha = a < 0.05 ? 0.05 : a > 1 ? 1 : a;
      g.beginPath();
      g.arc(s.x, s.y, s.r * (1 + treble * s.k), 0, TAU);
      g.fill();
    }

    g.lineCap = 'round';
    g.lineWidth = 1.6;
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt * 1.5;
      if (s.life <= 0) { shots.splice(i, 1); continue; }
      g.globalAlpha = s.life;
      g.strokeStyle = '#e6f8fb';
      g.beginPath();
      g.moveTo(s.x, s.y);
      g.lineTo(s.x - s.vx * 0.13, s.y - s.vy * 0.13);
      g.stroke();
    }
    g.globalAlpha = 1;

    // Far hills and their grass.
    const wind = 0.12 * Math.sin(clock * 0.45) + energy * 0.25;
    g.fillStyle = backFill;
    ridge(backY);
    g.fill();
    g.strokeStyle = '#0d2533';
    g.lineWidth = 1;
    drawBlades(false, wind);
    g.strokeStyle = '#08171f';
    g.lineWidth = 1.7;
    drawBlades(true, wind);

    // Near hill, the walker, and a few dry strands along the crest.
    g.fillStyle = frontFill;
    ridge(frontY);
    g.fill();
    drawFigure();
    g.strokeStyle = 'rgba(134, 94, 58, 0.75)';
    g.lineWidth = 1;
    g.beginPath();
    for (const s of strands) {
      const lean = s.lean + wind * 1.5 + Math.sin(clock * 1.6 + s.ph) * (0.12 + energy * 0.3);
      const len = s.len * (1 + energy * 0.5);
      g.moveTo(s.x, s.y + 2);
      g.quadraticCurveTo(s.x + len * lean * 0.3, s.y - len * 0.55, s.x + len * lean, s.y - len * 0.5);
    }
    g.stroke();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    if (!visible || !W || !H) return;
    clock += dt;
    listen(dt);
    draw(dt);
  }

  new ResizeObserver(build).observe(canvas);
  new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; }).observe(canvas);
  build();
  requestAnimationFrame(frame);

  return {
    setAnalyser(node) {
      analyser = node;
      freq = new Uint8Array(node.frequencyBinCount);
      binHz = node.context.sampleRate / node.fftSize;
      mapBins();
    },
  };
}
