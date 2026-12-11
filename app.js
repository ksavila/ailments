// Every __BUILD__ is replaced with the commit hash by the deploy workflow,
// so each deploy gets fresh URLs. Locally it stays as-is, which is harmless.
import { createVisualizer } from './visualizer.js?v=__BUILD__';

// tracks.json is generated from the mp3 filenames by sync_tracks.py.
const album = await fetch('tracks.json?v=__BUILD__', { cache: 'no-cache' }).then((r) => r.json());

const $ = (id) => document.getElementById(id);
const audio = $('audio');
const listEl = $('tracklist');
const playBtn = $('play');
const seek = $('seek');
const curEl = $('cur');
const durEl = $('dur');
const nowTitle = $('now-title');
const nowSub = $('now-sub');

const STAGES = { todo: 'Not started', wip: 'In progress', done: 'Done' };
const SUBTITLE = `${album.artist} · ${album.title}`;
const PAGE_TITLE = document.title;

const tracks = album.tracks.map((t, i) => ({
  ...t,
  index: i,
  // Filenames have spaces and possibly punctuation, so encode each path segment.
  url: t.file.split('/').map(encodeURIComponent).join('/') + (t.version ? `?v=${encodeURIComponent(t.version)}` : ''),
  duration: 0,
  available: null, // null until we know whether the mp3 exists
}));

let current = 0;  // highlighted track
let loaded = -1;  // track actually in the <audio> element
let scrubbing = false;

const vis = createVisualizer($('vis'));

/* ---------- audio graph ----------
 * The <audio> element does the decoding and streaming. Its output is routed
 * through Web Audio untouched (straight to the destination, unity gain); the
 * analyser is a side branch that only listens, so nothing here alters the sound.
 */
let ctx = null;

function ensureGraph() {
  if (ctx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return; // plain <audio> playback still works, just no visualizer
  try {
    const c = new AC({ latencyHint: 'playback' });
    const source = c.createMediaElementSource(audio);
    const analyser = c.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.78;
    source.connect(c.destination);
    source.connect(analyser);
    vis.setAnalyser(analyser);
    ctx = c;
  } catch (err) {
    console.warn('Web Audio unavailable, visualizer disabled', err);
  }
}

function wake() {
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
}

/* ---------- helpers ---------- */

function fmt(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function playable(from, dir) {
  for (let i = from + dir; i >= 0 && i < tracks.length; i += dir) {
    if (tracks[i].available !== false) return i;
  }
  return -1;
}

/* ---------- track list ---------- */

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function renderList() {
  for (const t of tracks) {
    const li = el('li');
    const btn = el('button', 'track');
    btn.type = 'button';

    const num = el('span', 'num');
    num.append(el('span', 'n', t.number ?? t.index + 1));
    const eq = el('span', 'eq');
    eq.append(el('i'), el('i'), el('i'));
    num.append(eq);

    const meta = el('span', 'meta');
    meta.append(el('span', 'title', t.title), el('span', 'note', t.note || ''));

    const stage = STAGES[t.stage] ? t.stage : 'todo';
    t.timeEl = el('span', 'time');
    btn.append(num, meta, el('span', `pill ${stage}`, STAGES[stage]), t.timeEl);
    btn.addEventListener('click', () => (loaded === t.index ? toggle() : load(t.index, true)));

    li.append(btn);
    listEl.append(li);
    t.li = li;
    t.btn = btn;
  }

  const done = tracks.filter((t) => t.stage === 'done').length;
  const bits = [`${done} of ${tracks.length} tracks finished`];
  if (album.updated) {
    const d = new Date(`${album.updated}T12:00:00`);
    if (!Number.isNaN(d.getTime())) {
      bits.push(`updated ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`);
    }
  }
  $('summary').textContent = bits.join(' · ');
}

function updateRow(t) {
  const missing = t.available === false;
  t.li.classList.toggle('is-missing', missing);
  t.btn.disabled = missing;
  t.timeEl.textContent = missing ? '—' : t.duration ? fmt(t.duration) : '';
  if (missing) t.btn.title = 'Not uploaded yet';
  else t.btn.removeAttribute('title');
}

// Find out which mp3s exist and how long they are (metadata only, no full download).
function probe() {
  for (const t of tracks) {
    const a = new Audio();
    a.preload = 'metadata';
    a.addEventListener('loadedmetadata', () => {
      t.available = true;
      t.duration = a.duration;
      updateRow(t);
      a.removeAttribute('src');
      a.load();
    }, { once: true });
    a.addEventListener('error', () => {
      if (t.available !== null) return;
      t.available = false;
      updateRow(t);
    }, { once: true });
    a.src = t.url;
  }
}

/* ---------- transport ---------- */

function load(i, autoplay) {
  const t = tracks[i];
  current = loaded = i;
  audio.src = t.url;
  seek.disabled = false;
  seek.value = 0;
  paint(0);
  curEl.textContent = '0:00';
  durEl.textContent = fmt(t.duration);
  nowSub.textContent = SUBTITLE;
  refresh();
  setMediaMetadata();
  if (autoplay) play();
}

// Spinner on the play button while the browser is fetching enough to play.
function setBusy(on) {
  playBtn.classList.toggle('is-busy', on);
  playBtn.setAttribute('aria-busy', String(on));
}

function play() {
  ensureGraph();
  wake();
  if (audio.readyState < 3) setBusy(true);
  audio.play().catch(() => {});
}

function toggle() {
  if (!tracks.length) return;
  if (loaded < 0) {
    const first = tracks[current].available !== false ? current : playable(-1, 1);
    load(first < 0 ? current : first, true);
  } else if (audio.paused) {
    play();
  } else {
    audio.pause();
  }
}

function next() {
  const n = playable(loaded < 0 ? current : loaded, 1);
  if (n >= 0) load(n, loaded < 0 || !audio.paused);
}

function prev() {
  if (loaded < 0) return;
  const p = playable(loaded, -1);
  if (audio.currentTime > 3 || p < 0) audio.currentTime = 0;
  else load(p, !audio.paused);
}

function seekBy(delta) {
  if (loaded < 0 || !Number.isFinite(audio.duration)) return;
  audio.currentTime = Math.max(0, Math.min(audio.duration - 0.25, audio.currentTime + delta));
}

/* ---------- UI sync ---------- */

function refresh() {
  const playing = loaded >= 0 && !audio.paused;
  playBtn.classList.toggle('is-playing', playing);
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  const title = tracks[current]?.title ?? 'No tracks yet';
  nowTitle.textContent = title;
  document.title = playing ? `▶ ${title} — ${album.title}` : PAGE_TITLE;
  for (const t of tracks) {
    t.li.classList.toggle('is-current', t.index === current);
    t.li.classList.toggle('is-playing', playing && t.index === loaded);
    if (t.index === current) t.btn.setAttribute('aria-current', 'true');
    else t.btn.removeAttribute('aria-current');
  }
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

function paint(p) {
  seek.style.setProperty('--p', `${p * 100}%`);
}

function syncProgress() {
  if (scrubbing) return;
  const d = audio.duration;
  const p = d > 0 && Number.isFinite(d) ? audio.currentTime / d : 0;
  seek.value = Math.round(p * 1000);
  paint(p);
  const text = fmt(audio.currentTime);
  if (curEl.textContent !== text) {
    curEl.textContent = text;
    seek.setAttribute('aria-valuetext', `${text} of ${fmt(d)}`);
  }
}

function tick() {
  syncProgress();
  if (!audio.paused) requestAnimationFrame(tick);
}

/* ---------- lock screen / headset controls ---------- */

function setMediaMetadata() {
  if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: tracks[current].title,
    artist: album.artist,
    album: `${album.title} (Remaster)`,
    artwork: [{ src: new URL('assets/icon.png', document.baseURI).href, sizes: '256x256', type: 'image/png' }],
  });
}

function setPositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate,
      position: Math.min(audio.currentTime, audio.duration),
    });
  } catch { /* some browsers reject mid-load */ }
}

