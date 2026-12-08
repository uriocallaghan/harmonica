const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup({ portrait = false, initialState = 'running', legacyAudio = false, audioSession, worklet = true, failModule = 0, controller = null } = {}) {
  const listeners = {};
  const windowListeners = {};
  const documentListeners = {};
  const contexts = [];
  const nodes = [];
  const modules = [];
  const messages = [];
  const instrumentClasses = new Set();
  const errors = [];
  let moduleFailures = failModule;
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
  class AudioContext {
    constructor() {
      this.currentTime = 0; this.sampleRate = 100; this.state = initialState; this.destination = {};
      this.resumes = 0;
      this.audioWorklet = worklet ? {
        addModule: url => {
          modules.push(url);
          return moduleFailures-- > 0 ? Promise.reject(new Error('module failed')) : Promise.resolve();
        }
      } : undefined;
      contexts.push(this);
    }
    resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); }
    createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, connect() {} }; }
    createGain() { return { gain: {}, connect() {} }; }
    createBuffer(channels, length) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, getChannelData: index => data[index] };
    }
    createConvolver() { return { connect() {} }; }
    createBufferSource() { return { connect() {}, start() {} }; }
  }
  class AudioWorkletNode {
    constructor(context, name, options) {
      this.name = name; this.options = options; this.connected = [];
      this.port = { postMessage: message => messages.push(message) };
      nodes.push(this);
    }
    connect(node) { this.connected.push(node); }
  }
  const status = { textContent: '' };
  const serviceWorkerListeners = {};
  const reloads = [];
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
      AudioWorkletNode: worklet ? AudioWorkletNode : undefined,
      matchMedia: () => ({ matches: portrait }),
      location: { reload: () => reloads.push(1) },
      addEventListener: (type, handler) => { windowListeners[type] = handler; }
    },
    navigator: {
      audioSession,
      serviceWorker: {
        controller,
        register: () => Promise.resolve(),
        addEventListener: (type, handler) => { serviceWorkerListeners[type] = handler; }
      }
    },
    console: { error: (...args) => errors.push(args), warn: (...args) => errors.push(args) }
  };
  vm.runInNewContext(fs.readFileSync('app.js', 'utf8'), context);
  const send = (type, x, y, id = 1) => listeners[type]({ type, pointerId: id, clientX: x, clientY: y, preventDefault() {} });
  const sounding = () => {
    const live = new Map();
    for (const message of messages) {
      if (message.type === 'on') live.set(message.key, message);
      if (message.type === 'off') live.delete(message.key);
      if (message.type === 'stop') live.clear();
    }
    return [...live.values()];
  };
  return { send, holes, contexts, nodes, modules, messages, sounding, document, documentListeners, windowListeners, listeners, status, instrumentClasses, errors, serviceWorkerListeners, reloads };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const hz = midi => 440 * 2 ** ((midi - 69) / 12);
const A3 = hz(57), B3 = hz(59), Db4 = hz(61), A6 = hz(93), Gb6 = hz(90);

function heard(app, frequencies) {
  const live = app.sounding().map(message => message.frequency).sort((a, b) => a - b);
  assert.deepEqual(live.map(f => f.toFixed(3)), [...frequencies].sort((a, b) => a - b).map(f => f.toFixed(3)));
}

test('the reed engine loads as soon as the page opens, before any touch', async () => {
  const app = setup({ initialState: 'suspended' });
  assert.equal(app.contexts.length, 1);
  assert.deepEqual(app.modules, ['./reed-processor.js']);
  await settle();
  assert.equal(app.nodes[0].name, 'harmonica');
  assert.deepEqual([...app.nodes[0].options.outputChannelCount], [2]);
  assert.equal(app.nodes[0].connected.length, 1);
  assert.equal(app.contexts[0].resumes, 0);
});

test('the first touch only unlocks audio and plays at once', async () => {
  const audioSession = { type: 'auto' };
  const app = setup({ initialState: 'suspended', legacyAudio: true, audioSession });
  await settle();
  app.send('pointerdown', 60, 40);
  assert.equal(audioSession.type, 'playback');
  assert.equal(app.contexts.length, 1);
  assert.equal(app.contexts[0].resumes, 1);
  assert.equal(app.modules.length, 1);
  await settle();
  heard(app, [A3]);
});

