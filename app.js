const blow = ['A3', 'Db4', 'E4', 'A4', 'Db5', 'E5', 'A5', 'Db6', 'E6', 'A6'];
const draw = ['B3', 'E4', 'Ab4', 'B4', 'D5', 'Gb5', 'Ab5', 'B5', 'D6', 'Gb6'];
const instrument = document.querySelector('#instrument');
const holes = [...document.querySelectorAll('.hole')];
const pointers = new Map();
const buffers = new Map();
let audio;
let output;

function prepareAudio() {
  if (!audio) {
    audio = new AudioContext();
    const compressor = audio.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 20;
    compressor.ratio.value = 3;
    compressor.connect(audio.destination);
    output = audio.createGain();
    output.gain.value = 0.65;
    output.connect(compressor);
  }
  if (audio.state !== 'running') {
    audio.resume().catch(error => console.error('Unable to start audio:', error));
  }
}

function sample(note) {
  if (!buffers.has(note)) {
    const promise = fetch(`./samples/${note}.mp3`)
      .then(response => {
        if (!response.ok) throw new Error(`Sample ${note}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then(data => audio.decodeAudioData(data))
      .catch(error => {
        buffers.delete(note);
        console.error('Unable to load harmonica sample:', error);
        throw error;
      });
    buffers.set(note, promise);
  }
  return buffers.get(note);
}

function coordinates(event) {
  const rect = instrument.getBoundingClientRect();
  const portrait = window.matchMedia('(orientation: portrait)').matches;
  return portrait
    ? { x: event.clientY - rect.top, y: rect.right - event.clientX, width: rect.height, height: rect.width }
    : { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height };
}

function holeAt(point) {
  // Match the horizontal padding and gap around the ten visible reeds.
  const padding = Math.min(18, Math.max(10, point.width * 0.015)) + 2;
  return Math.max(0, Math.min(9, Math.floor((point.x - padding) / (point.width - 2 * padding) * 10)));
}

function releaseVoice(pointer) {
  if (!pointer.voice) return;
  const { source, gain } = pointer.voice;
  const now = audio.currentTime;
  gain.gain.cancelScheduledValues(now);
  gain.gain.setTargetAtTime(0, now, 0.035);
  source.stop(now + 0.2);
  pointer.voice = null;
}

function updateLights() {
  const active = new Set([...pointers.values()].filter(pointer => pointer.direction).map(pointer => pointer.hole));
  holes.forEach((hole, index) => hole.classList.toggle('active', active.has(index)));
}

function play(pointer) {
  const note = (pointer.direction === 'blow' ? blow : draw)[pointer.hole];
  if (pointer.note === note && pointer.voice) {
    pointer.voice.source.playbackRate.setTargetAtTime(pointer.rate, audio.currentTime, 0.04);
    return;
  }
  if (pointer.note === note && pointer.loading) return;
  pointer.note = note;
  pointer.loading = true;
  const request = ++pointer.request;
  releaseVoice(pointer);
  sample(note).then(buffer => {
    if (!pointers.has(pointer.id) || pointer.request !== request || !pointer.direction) return;
    pointer.loading = false;
    const source = audio.createBufferSource();
    const gain = audio.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = Math.min(0.25, buffer.duration * 0.2);
    source.loopEnd = Math.max(source.loopStart + 0.01, buffer.duration - Math.min(0.15, buffer.duration * 0.1));
    source.playbackRate.value = pointer.rate;
    source.connect(gain);
    gain.connect(output);
    gain.gain.setValueAtTime(0, audio.currentTime);
    gain.gain.linearRampToValueAtTime(0.8, audio.currentTime + 0.07);
    source.start();
    pointer.voice = { source, gain };
  }).catch(() => {
    if (pointer.request === request) {
      pointer.loading = false;
      pointer.note = null;
    }
  });
}

instrument.addEventListener('pointerdown', event => {
  event.preventDefault();
  prepareAudio();
  instrument.setPointerCapture(event.pointerId);
  const point = coordinates(event);
  pointers.set(event.pointerId, {
    id: event.pointerId, hole: holeAt(point), lastY: point.y,
    turnY: point.y, movement: 0, direction: null, note: null,
    request: 0, rate: 1, voice: null, loading: false
  });
});

instrument.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  event.preventDefault();
  const point = coordinates(event);
  const delta = point.y - pointer.lastY;
  pointer.lastY = point.y;
  if (delta) {
    if (Math.sign(delta) !== Math.sign(pointer.movement)) pointer.movement = 0;
    pointer.movement += delta;
    if (Math.abs(pointer.movement) >= 7) {
      const direction = pointer.movement < 0 ? 'blow' : 'draw';
      if (direction !== pointer.direction) {
        pointer.direction = direction;
        pointer.turnY = point.y;
      }
    }
  }
  pointer.hole = holeAt(point);
  pointer.rate = Math.pow(2, -Math.min(1, Math.abs(point.y - pointer.turnY) / (point.height * 0.55)) / 12);
  if (pointer.direction) play(pointer);
  updateLights();
});

function endPointer(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  pointer.request++;
  releaseVoice(pointer);
  pointers.delete(event.pointerId);
  updateLights();
}

instrument.addEventListener('pointerup', endPointer);
instrument.addEventListener('pointercancel', endPointer);
instrument.addEventListener('lostpointercapture', endPointer);
window.addEventListener('blur', () => {
  for (const pointer of pointers.values()) {
    pointer.request++;
    releaseVoice(pointer);
  }
  pointers.clear();
  updateLights();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.error('Service worker registration failed:', error));
}
