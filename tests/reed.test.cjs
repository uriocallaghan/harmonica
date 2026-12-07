const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const RATE = 48000;
const NOTES = [57, 59, 61, 64, 68, 69, 71, 73, 74, 76, 78, 80, 81, 83, 85, 86, 88, 90, 93];
const hz = midi => 440 * 2 ** ((midi - 69) / 12);

function engine() {
  let Processor;
  const context = {
    sampleRate: RATE, currentFrame: 0,
    registerProcessor: (name, processor) => { assert.equal(name, 'harmonica'); Processor = processor; },
    AudioWorkletProcessor: class { constructor() { this.port = {}; } }
  };
  vm.runInNewContext(fs.readFileSync('reed-processor.js', 'utf8'), context);
  const processor = new Processor();
  return {
    processor,
    send: data => processor.port.onmessage({ data }),
    render(seconds) {
      const blocks = Math.round(seconds * RATE / 128);
      const left = new Float32Array(blocks * 128);
      const right = new Float32Array(blocks * 128);
      for (let block = 0; block < blocks; block++) {
        const l = new Float32Array(128);
        const r = new Float32Array(128);
        assert.equal(processor.process([], [[l, r]]), true);
        left.set(l, block * 128);
        right.set(r, block * 128);
        context.currentFrame += 128;
      }
      return { left, right };
    }
  };
}

function pitch(signal, expected) {
  const n = 8192;
  const segment = signal.slice(signal.length - n);
  const correlation = lag => {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += segment[i] * segment[i + lag];
    return sum;
  };
  let best = -Infinity;
  let bestLag = 0;
  for (let lag = Math.floor(RATE / expected / 1.2); lag <= Math.ceil(RATE / expected * 1.2); lag++) {
    const value = correlation(lag);
    if (value > best) { best = value; bestLag = lag; }
  }
  const a = correlation(bestLag - 1);
  const b = correlation(bestLag);
  const c = correlation(bestLag + 1);
  return RATE / (bestLag + 0.5 * (a - c) / (a - 2 * b + c));
}

const peak = (signal, from = 0, to = signal.length) => {
  let value = 0;
  for (let i = from; i < to; i++) value = Math.max(value, Math.abs(signal[i]));
  return value;
};

test('every reed self-oscillates in tune, speaks at once and stays bounded', () => {
  for (const midi of NOTES) {
    const frequency = hz(midi);
    const reed = engine();
    reed.send({ type: 'on', key: 'a', frequency, pan: 0 });
    const { left } = reed.render(0.3);
    const steady = peak(left, left.length / 2);
    assert.ok(steady > 0.1 && steady < 1, `${midi}: level ${steady}`);
    assert.ok(left.every(Number.isFinite), `${midi}: finite output`);
    const cents = 1200 * Math.log2(pitch(left, frequency) / frequency);
    assert.ok(Math.abs(cents) < 5, `${midi}: ${cents.toFixed(1)} cents`);
    assert.ok(peak(left, 0, RATE * 0.012) > 0.8 * steady, `${midi}: speaks within 12 ms`);
  }
});

test('released reeds ring down briefly and are then removed', () => {
  for (const midi of [57, 69, 93]) {
    const reed = engine();
    reed.send({ type: 'on', key: 'a', frequency: hz(midi), pan: 0 });
    reed.render(0.2);
    reed.send({ type: 'off', key: 'a' });
    const { left } = reed.render(1.5);
    assert.ok(peak(left, RATE * 0.25, RATE * 0.3) < 0.01, `${midi}: decays`);
    assert.equal(reed.processor.reeds.size, 0, `${midi}: voice freed`);
  }
});

test('the pitch comes from the reed, not from a fixed waveform', () => {
  const reed = engine();
  reed.send({ type: 'on', key: 'a', frequency: hz(69), pan: 0 });
  const { left } = reed.render(0.3);
  const steady = left.slice(left.length / 2);
  const period = Math.round(RATE / hz(69));
  let differences = 0;
  for (let i = 0; i + period * 50 < steady.length; i += 97) {
    differences = Math.max(differences, Math.abs(steady[i] - steady[i + period * 50]));
  }
  assert.ok(differences > 1e-4, 'breath turbulence keeps every cycle slightly different');
});

test('several reeds sound together and pan by hole', () => {
  const reed = engine();
  reed.send({ type: 'on', key: 'low', frequency: hz(57), pan: -0.25 });
  reed.send({ type: 'on', key: 'high', frequency: hz(93), pan: 0.25 });
  reed.send({ type: 'on', key: 'mid', frequency: hz(73), pan: 0 });
  const { left, right } = reed.render(0.3);
  assert.equal(reed.processor.reeds.size, 3);
  assert.ok(left.every(Number.isFinite) && right.every(Number.isFinite));
  assert.ok(peak(left) < 1.5 && peak(right) < 1.5);
  const only = engine();
  only.send({ type: 'on', key: 'low', frequency: hz(57), pan: -0.25 });
  const panned = only.render(0.2);
  assert.ok(peak(panned.left) > peak(panned.right));
});

test('stop releases every reed', () => {
  const reed = engine();
  reed.send({ type: 'on', key: 'a', frequency: hz(57), pan: 0 });
  reed.send({ type: 'on', key: 'b', frequency: hz(64), pan: 0 });
  reed.render(0.1);
  reed.send({ type: 'stop' });
  reed.render(1.5);
  assert.equal(reed.processor.reeds.size, 0);
});
