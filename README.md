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

`reed-processor.js` runs in an AudioWorklet. Each sounding reed is a damped
mass-spring cantilever driven by the pressure in the chamber in front of it.
Air reaches that chamber from the player through an orifice and leaves through
the reed's slot; both flows follow Bernoulli's law, and the slot's open area
depends on whether the reed is above the plate, inside the slot or through it.
The compressibility of the air in the chamber makes the reed self-oscillate
(Millot & Baumann's minimal free-reed model). The radiated sound is the time
derivative of the air the slot flow and the swinging reed push outward,
softened by the cover plates. A tongued pressure attack makes the reed speak
within a few milliseconds, and released reeds ring down naturally.
`tests/reed.test.cjs` runs the engine offline and checks that every reed
oscillates in tune, speaks at once and stays stable.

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
