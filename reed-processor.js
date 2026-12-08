// Physical model of a harmonica, run sample by sample in an AudioWorklet.
//
// Every sounding note is one free reed and the air around it, from the
// player's lungs to the air outside the cover plates:
//
//   lungs ─ vocal tract ─ lips ─ comb chamber ─ reed slot ─ outside air
//
// * The player. Every breath is a little different: its strength, how fast it
//   builds up, the small swell of a tongued attack and the shape of the mouth
//   change from note to note, and the breath keeps wandering while it lasts.
//   A macro (0 to 1, from where the finger touches) goes from a soft, airy
//   breath to a strong, tongued one; it can change while the note sounds.
// * The vocal tract is a lossy tube (a digital waveguide) between the lungs
//   and the lips. It loads the reed the way a player's mouth does.
// * Air goes through the lips into the comb chamber (Bernoulli flow through
//   an orifice); the air in the chamber is compressible.
// * The reed is a cantilever, gapped about a millimetre above its plate and
//   bent along its length in its first bending mode. It swings through its
//   slot and the air escapes along its sides and tip wherever it is out of
//   the slot, above the plate or beyond it. The opening for every tip
//   position is integrated along the reed once, into a table.
// * The flow through the slot is unsteady Bernoulli flow: the air in the slot
//   has mass. The chamber pressure and the slot flow are solved together,
//   implicitly, so the stiff system stays stable.
// * The sound outside is the time derivative of the air pushed out, by the
//   slot flow and by the swinging reed itself, plus the turbulent noise of the
//   jet, which pulses with every cycle. The cover plates and the hands soften
//   the highest frequencies, less so when the player blows hard.
//
// The geometry was fitted against recordings of a real harmonica (harmonic
// profile, waveform shape, breath noise). Reed and chamber are scaled with
// pitch (mass per area as f^-2, chamber volume and slot length as f^-1) so
// every reed behaves the same in its own period, and the number of steps per
// cycle is the same for every reed. The vocal tract, the noise bands and the
// cover plates are fixed in hertz, so they colour every note differently.

const RHO = 1.2;               // kg/m^3, air
const C = 343;                 // m/s
const REF = 440;               // Hz, the reed the constants below describe
const OVERSAMPLE = 2;          // steps per sample at REF, more for higher reeds

// Reed, plate and chamber (at REF)
const MASS = 0.0445;           // kg/m^2, effective reed mass per area
const Q = 49.8;                // reed quality factor
const REED_LENGTH = 6.53e-3;   // m
const REED_WIDTH = 2.99e-3;    // m
const REST_GAP = 1.04e-3;      // m, tip set above the plate
const CURVE = 2.16;            // gap along the reed grows as (position / length)^CURVE
const PLATE = 0.897e-3;        // m, reed plate thickness
const CLEARANCE = 1.15e-5;     // m, gap between reed and slot walls
const SLOT_LENGTH = 6.76e-3;   // m, effective length of the air moving in the slot
const REED_AREA = 1.78e-5;     // m^2, air swept by the reed
const CHAMBER = 6.21e-7;       // m^3, comb chamber
const LIPS = 1.04e-5;          // m^2, effective opening from the mouth to the chamber
const TUNING = 1.0191;         // reed tuning that makes the coupled system sound in tune

// Player
const PRESSURE = 1480;         // Pa, ordinary playing pressure
const SOFT = 0.75;             // breath strength at macro 0, relative to PRESSURE
const HARD = 1.4;              // breath strength at macro 1
const SAG = 5;                 // cents a very soft breath sags below that trend; cancelled too
const DRIFT = 22;              // cents the bare model rises per e-fold of breath; cancelled
const ONSET_SOFT = 0.018;      // s, breath build-up of a soft, airy attack
const ONSET_HARD = 0.004;      // s, breath build-up of a tongued attack
const RELEASE = 0.015;         // s
const OPEN_SOFT = 0.75;        // part of the breath released at once, as the lips or tongue open
const OPEN_HARD = 0.85;
const OPENING_TIME = 0.0015;   // s
const PUFF = 0.2;              // largest swell of a tongued attack
const WANDER = 0.01;           // breath unsteadiness (standard deviation)
const SWELL = 0.025;           // slow swells of a long note (standard deviation)
const TURBULENCE = 0.04;       // fast pressure noise from the lips
const TURBULENCE_BAND = 1500;  // Hz
const TRACT_LENGTH = 0.19;     // m, lips to glottis
const TRACT_AREA = 1.5e-3;     // m^2, open throat
const GLOTTIS = 0.2;           // reflection at the glottis
const TRACT_LOSS = 3000;       // Hz, wall losses in the tract
const VARIATION = 0.06;        // how much one breath differs from the next

