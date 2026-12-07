# Harmonica

A minimal, touch-playable diatonic harmonica in A, styled as a perforated
speaker grille with numbered holes. Touch the upper half of a hole to blow and
the lower half to draw: the note starts as soon as the finger lands. Slide
sideways to change holes, or across the middle to switch between blow and
draw. Several fingers can play at once. Lift your finger to stop.
The instrument also rotates its playing surface on a portrait-oriented phone.
There are no recordings: every note is synthesised in real time by a
physical model of the harmonica's free reeds, so nothing has to load before
the first note. A short stereo room and subtle hole-dependent panning add space
without replacing the direct sound. Stereo is most noticeable with headphones
or external speakers.

## Sound engine

`reed-processor.js` runs in an AudioWorklet and models, for every sounding
note, the air path of a real harmonica:

- **Player.** The lung pressure builds up like a tongued attack, wanders
  slowly as a real breath does (about a cent of pitch and a few percent of
  loudness) and carries fast turbulence from the lips.
- **Vocal tract.** A lossy waveguide between the lungs and the lips loads the
  reed the way the player's mouth does and colours the breath.
- **Comb chamber.** Air flows through the lips into a compressible chamber.
- **Reed.** A damped mass-spring cantilever driven by the chamber pressure. It
  swings through its slot, which is open above the plate and beyond it and
  nearly closed (side clearance only) while the reed is inside; the edges are
  rounded.
- **Slot flow.** Unsteady Bernoulli flow: the air in the slot has mass. The
  chamber pressure and the slot flow are solved together, implicitly, so the
  stiff system stays stable, and every reed is computed with the same number
  of steps per cycle.
- **Radiation.** The sound is the time derivative of the air pushed out by the
  slot flow and the swinging reed, plus the turbulent noise of the jet, which
  pulses with every cycle. The cover plates and hands soften the top end.

The constants were fitted against recordings of a real harmonica: harmonic
profile, breath noise between the harmonics, attack time, pitch jitter and
amplitude shimmer all fall within the ranges measured there.
`tests/reed.test.cjs` runs the engine offline and checks that every reed
oscillates in tune, builds up like a tongued attack, is rich in harmonics with
breath noise between them, keeps a living pitch and stays stable.

The ten holes use standard Richter tuning:

| Hole | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Blow | A3 | C♯4 | E4 | A4 | C♯5 | E5 | A5 | C♯6 | E6 | A6 |
| Draw | B3 | E4 | G♯4 | B4 | D5 | F♯5 | G♯5 | B5 | D6 | F♯6 |

Serve this directory over HTTPS (or localhost): AudioWorklet needs a secure
context. On iPhone (iOS 14.5 or later), open it in Safari and use Share → Add
to Home Screen. After the first visit it can also be played offline. iOS
requires a touch before audio can start. Raise the iPhone's media volume while
playing. On Safari versions that support the Audio Session API, the app
requests playback mode so the silent switch does not mute it. On older
versions, turn silent mode off. If the hole numbers turn red, audio could not
start: reload the app and try again. The app checks for updated files when
online; increment the cache version in `sw.js` when files are added or removed.

Run the interaction and sound engine tests with `node --test`.
