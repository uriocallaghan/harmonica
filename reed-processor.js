// Physical model of a harmonica, run sample by sample in an AudioWorklet.
//
// Every sounding note is one free reed and the air around it, from the
// player's lungs to the air outside the cover plates:
//
//   lungs ─ vocal tract ─ lips ─ comb chamber ─ reed slot ─ outside air
//
// * The player sets the lung pressure with a breath that takes a few
//   milliseconds to build up and that wanders slowly (about 1 cent of pitch
//   and a few percent of loudness, as a real player does). Turbulence at the
//   lips adds fast pressure noise.
// * The vocal tract is a lossy tube (a digital waveguide) between the lungs
//   and the lips. It loads the reed the way a player's mouth does and colours
//   the breath.
// * Air goes through the lips into the comb chamber (Bernoulli flow through a
//   small orifice); the air in the chamber is compressible.
// * The reed is a damped mass-spring cantilever driven by the chamber
//   pressure. It swings through its slot: the slot is open while the reed is
//   above the plate or out through the other side, and nearly closed (side
//   clearance only) while the reed is inside the slot. Its edges are rounded.
// * The flow through the slot is unsteady Bernoulli flow: the air in the slot
//   has mass, so it takes time to speed up. The chamber pressure and the slot
//   flow are solved together, implicitly, so the stiff system stays stable.
// * The sound outside is the time derivative of the air volume pushed out:
//   the flow through the slot plus the air swept by the reed itself. The jet
//   leaving the slot is turbulent: it adds breath noise, strongest when the
//   jet is fastest, so the noise pulses with every reed cycle. The cover
//   plates and hands soften the highest frequencies.
//
// The reed and chamber are scaled with pitch (reed mass per area as f^-2,
// chamber volume and effective slot length as f^-1) so every reed behaves the
// same in its own period, and oversampling grows with pitch so every reed is
// computed with the same number of steps per cycle. The vocal tract, the
// noise bands and the cover plates do not scale: they colour each note
// differently, as they do on a real instrument.

const RHO = 1.2;               // kg/m^3, air
const C = 343;                 // m/s
const REF = 440;               // Hz, the reed the constants below describe
const OVERSAMPLE = 2;          // steps per sample at REF, more for higher reeds

// Reed and plate (at REF)
const MASS = 0.109;            // kg/m^2, effective reed mass per area
const Q = 31.3;                // reed quality factor
const REST_GAP = 5.57e-5;      // m, reed tip set above the plate
const PLATE = 1.31e-3;         // m, reed plate thickness
const SLOT_EDGE = 0.0135;      // m, slot perimeter the air escapes along
const CLEARANCE = 3e-5;        // m, side clearance while the reed is in the slot
const ROUNDING = 1.62e-5;      // m, rounding of the reed and slot edges
const ROUNDING2 = ROUNDING * ROUNDING;
const SLOT_LENGTH = 2.25e-3;   // m, effective length of the air moving in the slot
const REED_AREA = 2.46e-5;     // m^2, air swept by the reed
const CHAMBER = 5.92e-7;       // m^3, comb chamber
const LIPS = 3.56e-6;          // m^2, effective opening from the mouth to the chamber
const TUNING = 1.0246;         // reed tuning that makes the coupled system sound in tune

// Player
const PRESSURE = 2290;         // Pa, ordinary playing pressure
const ONSET = 0.010;           // s, time constant of the breath attack
const RELEASE = 0.015;         // s, time constant of the breath release
const WANDER = 0.04;           // slow breath unsteadiness
const TURBULENCE = 0.06;       // fast pressure noise from the lips
const TURBULENCE_BAND = 1500;  // Hz
const TRACT_LENGTH = 0.15;     // m, lips to glottis
const TRACT_AREA = 1.5e-3;     // m^2, open throat
const GLOTTIS = 0.5;           // reflection at the glottis
const TRACT_LOSS = 3000;       // Hz, wall losses in the tract

// Radiation
const JET_NOISE = 0.6;         // turbulent jet noise relative to the reed sound
const JET_LOW = 1200;          // Hz
const JET_HIGH = 9000;         // Hz
const COVER = 8000;            // Hz, cover plates and hands
const LEVEL = 0.2;

