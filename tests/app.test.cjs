const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup({ portrait = false, fetchSample, sampleBuffer, initialState = 'running', legacyAudio = false, audioSession, failFlac = false } = {}) {
  const listeners = {};
  const windowListeners = {};
  const documentListeners = {};
  const requests = [];
  const sources = [];
  const gains = [];
  const contexts = [];
  const pans = [];
  const filters = [];
  const timers = [];
  const convolvers = [];
  const decoded = [];
  const instrumentClasses = new Set();
  const errors = [];
  const holes = Array.from({ length: 10 }, (_, index) => {
    const active = new Set();
    return {
      active,
      classList: { toggle: (name, value) => value ? active.add(name) : active.delete(name) },
      getBoundingClientRect: () => portrait
        ? { top: 50 + index * 30, height: 20, left: 0, width: 100 }
        : { left: 50 + index * 30, width: 20, top: 0, height: 100 }
    };
  });
  const instrument = {
    classList: { add: name => instrumentClasses.add(name), remove: name => instrumentClasses.delete(name) },
    addEventListener: (type, handler) => { listeners[type] = handler; },
    setPointerCapture() {},
    getBoundingClientRect: () => portrait
      ? { left: 0, right: 100, top: 40, width: 100, height: 300 }
      : { left: 40, right: 340, top: 0, width: 300, height: 100 }
  };
  const param = () => ({
    value: 0, setTargetAtTime(value) { this.target = value; }, cancelScheduledValues() {},
    setValueAtTime() {}, linearRampToValueAtTime(value, time) { this.ramp = value; this.rampTime = time; }
  });
  class AudioContext {
    constructor() {
      this.currentTime = 0; this.sampleRate = 100; this.state = initialState; this.destination = {};
      this.resumes = 0;
      contexts.push(this);
    }
    resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); }
    createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, connect() {} }; }
    createGain() { const gain = { gain: param(), connect() {} }; gains.push(gain); return gain; }
    createBuffer(channels, length) {
      if (channels === 1 && length === 1) return { silent: true };
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, getChannelData: index => data[index] };
    }
    createConvolver() { const node = { connect() {} }; convolvers.push(node); return node; }
    createStereoPanner() { const node = { pan: {}, connect() {} }; pans.push(node); return node; }
    createBiquadFilter() { const node = { frequency: param(), connect() {} }; filters.push(node); return node; }
    createBufferSource() {
      const source = {
        playbackRate: param(), connect() {},
        start() { this.started = true; if (!this.buffer.silent) sources.push(this); },
        stop() { this.stopped = true; }
      };
      return source;
    }
    decodeAudioData(data) {
      decoded.push(data.note);
      if (failFlac && data.note.endsWith('.flac')) return Promise.reject(new Error('unsupported FLAC'));
      return Promise.resolve(sampleBuffer || {
        duration: 3, sampleRate: 100, length: 300, numberOfChannels: 1,
        note: data.note, getChannelData: () => new Float32Array(300).fill(0.02)
      });
    }
  }
  const status = { textContent: '' };
  const document = {
    hidden: false,
    querySelector: selector => selector === '#audio-status' ? status : instrument,
    querySelectorAll: () => holes,
    addEventListener: (type, handler) => { documentListeners[type] = handler; }
  };
  const context = {
    document,
    window: {
      AudioContext: legacyAudio ? undefined : AudioContext,
      webkitAudioContext: legacyAudio ? AudioContext : undefined,
      matchMedia: () => ({ matches: portrait }),
      addEventListener: (type, handler) => { windowListeners[type] = handler; }
    },
    navigator: { audioSession },
    performance,
    setTimeout: callback => { timers.push(callback); },
    fetch: url => {
      requests.push(url);
      const response = fetchSample ? fetchSample(url) : Promise.resolve({ ok: true });
      return response.then(result => ({
        ...result,
        arrayBuffer: async () => ({ slice: () => ({ note: url }) })
      }));
    },
    console: { error: (...args) => errors.push(args), warn: (...args) => errors.push(args) }
  };
  vm.runInNewContext(fs.readFileSync('app.js', 'utf8'), context);
  const send = (type, x, y, id = 1) => listeners[type]({ type, pointerId: id, clientX: x, clientY: y, preventDefault() {} });
  return { send, holes, requests, sources, gains, pans, filters, timers, convolvers, decoded, document, documentListeners, windowListeners, listeners, contexts, status, instrumentClasses, errors };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('touch unlocks the legacy audio context synchronously and selects playback mode', async () => {
  const audioSession = { type: 'auto' };
  const app = setup({ initialState: 'suspended', legacyAudio: true, audioSession });
  app.listeners.touchstart();
  assert.equal(audioSession.type, 'playback');
  assert.equal(app.contexts.length, 1);
  assert.equal(app.contexts[0].resumes, 1);
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  assert.ok(app.gains[2].gain.ramp > 1, 'quiet soundfont samples are amplified');
});

