const blow = ['A3', 'Db4', 'E4', 'A4', 'Db5', 'E5', 'A5', 'Db6', 'E6', 'A6'];
const draw = ['B3', 'E4', 'Ab4', 'B4', 'D5', 'Gb5', 'Ab5', 'B5', 'D6', 'Gb6'];
const instrument = document.querySelector('#instrument');
const holes = [...document.querySelectorAll('.hole')];
const status = document.querySelector('#audio-status');
const pointers = new Map();
const buffers = new Map();
const encodedSamples = new Map();
const notes = {
  A3: 57, B3: 59, Db4: 61, E4: 64, Ab4: 68, A4: 69, B4: 71,
  Db5: 73, D5: 74, E5: 76, Gb5: 78, Ab5: 80, A5: 81, B5: 83,
  Db6: 85, D6: 86, E6: 88, Gb6: 90, A6: 93
};
const recordings = [
  { max: 65, key: 64, cents: 0 },
  { max: 69, key: 67, cents: -16 },
  { max: 74, key: 72, cents: -19 },
  { max: 77, key: 76, cents: -5 },
  { max: 83, key: 79, cents: -14 },
  { max: 86, key: 84, cents: -18 },
  { max: 127, key: 88, cents: -26 }
];
let audio;
let output;
let interruption = 0;
let unlocked = false;
let warming = false;

function audioError(message, error) {
  console.error(message, error);
  instrument.classList.add('audio-error');
  status.textContent = 'No se ha podido reproducir el sonido. Comprueba el volumen y vuelve a tocar.';
}

function prepareAudio() {
  if (navigator.audioSession) {
    try {
      navigator.audioSession.type = 'playback';
    } catch (error) {
      console.warn('Unable to set playback audio session:', error);
    }
  }
  if (!audio) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
      audioError('Web Audio is not available');
      return false;
    }
    try {
      audio = new AudioContext();
    } catch (error) {
      audioError('Unable to create audio context:', error);
      return false;
    }
    const compressor = audio.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.connect(audio.destination);
    output = audio.createGain();
    output.gain.value = 0.8;
    output.connect(compressor);
    const convolver = audio.createConvolver();
    convolver.normalize = false;
    const room = audio.createBuffer(2, Math.floor(audio.sampleRate * 0.65), audio.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = room.getChannelData(channel);
      let noise = channel + 1;
      for (let i = 0; i < data.length; i++) {
        noise = (noise * 16807) % 2147483647;
        const time = i / audio.sampleRate;
        data[i] = (noise / 2147483647 * 2 - 1) * 0.006 * Math.exp(-time * 7);
      }
      data[Math.floor(audio.sampleRate * (channel ? 0.023 : 0.014))] += 0.38;
      data[Math.floor(audio.sampleRate * (channel ? 0.037 : 0.031))] += 0.2;
    }
    convolver.buffer = room;
    const roomLevel = audio.createGain();
    roomLevel.gain.value = 0.35;
    output.connect(convolver);
    convolver.connect(roomLevel);
    roomLevel.connect(compressor);
  }
  if (!unlocked) {
    const source = audio.createBufferSource();
    source.buffer = audio.createBuffer(1, 1, audio.sampleRate);
    source.connect(audio.destination);
    source.start(0);
    unlocked = true;
  }
  if (audio.state !== 'running') {
    audio.resume().then(() => {
      if (audio.state === 'running') {
        instrument.classList.remove('audio-error');
        status.textContent = '';
      } else {
        audioError('Audio context did not start:', audio.state);
      }
    }).catch(error => audioError('Unable to start audio:', error));
  } else {
    instrument.classList.remove('audio-error');
    status.textContent = '';
  }
  return true;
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
  let energy = 0;
  let count = 0;
  for (const channel of channels) {
    for (let i = start; i < Math.min(buffer.length, start + rate); i++) {
      energy += channel[i] * channel[i];
      count++;
    }
  }
  const rms = Math.sqrt(energy / count);
  if (!Number.isFinite(rms) || rms < 0.00001) throw new Error('Empty harmonica sample');
  return { buffer, loopStart: start / rate, loopEnd: bestEnd / rate, level: Math.min(12, 0.14 / rms) };
}

function encodedSample(path) {
  if (!encodedSamples.has(path)) {
    const promise = fetch(path)
      .then(response => {
        if (!response.ok) throw new Error(`Sample ${path}: ${response.status}`);
        return response.arrayBuffer();
      })
      .catch(error => {
        encodedSamples.delete(path);
        console.error('Unable to load harmonica sample:', error);
        throw error;
      });
    encodedSamples.set(path, promise);
  }
  return encodedSamples.get(path);
}

function decodedSample(path) {
  if (!buffers.has(path)) {
    const promise = encodedSample(path)
      .then(data => audio.decodeAudioData(data.slice(0)))
      .then(findLoop)
      .catch(error => {
        buffers.delete(path);
        throw error;
      });
    buffers.set(path, promise);
  }
  return buffers.get(path);
}

function sample(note) {
  const midi = notes[note];
  const index = recordings.findIndex(recording => midi <= recording.max);
  const recording = recordings[index];
  const rate = Math.pow(2, (midi - recording.key + recording.cents / 100) / 12);
  return decodedSample(`./samples/acoustic/${index + 1}.flac`)
    .then(data => ({ ...data, rate }))
    .catch(error => {
      console.warn('Acoustic sample unavailable, using fallback:', error);
      return decodedSample(`./samples/${note}.mp3`).then(data => ({ ...data, rate: 1 }));
    });
}