function filter(type, frequency, q, rate) {
  const w = 2 * Math.PI * Math.min(frequency, rate * 0.45) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = (type === 'low' ? 1 - cos : 1 + cos) / 2 / a0;
  const b1 = (type === 'low' ? 1 - cos : -1 - cos) / a0;
  const a1 = -2 * cos / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => {
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

class Reed {
  constructor(frequency, pan, pressure, rate, seed) {
    const ratio = frequency / REF;
    const omega = 2 * Math.PI * frequency * TUNING;
    this.rate = rate;
    this.steps = Math.max(OVERSAMPLE, Math.ceil(OVERSAMPLE * ratio));
    this.dt = 1 / (rate * this.steps);
    this.omega2 = omega * omega;
    this.damping = omega / Q;
    this.inverseMass = ratio * ratio / MASS;
    this.stiffness = RHO * C * C * ratio / CHAMBER;
    this.inertance = RHO * SLOT_LENGTH / ratio;
    this.reedArea = REED_AREA / ratio;
    this.level = LEVEL / ratio;    // radiation grows with pitch; keep reeds equally loud
    this.left = Math.cos((pan + 1) * Math.PI / 4);
    this.right = Math.sin((pan + 1) * Math.PI / 4);

    this.pressure = pressure;
    this.breath = 0;
    this.attack = 1 - Math.exp(-1 / (ONSET * rate));
    this.decay = 1 - Math.exp(-1 / (RELEASE * rate));
    this.seed = seed >>> 0 || 1;
    this.slow = 0;
    this.slower = 0;
    this.lips = 0;
    this.slowRate = 1 - Math.exp(-2 * Math.PI * 3 / rate);
    this.slowerRate = 1 - Math.exp(-2 * Math.PI * 0.6 / rate);
    this.lipsRate = 1 - Math.exp(-2 * Math.PI * TURBULENCE_BAND / rate);

    const tract = Math.max(2, Math.round(2 * TRACT_LENGTH / C * rate * this.steps));
    this.tract = new Float32Array(tract);
    this.tractIndex = 0;
    this.tractLoss = 0;
    this.tractLossRate = 1 - Math.exp(-2 * Math.PI * TRACT_LOSS / (rate * this.steps));
    this.impedance = RHO * C / TRACT_AREA;
    this.meanFlow = 0;
    this.meanRate = 1 - Math.exp(-2 * Math.PI * 20 / (rate * this.steps));
    this.supply = 2 * LIPS * LIPS / RHO;

    this.jetSpeed = Math.sqrt(2 * pressure / RHO);
    this.jetFlow = SLOT_EDGE * REST_GAP * this.jetSpeed;
    this.jetScale = JET_NOISE * this.jetFlow * 2 * Math.PI * frequency;
    this.jetLow = filter('high', JET_LOW, 0.7, rate);
    this.jetHigh = filter('low', JET_HIGH, 0.7, rate);
    this.cover = filter('low', COVER, 0.6, rate);
    this.dc = filter('high', 60, 0.7, rate);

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

  release() {
    this.playing = false;
  }

  step() {
    this.breath += ((this.playing ? this.pressure : 0) - this.breath) * (this.playing ? this.attack : this.decay);
    const noise = this.random();
    this.slow += this.slowRate * (3 * this.random() - this.slow);
    this.slower += this.slowerRate * (3 * this.random() - this.slower);
    this.lips += this.lipsRate * (1.7 * noise - this.lips);
    const lungs = this.breath * (1 + WANDER * 0.7 * (this.slow + this.slower) + TURBULENCE * this.lips);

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

      // Slot: open above the plate and below it, with rounded edges.
      const above = REST_GAP - x;
      const below = -above - PLATE;
      const open = SLOT_EDGE * (CLEARANCE
        + 0.5 * (above + Math.sqrt(above * above + ROUNDING2))
        + 0.5 * (below + Math.sqrt(below * below + ROUNDING2)));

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
    const gap = REST_GAP - x;
    const open = SLOT_EDGE * (CLEARANCE + Math.max(gap, 0) + Math.max(-gap - PLATE, 0));
    const jet = flow / this.jetFlow * (flow / open) / this.jetSpeed;
    sound += this.jetScale * this.jetHigh(this.jetLow(noise * jet));
    const out = this.dc(this.cover(sound)) * this.level;

    if (!this.playing) this.quiet = Math.abs(x) < 1e-7 && this.breath < 1 ? this.quiet + 1 : 0;
    return out;
  }

  get finished() {
    return this.quiet > 256 || !Number.isFinite(this.x);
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
        this.reeds.set(data.key, new Reed(data.frequency, data.pan || 0, data.pressure || PRESSURE, sampleRate, seed));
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
