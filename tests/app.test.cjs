const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup({ portrait = false, fetchSample, sampleBuffer } = {}) {
  const listeners = {};
  const windowListeners = {};
  const documentListeners = {};
  const requests = [];
  const sources = [];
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
    addEventListener: (type, handler) => { listeners[type] = handler; },
    setPointerCapture() {},
    getBoundingClientRect: () => portrait
      ? { left: 0, right: 100, top: 40, width: 100, height: 300 }
      : { left: 40, right: 340, top: 0, width: 300, height: 100 }
  };
  const param = () => ({
    value: 0, setTargetAtTime(value) { this.target = value; }, cancelScheduledValues() {},
    setValueAtTime() {}, linearRampToValueAtTime() {}
  });
  class AudioContext {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, connect() {} }; }
    createGain() { return { gain: param(), connect() {} }; }
    createBufferSource() {
      const source = { playbackRate: param(), connect() {}, start() { this.started = true; }, stop() { this.stopped = true; } };
      sources.push(source);
      return source;
    }
    decodeAudioData() {
      return Promise.resolve(sampleBuffer || {
        duration: 3, sampleRate: 100, length: 300, numberOfChannels: 1,
        getChannelData: () => new Float32Array(300)
      });
    }
  }
  const document = {
    hidden: false,
    querySelector: () => instrument,
    querySelectorAll: () => holes,
    addEventListener: (type, handler) => { documentListeners[type] = handler; }
  };
  const context = {
    document,
    window: {
      matchMedia: () => ({ matches: portrait }),
      addEventListener: (type, handler) => { windowListeners[type] = handler; }
    },
    navigator: {},
    AudioContext,
    fetch: url => {
      requests.push(url);
      return fetchSample ? fetchSample(url) : Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
    },
    console
  };
  vm.runInNewContext(fs.readFileSync('app.js', 'utf8'), context);
  const send = (type, x, y, id = 1) => listeners[type]({ pointerId: id, clientX: x, clientY: y, preventDefault() {} });
  return { send, holes, requests, sources, document, documentListeners, windowListeners };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('swipes select the correct notes and release their voices', async () => {
  const app = setup();
  app.send('pointerdown', 60, 60);
  app.send('pointermove', 60, 40);
  await settle();
  assert.equal(app.requests[0], './samples/A3.mp3');
  assert.ok(app.holes[0].active.has('active'));
  app.send('pointermove', 330, 40);
  await settle();
  assert.equal(app.requests[1], './samples/A6.mp3');
  assert.ok(app.sources[0].stopped);
  app.send('pointermove', 330, 60);
  await settle();
  assert.equal(app.requests[2], './samples/Gb6.mp3');
  app.send('pointerup', 330, 60);
  assert.ok(app.sources[2].stopped);
  assert.ok(app.holes.every(hole => !hole.active.has('active')));
});

test('portrait gestures follow the rotated instrument and visible holes', async () => {
  const app = setup({ portrait: true });
  app.send('pointerdown', 50, 60);
  app.send('pointermove', 70, 60);
  await settle();
  assert.equal(app.requests[0], './samples/A3.mp3');
  app.send('pointermove', 70, 330);
  await settle();
  assert.equal(app.requests[1], './samples/A6.mp3');
  assert.ok(app.holes[9].active.has('active'));
});

test('boundaries follow the visible holes and movement bends pitch', async () => {
  const app = setup();
  app.send('pointerdown', 77, 80);
  app.send('pointermove', 77, 70);
  await settle();
  assert.equal(app.requests[0], './samples/Db4.mp3');
  app.send('pointermove', 77, 50);
  assert.ok(app.sources[0].playbackRate.target < 1);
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
  const blow = ['A3', 'Db4', 'E4', 'A4', 'Db5', 'E5', 'A5', 'Db6', 'E6', 'A6'];
  const draw = ['B3', 'E4', 'Ab4', 'B4', 'D5', 'Gb5', 'Ab5', 'B5', 'D6', 'Gb6'];
  for (let hole = 0; hole < 10; hole++) {
    const x = 60 + hole * 30;
    for (const [direction, note] of [[-1, blow[hole]], [1, draw[hole]]]) {
      const app = setup();
      app.send('pointerdown', x, 50);
      app.send('pointermove', x, 50 + direction * 10);
      await settle();
      assert.equal(app.requests[0], `./samples/${note}.mp3`, `${hole + 1}: ${note}`);
      assert.ok(app.holes[hole].active.has('active'));
      app.send('pointerup', x, 50);
    }
  }
});

test('hiding the page stops all voices and invalidates pending samples', async () => {
  let resolveSample;
  const app = setup({
    fetchSample: url => url.includes('A3')
      ? Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) })
      : new Promise(resolve => { resolveSample = resolve; })
  });
  app.send('pointerdown', 60, 60, 1);
  app.send('pointermove', 60, 40, 1);
  await settle();
  app.send('pointerdown', 90, 60, 2);
  app.send('pointermove', 90, 40, 2);
  app.document.hidden = true;
  app.documentListeners.visibilitychange();
  assert.ok(app.sources[0].stopped);
  assert.ok(app.holes.every(hole => !hole.active.has('active')));
  resolveSample({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  await settle();
  assert.equal(app.sources.length, 1);
});
