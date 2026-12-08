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

function harmonic(signal, frequency) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < signal.length; i++) {
    const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / signal.length);
    const phase = 2 * Math.PI * frequency * i / RATE;
    re += window * signal[i] * Math.cos(phase);
    im += window * signal[i] * Math.sin(phase);
  }
  return Math.hypot(re, im);
}

test('every reed self-oscillates in tune, speaks like a tongued attack and stays bounded', () => {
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
    assert.ok(peak(left, 0, RATE * 0.01) > 0.02 * steady, `${midi}: heard within 10 ms`);
    assert.ok(peak(left, 0, RATE * 0.003) < 0.5 * steady, `${midi}: the reed takes a few cycles to build up`);
    assert.ok(peak(left, 0, RATE * 0.04) > 0.75 * steady, `${midi}: full tone within 40 ms`);
  }
});

test('the tone is rich in harmonics with breath noise between them', () => {
  const frequency = hz(69);
  const reed = engine();
  reed.send({ type: 'on', key: 'a', frequency, pan: 0 });
  const { left } = reed.render(0.5);
  const steady = left.slice(left.length - 16384);
  const f0 = pitch(left, frequency);
  const fundamental = harmonic(steady, f0);
  for (let k = 2; k <= 6; k++) {
    const level = 20 * Math.log10(harmonic(steady, k * f0) / fundamental);
    assert.ok(level > -15, `harmonic ${k}: ${level.toFixed(1)} dB`);
  }
  const between = 20 * Math.log10(harmonic(steady, 6.5 * f0) / fundamental);
  assert.ok(between > -70 && between < -20, `noise between harmonics: ${between.toFixed(1)} dB`);
});

