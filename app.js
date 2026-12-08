const blow = ['A3', 'Db4', 'E4', 'A4', 'Db5', 'E5', 'A5', 'Db6', 'E6', 'A6'];
const draw = ['B3', 'E4', 'Ab4', 'B4', 'D5', 'Gb5', 'Ab5', 'B5', 'D6', 'Gb6'];
const midi = {
  A3: 57, B3: 59, Db4: 61, E4: 64, Ab4: 68, A4: 69, B4: 71,
  Db5: 73, D5: 74, E5: 76, Gb5: 78, Ab5: 80, A5: 81, B5: 83,
  Db6: 85, D6: 86, E6: 88, Gb6: 90, A6: 93
};
const instrument = document.querySelector('#instrument');
const holes = [...document.querySelectorAll('.hole')];
const status = document.querySelector('#audio-status');
const pointers = new Map();
let audio;
let output;
let engine;
let unlocked = false;

function audioError(message, error) {
  console.error(message, error);
  instrument.classList.add('audio-error');
  status.textContent = 'No se ha podido reproducir el sonido. Comprueba el volumen y vuelve a tocar.';
}

function startEngine() {
  if (!audio.audioWorklet || !window.AudioWorkletNode) {
    audioError('AudioWorklet is not available');
    return;
  }
  engine = audio.audioWorklet.addModule('./reed-processor.js').then(() => {
    const node = new window.AudioWorkletNode(audio, 'harmonica', { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(output);
    if (audio.state === 'running') {
      instrument.classList.remove('audio-error');
      status.textContent = '';
    }
    return node;
  });
  engine.catch(error => {
    engine = null;
    audioError('Unable to start the reed engine:', error);
  });
}

function send(message) {
  if (engine) engine.then(node => node.port.postMessage(message), () => {});
}

function createAudio() {
  if (audio) return true;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) {
    audioError('Web Audio is not available');
    return false;
  }
  try {
    audio = new AudioContext({ latencyHint: 'interactive' });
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
  // A small, warm room: two early reflections, then a tail that loses its
  // treble as it dies away, as the air and the walls soak it up.
  const room = audio.createBuffer(2, Math.floor(audio.sampleRate * 1.2), audio.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = room.getChannelData(channel);
    let noise = channel + 1;
    let smooth = 0;
    for (let i = 0; i < data.length; i++) {
      noise = (noise * 16807) % 2147483647;
      const time = i / audio.sampleRate;
      const cutoff = 9000 * Math.exp(-time * 1.6);
      const pole = Math.exp(-2 * Math.PI * Math.min(cutoff, audio.sampleRate * 0.45) / audio.sampleRate);
      smooth = (1 - pole) * (noise / 2147483647 * 2 - 1) + pole * smooth;
      data[i] = smooth * Math.sqrt((1 + pole) / (1 - pole)) * 0.009 * Math.exp(-time * 5.5);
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
  return true;
}

// Build the audio graph and load the reed engine as soon as the page opens,
// so the first touch only has to unlock audio, never wait for the engine.
function loadAudio() {
  if (createAudio() && !engine) startEngine();
}

function prepareAudio() {
  if (navigator.audioSession) {
    try {
      navigator.audioSession.type = 'playback';
    } catch (error) {
      console.warn('Unable to set playback audio session:', error);
    }
  }
  if (!createAudio()) return false;
  if (!unlocked) {
    const source = audio.createBufferSource();
    source.buffer = audio.createBuffer(1, 1, audio.sampleRate);
    source.connect(audio.destination);
    source.start(0);
    unlocked = true;
  }
  if (audio.state !== 'running') {
    audio.resume().then(() => {
      if (audio.state !== 'running') {
        audioError('Audio context did not start:', audio.state);
      } else if (engine) {
        instrument.classList.remove('audio-error');
        status.textContent = '';
      }
    }).catch(error => audioError('Unable to start audio:', error));
  } else if (engine) {
    instrument.classList.remove('audio-error');
    status.textContent = '';
  }
  if (!engine) startEngine();
  return true;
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

function directionAt(event) {
  const point = coordinates(event);
  return point.y < point.height / 2 ? 'blow' : 'draw';
}

// How far the finger is from the middle of the instrument, from 0 (next to
// the hole numbers) to 1 (the outer edge): a breath macro, from a soft, airy
// breath to a strong, bright, tongued one.
function depthAt(event) {
  const point = coordinates(event);
  const half = point.height / 2;
  return Math.max(0, Math.min(1, Math.abs(point.y - half) / half));
}

function updateLights() {
  const blowing = new Set();
  const drawing = new Set();
  for (const pointer of pointers.values()) {
    (pointer.direction === 'blow' ? blowing : drawing).add(pointer.hole);
  }
  holes.forEach((hole, index) => {
    hole.classList.toggle('blow', blowing.has(index));
    hole.classList.toggle('draw', drawing.has(index));
    hole.classList.toggle('active', blowing.has(index) || drawing.has(index));
  });
}

function frequency(note) {
  return 440 * Math.pow(2, (midi[note] - 69) / 12);
}

// A reed and its partner in the same hole, which the breath also stirs.
function reed(hole, direction) {
  const [notes, other] = direction === 'blow' ? [blow, draw] : [draw, blow];
  return { frequency: frequency(notes[hole]), opposite: frequency(other[hole]), pan: (hole / 9 - 0.5) * 0.5 };
}

// The holes beside the lips, which the breath leaks into, unless another
// finger is already playing them.
function neighbours(pointer) {
  const result = [];
  for (const hole of [pointer.hole - 1, pointer.hole + 1]) {
    if (hole < 0 || hole >= holes.length) continue;
    const taken = [...pointers.values()].some(other =>
      other !== pointer && other.hole === hole && other.direction === pointer.direction);
    if (!taken) result.push(reed(hole, pointer.direction));
  }
  return result;
}

function play(pointer) {
  const note = (pointer.direction === 'blow' ? blow : draw)[pointer.hole];
  if (pointer.note === note) return;
  release(pointer);
  pointer.note = note;
  pointer.key = `${pointer.id}:${++pointer.count}`;
  send({
    type: 'on', key: pointer.key, ...reed(pointer.hole, pointer.direction),
    macro: pointer.depth, draw: pointer.direction === 'draw',
    neighbours: neighbours(pointer)
  });
}

function release(pointer) {
  if (pointer.key) send({ type: 'off', key: pointer.key });
  pointer.key = null;
  pointer.note = null;
}

instrument.addEventListener('touchstart', prepareAudio, { passive: true });
instrument.addEventListener('touchend', prepareAudio, { passive: true });
instrument.addEventListener('click', prepareAudio);

instrument.addEventListener('pointerdown', event => {
  event.preventDefault();
  if (!prepareAudio()) return;
  instrument.setPointerCapture(event.pointerId);
  const pointer = {
    id: event.pointerId, hole: holeAt(event), direction: directionAt(event), depth: depthAt(event),
    note: null, key: null, count: 0
  };
  pointers.set(event.pointerId, pointer);
  play(pointer);
  updateLights();
});

instrument.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  event.preventDefault();
  const hole = holeAt(event);
  const direction = directionAt(event);
  const depth = depthAt(event);
  if (hole === pointer.hole && direction === pointer.direction) {
    if (Math.abs(depth - pointer.depth) >= 0.01) {
      pointer.depth = depth;
      if (pointer.key) send({ type: 'set', key: pointer.key, macro: depth });
    }
    return;
  }
  pointer.depth = depth;
  pointer.hole = hole;
  pointer.direction = direction;
  play(pointer);
  updateLights();
});

function endPointer(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  release(pointer);
  pointers.delete(event.pointerId);
  updateLights();
  reloadIfIdle();
}

instrument.addEventListener('pointerup', endPointer);
instrument.addEventListener('pointercancel', endPointer);
instrument.addEventListener('lostpointercapture', endPointer);

function endAllPointers() {
  for (const pointer of pointers.values()) release(pointer);
  pointers.clear();
  send({ type: 'stop' });
  updateLights();
}

window.addEventListener('blur', endAllPointers);
window.addEventListener('orientationchange', endAllPointers);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) endAllPointers();
});

let reloadWhenIdle = false;
function reloadIfIdle() {
  if (reloadWhenIdle && pointers.size === 0) window.location.reload();
}

if ('serviceWorker' in navigator) {
  const updating = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener?.('controllerchange', () => {
    if (!updating) return;
    reloadWhenIdle = true;
    reloadIfIdle();
  });
  navigator.serviceWorker.register('./sw.js').catch(error => console.error('Service worker registration failed:', error));
}

loadAudio();
