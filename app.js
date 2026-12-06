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

function findLoop(buffer) {
  const rate = buffer.sampleRate;
  const start = Math.floor(Math.min(0.8, buffer.duration * 0.25) * rate);
  const firstEnd = Math.max(start + 16, Math.floor((buffer.duration - 0.35) * rate));
  const lastEnd = Math.min(buffer.length - 9, Math.floor((buffer.duration - 0.1) * rate));
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let bestEnd = firstEnd;
  let bestError = Infinity;
  for (let end = firstEnd; end <= lastEnd; end++) {
    let error = 0;
    for (const channel of channels) {
      for (let offset = -8; offset < 8; offset++) {
        const difference = channel[start + offset] - channel[end + offset];
        error += difference * difference;
      }
    }
    if (error < bestError) {
      bestError = error;
      bestEnd = end;
    }
  }
  return { buffer, loopStart: start / rate, loopEnd: bestEnd / rate };
}

function sample(note) {
  if (!buffers.has(note)) {
    const promise = fetch(`./samples/${note}.mp3`)
      .then(response => {
        if (!response.ok) throw new Error(`Sample ${note}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then(data => audio.decodeAudioData(data))
      .then(findLoop)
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
    ? { y: rect.right - event.clientX, height: rect.width }
    : { y: event.clientY - rect.top, height: rect.height };
}

function holeAt(event) {
  const portrait = window.matchMedia('(orientation: portrait)').matches;
  const first = holes[0].getBoundingClientRect();
  const last = holes[holes.length - 1].getBoundingClientRect();
  const position = portrait ? event.clientY : event.clientX;
  const firstCenter = portrait ? first.top + first.height / 2 : first.left + first.width / 2;
  const lastCenter = portrait ? last.top + last.height / 2 : last.left + last.width / 2;
  return Math.max(0, Math.min(holes.length - 1,
    Math.round((position - firstCenter) / (lastCenter - firstCenter) * (holes.length - 1))));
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
  sample(note).then(({ buffer, loopStart, loopEnd }) => {
    if (!pointers.has(pointer.id) || pointer.request !== request || !pointer.direction) return;
    pointer.loading = false;
    const source = audio.createBufferSource();
    const gain = audio.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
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
    id: event.pointerId, hole: holeAt(event), lastY: point.y,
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
  pointer.hole = holeAt(event);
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
function endAllPointers() {
  for (const pointer of pointers.values()) {
    pointer.request++;
    releaseVoice(pointer);
  }
  pointers.clear();
  updateLights();
}

window.addEventListener('blur', endAllPointers);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) endAllPointers();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.error('Service worker registration failed:', error));
}