// Radiation
const JET_NOISE = 0.5;         // turbulent jet noise relative to the reed sound
const AIRY = 1.8;              // extra jet noise of a soft breath
const JET_LOW = 1200;          // Hz
const JET_HIGH = 9000;         // Hz
const COVER_SOFT = 5000;       // Hz, cover plates and cupped hands, soft breath
const COVER_HARD = 11000;      // Hz, strong breath
const LEVEL = 0.18;

// Slot opening against tip displacement, integrated along the bent reed.
const TABLE_LOW = -6e-3;
const TABLE_HIGH = 8e-3;
const TABLE_SIZE = 4096;
const TABLE_STEP = (TABLE_HIGH - TABLE_LOW) / (TABLE_SIZE - 1);
const OPENING = (() => {
  const beta = 1.8751;
  const sigma = 0.7341;
  const mode = xi => Math.cosh(beta * xi) - Math.cos(beta * xi) - sigma * (Math.sinh(beta * xi) - Math.sin(beta * xi));
  const points = 48;
  const shape = [];
  const rest = [];
  for (let i = 0; i < points; i++) {
    const xi = (i + 0.5) / points;
    shape.push(mode(xi) / mode(1));
    rest.push(REST_GAP * Math.pow(xi, CURVE));
  }
  const gap = height => CLEARANCE + Math.max(height, 0) + Math.max(-height - PLATE, 0);
  const table = new Float64Array(TABLE_SIZE);
  for (let k = 0; k < TABLE_SIZE; k++) {
    const x = TABLE_LOW + k * TABLE_STEP;
    let sides = 0;
    for (let i = 0; i < points; i++) sides += gap(rest[i] - x * shape[i]);
    table[k] = 2 * REED_LENGTH * sides / points + REED_WIDTH * gap(REST_GAP - x);
  }
  return table;
})();
const REST_OPENING = OPENING[Math.round(-TABLE_LOW / TABLE_STEP)];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.5;
}

class Filter {
  constructor(type, frequency, q, rate) {
    this.type = type;
    this.q = q;
    this.rate = rate;
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.tune(frequency);
  }

