# Weapon audio — sources and licences

Every clip in this folder is a **real recording**, baked down from a freely
licensed source by `scripts/sfx-bake.mjs` (mono, 22.05 kHz, 16-bit WAV — trimmed,
peak-normalised, and pitch-shifted where the table below says so).

RatPool takes real money, so the licences matter. Everything here permits
commercial use. **Three of the clips require attribution, and this file is what
provides it** — it ships in `public/`, so it is served with the game, and the
credit is repeated at the foot of the white paper (ratpool.example/whitepaper/).

| Clip | Source recording | Author | Licence | From |
|---|---|---|---|---|
| `w_pistol.wav` | `22 Pistol.wav` | Iwan Gabovitch (qubodup) | CC0 | [Gunshots](https://opengameart.org/content/gunshots) |
| `w_smg.wav` | `22 Pistol.wav`, +35% rate | Iwan Gabovitch (qubodup) | CC0 | [Gunshots](https://opengameart.org/content/gunshots) |
| `w_rocket.wav` | `Black Powder.wav`, −28% rate | Iwan Gabovitch (qubodup) | CC0 | [Gunshots](https://opengameart.org/content/gunshots) |
| `w_rifle.wav` | `sks.wav` | **Vincent Sevedge** | **CC-BY 3.0** | [Gunshot Sounds](https://opengameart.org/content/gunshot-sounds) |
| `w_shotgun.wav` | `shotty.wav` | **Vincent Sevedge** | **CC-BY 3.0** | [Gunshot Sounds](https://opengameart.org/content/gunshot-sounds) |
| `w_sniper.wav` | `mosin.wav` | **Vincent Sevedge** | **CC-BY 3.0** | [Gunshot Sounds](https://opengameart.org/content/gunshot-sounds) |
| `w_reload.wav` | `gunreload1.wav` | Michel Baradari / remaxim | CC0 | [Gun reload sounds](https://opengameart.org/content/gun-reload-sounds) |
| `w_rack.wav` | `Rack.mp3` | Bart Kelsey | CC0 | [Shotgun reload sound effects](https://opengameart.org/content/shotgun-reload-sound-effects) |
| `w_melee.wav` | `sword sound.wav` | Iwan Gabovitch (qubodup) / remaxim | CC0 | [3 melee sounds](https://opengameart.org/content/3-melee-sounds) |
| `w_explode.wav` | `explosion.ogg` | rubberduck | CC0 | [100 CC0 SFX](https://opengameart.org/content/100-cc0-sfx) |
| `w_hit.wav` | `hit_02.ogg` | rubberduck | CC0 | [100 CC0 SFX](https://opengameart.org/content/100-cc0-sfx) |
| `w_flesh.wav` | `hit_04.ogg` | rubberduck | CC0 | [100 CC0 SFX](https://opengameart.org/content/100-cc0-sfx) |

## The three that need a credit line

> Firearm recordings by **Vincent Sevedge**, licensed
> [CC-BY 3.0](https://creativecommons.org/licenses/by/3.0/).

The OpenGameArt page for that pack is tagged CC0, but the `creativecommons.txt`
inside the download says CC-BY 3.0. Where a pack's own licence file disagrees
with the site's tag, the stricter one is the one that binds — so these three are
treated as attribution-required. Swapping them for CC0 recordings later would
remove the obligation; nothing else in the game depends on which file is behind
`w_rifle`, `w_shotgun` or `w_sniper`.

## Re-baking

The raw downloads are **not** committed (`.sfx-src/` is gitignored) — they are
30 MB of 44.1 kHz stereo for 260 KB of shipped audio. To change a clip, put the
sources back in `.sfx-src/` and run:

```
node scripts/sfx-bake.mjs
```

The table at the top of that script is the whole configuration: which source,
how much of it, how loud, and at what rate.

## Why these are WAV and not MP3

They are mono and 22.05 kHz, which puts a gunshot at 10–40 KB — small enough
that compressing it buys a few kilobytes in exchange for a codec that some
device somewhere will not have. Uncompressed PCM plays everywhere, decodes
instantly, and costs nothing to seek.