test('swipes select the correct notes and release their voices', async () => {
  const app = setup();
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  assert.ok(Math.abs(app.sources[0].playbackRate.value - 2 ** (-7 / 12)) < 0.00001);
  assert.ok(app.holes[0].active.has('active'));
  app.send('pointermove', 330, 40);
  await settle();
  assert.equal(app.sources[1].buffer.note, './samples/acoustic/7.flac');
  assert.ok(app.sources[0].stopped);
  app.send('pointermove', 330, 60);
  await settle();
  assert.equal(app.sources[2].buffer.note, './samples/acoustic/7.flac');
  assert.ok(Math.abs(app.sources[2].playbackRate.value - 2 ** (1.74 / 12)) < 0.00001);
  app.send('pointerup', 330, 60);
  assert.ok(app.sources[2].stopped);
  assert.ok(app.holes.every(hole => !hole.active.has('active')));
});

test('portrait gestures follow the rotated instrument and visible holes', async () => {
  const app = setup({ portrait: true });
  app.send('pointerdown', 50, 60);
  app.send('pointermove', 70, 60);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  app.send('pointermove', 70, 330);
  await settle();
  assert.equal(app.sources[1].buffer.note, './samples/acoustic/7.flac');
  assert.ok(app.holes[9].active.has('active'));
});

test('boundaries follow the visible holes and movement bends pitch', async () => {
  const app = setup();
  app.send('pointerdown', 77, 80);
  app.send('pointermove', 77, 70);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  app.send('pointermove', 77, 50);
  assert.ok(app.sources[0].playbackRate.target < 2 ** (-3 / 12));
  assert.ok(app.gains[2].gain.target > app.gains[2].gain.ramp);
  assert.ok(app.filters[0].frequency.target > app.filters[0].frequency.value);
});

test('touch primes both notes before a small swipe and uses a fast attack', async () => {
  const app = setup();
  app.send('pointerdown', 60, 60);
  await settle();
  assert.deepEqual(app.decoded, ['./samples/acoustic/1.flac']);
  app.send('pointermove', 60, 57);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  assert.equal(app.decoded.length, 1);
  assert.equal(app.gains[2].gain.rampTime, 0.018);
});

test('remaining notes are prepared in the background without repeated decoding', async () => {
  const app = setup();
  app.send('pointerdown', 60, 60);
  await settle();
  while (app.timers.length) {
    app.timers.shift()();
    await settle();
  }
  assert.equal(app.decoded.length, 7);
  assert.equal(new Set(app.decoded).size, 7);
  app.send('pointermove', 330, 50);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/7.flac');
  assert.equal(app.decoded.length, 7);
});

test('notes are placed across a stereo room without losing the dry signal', async () => {
  const app = setup();
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 50);
  await settle();
  app.send('pointermove', 330, 50);
  await settle();
  assert.ok(app.pans[0].pan.value < 0);
  assert.ok(app.pans[1].pan.value > 0);
  const room = app.convolvers[0].buffer;
  assert.equal(room.numberOfChannels, 2);
  assert.notDeepEqual(room.getChannelData(0), room.getChannelData(1));
  assert.equal(app.gains[0].gain.value, 0.8);
});

test('sustained samples loop at a matching waveform rather than a click', async () => {
  const data = new Float32Array(3000).fill(0.1);
  for (let offset = -8; offset < 8; offset++) {
    data[750 + offset] = data[2800 + offset] = offset / 20;
  }
  const app = setup({
    sampleBuffer: { duration: 3, sampleRate: 1000, length: 3000, numberOfChannels: 1, getChannelData: () => data }
  });
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.equal(app.sources[0].loopStart, 0.75);
  assert.equal(app.sources[0].loopEnd, 2.8);
});

