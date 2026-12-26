// Glasswake: the five worlds and the craft you can fly. Colours are plain sRGB hex.

const WORLDS = [
  { name: 'Coral Sea', rock: 0,
    top: '#0b5a80', mid: '#dd8f6c', hor: '#ffb87c', glow: '#ffa251', glowK: 1.15,
    sun: [-0.26, 0.13, -1], disk: 0.062, diskCol: '#fff0c8', diskK: 6, stars: 0, aurora: 0, cloud: 0.9, fog: 0.0052,
    deep: '#04333f', shallow: '#139a94', wave: 0.2, refl: 0.06, glit: 3.2, foam: 0.5, solid: 0,
    crack: '#000000', crackK: 0, foamCol: '#fff3e2', scale: [0, 2, 4, 7, 9], root: 50, expo: 0.92 },
  { name: 'Salt Mirror', rock: 1,
    top: '#0f62a8', mid: '#6db4d6', hor: '#f2bfb4', glow: '#ffdcc0', glowK: 0.95,
    sun: [0.3, 0.3, -1], disk: 0.05, diskCol: '#ffffff', diskK: 7, stars: 0, aurora: 0, cloud: 1, fog: 0.0042,
    deep: '#2f7d97', shallow: '#8cc6cf', wave: 0.035, refl: 0.55, glit: 1.6, foam: 0.35, solid: 1,
    crack: '#ffffff', crackK: 0.1, foamCol: '#ffffff', scale: [0, 2, 4, 7, 9], root: 53, expo: 0.74 },
  { name: 'Storm Glass', rock: 4,
    top: '#16262c', mid: '#46636a', hor: '#a9c0b4', glow: '#dfe8c0', glowK: 0.75,
    sun: [-0.12, 0.2, -1], disk: 0.03, diskCol: '#f4ffe0', diskK: 2.5, stars: 0, aurora: 0, cloud: 1.25, fog: 0.0074,
    deep: '#07191d', shallow: '#2d6a66', wave: 0.42, refl: 0.04, glit: 1.4, foam: 0.95, solid: 0,
    crack: '#000000', crackK: 0, foamCol: '#e8f4ee', scale: [0, 3, 5, 7, 10], root: 48, expo: 1.0, storm: 1 },
  { name: 'Ember Field', rock: 2,
    top: '#170b10', mid: '#8a2a14', hor: '#ff8434', glow: '#ff7a32', glowK: 1.1,
    sun: [0.2, 0.12, -1], disk: 0.11, diskCol: '#ff9a4a', diskK: 4, stars: 0, aurora: 0, cloud: 1, fog: 0.0062,
    deep: '#0a0607', shallow: '#1d1112', wave: 0.12, refl: 0.05, glit: 1.2, foam: 0, solid: 1,
    crack: '#ff4a0c', crackK: 2.3, foamCol: '#ff7a24', scale: [0, 1, 5, 7, 8], root: 45, expo: 0.95 },
  { name: 'Aurora Shelf', rock: 3,
    top: '#020b18', mid: '#0a3547', hor: '#2c7f82', glow: '#a8dcff', glowK: 0.55,
    sun: [0.2, 0.3, -1], disk: 0.095, diskCol: '#dcecff', diskK: 0.8, stars: 1, aurora: 0.75, cloud: 0.25, fog: 0.0055,
    deep: '#062436', shallow: '#1d6f86', wave: 0.05, refl: 0.3, glit: 2.4, foam: 0.3, solid: 1,
    crack: '#8fe6ff', crackK: 0.4, foamCol: '#d5f6ff', scale: [0, 2, 3, 7, 10], root: 50, expo: 1.15 },
];
const WORLD_LEN = 1250;

// Obstacle looks, one per geometry family
const ROCKS = [
  { a: '#6d3a2c', b: '#d9976a', cap: '#5d8c46', capAmt: 0.95, trans: 0, vein: '#000000', veinK: 0, grain: 0.9, gloss: 0.05 },
  { a: '#8c1f45', b: '#e8637c', cap: '#ffffff', capAmt: 0.1, trans: 0.4, vein: '#ffffff', veinK: 0.05, grain: 0.25, gloss: 0.6 },
  { a: '#120d10', b: '#3b2d30', cap: '#a08d84', capAmt: 0.7, trans: 0, vein: '#ff5312', veinK: 0.55, grain: 0.5, gloss: 0.1 },
  { a: '#1c6f92', b: '#b8f0fa', cap: '#f4fdff', capAmt: 0.9, trans: 0.7, vein: '#c8fbff', veinK: 0.25, grain: 0.3, gloss: 0.7 },
  { a: '#1b2a30', b: '#5f7a7c', cap: '#4c6b4c', capAmt: 0.8, trans: 0, vein: '#000000', veinK: 0, grain: 0.9, gloss: 0.35 },
];

const CRAFT = [
  { id: 'tern', name: 'Tern', cost: 0, perk: 'Balanced and honest',
    hull: '#f4efe6', trim: '#e8431f', dark: '#17242b', engine: '#ffb45a', span: 2.0, sweep: 1.15, chord: 1.25, len: 1, dih: 0.16, fin: 0.55, tail: 1 },
  { id: 'heron', name: 'Heron', cost: 400, perk: 'Sparks count double',
    hull: '#1f6f78', trim: '#f6c667', dark: '#0c2226', engine: '#ffe08a', span: 2.5, sweep: 0.5, chord: 0.8, len: 1.22, dih: 0.3, fin: 0.35, tail: 2, sparks: 2 },
  { id: 'manta', name: 'Manta', cost: 1200, perk: 'Surge lasts 40% longer',
    hull: '#24303a', trim: '#7fe0cf', dark: '#0b1014', engine: '#8dffe6', span: 2.15, sweep: 1.5, chord: 2.3, len: 0.82, dih: -0.12, fin: 0.2, tail: 3, surge: 1.4 },
  { id: 'kestrel', name: 'Kestrel', cost: 3000, perk: 'Grazes reach 30% wider',
    hull: '#c62f1c', trim: '#fff1d8', dark: '#23100d', engine: '#ffd0a0', span: 1.75, sweep: -0.55, chord: 1.2, len: 1.12, dih: 0.1, fin: 0.8, tail: 1, graze: 1.3 },
  { id: 'osprey', name: 'Osprey', cost: 7000, perk: 'Starts every run with a shield',
    hull: '#e9c04a', trim: '#22333a', dark: '#1c1c18', engine: '#9fe8ff', span: 2.3, sweep: 1.0, chord: 1.5, len: 1.05, dih: 0.42, fin: 0.7, tail: 2, shield: 1 },
  { id: 'halcyon', name: 'Halcyon', cost: 15000, perk: 'Multiplier starts at x3',
    hull: '#0f1a2c', trim: '#ffd9e2', dark: '#05080f', engine: '#ffb3cf', span: 2.6, sweep: 1.75, chord: 1.05, len: 1.3, dih: 0.22, fin: 0.9, tail: 3, combo: 12 },
];