test('notes sent before the engine is ready arrive in order once it is', async () => {
  const app = setup();
  app.send('pointerdown', 60, 40);
  app.send('pointerup', 60, 40);
  assert.equal(app.messages.length, 0);
  await settle();
  assert.deepEqual(app.messages.map(message => message.type), ['on', 'off']);
  heard(app, []);
});

test('a touch plays at once: top half blows, bottom half draws', async () => {
  const app = setup();
  app.send('pointerdown', 60, 30);
  await settle();
  heard(app, [A3]);
  assert.ok(app.holes[0].active.has('blow'));
  assert.ok(!app.holes[0].active.has('draw'));
  app.send('pointerup', 60, 30);
  await settle();
  heard(app, []);
  app.send('pointerdown', 60, 70);
  await settle();
  heard(app, [B3]);
  assert.ok(app.holes[0].active.has('draw'));
});

test('sliding changes holes and crossing the middle switches blow and draw', async () => {
  const app = setup();
  app.send('pointerdown', 60, 40);
  app.send('pointermove', 330, 40);
  await settle();
  heard(app, [A6]);
  app.send('pointermove', 330, 60);
  await settle();
  heard(app, [Gb6]);
  app.send('pointerup', 330, 60);
  await settle();
  heard(app, []);
  assert.ok(app.holes.every(hole => !hole.active.has('active')));
});

test('moving inside a half keeps the same reed and shapes its breath', async () => {
  const app = setup();
  app.send('pointerdown', 77, 45);
  app.send('pointermove', 79, 25);
  app.send('pointermove', 78, 5);
  await settle();
  heard(app, [Db4]);
  assert.equal(app.messages.filter(message => message.type === 'on').length, 1);
  const macros = app.messages.map(message => message.macro);
  assert.ok(Math.abs(macros[0] - 0.1) < 1e-9);
  assert.ok(Math.abs(macros[1] - 0.5) < 1e-9);
  assert.ok(Math.abs(macros[2] - 0.9) < 1e-9);
  assert.deepEqual(app.messages.slice(1).map(message => message.type), ['set', 'set']);
  assert.equal(app.messages[1].key, app.messages[0].key);
});

test('the breath macro grows from the hole numbers toward the outer edges', async () => {
  const app = setup();
  app.send('pointerdown', 60, 48, 1);
  app.send('pointerdown', 120, 2, 2);
  app.send('pointerdown', 180, 52, 3);
  app.send('pointerdown', 240, 98, 4);
  await settle();
  const on = app.messages.filter(message => message.type === 'on');
  assert.deepEqual(on.map(message => message.draw), [false, false, true, true]);
  assert.ok(on[0].macro < 0.1 && on[1].macro > 0.9);
  assert.ok(on[2].macro < 0.1 && on[3].macro > 0.9);
});

test('each breath also reaches the partner reed and the holes beside the lips', async () => {
  const app = setup();
  const hz = midi => 440 * 2 ** ((midi - 69) / 12);
  const close = (a, b) => Math.abs(a - b) < 0.01;
  app.send('pointerdown', 150, 20, 1);
  await settle();
  let on = app.messages.filter(message => message.type === 'on');
  // Hole 4 blow is A4; its draw reed is B4; the holes beside it blow E4 and C#5.
  assert.ok(close(on[0].frequency, hz(69)) && close(on[0].opposite, hz(71)));
  assert.deepEqual(Array.from(on[0].neighbours, reed => Math.round(reed.frequency)), [Math.round(hz(64)), Math.round(hz(73))]);
  assert.ok(on[0].neighbours.every(reed => reed.opposite > 0 && Number.isFinite(reed.pan)));
  assert.ok(on[0].neighbours[0].pan < on[0].pan && on[0].neighbours[1].pan > on[0].pan);
  // A second finger on the next hole leaves the first finger's hole to it.
  app.send('pointerdown', 180, 20, 2);
  await settle();
  on = app.messages.filter(message => message.type === 'on');
  assert.deepEqual(Array.from(on[1].neighbours, reed => Math.round(reed.frequency)), [Math.round(hz(76))]);
  // The end holes have one neighbour; drawing leaks into draw reeds.
  app.send('pointerdown', 60, 80, 3);
  await settle();
  on = app.messages.filter(message => message.type === 'on');
  assert.ok(close(on[2].frequency, hz(59)) && close(on[2].opposite, hz(57)));
  assert.deepEqual(Array.from(on[2].neighbours, reed => Math.round(reed.frequency)), [Math.round(hz(64))]);
});

