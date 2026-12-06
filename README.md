# Harmonica

A minimal, touch-playable diatonic harmonica in A. Swipe up to blow and down to
draw; keep a finger on the instrument and move sideways to change holes. A
longer vertical movement bends the pitch slightly. Lift your finger to stop.
The instrument also rotates its playing surface on a portrait-oriented phone.

The ten holes use standard Richter tuning:

| Hole | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Blow | A3 | C♯4 | E4 | A4 | C♯5 | E5 | A5 | C♯6 | E6 | A6 |
| Draw | B3 | E4 | G♯4 | B4 | D5 | F♯5 | G♯5 | B5 | D6 | F♯6 |

Serve this directory over HTTPS (or localhost). On iPhone, open it in Safari
and use Share → Add to Home Screen. After the first visit and once the app has
finished loading, it can also be played offline. iOS requires a touch before
audio can start; check the device's silent mode and volume if necessary.
The app checks for updated interface files when online. If sample files change,
increment the cache version in `sw.js` so installed copies receive them.

Run the interaction regression tests with `node --test`.

The sound is based on the FluidR3 GM harmonica soundfont by Frank Wen, converted
to MP3 by Benjamin Gleitzman. The samples are distributed under
[CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).
[Source and license information](https://github.com/gleitz/midi-js-soundfonts).
Pitch bending and envelopes are applied in the app.
