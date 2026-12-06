# Harmonica

A minimal, touch-playable diatonic harmonica in A. Swipe up to blow and down to
draw; keep a finger on the instrument and move sideways to change holes. A
longer vertical movement bends the pitch slightly. Lift your finger to stop.
Longer movement also increases breath intensity and brightness slightly.
The instrument also rotates its playing surface on a portrait-oriented phone.
Both notes of the touched hole are decoded as soon as the finger touches the
instrument; the remaining notes are prepared in the background. A short stereo
room and subtle hole-dependent panning add space without replacing the direct
sound. Stereo is most noticeable with headphones or external speakers.

The ten holes use standard Richter tuning:

| Hole | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Blow | A3 | C♯4 | E4 | A4 | C♯5 | E5 | A5 | C♯6 | E6 | A6 |
| Draw | B3 | E4 | G♯4 | B4 | D5 | F♯5 | G♯5 | B5 | D6 | F♯6 |

Serve this directory over HTTPS (or localhost). On iPhone, open it in Safari
and use Share → Add to Home Screen. After the first visit and once the app has
finished loading, it can also be played offline. iOS requires a touch before
audio can start. Touch a hole and swipe without lifting your finger; a tap alone
does not play a note. Raise the iPhone's media volume while playing. On Safari
versions that support the Audio Session API, the app requests playback mode so
the silent switch does not mute it. On older versions, turn silent mode off.
If the hole indicators turn red, audio or a sample could not be loaded: check
the connection, reload the app and try again.
The app checks for updated interface files when online. If sample files change,
increment the cache version in `sw.js` so installed copies receive them.

Run the interaction regression tests with `node --test`.

The main sound uses [basic-harmonica](https://github.com/michael02022/basic-harmonica)
recordings by michael02022, released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The seven
recorded notes are transposed and tuned using the source instrument's SFZ
mapping. If FLAC decoding is unavailable, the app falls back to the FluidR3 GM
harmonica soundfont by Frank Wen, converted to MP3 by Benjamin Gleitzman and distributed under
[CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).
[Source and license information](https://github.com/gleitz/midi-js-soundfonts).
Pitch bending and envelopes are applied in the app.