test('the breath keeps the pitch and loudness alive, like a player', () => {
  const frequency = hz(69);
  const reed = engine();
  reed.send({ type: 'on', key: 'a', frequency, pan: 0 });
  const { left } = reed.render(1.2);
  const pitches = [];
  const levels = [];
  for (let start = RATE * 0.2; start + 8192 <= left.length; start += RATE * 0.1) {
    const window = left.slice(start, start + 8192);
    pitches.push(1200 * Math.log2(pitch(window, frequency) / frequency));
    levels.push(peak(window));
  }
  const spread = values => Math.max(...values) - Math.min(...values);
  assert.ok(spread(pitches) > 0.2 && spread(pitches) < 10, `pitch wanders ${spread(pitches).toFixed(2)} cents`);
  assert.ok(spread(levels) / Math.max(...levels) > 0.01, 'loudness wanders');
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

const rms = (signal, from = 0, to = signal.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += signal[i] * signal[i];
  return Math.sqrt(sum / (to - from));
};

function brightness(signal, frequency) {
  let upper = 0;
  for (let n = 3; n <= 8; n++) upper += harmonic(signal, frequency * n) ** 2;
  return Math.sqrt(upper) / harmonic(signal, frequency);
}

test('the finger position shapes the breath: towards the edge is louder and brighter, still in tune', () => {
  for (const midi of [57, 69, 86]) {
    const frequency = hz(midi);
    const sound = macro => {
      const reed = engine();
      reed.send({ type: 'on', key: 'a', frequency, pan: 0, macro });
      return reed.render(0.5).left.slice(RATE * 0.25);
    };
    const soft = sound(0);
    const hard = sound(1);
    assert.ok(rms(hard) > 1.3 * rms(soft), `${midi}: louder ${rms(hard) / rms(soft)}`);
    assert.ok(brightness(hard, frequency) > 1.1 * brightness(soft, frequency), `${midi}: brighter`);
    for (const signal of [soft, hard]) {
      const cents = 1200 * Math.log2(pitch(signal, frequency) / frequency);
      assert.ok(Math.abs(cents) < 8, `${midi}: ${cents.toFixed(1)} cents`);
    }
  }
});

test('moving the finger reshapes the same breath without restarting the reed', () => {
  const reed = engine();
  reed.send({ type: 'on', key: 'a', frequency: hz(69), pan: 0, macro: 0 });
  const before = reed.render(0.4).left;
  reed.send({ type: 'set', key: 'a', macro: 1 });
  const after = reed.render(0.4).left;
  assert.equal(reed.processor.reeds.size, 1);
  assert.ok(rms(after, RATE * 0.2) > 1.3 * rms(before, RATE * 0.2));
  assert.ok(peak(after, 0, RATE * 0.01) > 0.5 * peak(before, RATE * 0.3), 'no gap while reshaping');
  reed.send({ type: 'set', key: 'missing', macro: 0.5 });
  reed.send({ type: 'set', key: 'a', macro: Number.NaN });
  assert.ok(reed.render(0.1).left.every(Number.isFinite));
});

test('every breath sounds a little different', () => {
  const reed = engine();
  const breaths = [];
  for (let i = 0; i < 4; i++) {
    reed.send({ type: 'on', key: 'a', frequency: hz(69), pan: 0, macro: 0.5 });
    breaths.push(reed.render(0.4).left.slice(RATE * 0.2));
    reed.send({ type: 'off', key: 'a' });
    reed.render(0.2);
  }
  const levels = breaths.map(signal => rms(signal));
  const spread = (Math.max(...levels) - Math.min(...levels)) / Math.min(...levels);
  assert.ok(spread > 0.01 && spread < 0.5, `level spread ${spread}`);
  for (const signal of breaths) {
    const cents = 1200 * Math.log2(pitch(signal, hz(69)) / hz(69));
    assert.ok(Math.abs(cents) < 8, `${cents.toFixed(1)} cents`);
  }
});

const BLOW = [57, 61, 64, 69, 73, 76, 81, 85, 88, 93];
const DRAW = [59, 64, 68, 71, 74, 78, 80, 83, 86, 90];
const reedOf = (hole, notes = BLOW, other = DRAW) => ({ frequency: hz(notes[hole]), opposite: hz(other[hole]), pan: (hole / 9 - 0.5) * 0.5 });

test('a strong breath leaks into the holes beside the lips; a soft one stays a single note', () => {
  const reed = engine();
  const chord = macro => {
    let sounding = 0;
    for (let breath = 0; breath < 6; breath++) {
      reed.send({ type: 'on', key: 'a', ...reedOf(3), macro, neighbours: [reedOf(2), reedOf(4)] });
      const left = reed.render(0.5).left.slice(RATE * 0.3);
      reed.send({ type: 'off', key: 'a' });
      reed.render(0.1);
      const main = harmonic(left, hz(69));
      for (const midi of [64, 73]) if (harmonic(left, hz(midi)) > main * 0.03) sounding++;
      const cents = 1200 * Math.log2(pitch(left, hz(69)) / hz(69));
      assert.ok(Math.abs(cents) < 10, `${cents.toFixed(1)} cents`);
      assert.ok(left.every(Number.isFinite));
    }
    return sounding / 12;
  };
  const soft = chord(0);
  const strong = chord(1);
  assert.ok(soft < 0.35, `soft breath brings in ${soft} of the neighbours`);
  assert.ok(strong > 0.8, `strong breath brings in ${strong} of the neighbours`);
  assert.equal(reed.render(1).left.length, RATE);
  assert.equal(reed.processor.reeds.size, 0, 'the whole voice is freed');
});

test('the partner reed of the hole colours the tone without detuning it', () => {
  for (const hole of [0, 3, 8]) {
    const plain = engine();
    plain.send({ type: 'on', key: 'a', frequency: hz(BLOW[hole]), pan: 0, macro: 0.5 });
    const alone = plain.render(0.5).left.slice(RATE * 0.25);
    const both = engine();
    both.send({ type: 'on', key: 'a', ...reedOf(hole), macro: 0.5 });
    const paired = both.render(0.5).left.slice(RATE * 0.25);
    const cents = 1200 * Math.log2(pitch(paired, hz(BLOW[hole])) / hz(BLOW[hole]));
    assert.ok(Math.abs(cents) < 8, `${hole + 1}: ${cents.toFixed(1)} cents`);
    assert.ok(Math.abs(20 * Math.log10(rms(paired) / rms(alone))) < 3, `${hole + 1}: level`);
    assert.ok(paired.some((value, i) => Math.abs(value - alone[i]) > 1e-3), `${hole + 1}: it moves`);
  }
});

test('the reed stays in tune from a breath just over its threshold to a hard blow', () => {
  for (const midi of [57, 69, 81, 93]) {
    for (const [macro, leak] of [[0, 0.7], [0, 1], [0.5, 1], [1, 1]]) {
      const reed = engine();
      reed.send({ type: 'on', key: 'a', frequency: hz(midi), pan: 0, macro, leak });
      const left = reed.render(0.6).left.slice(RATE * 0.3);
      const cents = 1200 * Math.log2(pitch(left, hz(midi)) / hz(midi));
      assert.ok(Math.abs(cents) < 12, `${midi} macro ${macro} leak ${leak}: ${cents.toFixed(1)} cents`);
    }
  }
});