function warmSamples() {
  if (warming) return;
  warming = true;
  const notes = [...new Set([...blow, ...draw])];
  let index = 0;
  const next = () => {
    if (index >= notes.length) return;
    const note = notes[index++];
    sample(note).catch(error => console.error('Unable to prepare harmonica sample:', error))
      .then(() => setTimeout(next, 20));
  };
  setTimeout(next, 50);
}

for (let index = 1; index <= recordings.length; index++) {
  encodedSample(`./samples/acoustic/${index}.flac`).catch(() => {});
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
  if (gain.gain.cancelAndHoldAtTime) {
    gain.gain.cancelAndHoldAtTime(now);
  } else {
    const level = gain.gain.value;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(level, now);
  }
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
    const { source, gain, filter, level, baseRate } = pointer.voice;
    source.playbackRate.setTargetAtTime(pointer.rate * baseRate, audio.currentTime, 0.04);
    gain.gain.setTargetAtTime(level * pointer.expression, audio.currentTime, 0.04);
    filter.frequency.setTargetAtTime(6000 + pointer.expression * 4000, audio.currentTime, 0.04);
    return;
  }
  if (pointer.note === note && pointer.loading) return;
  pointer.note = note;
  pointer.loading = true;
  const request = ++pointer.request;
  releaseVoice(pointer);
  const generation = interruption;
  sample(note).then(({ buffer, loopStart, loopEnd, level, rate }) => {
    const held = pointers.get(pointer.id) === pointer;
    const quickRelease = pointer.endedAt !== null && performance.now() - pointer.endedAt < 1500;
    if ((!held && !quickRelease) || pointer.request !== request || generation !== interruption || document.hidden) return;
    pointer.loading = false;
    const source = audio.createBufferSource();
    const gain = audio.createGain();
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 6000 + pointer.expression * 4000;
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
    source.playbackRate.value = pointer.rate * rate;
    source.connect(filter);
    filter.connect(gain);
    if (audio.createStereoPanner) {
      const pan = audio.createStereoPanner();
      pan.pan.value = (pointer.hole / 9 - 0.5) * 0.5;
      gain.connect(pan);
      pan.connect(output);
    } else {
      gain.connect(output);
    }
    gain.gain.setValueAtTime(0, audio.currentTime);
    gain.gain.linearRampToValueAtTime(level * pointer.expression, audio.currentTime + 0.018);
    source.start();
    if (held) {
      pointer.voice = { source, gain, filter, level, baseRate: rate };
    } else {
      gain.gain.setTargetAtTime(0, audio.currentTime + 0.12, 0.035);
      source.stop(audio.currentTime + 0.32);
    }
  }).catch(error => {
    if (pointer.request === request) {
      pointer.loading = false;
      pointer.note = null;
      audioError('Unable to play harmonica sample:', error);
    }
  });
}

instrument.addEventListener('touchstart', prepareAudio, { passive: true });
instrument.addEventListener('touchend', prepareAudio, { passive: true });
instrument.addEventListener('click', prepareAudio);

instrument.addEventListener('pointerdown', event => {
  event.preventDefault();
  if (!prepareAudio()) return;
  instrument.setPointerCapture(event.pointerId);
  const point = coordinates(event);
  const hole = holeAt(event);
  sample(blow[hole]).catch(error => console.error('Unable to prepare blow sample:', error));
  sample(draw[hole]).catch(error => console.error('Unable to prepare draw sample:', error));
  warmSamples();
  pointers.set(event.pointerId, {
    id: event.pointerId, hole, lastY: point.y,
    turnY: point.y, movement: 0, direction: null, note: null,
    request: 0, rate: 1, expression: 0.8, voice: null, loading: false, endedAt: null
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
    if (Math.abs(pointer.movement) >= (pointer.direction ? 6 : 3)) {
      const direction = pointer.movement < 0 ? 'blow' : 'draw';
      if (direction !== pointer.direction) {
        pointer.direction = direction;
        pointer.turnY = point.y;
      }
    }
  }
  pointer.hole = holeAt(event);
  const breath = Math.min(1, Math.abs(point.y - pointer.turnY) / (point.height * 0.55));
  pointer.rate = Math.pow(2, -breath / 12);
  pointer.expression = 0.8 + breath * 0.2;
  if (pointer.direction) play(pointer);
  updateLights();
});

function endPointer(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  if (event.type === 'pointerup' && pointer.loading && pointer.direction) {
    pointer.endedAt = performance.now();
  } else {
    pointer.request++;
  }
  releaseVoice(pointer);
  pointers.delete(event.pointerId);
  updateLights();
}

instrument.addEventListener('pointerup', endPointer);
instrument.addEventListener('pointercancel', endPointer);
instrument.addEventListener('lostpointercapture', endPointer);
function endAllPointers() {
  interruption++;
  for (const pointer of pointers.values()) {
    pointer.request++;
    releaseVoice(pointer);
  }
  pointers.clear();
  updateLights();
}

window.addEventListener('blur', endAllPointers);
window.addEventListener('orientationchange', endAllPointers);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) endAllPointers();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.error('Service worker registration failed:', error));
}
