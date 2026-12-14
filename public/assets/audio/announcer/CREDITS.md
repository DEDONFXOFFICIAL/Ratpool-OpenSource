# RatPool arena announcer

One fixed announcer preset for all ten original callouts, synthesized
offline with Kokoro v1.0 (am_onyx and am_fenrir at a fixed 42/58 mix).
Streak calls retain the natural pitch movement within each syllable.
The voice is mixed without a detuned double. Post-production
uses Praat, compression, short room tails and bass accents. Only the
finished recordings ship to the game.

Each numbered WAV corresponds to one tier. 10.wav contains a single
extended “Oh my God!” and repeats once per credited kill above ten.
self.wav is the personal self-elimination cue from build 63.

Voice model https://huggingface.co/hexgrad/Kokoro-82M
ONNX runtime wrapper https://github.com/thewh1teagle/kokoro-onnx