  tune(frequency) {
    const w = 2 * Math.PI * Math.min(frequency, this.rate * 0.45) / this.rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * this.q);
    const a0 = 1 + alpha;
    this.b0 = (this.type === 'low' ? 1 - cos : 1 + cos) / 2 / a0;
    this.b1 = (this.type === 'low' ? 1 - cos : -1 - cos) / a0;
    this.a1 = -2 * cos / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(x) {
    const y = this.b0 * (x + this.x2) + this.b1 * this.x1 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

class Reed {
  constructor(frequency, pan, options, rate, seed) {
    this.seed = seed >>> 0 || 1;
    const ratio = frequency / REF;
    this.omega = 2 * Math.PI * frequency * TUNING;
    this.rate = rate;
    this.steps = Math.max(OVERSAMPLE, Math.ceil(OVERSAMPLE * ratio));
    this.dt = 1 / (rate * this.steps);
    this.damping = this.omega / Q;
    this.inverseMass = ratio * ratio / MASS;
    this.stiffness = RHO * C * C * ratio / CHAMBER;
    this.inertance = RHO * SLOT_LENGTH / ratio;
    this.reedArea = REED_AREA / ratio;
    this.level = LEVEL / ratio;    // radiation grows with pitch; keep reeds equally loud
    this.left = Math.cos((pan + 1) * Math.PI / 4);
    this.right = Math.sin((pan + 1) * Math.PI / 4);

    // This breath: a little different every time.
    const macro = clamp(options.macro);
    this.strength = options.pressure || PRESSURE;
    this.character = 1 + VARIATION * this.gaussian();
    this.brightness = 1 + 1.5 * VARIATION * this.gaussian();
    this.breath = 0;
    this.attack = 1 - Math.exp(-1 / (lerp(ONSET_SOFT, ONSET_HARD, macro) * (1 + 3 * VARIATION * this.gaussian()) * rate));
    this.decay = 1 - Math.exp(-1 / (RELEASE * rate));
    this.open = lerp(OPEN_SOFT, OPEN_HARD, macro) * (1 + VARIATION * this.gaussian());
    this.opening = 1 - Math.exp(-1 / (OPENING_TIME * rate));
    this.puff = Math.max(0, PUFF * macro * (1 + 5 * VARIATION * this.gaussian()));
    this.puffDecay = Math.exp(-1 / ((0.08 + 0.08 * Math.abs(this.random())) * rate));
    this.puffLevel = 0;
    this.slow = this.gaussian();
    this.slower = this.gaussian();
    this.swell = this.gaussian();
    this.lips = 0;
    this.slowRate = 1 - Math.exp(-2 * Math.PI * 3 / rate);
    this.slowerRate = 1 - Math.exp(-2 * Math.PI * 0.6 / rate);
    this.swellRate = 1 - Math.exp(-2 * Math.PI * (0.25 + 0.2 * Math.abs(this.random())) / rate);
    // Input gains that give each slowly wandering noise a unit standard deviation.
    const unit = k => Math.sqrt(3 * (2 - k) / k);
    this.slowGain = unit(this.slowRate);
    this.slowerGain = unit(this.slowerRate);
    this.swellGain = unit(this.swellRate);
    this.lipsRate = 1 - Math.exp(-2 * Math.PI * TURBULENCE_BAND / rate);

    const mouth = TRACT_LENGTH * (1 + 1.5 * VARIATION * this.gaussian());
    const tract = Math.max(2, Math.round(2 * mouth / C * rate * this.steps));
    this.tract = new Float32Array(tract);
    this.tractIndex = 0;
    this.tractLoss = 0;
    this.tractLossRate = 1 - Math.exp(-2 * Math.PI * TRACT_LOSS / (rate * this.steps));
    this.impedance = RHO * C / TRACT_AREA;
    this.meanFlow = 0;
    this.meanRate = 1 - Math.exp(-2 * Math.PI * 20 / (rate * this.steps));
    this.supply = 2 * LIPS * LIPS / RHO;

    this.jetFlow = REST_OPENING * Math.sqrt(2 * PRESSURE / RHO);
    this.jetScale = JET_NOISE * this.jetFlow * 2 * Math.PI * frequency;
    this.jetLow = new Filter('high', JET_LOW, 0.7, rate);
    this.jetHigh = new Filter('low', JET_HIGH, 0.7, rate);
    this.cover = new Filter('low', COVER_HARD, 0.6, rate);
    this.dc = new Filter('high', 60, 0.7, rate);
    this.coverFrequency = 0;
    this.counter = 0;
    this.shape(macro);
    this.coverFrequency = this.coverTarget;
    this.cover.tune(this.coverFrequency);
    this.airiness = this.airyTarget;

    this.x = 0;
    this.v = 0;
    this.p = 0;
    this.flow = 0;
    this.volume = 0;
    this.playing = true;
    this.quiet = 0;
  }

  random() {
    this.seed ^= this.seed << 13;
    this.seed ^= this.seed >>> 17;
    this.seed ^= this.seed << 5;
    return (this.seed >>> 0) / 2147483648 - 1;
  }

  gaussian() {
    return (this.random() + this.random() + this.random()) / 1.5;
  }

  // Where the finger is: how strong, bright and airy this breath is.
  shape(macro) {
    macro = clamp(macro);
    this.target = this.strength * SOFT * Math.pow(HARD / SOFT, macro) * this.character;
    this.coverTarget = COVER_SOFT * Math.pow(COVER_HARD / COVER_SOFT, macro) * this.brightness;
    this.airyTarget = lerp(AIRY, 1, macro);
    // A real reed hardly changes pitch with breath strength; the bare model
    // rises a little, so the reed is retuned against the breath it gets.
    const cents = -DRIFT * Math.log(this.target / PRESSURE) + SAG * Math.pow(1 - macro, 3);
    const omega = this.omega * Math.pow(2, cents / 1200);
    this.omega2 = omega * omega;
  }

  release() {
    this.playing = false;
  }

  step() {
    if (this.playing) {
      this.breath += (this.target - this.breath) * this.attack + Math.max(0, this.open * this.target - this.breath) * this.opening;
      this.puffLevel += (this.puff - this.puffLevel) * this.attack;
      this.puff *= this.puffDecay;
    } else {
      this.breath -= this.breath * this.decay;
      this.puffLevel *= this.puffDecay;
    }
    if (++this.counter === 32) {
      this.counter = 0;
      this.coverFrequency += (this.coverTarget - this.coverFrequency) * 0.1;
      this.cover.tune(this.coverFrequency);
      this.airiness += (this.airyTarget - this.airiness) * 0.1;
    }
    const noise = this.random();
    this.slow += this.slowRate * (this.slowGain * this.random() - this.slow);
    this.slower += this.slowerRate * (this.slowerGain * this.random() - this.slower);
    this.swell += this.swellRate * (this.swellGain * this.random() - this.swell);
    this.lips += this.lipsRate * (1.7 * noise - this.lips);
    const lungs = this.breath * (1 + this.puffLevel + WANDER * (this.slow + this.slower) + SWELL * this.swell + TURBULENCE * this.lips);

    let x = this.x, v = this.v, p = this.p, flow = this.flow;
    const dt = this.dt;
    const step = dt * this.stiffness;
    const inertance = this.inertance / dt;
    const inverseMass = this.inverseMass, omega2 = this.omega2, damping = this.damping;
    const z = this.impedance, supply = this.supply, zs = supply * z, tract = this.tract, loss = this.tractLossRate;
    let index = this.tractIndex, lossy = this.tractLoss, mean = this.meanFlow;
    for (let k = this.steps; k > 0; k--) {
      // Lips: the flow from the mouth into the chamber, loaded by the vocal tract.
      const incoming = tract[index];
      const drive = lungs + 2 * incoming + z * mean - p;
      const magnitude = drive < 0 ? -drive : drive;
      const into = 2 * supply * drive / (zs + Math.sqrt(zs * zs + 4 * supply * magnitude));
      lossy += loss * (incoming - z * (into - mean) - lossy);
      tract[index] = GLOTTIS * lossy;
      if (++index === tract.length) index = 0;
      mean += this.meanRate * (into - mean);

      // Slot: how open it is where the reed is now.
      let t = (x - TABLE_LOW) / TABLE_STEP;
      if (t < 0) t = 0; else if (t > TABLE_SIZE - 1.001) t = TABLE_SIZE - 1.001;
      const i = t | 0;
      const open = OPENING[i] + (t - i) * (OPENING[i + 1] - OPENING[i]);

      // Chamber pressure and unsteady slot flow, solved together.
      const mass = inertance / open + step;
      const push = p + step * into + (mass - step) * flow;
      const size = push < 0 ? -push : push;
      flow = 2 * push / (mass + Math.sqrt(mass * mass + 2 * RHO * size / (open * open)));
      p += step * (into - flow);

      // Reed.
      v += dt * (p * inverseMass - omega2 * x - damping * v);
      x += dt * v;
    }
    this.x = x;
    this.v = v;
    this.p = p;
    this.flow = flow;
    this.tractIndex = index;
    this.tractLoss = lossy;
    this.meanFlow = mean;

    const volume = flow + this.reedArea * v;
    let sound = (volume - this.volume) * this.rate;
    this.volume = volume;
    const jet = flow / this.jetFlow * Math.sqrt(Math.abs(p) / PRESSURE);
    sound += this.airiness * this.jetScale * this.jetHigh.run(this.jetLow.run(noise * jet));
    const out = this.dc.run(this.cover.run(sound)) * this.level;

    // Once the breath is gone and nothing audible is left, the voice can go.
    if (!this.playing) {
      if (this.breath < 1e-3) this.breath = 0;
      this.quiet = this.breath < 1 && Math.abs(out) < 2e-4 ? this.quiet + 1 : 0;
    }
    return out;
  }

  get finished() {
    return this.quiet > 1024 || !Number.isFinite(this.x);
  }
}

class HarmonicaProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reeds = new Map();
    this.count = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'on') {
        this.reeds.get(data.key)?.release();
        this.reeds.delete(data.key);
        const seed = 0x9e3779b9 ^ Math.imul(++this.count, 2654435761);
        this.reeds.set(data.key, new Reed(data.frequency, data.pan || 0, data, sampleRate, seed));
      } else if (data.type === 'set') {
        this.reeds.get(data.key)?.shape(data.macro);
      } else if (data.type === 'off') {
        const reed = this.reeds.get(data.key);
        if (reed) {
          reed.release();
          this.reeds.delete(data.key);
          this.reeds.set(`${data.key}~${currentFrame}`, reed);
        }
      } else if (data.type === 'stop') {
        for (const reed of this.reeds.values()) reed.release();
      }
    };
  }

  process(inputs, outputs) {
    const [left, right = left] = outputs[0];
    left.fill(0);
    if (right !== left) right.fill(0);
    for (const [key, reed] of this.reeds) {
      for (let i = 0; i < left.length; i++) {
        const sample = reed.step();
        left[i] += sample * reed.left;
        if (right !== left) right[i] += sample * reed.right;
      }
      if (reed.finished) this.reeds.delete(key);
    }
    return true;
  }
}

registerProcessor('harmonica', HarmonicaProcessor);
