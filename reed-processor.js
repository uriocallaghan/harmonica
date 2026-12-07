// Physical model of harmonica free reeds, run sample by sample in an AudioWorklet.
//
// Each sounding reed is a damped mass-spring cantilever (tip displacement x)
// driven by the pressure p in the chamber upstream of it. Air reaches that
// chamber from the player through an orifice, and leaves through the slot the
// reed is mounted over. Both flows follow Bernoulli's law, and the slot's
// open area depends on where the reed is: above the plate, inside the slot
// (only the side clearance leaks) or through it. The compliance of the air
// in the chamber delays p behind the flow, which is what makes the reed
// self-oscillate (Millot & Baumann's minimal free-reed model). Outside, the
// air is driven both by the flow through the slot and by the reed itself,
// which sweeps air like a piston as it swings. The radiated sound is the time
// derivative of that total volume velocity, softened by the cover plates.
//
// Mass per area scales as f^-2, chamber volume and reed area as f^-1, so every reed
// behaves identically in its own period: same speaking time in cycles, same
// pitch offset, same pressure response. TUNING compensates the small,
// measured pitch drop that the coupling causes.

const RHO = 1.2;
const C = 343;
const OVERSAMPLE = 4;
const REF = 440;
const MASS = 0.1;           // kg/m^2 at 440 Hz
const VOLUME = 3e-5;        // m^3 at 440 Hz
const SUPPLY = 3e-6;        // m^2, player's lips and hole entrance
const Q = 80;               // reed quality factor in air
const AREA = 5e-5;          // m^2, vibrating reed area at 440 Hz
const COVER = 5000;         // Hz, cover plate and hands low-pass
const PERIMETER = 0.012;    // m, effective open edge of the slot
const REST_GAP = 5e-5;      // m, reed set above the plate
const PLATE = 6e-4;         // m, slot depth
const CLEARANCE = 2e-5;     // m, side clearance inside the slot
const SOFT = 1e-5;          // m, rounding of the reed edge
const PRESSURE = 1500;      // Pa, ordinary playing pressure
const ATTACK = 0.004;       // s, tongued attack
const RELEASE = 0.02;       // s
const LEVEL = 0.45;
const TUNING = 1.0055;       // measured reed/sounding frequency ratio

function edge(value) {
  return 0.5 * (value + Math.sqrt(value * value + SOFT * SOFT));
}

class Reed {
  constructor(frequency, pan, pressure, rate) {
    const ratio = frequency / REF;
    const omega = 2 * Math.PI * frequency * TUNING;
    this.dt = 1 / (rate * OVERSAMPLE);
    this.rate = rate;
    this.omega2 = omega * omega;
    this.damping = omega / Q;
    this.inverseMass = ratio * ratio / MASS;
    this.compliance = RHO * C * C * ratio / VOLUME;
    this.area = AREA / ratio;
    this.level = LEVEL * Math.pow(REF / frequency, 0.7);
    this.smooth = Math.exp(-2 * Math.PI * COVER / rate);
    this.radiated = 0;
    this.out = 0;
    this.left = Math.cos((pan + 1) * Math.PI / 4);
    this.right = Math.sin((pan + 1) * Math.PI / 4);
    this.target = pressure;
    this.mouth = 0;
    this.slew = pressure / (ATTACK * rate);
    this.x = 0;
    this.v = 0;
    this.p = 0;
    this.flow = 0;
    this.released = false;
    this.quiet = 0;
    this.noise = 22222 + Math.floor(frequency);
  }

  release() {
    this.released = true;
    this.target = 0;
    this.slew = Math.max(this.mouth, 1) / (RELEASE * this.rate);
  }

  step() {
    const delta = this.target - this.mouth;
    this.mouth += Math.abs(delta) <= this.slew ? delta : Math.sign(delta) * this.slew;
    this.noise = (this.noise * 16807) % 2147483647;
    const breath = this.mouth * (1 + (this.noise / 2147483647 - 0.5) * 0.04);
    let flow = this.flow;
    for (let k = 0; k < OVERSAMPLE; k++) {
      const gap = REST_GAP - this.x;
      const open = PERIMETER * (CLEARANCE + edge(gap) + edge(-gap - PLATE));
      const p = this.p;
      flow = open * Math.sign(p) * Math.sqrt(2 * Math.abs(p) / RHO);
      const drop = breath - p;
      const supply = SUPPLY * Math.sign(drop) * Math.sqrt(2 * Math.abs(drop) / RHO);
      this.p += this.dt * this.compliance * (supply - flow);
      this.v += this.dt * (p * this.inverseMass - this.omega2 * this.x - this.damping * this.v);
      this.x += this.dt * this.v;
    }
    this.flow = flow;
    const volume = flow + this.area * this.v;
    const sound = (volume - this.radiated) * this.rate * this.level;
    this.radiated = volume;
    this.out = sound + this.smooth * (this.out - sound);
    if (this.released) {
      const energy = Math.abs(this.x) + Math.abs(this.v) / Math.sqrt(this.omega2);
      this.quiet = energy < 1e-6 && this.mouth === 0 ? this.quiet + 1 : 0;
    }
    return this.out;
  }

  get finished() {
    return this.quiet > 64 || !Number.isFinite(this.x);
  }
}

class HarmonicaProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reeds = new Map();
    this.port.onmessage = ({ data }) => {
      if (data.type === 'on') {
        this.reeds.get(data.key)?.release();
        this.reeds.delete(data.key);
        this.reeds.set(data.key, new Reed(data.frequency, data.pan || 0, data.pressure || PRESSURE, sampleRate));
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