test('all ten holes use Richter tuning in both directions', async () => {
  const blow = [[1,-7], [1,-3], [1,0], [2,1.84], [3,.81], [4,-.05], [5,1.86], [6,.82], [7,-.26], [7,4.74]];
  const draw = [[1,-5], [1,0], [2,.84], [3,-1.19], [3,1.81], [5,-1.14], [5,.86], [5,3.86], [6,1.82], [7,1.74]];
  for (let hole = 0; hole < 10; hole++) {
    const x = 60 + hole * 30;
    for (const [direction, [recording, semitones]] of [[-1, blow[hole]], [1, draw[hole]]]) {
      const app = setup();
      app.send('pointerdown', x, 50);
      app.send('pointermove', x, 50 + direction * 10);
      await settle();
      assert.equal(app.sources[0].buffer.note, `./samples/acoustic/${recording}.flac`);
      assert.ok(Math.abs(app.sources[0].playbackRate.value - 2 ** (semitones / 12)) < 0.00001);
      assert.ok(app.holes[hole].active.has('active'));
      app.send('pointerup', x, 50);
    }
  }
});

test('hiding the page stops all voices and invalidates pending samples', async () => {
  let resolveSample;
  const app = setup({
    fetchSample: url => url.endsWith('/3.flac')
      ? new Promise(resolve => { resolveSample = resolve; })
      : Promise.resolve({ ok: true })
  });
  app.send('pointerdown', 60, 60, 1);
  app.send('pointermove', 60, 40, 1);
  await settle();
  app.send('pointerdown', 180, 60, 2);
  app.send('pointermove', 180, 40, 2);
  app.document.hidden = true;
  app.documentListeners.visibilitychange();
  assert.ok(app.sources[0].stopped);
  assert.ok(app.holes.every(hole => !hole.active.has('active')));
  resolveSample({ ok: true });
  await settle();
  assert.equal(app.sources.length, 1);
});

test('a quick swipe still plays when its sample arrives after release', async () => {
  let resolveSample;
  const app = setup({
    fetchSample: url => url.endsWith('/1.flac') ? new Promise(resolve => { resolveSample = resolve; }) : Promise.resolve({ ok: true })
  });
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  app.send('pointerup', 60, 40);
  resolveSample({ ok: true });
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  assert.ok(app.sources[0].stopped);
});

test('hiding the page cancels a quick swipe waiting for a sample', async () => {
  let resolveSample;
  const app = setup({
    fetchSample: url => url.endsWith('/1.flac') ? new Promise(resolve => { resolveSample = resolve; }) : Promise.resolve({ ok: true })
  });
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  app.send('pointerup', 60, 40);
  app.document.hidden = true;
  app.documentListeners.visibilitychange();
  resolveSample({ ok: true });
  await settle();
  assert.equal(app.sources.length, 0);
});

test('cancelled gestures never play delayed samples', async () => {
  let resolveSample;
  const app = setup({
    fetchSample: url => url.endsWith('/1.flac') ? new Promise(resolve => { resolveSample = resolve; }) : Promise.resolve({ ok: true })
  });
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  app.send('pointercancel', 60, 40);
  resolveSample({ ok: true });
  await settle();
  assert.equal(app.sources.length, 0);
});

test('unsupported FLAC uses the tuned MP3 fallback', async () => {
  const app = setup({ failFlac: true });
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/A3.mp3');
  assert.equal(app.sources[0].playbackRate.value, 1);
});

test('sample failures are visible and the next gesture can retry', async () => {
  let attempts = 0;
  const app = setup({
    fetchSample: url => Promise.resolve((url.endsWith('/1.flac') || url.endsWith('/A3.mp3')) && ++attempts < 4
      ? { ok: false, status: 503 } : { ok: true })
  });
  await settle();
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.ok(app.instrumentClasses.has('audio-error'));
  assert.match(app.status.textContent, /volumen/);
  assert.ok(app.errors.length);
  app.send('pointerup', 60, 40);
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.equal(app.sources[0].buffer.note, './samples/acoustic/1.flac');
  assert.equal(app.instrumentClasses.has('audio-error'), false);
});
