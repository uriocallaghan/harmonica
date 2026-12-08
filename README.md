# Harmonica

A minimal, touch-playable diatonic harmonica in A, styled as a perforated
speaker grille with numbered holes. Touch the upper half of a hole to blow and
the lower half to draw: the note starts as soon as the finger lands. Slide
sideways to change holes, or across the middle to switch between blow and
draw. Several fingers can play at once. Lift your finger to stop.
Where the finger rests within its half shapes the breath, like a macro: near
the hole numbers it is a soft, airy, slower-speaking breath; towards the top or
bottom edge it is a strong, bright, tongued one that also leaks into the
holes beside the lips, so the neighbouring notes join in as a soft chord, as
they do on a real harmonica. Moving the finger up or down
while holding a note reshapes the same breath without restarting it, and no
two breaths are quite alike.
The instrument also rotates its playing surface on a portrait-oriented phone.
There are no recordings: every note is synthesised in real time by a
physical model of the harmonica's free reeds, so nothing has to load before
the first note. A small, warm stereo room, whose tail loses its treble as it dies away, and
hole-dependent panning add space without replacing the direct sound. Stereo is most noticeable with headphones
or external speakers.

## Sound engine

`reed-processor.js` runs in an AudioWorklet and models, for every sounding
note, the air path of a real harmonica, after the free-reed models of Millot
and Baumann and of Cottingham's measurements:

- **Player.** The lung pressure opens at once to most of its value, as the
  lips or tongue release it, then settles. It wanders slowly as a real breath
  does (about a cent of pitch and a few percent of loudness) and carries fast
  turbulence from the lips.
- **Breath macro.** The finger position (0 at the numbers, 1 at the edge) sets
  the breath pressure (0.75× to 1.4× normal), how fast the attack speaks
  (18 ms to 4 ms), a puff at the start, how much air noise is heard, how
  bright the cover plates and hands leave the sound and how much of the
  neighbouring holes joins in. The pitch drift that pressure brings, measured
  from the reed's threshold to a hard blow, is compensated so every position
  stays in tune.
- **Holes beside the lips.** The lips never seal a single hole perfectly:
  each neighbouring hole gets a share of the breath, different on each side
  and on every breath. A reed only starts above a threshold pressure, so a
  soft breath leaves the neighbours silent (a clean single note) while a
  strong one makes them speak, a little after the main note and softer, as
  the chord a real harmonica gives. A hole another finger is playing is left
  to it.
- **The partner reed.** Every hole has a blow reed and a draw reed on the
  same air. The one that does not speak is pushed away from its slot by the
  same chamber pressure and swings with it, which colours the tone, as
  Bahnson and colleagues saw with a stroboscope.
- **Every breath differs.** Each note draws its own small variations of
  pressure, brightness, attack, puff, mouth size and breath wander, so
  repeated notes never sound copied.
- **Vocal tract.** A lossy waveguide between the lungs and the lips loads the
  reed the way the player's mouth does and colours the breath.
- **Comb chamber.** Air flows through the lips into a compressible chamber.
- **Reed.** A damped cantilever driven by the chamber pressure, resting about
  a millimetre above its slot, as a real reed is set. How far the slot is open
  is integrated along the reed's first bending mode, so the tip opens first
  and the root last, and the sides keep a small clearance while the reed is
  inside the slot.
- **Slot flow.** Unsteady Bernoulli flow: the air in the slot has mass. The
  chamber pressure and the slot flow are solved together, implicitly, so the
  stiff system stays stable, and every reed is computed with the same number
  of steps per cycle.
- **Radiation.** The sound is the time derivative of the air pushed out by the
  slot flow and the swinging reed, plus the turbulent noise of the jet, which
  pulses with every cycle. The comb, the cover plates and the cupped hands
  soak up part of the reed's buzz around 4 kHz and soften the very top.

The constants were fitted against recordings of a real harmonica: harmonic
profile, breath noise between the harmonics, waveform asymmetry, attack time,
pitch jitter, amplitude shimmer and envelope fluctuation all fall within the
ranges measured there.
`tests/reed.test.cjs` runs the engine offline and checks that every reed
oscillates in tune, speaks like a tongued attack, is rich in harmonics with
breath noise between them, keeps a living pitch, follows the breath macro in
tune, varies from breath to breath, brings in the neighbouring holes only on a
strong breath, stays in tune with its partner reed and stays stable.

The ten holes use standard Richter tuning:

| Hole | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Blow | A3 | C♯4 | E4 | A4 | C♯5 | E5 | A5 | C♯6 | E6 | A6 |
| Draw | B3 | E4 | G♯4 | B4 | D5 | F♯5 | G♯5 | B5 | D6 | F♯6 |

Serve this directory over HTTPS (or localhost): AudioWorklet needs a secure
context. On iPhone (iOS 14.5 or later), open it in Safari and use Share → Add
to Home Screen. After the first visit it can also be played offline.

The sound starts with the first touch, without waiting for anything: the app
creates its audio graph and loads the reed engine as soon as the page opens,
so the touch only has to unlock audio. The service worker answers every
request from its cache first and refreshes the cache in the background, so a
slow or absent network never delays the launch; a new version takes over at
the next moment no finger is on the instrument. iOS requires a touch before
audio can start. Raise the iPhone's media volume while
playing. On Safari versions that support the Audio Session API, the app
requests playback mode so the silent switch does not mute it. On older
versions, turn silent mode off. If the hole numbers turn red, audio could not
start: reload the app and try again. The app checks for updated files when
online; increment the cache version in `sw.js` with every release, so a new
version is installed and applied at once rather than on the launch after.

Run the interaction and sound engine tests with `node --test`.
