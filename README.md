# Glasswake

A fast, one-thumb 3D arcade game for phone and desktop browsers. Skim a gliding craft across five reflective worlds, fly dangerously close to things to charge your surge, then smash through whatever is in the way.

![Coral Sea and Storm Glass](docs/worlds.jpg)

## Controls

| | Touch | Desktop |
|---|---|---|
| Steer | Slide your thumb | Mouse, arrow keys or A/D |
| Hop | Flick up, tap, or tap with a second finger | Space, W, up arrow or click |
| Drop fast | Flick down in the air | Down arrow or S |
| Pause / mute | On-screen buttons | P or Esc / M |

## How it plays

- **Graze** obstacles to build the multiplier and charge the surge. A **razor** graze is worth more.
- **Surge** starts by itself when the bar fills. You are invincible until it ends.
- Hop the orange light fences, fly through rings for a boost, and pick up shields and magnets.
- Sparks buy six craft (each with a perk) and three upgrades. Missions raise your permanent multiplier.
- The daily course is the same for everyone on a given date.

## Running it

There is no build step. Serve the folder and open it:

```
python3 -m http.server 8000
```

It needs a browser with WebGL 2, and loads three.js r160 and two fonts from public CDNs.

## Code

- `js/shaders.js`: all GLSL (sky, water, rock, craft, bloom, grade)
- `js/worlds.js`: palettes for the five worlds, obstacle looks and craft shapes. Start here to tweak the look.
- `js/gfx.js`: renderer, procedural geometry, particles, mirror pass and post-processing
- `js/audio.js`: the live synth score and sound effects
- `js/game.js`: course generator, physics, scoring, progression and interface

The course generator lays down a safe line first and only places obstacles outside it, so every run can be survived.