if ('mediaSession' in navigator) {
  const handlers = {
    play,
    pause: () => audio.pause(),
    previoustrack: prev,
    nexttrack: next,
    seekto: (e) => { if (e.seekTime != null) audio.currentTime = e.seekTime; },
  };
  for (const [action, fn] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported action */ }
  }
}

/* ---------- events ---------- */

playBtn.addEventListener('click', toggle);
$('next').addEventListener('click', next);
$('prev').addEventListener('click', prev);

seek.addEventListener('input', () => {
  scrubbing = true;
  const p = seek.value / 1000;
  paint(p);
  if (Number.isFinite(audio.duration)) curEl.textContent = fmt(p * audio.duration);
});
seek.addEventListener('change', () => {
  if (Number.isFinite(audio.duration)) audio.currentTime = (seek.value / 1000) * audio.duration;
  scrubbing = false;
  syncProgress();
});

audio.addEventListener('play', () => { refresh(); requestAnimationFrame(tick); });
audio.addEventListener('pause', () => { setBusy(false); refresh(); });
audio.addEventListener('waiting', () => setBusy(true));
audio.addEventListener('playing', () => setBusy(false));
audio.addEventListener('error', () => setBusy(false));
audio.addEventListener('timeupdate', syncProgress);
audio.addEventListener('seeked', () => { syncProgress(); setPositionState(); });
audio.addEventListener('playing', setPositionState);
audio.addEventListener('durationchange', () => {
  if (loaded < 0 || !Number.isFinite(audio.duration)) return;
  const t = tracks[loaded];
  t.duration = audio.duration;
  t.available = true;
  durEl.textContent = fmt(t.duration);
  updateRow(t);
});
audio.addEventListener('ended', () => {
  const n = playable(loaded, 1);
  if (n >= 0) load(n, true);
  else refresh();
});
audio.addEventListener('error', () => {
  if (loaded < 0) return;
  const t = tracks[loaded];
  // Code 4 is what a 404 looks like; anything else is likely a network blip.
  if (audio.error && audio.error.code === 4) {
    t.available = false;
    updateRow(t);
    nowSub.textContent = 'Not uploaded yet';
  } else {
    nowSub.textContent = "Couldn't load this track. Try again";
  }
  refresh();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !audio.paused) wake();
});

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target.tagName;
  if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'INPUT') {
    e.preventDefault();
    toggle();
  } else if (e.code === 'ArrowRight' && tag !== 'INPUT') {
    seekBy(5);
  } else if (e.code === 'ArrowLeft' && tag !== 'INPUT') {
    seekBy(-5);
  }
});

renderList();
nowSub.textContent = SUBTITLE;
refresh();
probe();