test('a new version reloads only once no finger is on the instrument', async () => {
  const app = setup({ controller: {} });
  app.send('pointerdown', 60, 40);
  app.serviceWorkerListeners.controllerchange();
  assert.equal(app.reloads.length, 0);
  app.send('pointerup', 60, 40);
  assert.equal(app.reloads.length, 1);
});

test('the first install does not reload the page', async () => {
  const app = setup();
  app.serviceWorkerListeners.controllerchange();
  assert.equal(app.reloads.length, 0);
});

test('two fingers sound two reeds at once', async () => {
  const app = setup();
  app.send('pointerdown', 60, 30, 1);
  app.send('pointerdown', 330, 70, 2);
  await settle();
  heard(app, [A3, Gb6]);
  assert.ok(app.holes[0].active.has('blow'));
  assert.ok(app.holes[9].active.has('draw'));
  app.send('pointerup', 60, 30, 1);
  await settle();
  heard(app, [Gb6]);
  assert.ok(!app.holes[0].active.has('active'));
});

test('portrait touches follow the rotated instrument and visible holes', async () => {
  const app = setup({ portrait: true });
  app.send('pointerdown', 70, 60);
  await settle();
  heard(app, [A3]);
  app.send('pointermove', 70, 330);
  await settle();
  heard(app, [A6]);
  assert.ok(app.holes[9].active.has('blow'));
  app.send('pointermove', 30, 330);
  await settle();
  heard(app, [Gb6]);
});

test('all ten holes use Richter tuning in both directions', async () => {
  const blow = [57, 61, 64, 69, 73, 76, 81, 85, 88, 93];
  const draw = [59, 64, 68, 71, 74, 78, 80, 83, 86, 90];
  for (let hole = 0; hole < 10; hole++) {
    const x = 60 + hole * 30;
    for (const [y, note, half] of [[25, blow[hole], 'blow'], [75, draw[hole], 'draw']]) {
      const app = setup();
      app.send('pointerdown', x, y);
      await settle();
      heard(app, [hz(note)]);
      assert.ok(app.holes[hole].active.has(half), `${hole + 1} ${half}`);
    }
  }
});

test('reeds are spread across the stereo field by hole', async () => {
  const app = setup();
  app.send('pointerdown', 60, 40, 1);
  app.send('pointerdown', 330, 40, 2);
  await settle();
  const [low, high] = app.sounding();
  assert.ok(low.pan < 0);
  assert.ok(high.pan > 0);
});

test('hiding the page silences every reed', async () => {
  const app = setup();
  app.send('pointerdown', 60, 40, 1);
  app.send('pointerdown', 180, 40, 2);
  app.document.hidden = true;
  app.documentListeners.visibilitychange();
  await settle();
  heard(app, []);
  assert.equal(app.messages.at(-1).type, 'stop');
  assert.ok(app.holes.every(hole => !hole.active.has('active')));
});

test('an engine failure is visible and the next touch retries', async () => {
  const app = setup({ failModule: 1 });
  app.send('pointerdown', 60, 40);
  await settle();
  await settle();
  assert.ok(app.instrumentClasses.has('audio-error'));
  assert.match(app.status.textContent, /volumen/);
  assert.ok(app.errors.length);
  app.send('pointerup', 60, 40);
  app.send('pointerdown', 60, 40);
  await settle();
  assert.equal(app.modules.length, 2);
  heard(app, [A3]);
  assert.equal(app.instrumentClasses.has('audio-error'), false);
});

test('browsers without AudioWorklet report that sound is unavailable', async () => {
  const app = setup({ worklet: false });
  app.send('pointerdown', 60, 40);
  await settle();
  assert.ok(app.instrumentClasses.has('audio-error'));
  assert.equal(app.messages.length, 0);
});
